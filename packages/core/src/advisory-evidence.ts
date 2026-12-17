/** Bounded immutable evidence for reviewers; no filesystem or execution capability. */
import { createHash } from 'node:crypto'
import { designTextAnchors, diagramLines, diagramSources } from './design-record-evidence.ts'
import { GitBlobSizeLimitError, type GitVersioning } from './git.ts'
import { parseDesignProjectJson, type DesignProjectKitPin } from './design-project.ts'
import type { DesignKit } from './types.ts'
import type { DesignBundleContent } from './kit-loader.ts'
import { pageDesignSkillResource, type DesignSkillResourcePage } from './dsh-producer-design-tools.ts'

import { ADVISORY_SOURCE_READ_LIMITS, type AdvisoryEvidenceReadReceipt, type AdvisoryEvidenceReuseResult } from './advisory-evidence-reuse.ts'

const MAX_FILE_BYTES = ADVISORY_SOURCE_READ_LIMITS.fileBytes
const MAX_TOTAL_BYTES = ADVISORY_SOURCE_READ_LIMITS.totalBytes
const MAX_FILES = 2048
const MAX_READS = 256
const MAX_DISCOVERY_BYTES = 131_072

// Only a match to the standard indentation and line breaks proves that each
// JSON property/element starts on its own line. Other layouts keep plain hits.
function* jsonLineOwners(source: string): Generator<string | undefined, void> {
  let root: unknown
  try {
    root = JSON.parse(source)
    if (JSON.stringify(root, null, 2) !== source.trimEnd()) return
  } catch { return }
  function* visit(value: unknown, pointer: string): Generator<string | undefined, void> {
    yield pointer || undefined
    if (!value || typeof value !== 'object') return
    const entries = Object.entries(value)
    for (const [key, child] of entries) {
      const part = key.replaceAll('~', '~0').replaceAll('/', '~1')
      yield* visit(child, pointer + '/' + part)
    }
    if (entries.length) yield undefined // closing brace or bracket
  }
  yield* visit(root, '')
}

/** Locate an exact quote in a complete original. Ambiguous text has no single location. */
export function quotedSourceLocation(page: AdvisoryFactSnapshot['files'][number], quote: string) {
  if (!page.complete || page.offset !== 0 || !quote || quote.includes('\n')) return
  const at = page.content.indexOf(quote)
  if (at < 0 || at !== page.content.lastIndexOf(quote)) return
  const line = page.content.slice(0, at).split('\n').length
  const pointer = page.path.endsWith('.json') ? [...jsonLineOwners(page.content)][line - 1] : undefined
  return { path: page.path, line, ...(pointer && pointer.length <= 160 ? { pointer } : {}) }
}

// Keep the literal hit and its coordinates exact. A short adjacent control
// and help line can explain a field constraint without another page read.
function followingFieldLines(lines: string[], index: number): string[] | undefined {
  const label = lines[index]
  if (!/^\s*<label\b[^>]*>.*<\/label>\s*$/i.test(label)) return
  const control = lines[index + 1]
  const help = lines[index + 2]
  if (!control || !help || !/^\s*<(?:input|textarea|select)\b/i.test(control)
    || /^\s*<\//.test(help) || /<(?:label|input|textarea|select|button|script|style)\b/i.test(help)) return
  if (Array.from(label + '\n' + control + '\n' + help).length <= 500) return [control, help]
}

// Quote one bounded neighbourhood of the same field ID. This is a source
// locator only: neither JS variable scope nor the effect of a handler is inferred.
function quotedFieldContext(lines: string[], index: number, term: string) {
  const id = /\sfor\s*=\s*(["'])([^"']+)\1/i.exec(lines[index])?.[2]
  const controlId = /\sid\s*=\s*(["'])([^"']+)\1/i
  if (!id || controlId.exec(lines[index + 1])?.[2] !== id) return
  const lookup = /^\s*(?:(?:const|var|let)\s+[\w$]+\s*=\s*)?document\.getElementById\(\s*(["'])([^"']+)\1\s*\)/
  let inScript = false
  let start = -1
  for (const [i, line] of lines.entries()) {
    if (i !== index + 1 && controlId.exec(line)?.[2] === id) return
    if (/^\s*<script\b[^>]*>\s*$/i.test(line)) inScript = true
    if (/<\/script\s*>/i.test(line)) inScript = false
    if (inScript && lookup.exec(line)?.[2] === id) {
      if (start >= 0) return
      start = i
    }
  }
  if (start < 0) return
  let text = ''
  for (const line of lines.slice(start, start + 24)) {
    if (/<\/script\s*>/i.test(line) || line.includes(term)) break
    const next = text ? text + '\n' + line : line
    if (Buffer.byteLength(next) > 768) break
    text = next
  }
  if (text) {
    const offset = lines.slice(0, start).reduce((sum, line) => sum + Array.from(line).length + 1, 0)
    return { line: start + 1, offset, text }
  }
}

function individualSearchTerms(text: string): string[] {
  if (!text.includes('|')) return []
  const terms = [...new Set(text.split('|').map(term => term.trim()))]
  return terms.length > 1 && terms.length <= 100 && terms.every(term => /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*$/u.test(term)) ? terms : []
}

// Small input eligibility; preparation shares the ordinary read/byte budgets.
const SMALL_SNAPSHOT_FILES = 4
const SMALL_SNAPSHOT_RAW_BYTES = 32_768
const SMALL_SNAPSHOT_SERIALIZED_BYTES = 32_768

/** Only a decoder invoked for optional text preparation may emit this result. */
class UnsupportedSnapshotText extends Error {}

function decodeFactText(bytes: Uint8Array, forSnapshot = false): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch (error) {
    if (forSnapshot && error instanceof TypeError) {
      throw new UnsupportedSnapshotText('advisory evidence: snapshot requires UTF-8 text', { cause: error })
    }
    throw error
  }
}

/**
 * All literal overlaps of at least two code points, without nested copies.
 * For a given start, the longest match seen so far can only grow. Its suffix
 * is also a match, even when the next file contains no part of that suffix.
 * This bounds the number of substring probes per file to twice the length
 * of the addition. Never concatenate sources across file boundaries.
 */
function literalOverlaps(quote: string, sources: readonly string[]): string[] {
  const chars = Array.from(quote)
  const ends = chars.map((_, i) => i + 1)
  for (const source of sources) {
    for (let i = 0; i + 1 < chars.length; i++) {
      let end = Math.max(ends[i]!, ends[i - 1] ?? 0)
      while (end < chars.length && source.includes(chars.slice(i, end + 1).join(''))) end++
      ends[i] = end
    }
  }
  const spans = [...new Set(ends.flatMap((end, i) => end > i + 1 && end > (ends[i - 1] ?? 0)
    ? [chars.slice(i, end).join('')] : []))]
  return spans.filter(span => !spans.some(other => span !== other && other.includes(span)))
}

/** Exact original facts, complete across every path in the immutable manifest. */
export interface AdvisoryFactSnapshot {
  readonly project: string
  readonly checkpoint: string
  readonly complete: true
  readonly files: readonly Readonly<DesignSkillResourcePage & { checkpoint: string; path: string; oid?: string; offsetUnit?: 'unicode-code-points' }>[]
}

export interface AdvisoryEvidence {
  readonly manifest: Readonly<Record<string, unknown>>
  /** Page the same pinned discovery index; never substitutes live Kit resources. */
  discover?(options: { kind: 'files' | 'bundles' | 'resources'; bundle?: string; prefix?: string; offset?: number; limit?: number }, signal: AbortSignal): unknown
  /** Optional owner preparation; an ineligible snapshot leaves bound reads intact. */
  additionContext?(owner: string, quote: string, signal: AbortSignal, maxBytes?: number): Promise<string | undefined>
  readSmallSnapshot?(signal: AbortSignal): Promise<AdvisoryFactSnapshot | undefined>
  /** First pages of current located facts, never complete-project coverage. */
  readStartingPages?(paths: readonly string[], options: { readonly maxBytes: number; readonly existingReads: readonly AdvisoryEvidenceReadReceipt[] },
    signal: AbortSignal): Promise<AdvisoryFactSnapshot['files']>
  list(prefix: string): readonly string[]
  read(path: string, offset: number, maxChars: number, signal: AbortSignal): Promise<unknown>
  search(text: string, signal: AbortSignal, options?: { includeFieldContext: boolean; preparation?: boolean }): Promise<unknown>
  resource(bundle: string, path: string, offset: number, maxChars: number, signal: AbortSignal): unknown
}

/** Prepare one bounded first input through the existing immutable reader. */
export async function prepareAdvisoryStartingInput(evidence: AdvisoryEvidence, paths: readonly string[],
  previous: AdvisoryEvidenceReuseResult | undefined, signal: AbortSignal): Promise<{
    readonly pages: AdvisoryFactSnapshot['files']; readonly reusedEvidence?: AdvisoryEvidenceReuseResult
  }> {
  signal.throwIfAborted()
  if (!paths.length) return { pages: [], ...(previous === undefined ? {} : { reusedEvidence: previous }) }
  const maxBytes = 32_768
  const envelopeBytes = Buffer.byteLength(JSON.stringify({ checkpoint: evidence.manifest.checkpoint, files: [] }), 'utf8') - 2
  // Current owner first, then the caller's actual related locators. History
  // fills only the space left by those current original pages.
  const pages = await evidence.readStartingPages?.(paths,
    { maxBytes: maxBytes - envelopeBytes, existingReads: [] }, signal) ?? []
  const currentBytes = pages.length ? Buffer.byteLength(JSON.stringify({ checkpoint: evidence.manifest.checkpoint, files: pages }), 'utf8') : 0
  let reusedEvidence = previous
  if (previous) {
    const reads: typeof previous.reads[number][] = []
    const selected = (values: typeof reads) => ({ ...previous, reads: values,
      stats: { ...previous.stats, hits: values.length, unselected: previous.stats.unselected + previous.reads.length - values.length } })
    for (const original of previous.reads) {
      // Starting pages cover a prefix. Reuse only the remaining interval of
      // the same immutable source, in the original receipt's coordinate unit.
      const page = pages.find(p => p.offset === 0 && p.path === original.path && p.oid === original.oid)
      let read = original
      if (page) {
        const points = original.offsetUnit === 'unicode-code-points'
        const end = points ? Array.from(page.content).length : page.content.length
        const overlap = end - original.offset
        if (overlap >= original.length) continue
        if (overlap > 0) {
          const content = points ? Array.from(original.content).slice(overlap).join('') : original.content.slice(overlap)
          read = { ...original, offset: end, length: original.length - overlap, content }
        }
      }
      const bytes = Buffer.byteLength(JSON.stringify(selected([...reads, read])), 'utf8')
      if (currentBytes + bytes <= maxBytes) reads.push(read)
    }
    reusedEvidence = selected(reads)
  }
  signal.throwIfAborted()
  return { pages, ...(reusedEvidence === undefined ? {} : { reusedEvidence }) }
}

function path(value: string): string {
  if (!value || value.length > 1024 || value.includes('\\') || /[\u0000-\u001f]/.test(value) || value.startsWith('/')
    || value.split('/').some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error('advisory evidence: expected a confined logical path')
  }
  return value
}

/** Resolve the commit's own content pin through the existing immutable catalog. */
export async function createAdvisoryEvidence(input: {
  git: Pick<GitVersioning, 'listPathsAt' | 'readBytesAt'> & Partial<Pick<GitVersioning, 'blobOidAt'>>
  commit: string
  projectId: string
  resolveKit(pin: DesignProjectKitPin): DesignKit | undefined
  resolveBundle(pin: { name: string; version: string }): DesignBundleContent | undefined
  signal: AbortSignal
}): Promise<AdvisoryEvidence> {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.commit)) throw new Error('advisory evidence: full commit OID required')
  const metadataBytes = await input.git.readBytesAt(input.commit, 'project.json', input.signal, MAX_FILE_BYTES)
  if (!metadataBytes) throw new Error('advisory evidence: committed project.json is unavailable')
  const metadata = parseDesignProjectJson(Buffer.from(metadataBytes).toString('utf8'))
  if (metadata.id !== input.projectId || !metadata.kit) throw new Error('advisory evidence: committed project identity/Kit pin mismatch')
  const kit = input.resolveKit(metadata.kit)
  if (!kit || kit.name !== metadata.kit.name || kit.version !== metadata.kit.version) {
    throw new Error('advisory evidence: exact committed Kit is unavailable')
  }
  const paths = (await input.git.listPathsAt(input.commit, input.signal)).filter(p =>
    p === 'project.json' || (p.startsWith('design_files/')))
  if (paths.length > MAX_FILES) throw new Error('advisory evidence: snapshot exceeds file limit')
  const allowed = new Set(paths.map(path))
  const cache = new Map<string, string>([['project.json', Buffer.from(metadataBytes).toString('utf8')]])
  let total = metadataBytes.length, reads = 0
  let reading: Promise<unknown> = Promise.resolve()
  const charge = () => { if (++reads > MAX_READS) throw new Error('advisory evidence: read budget exhausted') }
  const textAt = async (name: string, signal: AbortSignal, snapshotMaxBytes?: number) => {
    signal.throwIfAborted()
    if (!allowed.has(path(name))) throw new Error('advisory evidence: path is outside the pinned snapshot')
    if (cache.has(name)) return cache.get(name)!
    const operation = reading.then(async () => {
      signal.throwIfAborted()
      if (cache.has(name)) return cache.get(name)!
      const remaining = MAX_TOTAL_BYTES - total
      if (remaining <= 0) throw new Error('advisory evidence: byte budget exhausted')
      const bytes = await input.git.readBytesAt(input.commit, name, signal, Math.min(MAX_FILE_BYTES, remaining, snapshotMaxBytes ?? MAX_FILE_BYTES))
      signal.throwIfAborted()
      if (!bytes) throw new Error('advisory evidence: committed file is unavailable')
      total += bytes.length
      const text = decodeFactText(bytes, snapshotMaxBytes !== undefined)
      cache.set(name, text)
      return text
    })
    reading = operation.catch(() => {})
    return operation
  }
  const resources = new Map<string, Readonly<{ text: string; representation: string; name: string; version: string; sha256: string }>>()
  const bundles = kit.skills.map(skill => {
    const identity = skill.catalogName ?? skill.name
    const content = input.resolveBundle({ name: identity, version: String(skill.version) })
    if (metadata.kit!.bundles?.[identity] !== undefined && !content) {
      throw new Error('advisory evidence: exact overridden Bundle is unavailable')
    }
    if (content && (content.skill.name !== skill.name || content.skill.version !== skill.version
      || (content.skill.catalogName ?? content.skill.name) !== identity)) {
      throw new Error('advisory evidence: Bundle binding/version mismatch')
    }
    const values: Record<string, { text: string; representation: string }> = {}
    for (const [key, value] of Object.entries(content?.resources ?? {})) {
      values[path(key)] = { text: value, representation: 'loaded-resource' }
    }
    // Legacy embedded Bundles already have parsed methods/schema in the same
    // loader. Label these projections; never invent raw definition-file bytes.
    if (!values['SKILL.md'] && skill.content.trim()) values['SKILL.md'] = { text: skill.content, representation: 'loaded-method-body-projection' }
    if (!values['schema.yaml'] && typeof skill.metadata?.schemaYaml === 'string') values['schema.yaml'] = {
      text: skill.metadata.schemaYaml, representation: 'loaded-schema-projection',
    }
    if (!values['validation.yaml'] && typeof skill.metadata?.validationYaml === 'string') values['validation.yaml'] = {
      text: skill.metadata.validationYaml, representation: 'loaded-validation-projection',
    }
    if (!values['schema.yaml'] && skill.metadata?.schemaDocument) values['schema.yaml'] = {
      text: JSON.stringify(skill.metadata.schemaDocument, null, 2), representation: 'loaded-schema-projection',
    }
    for (const [key, value] of Object.entries(kit.resources)) {
      if (key.startsWith(`${skill.name}/`)) values[path(key.slice(skill.name.length + 1))] ??= { text: value, representation: 'loaded-resource' }
    }
    const entries = Object.entries(values).map(([key, value]) => {
      const sha256 = createHash('sha256').update(value.text).digest('hex')
      resources.set(`${skill.name}/${key}`, Object.freeze({ ...value, name: identity, version: String(skill.version), sha256 }))
      return { path: key, representation: value.representation,
        sha256 }
    })
    return { bindingKey: skill.name, name: identity, version: skill.version, resources: entries }
  })
  const requireBundle = (bindingKey: string) => {
    const bundle = bundles.find(item => item.bindingKey === bindingKey)
    if (!bundle) throw new Error('advisory evidence: pinned Bundle bindingKey is unavailable. Use list(kind="bundles") for exact bindingKey values.')
    return bundle
  }
  // Review targets are owning bindings with saved evidence at this checkpoint,
  // not just Bundles that happened to publish through the current Journal.
  const facetRefs = Object.freeze(bundles.filter(bundle => paths.some(name =>
    name.startsWith(`design_files/${bundle.bindingKey}/`))).map(bundle => bundle.bindingKey))
  const fullManifest = { project: input.projectId, checkpoint: input.commit, kit: metadata.kit,
    paths, bundles, facetRefs, authority: 'Project facts: committed Design Files. Bundle resources: method/schema only, never new project facts.' }
  const serializedManifest = JSON.stringify(fullManifest)
  const manifestRevision = createHash('sha256').update(serializedManifest).digest('hex')
  // The response bound applies to each discovery page, not the size of an
  // installed Kit's complete index. Small indexes keep their complete form. Large
  // Kits discover every original entry with the existing list capability.
  const manifest = Object.freeze(Buffer.byteLength(serializedManifest) <= MAX_DISCOVERY_BYTES ? fullManifest : {
    project: input.projectId, checkpoint: input.commit, kit: metadata.kit, facetRefs, authority: fullManifest.authority,
    discovery: { complete: false, manifestRevision, tool: 'list', kinds: ['files', 'bundles', 'resources'],
      files: paths.length, bundles: bundles.length, resources: resources.size,
      instruction: 'Use list with kind=files or bundles, then kind=resources and the exact bindingKey. Follow nextOffset until complete=true. Resource pages retain original paths, representations and SHA256; read_skill_resource reads their exact bytes.' },
  })
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_DISCOVERY_BYTES) throw new Error('advisory evidence: discovery identity exceeds limit')
  const pageIdentity = async (name: string, signal: AbortSignal) => input.git.blobOidAt
    ? { oid: await input.git.blobOidAt(input.commit, name, signal), offsetUnit: 'unicode-code-points' as const } : {}
  return Object.freeze({
    manifest,
    discover(options: Parameters<NonNullable<AdvisoryEvidence['discover']>>[0], signal: AbortSignal) {
      signal.throwIfAborted(); charge()
      const { kind, bundle, prefix = '', offset = 0, limit = 30 } = options
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new Error('advisory evidence: invalid discovery page')
      }
      if (prefix !== '') path(prefix.replace(/\/$/, ''))
      let entries: readonly unknown[]
      if (kind === 'files' && bundle === undefined) entries = paths.filter(name => name.startsWith(prefix))
      else if (kind === 'bundles' && bundle === undefined && prefix === '') entries = bundles.map(({ resources, ...pin }) => ({ ...pin, resourceCount: resources.length }))
      else if (kind === 'resources' && typeof bundle === 'string') {
        entries = requireBundle(bundle).resources.filter(item => item.path.startsWith(prefix))
      } else throw new Error('advisory evidence: invalid discovery kind or Bundle')
      if (offset > entries.length) throw new Error('advisory evidence: discovery offset exceeds index')
      const page: unknown[] = []
      const result = () => ({ project: input.projectId, checkpoint: input.commit, manifestRevision, kind,
        ...(bundle === undefined ? {} : { bundle }), offset, total: entries.length, entries: page,
        complete: offset + page.length === entries.length,
        nextOffset: offset + page.length === entries.length ? null : offset + page.length })
      for (const entry of entries.slice(offset, offset + limit)) {
        page.push(entry)
        if (Buffer.byteLength(JSON.stringify(result())) > MAX_DISCOVERY_BYTES) { page.pop(); break }
      }
      if (offset < entries.length && page.length === 0) throw new Error('advisory evidence: discovery entry exceeds limit')
      signal.throwIfAborted()
      return result()
    },
    async additionContext(owner: string, quote: string, signal: AbortSignal, maxBytes = Infinity) {
      signal.throwIfAborted()
      const saved = cache.get(owner)
      if (!saved || paths.length > 64 || quote.length < 12 || quote.length > 160) return
      const at = saved.indexOf(quote)
      if (at < 0 || at !== saved.lastIndexOf(quote)) return
      // Only anchor a literal addition in a previously populated field.
      const prefix = saved.slice(Math.max(saved.lastIndexOf('\n', at) + 1, at - 160), at).replace(/^\s*"[^"]+":\s*"/u, '')
      const anchors = designTextAnchors(prefix)
      if (anchors.length < 2) return
      const terms = new Set([...quote.matchAll(/(?=(\p{Script=Han}{2}))|([a-zA-Z][a-zA-Z0-9_-]{2,})/gu)].map(m => m[1] ?? m[2]!))
      if (!terms.size) return
      const sources: string[] = []
      const changed = [...terms].filter(t => !prefix.includes(t))
      charge()
      // A failed or partial scan must never yield a negative claim.
      const ceiling = Math.min(total + MAX_FILE_BYTES, MAX_TOTAL_BYTES - MAX_FILE_BYTES)
      type Excerpt = { path: string; pointer: string; sourceLines: [number, number]; offset: number; text: string }
      const excerpts: { hit: Excerpt; context?: Excerpt; addition: number; relevance: number }[] = []
      let scanned = 0
      for (const name of paths) {
        if (name === owner) continue
        if (!cache.has(name) && total >= ceiling) return
        const source = await textAt(name, signal, Math.max(0, ceiling - total))
        scanned += Buffer.byteLength(source)
        if (scanned > MAX_FILE_BYTES) return
        sources.push(source)
        if (!name.endsWith('.json')) continue
        if (!anchors.some(term => source.includes(term)) && !changed.some(term => source.includes(term))) continue
        // Only jsonLineOwners-verified native formatting supports these pointers.
        const pointers = [...jsonLineOwners(source)]
        const lines = source.split('\n')
        // A file can contain independent records for both sides. Pick
        // each match before applying the shared byte and excerpt limits.
        type Match = { start: number; relevance: number; addition: number }
        let original: Match | undefined, added: Match | undefined
        for (let i = 0; i < pointers.length; i++) {
          if (!pointers[i] || !lines[i]) continue
          // A named field identifies its owner. Repeated array summaries
          // still qualify where no such source is available.
          // Match the saved value, independently of the Kit's field name.
          const value = lines[i]!.replace(/^\s*"(?:[^"\\]|\\.)*":\s*/u, '')
          const raw = anchors.filter(term => value.includes(term)).length
          const shared = changed.filter(term => value.includes(term)).length
          const hits = shared >= 2 || value.includes(quote) ? shared : 0
          const overlap = raw < 2 || /\/\d+$/u.test(pointers[i]!) ? raw : raw * 2
          if (!hits && raw < 2) continue
          const match = { start: i, relevance: overlap, addition: hits }
          if (raw >= 2 && (!original || overlap > original.relevance ||
            (overlap === original.relevance && hits > original.addition))) original = match
          if (hits && (!added || hits > added.addition ||
            (hits === added.addition && overlap > added.relevance))) added = match
        }
        for (const match of new Set([original, added])) {
          if (!match) continue
          const { start, relevance, addition } = match
          const pointer = pointers[start]!
          const parent = pointer.slice(0, pointer.lastIndexOf('/'))
          const first = parent ? pointers.lastIndexOf(parent, start) : -1
          let end = first + 1
          if (first >= 0) {
            const closing = lines[first]!.match(/^\s*/u)![0]
            while (end < lines.length && !lines[end]!.startsWith(closing + '}') && !lines[end]!.startsWith(closing + ']')) end++
            end++
          }
          const offsetAt = (index: number) => index ? Array.from(lines.slice(0, index).join('\n')).length + 1 : 0
          const block = lines.slice(first, end).join('\n')
          const context: Excerpt | undefined = first >= 0 && Buffer.byteLength(block) <= 3000
            ? { path: name, pointer: parent, sourceLines: [first + 1, end], offset: offsetAt(first), text: block }
            : undefined
          if (!context && Buffer.byteLength(lines[start]!) > 1200) continue
          const hit: Excerpt = { path: name, pointer, sourceLines: [start + 1, start + 1], offset: offsetAt(start), text: lines[start]! }
          excerpts.push({ hit, ...(context && { context }), addition, relevance })
        }
      }
      signal.throwIfAborted()
      // Reserve a match to the addition. Fill by how much of either side
      // each source covers. Compare fractions, since the two term sets have
      // different sizes. At equal coverage prefer the original behavior.
      const byBehavior = (a: typeof excerpts[number], b: typeof excerpts[number]) =>
        b.relevance - a.relevance || b.addition - a.addition || a.hit.path.localeCompare(b.hit.path)
      excerpts.sort(byBehavior)
      const strongest = excerpts.reduce<typeof excerpts[number] | undefined>((best, item) =>
        item.addition > (best?.addition ?? 0) ? item : best, undefined)
      const coverage = (item: typeof excerpts[number]) =>
        Math.max(item.relevance / (2 * anchors.length), item.addition / (changed.length || 1))
      const byCoverage = [...excerpts].sort((a, b) => coverage(b) - coverage(a) || byBehavior(a, b))
      const ranked = new Set([strongest, excerpts[0], ...byCoverage])
      const overlaps = literalOverlaps(quote, sources)
      const payload = (items: Excerpt[], includeScan = false) =>
        JSON.stringify({ checkpoint: input.commit, owner, ...(includeScan && { overlapsOutsideOwner: overlaps }), excerpts: items })
      // Never displace original records with an index or repeat a whole quote.
      // A partial index would incorrectly imply negative hits.
      const deliver = (items: Excerpt[]) => {
        if (overlaps[0] !== quote) {
          const indexed = payload(items, true)
          if (Buffer.byteLength(indexed) <= maxBytes) return indexed
        }
        return items.length ? payload(items) : undefined
      }

      // Exact JSON cost includes escaped text, pointers and array separators.
      // Retain the strongest addition first. A long hit must not prevent
      // another eligible source from filling the remaining space.
      let remaining = maxBytes - Buffer.byteLength(payload([]))
      if (remaining < 0) return
      const selected = new Map<typeof excerpts[number], Excerpt>()
      const cost = (e: Excerpt) => Buffer.byteLength(JSON.stringify(e))
      for (const item of ranked) {
        if (!item) continue
        const { hit, context } = item
        const entry = context && cost(context) <= cost(hit) ? context : hit
        const bytes = cost(entry) + (selected.size ? 1 : 0)
        if (bytes > remaining) continue
        selected.set(item, entry)
        remaining -= bytes
        if (selected.size === 3) break
      }
      for (const [item, entry] of selected) {
        if (!item.context || item.context === entry) continue
        // Expanding a hit to its enclosing object may also supply the
        // other side. Keep both hits if that object would not fit.
        const context = item.context
        const covered = [...selected].filter(([other, row]) => other !== item && context.path === row.path &&
          context.sourceLines[0] <= row.sourceLines[0] && context.sourceLines[1] >= row.sourceLines[1])
        const extra = cost(context) - cost(entry) - covered.reduce((n, [, row]) => n + cost(row) + 1, 0)
        if (extra > remaining) continue
        for (const [other] of covered) selected.delete(other)
        selected.set(item, context)
        remaining -= extra
      }
      const originals = excerpts.flatMap(e => selected.get(e) ?? [])
      const comparison = deliver(originals)
      if (!comparison) return
      // The scan already read the pinned artifacts. Include a linked original
      // only if it fits alongside the full comparison and its search results.
      for (const row of originals) {
        const skill = kit.skills.find(s => row.path === 'design_files/' + s.name + '/' + s.name + '.json')
        if (!skill?.metadata?.panelManifest) continue
        let state: unknown
        try { state = JSON.parse(cache.get(row.path)!) } catch { continue }
        for (const link of diagramSources(skill, state)) {
          if (row.pointer !== link.pointer && !row.pointer.startsWith(link.pointer + '/')) continue
          const file = cache.get('design_files/' + link.path)
          const original = file && diagramLines(link, file)
          if (!original) continue
          const lines = file.split('\n')
          const extra = original.lines.map(({ line, text }) => ({
            path: original.path, element: original.element, sourceLines: [line, line], text,
            offset: line === 1 ? 0 : Array.from(lines.slice(0, line - 1).join('\n')).length + 1,
          }))
          const expanded = JSON.stringify({ ...JSON.parse(comparison), excerpts: [...originals, ...extra] })
          if (Buffer.byteLength(expanded) <= maxBytes) return expanded
        }
      }
      return comparison
    },
    async readSmallSnapshot(signal: AbortSignal): Promise<AdvisoryFactSnapshot | undefined> {
      signal.throwIfAborted()
      if (paths.length > SMALL_SNAPSHOT_FILES) return undefined
      // Metadata uses the existing parser/cache. Validate its original bytes
      // before describing every cached file as exact UTF-8 evidence.
      if (metadataBytes.length > SMALL_SNAPSHOT_RAW_BYTES) return undefined
      try { decodeFactText(metadataBytes, true) }
      catch (error) {
        signal.throwIfAborted()
        if (error instanceof UnsupportedSnapshotText) return undefined
        throw error
      }
      const files: AdvisoryFactSnapshot['files'][number][] = []
      let rawBytes = 0
      for (const name of paths) {
        charge()
        let text: string
        try {
          // Git checks blob size before capturing its body. Paging alone would
          // still load up to the ordinary 1 MiB limit to discover a large file.
          text = await textAt(name, signal, SMALL_SNAPSHOT_RAW_BYTES - rawBytes)
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof GitBlobSizeLimitError || error instanceof UnsupportedSnapshotText) return undefined
          throw error
        }
        signal.throwIfAborted()
        rawBytes += Buffer.byteLength(text, 'utf8')
        if (rawBytes > SMALL_SNAPSHOT_RAW_BYTES) return undefined
        const page = pageDesignSkillResource(text)
        if (!page.complete) return undefined
        files.push(Object.freeze({ checkpoint: input.commit, path: name, ...await pageIdentity(name, signal), ...page }))
      }
      const snapshot: AdvisoryFactSnapshot = Object.freeze({ project: input.projectId, checkpoint: input.commit,
        complete: true, files: Object.freeze(files) })
      if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > SMALL_SNAPSHOT_SERIALIZED_BYTES) return undefined
      signal.throwIfAborted()
      return snapshot
    },
    async readStartingPages(selected: readonly string[], options: { readonly maxBytes: number; readonly existingReads: readonly AdvisoryEvidenceReadReceipt[] },
      signal: AbortSignal): Promise<AdvisoryFactSnapshot['files']> {
      signal.throwIfAborted()
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 0) throw new Error('advisory evidence: invalid starting-page byte budget')
      const files: AdvisoryFactSnapshot['files'][number][] = []
      for (const name of new Set(selected)) {
        const remaining = options.maxBytes - Buffer.byteLength(JSON.stringify(files), 'utf8')
        if (remaining <= 0) break
        // Locators are hints, not an expansion of immutable read authority.
        if (!name.startsWith('design_files/') || !allowed.has(name)) continue
        signal.throwIfAborted(); charge()
        let text: string
        // Optional preparation never loads an oversized source only to discard
        // most of it. The ordinary reader retains its existing larger limit.
        try { text = await textAt(name, signal, Math.min(MAX_FILE_BYTES, remaining)) }
        catch (error) {
          signal.throwIfAborted()
          if (error instanceof GitBlobSizeLimitError || error instanceof UnsupportedSnapshotText) continue
          throw error
        }
        if (text.includes('\0')) continue
        const page = Object.freeze({ checkpoint: input.commit, path: name,
          ...await pageIdentity(name, signal), ...pageDesignSkillResource(text) })
        signal.throwIfAborted()
        if (page.oid !== undefined && options.existingReads.some(read => read.path === name && read.oid === page.oid && read.offset === 0
          && read.length >= (read.offsetUnit === 'unicode-code-points' ? Array.from(page.content).length : page.content.length)
          && read.totalCharacters === (read.offsetUnit === 'unicode-code-points' ? page.totalCharacters : text.length))) continue
        // Retain the ordinary complete/nextOffset contract; leave a page that
        // does not fit available through read rather than silently cutting it.
        if (Buffer.byteLength(JSON.stringify([...files, page]), 'utf8') <= options.maxBytes) files.push(page)
      }
      signal.throwIfAborted()
      return Object.freeze(files)
    },
    list(prefix: string) {
      charge()
      if (prefix !== '') path(prefix.replace(/\/$/, ''))
      return paths.filter(p => p.startsWith(prefix)).slice(0, MAX_FILES)
    },
    async read(name: string, offset: number, maxChars: number, signal: AbortSignal) {
      charge()
      const source = await textAt(name, signal)
      const page = pageDesignSkillResource(source, offset, maxChars)
      const result = { checkpoint: input.commit, path: name, ...await pageIdentity(name, signal), ...page }
      if (!page.content || (page.offset === 0 && page.complete)) return result

      let firstLine = 1
      let position = 0
      for (const character of source) {
        if (position === page.offset) break
        if (character === '\n') firstLine++
        position++
      }
      // A trailing newline belongs to the line it terminates.
      const lastLine = firstLine + page.content.slice(0, -1).split('\n').length - 1
      return { ...result, sourceLines: [firstLine, lastLine] }
    },
    async search(text: string, signal: AbortSignal, options?: { includeFieldContext: boolean; preparation?: boolean }) {
      charge()
      if (!text || text.length > 256) throw new Error('advisory evidence: search requires 1..256 literal characters')
      // An automatic search may warm at most one file's worth of the shared
      // byte budget. Keep room for a full targeted read even on a large project.
      const ceiling = options?.preparation ? Math.min(total + MAX_FILE_BYTES, MAX_TOTAL_BYTES - MAX_FILE_BYTES) : undefined
      const terms = individualSearchTerms(text)
      const examples = new Map<string, { term: string; path: string; offset: number }>()
      const matchLength = Array.from(text).length
      let includeFieldContext = options?.includeFieldContext
      const matches: { path: string; line: number; offset: number; text: string; pointer?: string; following?: string; adjacent?: { line: number; text: string }[]; fieldIdContext?: { line: number; offset: number; text: string } }[] = []
      for (const name of paths) {
        let source: string
        if (ceiling !== undefined && !cache.has(name)) {
          if (total >= ceiling) return undefined
          try { source = await textAt(name, signal, ceiling - total) }
          catch (error) {
            signal.throwIfAborted()
            if (error instanceof GitBlobSizeLimitError || error instanceof UnsupportedSnapshotText) return undefined
            throw error
          }
        } else source = await textAt(name, signal)
        if (!source.includes(text)) {
          // Only offer locations when there is no literal hit in any file.
          if (!matches.length && examples.size < terms.length) {
            for (const term of terms) {
              if (examples.has(term)) continue
              const start = source.indexOf(term)
              if (start >= 0) examples.set(term, { term, path: name, offset: Array.from(source.slice(0, start)).length })
            }
          }
          continue
        }
        const owners = name.endsWith('.json') ? jsonLineOwners(source) : undefined
        let lineStart = 0
        const lines = source.split('\n')
        for (const [index, line] of lines.entries()) {
          const pointer = owners?.next().value
          const characters = Array.from(line)
          const hit = line.indexOf(text)
          if (hit !== -1) {
            const column = Array.from(line.slice(0, hit)).length
            // Keep the original line preview when it includes the match. For
            // long lines, show the hit and its surroundings within the same cap.
            const previewStart = column + matchLength <= 500 ? 0 : Math.max(0, column - 80)
            const field = /\.html?$/i.test(name) ? followingFieldLines(lines, index) : undefined
            // Literal hits already carry their own text. Overlap changes only how
            // neighbours are quoted, never whether the bound lookup can be found.
            const following = field && !field.some(value => value.includes(text)) ? field.join('\n') : undefined
            const fieldIdContext = field && includeFieldContext ? quotedFieldContext(lines, index, text) : undefined
            const adjacent = fieldIdContext && !following ? field?.flatMap((value, i) =>
              value.includes(text) ? [] : [{ line: index + i + 2, text: value }]) : undefined
            if (field) includeFieldContext = false
            matches.push({ path: name, line: index + 1, offset: lineStart + column,
              ...(following ? { following } : {}),
              ...(adjacent?.length ? { adjacent } : {}),
              ...(fieldIdContext ? { fieldIdContext } : {}),
              ...(pointer && pointer.length <= 160 ? { pointer } : {}),
              text: characters.slice(previewStart, previewStart + 500).join('') })
            if (matches.length === 100) return { checkpoint: input.commit, matches, truncated: true }
          }
          lineStart += characters.length + 1
        }
      }
      return { checkpoint: input.commit, matches, truncated: false,
        ...(terms.length && !matches.length ? { firstIndividualTermHits: [...examples.values()] } : {}) }
    },
    resource(bundle: string, name: string, offset: number, maxChars: number, signal: AbortSignal) {
      signal.throwIfAborted(); charge()
      requireBundle(bundle)
      const value = resources.get(`${path(bundle)}/${path(name)}`)
      if (!value) throw new Error('advisory evidence: pinned Bundle resource path is unavailable. Use list(kind="resources", bundle=bindingKey) for exact paths.')
      return { bundle, name: value.name, version: value.version, sha256: value.sha256, path: name,
        representation: value.representation, ...pageDesignSkillResource(value.text, offset, maxChars) }
    },
  })
}
