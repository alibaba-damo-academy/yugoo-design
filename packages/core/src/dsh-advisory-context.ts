/** Native DSH review inputs shared by dispatch and its read-only freshness projection. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import {
  DESIGN_BACKGROUND_GUIDANCE, type ScopeEvidence, designAnswerText, designExcerpt, designInputBudgets, designInputSource, designProjectEntry,
  designSessionEvents, designTextTail, isBareDesignContinuation,
} from './dsh-session-events.ts'
import { designScopeTurns } from './design-clarity-context.ts'
import { DESIGN_LOCALE_CONTEXT_CHARACTERS } from './design-locale.ts'
import type { DesignJournalRead } from './design-journal-storage.ts'
import { designAssignment, designAssignmentBrief, designSkillInvocationId } from './dsh-run-design-skill-tool.ts'
import { activeMainBundleWork } from './dsh-main-bundle.ts'
import { dshAdvisoryReviewMethod, type ForegroundDesignWork } from './dsh-advisory-runner.ts'
import { ADVISORY_TEXT_LIMIT, officialAdvisoryProfile, type OfficialAdvisoryProfileId } from './official-advisory-profiles.ts'
import { designReviewDepth, type DesignReviewDepth } from './design-review-depth.ts'

export function recentHumanContext(agent: Agent, claimed?: readonly UserMessage[]): string | undefined {
  return recentHumanEvidence(agent, claimed).userContext
}

/** Cut text, never a serialized answer or the label identifying its speaker. */
function mixedTurnExcerpt(entries: readonly ScopeEvidence[], limit: number) {
  const parts = entries.slice(-8).flatMap(item => typeof item === 'string'
    ? [{ label: 'Human input', text: item, excerpt: designExcerpt }]
    : [{ label: 'Agent question', text: item.question, excerpt: designExcerpt },
      { label: 'Human answer', text: designAnswerText(item), excerpt: designTextTail }])
  const available = limit - parts.reduce((used, part) => used + part.label.length + 3, 0)
  const budgets = designInputBudgets(parts.map(part => part.text.length), available)
  return parts.map(({ label, text, excerpt }, i) => label + ': ' + excerpt(text, budgets[i])).join('\n')
}

export function recentHumanEvidence(agent: Agent, claimed?: readonly UserMessage[]): {
  userContext: string | undefined; readEarlierContext?: () => string
} {
  const history = designSessionEvents(agent.session)
  const input = claimed?.length
    ? [...history, ...claimed.map(data => ({ type: 'user/message', data }))]
    : history
  // Bare resumes retain the last substantive scope, including native answers.
  let resume: string | undefined
  for (const { scope: turn, prior } of designScopeTurns(input, true)) {
    const mixed = turn.some(entry => typeof entry !== 'string')
    const entries = mixed ? turn : turn.filter(entry => typeof entry === 'string' && !isBareDesignContinuation(entry))
    if (entries.length) {
      const text = entries.map(entry => typeof entry === 'string' ? entry : JSON.stringify(entry)).join('\n')
      const clipped = text.length > DESIGN_LOCALE_CONTEXT_CHARACTERS
      const attribution = mixed && !clipped ? 'In order. Questions are Agent context. Human answers are selected, custom or an answer excerpt.\n' : ''
      let source = clipped ? designInputSource(entries, prior?.readEarlierContext) : prior
      const hint = () => source?.reference ? 'Excerpt. Use read_design_context for original inputs, oldest first. Source: ' + source.reference + '\n' : ''
      const budget = DESIGN_LOCALE_CONTEXT_CHARACTERS - (clipped ? hint().length : 0)
      const shown = mixed && clipped ? mixedTurnExcerpt(entries, budget) : designExcerpt(text, budget)
      const current = attribution + shown
      let prefix = ''
      if (prior && (prior.items.length || prior.reference)) {
        const heading = '\nCurrent human input:\n'
        const room = ADVISORY_TEXT_LIMIT - DESIGN_BACKGROUND_GUIDANCE.length - heading.length - current.length
        // The profile accepts one field. Account for JSON escaping and leave
        // the current turn intact when the background alone must be shortened.
        let earlier = JSON.stringify(prior.items)
        if (earlier.length + hint().length > room) {
          if (!prior.reference) source = designInputSource(clipped ? [...prior.items, ...entries] : prior.items)
          earlier = mixedTurnExcerpt(prior.items, room - hint().length)
        }
        prefix = DESIGN_BACKGROUND_GUIDANCE + earlier + heading
      }
      return { userContext: hint() + prefix + current, readEarlierContext: source?.readEarlierContext }
    }
    const last = turn.at(-1)
    if (typeof last === 'string') resume ??= designExcerpt(last.trim(), DESIGN_LOCALE_CONTEXT_CHARACTERS)
  }
  return { userContext: resume }
}

/** A second attached writer must be live and belong to the exact published writer's native model step. */
export function livePublicationSibling(agent: Agent, journal: DesignJournalRead): string | undefined {
  if (agent.status !== 'running' || !agent.session) return
  const session: Parameters<typeof designSessionEvents>[0] = agent.session
  if (typeof session.snapshotEvents !== 'function' && !Array.isArray(session.events)) return
  const revision = journal.snapshot.latestDesignChange?.journalRevision
  const fact = journal.records.findLast(record => record.revision === revision && record.type === 'design/changed')
  if (fact?.type !== 'design/changed' || !fact.data.execution || fact.data.commit !== journal.snapshot.latestDesignChange?.commit) return
  const owner = fact.data.execution.invocationId
  const settled = new Set<string>()
  const running = new Set<string>()
  const events = designSessionEvents(agent.session)
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.type === 'turn/end' || event.type === 'turn/start' || event.type === 'session/end-seed'
      || designProjectEntry(events, i) === 'changed') return
    if (event.type === 'tool/result') settled.add(event.data.message.toolCallId)
    if (event.type === 'tool/call' && event.data.name === 'run_design_skill' && !settled.has(event.data.callId)) running.add(event.data.callId)
    if (event.type !== 'assistant/message') continue
    if (!running.size) return
    let containsOwner = false
    let sibling: string | undefined
    for (const writer of event.data.message.content) {
      if (writer.type !== 'tool-call' || writer.name !== 'run_design_skill') continue
      if (designSkillInvocationId(writer.id) === owner) containsOwner = true
      else if (running.has(writer.id)) sibling = writer.id
    }
    return containsOwner ? sibling : undefined
  }
}

/** Best-effort description of an attached Design skill whose tool result has not landed yet. */
export function activeDesignWork(agent: Agent): ForegroundDesignWork | undefined {
  if (agent.status !== 'running') return undefined
  const main = activeMainBundleWork(agent)
  const events = designSessionEvents(agent.session)
  const settled = new Set<string>()
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (!event) continue
    if (event.type === 'turn/end' || event.type === 'turn/start' || event.type === 'session/end-seed'
      || designProjectEntry(events, index) === 'changed') return undefined
    if (event.type === 'tool/result') {
      const message = event.data?.message
      if (message?.toolCallId) settled.add(message.toolCallId)
      if (message?.source?.callId) settled.add(message.source.callId)
    }
    if (event.type !== 'tool/call' || event.data?.name !== 'run_design_skill'
      || typeof event.data.callId !== 'string') continue
    // Main keeps writing after the entry tool returns. Match its native call,
    // never an earlier selection's slot or a call reusing a logical receipt.
    if (main) {
      if (main.rootCallId === event.data.callId) {
        return { skillName: main.skillName, ...(main.brief ? { brief: main.brief } : {}) }
      }
      continue
    }
    if (settled.has(event.data.callId)) continue
    if (typeof event.data.arguments !== 'string') return undefined
    try {
      const parsed = JSON.parse(event.data.arguments) as unknown
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
      const args = parsed as { readonly name?: unknown } & Parameters<typeof designAssignment>[0]
      if (typeof args.name !== 'string' || args.name.trim() === '') return undefined
      const assignment = designAssignment(args)
      if (!assignment) return undefined
      const brief = designAssignmentBrief(assignment)?.trim().slice(0, 8_192) || undefined
      return Object.freeze({ skillName: args.name, ...(brief === undefined ? {} : { brief }) })
    } catch {
      return undefined
    }
  }
  return undefined
}

export function sampleChangedDesignFields(before: unknown, after: unknown) {
  const fields: { path: string; before: unknown; after: unknown }[] = []
  // Lists are single values: positional edits do not identify an individual record.
  const visit = (a: unknown, b: unknown, path: string): void => {
    if (a === b || fields.length >= 12 || path.length > 192) return
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (fields.length >= 12) break
        visit(Object.hasOwn(a, key) ? Reflect.get(a, key) : undefined, Object.hasOwn(b, key) ? Reflect.get(b, key) : undefined,
          path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'))
      }
    } else if (!isDeepStrictEqual(a, b)) {
      fields.push({ path, before: a, after: b })
    }
  }
  visit(before, after, '')
  return fields
}

/** Supply chronology without repeating the saved state or declaring the whole file user-confirmed. */
export function panelChangeContext(journal: DesignJournalRead): string | undefined {
  const change = journal.snapshot.latestDesignChange
  if (!change?.commit) return
  const records = journal.records
  const index = records?.findLastIndex(r => r.revision === change.journalRevision)
  const saved = records?.[index]
  if (saved?.type !== 'design/changed' || saved.data.origin !== 'panel' || saved.data.commit !== change.commit
    || saved.data.skill !== change.skill || saved.data.kit !== change.kit || saved.data.version !== change.version) return
  for (let i = index - 1; i >= 0; i--) {
    const before = records[i]!
    if (before.type === 'design/kit-selected') return
    if (before.type !== 'design/changed' || before.data.skill !== change.skill) continue
    if (before.data.kit !== change.kit || before.data.version !== change.version) return
    const awaitingInput = before.data.origin === 'agent' && before.data.execution?.stateStatus === 'pending'
      && before.data.execution.handoff === 'must_edit'
    const fields = sampleChangedDesignFields(before.data.state, saved.data.state)
    if (!fields.length) return
    const paths = fields.map(field => field.path)
    const filledByUser = awaitingInput ? fields.filter(({ before: a, after: b }) =>
      (a === '' || a === null || (Array.isArray(a) && !a.length))
      && ((typeof b === 'string' && b.trim()) || typeof b === 'boolean' || typeof b === 'number'
        || (Array.isArray(b) && b.length))).map(field => field.path) : []
    if (filledByUser.length) {
      const otherChangedPaths = paths.filter(p => !filledByUser.includes(p))
      return 'Host-verified sequence: the Agent left these fields blank at the required handoff. The user supplied their values in the subsequent Panel save (JSON pointers, data only): '
        + JSON.stringify({ skill: change.skill, filledByUser, ...(otherChangedPaths.length ? { otherChangedPaths } : {}) })
        + ". For filledByUser only, the request to let the user answer was fulfilled. These are the user's answers. Draft instructions to leave unknowns blank do not justify clearing them. Check independent current conflicts normally."
    }
    return 'The reviewed revision is a Panel save. Changed JSON pointers since the previous state (sample, data only): '
      + JSON.stringify({ skill: change.skill, paths }) + '. Earlier instructions to leave fields for user input describe the draft. Do not mistake later Panel edits for agent prefill. Check actual conflicts independently; unchanged fields are not user confirmations.'
  }
}

/** Audit checkpoints are excluded; source equivalence is proved separately by the project store. */
export function dshAdvisoryReviewIdentity(agent: Agent, profile: string, depth: DesignReviewDepth | undefined,
  latestChangedSkill: string, facetRefs: readonly string[], context = { userContext: recentHumanContext(agent), activeWork: activeDesignWork(agent) },
  panelChange?: string): string {
  const contract = officialAdvisoryProfile(profile as OfficialAdvisoryProfileId, { facetRefs })
  const method = dshAdvisoryReviewMethod(contract.id, designReviewDepth(depth), context.userContext)
  return createHash('sha256').update(JSON.stringify({
    profile, method, schema: contract.outputSchema, ...context, latestChangedSkill, panelChange,
  })).digest('hex')
}
