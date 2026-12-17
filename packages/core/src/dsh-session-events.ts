/** Full host Session history across supported DSH event-access APIs. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { normalizeDesignControl } from './design-locale.ts'
import type { DesignExecutionQuestionAnswer } from './design-execution-runtime.ts'
import { parseDesignCommand, type DesignProjectInvocation } from './design-project-adapter.ts'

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

type UserEvent = Extract<SessionEvent, { type: 'user/message' }>

type ProjectEntry = { selection: 'changed' | 'unchanged'; command?: string }

export function projectEntryTask(command: DesignProjectInvocation | undefined): Pick<ProjectEntry, 'command'> {
  return command && command.verb !== 'open' && command.verb !== 'new'
    ? { command: [command.verb, command.argument].filter(Boolean).join(' ') } : {}
}

export function projectCommand(source: UserEvent['data']['source']): string | undefined {
  if (source?.kind === 'yugoo-design' && source.form === 'project-entry') return source.command
}

/** Chat and task-bearing slash commands both interrupt pending work. */
export function isDesignUserSource(source: UserEvent['data']['source']): boolean {
  return source?.kind === 'user' || !!projectCommand(source)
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
    if (event?.type === 'user/message' && isDesignUserSource(event.data.source)) count++
  }
  return count
}

/** New Host-observed input, never a model brief, plugin notice or child message. */
export function hasNewDesignDirectUserInput(session: SessionHistory, previous: number | undefined): boolean {
  if (previous === undefined) return false
  const current = designDirectUserInputCount(session)
  return current !== undefined && current > previous
}

/** Only a successful answer matching the native question can carry new scope. */
export function designQuestionAnswers(
  event: Extract<SessionEvent, { type: 'tool/result' }>, questionsByCall: ReadonlyMap<string, string>,
): readonly DesignExecutionQuestionAnswer[] {
  const message = event.data.message
  if (!message || message.isError || message.content?.length !== 1 || message.content[0]?.type !== 'text') return []
  const argumentsText = questionsByCall.get(message.toolCallId)
  if (argumentsText === undefined) return []
  const resultText = message.content[0].text
  try {
    const args = JSON.parse(argumentsText) as { questions?: unknown }
    const result = JSON.parse(resultText) as { answers?: unknown }
    if (!Array.isArray(args?.questions) || !Array.isArray(result?.answers)) return []
    const questions = new Map<string, string>()
    for (const question of args.questions) {
      if (typeof question?.id === 'string' && typeof question.question === 'string') {
        questions.set(question.id, question.question)
      }
    }
    return result.answers.flatMap(answer => {
      if (typeof answer?.id !== 'string' || !questions.has(answer.id)
        || !Array.isArray(answer.selected) || !answer.selected.every((item: unknown) => typeof item === 'string')
        || (answer.custom !== undefined && typeof answer.custom !== 'string')
        || (answer.selected.length === 0 && (answer.custom === undefined || answer.custom.trim() === ''))) return []
      return [Object.freeze({ kind: 'question-answer' as const, questionId: answer.id,
        question: questions.get(answer.id)!, selected: Object.freeze([...answer.selected]) as readonly string[],
        ...(answer.custom === undefined ? {} : { custom: answer.custom as string }) })]
    })
  } catch {
    return []
  }
}

/** A standalone continuation does not replace an earlier specific request. */
export function isBareDesignContinuation(text: string): boolean {
  const control = normalizeDesignControl(text)
  return control === '继续' || control === 'continue'
}

/** RC3 logs written before project-entry source tags can still prove who enqueued a receipt. */
function legacyProjectEntry(events: readonly SessionEvent[], index: number): ProjectEntry | undefined {
  const message = events[index]
  if (message?.type !== 'user/message' || !message.data?.id || message.data.content?.length !== 1) return
  const block = message.data.content[0]
  const entryGuidance = '\n\n请确认 Yugoo Design 已正确载入并已进入当前 Design Project，'
  if (block?.type !== 'text' || !/^(?:已|设计项目 )/u.test(block.text) || !block.text.includes('\n')) return

  // The receipt prefix is only a fast prefilter. Attribution requires the same inbox id,
  // complete message body and successful output from a single active command.
  const active = new Set<string>()
  let run: Extract<SessionEvent, { type: 'command/run' }> | undefined
  let queued = false
  let entry: ProjectEntry | undefined
  for (let i = 0; i < index; i++) {
    const event = events[i]!
    if (event.type === 'command/run') {
      run = active.size === 0 && event.data.name === 'yugoo' ? event : undefined
      active.add(event.data.commandId)
      queued = false
    } else if (event.type === 'agent/inbox/spliced' && event.data.inserted.length) {
      const [inserted] = event.data.inserted
      if (inserted?.id === message.data.id) {
        if (!run || queued || entry || event.data.inserted.length !== 1 || event.data.outcome === 'canceled'
          || inserted.source.kind !== 'user' || inserted.content.length !== 1
          || inserted.content[0]?.type !== 'text' || inserted.content[0].text !== block.text) return
        queued = true
      } else if (run) {
        run = undefined
      }
    } else if (event.type === 'command/done') {
      active.delete(event.data.commandId)
      if (run?.data.commandId !== event.data.commandId) continue
      const result = event.data.kind === 'success' && event.data.text
      if (queued && result && block.text.startsWith(result + '\n')) {
        const command = parseDesignCommand(run.data.args ?? '')
        const verb = command?.verb
        // Require the matching historic receipt format as well as provenance.
        // Never interpret the generated method as a second human brief.
        if (block.text.startsWith(result + entryGuidance)) {
          if (verb === 'new' && result.startsWith('已创建设计项目 "')) entry = { selection: 'changed' }
          if (verb === 'open' && result.startsWith('已打开设计项目 "')) entry = { selection: 'changed' }
          if (verb === 'open' && /^设计项目 "[^\n]*" \([^()\n]+\) 已是当前选择。root: /u.test(result)) entry = { selection: 'unchanged' }
          if ((verb === 'kit' || verb === 'mindset') && command?.argument && result.startsWith('已选择设计套件 "')) {
            entry = { selection: 'unchanged', ...projectEntryTask(command) }
          }
        } else if (verb === 'compose_spec') {
          entry = { selection: 'unchanged', ...projectEntryTask(command) }
        } else if (command?.argument && (verb === 'migrate' || verb === 'reconstruct')) {
          entry = { selection: 'changed', ...projectEntryTask(command) }
        }
      }
      run = undefined
    }
  }
  return entry
}

/** A design_command result already carries the revision written by select
 * or close. Match it to its actual tool call. A status read, a Kit change or
 * an idempotent open must not reset the user's scope. */
function selectionResult(events: readonly SessionEvent[], index: number): 'changed' | undefined {
  const event = events[index]
  if (event?.type !== 'tool/result') return
  const message = event.data?.message
  if (!message?.toolCallId || message.isError || message.content?.length !== 1) return
  const block = message.content[0]
  if (block?.type !== 'text' || !block.text.includes('"sourceRevision"')) return
  for (let i = index - 1; i >= 0; i--) {
    const prior = events[i]
    if (prior?.type === 'turn/start' || prior?.type === 'turn/end') return
    if (prior?.type !== 'tool/call' || prior.data.callId !== message.toolCallId) continue
    if (prior.data.name !== 'design_command') return
    try {
      const action = JSON.parse(prior.data.arguments)?.action
      if (!['open', 'new', 'reconstruct', 'migrate', 'close', 'delete'].includes(action)) return
      const receipt = JSON.parse(block.text)
      if (Number.isSafeInteger(receipt?.sourceRevision) && (receipt.kind === 'success'
        || (action === 'new' && receipt.kind === 'error' && receipt.createdProjectId))) return 'changed'
    } catch { /* A malformed result cannot prove a selection change. */ }
    return
  }
}

export function projectEntryAt(events: readonly SessionEvent[], index: number): ProjectEntry | undefined {
  const event = events[index]
  if (event?.type === 'tool/result') {
    const selection = selectionResult(events, index)
    return selection && { selection }
  }
  if (event?.type !== 'user/message') return
  const source = event.data?.source
  if (source?.kind === 'yugoo-design' && source.form === 'project-entry') return source
  if (source?.kind === 'user') return legacyProjectEntry(events, index)
}

export function designProjectEntry(events: readonly SessionEvent[], index: number): ProjectEntry['selection'] | undefined {
  return projectEntryAt(events, index)?.selection
}

// These ordinary, logged controls resume the same saved scope; they do not
// replace it. Keep their exact labels in sync with the shared Panel save entry.
const PANEL_SAVE_CONTROLS = new Set(['保存并继续', 'Save & continue', '保存并评估下一步', 'Save and assess next step',
  '保存并继续设计', 'Save and continue designing'])

export function isDesignPanelControl(text: string): boolean {
  return PANEL_SAVE_CONTROLS.has(text)
}

function isStandaloneDesignControl(event: Extract<SessionEvent, { type: 'user/message' }>): boolean {
  const content = event.data.content
  const part = content?.length === 1 ? content[0] : undefined
  return part?.type === 'text' && (isBareDesignContinuation(part.text) || isDesignPanelControl(part.text.trim()))
}

type HumanTurnInput =
  | { type: 'direct'; event: UserEvent; index: number }
  | { type: 'command'; command: string }
  | { type: 'answers'; answers: readonly DesignExecutionQuestionAnswer[] }

/** Parse one turn once per consumer. Project switches break question pairing and
 * control context, but keep a direct request that opened the selected project. */
export function designHumanTurn(events: readonly SessionEvent[], start: number, end: number) {
  let inputs: HumanTurnInput[] = []
  const questions = new Map<string, string>()
  const work = new Map<string, number>()
  let selectedFrom = start
  let unassignedFrom = start
  for (let index = start; index < end; index++) {
    const event = events[index]
    const { selection, command } = projectEntryAt(events, index) ?? {}
    if (selection === 'changed') {
      questions.clear()
      work.clear()
      // At most the direct instruction opening this project can carry over.
      // Never rebind previous work, answers or an old continuation control.
      const last = inputs.at(-1)
      inputs = !command && events[start - 1]?.type === 'turn/start' && last?.type === 'direct' && last.index >= unassignedFrom
        && !isStandaloneDesignControl(last.event) ? [last] : []
      selectedFrom = index + 1
    }
    if (command) {
      inputs.push({ type: 'command', command })
    } else if (event?.type === 'user/message' && selection === undefined && event.data?.source?.kind === 'user') {
      inputs.push({ type: 'direct', event, index })
    } else if (event?.type === 'tool/call' && event.data?.name === 'run_design_skill') {
      work.set(event.data.callId, index)
    } else if (event?.type === 'tool/call' && event.data?.name === 'ask_user_question') {
      questions.set(event.data.callId, event.data.arguments)
    } else if (event?.type === 'tool/result' && event.data?.message) {
      // Settled work in the old project cannot be rebound. Steering received
      // after dispatch remains new even if it predates the result.
      const callId = event.data.message.toolCallId
      const assigned = work.get(callId)
      if (assigned !== undefined) {
        unassignedFrom = Math.max(unassignedFrom, assigned + 1)
        work.delete(callId)
      }
      if (!questions.size) continue
      const answers = designQuestionAnswers(event, questions)
      if (answers.length) {
        questions.delete(event.data.message.toolCallId)
        inputs.push({ type: 'answers', answers })
      }
    }
  }
  return { inputs, selectedFrom, selectionChanged: selectedFrom !== start }
}

/**
 * A bare resume carries the prior scope across turns. Never infer an edit
 * limit from the model's plan, a missing call boundary or a new user brief.
 */
export function designOnlyContinued(session: SessionHistory, previous: string, current: string): boolean {
  const events = designSessionEvents(session)
  const start = events.findLastIndex(event => event.type === 'tool/call' && event.data.callId === previous)
  if (start < 0) return false
  const questions = new Map<string, string>()
  let resumed = false
  for (let i = start + 1; i < events.length; i++) {
    const event = events[i]!
    if (event.type === 'tool/call') {
      if (event.data.callId === current) return resumed
      if (event.data.name === 'ask_user_question') questions.set(event.data.callId, event.data.arguments)
    } else if (event.type === 'tool/result' && (designProjectEntry(events, i) === 'changed'
      || designQuestionAnswers(event, questions).length)) {
      return false
    } else if (event.type === 'user/message') {
      const { source, content } = event.data
      const { selection, command } = projectEntryAt(events, i) ?? {}
      if (selection === 'changed' || command) return false
      if (selection === 'unchanged') continue
      if (source.kind !== 'user') continue
      if (content?.length !== 1 || content[0]?.type !== 'text' || !isBareDesignContinuation(content[0].text)) return false
      resumed = true
    }
  }
  return false
}
