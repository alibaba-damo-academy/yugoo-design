/** Exact machine contract for the optional post-Design next-step question. */

export const DESIGN_NEXT_STEP_QUESTION_ID = 'dsh-design-next-step'

interface PendingQuestionLike {
  readonly kind?: unknown
  readonly questions?: unknown
  readonly dismissal?: unknown
  cancel?: () => Promise<void>
  dismiss?: () => Promise<void>
}

/** A Session-scoped pending-interaction lookup supplied by the Host UI seam. */
export interface PendingInteractionSource {
  getSnapshot(): ReadonlyMap<string, unknown>
}

/** The exact legacy/current public UI Session faces; no fabricated empty source. */
export interface UiSessionPendingFace {
  readonly pendingInteractions?: PendingInteractionSource
  readonly sessionStatus?: { getSnapshot(): ReadonlyMap<string, unknown> }
}

export function createPendingDesignInteractionSource(face: UiSessionPendingFace): PendingInteractionSource {
  if (typeof face.pendingInteractions?.getSnapshot === 'function') return face.pendingInteractions
  const status = face.sessionStatus
  if (typeof status?.getSnapshot !== 'function') throw new Error('design panel: unsupported pending-interaction source')
  return { getSnapshot() {
    const rows = status.getSnapshot()
    if (!(rows instanceof Map)) throw new Error('design panel: invalid session-status snapshot')
    const pending = new Map<string, unknown>()
    for (const [sessionId, row] of rows) {
      if (typeof sessionId !== 'string' || typeof row !== 'object' || row === null || !Object.hasOwn(row, 'pendingInteraction')) {
        throw new Error('design panel: invalid session-status row')
      }
      const interaction = Reflect.get(row, 'pendingInteraction')
      if (interaction === undefined) continue
      if (typeof interaction !== 'object' || interaction === null || Reflect.get(interaction, 'sessionId') !== sessionId) {
        throw new Error('design panel: pending-interaction session identity mismatch')
      }
      pending.set(sessionId, interaction)
    }
    return pending
  } }
}

export interface DesignSaveQuestion {
  readonly releaseRecommendation?: () => Promise<boolean>
}

/** A question holds the current step. Only an optional recommendation can be released by a save. */
export function captureDesignSaveQuestion(
  source: PendingInteractionSource,
  sessionId: string,
): DesignSaveQuestion | undefined {
  try {
    const candidate = source.getSnapshot().get(sessionId) as PendingQuestionLike | undefined
    if (candidate?.kind !== 'question' || !Array.isArray(candidate.questions) || !candidate.questions.length) return
    const question = candidate.questions[0]
    if (typeof question !== 'object' || question === null) return
    if (candidate.questions.length !== 1 || (question as { id?: unknown }).id !== DESIGN_NEXT_STEP_QUESTION_ID) return {}
    const cancel = typeof candidate.cancel === 'function' ? candidate.cancel
      : candidate.dismissal === 'cancel' && typeof candidate.dismiss === 'function' ? candidate.dismiss : undefined
    // Current Host tool-call-keyed cards have dismissal='hide': dismissing one
    // leaves the request live, so it must never be reported as cancellation.
    if (cancel === undefined) return {}
    // A new question may replace this one while the Host admits the prompt.
    // Only the original interaction's bound operation may be released.
    return { async releaseRecommendation() {
      try { await cancel.call(candidate); return true }
      catch { return false }
    } }
  } catch {
    return undefined
  }
}

/** Standalone cancellation for callers that are not submitting a saved prompt. */
export async function cancelPendingDesignNextStepQuestion(
  source: PendingInteractionSource,
  sessionId: string,
): Promise<boolean> {
  return captureDesignSaveQuestion(source, sessionId)?.releaseRecommendation?.() ?? false
}
