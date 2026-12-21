import type { Agent } from '@deepseek-ai/dsh-agent'
import { designSessionEvents, isDesignUserSource, projectEntryAt } from './dsh-session-events.ts'

export interface LibraryKitChoice {
  readonly name: string
  readonly version: string
  readonly description?: string
  readonly titles?: readonly string[]
}

interface CreatedProject {
  readonly projectId: string
  readonly projectName: string
}

/** A failed Kit lookup leaves the new project registered. Only that side effect
 * carries forward within the same direct input, never the attempted Kit name. */
export function partialProjectCreations(session: Agent['session'], callId: string): CreatedProject[] {
  const events = designSessionEvents(session)
  const end = events.findLastIndex(event => event.type === 'tool/call' && event.data.callId === callId)
  const results = new Map<string, string>()
  const projects: CreatedProject[] = []
  for (let index = end - 1; index >= 0; index--) {
    const event = events[index]!
    if (event.type === 'turn/end' || event.type === 'turn/start') break
    if (event.type === 'user/message' && isDesignUserSource(event.data.source)) {
      const entry = projectEntryAt(events, index)
      if (!entry || entry.command) return projects
    }
    if (event.type === 'agent/inbox/spliced' && event.data.inserted.some(m => isDesignUserSource(m.source))) return projects
    if (event.type === 'tool/result') {
      const block = event.data.message.content[0]
      if (block?.type === 'text') results.set(event.data.message.toolCallId, block.text)
    } else if (event.type === 'tool/call' && event.data.name === 'design_command') {
      const result = results.get(event.data.callId)
      if (!result) continue
      try {
        const args = JSON.parse(event.data.arguments)
        if (args?.action !== 'new' || typeof args.argument !== 'string' || !args.argument.trim()) continue
        const receipt = JSON.parse(result)
        if (receipt?.kind === 'error' && typeof receipt.createdProjectId === 'string' && receipt.createdProjectId.trim()) {
          projects.push({ projectId: receipt.createdProjectId, projectName: args.argument.trim() })
        }
      } catch { /* Malformed events are not project creation receipts. */ }
    }
  }
  return []
}

/** Resolve declared identities only; a literal catalog id takes precedence over titles. */
export function exactKitName(choices: readonly LibraryKitChoice[], name: string): string | undefined {
  return choices.some(choice => choice.name === name) ? name : exactKitTitle(choices, name)
}

export function exactKitTitle(choices: readonly LibraryKitChoice[], title: string): string | undefined {
  const names = new Set(choices.filter(choice => choice.titles?.includes(title)).map(choice => choice.name))
  if (names.size > 1) throw new Error(`design: more than one Kit has the exact title ${JSON.stringify(title)}; use its catalog name`)
  return names.values().next().value
}
