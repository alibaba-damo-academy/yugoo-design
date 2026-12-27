import { fork, type ChildProcess, type ForkOptions, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, isAbsolute } from 'node:path'
import { readEmbeddingDiagnostic, embeddingDiagnosticSuffix } from './embedding-diagnostic.ts'
import { prepareDefaultEmbeddingAssets, EmbeddingAssetError, embeddingChildEnvironment } from './embedding-model-assets.ts'
import { semanticDigest, semanticEdges, normalizeVector, SEMANTIC_TEXT_VERSION, type DesignGraph, type DesignFieldGraphEdge as DesignGraphEdge, type SemanticStatus } from 'dsh-design-core'

const localEmbeddingFailures: Record<string, string> = {
  runtime: '本地 embedding 运行依赖不可用；请按当前操作系统安装依赖（包括原生模块），不要复用其他平台的 node_modules。',
  model: '本地 embedding 模型加载失败；请检查固定版本模型缓存，离线模式需要先准备完整模型文件。',
  inference: '本地 embedding 推理失败；请检查输入限制和本地内存、CPU 运行资源。',
}
const modelAssetFailures = {
  missing: '本地 embedding 模型资源缺失或不完整；离线模式不能下载，请先准备固定版本资源。',
  download: '本地 embedding 模型资源下载未完成；请检查网络及代理后显式重试，本次未开始模型加载。',
  integrity: '本地 embedding 模型资源校验失败；完整性通过后才能加载，本次未发布语义索引。',
  busy: '本地 embedding 模型资源正由另一进程准备；本次未开始模型加载，可在准备完成后重试。',
}

export interface EmbeddingConfig {
  provider?: 'local' | 'remote' | 'disabled'; model?: string; revision?: string; cacheDir?: string; localOnly?: boolean
  endpoint?: string; apiKey?: string; prefix?: string; threshold?: number
}
const EMBEDDING_BATCH_SIZE = 4
export interface SemanticCache {
  readSemanticCache(key: string): Promise<string | undefined>
  writeSemanticCache(key: string, value: string): Promise<void>
  readSemanticCacheBatch?(keys: readonly string[]): Promise<ReadonlyMap<string, string>>
  writeSemanticCacheBatch?(entries: ReadonlyMap<string, string>): Promise<void>
}
interface Job { key: string; status: SemanticStatus; edges: DesignGraphEdge[]; abort: AbortController; memory: MemorySemanticCache; idle?: ReturnType<typeof setTimeout>; settled?: Promise<void>; waiters?: number }
/** Disposable, project-local cache. Never stores Knowledge/GRA facts. */
export class MemorySemanticCache implements SemanticCache {
  private values = new Map<string, string>()
  private bytes = 0
  constructor(private readonly limit = 300, private readonly byteLimit = 4_000_000) {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(byteLimit) || byteLimit < 1) throw new Error('Invalid volatile cache bounds')
  }
  async readSemanticCache(key: string) { return this.values.get(key) }
  async writeSemanticCache(key: string, value: string) {
    const size = Buffer.byteLength(key) + Buffer.byteLength(value)
    if (size > this.byteLimit) return
    const old = this.values.get(key)
    if (old !== undefined) { this.bytes -= Buffer.byteLength(key) + Buffer.byteLength(old); this.values.delete(key) }
    while (this.values.size && (this.values.size >= this.limit || this.bytes + size > this.byteLimit)) {
      const [id, text] = this.values.entries().next().value!
      this.values.delete(id); this.bytes -= Buffer.byteLength(id) + Buffer.byteLength(text)
    }
    this.values.set(key, value); this.bytes += size
  }
}
export async function stopEmbeddingChild(worker: ChildProcess): Promise<void> {
  if (worker.exitCode !== null || worker.signalCode !== null) return
  await new Promise<void>(resolveExit => {
    const timer = setTimeout(() => worker.kill('SIGKILL'), 2000)
    worker.once('exit', () => { clearTimeout(timer); resolveExit() })
    worker.kill('SIGTERM')
  })
}
export class DesignSemanticIndex {
  readonly config: Required<Omit<EmbeddingConfig, 'endpoint' | 'apiKey'>> & Pick<EmbeddingConfig, 'endpoint' | 'apiKey'>
  readonly identity: string
  get publicationIdentity() { return semanticDigest(this.identity + ':similarity-v1:' + this.config.threshold) }
  private jobs = new Map<string, Job>()
  private tail: Promise<void> = Promise.resolve()
  private closed = false
  constructor(config: EmbeddingConfig = {}, private readonly idleMs = 300_000) {
    if (!Number.isSafeInteger(idleMs) || idleMs < 1) throw new Error('Invalid semantic idle timeout')
    this.config = { provider: 'local', model: 'Xenova/multilingual-e5-small', revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78', cacheDir: resolve(homedir(), '.cache/design-system/embeddings'), localOnly: false, prefix: 'query: ', threshold: .8, ...config }
    if (!['local', 'remote', 'disabled'].includes(this.config.provider)) throw new Error('Unknown embedding provider')
    if (!this.config.model || !this.config.revision || !isAbsolute(this.config.cacheDir)) throw new Error('Invalid embedding configuration')
    if (!(this.config.threshold >= 0 && this.config.threshold <= 1)) throw new Error('Invalid semantic threshold')
    if (this.config.provider === 'remote') {
      if (!this.config.endpoint || !config.model || !config.revision) throw new Error('Remote embedding requires explicit endpoint, model and revision')
      const url = new URL(this.config.endpoint)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid embedding endpoint')
      if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Remote embedding requires HTTPS except loopback')
    }
    this.identity = semanticDigest(JSON.stringify({ provider: this.config.provider, model: this.config.model, revision: this.config.revision, endpoint: this.config.endpoint, prefix: this.config.prefix, text: SEMANTIC_TEXT_VERSION, pooling: 'mean-token-windows-v1', dtype: 'q8', engine: 'transformers-3.8.1' }))
  }
  read(project: string, graph: DesignGraph, cache?: SemanticCache): { edges: DesignGraphEdge[]; status: SemanticStatus } {
    return this.readJob(project, graph, cache, false)
  }
  private readJob(project: string, graph: DesignGraph, cache: SemanticCache | undefined, retryFailed: boolean): { edges: DesignGraphEdge[]; status: SemanticStatus } {
    // The caller may strip internal fields or reuse its response object after read.
    // Own the queued evidence, including its revision, before yielding.
    const units = (graph.semanticUnits ?? []).map(unit => ({ ...unit, fieldPointers: unit.fieldPointers?.slice() }))
    const snapshot = { checkpoint: graph.checkpoint, semanticUnits: units }
    const key = semanticDigest(graph.checkpoint + (graph.generation ?? '') + this.publicationIdentity + (cache ? 'persistent' : 'memory') + JSON.stringify(units.map(u => [u.id, u.nodeId, u.file, u.pointer, u.fieldPointers, u.digest])))
    if (this.closed || this.config.provider === 'disabled') return { edges: [], status: { state: 'disabled', completed: 0, total: units.length, model: this.config.model } }
    let job = this.jobs.get(project)
    // Only a newly admitted publication can replace a failed job for the same inputs.
    // Keep partial vector hits and share both in-flight work and complete results.
    if (job?.key !== key || (retryFailed && job.status.state === 'error')) {
      if (this.jobs.size >= 8 && !job) return { edges: [], status: { state: 'error', completed: 0, total: units.length, model: this.config.model, message: '语义索引同时最多处理8个项目。' } }
      job?.abort.abort()
      clearTimeout(job?.idle)
      job = { key, status: { state: 'indexing', completed: 0, total: units.length, model: this.config.model, cache: cache ? 'persistent' : 'memory', message: this.config.provider === 'local' ? '本地索引准备中；首次可能下载模型，文本不上传' : '使用已配置远程 embedding 服务处理设计文本' }, edges: [], abort: new AbortController(), memory: job?.memory ?? new MemorySemanticCache() }
      this.jobs.set(project, job)
      const current = job
      this.tail = this.tail.catch(() => {}).then(async () => {
        if (current.abort.signal.aborted) return
        try { await this.build(snapshot, cache, current) } catch (error) {
          const phase = (error as { embeddingFailure?: string })?.embeddingFailure
          const detail = error instanceof EmbeddingAssetError ? modelAssetFailures[error.code]
            : phase && Object.hasOwn(localEmbeddingFailures, phase) ? localEmbeddingFailures[phase] : '语义索引失败；请检查本地运行资源或已配置的 embedding 服务。'
          const diagnostic = embeddingDiagnosticSuffix((error as { embeddingDiagnostic?: unknown })?.embeddingDiagnostic)
          if (!current.abort.signal.aborted) current.status = { ...current.status, state: 'error', message: detail + ' 保留结构图，不自动上传或重试。' + diagnostic }
        }
      })
      current.settled = this.tail
    }
    // Failed provider acquisition has no Knowledge lease to release on project close.
    // Stop abandoned reads after a bounded grace period; active graph polling renews it.
    clearTimeout(job.idle)
    if (!job.waiters) {
      job.idle = setTimeout(() => this.cancelProject(project), this.idleMs)
      job.idle.unref()
    }
    return { edges: job.edges, status: { ...job.status } }
  }
  /** Await the existing inference job for background persistence; no polling and
   * no project write lock held during model execution. Partial edges never escape. */
  async compute(project: string, graph: DesignGraph, cache?: SemanticCache, signal?: AbortSignal, { retryFailed = false } = {}) {
    signal?.throwIfAborted()
    const status = this.readJob(project, graph, cache, retryFailed)
    const job = this.jobs.get(project)
    if (!job || status.status.state === 'disabled' || status.status.state === 'error') throw new Error(status.status.message ?? 'Semantic indexing unavailable')
    clearTimeout(job.idle)
    job.waiters = (job.waiters ?? 0) + 1
    let rejectAbort!: (reason: unknown) => void
    const cancelled = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
    const abort = () => rejectAbort(signal?.reason ?? new Error('Semantic consumer cancelled'))
    signal?.addEventListener('abort', abort, { once: true })
    try {
      signal?.throwIfAborted()
      await Promise.race([job.settled, cancelled])
      signal?.throwIfAborted()
      job.abort.signal.throwIfAborted()
      if (this.jobs.get(project) !== job || job.status.state !== 'ready') throw new Error(job.status.message ?? 'Semantic indexing did not complete')
      return { edges: structuredClone(job.edges), status: { ...job.status } }
    } finally {
      signal?.removeEventListener('abort', abort)
      job.waiters!--
      // One cancelled review must not cancel inference still used by its peers.
      if (!job.waiters && signal?.aborted && job.status.state === 'indexing') job.abort.abort(signal.reason)
      if (this.jobs.get(project) === job && !job.waiters) {
        job.idle = setTimeout(() => this.cancelProject(project), this.idleMs)
        job.idle.unref()
      }
    }
  }
  cancelProject(project: string) { const job = this.jobs.get(project); clearTimeout(job?.idle); job?.abort.abort(); this.jobs.delete(project) }
  async close() { this.closed = true; for (const project of this.jobs.keys()) this.cancelProject(project); await this.tail }
  private async prepareLocalAssets(job: Job) {
    await prepareDefaultEmbeddingAssets(this.config, job.abort.signal, (done, total) => {
      job.status.message = `正在准备固定版本模型资源 ${done}/${total} 字节；设计文本不上传`
    })
  }
  private async build(graph: Pick<DesignGraph, 'checkpoint' | 'semanticUnits'>, cache: SemanticCache | undefined, job: Job) {
    const units = graph.semanticUnits ?? [], vectors: number[][] = [], missing: number[] = []
    const signal = job.abort.signal
    const keys = units.map(unit => semanticDigest(this.identity + unit.digest))
    // Keep cache work bounded by the same batch as inference. Rows can arrive
    // out of order or be absent, so join by digest, never by result position.
    for (let start = 0; start < keys.length; start += EMBEDDING_BATCH_SIZE) {
      signal.throwIfAborted()
      const batch = keys.slice(start, start + EMBEDDING_BATCH_SIZE)
      let hits: ReadonlyMap<string, string> | undefined
      if (cache?.readSemanticCacheBatch && job.status.cache === 'persistent') {
        try { hits = await cache.readSemanticCacheBatch(batch) }
        catch { job.status.cache = 'memory' }
      }
      for (const [offset, key] of batch.entries()) {
        signal.throwIfAborted()
        const i = start + offset
        let value = hits?.get(key)
        if (!hits && cache && job.status.cache === 'persistent') {
          try { value = await cache.readSemanticCache(key) }
          catch { job.status.cache = 'memory' }
        }
        value ??= await job.memory.readSemanticCache(key)
        if (value) { try { vectors[i] = normalizeVector(JSON.parse(value)); job.status.completed++; continue } catch { /* regenerate */ } }
        missing.push(i)
      }
    }
    let worker: ChildProcess | undefined
    const kill = () => { worker?.kill('SIGTERM') }
    signal.addEventListener('abort', kill, { once: true })
    try {
      if (missing.length && this.config.provider === 'local') {
        // Resource transfer/checks finish before the bounded native inference child.
        await this.prepareLocalAssets(job)
        signal.throwIfAborted()
        const built = new URL('./embedding-worker.js', import.meta.url)
        // ONNX's native addon cannot reliably reload in successive worker threads.
        // A bounded child process also releases native memory when the job ends.
        // Node forwards fork options to spawn; @types/node omits windowsHide from ForkOptions.
        const options: ForkOptions & Pick<SpawnOptions, 'windowsHide'> = {
          windowsHide: true, execArgv: ['--max-old-space-size=512'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          env: await embeddingChildEnvironment(),
        }
        worker = fork(existsSync(built) ? built : new URL('./embedding-worker.mjs', import.meta.url), [], options)
      }
      for (let start = 0; start < missing.length; start += EMBEDDING_BATCH_SIZE) {
        signal.throwIfAborted()
        const indices = missing.slice(start, start + EMBEDDING_BATCH_SIZE), texts = indices.map(i => units[i].text)
        const values = worker ? await this.localBatch(worker, texts, job) : await this.remoteBatch(texts, signal)
        if (!Array.isArray(values) || values.length !== texts.length) throw new Error('Embedding batch count mismatch')
        const entries = new Map<string, string>()
        for (let offset = 0; offset < indices.length; offset++) {
          signal.throwIfAborted()
          const i = indices[offset], vector = normalizeVector(values[offset])
          vectors[i] = vector
          const value = JSON.stringify(vector)
          await job.memory.writeSemanticCache(keys[i], value)
          entries.set(keys[i], value)
        }
        if (cache && job.status.cache === 'persistent') {
          signal.throwIfAborted()
          try {
            if (cache.writeSemanticCacheBatch) await cache.writeSemanticCacheBatch(entries)
            else for (const [key, value] of entries) {
              signal.throwIfAborted()
              await cache.writeSemanticCache(key, value)
            }
          } catch { signal.throwIfAborted(); job.status.cache = 'memory' }
        }
        job.status.completed += indices.length
      }
      signal.throwIfAborted()
      job.edges = semanticEdges(units, vectors, `${this.config.model}@${this.config.revision}/${this.identity.slice(0, 12)}`, graph.checkpoint, this.config.threshold)
      job.status = { ...job.status, state: 'ready', message: `${job.edges.length} 条跨文件语义候选；相似度不等于确认关系` }
    } finally {
      signal.removeEventListener('abort', kill)
      if (worker) await stopEmbeddingChild(worker)
    }
  }
  private localBatch(worker: ChildProcess, texts: string[], job: Job): Promise<unknown[]> {
    return new Promise((resolveBatch, reject) => {
      const cleanup = () => { clearTimeout(timer); worker.off('message', message); worker.off('error', failure); worker.off('exit', failure); job.abort.signal.removeEventListener('abort', failure) }
      const failure = () => { cleanup(); reject(new Error('Embedding worker stopped')) }
      const message = (data: { progress?: string; error?: string; vectors?: unknown[]; diagnostic?: unknown }) => {
        if (data.progress) { job.status.message = data.progress; return }
        cleanup(); if (data.error || !data.vectors) reject(Object.assign(new Error('Embedding worker failed'), {
          embeddingFailure: data.error, embeddingDiagnostic: readEmbeddingDiagnostic(data.diagnostic),
        })); else resolveBatch(data.vectors)
      }
      const timer = setTimeout(() => { failure(); worker.kill('SIGTERM') }, 180_000)
      worker.on('message', message); worker.once('error', failure); worker.once('exit', failure)
      job.abort.signal.addEventListener('abort', failure, { once: true })
      if (job.abort.signal.aborted) { failure(); return }
      worker.send({ texts, config: this.config }, error => { if (error) failure() })
    })
  }
  private async remoteBatch(texts: string[], signal: AbortSignal): Promise<unknown[]> {
    const response = await fetch(this.config.endpoint!, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}) }, body: JSON.stringify({ model: this.config.model, input: texts.map(t => this.config.prefix + t) }), signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) })
    if (!response.ok) throw new Error('Remote embedding request failed')
    const data = await response.json() as { data?: { index: number; embedding: unknown[] }[] }
    if (!Array.isArray(data.data) || data.data.length !== texts.length || new Set(data.data.map(d => d.index)).size !== texts.length || data.data.some(d => !Number.isInteger(d.index) || d.index < 0 || d.index >= texts.length)) throw new Error('Invalid remote embedding response')
    return data.data.sort((a, b) => a.index - b.index).map(d => d.embedding)
  }
}
