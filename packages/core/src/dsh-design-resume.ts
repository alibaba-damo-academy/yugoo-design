/** Resolve continuation intent; execution stays in the visible native tool chain. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { designHumanTurn, designSessionEvents, isDesignUserSource } from './dsh-session-events.ts'
import type { DesignExecutionGate } from './design-execution-runtime.ts'

type Gate = Extract<DesignExecutionGate, { kind: 'user_continue' }>

/** Only claimed, direct human input may produce a continuation-tool hint. */
export function installDesignResumeRouting(
  ctx: Context,
  resolveGate: (agent: Agent, text: string, signal: AbortSignal) => Promise<Gate | undefined>,
): (agent: Agent, rootCallId: string) => Gate | undefined {
  const controls = new WeakMap<Agent, { turn: number; texts: string[]; eventOffset: number }>()
  const pending = new WeakMap<Agent, { turn: number; gate: Gate; eventOffset: number }>()
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (agent.session.header.origin === 'subagent' || !isDesignUserSource(message.source)) return
    pending.delete(agent)
    const current = controls.get(agent)
    const entry = current?.turn === turn ? current : { turn, texts: [], eventOffset: designSessionEvents(agent.session).length }
    // Mixed/attachment-bearing human input is never interpreted as a bare control.
    entry.texts.push(message.source.kind === 'user' && message.content.length === 1 && message.content[0]?.type === 'text'
      ? message.content[0].text : '')
    controls.set(agent, entry)
  })
  ctx.on('agent/turn-stopping', ({ agent }) => {
    controls.delete(agent)
    pending.delete(agent)
  })
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const agent = context.agent
    if (agent === undefined || context.signal === undefined) return next()
    const entry = controls.get(agent)
    controls.delete(agent)
    if (entry === undefined || entry.texts.length !== 1 || entry.texts[0] === '') return next()
    const signal = context.signal
    const gate = await resolveGate(agent, entry.texts[0]!, signal)
    if (gate === undefined) return next()
    signal.throwIfAborted()
    // Do not await Producer work here: assembly precedes the native tool row.
    // The ordinary tool revalidates the current gate and human authorization.
    pending.set(agent, { turn: entry.turn, gate, eventOffset: entry.eventOffset })
    // The SDK resolves section providers before this waterfall. Update this
    // request's existing section so the hint reaches the first model step.
    const section = assembly.sections.find(section => section.name === 'design:accepted-resume')
    if (section !== undefined) section.text = continuationText(agent)
    return next()
  })
  ctx.systemPrompt.section({
    name: 'design:accepted-resume', order: 580,
    text: ({ agent }) => continuationText(agent),
  })

  // A claimed choice is useful to the native tool even when the model
  // supplied only the Bundle name. It belongs to this first attempt alone.
  return (agent, rootCallId) => {
    const intent = currentIntent(agent, rootCallId)
    pending.delete(agent)
    return intent?.gate
  }

  function currentIntent(agent: Agent, rootCallId?: string) {
    const intent = pending.get(agent)
    if (intent === undefined) return undefined
    // The real tool result owns subsequent steps, including failure. Never
    // keep injecting this request and accidentally force automatic retries.
    const events = designSessionEvents(agent.session)
    const turn = designHumanTurn(events, intent.eventOffset, events.length)
    const boundary = events.slice(intent.eventOffset).find(event => event.type === 'turn/end'
      || (event.type === 'tool/call' && event.data.turn === intent.turn && event.data.name === 'run_design_skill'))
    if (turn.selectionChanged || turn.inputs.some(input => input.type === 'answers')
      || (rootCallId === undefined ? boundary !== undefined
        : boundary?.type !== 'tool/call' || boundary.data.callId !== rootCallId)) {
      pending.delete(agent)
      return undefined
    }
    return intent
  }

  function continuationText(agent: Agent | undefined): string {
    const intent = agent && currentIntent(agent)
    if (!intent) return ''
    const args = { name: intent.gate.pin.skillName, action: { routeId: intent.gate.action.routeId } }
    return `The current human message matches a pending Design continuation. It has NOT started yet. Continue the authorized action through run_design_skill with exactly ${JSON.stringify(args)}. Do not add a brief, supplement or revise_pending, ask for confirmation again, or execute the Bundle by another route. The tool revalidates the current gate and authorization. In Producer mode stay attached to its visible execution/logs; in main mode follow the returned scoped method. After the tool returns, report its actual outcome. Existing authorization permits diagnosis and repair of known failures without another human message. Respect real permission refusals, cancellation and declared handoffs; reconcile an unknown submission with saved state or receipts before another attempt.`
  }
}
