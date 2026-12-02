/** Transport only: never starts a second model or edits a Codex transcript. */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Duplex } from 'node:stream'
import { unknownDeliveryError, notificationSetupError } from './notification-delivery.mjs'
import { messagePreview } from './message-delivery.mjs'

export function requireThreadId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('An exact Codex thread UUID is required; session names are not a safe binding.')
  }
  return value
}

export function createCodexConnection(threadId, connect = openNativeConnection, { remote } = {}) {
  requireThreadId(threadId)
  if (remote !== undefined && (typeof remote !== 'string' || !remote.startsWith('unix:///') || remote.length <= 8 || /[\r\n\0]/.test(remote))) {
    throw new Error('Codex remote must be an explicit unix:///absolute/socket path.')
  }
  const lifetime = new AbortController()
  let observing
  async function initializeConnection() {
    let client
    let stage = 'proxy-connect'
    try {
      client = await connect(['app-server', 'proxy',
        ...(remote === undefined ? [] : ['--sock', remote.slice('unix://'.length)])], { signal: lifetime.signal })
      stage = 'initialize'
      await client.request('initialize', { clientInfo: { name: 'design_companion', version: '0.1.0' }, capabilities: { experimentalApi: true } })
      client.notify('initialized', {})
      return client
    } catch (error) {
      // No queue call exists in setup. Preserve only our allowlisted handshake
      // stage; raw child/RPC errors must never reach a browser or CLI receipt.
      try { await client?.close() } catch { /* Keep the setup failure. */ }
      throw notificationSetupError({ stage: stage === 'proxy-connect' && error?.stage === 'websocket-handshake' ? error.stage : stage,
        transportCategory: error?.transportCategory, rpcCode: error?.rpcCode })
    }
  }
  return {
    host: 'codex', threadId,
    close() { lifetime.abort(); return observing?.then(client => client.close()).catch(() => {}) },
    async probe() {
      const client = await initializeConnection()
      try {
        const value = await client.request('thread/read', { threadId, includeTurns: false })
        // This verifies exact native thread/API reachability, not TUI liveness
        // or execution. A notLoaded proxy view must not resume the user's TUI.
        return { status: value?.thread?.id === threadId ? 'available' : 'unknown' }
      } finally { await client.close() }
    },
    async send(text, metadata = {}) {
      if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 128 * 1024) {
        throw new Error('Codex message must contain 1–131072 bytes.')
      }
      const client = await initializeConnection()
      let addAttempted = false
      let queuedSubmissionId
      const clientUserMessageId = typeof metadata.requestId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(metadata.requestId) ? metadata.requestId : randomUUID()
      const stage = 'queue-add'
      const lastConfirmed = 'initialized'
      try {
        // Match the native `codex queue` primitive. A regular local TUI owns its
        // runtime separately and consumes the durable queue; the proxy can read
        // that same thread as notLoaded. That is not an admission failure.
        // Never resume it or start a turn in this transport's app server.
        addAttempted = true
        const added = await client.request('thread/queue/add', {
          threadId, clientUserMessageId, input: [{ type: 'text', text, text_elements: [] }],
        })
        queuedSubmissionId = added.queuedSubmission?.id
        if (typeof queuedSubmissionId !== 'string' || !queuedSubmissionId) throw Object.assign(new Error('Missing queued submission ID.'), { transportCategory: 'invalid-response' })
        // Acceptance is durable queue insertion only. The original host owns
        // execution, approvals, errors and completion; an offline host may not
        // consume this yet. Unknown delivery is never retried automatically.
        return { accepted: true, threadId, queuedSubmissionId, clientUserMessageId, status: 'queued' }
      } catch (error) {
        if (addAttempted) {
          throw unknownDeliveryError({ stage, lastConfirmed, clientUserMessageId, queuedSubmissionId,
            transportCategory: error?.transportCategory, rpcCode: error?.rpcCode })
        }
        throw error
      } finally { await client.close() }
    },
    async readMessageDeliveries(records) {
      observing ??= initializeConnection().catch(error => { observing = undefined; throw error })
      const client = await observing
      try {
        const updates = new Map()
        let cursor
        do {
          const page = await client.request('thread/queue/list', { threadId, limit: 100, ...(cursor ? { cursor } : {}) })
          for (const item of page.data) updates.set(item.clientUserMessageId, {
            id: item.clientUserMessageId,
            text: messagePreview(item.input.filter(block => block.type === 'text').map(block => block.text).join('\n')),
            submission: 'queued', consumption: 'pending',
            receipt: { accepted: true, status: 'queued', threadId, queuedSubmissionId: item.id, clientUserMessageId: item.clientUserMessageId },
          })
          cursor = page.nextCursor
        } while (cursor)
        const missing = records.filter(record => record.receipt?.clientUserMessageId && record.consumption !== 'consumed' && !updates.has(record.receipt.clientUserMessageId))
        if (missing.length) {
          const wanted = new Map(missing.map(record => [record.receipt.clientUserMessageId, record]))
          const timestamps = missing.map(record => Date.parse(record.createdAt))
          const oldest = timestamps.every(Number.isFinite) ? Math.min(...timestamps) : undefined
          cursor = undefined
          do {
            const page = await client.request('thread/turns/list', { threadId, limit: 20, itemsView: 'summary', ...(cursor ? { cursor } : {}) })
            for (const turn of page.data) for (const item of turn.items) {
              if (item.type !== 'userMessage' || !wanted.has(item.clientId)) continue
              const record = wanted.get(item.clientId)
              updates.set(record.id, { id: record.id, consumption: 'consumed', evidence: { turnId: turn.id, itemId: item.id } })
              wanted.delete(item.clientId)
            }
            cursor = page.nextCursor
            if (!wanted.size || Number.isFinite(oldest) && page.data.some(turn => turn.startedAt !== null && turn.startedAt * 1000 < oldest)) break
          } while (cursor)
          for (const record of wanted.values()) updates.set(record.id, { id: record.id, consumption: 'unconfirmed' })
        }
        return [...updates.values()]
      } catch (error) {
        observing = undefined
        await client.close()
        throw error
      }
    },
  }
}

// Standard WebSocket framing over the native proxy; no daemon path discovery,
// credentials, provider overrides, transcript edits, or second model process.
export async function openNativeConnection(args, { WebSocket, spawnProxy = spawn, signal, forceProxyTermination = true } = {}) {
  WebSocket ??= (await import('ws')).default
  if (signal?.aborted) throw notificationSetupError({ stage: 'proxy-connect', transportCategory: 'disconnected' })
  let child
  try { child = spawnProxy('codex', args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'] }) }
  catch { throw notificationSetupError({ stage: 'proxy-connect', transportCategory: 'disconnected' }) }
  child.stderr.resume() // Never forward server credentials or notification bodies.
  const stream = Duplex.from({ readable: child.stdout, writable: child.stdin })
  let socket
  let opened = false
  const pending = new Map()
  let nextId = 0
  let failure
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    signal?.removeEventListener('abort', abort)
    socket?.terminate()
    stream.destroy()
    child.stdin.destroy()
    child.stdout.destroy()
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM') // Only our proxy, never its server.
      if (forceProxyTermination) {
        const force = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }, 1000)
        force.unref()
        child.once('exit', () => clearTimeout(force))
      }
    }
  }
  const fail = (category, stage = 'websocket-handshake') => {
    const transportCategory = ['protocol', 'send-failed', 'message-too-large'].includes(category) ? category : 'disconnected'
    failure ??= opened ? Object.assign(new Error('Codex native notification transport disconnected.'), { transportCategory })
      : notificationSetupError({ stage, transportCategory })
    for (const waiter of pending.values()) waiter.reject(failure)
    pending.clear()
    dispose()
  }
  const abort = () => fail('disconnected')
  // Suppress raw error details: they can contain bodies or private server data.
  child.on('error', () => fail('disconnected', 'proxy-connect'))
  child.on('exit', () => fail('disconnected', 'proxy-connect'))
  stream.on('error', () => fail('disconnected', 'proxy-connect'))
  try {
    socket = new WebSocket('ws://localhost/', { createConnection: () => stream, perMessageDeflate: false, maxPayload: 1024 * 1024 })
    socket.on('error', error => fail(error?.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH' ? 'message-too-large' : 'disconnected'))
    socket.on('close', () => fail('disconnected'))
    socket.on('message', bytes => {
      let response
      try { response = JSON.parse(bytes.toString()) } catch { fail('protocol'); return }
      if (!Object.hasOwn(response, 'id') || !pending.has(response.id)) return
      const waiter = pending.get(response.id)
      pending.delete(response.id)
      if (response.error) waiter.reject(Object.assign(new Error('Codex native notification request was rejected.'), {
        transportCategory: 'rpc-rejected',
        ...(Number.isInteger(response.error.code) && response.error.code >= -2147483648 && response.error.code <= 2147483647 ? { rpcCode: response.error.code } : {}),
      }))
      else waiter.resolve(response.result)
    })
    await new Promise((resolve, reject) => {
      pending.set('open', { reject })
      socket.once('open', () => { opened = true; pending.delete('open'); resolve() })
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
    })
    return {
      request(method, params) {
        if (failure || disposed) return Promise.reject(failure ?? new Error('Codex native connection closed.'))
        return new Promise((resolve, reject) => {
          const id = ++nextId
          pending.set(id, { resolve, reject })
          try { socket.send(JSON.stringify({ id, method, params })) } catch { fail('send-failed') }
        })
      },
      notify(method, params) {
        if (failure || disposed) throw failure ?? new Error('Codex native connection closed.')
        socket.send(JSON.stringify({ method, params }))
      },
      close() { dispose() },
    }
  } catch {
    failure ??= notificationSetupError({ stage: 'websocket-handshake', transportCategory: 'disconnected' })
    dispose()
    throw failure
  }
}
