import type { Context } from '@deepseek-ai/cordis'
import { createDeveloperMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { YugooDesignMessageSource } from './dsh-message-source.ts'
import { designSessionEvents } from './dsh-session-events.ts'

const DESIGN_CONTEXT_SECTIONS = new Set([
  'design:state', 'design:file-routing', 'design:knowledge-status', 'design:advisories', 'design:clarity-input',
])

interface ContextSection { readonly name: string; readonly text: string }

// A selected project may have routes before it has any saved design facts.
function hasDesignProject(section: ContextSection): boolean {
  return section.name === 'design:state' || section.name === 'design:file-routing'
}
interface RuntimeSource { readonly kind?: unknown; readonly form?: unknown; readonly sections?: unknown }

function runtimeSource(event: SessionEvent): RuntimeSource | undefined {
  if (event.type !== 'user/message') return undefined
  const source = event.data.source as RuntimeSource
  return source?.kind === 'runtime-context' ? source : undefined
}

/** Recognize the Host's complete structured snapshot, not text that resembles one. */
function fullSnapshot(event: SessionEvent): readonly ContextSection[] | undefined {
  const source = runtimeSource(event)
  if (!event.surfaceOp || source?.form !== 'snapshot' || !Array.isArray(source.sections)) return undefined
  return checkedSections(source)
}

function checkedSections(source: RuntimeSource): readonly ContextSection[] | undefined {
  if (!Array.isArray(source.sections)) return undefined
  const sections: ContextSection[] = []
  const names = new Set<string>()
  for (const section of source.sections as unknown[]) {
    if (!section || typeof section !== 'object') return undefined
    const value = section as Partial<ContextSection>
    if (typeof value.name !== 'string' || !value.name || typeof value.text !== 'string' || names.has(value.name)) return undefined
    names.add(value.name)
    sections.push({ name: value.name, text: value.text })
  }
  return sections
}

// Only an inline invocation can see the parent's active Host snapshot.
// Check both the structured source and the retained content after compaction.
export function visibleDesignSummary(session: Session, summary: string): boolean {
  if (!summary || !Array.isArray(session.surface?.nodes) || typeof session.snapshotEvents !== 'function') return false
  const events = new Map(session.snapshotEvents().map(event => [event.seq, event]))
  for (let i = session.surface.nodes.length - 1; i >= 0; i--) {
    const event = events.get(session.surface.nodes[i]!)
    if (!event || event.type !== 'user/message' || !runtimeSource(event)) continue
    const state = fullSnapshot(event)?.find(section => section.name === 'design:state')?.text
    // Older snapshots carried file routing after the saved summary.
    return !!state && (state === summary || state.startsWith(summary + '\n<design_file_routing>'))
      && event.data.content.some(part => part.type === 'text' && part.text.includes(state))
  }
  return false
}

/** Retire only superseded, typed Design runtime snapshots from the native surface. */
export function retireSupersededDesignRuntimeContexts(
  session: Session,
  position: { readonly turn: number; readonly step: number },
): number {
  // Older Hosts without the public surface/history seam keep their native
  // behavior. Cost projection must not prevent their conversation from opening.
  const history = session as Session & { readonly events?: readonly SessionEvent[] }
  if (!Array.isArray(session.surface?.nodes) || typeof session.append !== 'function'
    || (typeof history.snapshotEvents !== 'function' && !Array.isArray(history.events))) return 0
  const surface = [...session.surface.nodes]
  const visible = new Set(surface)
  const events = new Map(designSessionEvents(history).filter(event => visible.has(event.seq)).map(event => [event.seq, event]))
  const runtime = surface.flatMap(seq => {
    const event = events.get(seq)
    return event && runtimeSource(event) ? [event] : []
  })
  const latest = runtime.at(-1)
  // An unknown/delta/legacy latest context cannot prove that older facts have
  // been superseded. Keep the newest complete snapshot even if prepare fails
  // or the Host's identical-context check emits no new message this request.
  if (!latest || fullSnapshot(latest) === undefined) return 0
  const superseded = runtime.slice(0, -1).filter(event =>
    fullSnapshot(event)?.some(section => DESIGN_CONTEXT_SECTIONS.has(section.name)))
  for (const event of superseded) {
    const source: YugooDesignMessageSource = { kind: 'yugoo-design' }
    session.append('developer/message', {
      turn: position.turn, step: position.step,
      message: createDeveloperMessage({ content: [], source }),
    }, {
      // Replace this exact obsolete machine node, never a range spanning human
      // decisions or tool call/result pairs. The original event stays durable;
      // the public Session derivation filters the empty developer replacement.
      surfaceOp: { op: 'replace', startSeq: event.seq, endSeq: event.seq },
      sourceEventSeqs: [event.seq],
    })
  }
  return superseded.length
}

/** RC3 can update the checkpoint between pre-step and refresh. Never commit a
 * tentative message. Invalidate the obsolete surface node only during refresh,
 * after request preparation succeeded. RC3 reprojects the final sections even
 * when their text reverted. Without a refresh callback keep the normal path. */
export function registerDshDesignRuntimeContextProjection(ctx: Context): void {
  const proposals = new WeakMap<Session, {
    turn: number; step: number; signal: AbortSignal; previous: SessionEvent; entrySeq: number; ready: boolean
  }>()
  ctx.on('agent/pre-step', async (position, next) => {
    const session = position.agent.session
    proposals.delete(session)
    // A user request or catalog already on the surface may follow a snapshot
    // from the previous turn. Only new steering invalidates this proposal.
    const entrySeq = session.seq
    const claimed = [...position.messages]
    const decision = await next()
    if (entrySeq === undefined || decision.kind !== 'enter' || position.signal.aborted
      || !Array.isArray(session.surface?.nodes) || typeof session.snapshotEvents !== 'function') return decision
    // RC3 may append a skill catalog after the snapshot during inline entry
    // and return. Leave it in the decision and retire only the old snapshot.
    const messages = decision.messages
    const tail = messages.at(-1)?.source as (RuntimeSource & { entries?: unknown }) | undefined
    const catalog = tail?.kind === 'skill-catalog' && tail.form === 'catalog' && Array.isArray(tail.entries)
    const index = messages.length - (catalog ? 2 : 1)
    // A single user decision may be preceded by already-claimed Design notices.
    // Preserve that entire batch in order. Substitution, new steering or another
    // producer cannot establish that the proposal still belongs to this decision.
    const followup = position.turn > 1 && position.step === 1 && claimed.at(-1)?.source?.kind === 'user'
      && index === claimed.length && position.messages.length === claimed.length
      && claimed.every((message, i) => position.messages[i] === message && messages[i] === message
        && (i === claimed.length - 1 || (message.source?.kind === 'yugoo-design' && message.source.form === 'notice')))
    const continuation = index === 0 && position.step > 1 && !position.messages.length
    if (!followup && !continuation) return decision
    const proposed = messages[index]
    const source = proposed?.source as RuntimeSource | undefined
    if (!proposed || source?.kind !== 'runtime-context' || source.form !== 'snapshot') return decision
    const sections = checkedSections(source)
    const active = new Set(session.surface.nodes)
    const previous = designSessionEvents(session).findLast(event => active.has(event.seq) && runtimeSource(event))
    const before = previous && fullSnapshot(previous)
    if (previous && before && sections
      && before.some(hasDesignProject)
      && sections.some(hasDesignProject)
      && sections.some(section => DESIGN_CONTEXT_SECTIONS.has(section.name)
        && !before.some(old => old.name === section.name && old.text === section.text))) {
      proposals.set(session, { turn: position.turn, step: position.step, signal: position.signal, previous, entrySeq, ready: false })
    }
    return decision
  })
  ctx.on('agent/request', async (request, next) => {
    const session = request.agent.session
    const pending = proposals.get(session)
    if (!request.signal?.aborted) retireSupersededDesignRuntimeContexts(session, request)
    try {
      const config = await next()
      if (pending && pending.turn === request.turn && pending.step === request.step
        && pending.signal === request.signal && !request.signal.aborted) pending.ready = true
      return config
    } finally {
      if (!pending?.ready) proposals.delete(session)
    }
  })
  ctx.systemPrompt?.context?.({
    name: 'design:refresh-projection', order: 1_000_000,
    text({ agent, signal }) {
      if (!agent || !signal || signal.aborted) return ''
      const session = agent.session
      const pending = proposals.get(session)
      if (!pending?.ready || pending.signal !== signal) return ''
      proposals.delete(session)
      const active = new Set(session.surface.nodes)
      const last = designSessionEvents(session).findLast(event => active.has(event.seq) && event.type === 'user/message')
      const prior = pending.previous
      if (last && last.seq < pending.entrySeq && active.has(prior.seq)
        && prior.type === 'user/message' && typeof session.append === 'function') {
        const source: YugooDesignMessageSource = { kind: 'yugoo-design' }
        const retired = session.append('developer/message', {
          turn: pending.turn, step: pending.step,
          message: createDeveloperMessage({ content: [], source }),
        }, {
          surfaceOp: { op: 'replace', startSeq: prior.seq, endSeq: prior.seq },
          sourceEventSeqs: [prior.seq],
        })
        // RC3 refreshes and admits the final snapshot synchronously. A later
        // provider may throw or abort before admission. Restore only the same
        // machine message at its own position if our replacement is still live.
        queueMicrotask(() => {
          const nodes = new Set(session.surface.nodes)
          if (!nodes.has(retired.seq)) return
          const latest = designSessionEvents(session).findLast(event => nodes.has(event.seq) && runtimeSource(event))
          if (latest && latest.seq > retired.seq) return
          session.append('user/message', prior.data, {
            surfaceOp: { op: 'replace', startSeq: retired.seq, endSeq: retired.seq },
            sourceEventSeqs: [prior.seq, retired.seq],
          })
        })
      }
      return ''
    },
  })
}
