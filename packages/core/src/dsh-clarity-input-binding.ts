import type { PanelSaveClarityInput } from './panel-save.ts'
import type { Context } from '@deepseek-ai/cordis'
import * as nativeLlm from '@deepseek-ai/dsh-llm'

/** A projection of existing native request/call ownership, never Design authority. */
interface AgentLike { readonly session: { readonly id?: string } }
interface Request { readonly turn: number; readonly step: number; input?: PanelSaveClarityInput }
interface SessionBinding {
  readonly agent: AgentLike
  request?: Request
  readonly calls: Map<string, PanelSaveClarityInput>
}
interface Execution {
  readonly agent?: AgentLike
  readonly callId?: unknown
  readonly token?: WeakKey
  readonly parent?: WeakKey
}

/**
 * Read the exact loop-built request at the public llm/stream boundary, after
 * context refresh/dedup. Follow its native signal/session to tool/call turn/step
 * and opaque execution/parent tokens. Never search historical transcripts or
 * substitute a render, preview or current workspace for the admitted request.
 * Entries disappear with the owning Agent, step or execution token.
 */
export class DshClarityInputBinding {
  private readonly sessions = new WeakMap<object, SessionBinding>()
  private readonly requests = new WeakMap<AbortSignal, { readonly binding: SessionBinding; readonly request: Request }>()
  private readonly executions = new WeakMap<WeakKey, { readonly agent: AgentLike; readonly input: PanelSaveClarityInput }>()

  requested(agent: AgentLike, turn: number, step: number, signal: AbortSignal | undefined): void {
    let binding = this.sessions.get(agent.session)
    if (binding?.agent !== agent) {
      binding = { agent, calls: new Map() }
      this.sessions.set(agent.session, binding)
    }
    binding.request = signal && !signal.aborted && Number.isSafeInteger(turn) && turn > 0 && Number.isSafeInteger(step) && step > 0
      ? { turn, step } : undefined
    binding.calls.clear()
    if (binding.request && signal) this.requests.set(signal, { binding, request: binding.request })
  }

  dispatched(options: nativeLlm.GenerateOptions): void {
    // Old Hosts without this SDK marker retain the explicit-input tool path.
    if (typeof nativeLlm.isAgentLoopRequest !== 'function' || !nativeLlm.isAgentLoopRequest(options)
      || !options.signal || options.signal.aborted || typeof options.sessionId !== 'string') return
    const pending = this.requests.get(options.signal)
    if (!pending || this.sessions.get(pending.binding.agent.session) !== pending.binding
      || pending.binding.request !== pending.request || pending.binding.agent.session.id !== options.sessionId) return
    let input: PanelSaveClarityInput | undefined
    // This is the frozen request being dispatched, not session history. The
    // last typed snapshot may be retained from an earlier step when unchanged.
    for (const message of options.messages) {
      // runtime-context is declared by AgentLoop, not the standalone LLM SDK's
      // source union. Keep this adapter structural, as with prompt assembly.
      const source = message.source as { readonly kind?: string; readonly sections?: readonly { name: string; text: string }[] } | undefined
      if (message.role === 'user' && source?.kind === 'runtime-context') {
        input = inputFromNativeContext(source.sections?.find(section => section.name === 'design:clarity-input')?.text)
      }
    }
    pending.request.input = input
  }

  event(session: object, event: { readonly type: string; readonly data: unknown }): void {
    const binding = this.sessions.get(session)
    if (!binding) return
    const data = event.data as { turn?: unknown; step?: unknown; callId?: unknown } | undefined
    const request = binding.request
    if (event.type === 'tool/call' && request?.input && data?.turn === request.turn && data.step === request.step
      && typeof data.callId === 'string') binding.calls.set(data.callId, request.input)
    if ((event.type === 'step/end' && data?.turn === request?.turn && data?.step === request?.step)
      || event.type === 'turn/end') {
      binding.request = undefined
      binding.calls.clear()
    }
  }

  executing(exec: Execution): void {
    if (!exec.agent || !isExecutionToken(exec.token)) return
    if (exec.parent) {
      // PTC passes the parent token directly or in its Host descriptor.
      const key = typeof exec.parent === 'object' && 'token' in exec.parent ? exec.parent.token : exec.parent
      if (!isExecutionToken(key)) return
      const parent = this.executions.get(key)
      if (parent?.agent === exec.agent) this.executions.set(exec.token, parent)
      return
    }
    const binding = this.sessions.get(exec.agent.session)
    if (binding?.agent !== exec.agent || typeof exec.callId !== 'string') return
    const input = binding.calls.get(exec.callId)
    binding.calls.delete(exec.callId)
    if (input) this.executions.set(exec.token, { agent: exec.agent, input })
  }

  input(exec: Execution): PanelSaveClarityInput | undefined {
    if (!isExecutionToken(exec.token)) return undefined
    const binding = this.executions.get(exec.token)
    return binding && binding.agent === exec.agent ? binding.input : undefined
  }

  disposed(agent: AgentLike): void {
    if (this.sessions.get(agent.session)?.agent === agent) this.sessions.delete(agent.session)
  }
}

// DSH mints a local Symbol; opaque object keys are also supported without
// parsing their identity. Strings and globally registered Symbols are not keys.
function isExecutionToken(token: unknown): token is WeakKey {
  return (typeof token === 'object' && token !== null)
    || (typeof token === 'symbol' && Symbol.keyFor(token) === undefined)
}

function inputFromNativeContext(text: string | undefined): PanelSaveClarityInput | undefined {
  const open = '<design_clarity_input>', close = '</design_clarity_input>'
  if (typeof text !== 'string' || !text.startsWith(open) || !text.endsWith(close)) return undefined
  try {
    const input = JSON.parse(text.slice(open.length, -close.length))
    if (typeof input.projectId !== 'string' || !Number.isSafeInteger(input.selectionRevision)
      || typeof input.assessedCheckpoint !== 'string' || typeof input.kitContentHash !== 'string') return undefined
    return Object.freeze({ projectId: input.projectId, selectionRevision: input.selectionRevision,
      assessedCheckpoint: input.assessedCheckpoint, kitContentHash: input.kitContentHash })
  } catch { return undefined }
}

/** Mount only existing native events; registration never drives an Agent. */
export function registerDshClarityInputBinding(ctx: Context): DshClarityInputBinding {
  const binding = new DshClarityInputBinding()
  ctx.on('agent/request', (request, next) => {
    binding.requested(request.agent, request.turn, request.step, request.signal)
    return next()
  })
  ctx.on('session/event', (session, event) => binding.event(session, event))
  ctx.on('llm/stream', (options, next) => { binding.dispatched(options); return next() })
  ctx.on('tools/pre-execute', (exec, next) => { binding.executing(exec); return next() })
  ctx.on('agent/disposed', ({ agent }) => binding.disposed(agent))
  return binding
}
