import type { DesignInvocationOutcomeRead } from './design-files.ts'
import type { DesignExecutionAttemptPayload } from './types.ts'
import { DESIGN_EXECUTION_PROVENANCE_HEADING, hasExactDesignExecutionProvenanceFrame, type DesignExecutionProvenance } from './dsh-execution-provenance.ts'
import { readRenderedRunFailureDiagnostics } from './dsh-run-design-skill-tool.ts'

const object = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined

/** Recover an older audit's missing reason from the already-loaded exact Host settlement. */
export function recordedBundleFailureDiagnostics(
  projectId: string,
  skill: string,
  parentSessionId: string,
  latest: DesignInvocationOutcomeRead,
  events: readonly unknown[],
): readonly string[] | undefined {
  if (latest.outcome !== 'failed' || latest.diagnostics !== undefined) return undefined
  const calls = new Map<string, { seq: unknown; name: string; arguments: Record<string, unknown> }>()
  for (const raw of events) {
    const event = object(raw), data = object(event?.data)
    if (event?.type !== 'tool/call' || (data?.name !== 'design_publish' && data?.name !== 'run_design_skill')
      || typeof data.callId !== 'string') continue
    try {
      const args = object(typeof data.arguments === 'string' ? JSON.parse(data.arguments) : data.arguments)
      if (args && (data.name === 'run_design_skill' ? args.name === skill
        : args.action === 'failed' && Array.isArray(args.diagnostics) && args.diagnostics.every(item => typeof item === 'string'))) {
        calls.set(data.callId, { seq: event.seq, name: data.name, arguments: args })
      }
    } catch { /* Unreadable call arguments cannot explain a failure. */ }
  }
  for (const raw of [...events].reverse()) {
    const event = object(raw), message = object(object(event?.data)?.message), source = object(message?.source)
    if (event?.type !== 'tool/result' || message?.role !== 'tool' || message.isError !== false
      || typeof message.toolCallId !== 'string' || source?.kind !== 'tool' || source.callId !== message.toolCallId) continue
    const call = calls.get(message.toolCallId)
    if (!call || !Array.isArray(event.sourceEventSeqs) || !event.sourceEventSeqs.includes(call.seq) || !Array.isArray(message.content)) continue
    for (const rawContent of message.content) {
      const content = object(rawContent)
      if (content?.type !== 'text' || typeof content.text !== 'string') continue
      const text = content.text.trimEnd(), marker = `${DESIGN_EXECUTION_PROVENANCE_HEADING}\n`, index = text.lastIndexOf(marker)
      if (index < 0) continue
      try {
        const provenance = JSON.parse(text.slice(index + marker.length).split('\n')[0]!) as DesignExecutionProvenance
        if (provenance.source !== 'host-observations' || provenance.projectId !== projectId || provenance.skill !== skill
          || provenance.invocationId !== latest.invocationId || provenance.stateRevision !== latest.commit
          || provenance.parentSessionId !== parentSessionId || typeof provenance.rootCallId !== 'string' || !provenance.rootCallId
          || !hasExactDesignExecutionProvenanceFrame(text, provenance)) continue
        if (call.name === 'run_design_skill') {
          if (provenance.rootCallId !== message.toolCallId) continue
          const diagnostics = readRenderedRunFailureDiagnostics(text.slice(0, index).trimEnd())
          if (diagnostics !== undefined) return diagnostics
          continue
        }
        const diagnostics = call.arguments.diagnostics as string[]
        if (diagnostics.every(item => text.slice(0, index).includes(item))) return Object.freeze([...diagnostics])
      } catch { /* A partial/prose provenance frame is not a Host settlement. */ }
    }
  }
  return undefined
}

/** Selected-Bundle feedback; it never changes an artifact's own status. */
export interface DesignBundleExecutionOutcomeRead {
  readonly projectId: string
  readonly skill: string
  readonly checkpoint: string | null
  readonly lastOutcome?: {
    readonly outcome: 'failed' | 'cancelled' | 'no-progress'
    readonly invocationId: string
    readonly commit: string
    /** Recorded audit diagnostics, or matching live Producer observations. */
    readonly diagnostics: readonly string[]
  }
}

/** Git owns settlement; transient native diagnostics may explain that same run. */
export function projectBundleExecutionOutcome(
  projectId: string,
  skill: string,
  checkpoint: string | null,
  latest: DesignInvocationOutcomeRead | undefined,
  attempts: readonly DesignExecutionAttemptPayload[],
): DesignBundleExecutionOutcomeRead {
  const base = { projectId, skill, checkpoint }
  if (!latest || latest.outcome === 'complete' || latest.outcome === 'pause') return Object.freeze(base)
  const attempt = [...attempts].reverse().find(item => item.projectId === projectId
    && item.skill === skill && item.invocationId === latest.invocationId
    && item.role === 'producer' && item.artifactId === skill && item.phase === latest.outcome)
  return Object.freeze({ ...base, lastOutcome: Object.freeze({ ...latest, outcome: latest.outcome,
    diagnostics: Object.freeze([...(latest.diagnostics ?? attempt?.diagnostics ?? [])]),
  }) })
}
