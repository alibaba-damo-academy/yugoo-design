import type { DesignPanelWorkspaceRead } from './types.ts'

function hasActiveExecution(
  attempts: DesignPanelWorkspaceRead['executionAttempts'],
  skill: string,
): boolean {
  const newest = [...attempts].filter(attempt => attempt.skill === skill)
    .sort((left, right) => right.sequence - left.sequence)[0]
  if (newest === undefined) return false
  const latest = new Map<string, DesignPanelWorkspaceRead['executionAttempts'][number]>()
  for (const attempt of attempts) {
    if (attempt.skill !== skill || attempt.invocationId !== newest.invocationId) continue
    const current = latest.get(attempt.attemptId)
    if (current === undefined || current.sequence < attempt.sequence) latest.set(attempt.attemptId, attempt)
  }
  const folded = [...latest.values()]
  const root = folded
    .filter(attempt => attempt.role === 'producer' && attempt.artifactKind === undefined)
    .sort((left, right) => right.sequence - left.sequence)[0]
  if (root !== undefined && root.phase !== 'queued' && root.phase !== 'working') {
    return folded.some(attempt => attempt.sequence > root.sequence
      && (attempt.phase === 'queued' || attempt.phase === 'working'))
  }
  return folded.some(attempt => attempt.phase === 'queued' || attempt.phase === 'working')
}

/** Same owner rule for current editors, associated editors and each real save. */
export function ownerWriteIssue(writable: boolean, attempts: DesignPanelWorkspaceRead['executionAttempts'], active: DesignPanelWorkspaceRead['activeMainBundles'], skill: string): string | undefined {
  if (!writable) return 'This project is read-only.'
  if (hasActiveExecution(attempts, skill) || active?.some(bundle => bundle.skill === skill)) return 'This Bundle is running. The draft is preserved.'
}
