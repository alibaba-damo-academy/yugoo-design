/** Shared count-based automatic-review admission. Hosts own dispatch and recovery. */
import type { DesignJournalAdvisoryEntry } from './design-journal.ts'
import { currentAdvisorySelection, resolveMaxSuggestions } from './advisory-inbox-policy.ts'
import { DEFAULT_DESIGN_REVIEW_POLICY, type DesignReviewPolicy } from './design-review-policy.ts'

export interface AdvisoryReviewFeedbackCounts {
  readonly pendingEntries: number
  readonly pendingItems: number
  readonly deferredEntries: number
  readonly deferredItems: number
}

export interface AdvisoryReviewFeedback {
  readonly reason: 'manual' | 'policy-off' | 'foreground-waiting' | 'backlog' | 'cooldown' | 'ready'
  readonly counts: AdvisoryReviewFeedbackCounts
  readonly unknown: boolean
  /** Resume on actual input, disposition or capacity/policy changes, not a timer. */
  readonly waitForChange: boolean
  readonly notBefore?: number
  readonly intervalMs?: number
}

/** Only current pending/deferred items control backoff. Time uses an observed
 * review/initial queue admission or suggestion publication, never a fresh read. */
export function computeAdvisoryReviewFeedback(input: {
  readonly entries: readonly DesignJournalAdvisoryEntry[]
  readonly now: number
  readonly policy: DesignReviewPolicy
  readonly maxSuggestions?: number
  readonly foregroundWaiting?: boolean
  readonly manual?: boolean
  readonly lastReviewAt?: number
}): AdvisoryReviewFeedback {
  const { entries, now, policy } = input
  const counts = { pendingEntries: 0, pendingItems: 0, deferredEntries: 0, deferredItems: 0 }
  for (const entry of currentAdvisorySelection(entries)) {
    if (entry.status === 'pending') { counts.pendingEntries++; counts.pendingItems += entry.advisory.items.length }
    else if (entry.status === 'deferred') { counts.deferredEntries++; counts.deferredItems += entry.advisory.items.length }
  }
  const observedTime = (value: number | undefined): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= now
  let anchor = observedTime(input.lastReviewAt) ? input.lastReviewAt : undefined
  let unknown = false
  for (const entry of entries) {
    if (entry.advisory.attention !== 'human-review') continue
    if (observedTime(entry.publishedAt)) anchor = Math.max(anchor ?? 0, entry.publishedAt)
    else if (entry.status === 'pending' || entry.status === 'deferred') unknown = true
  }
  const common = { counts: Object.freeze(counts), unknown }
  if (input.manual === true) return Object.freeze({ ...common, reason: 'manual', waitForChange: false })
  if (policy.mode === 'off') return Object.freeze({ ...common, reason: 'policy-off', waitForChange: true })
  if (input.foregroundWaiting === true) return Object.freeze({ ...common, reason: 'foreground-waiting', waitForChange: true })
  const n = counts.pendingItems + counts.deferredItems
  const capacity = resolveMaxSuggestions(input.maxSuggestions)
  if (n >= capacity) return Object.freeze({ ...common, reason: 'backlog', waitForChange: true })
  const configuredBase = policy.mode === 'continuous' ? policy.continuousIntervalMs ?? 600_000
    : policy.mode === 'auto' ? policy.autoMergeWindowMs : 0
  // Immediate policies remain immediate only with no unhandled items. Existing
  // default cadence supplies a positive base when backlog requires slowing.
  const base = n > 0 && configuredBase === 0 ? DEFAULT_DESIGN_REVIEW_POLICY.autoMergeWindowMs : configuredBase
  const intervalMs = Math.ceil(base * capacity ** 2 / (capacity - n) ** 2)
  if (n === 0 || anchor === undefined || intervalMs === 0) {
    return Object.freeze({ ...common, reason: 'ready', waitForChange: false, intervalMs })
  }
  const notBefore = anchor + intervalMs
  return Object.freeze({ ...common, reason: notBefore > now ? 'cooldown' : 'ready', waitForChange: false, notBefore, intervalMs })
}
