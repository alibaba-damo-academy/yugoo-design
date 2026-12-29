import type { DesignInvocationOutcomeRead } from './design-files.ts'
import type { DesignExecutionAttemptPayload } from './types.ts'

/** Selected-Bundle feedback; it never changes an artifact's own status. */
export interface DesignBundleExecutionOutcomeRead {
  readonly projectId: string
  readonly skill: string
  readonly checkpoint: string | null
  readonly lastOutcome?: {
    readonly outcome: 'failed' | 'cancelled' | 'no-progress'
    readonly invocationId: string
    readonly commit: string
    /** Recorded audit diagnostics, or matching live Producer observations. */
    readonly diagnostics: readonly string[]
  }
}

/** Git owns settlement; transient native diagnostics may explain that same run. */
export function projectBundleExecutionOutcome(
  projectId: string,
  skill: string,
  checkpoint: string | null,
  latest: DesignInvocationOutcomeRead | undefined,
  attempts: readonly DesignExecutionAttemptPayload[],
): DesignBundleExecutionOutcomeRead {
  const base = { projectId, skill, checkpoint }
  if (!latest || latest.outcome === 'complete' || latest.outcome === 'pause') return Object.freeze(base)
  const attempt = [...attempts].reverse().find(item => item.projectId === projectId
    && item.skill === skill && item.invocationId === latest.invocationId
    && item.role === 'producer' && item.artifactId === skill && item.phase === latest.outcome)
  return Object.freeze({ ...base, lastOutcome: Object.freeze({ ...latest, outcome: latest.outcome,
    diagnostics: Object.freeze([...(latest.diagnostics ?? attempt?.diagnostics ?? [])]),
  }) })
}
