/** Resolve continuation intent; execution stays in the visible native tool chain. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { designHumanTurn, designSessionEvents, isDesignUserSource } from './dsh-session-events.ts'
import type { DesignExecutionGate } from './design-execution-runtime.ts'

type Gate = Extract<DesignExecutionGate, { kind: 'user_continue' }>
// hintTurn is present until the first attempt. An explicit retry of the
// same message still belongs to the original plan after the hint is gone.
export type DesignResumeChoice = { gate: Gate; eventOffset: number; messageId?: string; hintTurn?: number }

/** Only claimed, direct human input may produce a continuation-tool hint. */
export function installDesignResumeRouting(
  ctx: Context,
  resolveGate: (agent: Agent, text: string, signal: AbortSignal) => Promise<Gate | undefined>,
  choices = new WeakMap<Agent, DesignResumeChoice>(),
): (agent: Agent, rootCallId: string) => Gate | undefined {
  const controls = new WeakMap<Agent, { turn: number; texts: string[]; eventOffset: number; messageId?: string }>()
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (agent.session.header.origin === 'subagent' || !isDesignUserSource(message.source)) return
    choices.delete(agent)
    const current = controls.get(agent)
    const entry = current?.turn === turn ? current : { turn, texts: [], eventOffset: designSessionEvents(agent.session).length, messageId: message.id }
    // Mixed/attachment-bearing human input is never interpreted as a bare control.
    entry.texts.push(message.source.kind === 'user' && message.content.length === 1 && message.content[0]?.type === 'text'
      ? message.content[0].text : '')
    controls.set(agent, entry)
  })
  ctx.on('agent/turn-stopping', ({ agent, signal }) => {
    controls.delete(agent)
    // A completed native turn is a scheduling boundary. Only cancellation
    // revokes the already-resolved, still-unconsumed human choice here.
    if (signal?.aborted) choices.delete(agent)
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
    if (controls.has(agent)) return next() // A newer human input arrived during resolution.
    // Do not await Producer work here: assembly precedes the native tool row.
    // The ordinary tool revalidates the current gate and human authorization.
    choices.set(agent, { hintTurn: entry.turn, gate, eventOffset: entry.eventOffset, messageId: entry.messageId })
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
    if (intent) delete intent.hintTurn
    return intent?.gate
  }

  function currentIntent(agent: Agent, rootCallId?: string) {
    const intent = choices.get(agent)
    const hintTurn = intent?.hintTurn
    if (!intent || hintTurn === undefined) return undefined
    // The real tool result owns subsequent steps, including failure. Never
    // keep injecting this request and accidentally force automatic retries.
    const events = designSessionEvents(agent.session)
    const turn = designHumanTurn(events, intent.eventOffset, events.length)
    const since = events.slice(intent.eventOffset)
    const boundary = since.find(event => event.type === 'tool/call' && event.data.turn >= hintTurn && event.data.name === 'run_design_skill')
    const direct = turn.inputs.filter(input => input.type === 'direct')
    if (turn.selectionChanged || turn.inputs.some(input => input.type === 'answers' || input.type === 'command')
      || direct.length > 1 || (intent.messageId !== undefined && direct.some(input => input.event.data.id !== intent.messageId))
      || since.some(event => event.type === 'turn/end' && event.data?.reason?.kind !== 'completed')
      || (rootCallId === undefined ? boundary !== undefined
        : boundary?.type !== 'tool/call' || boundary.data.callId !== rootCallId)) {
      delete intent.hintTurn
      return undefined
    }
    // Background input can never create this claim. A later Host turn can
    // finish the user's still-pending choice under that same claim.
    return intent
  }

  function continuationText(agent: Agent | undefined): string {
    const intent = agent && currentIntent(agent)
    if (!intent) return ''
    const args = { name: intent.gate.pin.skillName, action: { routeId: intent.gate.action.routeId } }
    return `The user's accepted Design continuation has NOT started yet. Continue the authorized action through run_design_skill with exactly ${JSON.stringify(args)} before dispatching any related work. Do not add a brief, supplement or revise_pending, ask for confirmation again, or execute the Bundle by another route. The tool revalidates the current gate and authorization. In Producer mode stay attached to its visible execution/logs; in main mode follow the returned scoped method. After the tool returns, report its actual outcome. Existing authorization permits diagnosis and repair of known failures without another human message. Respect real permission refusals, cancellation and declared handoffs; reconcile an unknown submission with saved state or receipts before another attempt.`
  }
}
