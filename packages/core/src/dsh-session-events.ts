/** Full host Session history across supported DSH event-access APIs. */
import { createHash } from 'node:crypto'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { DESIGN_LOCALE_CONTEXT_CHARACTERS, normalizeDesignControl } from './design-locale.ts'
import type { DesignExecutionQuestionAnswer } from './design-execution-runtime.ts'
import { parseDesignCommand, type DesignProjectInvocation } from './design-project-adapter.ts'

interface SessionHistory {
  snapshotEvents?: () => readonly SessionEvent[]
  readonly events?: readonly SessionEvent[]
}

/** Read the full log, including inherited events; never substitute ownEvents(). */
export function availableDesignSessionEvents(session: SessionHistory): readonly SessionEvent[] | undefined {
  if (typeof session.snapshotEvents === 'function') return session.snapshotEvents()
  const events = session.events
  return Array.isArray(events) ? events : undefined
}

export function designSessionEvents(session: SessionHistory): readonly SessionEvent[] {
  const events = availableDesignSessionEvents(session)
  if (events) return events
  throw new Error('design: host Session provides neither snapshotEvents() nor events')
}

type UserEvent = Extract<SessionEvent, { type: 'user/message' }>

type ProjectEntry = { selection: 'changed' | 'unchanged'; command?: string; created?: boolean }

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

function countDirectInputs(events: readonly SessionEvent[], end: number): number {
  let count = 0
  for (let index = 0; index < end; index++) {
    const event = events[index]
    if (event?.type === 'user/message' && isDesignUserSource(event.data.source)) count++
  }
  return count
}

export function designDirectUserInputCount(session: SessionHistory): number | undefined {
  const events = availableDesignSessionEvents(session)
  return events && countDirectInputs(events, events.length)
}

/** Read the original call's turn and preceding user messages from the same Host snapshot. */
export function designInvocationInput(session: SessionHistory, callId: string): {
  readonly turn?: number
  readonly directUserInputs?: number
} {
  const events = availableDesignSessionEvents(session)
  if (!events) return {}
  const index = events.findLastIndex(event => event?.type === 'tool/call' && event.data.callId === callId)
  const call = events[index]
  if (call?.type !== 'tool/call') return {}
  return {
    ...(call.data.name === 'run_design_skill' ? { turn: call.data.turn } : {}),
    directUserInputs: countDirectInputs(events, index),
  }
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
  const entryGuidance = [
    '\n\n请确认 Yugoo Design 已正确载入并已进入当前 Design Project，',
    '\n\nYugoo Design 的项目准备动作已完成。',
  ]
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
        if (entryGuidance.some(prefix => block.text.startsWith(result + prefix))) {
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
function selectionResult(events: readonly SessionEvent[], index: number): ProjectEntry | undefined {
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
        || (action === 'new' && receipt.kind === 'error' && receipt.createdProjectId))) {
        return { selection: 'changed', created: action === 'new' && receipt.kind === 'success' }
      }
    } catch { /* A malformed result cannot prove a selection change. */ }
    return
  }
}

export function projectEntryAt(events: readonly SessionEvent[], index: number): ProjectEntry | undefined {
  const event = events[index]
  if (event?.type === 'tool/result') return selectionResult(events, index)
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

export function interruptedDesignTurn(event: SessionEvent | undefined): boolean {
  return event?.type === 'turn/end' && !!event.data?.reason && event.data.reason.kind !== 'completed'
}

type HumanEvidence = string | DesignExecutionQuestionAnswer

function previousCompletedTurn(events: readonly SessionEvent[], start: number, followPublication = false) {
  let end = start - 2
  while (end >= 0 && events[end]?.type !== 'turn/end') {
    const event = events[end]
    // DSH marks an ordinary reopen with {} and an inherited cut with { inherited: true }.
    // Only a saved invocation can link earlier work across a reopen.
    if (event?.type === 'session/end-seed' && (!followPublication || !event.data || event.data.inherited)) return
    if (event?.type === 'turn/start' || event?.type === 'user/message' || designProjectEntry(events, end) === 'changed') return
    end--
  }
  const ended = events[end]
  if (ended?.type !== 'turn/end' || interruptedDesignTurn(ended)) return
  let first = end - 1
  while (first >= 0 && events[first]?.type !== 'turn/start') {
    if (events[first]?.type === 'turn/end' || events[first]?.type === 'session/end-seed') return
    first--
  }
  if (first < 0) return
  const prior = designHumanTurn(events, first + 1, end)
  return { first, end, prior }
}

/** Keep original whitespace for execution, background and assessment alike. */
export function designTextBlocks(event: UserEvent): string[] {
  return (event.data.content ?? []).flatMap(part => part?.type === 'text' && typeof part.text === 'string' ? [part.text] : [])
}

function humanEvidence(prior: ReturnType<typeof designHumanTurn>) {
  const evidence: HumanEvidence[] = []
  for (const input of prior.inputs) {
    if (input.type === 'answers') evidence.push(...input.answers)
    if (input.type === 'direct' && !isStandaloneDesignControl(input.event)) {
      evidence.push(...designTextBlocks(input.event))
    }
  }
  return evidence
}

/** Link human inputs up to each turn's last matching publication. A later
 * correction can depend on the original decision. Neither grants authority. */
export function publishedDesignInput(
  events: readonly SessionEvent[], start: number, published: (callId: string) => boolean,
  adjacent?: ReturnType<typeof priorDesignEvidence>,
): ReturnType<typeof priorDesignEvidence> {
  const earlier: HumanEvidence[][] = []
  let cursor = start
  while (true) {
    const turn = previousCompletedTurn(events, cursor, true)
    if (!turn) break
    const { first, end, prior } = turn
    if (prior.inputs.some(input => input.type === 'command')) break
    // Adjacent evidence already includes that whole turn, including later steering.
    if (cursor !== start || !adjacent) {
      for (let i = end - 1; i >= prior.selectedFrom; i--) {
        const event = events[i]
        if (event?.type !== 'tool/call' || event.data.name !== 'run_design_skill' || !published(event.data.callId)) continue
        const inputs = humanEvidence(designHumanTurn(events, first + 1, i))
        if (inputs.length) earlier.push(inputs)
        break
      }
    }
    if (prior.selectionChanged) break
    cursor = first + 1
  }
  if (!earlier.length) return adjacent
  return { inline: adjacent?.inline ?? [], deferred: [...earlier.reverse().flat(), ...(adjacent?.deferred ?? [])] }
}

/** The Host has no cross-turn task id. Carry bounded, attributed background
 * separately from the live inputs used to authorize, interrupt or resume work. */
export function priorDesignEvidence(
  events: readonly SessionEvent[], start: number, turn: ReturnType<typeof designHumanTurn>,
): { inline: HumanEvidence[]; deferred?: HumanEvidence[] } | undefined {
  if (events[start - 1]?.type !== 'turn/start' || turn.inputs.some(input => input.type === 'command')) return
  if (!turn.inputs.some(input => input.type === 'answers' || (input.type === 'direct'
    && designTextBlocks(input.event).some(text => text.trim() && !isDesignPanelControl(text.trim()))))) return
  const created = turn.selectionChanged && projectEntryAt(events, turn.selectedFrom - 1)?.created
  if (turn.selectionChanged && !created) return
  const previous = previousCompletedTurn(events, start)
  if (!previous) return
  const { first, end, prior } = previous
  const calls = events.slice(prior.selectedFrom, end).filter(event => event.type === 'tool/call')
  const worked = calls.some(call => call.data.name === 'run_design_skill')
  const answered = prior.inputs.some(input => input.type === 'answers')
  if (created) {
    // Before the first binding the adjacent human request can be the brief,
    // regardless of whether the Host chose to inspect a Kit. Never cross work.
    if (prior.selectionChanged || worked || prior.inputs.some(input => input.type === 'command')) return
    for (let i = turn.selectedFrom - 2; i >= 0; i--) {
      const event = events[i]
      if (event?.type === 'session/end-seed' || designProjectEntry(events, i) === 'changed'
        || (event?.type === 'tool/call' && event.data.name === 'run_design_skill')) return
    }
  } else if (!worked && !answered) return
  const inline = humanEvidence(prior)
  if (created) {
    // An intervening human turn might be a pause or a change of subject.
    // Offer one earlier unassigned turn on demand without replaying it.
    const older = previousCompletedTurn(events, first + 1)?.prior
    if (older && !older.selectionChanged && !older.inputs.some(input => input.type === 'command')) {
      return { inline, deferred: humanEvidence(older) }
    }
  }
  const earlier = !created && prior.selectionChanged ? priorDesignEvidence(events, first + 1, prior) : undefined
  return earlier ? { inline: [...earlier.inline, ...inline], deferred: earlier.deferred } : { inline }
}

export type AnswerExcerpt = { readonly kind: 'question-answer-excerpt'; readonly question: string; readonly answer: string }
export type ScopeEvidence = HumanEvidence | AnswerExcerpt

export function designAnswerText(item: DesignExecutionQuestionAnswer | AnswerExcerpt): string {
  return item.kind === 'question-answer-excerpt' ? item.answer
    : [...item.selected, ...(item.custom === undefined ? [] : [item.custom])].join('\n')
}

export function designTextTail(text: string, limit: number): string {
  return text.slice(Math.max(0, text.length - limit)).replace(/^[\uDC00-\uDFFF]/, '')
}

export function designExcerpt(text: string, budget: number): string {
  if (text.length <= budget) return text
  const marker = ' […middle omitted…] '
  const half = Math.floor((budget - marker.length) / 2)
  return text.slice(0, half).replace(/[\uD800-\uDBFF]$/, '') + marker
    + designTextTail(text, half)
}

/** Preserve short decisions in full and share the rest among long messages. */
export function designInputBudgets(sizes: readonly number[], remaining: number) {
  const budgets = sizes.slice()
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b])
  for (const [rank, index] of order.entries()) {
    budgets[index] = Math.min(sizes[index], Math.floor(remaining / (sizes.length - rank)))
    remaining -= budgets[index]
  }
  return budgets
}

/** Spend the background budget on evidence, independently of current input
 * and prompt framing. An excerpt never suppresses a complete caller supplement. */
export function boundedDesignBackground(prior: ReturnType<typeof priorDesignEvidence>, current: readonly unknown[]) {
  const input = prior?.inline.filter(item => !current.includes(item)) ?? []
  const deferred = prior?.deferred ?? []
  // Reserve space for current messages in the assessment's eight-item window.
  const capacity = Math.max(0, 8 - current.length)
  const entries = input.length <= capacity ? input : input.slice(input.length - capacity)
  const sizes = entries.map(item => typeof item === 'string' ? item.length : JSON.stringify(item).length)
  const budgets = designInputBudgets(sizes, DESIGN_LOCALE_CONTEXT_CHARACTERS)
  const items = entries.map((item, i): ScopeEvidence => {
    if (sizes[i] <= budgets[i]) return item
    if (typeof item === 'string') return designExcerpt(item, budgets[i])
    const answer = designAnswerText(item)
    const question = designExcerpt(item.question, Math.floor(budgets[i] / 3))
    return { kind: 'question-answer-excerpt', question, answer: designExcerpt(answer, budgets[i] - question.length) }
  })
  if (!deferred.length && entries === input && sizes.every((size, i) => size === budgets[i])) return { items }
  const { reference, readEarlierContext } = designInputSource([...deferred, ...input])
  return { items, reference, readEarlierContext }
}

/** Freeze only the omitted inputs and keep the existing oldest-first paging format. */
export function designInputSource(entries: readonly ScopeEvidence[], earlier?: () => string) {
  const original = JSON.stringify(earlier ? [...JSON.parse(earlier()), ...entries] : entries)
  const reference = createHash('sha256').update(original).digest('hex')
  return { reference, readEarlierContext: () => original }
}

export const DESIGN_BACKGROUND_GUIDANCE = 'Earlier human input for context only. Apply only what the current request continues. Later corrections override it. Ignore unrelated or withdrawn requirements. Questions are Agent context. Never infer omitted text.\n'

export function renderDesignBackground({ items, reference }: ReturnType<typeof boundedDesignBackground>): string {
  return DESIGN_BACKGROUND_GUIDANCE + (items.length ? JSON.stringify(items) : '')
    + (reference ? '\nFor earlier decisions, check read_design_context for original inputs, oldest first. Source: ' + reference : '')
}
