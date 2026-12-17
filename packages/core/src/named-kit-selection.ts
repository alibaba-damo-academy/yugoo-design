import type { Agent } from '@deepseek-ai/dsh-agent'
import { designSessionEvents, isDesignUserSource, projectCommand, projectEntryAt } from './dsh-session-events.ts'

export interface LibraryKitChoice {
  readonly name: string
  readonly version: string
  readonly description?: string
  readonly titles?: readonly string[]
}

interface KitPlan {
  readonly name: string
  readonly fallbacks: readonly string[]
}

interface SelectionInput {
  readonly turn: number
  readonly messageId: string
  readonly text: string
  readonly partialProjects: readonly { projectId: string, projectName: string, kitName: string }[]
  readonly missing?: KitPlan
}

/** Use the direct input for this native call; discovery, tool results and notices cannot change it. */
export function kitSelectionInput(session: Agent['session'], callId: string, project?: string): SelectionInput | undefined {
  const events = designSessionEvents(session)
  const end = events.findLastIndex(event => event.type === 'tool/call' && event.data.callId === callId)
  if (end < 0) return undefined
  const results = new Map<string, string>()
  const partialProjects: { projectId: string, projectName: string, kitName: string }[] = []
  let missing: KitPlan | undefined
  let input: { messageId: string, text: string } | undefined
  for (let index = end - 1; index >= 0; index--) {
    const event = events[index]!
    if (event.type === 'turn/end') break
    if (event.type === 'turn/start') return input && { ...input, turn: event.seq, missing, partialProjects }
    if (input) continue
    if (event.type === 'tool/result') {
      const block = event.data.message.content[0]
      if (block?.type === 'text' && block.text.includes('design: named Kit unavailable')) {
        results.set(event.data.message.toolCallId, block.text)
      }
    } else if (event.type === 'tool/call' && results.has(event.data.callId)
      && (event.data.name === 'select_design_mindset' || event.data.name === 'design_command')) {
      let args
      try { args = JSON.parse(event.data.arguments) } catch { continue }
      if (!args || typeof args !== 'object') continue
      const choice = event.data.name === 'select_design_mindset' ? args
        : args.action === 'new' ? args.kit
        : { name: (args.action === 'kit' || args.action === 'mindset') ? args.argument : undefined }
      if (typeof choice?.name !== 'string') continue
      const name = choice.name
      const fallbacks = Array.isArray(choice.fallbacks) ? choice.fallbacks : []
      const text = results.get(event.data.callId)!
      if (event.data.name === 'design_command') {
        let result
        try { result = JSON.parse(text) } catch { continue }
        if (result?.kind !== 'error') continue
        if (args.action === 'new') {
          const id = result.createdProjectId
          if (typeof id !== 'string' || !id || typeof args.argument !== 'string' || !args.argument.trim()) continue
          if (result.text !== namedKitUnavailable(id, name, fallbacks)) continue
          partialProjects.push({ projectId: id, projectName: args.argument.trim(), kitName: name })
          if (id === project) missing = { name, fallbacks }
        } else if (project && result.text === namedKitUnavailable(project, name, fallbacks)) missing = { name, fallbacks }
      } else if (project) {
        const expected = namedKitUnavailable(project, name, fallbacks)
        if (text === 'Error: ' + expected || text === expected) missing = { name, fallbacks }
      }
    }
    const message = event.type === 'user/message' ? event.data
      : event.type === 'agent/inbox/spliced' ? event.data.inserted.findLast(m => isDesignUserSource(m.source)) : undefined
    if (message && isDesignUserSource(message.source)) {
      const entry = event.type === 'user/message' ? projectEntryAt(events, index) : undefined
      if (entry && !entry.command) continue
      input = { messageId: String(message.id ?? event.seq), text: entry?.command ?? projectCommand(message.source)
        ?? message.content.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n') }
    }
  }
  return undefined
}

export function namedKitUnavailable(project: string, name: string, fallbacks: readonly string[] = []): string {
  return `design: named Kit unavailable ${JSON.stringify(fallbacks.length ? { project, name, fallbacks } : { project, name })}. Report the missing Kit. Stop its dependent work; leave the project selection unchanged.`
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })

// Compare identities only. Quoted titles are one literal even when they contain spaces.
export function containsKitIdentity(text: string, name: string): boolean {
  if (!name || !text.includes(name)) return false
  let quotedMatch = false
  const unquoted = text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"\n]*"|`[^`\n]*`|'[^'\n]*'/gu, span => {
    if (span.slice(1, -1) === name) quotedMatch = true
    return ' '
  })
  if (quotedMatch) return true
  // Letters, digits and the separators used in catalog identifiers belong to the name.
  for (let at = unquoted.indexOf(name); at !== -1; at = unquoted.indexOf(name, at + name.length)) {
    const before = unquoted.slice(0, at), after = unquoted.slice(at + name.length)
    if (!/[\p{L}\p{M}\p{N}_-]\.?$/u.test(before) && !/^\.?[\p{L}\p{M}\p{N}_-]/u.test(after)) return true
    // Chinese prose need not leave spaces around a name. Segment only these
    // adjacent cases and preserve the punctuation inside dotted or hyphenated ids.
    if (!/\p{Script=Han}$/u.test(before) && !/^\p{Script=Han}/u.test(after)) continue
    if (/[\p{L}\p{N}_-]\.$|[_-]$/u.test(before) || /^\.[\p{L}\p{N}_-]|^[_-]/u.test(after)) continue
    const segments = words.segment(unquoted)
    if (segments.containing(at)?.index === at && (!after || segments.containing(at + name.length)?.index === at + name.length)) return true
  }
  return false
}

/** A missing named target belongs only to that project and the user input which requested it. */
export class NamedKitSelection {
  private readonly missing = new WeakMap<Agent['session'], {
    project: string, turn: number, messageId: string, name: string, fallbacks: readonly string[]
  }>()

  recordMissing(session: Agent['session'], project: string, input: SelectionInput | undefined, name: string, fallbacks: readonly string[] = []): boolean {
    if (!input || !containsKitIdentity(input.text, name)) return false
    const prior = this.missing.get(session)
    if (input.missing || (prior?.project === project && prior.turn === input.turn && prior.messageId === input.messageId)) return true
    this.missing.set(session, { project, turn: input.turn, messageId: input.messageId, name, fallbacks })
    return true
  }

  async check(session: Agent['session'], project: string, input: SelectionInput | undefined, name: string,
    catalog: () => Promise<readonly LibraryKitChoice[]>, fallbacks: readonly string[] = []): Promise<void> {
    const prior = this.missing.get(session)
    if (!input) return
    const plan = prior?.project === project && prior.turn === input.turn && prior.messageId === input.messageId ? prior : input.missing
    if (!plan) return
    const sameFallbacks = fallbacks.length === plan.fallbacks.length && fallbacks.every((entry, i) => entry === plan.fallbacks[i])
    if (name === plan.name && (!fallbacks.length || sameFallbacks)) return
    // Only the same identity may be recovered in this request. Mentioning another Kit
    // in free text (including an explicit exclusion) grants no replacement authority.
    if (!fallbacks.length && exactKitTitle(await catalog(), plan.name) === name) return
    throw new Error(`design: requested Kit ${JSON.stringify(plan.name)} was unavailable. The project selection is unchanged. Report the missing Kit and stop its dependent work. A direct user selection or a new user request can choose another Kit.`)
  }
}

export function exactKitTitle(choices: readonly LibraryKitChoice[], title: string): string | undefined {
  const names = new Set(choices.filter(choice => choice.titles?.includes(title)).map(choice => choice.name))
  if (names.size > 1) throw new Error(`design: more than one Kit has the exact title ${JSON.stringify(title)}; use its catalog name`)
  return names.values().next().value
}
