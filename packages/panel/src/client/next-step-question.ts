/** Observe a Host question for continuation routing; its lifecycle belongs to the Host. */

export const DESIGN_NEXT_STEP_QUESTION_ID = 'dsh-design-next-step'

interface PendingQuestionLike {
  readonly kind?: unknown
  readonly questions?: unknown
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
  readonly kind: 'question'
}

/** A question holds the current step. Saving neither answers nor dismisses it. */
export function captureDesignSaveQuestion(
  source: PendingInteractionSource,
  sessionId: string,
): DesignSaveQuestion | undefined {
  try {
    const candidate = source.getSnapshot().get(sessionId) as PendingQuestionLike | undefined
    if (candidate?.kind !== 'question' || !Array.isArray(candidate.questions) || !candidate.questions.length) return
    const question = candidate.questions[0]
    if (typeof question !== 'object' || question === null) return
    return { kind: 'question' }
  } catch {
    return undefined
  }
}
