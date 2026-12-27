import { asyncQuestionOrigin, selectedQuestionOption } from './native-questions.mjs'

// Display feedback only. Never settle a gate or start work from a transcript.
// An unrecognized answer stays visible until the Runtime reports the actual run.
function selectedLabel(row) {
  const option = row[selectedQuestionOption]
  return row.role === 'user' && option === undefined ? row.text?.trim() :
    typeof option === 'string' ? option.trim().replace(/\s*(?:（推荐）|\(recommended\))$/iu, '').trim() : undefined
}

// Do not resolve an ambiguous option by removing one of its actions later.
function actionsByLabel(pending, project, thread) {
  const actions = new Map()
  for (const { invocationId, skill, routeId, journalRevision, label, aliases } of pending) {
    const key = JSON.stringify([project, thread, invocationId, skill, routeId, journalRevision])
    const labels = new Set([label?.zh, label?.en, ...(aliases?.zh ?? []), ...(aliases?.en ?? [])])
    for (const text of labels) if (text) actions.set(text, actions.has(text) ? undefined : { key, invocationId })
  }
  return actions
}

export function createContinuationObserver({ now = Date.now, idleMs = 45000, readTimeoutMs = 2000 } = {}) {
  let previous, serial = 0
  const observedAt = new WeakMap()
  return async ({ pending, transcript, thread, project }) => {
    const ticket = ++serial
    const reset = () => { if (ticket === serial) previous = undefined }
    if (!pending?.length || !transcript || !thread || !project || pending.some(g => !g?.invocationId)) return reset()
    let snapshot, timer
    try {
      snapshot = await Promise.race([
        transcript.read(), new Promise(resolve => { timer = setTimeout(resolve, readTimeoutMs) }),
      ])
    } catch { return reset() } finally { clearTimeout(timer) }
    if (ticket !== serial || !snapshot?.available || snapshot.catchingUp ||
        snapshot.threadId !== thread || !Array.isArray(snapshot.rows)) return reset()

    // Only the selected native branch, with review/background rows removed.
    const rows = snapshot.rows.filter(r => r?.id && !r.nativeBackground)
    const actions = actionsByLabel(pending, project, thread)
    const prior = previous?.project === project && previous.thread === thread ? previous : undefined
    const continuous = prior && (!prior.tail || rows.some(r => r.id === prior.tail))
    // A newly observed question may have been asked before this refresh.
    // It can only refer to actions unchanged across the two observations.
    const stable = continuous ? new Map([...actions].filter(([text, action]) =>
      action && prior.actions.get(text)?.key === action.key)) : undefined
    const answered = new Set()
    const liveQuestions = new Set()
    let latest, tail, waiting = false, turn = prior?.turn ?? 0
    for (const row of rows) {
      // Sync answers update the original question. Async answers arrive
      // as a separate user row linked to the original tool call.
      const origin = row[asyncQuestionOrigin] ?? row.questions
      if (origin && row.role === 'tool') {
        if (!observedAt.has(origin)) {
          // A synchronous question can already be open on the first read.
          observedAt.set(origin, !prior && row.questions?.length ? actions : stable)
        }
        if (row.status === 'completed') liveQuestions.add(origin)
      }
      if (row.role === 'user') {
        if (!Number.isSafeInteger(row.nativeTurn) || row.nativeTurn < 1) continue
        latest = row
        turn = Math.max(turn, row.nativeTurn)
        waiting = false
      } else if (row.role === 'tool' && row.questions?.length) {
        if (row.status === 'completed') {
          latest = row
          answered.add(row.id)
          waiting = false
        } else if (['running', 'in_progress'].includes(row.status)) waiting = true
      }
      tail = row
    }
    const time = now()
    const stamp = JSON.stringify([tail?.id, tail?.status, tail?.timestamp, latest?.id])
    let invocationId, chatReplyPending = false
    // Compare just the chosen action across reads and with the original
    // question. Another Bundle starting or pausing does not cancel this one.
    const origin = latest?.[asyncQuestionOrigin] ?? latest?.questions
    if (continuous && latest && (!origin || liveQuestions.has(origin)) && !waiting && snapshot.recordedStatus === 'running' &&
        !['failed', 'interrupted', 'cancelled', 'canceled'].includes(tail?.status)) {
      const fresh = latest.role === 'user' ? latest.nativeTurn > prior.turn : !prior.answered.has(latest.id)
      const text = selectedLabel(latest)
      const action = stable.get(text)
      const progressing = prior.latest === latest.id && time >= prior.progress && time - prior.progress < idleMs
      if (action) {
        const id = action.invocationId
        if (fresh) {
          if (!origin || observedAt.get(origin)?.get(text)?.key === action.key) invocationId = id
        } else if (progressing && prior.invocationId === id) invocationId = id
      } else if (latest.role === 'user' && !origin && !snapshot.backgroundActivity) {
        // Free text confirms activity in the conversation only. Keep the action available.
        chatReplyPending = fresh || (progressing && prior.chatReplyPending)
      }
      if (fresh && origin) observedAt.set(origin, undefined)
    }
    const progress = prior?.stamp === stamp ? prior.progress : time
    previous = { project, thread, actions, tail: tail?.id, answered, turn, latest: latest?.id, invocationId, chatReplyPending, progress, stamp }
    if (invocationId) return { continuationInChat: invocationId }
    if (chatReplyPending) return { chatReplyPending: true }
  }
}
