/** Standard MCP transport over the existing authenticated companion API. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { isAbsolute, join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { requireThreadId } from './codex-connection.mjs'
import { chatgptPanelBinding } from './codex-desktop-connection.mjs'
import { z } from 'zod/v4'
import { callCompanion } from './connection-file.mjs'
import { modelRequest, modelResponse, modelTextResult } from './model-response.mjs'
import { runCompanionCommand, selectedPanelProject } from './project-commands.mjs'
import { PANEL_COMPONENT_CATALOG, GENERATED_COMPONENT_KINDS } from '../../core/src/panel-component-catalog.ts'
import { queryPanelAuthoringReference } from '../../core/src/panel-authoring-reference.ts'
import { DESIGN_GIT_READ_ACTIONS, DESIGN_GIT_READ_DESCRIPTION, designGitReadArguments,
  DESIGN_CLARITY_OUTPUT_SCHEMA, DESIGN_REVIEW_SELECTION_DESCRIPTION, OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE,
  OFFICIAL_ALIGNMENT_PROFILE, officialAdvisoryProfile, DESIGN_REVISIT_DESCRIPTION } from '../../core/lib/index.js'

async function readPackagedAuthoringReference() {
  const bytes = await readFile(new URL('../authoring/panel-components.json', import.meta.url))
  if (bytes.length > 6_000_000) throw Error('Packaged authoring reference exceeds its bounded size')
  return JSON.parse(bytes.toString('utf8'))
}

// A single MCP server can receive interleaved calls from different conversations.
// Never use its process environment, transport session or the previous caller.
function codexCommandThread(meta, explicit) {
  let turn = meta?.['x-codex-turn-metadata']
  try {
    if (typeof turn === 'string') turn = JSON.parse(turn)
    const ids = [meta?.threadId, meta?.['openai/threadId'], turn?.thread_id].filter(id => id !== undefined)
    if (!ids.length && explicit !== undefined) return explicit
    if (new Set(ids).size === 1) return requireThreadId(ids[0])
  } catch { /* No usable unambiguous thread for this call. */ }
  throw Error('Codex did not supply a single current thread. No project command ran. Run scripts/design.mjs command --host codex --input "..." directly in the current main conversation without --thread.')
}

export function createDesignMcp({ codexDesktop = false, commandOptions = {}, openChatgptPanel, loadAuthoringReference = readPackagedAuthoringReference } = {}) {
  const server = new McpServer({ name: 'design-system', version: '0.1.0' }, {
    instructions: 'Use the exact connection file printed by this task’s companion. Never find a latest/global connection. Native host tools own agents and files. These tools neither spawn agents nor authenticate the caller as a child. After an uncertain write result inspect current state before retrying.',
  })
  const path = z.string().refine(isAbsolute, 'An absolute path is required.')
  const connection = path.describe('Exact private connection file printed by serve for this project/main conversation. Pass the path, never its token or contents.')
  // Exact host-specific identity is verified by the bound server, not inferred here.
  const nativeId = z.string().regex(/^[a-zA-Z0-9][\w-]{0,127}$/)
  server.registerTool('design_list_panel_components', {
    description: 'Discover the installed runtime panel vocabulary before authoring a Bundle. No project, connection or model is required. Omit reference for purposes and composition flags from the shared Core catalog. With an exact name, reference=contract/docs/examples reads matching packaged source-derived authoring material; type selects a local declaration or nested property only for contract. Coverage labels distinguish dedicated docs from shared references. Not a complete per-component parameter schema or standard A2UI specification. generated indicates restricted generation availability, not edit permission.',
    inputSchema: z.object({ name: z.string().min(1).max(128).optional(),
      reference: z.enum(['contract', 'docs', 'examples']).optional(), type: z.string().min(1).max(256).optional() }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async ({ name, reference, type }) => {
    if (name !== undefined && !Object.hasOwn(PANEL_COMPONENT_CATALOG, name)) {
      return { isError: true, content: [{ type: 'text', text: 'Unknown panel component. Omit name to list the supported vocabulary.' }] }
    }
    if (reference !== undefined || type !== undefined) {
      if (!name || !reference || (type !== undefined && reference !== 'contract')) {
        return { isError: true, content: [{ type: 'text', text: 'Authoring references require an exact component name; type is valid only with reference=contract.' }] }
      }
      try {
        const result = queryPanelAuthoringReference(await loadAuthoringReference(), name, reference, type)
        const text = JSON.stringify(result)
        if (Buffer.byteLength(text) > 262144) throw Error('Authoring response exceeds its bounded size')
        return { content: [{ type: 'text', text }] }
      } catch {
        return { isError: true, content: [{ type: 'text', text: 'Authoring reference unavailable, incompatible, or unknown. Install matching reference material and use a declared type/property. No source checkout fallback is performed.' }] }
      }
    }
    const components = (name === undefined ? Object.keys(PANEL_COMPONENT_CATALOG) : [name]).map(kind => {
      const entry = PANEL_COMPONENT_CATALOG[kind]
      return { name: kind, description: entry.description, sourceBound: entry.sourceBound === true,
        ownsWorkspace: entry.ownsWorkspace === true, generated: GENERATED_COMPONENT_KINDS.includes(kind) }
    })
    return { content: [{ type: 'text', text: JSON.stringify({ components,
      contract: 'Runtime vocabulary and composition guidance only; not a complete parameter schema or standard A2UI specification.' }) }] }
  })
  // Project management must work before a Panel/connection exists. Same
  // repository as the native CLI entry, with the binding supplied by this Host.
  const projectOptions = {
    stateRoot: join(homedir(), '.local/state/design-system/companion'),
    kitRoot: join(dirname(fileURLToPath(import.meta.url)), '../kits/web_app'),
    ...commandOptions,
  }
  // The transport may serve multiple conversations. Never address a Panel by recency.
  const panels = new Map()
  async function closePanel(threadId) {
    const entry = panels.get(threadId)
    panels.delete(threadId)
    if (entry) await (await entry.ready).close()
  }
  if (codexDesktop && openChatgptPanel) {
    server.server.onclose = () => { void Promise.allSettled([...panels.keys()].map(closePanel)) }
    server.registerTool('design_chatgpt_panel', {
      description: 'In ChatGPT Work on Mac, start or reuse the selected Yugoo Panel. Show the browser link. If the user also requested new content, use the private connectionPath for the Bundle tools and publish that content before ending the turn. Do not wait for a save. Save & continue notifies this conversation via the desktop.',
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    }, async (_, { _meta }) => {
      const { threadId, chatgptConversationId } = chatgptPanelBinding(_meta)
      const selected = await selectedPanelProject(projectOptions, 'codex', threadId)
      let entry = panels.get(threadId)
      if (entry && (entry.projectId !== selected?.projectId || entry.root !== selected?.root || entry.chatgptConversationId !== chatgptConversationId)) {
        await closePanel(threadId)
        entry = undefined
      }
      if (!selected) throw Error('Select a Yugoo project in this conversation first.')
      if (!entry) {
        const ready = openChatgptPanel({ ...projectOptions, threadId, chatgptConversationId, projectRoot: selected.root })
        entry = { projectId: selected.projectId, root: selected.root, ready, chatgptConversationId }
        panels.set(threadId, entry)
        ready.catch(() => { if (panels.get(threadId) === entry) panels.delete(threadId) })
      }
      const panel = await entry.ready
      if (entry !== panels.get(threadId)) throw Error('This Panel was closed.')
      const url = new URL(panel.url)
      url.searchParams.set('view', 'panel-only')
      return { content: [{ type: 'text', text: JSON.stringify({ url: url.href, connectionPath: panel.connectionPath,
        backgroundReviewBackend: panel.backgroundReviewBackend ?? null }) }] }
    })
  }
  const commandIdentity = codexDesktop ? 'Codex Desktop supplies the current thread on each call. Omit threadId.'
    : 'Pass the exact host and main native session ID supplied by the host, never guess or use a child ID.'
  server.registerTool('design_command', {
    description: 'Run any project command from explicit or natural-language intent: help/list/status/new/open/kit/close/migrate/reconstruct/delete/compose_spec. Available before serve: no connection required. compose_spec prepares composition guidance for saved design and artifacts in the authorized coding workspace existing specs; follow conversationPrompt to write/check specs, not merely return its receipt, and do not infer coding authorization. Main conversation only. ' + commandIdentity + ' Select a project before its Kit. On a name collision never substitute open for new. Use another authorized name or clarify it. migrate stages recognized Design Files in a new project under the selected Kit for validation/adaptation; it does not restore complete project history. reconstruct extracts design from non-design source materials. Selection changes follow user intent; delete requires explicit authorization and preserves files. A successful selection change returns panelRestartRequired: restart only your own Panel using selected.root and the same main session. conversationPrompt is guidance, not new user authorization.',
    inputSchema: z.object({
      ...(codexDesktop ? { host: z.literal('codex').optional() } : {
        host: z.enum(['codex', 'claude-code', 'qoder', 'qwenwork', 'workbuddy']),
        threadId: nativeId,
      }),
      action: z.enum(['help', 'list', 'status', 'new', 'open', 'kit', 'mindset', 'close', 'migrate', 'reconstruct', 'delete', 'compose_spec']),
      argument: z.string().min(1).max(8192).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ host = 'codex', threadId, action, argument }, extra) => {
    try {
      if (host === 'codex') threadId = codexCommandThread(extra._meta, threadId)
      const result = await runCompanionCommand({
        ...projectOptions, host, threadId,
        input: `${action}${argument === undefined ? '' : ` ${argument}`}`,
      })
      if (result.panelRestartRequired && panels.has(threadId)) await closePanel(threadId)
      return { ...(result.kind === 'error' ? { isError: true } : {}), content: [{ type: 'text', text: JSON.stringify(result) }] }
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: String(error.message ?? error).replace(/[a-f0-9]{64}/gi, '[redacted]') }] }
    }
  })
  const nativeRunId = nativeId.describe('Actual native child ID returned by this host\'s launch tool (WorkBuddy: agent-...). Never a custom task name, Bundle invocationId, parent session ID or transcript filename.')
  const nativeParentRunId = nativeId.describe('Actual native parent ID. Where optional, omit to use the bound main conversation; a nested Worker must supply its real Producer parent ID. WorkBuddy supports only a Producer of the bound main conversation.')
  const nativeTranscriptPath = path.describe('Exact Host-supplied child history locator, never the parent/main path. Where optional, omit and let the adapter resolve it from the actual runId. Codex paginated history uses the typed Host API, not this file, for identity and proof. WorkBuddy derives its canonical child path and rejects foreign paths.')
  const nativeTaskPath = path.describe('Exact native task metadata path for Qoder or QwenWork only; normally resolved from their bound session. Not a transcript path. Omit for WorkBuddy, Codex and Claude Code.')
  const nativeRun = z.object({ runId: nativeRunId, parentRunId: nativeParentRunId, transcriptPath: nativeTranscriptPath, taskPath: nativeTaskPath.optional() }).strict()
  const nativeLaunch = z.object({runId:nativeRunId.optional(),parentRunId:nativeParentRunId.optional(),transcriptPath:nativeTranscriptPath.optional(),taskPath:nativeTaskPath.optional(),
    launchCallId:z.string().min(1).describe('Codex only: exact native spawn call ID recorded in the parent transcript, as an alternative to runId. Other hosts must omit this and supply their actual native child runId.').optional(),
    agentPath:z.string().min(1).describe('Codex only: uniquely recorded native agent path used to resolve the actual child runId. Other hosts must omit this and supply their actual native child runId.').optional()}).strict()
  const register = (name, method, description, schema, readOnly = false, project = value => value, mapParams = value => value) => {
    server.registerTool(name, { description, inputSchema: z.object({ connection, ...schema }).strict(),
      annotations: { readOnlyHint: readOnly, openWorldHint: false } }, async ({ connection: file, ...params }) => {
      try {
        const { details, ...operationParams } = params
        const operation = typeof method === 'function' ? method(operationParams) : method
        const request = modelRequest({ method: operation, params: mapParams(operationParams) })
        const result = modelResponse(operation, project(await callCompanion(file, request)), { details, params: request.params })
        return modelTextResult(result)
      } catch (error) {
        // Never expose malformed connection-file bytes or an access token.
        const message = error instanceof SyntaxError ? 'Invalid JSON in local connection or server response.' : String(error.message ?? error).replace(/[a-f0-9]{64}/gi, '[redacted]')
        // Only the service's separate locator survives redaction. Never take an ID from error text.
        const locator = name === 'design_claim_action' && error.advisoryId ? '\nadvisoryId: ' + error.advisoryId : ''
        return { isError: true, content: [{ type: 'text', text: message + locator }] }
      }
    })
  }
  const studioMethods = {
    catalog: 'studioWorkspace', list: 'studioInstanceList', read: 'studioInstanceRead', copy: 'studioInstanceCopy', create: 'studioInstanceCreate',
    rename: 'studioInstanceRename', readFile: 'studioInstanceFile', prepareChanges: 'studioInstancePrepareChanges',
    saveChanges: 'studioInstanceSaveChanges', updateMounts: 'studioInstanceMounts', preview: 'studioInstancePreview',
  }
  register('design_studio_customize', input => {
    if (Object.hasOwn(input.request, 'authoringRequestId')) throw new Error('Pass the Studio request locator at the tool top level, not inside source changes.')
    if (input.authoringRequestId !== undefined && input.action !== 'prepareChanges') throw new Error('A Studio authoring request can be associated only with candidate preparation.')
    if (input.action === 'prepareChanges' && input.authoringRequestId === undefined) return 'studioAuthoringPrepareChanges'
    return studioMethods[input.action]
  },
    'Customize reusable Kit/Bundle methods, schemas, validation and Panels in the same working copies shown in Studio. '
      + 'Read the installed design-bundle-creator or design-kit-creator skill for authoring methods; design-skill-creator covers method/output-contract changes and design-component covers Panel composition. '
      + 'This edits authoring content, not a Design Project. catalog lists installed pins; list/read reopen copies; '
      + 'copy takes kind and an exact kit or bundle {name,version}; readFile reads relative source paths. '
      + 'prepareChanges takes {id,expectedRevision,changes:[{path,content}],bundle?} and returns the diff, diagnostics, preview and digest WITHOUT saving. An ordinary conversation proposal also returns authoring with its exact Studio review locator and entry URL; this never saves or authenticates a new caller. '
      + 'Use saveChanges only when the user has explicitly authorized saving: send the same request and digest with mode validated, '
      + 'or mode draft for intentionally incomplete work. updateMounts owns Kit mount changes. No publishing, installation or model dispatch. '
      + 'Use this main conversation’s exact connection file; after conflict or an uncertain response, read the current revision before proposing another save.',
    { action: z.enum(Object.keys(studioMethods)), request: z.record(z.string(), z.unknown()).describe('Existing Studio operation input. catalog accepts query; list accepts {}; create takes kind kit/bundle and title {zh,en}; copies require exact pins; edits and saves require the working-copy id and expectedRevision. Never supply a filesystem root, Agent identity, model or credential.'),
      authoringRequestId: z.string().min(1).max(128).optional().describe('prepareChanges only: exact requestId supplied by the Studio conversation request. A locator, not permission. Omit for ordinary Host conversation customization; never invent or infer a latest request.') },
    false, value => value, input => input.authoringRequestId === undefined ? input.request : { ...input.request, authoringRequestId: input.authoringRequestId })
  register('design_experience', 'experience',
    'Prepare, write and publish a scenario experience from current Design Files when the user requests one. This derived view does not change Bundle facts. Prepare returns the shared authoring method and captures sources; write HTML using its returned version, then publish sections with matching artifact IDs. Reuse the exact connection and current user authorization; no Bundle run registration is needed for this derived view.', {
      action: z.enum(['prepare', 'write', 'publish']), id: z.string(),
      version: z.string().optional(), sources: z.array(z.string()).optional(), stylesheet: z.string().optional(),
      artifactId: z.string().optional(), content: z.string().optional(), offset: z.number().int().nonnegative().optional(),
      title: z.string().optional(), purpose: z.string().optional(),
      sections: z.array(z.object({ id: z.string(), title: z.string(), sources: z.array(z.string()), assumptions: z.array(z.string()) }).strict()).optional(),
    })
  register('design_status', 'readWorkspace', 'Read compact project/checkpoint, execution, handoff and independent UST/KAG/GRA status. For readyAdvisoryIds, read the accepted action with design_read_review_action before acting. UST reasons are returned once in services.ust.assessment. details=true includes the complete host-specific background protocol and full workspace for explicit diagnosis; ordinary status does not need it. Read-only: never evaluates, indexes, probes or launches. Accepted/available is not completed.', {
    details: z.boolean().optional(),
  }, true)
  register('design_main_context', 'mainContext', 'Read the current main-Agent Design evidence context, exact U/S/T input and current assessment plus KAG status. Reuse useful current reasoning or report an updated assessment for the agreed scope. Assessment never gates authorized Design work. Never starts indexing, GRA or a model.', {}, true)
  register('design_revisit', 'projectRevisit', DESIGN_REVISIT_DESCRIPTION, {
    action: z.enum(['read', 'remember', 'resolve']),
    agreement: z.object({ id: z.string().min(1), subject: z.string().min(1), userIntent: z.string().min(1),
      source: z.string().min(1), revisitWhen: z.string().min(1).optional(), references: z.array(z.string().min(1)).optional() }).strict().optional(),
    id: z.string().min(1).optional(), expectedRevision: z.number().int().positive().optional(), resolution: z.string().min(1).optional(),
  })
  const dimension = z.object({ score: z.number().int().min(0).max(100), evidence: z.string().min(1).max(65536) }).strict()
  register('report_design_clarity', 'reportMainClarity', 'Record evidence-based U/S/T using the current input from a Panel save or design_main_context. Persists project records and their Git history without changing Design Files. Different Design evidence or Kit is rejected; identical current reports are reused, corrected reasoning may be reported again. No native log, turn or background capability is required.', {
    input: z.object({ projectId: z.string().uuid(), assessedCheckpoint: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
      kitContentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
    summary: z.string().min(1).max(65536), u: dimension, s: dimension, t: dimension, nextGap: z.string().min(1).max(65536).optional().describe('Optional assessment observation only. Never a user instruction.'),
    nextAction: z.string().min(1).max(65536).optional().describe('When the current task is complete and the next decision is open, recommend one concrete next step and why it matters in the conversation language. Omit if the user chose the next action, the work is deferred or awaiting input, or there is no useful recommendation. No internal notes, test instructions or implied approval.'),
  })
  register('design_git_read', 'readGit', `${DESIGN_GIT_READ_DESCRIPTION} Main and child agents use this same exact private Companion connection; it grants no root/argv, write or publication capability.`, {
    reviewId: z.string().min(1).optional().describe('For a bound Desktop reviewer, associate this original text page with its review ID for source reuse.'),
    action: z.enum(DESIGN_GIT_READ_ACTIONS),
    project: z.string().min(1).optional(),
    checkpoint: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/).optional(),
    from: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/).optional(),
    path: z.string().min(1).max(4096).optional(),
    limit: z.number().int().min(1).max(50).optional().describe('Entry count for history/list only: 1–50, default 20. Omit for read/diff/message/status; text pages are fixed at 16,384 UTF-16 code units.'),
    offset: z.number().int().min(0).optional(),
  }, true, value => value, ({ reviewId, ...args }) => ({
    ...designGitReadArguments(args), ...(reviewId === undefined ? {} : { reviewId }),
  }))
  register('design_list_bundles', 'listSkills', 'Discover the current Kit’s runMode, shared interactionGuidance, Mindset method, and exact Bundle IDs, descriptions and execution declarations. Follow the returned interactionGuidance and read the Mindset method before selecting a Bundle. Kit IDs and panel component names are not Bundle IDs. Catalog declarations do not prove host execution capability. Does not spawn, generate or modify Design Files.', {}, true)
  const reconstruct = z.boolean().optional().describe('Only for /yugoo reconstruct. Use true on preparation and the corresponding main start or Producer registration.')
  register('design_prepare_bundle', 'prepareBundle', 'Get the selected Bundle’s method and resource paths. Use an exact Bundle ID from design_list_bundles. For reconstruction, supply the original evidence path and reconstruct=true to use the output contract without ordinary handoff pauses. Does not spawn or generate.', {
    skill: z.string().min(1), reconstruct,
    reconstruction_source_root: path.optional().describe('Exact read-only evidence file or directory supplied by /yugoo reconstruct. Required only with reconstruct=true.'),
  }, true)
  register('design_submit_trial_input', 'submitTrialInput', 'Record the actual generated Studio test input once, before Bundle execution, on the exact owned isolated trial connection. Include the tested Bundle name. Not available on an ordinary project or for manual input; cannot overwrite a receipt.', { trialId: z.string().uuid(), task: z.string().min(1).max(32768) })
  register('design_knowledge_context', 'knowledgeContext', 'Read the selected project KAG pins and bounded context. Verified source facts remain readable without a complete semantic publication; coverage and status distinguish them. Unavailable/partial is not evidence of missing design. Does not start maintenance or reviews.', {}, true,
    value => value.available ? { available:true, project:value.project, checkpoint:value.checkpoint, sourceCheckpoint:value.sourceCheckpoint,
      revision:value.knowledgeRevision, graph:value.graph, coverage:value.coverage, status:value.status, method:value.method } : value)
  register('design_knowledge_status', 'knowledgeStatus', 'Read the compact honest KAG status: state current/due/queued/running/failed/disabled/unavailable/unknown, target head, latest-complete published head, freshness, recovery and last failure. Pure read; never starts indexing or reviews. Reading stale KAG or Design Files never requires freshness; use this to judge whether design_refresh_knowledge is worth calling.', {}, true)
  register('design_refresh_knowledge', 'refreshKnowledge', 'Request at most one bounded KAG maintenance pass for the current generation (file projection plus semantic embedding when configured). Returns accepted/noop/rejected with reason and the exact target checkpoint/generation. Runs in the background, never blocks, never retries itself after failure; a failed generation stays failed until you explicitly request again. Only call when changed design facts will materially benefit upcoming queries, reviews, or cross-Bundle decisions.', {})
  register('design_query_knowledge', 'queryKnowledge', 'Read a pinned ontology-aware KAG page or one-hop neighborhood. Generated ontology types, record kinds and identity qualities are filters, not authored roles. Preserve pins/filters for pagination. Similarity is a candidate, not proof; verify source files. Zero matches only means no records matched the combined filters in that snapshot; they do not prove a missing source fact, an incomplete index or an embedding failure. evidence.sourceReadRequired=true always requests source verification, including for matches; it is not a failure or lag flag. Use design_knowledge_status and available coverage to assess freshness and embedding readiness separately. No writes or review spawning.', {
    project:z.string().min(1),checkpoint:z.string().min(1),revision:z.string().min(1),
    basis:z.enum(['source-projection','complete-publication']).optional().describe('Forward design_knowledge_context coverage.basis with its pins so pagination keeps the same source-only or complete view. Omit only for legacy snapshot reads.'),
    text:z.string().max(8192).optional().describe('Filter by a case-insensitive literal substring across serialized projected entities and relations. Spaces are literal; this is not tokenized or vector search. Prefer a short verbatim keyword from source evidence.'),offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(100).optional(),
    entityIds:z.array(z.string()).max(64).optional(),relationIds:z.array(z.string()).max(64).optional(),
    incidentTo:z.array(z.string()).max(64).optional(),direction:z.enum(['incoming','outgoing','both']).optional(),
    sourceFiles:z.array(z.string()).max(64).optional().describe('Filter by exact provenance.evidence[].source values. Copy the recorded Design-Files-relative path verbatim; do not add a host root or design_files/ prefix.'),relationTypes:z.array(z.string()).max(64).optional(),
    relationMeanings:z.array(z.string()).max(64).optional(),relationOrigins:z.array(z.string()).max(64).optional(),
    ontologyTypes:z.array(z.string()).max(64).optional(),
    recordKinds:z.array(z.enum(['design-record','design-content','design-artifact'])).max(64).optional(),
    identityQualities:z.array(z.enum(['stable','structural','anonymous'])).max(64).optional(),
  }, true)
  const requestScope = z.enum(['multiple_bundles', 'one_bundle_only']).optional()
    .describe('Scheduling hint only. Use multiple_bundles for migration or a request spanning multiple Bundles. Otherwise omit.')
  register('design_begin_main_bundle', 'beginMainBundle', 'Begin or recover a Bundle configured for main-conversation execution. Returns an invocation ID, not a child agent ID.', { skill: z.string().min(1), user_request_scope: requestScope, reconstruct })
  register('design_prepare_auto_panel', 'prepareAutoPanel', 'Prepare a bounded UI-only task for this saved Bundle. Use the same native model to answer its prompt and submit components; never modify Design Files for UI generation. Ready means no generation needed.', { skill: z.string().min(1) })
  register('design_submit_auto_panel', 'submitAutoPanel', 'Submit native model components for the exact returned request ID. If repair-required, follow its prompt once; failed/stale/expired requires new preparation, not a Design File edit.', {
    requestId: z.string().uuid(), components: z.array(z.unknown()).max(256),
  })
  register('design_finish_main_bundle', 'finishMainBundle', 'Settle the main Bundle using shared validation, checkpoint and handoff. Does not end the main session.', {
    invocationId: z.string().uuid(), scope: z.enum(['state', 'completion']).optional(), outcome: z.enum(['complete', 'pause', 'failed', 'cancelled', 'no-progress']).optional(),
    ...(codexDesktop && openChatgptPanel ? { designState: z.record(z.string(), z.unknown()).optional().describe('In Work, submit the complete canonical JSON object for this active main Bundle here instead of writing it with shell or file tools. Omit on failure or cancellation. No file paths or attachments.') } : {}),
  })
  register('design_register_run', 'registerNativeRun', 'Bind an actual native Producer/Worker to its design target. Server verifies exact native identity, parent and project ownership.', {
    ...nativeLaunch.shape, role: z.enum(['producer', 'worker']), skill: z.string().min(1), artifactId: z.string().min(1), reconstruct,
    user_request_scope: requestScope,
    artifactKind: z.string().optional(), artifactFile: z.string().optional(),
    invocationId: z.string().uuid().optional().describe('Required for a Worker spawned directly by the main Agent; exact begin_main_bundle invocation.'),
  })
  register('design_focus_artifact', 'focusArtifact', 'Focus each artifact when work on it starts, never in a batch. Associate serial artifact work with the existing main Bundle invocation or verified Producer native run. Does not create an agent/attempt, write Design state or accept an artifact. Supply exactly one runId or invocationId; stable artifact IDs cannot be rebound.', {
    runId: nativeId.optional(), invocationId: z.string().uuid().optional(),
    artifact_kind: z.string().min(1), artifact_id: z.string().min(1), artifact_file: z.string().min(1),
  }, false, value => value, ({ artifact_kind, artifact_id, artifact_file, ...identity }) => ({ ...identity,
    artifactKind: artifact_kind, artifactId: artifact_id, artifactFile: artifact_file }))
  register('design_finish_run', 'finishNativeRun', 'Validate on-disk files and checkpoint the registered run through existing settlement. This does not mark a native agent stopped.', {
    runId: nativeId, scope: z.enum(['state', 'completion']).optional(), outcome: z.enum(['complete', 'pause', 'failed', 'cancelled', 'no-progress']).optional(),
  })
  const investigationFocus = z.object({
    projectId:z.string().min(1), taskId:z.string().min(1).max(128),
    paths:z.array(z.string().min(1).max(1024)).min(1).max(64),
  }).strict().optional().describe('When the current user task explicitly names saved subjects, resolve them to project-relative design_files/... paths and provide this current project ID and task/turn ID. Pair with userContext containing that user request. Omit when no such scope is established; never populate from historical reviewer reads or pretend these are active edits. Scope hints only, not evidence or permission.');
  register('design_prepare_review', 'prepareReview', 'Prepare one requested background review. Do not schedule automatic GRA from the main conversation. Only dispatch=true indicates a new native launch. Never wait for GRA in foreground.', {
    profile: z.enum(['grounding', 'reflection', 'alignment', 'clarity']),
    investigationFocus,
    userContext: z.string().max(8192).optional().describe('Current user intent and current editing scope, including requests to simplify or defer. Not authority to change Design Files.'),
  })
  register('design_read_review_policy', 'readReviewPolicy', 'Read the existing project GRA policy. A read never changes policy or dispatches reviews.', {}, true)
  register('design_update_review_policy', 'updateReviewPolicy', 'Update the existing project GRA policy ONLY after the user selects a change. For off, preserve existing interval fields from design_read_review_policy; manual design_recheck_reviews remains available. Never change policy merely because background execution is unavailable.', {
    policy:z.object({depth:z.enum(['light','standard','thorough']).optional(),mode:z.enum(['auto','continuous','off']),autoMergeWindowMs:z.number().int().min(0).max(3600000),continuousIntervalMs:z.number().int().min(60000).max(86400000).optional()}).strict(),
  })
  register('design_recheck_reviews', 'recheckReviews', 'ONLY for an explicit human request to check/recheck Design. May run while GRA is off or already completed; does not change the user policy. Keep requestId and executionMode unchanged when retrying. Default background retains ordinary dispatch ownership and native binding. Use executionMode=foreground ONLY when the user chooses to occupy the main conversation for this batch: main reads each request and submits its result without nativeRun, not a new child or model client. Never call autonomously or silently fall back to foreground.', {
    requestId:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/),
    profiles:z.array(z.enum(['grounding','reflection','alignment'])).min(1).max(3).optional(),
    investigationFocus,
    userContext:z.string().max(8192).optional(),
    executionMode:z.enum(['background','foreground']).optional(),
  })
  register('design_bind_review', 'bindReviewRun', 'Bind an exact native runId or Codex launch reference. The adapter resolves paths and verifies native evidence; never search session files yourself.', { reviewId: z.string().min(1), nativeRun:nativeLaunch })
  register('design_prepare_reviews', 'prepareReviews', 'Prepare selected independent reviews for a requested check, never to trigger automatic GRA after a save. Only fresh dispatch=true IDs are candidates for launch. Reuse existing children on recovery. Does not spawn agents.', {
    profiles: z.array(z.enum(['grounding', 'reflection', 'alignment', 'clarity'])).min(1).max(4).optional().describe('Normally omit: service selects G/R/A, without another U/S/T evaluator. Explicit subsets are for scoped reviews or diagnostics.'),
    investigationFocus,
    userContext: z.string().max(8192).optional(),
  })
  register('design_read_review', 'readReview', 'Main Agent: use design_status for the batch and view=status for an individual ID when needed. Status alone is not proof of reviewer input. Each reviewer needs the full request, schema and evidence pins before investigating. This read never starts work.', {
    reviewId: z.string().min(1),
    view: z.enum(['full','status']).optional().describe('status checks freshness and binding. Omit or use full for reviewer input.'),
  }, true)
  register('design_bind_reviews', 'bindReviewRuns', 'Bind up to four exact native reviewers in one call. Each binding is independently verified; inspect per-item errors. Does not discover or guess identities.', {
    bindings: z.array(z.object({ reviewId: z.string().min(1), nativeRun:nativeLaunch }).strict()).min(1).max(4),
  })
  // Publish the shared result types in the tool itself, so native tool bridges
  // receive actual numbers/arrays rather than an untyped nested object. Preserve
  // extra fields for the bound server's exact profile validation and optional KAG
  // error isolation: a bad relationship must not discard otherwise valid advice.
  const reviewResult = z.union([
    ...[OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE, OFFICIAL_ALIGNMENT_PROFILE]
      .map(id => z.fromJSONSchema({ ...officialAdvisoryProfile(id).outputSchema, additionalProperties: true })),
    z.fromJSONSchema(DESIGN_CLARITY_OUTPUT_SCHEMA),
  ], { error: 'Use the exact result schema from design_read_review: numeric fields must stay numbers (GRA schemaVersion is 1), and collection fields/facets must be JSON arrays, never {item: ...} wrappers.' })
  register('design_submit_review', 'submitReview', 'Submit the typed JSON result for the exact schema from design_read_review. Background requests require their registered nativeRun and unchanged native proof. Only an already prepared explicit manual foreground request permits main to omit nativeRun. The server validates stored execution mode, main session, profile, evidence and result; a submission cannot change mode.', {
    reviewId: z.string().min(1), nativeRun:nativeRun.optional(), result: reviewResult,
  })
  register('design_read_review_action', 'readReviewAction', 'Read exact advice, current disposition and pins. Only accepted advice includes acceptance instructions; only accepted review-choice advice includes candidate hints. Reading does not accept advice or initiate its follow-up.', { advisoryId:z.string().min(1) }, true)
  register('design_select_review_action', 'selectReviewAction', DESIGN_REVIEW_SELECTION_DESCRIPTION, {
    advisoryId:z.string().min(1), acceptanceReceiptId:z.string().min(1),
    kind:z.enum(['bundle','host-question','host-research','no-action']),reason:z.string().min(1).max(2048),
    revision:z.number().int().nonnegative(),skillName:z.string().min(1).optional(),
    currency:z.object({checkpoint:z.string(),worktreeRevision:z.string(),kit:z.string(),version:z.string(),relationVocabularyRevision:z.string()}).strict(),
  })
  for (const [name, method, description] of [
    ['design_claim_action', 'claimReviewAction', 'Claim a user-accepted advisory receipt for its exact registered waiting Producer. Does not accept advice.'],
    ['design_settle_action', 'settleReviewAction', 'Settle an already claimed action after files and native execution end. Server derives the outcome.'],
  ]) register(name, method, description, { receiptId: z.string().min(1), runId: nativeId.optional(), invocationId: z.string().uuid().optional() })
  return server
}

export async function startDesignMcp(options) {
  const server = createDesignMcp(options)
  // A Panel owns a listening socket. Close it when the launching app exits.
  if (options?.openChatgptPanel) process.stdin.once('end', () => { void server.close() })
  await server.connect(new StdioServerTransport())
  return server
}
