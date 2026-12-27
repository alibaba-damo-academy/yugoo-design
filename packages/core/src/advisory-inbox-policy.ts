/** Shared Host-independent advisory inbox policy. */
import type { DesignJournalAdvisoryEntry } from './design-journal.ts'

export const DEFAULT_MAX_SUGGESTIONS = 5

export function resolveMaxSuggestions(value: unknown): number {
  if (value === undefined) return DEFAULT_MAX_SUGGESTIONS
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 10) {
    throw new Error('design advisory: maxSuggestions must be a safe integer from 1 through 10')
  }
  return value
}

/** Current unresolved matters, independent of the review admission threshold. */
export function currentAdvisorySelection(entries: readonly DesignJournalAdvisoryEntry[], includeExecution = false): readonly DesignJournalAdvisoryEntry[] {
  // Historical publications used one replaceable card per profile. Preserve
  // that boundary before filtering states, so dismissed successors never revive
  // their older pending cards. New independent items have no implicit successor.
  const legacy = new Map<string, DesignJournalAdvisoryEntry>()
  for (const entry of entries) {
    if (entry.publicationId || entry.advisory.attention !== 'human-review') continue
    legacy.set(String(entry.advisory.profile).replace(/\/v[1-9][0-9]*$/u, ''), entry)
  }
  const retainedLegacy = new Set(legacy.values())
  return entries.filter(entry => entry.advisory.attention === 'human-review'
    && (entry.publicationId || retainedLegacy.has(entry))
    && (entry.status === 'pending' || entry.status === 'deferred'
      || includeExecution && entry.executionStatus !== 'completed' && entry.selection?.kind !== 'no-action'
        && ['accepted', 'queued', 'running', 'failed', 'needs-user-input'].includes(entry.status)))
}

export function currentAdvisoryEntries(entries: readonly DesignJournalAdvisoryEntry[], limit?: number): readonly DesignJournalAdvisoryEntry[] {
  // The setting controls review admission, never reachability of saved items.
  if (limit !== undefined) resolveMaxSuggestions(limit)
  return currentAdvisorySelection(entries)
}
