/** Full host Session history across supported DSH event-access APIs. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'

interface SessionHistory {
  snapshotEvents?: () => readonly SessionEvent[]
  readonly events?: readonly SessionEvent[]
}

/** Read the full log, including inherited events; never substitute ownEvents(). */
export function designSessionEvents(session: SessionHistory): readonly SessionEvent[] {
  if (typeof session.snapshotEvents === 'function') return session.snapshotEvents()
  if (Array.isArray(session.events)) return session.events
  throw new Error('design: host Session provides neither snapshotEvents() nor events')
}

/** Count real direct user messages, optionally before one exact native tool call. */
export function designDirectUserInputCount(session: SessionHistory, beforeCallId?: string): number | undefined {
  if (typeof session.snapshotEvents !== 'function' && !Array.isArray(session.events)) return undefined
  const events = designSessionEvents(session)
  const end = beforeCallId === undefined ? events.length : events.findLastIndex(event =>
    event.type === 'tool/call' && event.data.callId === beforeCallId)
  if (end < 0) return undefined
  let count = 0
  for (let index = 0; index < end; index++) {
    const event = events[index]
    if (event?.type === 'user/message' && event.data.source.kind === 'user') count++
  }
  return count
}

/** New Host-observed input, never a model brief, plugin notice or child message. */
export function hasNewDesignDirectUserInput(session: SessionHistory, previous: number | undefined): boolean {
  if (previous === undefined) return false
  const current = designDirectUserInputCount(session)
  return current !== undefined && current > previous
}
