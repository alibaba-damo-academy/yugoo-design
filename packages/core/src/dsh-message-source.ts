/** Producer attribution for Yugoo's DSH messages; delivery remains Host-owned. */
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

type PanelSave = { readonly projectId: string; readonly commit: string }
type Notice = { readonly form: 'notice'; readonly summary: string; readonly panelSave?: PanelSave }

/** `kind` identifies the producer; a notice retains its own presentation metadata. */
export type YugooDesignMessageSource = { readonly kind: 'yugoo-design' } & (
  | { readonly form?: never }
  | Notice
  | { readonly form: 'project-entry'; readonly selection: 'changed' | 'unchanged'; readonly command?: string }
)

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'yugoo-design': YugooDesignMessageSource
  }
}

/**
 * Construct plugin-authored context or a delegated task without claiming human
 * input. Callers still choose the existing inject/followup delivery operation.
 * For slash commands, keep the user's input separate from the generated prompt.
 */
export function createYugooDesignMessage(input: {
  readonly content: Parameters<typeof createUserMessage>[0]['content']
  readonly notice?: string
  readonly panelSave?: PanelSave
  readonly projectEntrySelection?: 'changed' | 'unchanged'
  readonly command?: string
}): UserMessage {
  let source: YugooDesignMessageSource = { kind: 'yugoo-design' }
  if (input.projectEntrySelection !== undefined) {
    source = { kind: 'yugoo-design', form: 'project-entry', selection: input.projectEntrySelection,
      ...(input.command ? { command: input.command } : {}) }
  } else if (input.notice !== undefined) {
    source = { kind: 'yugoo-design', form: 'notice', summary: input.notice,
      ...(input.panelSave && { panelSave: input.panelSave }) }
  }
  return createUserMessage({ content: input.content, source })
}

/** Admission includes a queued notice even before the next model request.
 * A later cancellation does not authorize the producer to wake it again. */
export function hasYugooNotice(
  events: readonly SessionEvent[], matches: (source: Notice, content: UserMessage['content']) => boolean,
): boolean {
  const admitted = (message: UserMessage) => {
    const source = message?.source
    return source?.kind === 'yugoo-design' && source.form === 'notice' && matches(source, message.content)
  }
  return events.some(event => event.type === 'user/message'
    ? admitted(event.data)
    : event.type === 'agent/inbox/spliced' && event.data.inserted.some(admitted))
}
