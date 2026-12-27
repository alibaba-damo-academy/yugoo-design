/** Reusable original text, never a prior review conclusion or coverage claim. */
import type { GitVersioning } from './git.ts'
import { designReviewDepth, type DesignReviewDepth } from './design-review-depth.ts'

// Shared with the existing immutable review reader; optional reuse does not
// authorize whole-blob reads beyond its ordinary preparation budget.
export const ADVISORY_SOURCE_READ_LIMITS = Object.freeze({ fileBytes: 1_048_576, totalBytes: 8_388_608 })

export type AdvisoryEvidenceOffsetUnit = 'unicode-code-points' | 'utf16-code-units'

/** A successfully delivered original-text range, recorded by its Host adapter. */
export interface AdvisoryEvidenceReadReceipt {
  readonly path: string
  readonly oid: string
  readonly offset: number
  readonly length: number
  readonly offsetUnit: AdvisoryEvidenceOffsetUnit
  readonly totalCharacters: number
}

/** Observation provenance only; it grants no current review completion. */
export interface AdvisoryEvidenceBatch {
  readonly projectId: string
  readonly sourceCheckpoint: string
  readonly profile: string
  readonly depth: DesignReviewDepth
  readonly runId: string
  readonly reads: readonly AdvisoryEvidenceReadReceipt[]
}

function record(value: unknown, fields: readonly string[], label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error(`${label}: expected a plain object`)
  }
  const data = value as Record<string, unknown>
  if (Object.keys(data).length !== fields.length || fields.some(field => !Object.hasOwn(data, field))) {
    throw new Error(`${label}: invalid fields`)
  }
  return data
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error(`${label}: expected nonempty text without control characters`)
  }
  return value
}

function oid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(value)) {
    throw new Error(`${label}: expected a full Git object id`)
  }
  return value
}

function integer(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${label}: expected a non-negative safe integer`)
  }
  return value as number
}

function splitsSurrogate(content: string): boolean {
  const first = content.charCodeAt(0), last = content.charCodeAt(content.length - 1)
  return first >= 0xdc00 && first <= 0xdfff || last >= 0xd800 && last <= 0xdbff
}

/** Strictly parse a canonical Design source range, including its paging unit. */
export function parseAdvisoryEvidenceReadReceipt(value: unknown): AdvisoryEvidenceReadReceipt {
  const data = record(value, ['path', 'oid', 'offset', 'length', 'offsetUnit', 'totalCharacters'], 'advisory evidence read')
  const path = text(data.path, 'advisory evidence read.path')
  if (path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..' || part.includes(':'))
    || !(path === 'project.json' || path.startsWith('design_files/'))) {
    throw new Error('advisory evidence read.path: expected a canonical project-relative source file')
  }
  const offset = integer(data.offset, 'advisory evidence read.offset')
  const length = integer(data.length, 'advisory evidence read.length')
  const totalCharacters = integer(data.totalCharacters, 'advisory evidence read.totalCharacters')
  if (offset > totalCharacters || length > totalCharacters - offset) {
    throw new Error('advisory evidence read: range exceeds original text')
  }
  if (data.offsetUnit !== 'unicode-code-points' && data.offsetUnit !== 'utf16-code-units') {
    throw new Error('advisory evidence read.offsetUnit: unknown paging unit')
  }
  return Object.freeze({ path, oid: oid(data.oid, 'advisory evidence read.oid'), offset, length,
    offsetUnit: data.offsetUnit, totalCharacters })
}

/** Normalize only an adapter-observed successful page, not an attempted read. */
export function advisoryEvidenceReceiptFromPage(input: {
  readonly path: string
  readonly oid: string
  readonly offset: number
  readonly content: string
  readonly offsetUnit: AdvisoryEvidenceOffsetUnit
  readonly totalCharacters: number
}): AdvisoryEvidenceReadReceipt {
  if (typeof input.content !== 'string') throw new Error('advisory evidence page.content: expected original text')
  if (input.offsetUnit === 'utf16-code-units' && splitsSurrogate(input.content)) {
    throw new Error('advisory evidence page.content: range splits a surrogate pair')
  }
  return parseAdvisoryEvidenceReadReceipt({ path: input.path, oid: input.oid, offset: input.offset,
    length: input.offsetUnit === 'unicode-code-points' ? Array.from(input.content).length : input.content.length,
    offsetUnit: input.offsetUnit, totalCharacters: input.totalCharacters })
}

/** Parse persisted observations; no conclusions or duplicated full text fit here. */
export function parseAdvisoryEvidenceBatch(value: unknown): AdvisoryEvidenceBatch {
  const data = record(value, ['projectId', 'sourceCheckpoint', 'profile', 'depth', 'runId', 'reads'], 'advisory evidence batch')
  if (!Array.isArray(data.reads)) throw new Error('advisory evidence batch.reads: expected an array')
  return Object.freeze({ projectId: text(data.projectId, 'advisory evidence batch.projectId'),
    sourceCheckpoint: oid(data.sourceCheckpoint, 'advisory evidence batch.sourceCheckpoint'),
    profile: text(data.profile, 'advisory evidence batch.profile'), depth: designReviewDepth(data.depth ?? ''),
    runId: text(data.runId, 'advisory evidence batch.runId'),
    reads: Object.freeze(data.reads.map(parseAdvisoryEvidenceReadReceipt)) })
}

/** Current original text with its historical observation locator. */
export interface ReusedAdvisoryEvidenceRead extends AdvisoryEvidenceReadReceipt {
  readonly content: string
  readonly sourceCheckpoint: string
}

export interface AdvisoryEvidenceReuseResult {
  readonly projectId: string
  readonly checkpoint: string
  readonly reads: readonly ReusedAdvisoryEvidenceRead[]
  /** Counts of selected ranges, examined invalid ranges, and unselected ranges. */
  readonly stats: Readonly<{ hits: number; invalid: number; unselected: number }>
}

function joinOriginals(a: ReusedAdvisoryEvidenceRead, b: ReusedAdvisoryEvidenceRead): ReusedAdvisoryEvidenceRead | undefined {
  if (a.path !== b.path || a.oid !== b.oid || a.sourceCheckpoint !== b.sourceCheckpoint
    || a.offsetUnit !== b.offsetUnit || a.totalCharacters !== b.totalCharacters) return
  const [left, right] = a.offset <= b.offset ? [a, b] : [b, a]
  const start = right.offset - left.offset
  const overlap = Math.min(left.length - start, right.length)
  if (overlap <= 0) return
  const slice = (text: string, from: number, to?: number) => left.offsetUnit === 'unicode-code-points'
    ? Array.from(text).slice(from, to).join('') : text.slice(from, to)
  if (slice(left.content, start, start + overlap) !== slice(right.content, 0, overlap)) return
  return overlap === right.length ? left
    : { ...left, length: start + right.length, content: left.content + slice(right.content, overlap) }
}

/** Render selected ranges once, preserving their original ranking, budget and observation counts. */
export function modelAdvisoryEvidence(reuse: AdvisoryEvidenceReuseResult): AdvisoryEvidenceReuseResult {
  const spans: ReusedAdvisoryEvidenceRead[] = []
  for (const read of reuse.reads) {
    // One page can bridge several earlier, disjoint pages in any order.
    let span = read, rank = spans.length
    for (let i = spans.length - 1; i >= 0; i--) {
      const joined = joinOriginals(spans[i]!, span)
      if (!joined) continue
      span = joined
      rank = i
      spans.splice(i, 1)
    }
    spans.splice(rank, 0, span)
  }
  return { ...reuse, reads: spans }
}

/**
 * Rebuild caller-ranked observed ranges at a new immutable checkpoint. Git
 * errors and cancellation propagate; unavailable/binary/changed sources do not
 * supply text. maxCharacters selects UTF-16 text units, not a read permission,
 * token ceiling or completeness claim. Discovery and methods remain current
 * per-run inputs, so unchanged reads never suppress new dependency discovery.
 */
export async function reuseAdvisoryEvidence(input: {
  readonly projectId: string
  readonly checkpoint: string
  readonly batches: readonly AdvisoryEvidenceBatch[]
  readonly git: Pick<GitVersioning, 'blobOidAt' | 'readBytesAt'>
  readonly maxCharacters: number
  readonly signal: AbortSignal
}): Promise<AdvisoryEvidenceReuseResult> {
  const { signal } = input
  signal.throwIfAborted()
  const projectId = text(input.projectId, 'advisory evidence reuse.projectId')
  const checkpoint = oid(input.checkpoint, 'advisory evidence reuse.checkpoint')
  const maxCharacters = integer(input.maxCharacters, 'advisory evidence reuse.maxCharacters')
  const reads: ReusedAdvisoryEvidenceRead[] = []
  const stats = { hits: 0, invalid: 0, unselected: 0 }
  const currentOids = new Map<string, string | undefined>()
  const texts = new Map<string, string | undefined>()
  const budgetSkipped = new Set<string>()
  const selected = new Set<string>()
  let used = 0, sourceBytes = 0
  for (const value of input.batches) {
    const batch = parseAdvisoryEvidenceBatch(value)
    for (const receipt of batch.reads) {
      signal.throwIfAborted()
      if (batch.projectId !== projectId) { stats.invalid++; continue }
      const key = JSON.stringify(receipt)
      if (selected.has(key) || used === maxCharacters || receipt.length > maxCharacters - used || budgetSkipped.has(receipt.path)) {
        stats.unselected++; continue
      }
      if (!currentOids.has(receipt.path)) {
        currentOids.set(receipt.path, await input.git.blobOidAt(checkpoint, receipt.path, signal))
      }
      signal.throwIfAborted()
      if (currentOids.get(receipt.path) !== receipt.oid) { stats.invalid++; continue }
      if (!texts.has(receipt.path)) {
        const maxBytes = Math.min(ADVISORY_SOURCE_READ_LIMITS.fileBytes, ADVISORY_SOURCE_READ_LIMITS.totalBytes - sourceBytes)
        if (maxBytes <= 0) { budgetSkipped.add(receipt.path); stats.unselected++; continue }
        let bytes: Uint8Array | undefined
        try { bytes = await input.git.readBytesAt(checkpoint, receipt.path, signal, maxBytes) }
        catch (error) {
          signal.throwIfAborted()
          // Recognize the existing bounded read diagnostic across source/package
          // copies without swallowing an unrelated I/O failure with similar text.
          const limit = error as { name?: unknown; path?: unknown; size?: unknown; maxBytes?: unknown }
          if (error instanceof Error && limit.name === 'GitBlobSizeLimitError' && limit.path === receipt.path
            && limit.maxBytes === maxBytes && typeof limit.size === 'number' && limit.size > maxBytes) {
            budgetSkipped.add(receipt.path); stats.unselected++; continue
          }
          throw error
        }
        if (bytes !== undefined) {
          if (bytes.length > maxBytes) throw new Error('advisory evidence reuse: source reader exceeded byte budget')
          sourceBytes += bytes.length
        }
        signal.throwIfAborted()
        let content: string | undefined
        if (bytes !== undefined) {
          try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
          catch (error) { if (!(error instanceof TypeError)) throw error }
          if (content?.includes('\0')) content = undefined
        }
        texts.set(receipt.path, content)
      }
      const original = texts.get(receipt.path)
      if (original === undefined) { stats.invalid++; continue }
      const characters = receipt.offsetUnit === 'unicode-code-points' ? Array.from(original) : original
      if (characters.length !== receipt.totalCharacters) { stats.invalid++; continue }
      const slice = characters.slice(receipt.offset, receipt.offset + receipt.length)
      const content = typeof slice === 'string' ? slice : slice.join('')
      if (splitsSurrogate(content)) { stats.invalid++; continue }
      if (content.length > maxCharacters - used) { stats.unselected++; continue }
      selected.add(key)
      reads.push(Object.freeze({ ...receipt, content, sourceCheckpoint: batch.sourceCheckpoint }))
      used += content.length; stats.hits++
    }
  }
  signal.throwIfAborted()
  return Object.freeze({ projectId, checkpoint, reads: Object.freeze(reads), stats: Object.freeze(stats) })
}

/** Same-build controlled comparison: disable preparation/injection, retain capture. */
export function advisoryEvidenceReuseEnabled(): boolean {
  return process.env.YUGOO_ADVISORY_EVIDENCE_REUSE !== 'off'
}
