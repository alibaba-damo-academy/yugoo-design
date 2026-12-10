import type { Context } from '@deepseek-ai/cordis'
import { createDeveloperMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { YugooDesignMessageSource } from './dsh-message-source.ts'
import { designSessionEvents } from './dsh-session-events.ts'

const DESIGN_CONTEXT_SECTIONS = new Set([
  'design:state', 'design:knowledge-status', 'design:advisories', 'design:clarity-input',
])

interface ContextSection { readonly name: string; readonly text: string }
interface RuntimeSource { readonly kind?: unknown; readonly form?: unknown; readonly sections?: unknown }

function runtimeSource(event: SessionEvent): RuntimeSource | undefined {
  if (event.type !== 'user/message') return undefined
  const source = event.data.source as RuntimeSource
  return source?.kind === 'runtime-context' ? source : undefined
}

/** Recognize the Host's complete structured snapshot, not text that resembles one. */
function fullSnapshot(event: SessionEvent): readonly ContextSection[] | undefined {
  const source = runtimeSource(event)
  if (event.surfaceOp !== 'append' || source?.form !== 'snapshot' || !Array.isArray(source.sections)) return undefined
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

/** Request preparation, before native context refresh and immutable request creation. */
export function registerDshDesignRuntimeContextProjection(ctx: Context): void {
  ctx.on('agent/request', (request, next) => {
    if (!request.signal?.aborted) retireSupersededDesignRuntimeContexts(request.agent.session, request)
    return next()
  })
}
