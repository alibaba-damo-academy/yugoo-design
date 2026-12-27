/** A Bundle engagement in the existing Agent; never starts or impersonates a child. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { DesignConversationSelection } from './design-project-adapter.ts'
import type { DshProducerAgentRequest, DshProducerSkillAgentRuntime } from './dsh-producer-agent.ts'
import { registerDshProducerDesignTools, type DesignProducerFinishReceipt } from './dsh-producer-design-tools.ts'
import { designAssignmentBrief, renderResult, type RunDesignSkillPort, type RunDesignSkillResult } from './dsh-run-design-skill-tool.ts'
import { DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, DESIGN_SKILL_RESOURCE_GUIDANCE } from './design-generation-guidance.ts'
import { DSH_KNOWLEDGE_GUIDANCE } from './design-knowledge-query.ts'
import { designInvocationInput, hasNewDesignDirectUserInput } from './dsh-session-events.ts'
import { assignedFileWorkerContext } from './dsh-producer-delegation.ts'

/** Omit only known shared pre-method blocks actually supplied by Core here. */
function withoutRepeatedCoreGuidance(prompt: string, progression: string): string {
  const methodStart = Math.min(prompt.length, ...['<design_skill_body>', '<reconstruction_task>']
    .map(marker => prompt.indexOf(marker)).filter(index => index >= 0))
  let prefix = prompt.slice(0, methodStart)
  for (const guidance of [DESIGN_SKILL_RESOURCE_GUIDANCE, DSH_KNOWLEDGE_GUIDANCE, DESIGN_EXECUTOR_EVIDENCE_GUIDANCE]) {
    if (progression.includes(guidance)) prefix = prefix.replace(`\n\n${guidance}\n\n`, '\n\n')
  }
  return prefix + prompt.slice(methodStart)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

type Assignment = {
  skillName: string
  selection?: DesignConversationSelection
  brief?: string
  revisePending?: boolean
  reconstructionSourceRoot?: string
}

type Slot = Assignment & {
  rootCallId: string
  ready: ReturnType<typeof deferred<RunDesignSkillResult>>
  receipt: ReturnType<typeof deferred<DesignProducerFinishReceipt>>
  outcome: Promise<RunDesignSkillResult>
  callback?: (result: RunDesignSkillResult) => Promise<void>
  dispose?: () => Promise<void>
  invocationId?: string
  directUserInputs?: number
  settled: boolean
}
const slots = new WeakMap<Agent, Slot>()
const interrupted = new WeakMap<Agent, Assignment>()

/** Existing live engagement, not another scheduler or persisted execution status. */
export function activeMainBundleWork(agent: Agent, projectId?: string): { skillName: string; brief?: string; projectId?: string; invocationId?: string; rootCallId: string } | undefined {
  const slot = slots.get(agent)
  if (!slot || (projectId !== undefined && slot.selection?.projectId !== projectId)) return undefined
  return { skillName: slot.skillName, rootCallId: slot.rootCallId, ...(slot.brief ? { brief: slot.brief } : {}),
    ...(slot.selection === undefined ? {} : { projectId: slot.selection.projectId }),
    ...(slot.invocationId === undefined ? {} : { invocationId: slot.invocationId }) }
}

/** A prior main-mode invocation lost its scoped capability before publication. */
export function interruptedMainBundleWork(agent: Agent, selection?: DesignConversationSelection): Assignment | undefined {
  const work = interrupted.get(agent)
  if (!work || work.selection?.projectId !== selection?.projectId || work.selection?.revision !== selection?.revision) return
  return { ...work }
}

/** Share the existing engagement/settlement pipeline; only its execution location changes. */
export function createMainBundleBridge(fallback: DshProducerSkillAgentRuntime) {
  const runtime: DshProducerSkillAgentRuntime = {
    async run(request: DshProducerAgentRequest) {
      const slot = slots.get(request.parent)
      if (!slot) return fallback.run(request)
      const fiber = request.parent.ctx.plugin({ inject: ['tools', 'systemPrompt'], apply(ctx) {
        ctx.tools.restrict({ allow: [...request.allowedInheritedTools] })
        ctx.systemPrompt.section({ name: 'design:main-bundle', order: 550, text: request.systemPrompt })
        ctx.on('system-prompt/assemble', (assembly, context, next) => {
          if (context.agent === request.parent && slots.get(request.parent) === slot) {
            const progression = assembly.sections.find(section => section.name === 'design:progression')
            const bundle = assembly.sections.find(section => section.name === 'design:main-bundle')
            if (progression && bundle) bundle.text = withoutRepeatedCoreGuidance(bundle.text, progression.text)
          }
          return next()
        })
        registerDshProducerDesignTools(ctx, request.workspace, request.resources, request.handoff,
          request.activity, request.delegation?.settlementDiagnostics, request.scripts,
          request.allowedInheritedTools, request.reconstructionSourceRoot, async receipt => {
            slot.settled = true
            interrupted.delete(request.parent)
            slot.receipt.resolve(receipt)
            // Includes the existing failed outcome as well as successful publication/handoff.
            return renderResult(await slot.outcome)
          }, () => hasNewDesignDirectUserInput(request.parent.session, slot.directUserInputs))
        request.delegation?.install(ctx)
        ctx.on('tools/post-execute', async (exec, result, next) => {
          const decision = await next()
          if (exec.agent !== request.parent) return decision
          const blocked = decision.kind === 'block'
          const value = decision.kind === 'accept' && Object.hasOwn(decision, 'value') ? decision.value : result.value
          await request.activity.observeTool({ name: exec.name, arguments: exec.arguments,
            isError: result.isError || blocked, ...(!result.isError && !blocked ? { value } : {}) })
          return decision
        })
      } })
      slot.dispose = async () => { await fiber.dispose() }
      await fiber
      request.signal.throwIfAborted()
      // Only an installed executor takes over from interrupted work. A rejected
      // invocation or a pending gate has not acquired the Bundle's tools.
      interrupted.delete(request.parent)
      const assigned = await request.delegation?.startAssigned?.(request.parent, request.signal)
      request.signal.throwIfAborted()
      slot.ready.resolve({ kind: 'in_progress', summary: `${request.prompt}${assignedFileWorkerContext(assigned)}\nExecute this Bundle here in the main conversation with the installed Design tools. Do not spawn a Producer. Worker delegation remains available when the Bundle calls for it. Use design_publish to settle the Bundle and receive its result before proposing the next action; if it cannot complete, choose action:failed and include concrete diagnostics when available.` })
      return slot.receipt.promise
    },
  }
  return {
    runtime,
    wrap(port: RunDesignSkillPort, isMain: (agent: Agent, skill: string) => boolean,
      selectedProject?: (agent: Agent) => Promise<DesignConversationSelection | undefined> | DesignConversationSelection | undefined): RunDesignSkillPort {
      return {
        ...port,
        onMainSettlement(agent, callback) {
          const slot = slots.get(agent)
          if (!slot) throw new Error('No active main Bundle engagement')
          slot.callback = callback
        },
        async run(request) {
          if (slots.has(request.agent)) return { kind: 'invalid', summary: 'Finish or cancel the active Bundle before starting another.' }
          if (!isMain(request.agent, request.name)) return port.run(request)
          request.signal.throwIfAborted()
          const selection = await selectedProject?.(request.agent)
          request.signal.throwIfAborted()
          if (slots.has(request.agent)) return { kind: 'invalid', summary: 'Finish or cancel the active Bundle before starting another.' }
          const abort = new AbortController()
          const assignment: Assignment = { skillName: request.name, selection,
            reconstructionSourceRoot: request.reconstruct ? request.reconstructionSourceRoot : undefined,
            brief: designAssignmentBrief(request)?.slice(0, 8192), revisePending: request.action === undefined && request.revisePending === true }
          const slot: Slot = { ready: deferred(), receipt: deferred(), rootCallId: request.rootCallId, ...assignment,
            invocationId: request.invocationId,
            directUserInputs: designInvocationInput(request.agent.session, request.rootCallId).directUserInputs,
            settled: false,
            outcome: Promise.resolve({ kind: 'invalid', summary: 'Not started' }) }
          // Installation can fail before runtime reaches the receipt await.
          void slot.receipt.promise.catch(() => {})
          slots.set(request.agent, slot)
          const cancel = () => {
            if (slot.dispose && !slot.settled) interrupted.set(request.agent, assignment)
            abort.abort()
            slot.receipt.reject(new Error('Main Bundle ended before publication; working files are preserved.'))
          }
          const removeStopping = request.agent.ctx.on('agent/turn-stopping', ({ agent }) => {
            if (agent === request.agent) cancel()
          })
          // The initial tool signal owns preparation, not the subsequent main-Agent tools.
          request.signal.addEventListener('abort', cancel, { once: true })
          slot.outcome = port.run({ ...request, signal: abort.signal }).then(async result => {
            await slot.callback?.(result)
            return result
          }).finally(async () => {
            request.signal.removeEventListener('abort', cancel)
            removeStopping()
            try { await slot.dispose?.() }
            finally { slots.delete(request.agent) }
          })
          try {
            return await Promise.race([slot.ready.promise, slot.outcome])
          } finally {
            request.signal.removeEventListener('abort', cancel)
          }
        },
      }
    },
  }
}
