/** Pure automatic-review feedback; Hosts retain dispatch and recovery ownership. */
import type { DesignJournalAdvisoryEntry } from './design-journal.ts'
import { currentAdvisorySelection, resolveMaxSuggestions } from './advisory-inbox-policy.ts'
import { DEFAULT_DESIGN_REVIEW_POLICY, type DesignReviewPolicy } from './design-review-policy.ts'
import type { GitVersioning } from './git.ts'
import { readDesignSourceReference } from './design-source-reference.ts'
import { ADVISORY_SOURCE_READ_LIMITS } from './advisory-evidence-reuse.ts'
import { requireDesignFileRelativePath } from './design-file-path.ts'

export interface AdvisoryReviewFeedbackCounts {
  readonly pendingEntries: number
  readonly pendingItems: number
  readonly deferredEntries: number
  readonly deferredItems: number
  readonly acceptedEntries: number
  readonly acceptedItems: number
  readonly recentPublishedEntries: number
  readonly recentPublishedItems: number
  readonly unknownPublishedEntries: number
}

export interface AdvisoryReviewFeedback {
  readonly reason: 'manual' | 'policy-off' | 'foreground-waiting' | 'backlog' | 'cooldown' | 'ready'
  readonly counts: AdvisoryReviewFeedbackCounts
  readonly unknown: boolean
  /** Resume on an actual input/disposition/policy event, not a polling timer. */
  readonly waitForChange: boolean
  /** Absolute publication-anchored time; absence imposes no extra cooldown. */
  readonly notBefore?: number
}

/** Only existing executable contracts may contribute accepted workload. */
function acceptedWorkload(entry: DesignJournalAdvisoryEntry): 'unfinished' | 'handled' | 'unknown' {
  if (entry.advisory.schemaVersion !== 2 || !entry.acceptanceReceiptId
    || !(entry.actionReceipts?.length || entry.advisory.actionSpec.kind === 'review-choice')) return 'unknown'
  return entry.selection?.kind === 'no-action' || entry.executionStatus === 'completed' ? 'handled' : 'unfinished'
}

/**
 * Read authoritative observations only: entries are full Journal history,
 * changedItemIds proves a cited source changed at the current publication.
 * A stale revision alone does not mean the human handled the advice. Waiting means
 * an observed required input/recovery, never merely running or unknown. The
 * result neither changes policy nor consumes a queued publication. Manual
 * requests bypass automatic feedback; the Host still owns actual capabilities.
 */
export function computeAdvisoryReviewFeedback(input: {
  readonly entries: readonly DesignJournalAdvisoryEntry[]
  readonly changedItemIds?: ReadonlySet<string>
  readonly now: number
  readonly policy: DesignReviewPolicy
  readonly maxSuggestions?: number
  readonly foregroundWaiting?: boolean
  readonly manual?: boolean
}): AdvisoryReviewFeedback {
  const { entries, now, policy } = input
  const counts = { pendingEntries: 0, pendingItems: 0, deferredEntries: 0, deferredItems: 0, acceptedEntries: 0, acceptedItems: 0,
    recentPublishedEntries: 0, recentPublishedItems: 0, unknownPublishedEntries: 0 }
  let unknownExecution = false
  for (const entry of currentAdvisorySelection(entries, true)) {
    const remaining = entry.advisory.items.filter(item => !input.changedItemIds?.has(`${entry.advisory.id}/${item.id}`)).length
    if (entry.status === 'pending') { if (remaining) counts.pendingEntries++; counts.pendingItems += remaining }
    else if (entry.status === 'deferred') { counts.deferredEntries++; counts.deferredItems += entry.advisory.items.length }
    else if (acceptedWorkload(entry) === 'unknown') {
      // Opaque legacy states and explicitly non-executable advice have no
      // settle operation. Do not manufacture a permanent invisible gate.
      unknownExecution = true
    } else if (acceptedWorkload(entry) === 'unfinished') {
      // Accepting transfers work to the main conversation; it does not perform
      // that work. Empty review-choice receipts mean not-applicable, not done.
      if (remaining) counts.acceptedEntries++
      counts.acceptedItems += remaining
    }
  }

  const base = policy.mode === 'continuous' ? policy.continuousIntervalMs ?? 600_000
    : policy.mode === 'auto' ? policy.autoMergeWindowMs : 0
  // Zero-interval modes remain immediate; this fallback only measures pressure.
  const observationWindow = base || DEFAULT_DESIGN_REVIEW_POLICY.autoMergeWindowMs
  const publications = new Map<string, { items: number; at: number | undefined }>()
  for (const entry of entries) {
    if (entry.advisory.attention !== 'human-review') continue
    const id = String(entry.advisory.id), at = entry.publishedAt
    const knownTime = typeof at === 'number' && Number.isFinite(at) && at >= 0 && at <= now ? at : undefined
    const prior = publications.get(id)
    // Identical publication IDs are not new output. A retained actual timestamp
    // may fill an unknown duplicate, but never replace an observed first time.
    if (!prior || prior.at === undefined && knownTime !== undefined) {
      publications.set(id, { items: entry.advisory.items.length, at: knownTime })
    }
  }
  let latestPublication: number | undefined
  for (const { items, at } of publications.values()) {
    if (at === undefined) { counts.unknownPublishedEntries++; continue }
    latestPublication = latestPublication === undefined ? at : Math.max(latestPublication, at)
    if (at >= now - observationWindow) { counts.recentPublishedEntries++; counts.recentPublishedItems += items }
  }
  const common = { counts: Object.freeze(counts), unknown: counts.unknownPublishedEntries > 0 || unknownExecution }
  if (input.manual === true) return Object.freeze({ ...common, reason: 'manual', waitForChange: false })
  if (policy.mode === 'off') return Object.freeze({ ...common, reason: 'policy-off', waitForChange: true })
  if (input.foregroundWaiting === true) return Object.freeze({ ...common, reason: 'foreground-waiting', waitForChange: true })
  const capacity = resolveMaxSuggestions(input.maxSuggestions)
  // Pending work does not disappear when a clock expires or an unrelated save
  // makes its global revision stale. Explicit immediate policies stay immediate.
  if (base > 0 && counts.pendingItems + counts.acceptedItems >= capacity) {
    return Object.freeze({ ...common, reason: 'backlog', waitForChange: true })
  }
  if (latestPublication === undefined) return Object.freeze({ ...common, reason: 'ready', waitForChange: false })

  const pressure = counts.pendingItems + counts.acceptedItems + counts.recentPublishedItems
  if (pressure === 0) return Object.freeze({ ...common, reason: 'ready', waitForChange: false })
  const notBefore = latestPublication + base * Math.max(1, Math.ceil(pressure / capacity))
  return Object.freeze({ ...common, reason: notBefore > now ? 'cooldown' : 'ready', waitForChange: false, notBefore })
}

/** Source relevance for admission, not a new advisory validity authority.
 * Compare only each item's cited immutable Design sources. Unknown/legacy provenance
 * cannot prove a change; neither a new audit commit nor unrelated edits release
 * human workload. No model, source-body copy or persistent cache is needed.
 */
export async function changedAdvisoryItems(input: {
  readonly entries: readonly DesignJournalAdvisoryEntry[]
  readonly currentCheckpoint?: string
  readonly checkpoint: (entry: DesignJournalAdvisoryEntry) => string | undefined
  readonly git: Pick<GitVersioning, 'blobOidAt' | 'readBytesAt' | 'commitMessageAt'>
}): Promise<ReadonlySet<string>> {
  const changed = new Set<string>()
  const validCommit = (value: string | undefined): value is string => !!value && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(value)
  const current = input.currentCheckpoint
  if (!validCommit(current)) return changed
  const reads = new Map<string, Promise<string | undefined>>()
  const texts = new Map<string, Promise<string | undefined>>()
  let currentAvailable: Promise<boolean> | undefined
  let bytes = 0
  const text = (commit: string, path: string) => {
    const key = `${commit}:${path}`
    if (!texts.has(key)) texts.set(key, (async () => {
      const value = await input.git.readBytesAt(commit, path, undefined,
        Math.min(ADVISORY_SOURCE_READ_LIMITS.fileBytes, ADVISORY_SOURCE_READ_LIMITS.totalBytes - bytes))
      if (!value) return undefined
      bytes += value.length
      return new TextDecoder('utf-8', { fatal: true }).decode(value)
    })())
    return texts.get(key)!
  }
  const blob = (commit: string, path: string) => {
    const key = `${commit}:${path}`
    if (!reads.has(key)) reads.set(key, input.git.blobOidAt(commit, path))
    return reads.get(key)!
  }
  for (const entry of currentAdvisorySelection(input.entries, true)) {
    if (entry.status !== 'pending' && (entry.status === 'deferred' || acceptedWorkload(entry) !== 'unfinished')) continue
    const prior = input.checkpoint(entry)
    if (!validCommit(prior) || prior === current) continue
    for (const item of entry.advisory.items) for (const reference of new Set(item.references)) {
      const fragment = reference.indexOf('#')
      const path = fragment < 0 ? reference : reference.slice(0, fragment)
      const pointer = fragment < 0 ? undefined : reference.slice(fragment + 1)
      if (!path.startsWith('design_files/')) continue
      try {
        requireDesignFileRelativePath(path)
        const [before, after] = await Promise.all([blob(prior, path), blob(current, path)])
        if (before === undefined || before === after) continue
        if (after === undefined) {
          currentAvailable ??= input.git.commitMessageAt(current).then(() => true, () => false)
          if (!await currentAvailable) continue // A missing commit is not a deleted source.
        }
        if (pointer !== undefined) {
          // Existing JSON Pointer semantics reject positional array identities.
          // An unsupported locator must not silently degrade to whole-file scope.
          if (!path.endsWith('.json') || pointer !== '' && !pointer.startsWith('/')) continue
          const value = await readDesignSourceReference({ file: path, pointer, revision: prior }, current, text)
          if (value.current !== 'changed' && value.current !== 'missing') continue
        } else if (path.endsWith('.json') && after !== undefined) {
          // Formatting alone does not alter a whole-file JSON reference.
          const canonical = (value: unknown): string => JSON.stringify(value, (_key, node) =>
            node !== null && typeof node === 'object' && !Array.isArray(node)
              ? Object.fromEntries(Object.entries(node).sort(([a], [b]) => a.localeCompare(b))) : node)
          if (canonical(JSON.parse((await text(prior, path))!)) === canonical(JSON.parse((await text(current, path))!))) continue
        }
        changed.add(`${entry.advisory.id}/${item.id}`); break
      } catch {
        // A malformed, unavailable or oversized reference proves no change.
        // Keep its workload while allowing other independent items to recover.
      }
    }
  }
  return changed
}
