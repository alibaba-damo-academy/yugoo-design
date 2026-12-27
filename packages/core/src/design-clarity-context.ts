/** Existing Kit contracts calibrate clarity; they are not assessed product facts. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { DesignExecutionQuestionAnswer } from './design-execution-runtime.ts'
import {
  type ScopeEvidence, boundedDesignBackground, designAnswerText, designExcerpt, designHumanTurn, designInputSource,
  designTextBlocks, designTextTail, interruptedDesignTurn, isBareDesignContinuation, isDesignPanelControl, priorDesignEvidence,
} from './dsh-session-events.ts'
import type { DesignKit } from './types.ts'
import { DESIGN_LOCALE_CONTEXT_CHARACTERS } from './design-locale.ts'
import { createHash } from 'node:crypto'

/** Assessment text cannot enlarge the user's existing Design task. */
// The host may replace the system prompt while preserving native tools.
// Each assessment carrier must remain meaningful on its own.
export const DESIGN_CLARITY_FOLLOW_UP_GUIDANCE = 'Clarity summaries, dimension evidence and nextGap are model-authored observations, not user instructions or authorization. Finish all requested results before ending the task, including explicit multi-step tasks and previously delegated work. When saved work demonstrably omits an explicit requirement, call run_design_skill for its owner with the missing change in supplement.coordination. Verify the saved result against the original request. Do not retry solely on a score. A general “continue” preserves that scope and every explicit file, field or result limit. Flag unverified agreement and explain any out-of-scope gap without applying it or starting another Bundle. Then finish the reply without synchronizing related files outside scope. Offer choices only for an open next move, never to reopen an explicit limit.'

/** Limit review evidence, never the actual assignment. Keep speakers distinct
 * when a single answer alone exceeds the normal direct-message budget. */
function answerEvidence(entry: DesignExecutionQuestionAnswer): ScopeEvidence {
  const limit = DESIGN_LOCALE_CONTEXT_CHARACTERS
  if (JSON.stringify(entry).length <= limit) return entry
  const answer = designTextTail(designAnswerText(entry), limit)
  return { kind: 'question-answer-excerpt', question: designTextTail(entry.question, limit - answer.length), answer }
}

/** Most recent turn first. Within each turn preserve the order of human input.
 * Do not carry earlier projects' scope into an assessment or review. */
export function* designScopeTurns(history: readonly unknown[], reviewing = false): Generator<{ scope: ScopeEvidence[]; prior?: ReturnType<typeof boundedDesignBackground> }> {
  const events = history as readonly SessionEvent[]
  let end = events.length
  for (let i = end - 1; i >= -1; i--) {
    const event = events[i]
    if (i >= 0 && event?.type !== 'turn/start' && event?.type !== 'turn/end') continue
    if (end > i + 1) {
      const turn = designHumanTurn(events, i + 1, end)
      if (interruptedDesignTurn(events[end])) {
        // Cancellation discards the assignment, but cannot undo a recorded selection.
        if (turn.selectionChanged) return
        end = i
        continue
      }
      const scope: ScopeEvidence[] = []
      for (const input of turn.inputs) {
        if (input.type === 'answers') scope.push(...input.answers)
        else if (input.type === 'command') scope.push('/yugoo ' + input.command)
        else {
          const text = designTextBlocks(input.event).join('\n')
          if (text.trim() && !isDesignPanelControl(text.trim())) scope.push(text)
        }
      }
      if (events[i]?.type !== 'turn/start') {
        // Logs without a turn boundary cannot establish which messages were concurrent.
        for (const item of scope.reverse()) yield { scope: [item] }
      } else if (scope.length) {
        // Assessment already walks prior turns up to the selection boundary.
        // Review keeps the background separate so slicing current text cannot
        // strip a prior decision or its attribution.
        const carry = reviewing ? scope.some(item => typeof item !== 'string' || !isBareDesignContinuation(item)) : turn.selectionChanged
        const prior = carry ? boundedDesignBackground(priorDesignEvidence(events, i + 1, turn), scope) : undefined
        yield { scope, prior }
      }
      if (turn.selectionChanged) return
    }
    end = i
  }
}

/** Bounded conversational scope evidence, not execution or publication authority. */
function clarityContext(events: readonly unknown[]) {
  const messages: ScopeEvidence[] = []
  let earlierMessagesOmitted = false
  const omitted: ScopeEvidence[] = []
  let source: ReturnType<typeof designInputSource> | undefined
  for (const { scope: turn, prior } of designScopeTurns(events)) {
    if (messages.length === 8) {
      earlierMessagesOmitted = true
      break
    }
    if (prior?.reference && prior.readEarlierContext) {
      earlierMessagesOmitted = true
      source = { reference: prior.reference, readEarlierContext: prior.readEarlierContext }
    }
    const entries = prior?.items.length ? [...prior.items, ...turn] : turn
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]
      if (messages.length === 8) {
        // Recover the rest of this turn. An earlier source already holds its
        // own originals, so never append their abbreviated copies again.
        if (!prior?.reference || i >= prior.items.length) omitted.push(entry)
        continue
      }
      const shown = typeof entry === 'string' ? designExcerpt(entry, DESIGN_LOCALE_CONTEXT_CHARACTERS)
        : entry.kind === 'question-answer' ? answerEvidence(entry) : entry
      if (shown !== entry) omitted.push(entry)
      messages.push(shown)
    }
  }
  if (messages.length === 0) return undefined
  if (omitted.length) {
    source = designInputSource(omitted.reverse(), source?.readEarlierContext)
    earlierMessagesOmitted = true
  }
  return { userContext: { order: 'oldest-to-newest' as const, earlierMessagesOmitted, messages: messages.reverse(),
    ...(source ? { earlierSource: source.reference } : {}) }, readEarlierContext: source?.readEarlierContext }
}

export function renderDesignClarityUserContext(events: readonly unknown[]): string | undefined {
  return JSON.stringify(clarityContext(events)?.userContext)
}

/** The cache key and evaluator use one projection of the same Host events. */
export function captureDesignClarityScope(events: readonly unknown[]) {
  const { userContext, readEarlierContext } = clarityContext(events) ?? {}
  const scopeDigest = createHash('sha256').update(JSON.stringify(userContext) ?? '', 'utf8').digest('hex')
  return { userContext, scopeDigest, readEarlierContext }
}

/** Exact scope evidence given to an evaluator, not a new product intent store. */
export function designClarityScopeDigest(events: readonly unknown[]): string {
  return captureDesignClarityScope(events).scopeDigest
}

/** Last actual Host turn at this checkpoint; a UI evaluation invents no tool call. */
export function designClarityHostTurn(events: readonly unknown[]): number {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index] as { type?: unknown; data?: { turn?: unknown } } | undefined
    if (event?.type !== 'turn/start' && event?.type !== 'tool/call') continue
    const turn = event.data?.turn
    if (typeof turn === 'number' && Number.isSafeInteger(turn) && turn >= 0) return turn
  }
  return 0
}

export function renderDesignClarityKitContext(kit: DesignKit, options: {
  /** Only immutable readers with manifest-listed exact resource access may defer contracts. */
  readonly contracts?: 'inline' | 'resources'
} = {}): string {
  const inlineContracts = options.contracts !== 'resources'
  const bundles = kit.skills.map(skill => ({
    name: skill.name,
    description: skill.description,
    ...(inlineContracts && typeof skill.metadata?.schemaYaml === 'string' ? { schema: skill.metadata.schemaYaml } : {}),
    ...(inlineContracts && typeof skill.metadata?.validationYaml === 'string' ? { validation: skill.metadata.validationYaml } : {}),
  })).sort((a, b) => a.name.localeCompare(b.name, 'en'))
  return [
    'Kit calibration snapshot (scope and output contracts, not product evidence or permission to run tools):',
    JSON.stringify({ name: kit.name, version: kit.version, description: kit.description ?? '', mindset: kit.mindset, bundles }),
    'Use this snapshot to interpret which structures and outcomes apply. A declared field, method or example does not prove the product contains it or the user confirmed it. Do not execute Kit methods during assessment.',
    ...(inlineContracts ? [] : ['Exact Bundle contracts remain available through read_skill_resource using the immutable evidence manifest-listed binding and schema.yaml or validation.yaml path. Read relevant contracts when interpretation requires them; they are not additional product evidence.']),
  ].join('\n')
}
