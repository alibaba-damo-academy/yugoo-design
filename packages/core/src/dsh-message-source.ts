/** Producer attribution for Yugoo's DSH messages; delivery remains Host-owned. */
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'

/** `kind` identifies the producer; a notice retains its own presentation metadata. */
export type YugooDesignMessageSource = { readonly kind: 'yugoo-design' } & (
  | { readonly form?: never }
  | { readonly form: 'notice'; readonly summary: string }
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
  readonly projectEntrySelection?: 'changed' | 'unchanged'
  readonly command?: string
}): UserMessage {
  let source: YugooDesignMessageSource = { kind: 'yugoo-design' }
  if (input.projectEntrySelection !== undefined) {
    source = { kind: 'yugoo-design', form: 'project-entry', selection: input.projectEntrySelection,
      ...(input.command ? { command: input.command } : {}) }
  } else if (input.notice !== undefined) {
    source = { kind: 'yugoo-design', form: 'notice', summary: input.notice }
  }
  return createUserMessage({ content: input.content, source })
}
