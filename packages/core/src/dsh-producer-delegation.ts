/** Foreground file-worker delegation installed only in a Producer scope. */
import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentOptions } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SubagentResult, SubagentRun, SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  createDesignSkillScriptTool, designEditResult, designFileRangeParameters, editReceiptProperties, readDesignFileRange,
  type DesignProducerSkillScriptPort, type ProducerProjectWorkspacePort,
} from './dsh-producer-design-tools.ts'
import type { DesignFileWorkerRequest } from './dsh-file-worker-agent.ts'
import type { DesignExecutionAttemptPayload } from './types.ts'
import type { DesignArtifactAttemptRegistry } from './artifact-attempt-registry.ts'
import { RECONSTRUCTION_WORKER_METHOD } from './reconstruction-prompt.ts'
import { DSH_KNOWLEDGE_GUIDANCE } from './design-knowledge-query.ts'
import { DESIGN_WORKER_SOURCE_GUIDANCE } from './design-generation-guidance.ts'
import type { DesignExecutionFileWorker } from './design-execution-runtime.ts'

export const DESIGN_DELEGATE_TOOL = 'design_delegate'
export const DESIGN_DELEGATE_FRONTIER_TOOL = 'design_delegate_frontier'
const DEFAULT_FRONTIER_CONCURRENCY = 4
const MAX_FRONTIER_ITEMS = 64
const READ_ARTIFACT = 'design_worker_read_artifact'
const WRITE_ARTIFACT = 'design_worker_write_artifact'
const EDIT_ARTIFACT = 'design_worker_edit_artifact'
export const WORKER_DENIED_PRODUCER_TOOLS = Object.freeze([
  'write',
  'edit',
  'delete',
  'move',
  'copy',
  'design_validate',
  'design_publish',
  'design_revisions',
  'design_restore_snapshot',
  'design_focus_artifact',
  'read_design_file',
  'design_delegate',
  'design_delegate_frontier',
])

export interface DshProducerDesignDelegation {
  install(ctx: Context): void
  settlementDiagnostics(): readonly string[]
  /** Explicit engagement assignment, before the executor's first model step. */
  startAssigned?(agent: Agent, signal: AbortSignal): Promise<AssignedFileWorkerResult | undefined>
}

type AssignedFileWorkerResult = DesignExecutionFileWorker & (
  | { readonly status: 'completed'; readonly artifact: ArtifactReceipt }
  | { readonly status: 'failed'; readonly diagnostic: string }
)

/** A real Host operation result; not a fabricated model tool call or publication. */
export function assignedFileWorkerContext(result: AssignedFileWorkerResult | undefined): string {
  return result === undefined ? '' : '\n\nHost result for this engagement\'s assigned file Worker:\n'
    + '<assigned_file_worker_result>\n' + JSON.stringify(result) + '\n</assigned_file_worker_result>'
}

export interface DshDesignDelegationOptions {
  readonly skillName: string
  readonly reconstruct?: boolean
  /** Checked read-only root shared with the Producer on a reconstruction. */
  readonly reconstructionSourceRoot?: string
  readonly provider: string
  readonly startSubagent: (provider: string, request: SubagentStartRequest) => Promise<SubagentRun>
  /** Explicit plugin-owned Worker route; other configured providers retain their native route. */
  readonly startFileWorker?: (request: Omit<DesignFileWorkerRequest, 'descriptor'>) => Promise<SubagentRun>
  /** Current engagement only. A single matching artifact task can reuse the human request and caller plan. */
  readonly singleArtifactAssignment?: string | undefined
  readonly initialArtifact?: DesignExecutionFileWorker & { readonly prompt: string }
  readonly workerEvidenceTools?: readonly string[]
  /** Documentation entry paths from the invocation's bound Bundle snapshot. */
  readonly workerResourcePaths?: readonly string[]
  readonly scripts?: DesignProducerSkillScriptPort
  readonly maxDepth: number
  readonly maxTokens?: number
  /** Maximum Workers started concurrently by one deterministic frontier call. */
  readonly maxConcurrency?: number
  readonly attempts: DesignArtifactAttemptRegistry
  readonly workspace: ProducerProjectWorkspacePort
  readonly recordAttempt: (event: Omit<DesignExecutionAttemptPayload, 'projectId' | 'invocationId' | 'skill'>) => void
}

interface WorkerAssignment {
  readonly path: string
  readonly artifactId: string
  readonly attempt: string
  readonly claimAttempt: string
  child?: string
  /** Only the latest attempted output can attest this assignment. */
  written?: boolean
}

interface PreparedFrontierItem {
  readonly artifactKind: string
  readonly artifactId: string
  readonly path: string
  readonly prompt: string
  readonly attempt: string
  readonly claims: readonly string[]
}

type WorkerTarget = Pick<PreparedFrontierItem, 'artifactKind' | 'artifactId' | 'path'>

type ArtifactReceipt = Readonly<{ path: string; sha256: string; bytes: number; attempt: string }>

type FrontierItemResult = Readonly<{
  artifact_kind: string
  artifact_id: string
  artifact_file: string
  status: 'completed' | 'failed' | 'cancelled' | 'not_started'
  artifact?: ArtifactReceipt
  diagnostic?: string
}>

interface FrontierBatchEntry {
  readonly fingerprint: string
  readonly promise: Promise<Readonly<{ batch_id: string; items: FrontierItemResult[] }>>
}

// Identifiers are normalized. Task text is also the input to frontier replay identity.
function workerPrompt(value: string): string {
  nonEmpty(value, 'design delegation prompt')
  return value
}

function nonEmpty(value: string, name: string): string {
  if (value.trim() === '') throw new Error(`${name} must be non-empty text`)
  return value.trim()
}

function artifactPath(value: string, skillName: string): string {
  const path = nonEmpty(value, 'design delegation artifact_file')
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')
    || path.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new Error(`design delegation artifact_file must be a safe relative path: ${JSON.stringify(path)}`)
  }
  if (!path.startsWith(`${skillName}/`) || path === `${skillName}/${skillName}.json`) {
    throw new Error(`design delegation artifact_file ${JSON.stringify(path)} is outside Bundle ${JSON.stringify(skillName)} artifact scope`)
  }
  return path
}

function workerFailureDetails(result: SubagentResult): string[] {
  const partial = result.output
    .filter((block): block is Extract<ContentBlock, { readonly type: 'text' }> => block.type === 'text')
    .map(block => block.text).join('')
  return [
    ...result.diagnostic === undefined ? [] : [`Diagnostic: ${result.diagnostic}`],
    ...partial === '' ? [] : [`Partial output: ${partial}`],
  ]
}

function workerFailure(result: SubagentResult): Error | undefined {
  if (result.stopReason === 'completed') return undefined
  return new Error([
    `Design artifact worker ended with ${String(result.stopReason)}`,
    ...workerFailureDetails(result),
  ].join('\n'))
}

function promptText(
  prompt: string,
  artifactKind: string,
  artifactId: string,
  path: string,
  assignmentId: string,
  { reconstruct, reconstructionSourceRoot, workerResourcePaths: resourcePaths, workerEvidenceTools, startFileWorker }: DshDesignDelegationOptions,
): string {
  // Native providers inherit through a deny list. Only the plugin Worker
  // has a closed list of inherited tools known before dispatch.
  const graph = !startFileWorker || workerEvidenceTools?.includes('design_query_knowledge')
  return [
    prompt,
    DESIGN_WORKER_SOURCE_GUIDANCE,
    ...(graph ? [DSH_KNOWLEDGE_GUIDANCE] : []),
    '', '<delegation_artifact>', JSON.stringify({ artifact_kind: artifactKind, artifact_id: artifactId, artifact_file: path }), '</delegation_artifact>',
    '', `Your only Design Project output is the pre-bound artifact ${JSON.stringify(path)}.`,
    `Use ${READ_ARTIFACT}, ${WRITE_ARTIFACT}, and ${EDIT_ARTIFACT} with assignment_id ${JSON.stringify(assignmentId)} to inspect, create, and repair that file.`,
    'Do not modify canonical Design JSON or any other Design Project file.',
    'Use inherited Host-native read-only workspace tools with their current parameter schema and permissions. For Design File evidence, use an absolute path under the disclosed Design Files root; a Host read that declares file_path needs that field, not the scoped Design reader\'s path. The pre-bound artifact tools above need assignment_id, not a filesystem path. A method\'s project-scoped list/read does not grant the Producer\'s scoped tools to this Worker.',
    'Follow the Producer assignment and shared Bundle artifact contract for the requested work, validation, and repair. A reconstruction assignment extracts source facts; it does not authorize forward design. The Host does not perform domain validation for you.',
    ...(resourcePaths === undefined ? [] : [
      '<bundle_resources>', JSON.stringify(resourcePaths), '</bundle_resources>',
      'Read the applicable output, validation and CLI contract with read_skill_resource using these current-Bundle relative paths, unless its relevant content is already supplied. Follow only relevant links. If required guidance is unavailable, report the gap rather than guessing.',
    ]),
    'Run scripts assigned to the Worker through run_skill_script using their documented CLI contract. Leave checks assigned to the integrating executor to that executor. Use input_json only for small structured requests. Paths in input_file, optional input_files and output_file are relative to design_files/, without that prefix. Use optional input_context for small metadata so artifact bytes do not pass through your context. Omit output_file for validation and diagnostic JSON. Do not read or inspect executable script source before running it unless the script itself reports an unexplained internal failure.',
    `For a new artifact or full replacement, write the complete artifact that satisfies the Bundle contract with ${WRITE_ARTIFACT}. For an existing artifact revision, use ${EDIT_ARTIFACT} for exact changes and preserve unaffected content. You need not resend the complete file through ${WRITE_ARTIFACT}. Check the complete artifact against the assignment, perform the Bundle's Worker validation and repair steps, and keep narration brief.`,
    `Do not call ${READ_ARTIFACT} merely to check whether a write was complete, and do not rewrite the whole artifact based only on that check. The replacement count confirms exact edits. If validation or repair requires inspecting a change, use offset and limit around its changedLines in the saved text.`,
    'After the assigned Worker checks and repairs, finish briefly. The Host returns the file receipt to the executor and discards success prose. No success report or extra validation for a report is needed.',
    'Do not return artifact bytes as structured JSON. A successful result requires this attempt to save the complete valid artifact on disk through its bound mutation tools or authorized script output, even when the accepted bytes are unchanged. If the Bundle contract cannot be satisfied, finish with a brief failure diagnostic and leave the assigned artifact unwritten; preserve any existing artifact. Do not create an empty, placeholder, or diagnostic-only artifact to satisfy the file requirement.',
    ...(reconstruct ? [
      '<reconstruction_assignment>',
      ...(reconstructionSourceRoot === undefined ? [] : [`Read-only evidence root: ${JSON.stringify(reconstructionSourceRoot)}`]),
      RECONSTRUCTION_WORKER_METHOD,
      '</reconstruction_assignment>',
    ] : []),
  ].join('\n')
}

function assignmentFor(
  assignments: ReadonlyMap<string, WorkerAssignment>,
  assignmentId: unknown,
  exec: ToolRunContext,
): WorkerAssignment {
  if (exec.agent === undefined) throw new Error('design artifact tools require a Worker Agent')
  const assignment = typeof assignmentId === 'string' ? assignments.get(assignmentId) : undefined
  if (assignment === undefined) throw new Error('design artifact tool is available only to an active delegated Worker')
  const child = String(exec.agent.session.id)
  if (assignment.child === undefined) assignment.child = child
  else if (assignment.child !== child) throw new Error('design artifact assignment belongs to another Worker')
  return assignment
}

function assertClaim(options: DshDesignDelegationOptions, assignment: WorkerAssignment): void {
  if (!options.attempts.isActive(assignment.artifactId, assignment.claimAttempt)
    || !options.attempts.isActive(`path:${assignment.path}`, assignment.claimAttempt)) {
    throw new Error('design artifact assignment is no longer active')
  }
}

async function artifactBytes(workspace: ProducerProjectWorkspacePort, path: string, signal: AbortSignal) {
  if (workspace.readBytes) return workspace.readBytes(path, signal)
  const file = await workspace.read(path, signal)
  return file && Buffer.from(file.content, file.encoding)
}

/** Install generic exact-file capabilities that delegated Workers inherit from the Producer scope. */
function registerArtifactTools(
  ctx: Context,
  options: DshDesignDelegationOptions,
  assignments: ReadonlyMap<string, WorkerAssignment>,
  assertLive?: () => void,
): void {
  const active = (assignment: WorkerAssignment): void => {
    assertLive?.()
    assertClaim(options, assignment)
  }
  ctx.tools.register(defineTool({
    name: READ_ARTIFACT,
    description: 'Read the pre-bound artifact. Use offset and limit for specific text lines.',
    parameters: { assignment_id: { type: 'string', required: true }, ...designFileRangeParameters },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      found: { type: 'boolean', required: true },
      path: { type: 'string', required: true },
      encoding: { type: 'string', enum: ['utf8', 'base64'] },
      content: { type: 'string' },
    } }, render: (_args, value) => [{ type: 'text', text: value.found && value.encoding === 'utf8' ? value.content! : JSON.stringify(value) }] },
    async execute(args, exec) {
      const assignment = assignmentFor(assignments, args.assignment_id, exec)
      active(assignment)
      const file = await readDesignFileRange(options.workspace, assignment.path, args, exec.signal)
      return file === undefined
        ? { found: false, path: assignment.path }
        : { found: true, path: assignment.path, ...file }
    },
  }))
  ctx.tools.register(defineTool({
    name: WRITE_ARTIFACT,
    description: 'Create or replace the exact artifact pre-bound to this Worker.',
    parameters: {
      assignment_id: { type: 'string', required: true },
      content: { type: 'string', required: true },
      encoding: { type: 'string', enum: ['utf8', 'base64'] },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      path: { type: 'string', required: true },
      written: { type: 'boolean', required: true },
    } }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) {
      const assignment = assignmentFor(assignments, args.assignment_id, exec)
      active(assignment)
      assignment.written = false
      if (args.encoding === 'base64' ? !Buffer.from(args.content, 'base64').length : !args.content.length) {
        throw new Error('Cannot write an empty Worker artifact')
      }
      await options.workspace.write(assignment.path, {
        encoding: args.encoding === 'base64' ? 'base64' : 'utf8',
        content: args.content,
      }, exec.signal)
      assignment.written = true
      return { path: assignment.path, written: true }
    },
  }))
  const batch = options.workspace.editArtifact !== undefined
  const literal = batch ? { type: 'string' } as const : { type: 'string', required: true } as const
  ctx.tools.register(defineTool({
    name: EDIT_ARTIFACT,
    description: 'Repair UTF-8 text in the exact artifact pre-bound to this Worker.'
      + (batch ? ' Submit independent changes together in edits (unique, non-overlapping original literals, all or none), or use old_text/new_text for a single edit.' : ''),
    parameters: {
      assignment_id: { type: 'string', required: true },
      ...(batch ? { edits: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        old_text: { type: 'string', required: true },
        new_text: { type: 'string', required: true },
      } } } } as const : {}),
      old_text: literal,
      new_text: literal,
      replace_all: { type: 'boolean' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: editReceiptProperties }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) {
      const assignment = assignmentFor(assignments, args.assignment_id, exec)
      active(assignment)
      assignment.written = false
      const { edits, old_text, new_text, replace_all } = args
      if (edits && (old_text !== undefined || new_text !== undefined || replace_all !== undefined)) {
        throw new Error('Use edits alone for independent replacements')
      }
      const single = old_text !== undefined && new_text !== undefined ? { old_text, new_text } : undefined
      if (!single && !edits) throw new Error('Supply old_text and new_text or edits')
      let result
      if (options.workspace.editArtifact) {
        result = await options.workspace.editArtifact(assignment.path, edits ?? [single!], exec.signal, content => {
          active(assignment)
          if (!content) throw new Error('Cannot write an empty Worker artifact')
        }, replace_all === true)
      } else {
        if (!single) throw new Error('This workspace requires a single exact edit')
        result = await options.workspace.edit(assignment.path, single.old_text, single.new_text, replace_all === true, exec.signal)
      }
      if (result.replacements > 0) assignment.written = true
      return designEditResult(assignment.path, result)
    },
  }))
}

async function runWorker(
  options: DshDesignDelegationOptions,
  artifactKind: string,
  prompt: string,
  artifactId: string,
  path: string,
  attempt: string,
  claimAttempt: string,
  assignments: Map<string, WorkerAssignment>,
  exec: Pick<ToolRunContext, 'agent' | 'signal'>,
): Promise<ArtifactReceipt> {
  let run: SubagentRun | undefined
  let primaryError: unknown
  assignments.set(attempt, { path, artifactId, attempt, claimAttempt })
  try {
    const promptBlocks: ContentBlock[] = [{ type: 'text', text: promptText(prompt, artifactKind, artifactId, path, attempt, options) }]
    run = options.startFileWorker === undefined ? await options.startSubagent(options.provider, {
      label: `${artifactKind} · ${artifactId}`, parent: exec.agent!, signal: exec.signal,
      // Official DSH composes the parent scope before applying toolFilter.
      // Keep the per-child restriction; no patched-host inheritance flag is needed.
      maxDepth: options.maxDepth,
      toolFilter: { deny: WORKER_DENIED_PRODUCER_TOOLS },
      ...options.maxTokens === undefined ? {} : { agentOptions: { maxTokens: options.maxTokens } satisfies AgentOptions },
      prompt: promptBlocks,
    }) : await options.startFileWorker({
      parent: exec.agent!, signal: exec.signal, label: `${artifactKind} · ${artifactId}`,
      prompt: promptBlocks, maxDepth: options.maxDepth,
      ...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
      inheritedToolNames: options.workerEvidenceTools ?? [],
      installWorkerTools(childCtx, child) {
        const assignment = assignments.get(attempt)
        if (assignment === undefined) throw new Error('design artifact assignment unavailable during setup')
        const assertActive = (output?: string): void => {
          if (assignments.get(attempt) !== assignment) throw new Error('design artifact assignment is no longer active')
          assertClaim(options, assignment)
          if (output !== undefined && output !== path) throw new Error('script output must match the assigned artifact')
        }
        assertActive()
        assignment.child = String(child.session.id)
        registerArtifactTools(childCtx, options, new Map([[attempt, assignment]]), assertActive)
        if (options.scripts !== undefined) childCtx.tools.register(createDesignSkillScriptTool({
          // Inputs use the invocation's already-authorized Design workspace.
          read: (inputPath, signal) => { assertActive(); return options.workspace.read(inputPath, signal) },
          async write(outputPath, file, signal) {
            assertActive(outputPath)
            await options.workspace.write(outputPath, file, signal)
            assignment.written = true
          },
        }, options.scripts, (output, signal) => {
          signal.throwIfAborted()
          assertActive(output)
          if (output !== undefined) assignment.written = false
        }))
      },
    })
    if (run.localAgent === undefined) throw new Error('direct artifact delegation requires a local Worker')
    const assignment = assignments.get(attempt)
    if (assignment === undefined) throw new Error('design artifact assignment disappeared during Worker startup')
    const childKey = String(run.localAgent.session.id)
    if (assignment.child !== undefined && assignment.child !== childKey) {
      throw new Error('design artifact assignment was claimed by another Worker during startup')
    }
    assignment.child = childKey
    options.recordAttempt({ artifactId, artifactKind, artifactFile: path, attemptId: attempt, runId: String(run.id), parentRunId: String(exec.agent!.session.id), role: 'worker', phase: 'working' })
    const result = await run.result
    const failure = workerFailure(result)
    if (failure !== undefined) throw failure
    const content = assignment.written ? await artifactBytes(options.workspace, path, exec.signal) : undefined
    exec.signal.throwIfAborted()
    assertClaim(options, assignment)
    if (content === undefined) throw new Error([
      `Design artifact worker completed without writing ${JSON.stringify(path)}`,
      ...workerFailureDetails(result),
    ].join('\n'))
    if (content.length === 0) throw new Error(`Design artifact worker wrote an empty artifact ${JSON.stringify(path)}`)
    const receipt = Object.freeze({ path, sha256: createHash('sha256').update(content).digest('hex'), bytes: content.length, attempt })
    options.recordAttempt({ artifactId, artifactKind, artifactFile: path, attemptId: attempt, runId: String(run.id), parentRunId: String(exec.agent!.session.id), role: 'worker', phase: 'completed', receipt: { path, sha256: receipt.sha256, bytes: receipt.bytes } })
    return receipt
  } catch (error) {
    primaryError = error
    options.recordAttempt({ artifactId, artifactKind, artifactFile: path, attemptId: attempt, ...(run === undefined ? {} : { runId: String(run.id) }), parentRunId: String(exec.agent!.session.id), role: 'worker', phase: exec.signal.aborted ? 'cancelled' : 'failed', diagnostics: [error instanceof Error ? error.message : String(error)] })
    throw error
  } finally {
    assignments.delete(attempt)
    if (run !== undefined) {
      try { await run.dispose() } catch (error) { if (primaryError === undefined) throw error }
    }
  }
}

function preparedFrontierItem(raw: {
  readonly artifact_kind: string
  readonly artifact_id: string
  readonly artifact_file: string
  readonly prompt: string
}, skillName: string): PreparedFrontierItem {
  const artifactKind = nonEmpty(raw.artifact_kind, 'design delegation artifact_kind')
  const artifactId = nonEmpty(raw.artifact_id, 'design delegation artifact_id')
  const path = artifactPath(raw.artifact_file, skillName)
  const prompt = workerPrompt(raw.prompt)
  return Object.freeze({
    artifactKind,
    artifactId,
    path,
    prompt,
    attempt: randomUUID(),
    claims: Object.freeze([artifactId, `path:${path}`]),
  })
}

function diagnostic(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function assertUniqueFrontier(items: readonly PreparedFrontierItem[]): void {
  const artifactIds = new Set<string>()
  const paths = new Set<string>()
  for (const item of items) {
    if (artifactIds.has(item.artifactId)) {
      throw new Error(`design delegation frontier contains duplicate artifact_id ${JSON.stringify(item.artifactId)}`)
    }
    if (paths.has(item.path)) {
      throw new Error(`design delegation frontier contains duplicate artifact_file ${JSON.stringify(item.path)}`)
    }
    artifactIds.add(item.artifactId)
    paths.add(item.path)
  }
}

function frontierFingerprint(items: readonly PreparedFrontierItem[]): string {
  return JSON.stringify(items.map(item => ({
    artifact_kind: item.artifactKind,
    artifact_id: item.artifactId,
    artifact_file: item.path,
    prompt: item.prompt,
  })))
}

async function runFrontier(
  options: DshDesignDelegationOptions,
  batchId: string,
  items: readonly PreparedFrontierItem[],
  claimAttempt: string,
  maxConcurrency: number,
  assignments: Map<string, WorkerAssignment>,
  frontier: { active: number },
  exec: ToolRunContext,
): Promise<Readonly<{ batch_id: string; items: FrontierItemResult[] }>> {
  const results: Array<FrontierItemResult | undefined> = new Array(items.length)
  let next = 0

  const settleItem = (item: PreparedFrontierItem): void => {
    options.attempts.retireAll(item.claims, claimAttempt)
    frontier.active -= 1
  }
  const runNext = async (): Promise<void> => {
    while (!exec.signal.aborted) {
      const index = next
      next += 1
      if (index >= items.length) return
      const item = items[index]!
      try {
        const artifact = await runWorker(
          options,
          item.artifactKind,
          item.prompt,
          item.artifactId,
          item.path,
          item.attempt,
          claimAttempt,
          assignments,
          exec,
        )
        results[index] = Object.freeze({
          artifact_kind: item.artifactKind,
          artifact_id: item.artifactId,
          artifact_file: item.path,
          status: 'completed',
          artifact,
        })
      } catch (error) {
        results[index] = Object.freeze({
          artifact_kind: item.artifactKind,
          artifact_id: item.artifactId,
          artifact_file: item.path,
          status: exec.signal.aborted ? 'cancelled' : 'failed',
          diagnostic: diagnostic(error),
        })
      } finally {
        settleItem(item)
      }
    }
  }

  await Promise.all(Array.from(
    { length: Math.min(maxConcurrency, items.length) },
    () => runNext(),
  ))

  for (let index = 0; index < items.length; index += 1) {
    if (results[index] !== undefined) continue
    const item = items[index]!
    const reason = 'Frontier cancelled before this Worker started.'
    options.recordAttempt({
      artifactId: item.artifactId,
      artifactKind: item.artifactKind,
      artifactFile: item.path,
      attemptId: item.attempt,
      parentRunId: String(exec.agent!.session.id),
      role: 'worker',
      phase: 'cancelled',
      diagnostics: [reason],
    })
    results[index] = Object.freeze({
      artifact_kind: item.artifactKind,
      artifact_id: item.artifactId,
      artifact_file: item.path,
      status: 'not_started',
      diagnostic: reason,
    })
    settleItem(item)
  }

  return Object.freeze({ batch_id: batchId, items: results as FrontierItemResult[] })
}

function frontierTool(
  options: DshDesignDelegationOptions,
  assignments: Map<string, WorkerAssignment>,
  frontier: { active: number; admitted(item: WorkerTarget & { prompt: string }): void },
  batches: Map<string, FrontierBatchEntry>,
  maxConcurrency: number,
): ToolDefinition {
  const itemSchema = {
    type: 'object', additionalProperties: false, properties: {
      artifact_kind: { type: 'string', required: true, description: 'Opaque activity label interpreted only by the active Bundle presentation.' },
      artifact_id: { type: 'string', required: true, description: 'Stable node id used to bind native execution activity to the panel.' },
      artifact_file: { type: 'string', required: true, description: 'Exact Bundle-owned artifact path this Worker must write.' },
      prompt: { type: 'string', required: true, description: 'Requested behavior, relevant upstream evidence or references, and Bundle validation. The Worker reads its bound file and locates the edits.' },
    },
  } as const
  const resultItemSchema = {
    type: 'object', additionalProperties: false, properties: {
      artifact_kind: { type: 'string', required: true },
      artifact_id: { type: 'string', required: true },
      artifact_file: { type: 'string', required: true },
      status: { type: 'string', required: true, enum: ['completed', 'failed', 'cancelled', 'not_started'] },
      artifact: { type: 'object', additionalProperties: false, properties: {
        path: { type: 'string', required: true },
        sha256: { type: 'string', required: true },
        bytes: { type: 'integer', required: true },
        attempt: { type: 'string', required: true },
      } },
      diagnostic: { type: 'string' },
    },
  } as const
  return defineTool({
    name: DESIGN_DELEGATE_FRONTIER_TOOL,
    description: 'Atomically submit one complete frontier of independent, pre-bound Design artifacts. '
      + 'The Host validates and claims the whole frontier before starting any Worker, runs it with bounded concurrency, and returns every item in request order after all have settled. '
      + 'Use design_delegate for a single artifact or when this frontier tool is unavailable.',
    parameters: {
      batch_id: { type: 'string', required: true, description: 'Invocation-local idempotency key. Reuse only for the exact same ordered items.' },
      items: { type: 'array', required: true, items: itemSchema, description: 'Complete independent dependency frontier; dependent work belongs in a later call.' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      batch_id: { type: 'string', required: true },
      items: { type: 'array', required: true, items: resultItemSchema },
    } }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    isConcurrencySafe: () => true,
    async execute(rawArgs, exec) {
      if (exec.agent === undefined) throw new Error('design_delegate_frontier requires a calling Producer Agent')
      const batchId = nonEmpty(rawArgs.batch_id, 'design delegation batch_id')
      if (rawArgs.items.length === 0) throw new Error('design delegation frontier must contain at least one item')
      if (rawArgs.items.length > MAX_FRONTIER_ITEMS) {
        throw new Error(`design delegation frontier cannot exceed ${MAX_FRONTIER_ITEMS} items`)
      }
      const items = Object.freeze(rawArgs.items.map(item => preparedFrontierItem(item, options.skillName)))
      assertUniqueFrontier(items)
      const fingerprint = frontierFingerprint(items)
      const existing = batches.get(batchId)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new Error(`design delegation batch_id ${JSON.stringify(batchId)} was already used for different items in this invocation`)
        }
        return existing.promise
      }

      const claimAttempt = randomUUID()
      const claims = Object.freeze(items.flatMap(item => item.claims))
      options.attempts.claimAll(claims, claimAttempt, { role: 'worker', sessionId: String(exec.agent.session.id) })
      frontier.active += items.length
      try {
        for (const item of items) {
          options.recordAttempt({
            artifactId: item.artifactId,
            artifactKind: item.artifactKind,
            artifactFile: item.path,
            attemptId: item.attempt,
            parentRunId: String(exec.agent.session.id),
            role: 'worker',
            phase: 'queued',
          })
        }
      } catch (error) {
        options.attempts.retireAll(claims, claimAttempt)
        frontier.active -= items.length
        throw error
      }
      for (const item of items) frontier.admitted(item)
      const promise = runFrontier(
        options,
        batchId,
        items,
        claimAttempt,
        maxConcurrency,
        assignments,
        frontier,
        exec,
      )
      batches.set(batchId, Object.freeze({ fingerprint, promise }))
      return promise
    },
  })
}

function delegationTool(
  options: DshDesignDelegationOptions,
  executeOne: (args: DesignExecutionFileWorker & { readonly prompt?: string }, exec: Pick<ToolRunContext, 'agent' | 'signal'>) => Promise<ArtifactReceipt>,
): ToolDefinition {
  const currentAssignment = options.initialArtifact?.prompt ?? options.singleArtifactAssignment
  return defineTool({
    name: DESIGN_DELEGATE_TOOL,
    description: 'Start one foreground Worker for one explicitly identified, pre-bound Design artifact. '
      + (options.initialArtifact
        ? 'Only a retry of the initially assigned kind, id and path can reuse its assignment. Supply a prompt for a different target, a revised task or any subsequent revision retry.'
        : currentAssignment
        ? 'When the current request names the file and its requested change, delegate by kind, id and path immediately. The Worker receives that request and finds the edits in its bound file. Supply a prompt for any other file or subtask, and after revising the assignment.'
        : 'Supply the bounded assignment and relevant evidence references. The Worker reads the bound artifact and applies the Bundle contract.'),
    parameters: {
      artifact_kind: { type: 'string', required: true, description: 'Opaque activity label interpreted only by the active Bundle presentation.' },
      artifact_id: { type: 'string', required: true, description: 'Stable node id used to bind native execution activity to the panel.' },
      artifact_file: { type: 'string', required: true, description: 'Exact Bundle-owned artifact path this Worker must write.' },
      prompt: { type: 'string', ...(currentAssignment ? {} : { required: true as const }), description: 'Specific Worker assignment and evidence references.' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      artifact_kind: { type: 'string', required: true },
      artifact: { type: 'object', required: true, additionalProperties: false, properties: {
        path: { type: 'string', required: true },
        sha256: { type: 'string', required: true },
        bytes: { type: 'integer', required: true },
        attempt: { type: 'string', required: true },
      } },
    } }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    isConcurrencySafe: () => true,
    async execute(rawArgs, exec) {
      const artifactKind = nonEmpty(String(rawArgs.artifact_kind ?? ''), 'design delegation artifact_kind')
      return { artifact_kind: artifactKind, artifact: await executeOne(rawArgs, exec) }
    },
  })
}

export function createDshDesignDelegation(options: DshDesignDelegationOptions): DshProducerDesignDelegation {
  nonEmpty(options.skillName, 'design delegation skillName')
  nonEmpty(options.provider, 'design delegation provider')
  if (!Number.isSafeInteger(options.maxDepth) || options.maxDepth < 0) throw new Error('maxDepth must be a non-negative safe integer')
  const maxConcurrency = options.maxConcurrency ?? DEFAULT_FRONTIER_CONCURRENCY
  if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency <= 0) throw new Error('maxConcurrency must be a positive safe integer')
  const assignments = new Map<string, WorkerAssignment>()
  const batches = new Map<string, FrontierBatchEntry>()
  const initial = options.initialArtifact === undefined ? undefined : {
    artifact_kind: nonEmpty(options.initialArtifact.artifact_kind, 'design delegation artifact_kind'),
    artifact_id: nonEmpty(options.initialArtifact.artifact_id, 'design delegation artifact_id'),
    artifact_file: artifactPath(options.initialArtifact.artifact_file, options.skillName),
    prompt: workerPrompt(options.initialArtifact.prompt),
  }
  // An implicit assignment describes one file. Bind it on the first actual
  // claim if the caller did not pre-bind it. A revised assignment for that
  // target makes a later prompt-less retry ambiguous, including across batches.
  let reusablePrompt = initial?.prompt ?? options.singleArtifactAssignment
  let bound: WorkerTarget | undefined = initial && {
    artifactKind: initial.artifact_kind, artifactId: initial.artifact_id, path: initial.artifact_file,
  }
  const matches = ({ artifactKind, artifactId, path }: WorkerTarget) => !bound ||
    (bound.artifactKind === artifactKind && bound.artifactId === artifactId && bound.path === path)
  const frontier = {
    active: 0,
    admitted(item: WorkerTarget & { prompt: string }) {
      if (reusablePrompt === undefined) return
      bound ??= item
      // A new owner of the same file supersedes the task even when its
      // activity label or node id changed. Other files remain independent.
      if (item.path === bound.path && (!matches(item) || item.prompt !== reusablePrompt)) reusablePrompt = undefined
    },
  }
  let initialRun: Promise<ArtifactReceipt> | undefined
  const runOne = async (raw: DesignExecutionFileWorker & { readonly prompt?: string }, exec: Pick<ToolRunContext, 'agent' | 'signal'>): Promise<ArtifactReceipt> => {
    if (exec.agent === undefined) throw new Error('design_delegate requires a calling Producer Agent')
    const artifactKind = nonEmpty(raw.artifact_kind, 'design delegation artifact_kind')
    const artifactId = nonEmpty(raw.artifact_id, 'design delegation artifact_id')
    const path = artifactPath(raw.artifact_file, options.skillName)
    const target = { artifactKind, artifactId, path }
    const prompt = workerPrompt(raw.prompt ?? (matches(target) ? reusablePrompt : undefined) ?? '')
    const attempt = randomUUID()
    const claims = Object.freeze([artifactId, `path:${path}`])
    options.attempts.claimAll(claims, attempt, { role: 'worker', sessionId: String(exec.agent.session.id) })
    frontier.active += 1
    try {
      options.recordAttempt({ artifactId, artifactKind, artifactFile: path, attemptId: attempt, parentRunId: String(exec.agent.session.id), role: 'worker', phase: 'queued' })
      frontier.admitted({ ...target, prompt })
      return await runWorker(options, artifactKind, prompt, artifactId, path, attempt, attempt, assignments, exec)
    } finally {
      options.attempts.retireAll(claims, attempt)
      frontier.active -= 1
    }
  }
  return Object.freeze({
    async startAssigned(agent: Agent, signal: AbortSignal) {
      if (!initial) return undefined
      signal.throwIfAborted()
      const identity = { artifact_kind: initial.artifact_kind, artifact_id: initial.artifact_id, artifact_file: initial.artifact_file }
      try {
        // Only the automatic initial dispatch is one operation. Later explicit
        // delegate calls can repair changed/invalid bytes or retry a failure.
        const artifact = await (initialRun ??= runOne(initial, { agent, signal }))
        signal.throwIfAborted()
        return { ...identity, status: 'completed' as const, artifact }
      } catch (error) {
        signal.throwIfAborted()
        return { ...identity, status: 'failed' as const, diagnostic: error instanceof Error ? error.message : String(error) }
      }
    },
    install(ctx: Context) {
      if (options.startFileWorker === undefined) registerArtifactTools(ctx, options, assignments)
      ctx.tools.register(delegationTool(options, runOne))
      ctx.tools.register(frontierTool(options, assignments, frontier, batches, maxConcurrency))
    },
    settlementDiagnostics: () => frontier.active === 0 ? Object.freeze([]) : Object.freeze([`${frontier.active} delegated Worker call(s) are still active`]),
  })
}
