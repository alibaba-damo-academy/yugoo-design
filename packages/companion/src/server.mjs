import { openBoundProjectFolder } from './project-folder.mjs'
import { createContinuationObserver } from './continuation-observer.mjs'
import { createArtifactMedia } from './artifact-media.mjs'
import { STUDIO_ARCHIVE_MAX_JSON_BYTES } from '../../studio/src/types.ts'
import {createWorkBuddyChildTranscript,verifyWorkBuddyChild} from './workbuddy-native.mjs'
import {createNativeBackgroundAdapter} from './native-background-adapter.mjs'
import {createCodexDesktopExecutionAdapter} from './codex-desktop-execution.mjs'
import { createCodexHistoryReader } from './codex-paginated-history.mjs'
import {createCompanionMainContext} from './main-context.mjs'
import { advisoryRuntime, derivedServicesStatus } from './derived-services-status.mjs'
import {nativeCapabilityStatus} from './native-capability-status.mjs'
import {createWorkBuddyTranscript, readWorkBuddyHeader} from './workbuddy-transcript.mjs'
import { createQwenWorkPanelConnection, resolveQwenWorkInputMode } from './qwenwork-desktop-input.mjs'
import { createQwenWorkTranscript, verifyQwenWorkChild } from './qwenwork-transcript.mjs'
import { createServer } from 'node:http'
import { createStudioConversationRequests } from './studio-conversation-requests.mjs'
import { staticAssetRequest } from './static-asset-request.mjs'
import { resolveBrowserAccess, resolveBrowserDefaultView, browserMethods, browserRequestAllowed } from './browser-access.mjs'
import { loadPackagedCssAssets } from '../../../scripts/css-asset-manifest.mjs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import { readFile, readdir, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openCompanionProject } from './project.mjs'
import { selectedReviewScope } from './project-commands.mjs'
import { finishWithAutoPanel } from './auto-panel-completion.mjs'
import { createCodexConnection } from './codex-connection.mjs'
import { createMessageDelivery } from './message-delivery.mjs'
import { createCodexDesktopRelay } from './codex-desktop-relay.mjs'
import { notificationErrorResponse } from './notification-delivery.mjs'
import { createCodexTranscript } from './codex-transcript.mjs'
import { createDesignConversationObserver } from './conversation-start.mjs'
import { createQoderHookConnection } from './qoder-hook-transport.mjs'
import { deferNativeConnection } from './native-hook-transport.mjs'
import { createQoderTranscript, verifyQoderChild } from './qoder-transcript.mjs'
import { createClaudeHookConnection } from './claude-hook-transport.mjs'
import { createClaudeTranscript, verifyClaudeChild } from './claude-transcript.mjs'
import { createNativeRuns, verifyNativeChild } from './native-runs.mjs'
import { createCompanionReviews, UnknownActionReceipt } from './reviews.mjs'
import { createCompanionSettings } from './settings.mjs'
import { createStudioTrials, createStudioTrialInputGate } from './studio-trials.mjs'
import { studioTrialEvidence } from './studio-trial-evidence.mjs'
import { resolveNativeRun } from './native-run-resolution.mjs'
import { partitionReviewConversation } from './background-reviews.mjs'
import { conversationWork } from './conversation-history.mjs'
import { createManagedReviewScheduler } from './managed-reviews.mjs'
import { hostReviewExecutor } from './host-review-executor.mjs'
import { createReviewExecutor } from './review-executor.mjs'
import { createCompanionKnowledge } from './knowledge.mjs'
import { workspacePollResult, RECONSTRUCTION_SOURCE_BOUNDARY, RECONSTRUCTION_WORKER_METHOD } from '../../core/lib/index.js'
import { KNOWLEDGE_AGENTIC_GUIDANCE, DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, DESIGN_WORKER_EVIDENCE_GUIDANCE, KnowledgeReadProgress, readDesignReviewPolicy, writeDesignReviewPolicy, designProjectRecordsRoot, commitDesignProjectRecords } from '../../core/lib/index.js'

const reviewBindingReceipt = ({ reviewId, status, nativeRun }) => ({ reviewId, status, nativeRun })

function latestUserDelivery(value) {
  return value?.messageDeliveries?.reduce((latest,item)=>{
    const priorAt=Date.parse(latest?.createdAt), at=Date.parse(item.createdAt)
    return Number.isFinite(priorAt)&&Number.isFinite(at)&&at<priorAt ? latest : item
  },undefined)
}

// Review admission and its wake-up must agree on which questions are current.
// A prior turn can remain in history after the user starts another turn.
function reviewQuestions(value) {
  if (!value?.available || value.catchingUp) return []
  const rows = value.rows ?? []
  const lastUser = rows.findLastIndex(row => row.role === 'user')
  return rows.filter((row, i) => i > lastUser && row.questions?.length && row.status === 'running')
}

/** Current main-session facts only; ordinary running/queued/unknown is not blocked. */
export function automaticReviewForegroundWaiting(presentation, questions = reviewQuestions(presentation?.conversation)) {
  const value=presentation?.conversation
  if(questions.length)return true
  const latest=latestUserDelivery(value)
  if(latest?.submission!=='not_submitted'||latest.consumption==='consumed')return false
  const failedAt=Date.parse(latest.createdAt)
  const newerUser=value.rows?.some(row=>row.role==='user'&&Date.parse(row.timestamp)>failedAt)
  return !newerUser
}

/** Explicit local server lifecycle; does not launch DSH or a model. */
// Installed host entry points select their own runtime. Embedded callers may
// supply their own executor to startCompanion without probing the host machine.
export async function startHostCompanion(options) {
  const backend = options.backgroundReviews === false ? undefined : await hostReviewExecutor(options)
  if (!backend && options.backgroundReviews === true) throw Error('No direct background review runtime for this host.')
  const server = await startCompanion({ ...options, reviewExecutor: backend?.execute })
  server.backgroundReviewBackend = backend?.backend
  return server
}

export async function startCompanion(options) {
  if (options.devFrontend !== undefined && typeof options.devFrontend !== 'function') throw new Error('Development frontend requires an explicit factory.')
  if (options.trialInput && !options.studioTrial) throw new Error('Trial input binding requires an owned trial service.')
  if (options.trialInput?.locale !== undefined && !['zh-CN', 'en-US'].includes(options.trialInput.locale)) throw new Error('Invalid trial locale binding.')
  const trialEmbedOrigin = options.trialEmbedOrigin
  if (trialEmbedOrigin !== undefined) {
    let parent
    try { parent = new URL(trialEmbedOrigin) } catch { throw new Error('Invalid trial embedding origin.') }
    if (!options.studioTrial || !options.trialInput || parent.protocol !== 'http:' || parent.hostname !== '127.0.0.1'
      || parent.origin !== trialEmbedOrigin) throw new Error('Trial embedding requires an owned child and an exact loopback parent origin.')
  }
  const trialInputGate = createStudioTrialInputGate(options.trialInput)
  const browserAccess = resolveBrowserAccess(options.browserAccess)
  const browserDefaultView = resolveBrowserDefaultView(options.browserDefaultView)
  const host = options.host ?? options.connection?.host ?? 'codex'
  const codexDesktop = options.codexDesktop === true
  // An explicitly supplied service executor returns results to the scheduler.
  // Only the built-in executor needs the Codex CLI, never a cross-host fallback.
  const managedEnabled = options.backgroundReviews ?? (typeof options.reviewExecutor === 'function')
  const useBuiltinReviews = managedEnabled && options.reviewExecutor === undefined
  if (managedEnabled && !useBuiltinReviews && typeof options.reviewExecutor !== 'function') throw Error('Invalid review executor')
  if (codexDesktop && browserAccess !== 'local') {
    throw Error('Codex desktop requires explicit browserAccess="local" (--browser-access local); default/token browser access cannot protect its private bridge.')
  }
  if (codexDesktop && (host !== 'codex' || options.codexRemote !== undefined || useBuiltinReviews)) {
    throw Error('Codex desktop requires the Codex host without CLI remote or the CLI review executor.')
  }
  if (!['codex', 'qoder', 'claude-code', 'qwenwork', 'workbuddy'].includes(host)) throw new Error('Unsupported native host.')
  resolveQwenWorkInputMode({ ...options, host })
  if (options.codexDesktopNativeBundles === true && !codexDesktop) throw Error('Native desktop Bundles require the explicit Codex desktop route.')
  const nativeCwd = options.nativeCwd ?? options.projectRoot
  const readinessSince = Date.now()
  let nativeRuns
  // Binding support comes from the current main transcript. The explicit
  // legacy flag requires it at startup. Each actual launch is still verified.
  const requireDesktopBinding = options.codexDesktopNativeBundles === true
  const desktopExecutionAdapter = codexDesktop && (options.transcriptPath || requireDesktopBinding)
    ? await createCodexDesktopExecutionAdapter({ sessionId: options.threadId, projectRoot: nativeCwd,
      mainTranscriptPath: options.transcriptPath, startedAt: readinessSince, deferIncomplete: !requireDesktopBinding,
      getParentBinding: runId => nativeRuns?.getBinding(runId) }) : undefined
  const nativeAgentsAvailable = !!desktopExecutionAdapter || !codexDesktop && (host !== 'workbuddy' || options.workbuddyProducer === true)
  const nativeWorkersAvailable = !!desktopExecutionAdapter || !codexDesktop && host !== 'workbuddy'
  const nativeUnavailableHost = codexDesktop ? 'Codex desktop' : 'WorkBuddy'
  let backgroundReviewReadiness = { state: 'unverified' }, mainContext, reviewScheduler
  // Desktop exposes cooperative dispatch. Each actual reviewer is verified at binding.
  let reviewExecutionAvailable = managedEnabled || ['codex', 'qoder', 'claude-code'].includes(host)
  const reviewUnavailableReason = 'Native background reviewer execution is not verified for this host. Ask the user whether to turn automatic GRA off or run this review in the main conversation. Until they choose, keep requests pending and policy unchanged; never automatically substitute synchronous execution.'
  let reviewDispatchOwner = managedEnabled ? 'companion' : reviewExecutionAvailable ? 'main' : 'unavailable'
  const presentReviews = rows => reviewExecutionAvailable ? rows : rows.map(row => row.executionMode==='foreground' ? row : ({...row,
    dispatch:false, executionAvailability:'unavailable', executionUnavailableReason:reviewUnavailableReason}))
  if (host === 'workbuddy' && (!options.connection || options.connection.host !== host || options.connection.threadId !== options.threadId)) throw Error('WorkBuddy requires its exact MCP App connection; native run authority is not yet supported.')
  if (options.codexRemote !== undefined && host !== 'codex') throw new Error('Codex remote is only supported by the Codex host.')
  // Verify the published resource table before project/native/background effects.
  // Missing or corrupt delivery is a startup failure, never a directory fallback.
  const staticRoot = options.staticRoot ?? join(dirname(fileURLToPath(import.meta.url)), '../dist')
  const staticFiles = new Set(await readdir(staticRoot))
  if (!staticFiles.has('client.js')) throw new Error('Companion browser build is missing. Build packages/companion before starting it.')
  const cssAssets = loadPackagedCssAssets(staticRoot, '/design-system-assets/design-companion/')
  staticFiles.add('index.html')
  if (useBuiltinReviews && host !== 'codex') throw new Error('The built-in review executor supports Codex only.')
  const executeReview = managedEnabled ? options.reviewExecutor ?? createReviewExecutor({ host, model: options.reviewModel }) : undefined
  const nativeConnection = options.connection ?? (host === 'qwenwork'
    ? await createQwenWorkPanelConnection({ sessionId: options.threadId, nativeCwd, transcriptPath: options.transcriptPath,
      qwenworkDesktop: options.qwenworkDesktop, qwenworkEventsOnly: options.qwenworkEventsOnly })
    : host === 'qoder'
    ? deferNativeConnection({ host, threadId: options.threadId, open: () => createQoderHookConnection({ sessionId: options.threadId, nativeCwd, probeOnOpen: false }) })
    : host === 'claude-code' ? deferNativeConnection({ host, threadId: options.threadId, open: () => createClaudeHookConnection({ sessionId: options.threadId, nativeCwd }) })
      : codexDesktop ? createCodexDesktopRelay(options.threadId)
      : createCodexConnection(options.threadId, undefined, { remote: options.codexRemote }))
  const messageDelivery = createMessageDelivery(nativeConnection, { host })
  const connection = messageDelivery.connection
  if (codexDesktop && (connection.host !== 'codex' || connection.inputMode !== 'desktop' || connection.threadId !== options.threadId)) throw Error('Codex desktop requires its exact bound desktop connection.')
  let connectionPath
  const backgroundAdapter = managedEnabled ? undefined : createNativeBackgroundAdapter({ host, sessionId: connection.threadId,
    projectRoot: nativeCwd, mainTranscriptPath: options.transcriptPath, readinessSince, codexDesktop,
    codexHistory: codexDesktop ? createCodexHistoryReader({ sessionId: connection.threadId, projectRoot: nativeCwd, connect: options.connectCodexHistory }) : undefined,
    desktopExecutionAdapter })
  const desktopReviewAdapter = codexDesktop && !!backgroundAdapter
  const backgroundReviewsSupported = managedEnabled || desktopReviewAdapter || !codexDesktop && (host !== 'workbuddy' || nativeAgentsAvailable)
  const refreshReviewCapability = async () => {
    if (!backgroundAdapter?.readReadiness) return
    backgroundReviewReadiness = nativeAgentsAvailable || desktopReviewAdapter
      ? await backgroundAdapter.readReadiness()
      : { state: 'unverified', reason: 'The native background adapter is unavailable.' }
    reviewExecutionAvailable = backgroundReviewReadiness.state === 'ready' && backgroundReviewReadiness.canDispatch === true
    reviewDispatchOwner = reviewExecutionAvailable ? 'main' : 'unavailable'
    // Pure observation. Publication, explicit recheck/policy changes and normal
    // scheduler lifecycle own dispatch; a status read must never resume a queue.
  }
  const hostCapabilities = () => ({ mainBundles: true, foregroundReviews: true, nativeSubagents: nativeAgentsAvailable, nativeWorkers: nativeWorkersAvailable, backgroundReviews: reviewExecutionAvailable,
    automaticReviews: !!reviewScheduler,
    ...(desktopExecutionAdapter ? { nativeExecutionProtocol: desktopExecutionAdapter.protocol } : {}),
    ...(managedEnabled ? { backgroundReviewExecutionMode: 'managed' }
      : desktopReviewAdapter ? { backgroundReviewExecutionMode: 'cooperative-background', backgroundReviewProtocol: backgroundAdapter.protocol() }
      : backgroundAdapter ? { ...nativeCapabilityStatus(backgroundReviewReadiness), backgroundReviewProtocol: backgroundAdapter.protocol(backgroundReviewReadiness) } : {}) })
  let project, media, knowledge, server, devFrontend, studioConversationRequests, trials
  let connectionFileOwned = false, closing = false
  // Recovery must not hold up startup or a foreground acknowledgement. Every
  // outstanding recovery still owns registry access until its promise settles.
  const recoveries = new Set()
  const recoverReviews = start => {
    if (closing || !reviewScheduler) return
    const work = start(reviewScheduler).catch(error => {
      console.error('Background review recovery:', String(error.message ?? error))
    }).finally(() => recoveries.delete(work))
    recoveries.add(work)
  }
  let questionWatcher
  const closeOpened = async () => {
    closing = true
    questionWatcher?.close()
    const failures = []
    const close = async operation => { try { await operation() } catch (error) { failures.push(error) } }
    await close(() => media?.close())
    await close(() => project?.closeReads())
    await close(() => studioConversationRequests?.close())
    await close(async () => { if (trials) await (await trials).close() })
    await close(() => reviewScheduler?.close())
    await close(() => Promise.all(recoveries))
    await close(() => knowledge?.close())
    await close(() => devFrontend?.close())
    server?.closeAllConnections()
    if (server?.listening) await close(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
    if (connectionFileOwned) await close(async () => { await rm(connectionPath, { force: true }); connectionFileOwned = false })
    if (failures.length) throw new AggregateError(failures, 'Companion resource cleanup failed')
  }
  try {
  project = await openCompanionProject({ ...options, connection, nativeCwd, onPublished, transcriptPath: options.transcriptPath,
    onHandoffConsumed: onForegroundChange,
    getConnectionPath: () => connectionPath,
    getMainAssessmentContext: async savedEntries => mainContext ? await mainContext.notification(savedEntries.at(-1)) : '',
  })
  const designConversation = ['codex','workbuddy'].includes(host) && options.transcriptPath
    ? await createDesignConversationObserver({ host, ...(host === 'workbuddy' ? {readHeader:readWorkBuddyHeader} : {}), createObserver: host === 'workbuddy' ? createWorkBuddyTranscript : createCodexTranscript, stateRoot: options.stateRoot, projectId: project.project.metadata.id,
      projectRoot: project.project.root, nativeCwd, threadId: connection.threadId, transcriptPath: options.transcriptPath })
    : undefined
  knowledge = createCompanionKnowledge({ project, stateRoot: options.stateRoot,
    ...(options.knowledgeRuntime ? { loadRuntime: options.knowledgeRuntime } : {}),
    ...(options.embedding ? { embedding: options.embedding } : {}),
  })
  // Agentic trigger model (shared with the DSH host contract): project open
  // only samples cheap durable state; the main Agent decides from the exposed
  // status whether a bounded refresh is worth starting (design_refresh_knowledge).
  // `knowledgeAutoRefresh: true` remains an explicit host opt-in to the legacy
  // open-time indexing behavior and must never wait for the response.
  if (options.knowledgeAutoRefresh === true) {
    void knowledge.notify().catch(error => console.error('Knowledge startup refresh:', String(error.message ?? error)))
  }
  const knowledgeReads = new KnowledgeReadProgress()
  // Retained bindings remain readable even when this connection cannot observe
  // native children. Unknown observation must not block the project workspace.
  const childObserver = desktopExecutionAdapter?.createObserver ?? (!nativeAgentsAvailable ? ({ threadId }) => ({
    read: async () => ({ available: false, threadId, recordedStatus: 'unknown', rows: [], omitted: 0,
      error: `${nativeUnavailableHost} native subagent observation is not supported yet.` }),
  }) : host === 'workbuddy'
    ? input => createWorkBuddyChildTranscript({...input,sessionId:connection.threadId,mainTranscriptPath:options.transcriptPath})
    : host === 'qwenwork'
    ? input => createQwenWorkTranscript({ ...input, sessionId: connection.threadId, agentId: input.threadId })
    : host === 'qoder'
    ? input => createQoderTranscript({ ...input, sessionId: connection.threadId, agentId: input.threadId })
    : host === 'claude-code' ? input => createClaudeTranscript({ ...input, sessionId: connection.threadId, agentId: input.threadId }) : createCodexTranscript)
  const verifyChild = desktopExecutionAdapter?.verifyChild ?? (!nativeAgentsAvailable ? () => { throw Error(`${nativeUnavailableHost} native subagent binding is not supported yet.`) } : host === 'workbuddy'
    ? input => verifyWorkBuddyChild({...input,sessionId:connection.threadId,mainTranscriptPath:options.transcriptPath})
    : host === 'qwenwork'
    ? input => verifyQwenWorkChild({ ...input, sessionId: connection.threadId })
    : host === 'qoder'
    ? input => verifyQoderChild({ ...input, sessionId: connection.threadId })
    : host === 'claude-code' ? input => verifyClaudeChild({ ...input, sessionId: connection.threadId }) : verifyNativeChild)
  nativeRuns = await createNativeRuns({ project, stateRoot: options.stateRoot, threadId: connection.threadId, nativeCwd,
    host, createObserver: childObserver, verifyChild, readMainTranscript: options => transcript?.read(options),
    readReviewAdmission,
    onBundleStarted: onForegroundChange })
  const resolveExecutionRun = input => desktopExecutionAdapter ? desktopExecutionAdapter.resolveRun(input)
    : resolveNativeRun(input,{host,threadId:connection.threadId,mainTranscriptPath:options.transcriptPath,
      parentBinding:input.parentRunId && input.parentRunId!==connection.threadId ? nativeRuns.getBinding(input.parentRunId) : undefined})
  const settings = await createCompanionSettings(options.stateRoot)
  // Library inspection is independent of the project's private current sources.
  // Missing library files must not prevent an existing self-contained project
  // from running. Diagnose them only when the library is actually opened.
  const studio = () => project.contentLibrary.studio()
  // A public generation marker detects stale browser bindings; it is not a credential.
  const studioConversationBinding = { bindingId: randomBytes(16).toString('hex'), threadId: connection.threadId }
  studioConversationRequests = options.studioTrial ? undefined : createStudioConversationRequests({
    binding: studioConversationBinding,
    readInstance: async input => (await studio()).readInstance(input),
    prepareChanges: async input => (await studio()).prepareInstanceChanges(input),
  })
  const getTrials = () => {
    if (codexDesktop) throw new Error('Codex desktop Studio trial execution is not verified yet.')
    if (options.studioTrial) throw new Error('Nested Studio trials are disabled. Return to the originating Studio.')
    return trials ??= createStudioTrials({ stateRoot: options.stateRoot, kitRoot: options.kitRoot,
      readInstalledKit: () => project.contentLibrary.loadInstalled(),
      readInstalledBundle: pin => project.contentLibrary.store.resolveBundle(pin), connection, startCompanion,
      parentOrigin: origin,
      companionOptions: { host, nativeCwd, transcriptPath: options.transcriptPath, staticRoot, indexPath: options.indexPath, codexRemote: options.codexRemote, codexDesktop: options.codexDesktop, devFrontend: options.devFrontend },
    })
  }
  const reviewObservers = new Map()
  const reviewChildObserver = backgroundAdapter?.createObserver ?? childObserver
  const verifyReviewChild = backgroundAdapter?.verifyChild ?? verifyChild
  const reviews = createCompanionReviews({ project, stateRoot: options.stateRoot, threadId: connection.threadId, host,
    knowledge, reviewerBindingInstruction: backgroundAdapter?.reviewerBindingInstruction,
    onActiveReviewRunsChanged: codexDesktop ? active => {
      backgroundAdapter?.retainActiveRuns?.(active)
      for (const key of reviewObservers.keys()) if (!active.has(JSON.parse(key).runId)) reviewObservers.delete(key)
    } : undefined,
    mediaInspectionEntry:options.statusEntryPath,
    managedExecution:managedEnabled,
    // Main Bundle execution is independent of detached-review readiness.
    // Isolated targets still require this host's native Producer capability.
    getSettings: settings.read, actionExecutionSupported: skill => skill?.execution.mode === 'main' || nativeAgentsAvailable,
    readMainInput: async () => mainContext?.input(),
    desktopReviewAdapter,
    observeReviewRun(binding, nativeHistory) {
      const key = JSON.stringify(binding)
      if (!reviewObservers.has(key)) {
        // Presentation cache only; exact write admission always verifies fresh.
        if (codexDesktop && reviewObservers.size >= 32) reviewObservers.delete(reviewObservers.keys().next().value)
        reviewObservers.set(key, reviewChildObserver({ path: binding.transcriptPath, nativeHistory,
          threadId: binding.runId, parentRunId: binding.parentRunId, taskPath: binding.taskPath, projectRoot: nativeCwd }))
      }
      return reviewObservers.get(key).read()
    } })
  const verifyReviewBinding = async (reviewId, nativeRun, requireExisting = false, suppliedRequest) => {
    if (!backgroundAdapter) return verifyReviewChild({ ...nativeRun, projectRoot: nativeCwd })
    const request = suppliedRequest ?? await reviews.readRequestBinding(reviewId)
    if (request.nativeRun) {
      const fields = ['runId', 'parentRunId', 'transcriptPath', ...(host === 'qwenwork' ? ['taskPath'] : [])]
      if (fields.some(key => request.nativeRun[key] !== nativeRun[key])) throw new Error('Review cannot be rebound to another native child')
      return backgroundAdapter.verifyChild(request.nativeRun)
    }
    if (requireExisting) throw new Error('Result must match the registered native reviewer')
    // Historical request targets remain valid. Only the NEW native launch must
    // be current and assigned this exact review, never an old child or READY probe.
    return backgroundAdapter.verifyNewChild(nativeRun, { reviewId,
      ...(request.evidenceReuse?.reads?.length ? { evidenceReuse: request.evidenceReuse } : {}),
      notBefore: Number.isFinite(request.createdAt) ? Math.max(readinessSince, request.createdAt) : readinessSince })
  }
  const resolveReviewer = async (input, request, submitting = false) => {
    if (input?.parentRunId !== undefined && input.parentRunId !== connection.threadId) throw Error('Reviewer must be a native child of the bound main conversation.')
    if (desktopReviewAdapter) {
      const stored = request.nativeRun
      if (stored) {
        // The service already verified this identity at bind. Stored locators
        // can outlive both the history transport and the Desktop process.
        if (!input || stored.parentRunId !== connection.threadId
          || input.transcriptPath !== undefined && input.transcriptPath !== stored.transcriptPath) throw Error('Result must match the registered native reviewer')
        if (!submitting && (input.launchCallId || input.agentPath)) {
          const resolved = await backgroundAdapter.resolveReviewer(input, request.createdAt)
          if (resolved.nativeRun.runId !== stored.runId || resolved.nativeRun.transcriptPath !== stored.transcriptPath) throw Error('Result must match the registered native reviewer')
        } else if (input.runId !== stored.runId || input.launchCallId || input.agentPath) throw Error('Result must match the registered native reviewer')
        return { nativeRun: stored }
      }
      if (submitting || !input) throw Error('Result must match the registered native reviewer')
      const resolved = await backgroundAdapter.resolveReviewer(input, request.createdAt)
      if (nativeRuns.hasBinding(resolved.nativeRun.runId)) throw Error('A Bundle run cannot be rebound as a reviewer')
      return resolved
    }
    const nativeRun = await resolveExecutionRun(input)
    if (nativeRun.parentRunId !== connection.threadId) throw Error('Reviewer must be a native child of the bound main conversation.')
    await verifyReviewBinding(request.reviewId, nativeRun, submitting, request)
    return { nativeRun }
  }
  const reviewPolicyRoot=join(designProjectRecordsRoot(project.project.root),'reviews')
  const getReviewPolicy=()=>readDesignReviewPolicy(reviewPolicyRoot,project.project.root)
  let foregroundWasWaiting = false
  let pendingTurn, waitingForPanelEdit = false
  // As in DSH, migration alone may declare the initial batch before a Bundle starts.
  const openingScope = options.transcriptPath && !nativeRuns.currentBundle()
    ? await selectedReviewScope(options.stateRoot, host, connection.threadId, project.project.metadata.id).catch(() => undefined)
    : undefined
  // Consume known unread bytes only. An unfinished line needs its next append.
  async function readReviewParent() {
    let log = await (transcript?.readChanges?.() ?? transcript?.read())
    while (log?.moreRecords) log = await transcript.read()
    return log
  }
  // Only a new admitted owner reaches here. Replays, Workers and rejected
  // starts do not release a handoff or turn one invocation into a batch.
  async function readReviewAdmission(scope) {
    if (!transcript) return
    let turn
    try { turn = (await readReviewParent())?.reviewTurn }
    catch (error) { console.error('Review turn observation:', String(error.message ?? error)) }
    if (!turn) return
    const previous = nativeRuns.currentBundle()
    const multiple = !!(turn.running && turn.id !== undefined && (scope === 'multiple_bundles' ||
      (!previous && openingScope === 'multiple_bundles') || previous?.reviewTurn?.id === turn.id))
    return { id: turn.id, input: turn.seen ?? turn.input, running: turn.running, multiple }
  }
  let pendingQuestions = []
  const clearWait = () => {
    foregroundWasWaiting = false
    pendingTurn = undefined
    pendingQuestions = []
    questionWatcher?.close()
    questionWatcher = undefined
  }
  // Observe only the bound parent while an existing target is waiting.
  // A transcript update cannot publish a target or dispatch a reviewer.
  const turnStillWaiting = turn => pendingTurn && (!turn ||
    (pendingTurn.reply && turn.input <= pendingTurn.input) ||
    (pendingTurn.batch && turn.id === pendingTurn.id && turn.running))
  const watchAnswer = () => {
    if (closing || questionWatcher || (!pendingQuestions.length && !pendingTurn)) return
    let busy = false, changed = false
    const observe = () => {
      if (busy) { changed = true; return }
      recoverReviews(async () => {
        busy = true
        try {
          do {
            changed = false
            const log = await readReviewParent()
            // The scheduler itself rechecks current questions, policy and delivery.
            if (!closing && questionWatcher && !questionPending() && !turnStillWaiting(log.reviewTurn)) resumeWait()
          } while (changed && questionWatcher && !closing)
        } finally { busy = false }
      })
    }
    const failed = error => {
      questionWatcher?.close()
      questionWatcher = undefined
      console.error('Review foreground observation:', String(error.message ?? error))
    }
    try {
      questionWatcher = fs.watch(options.transcriptPath, { persistent: false }, observe)
      questionWatcher.once('error', failed)
      observe() // Also cover an answer appended between the initial read and watch.
    } catch (error) { failed(error) }
  }
  const questionPending = () => pendingQuestions.some(question => !transcript.questionReleased(question))
  // Native preparation and managed dispatch observe the same handoff. Only
  // managed dispatch retains a pending turn and watches for its release.
  async function readReviewWait(policy, presentation, previousTurn) {
    const { invocationId, reviewTurn: admission, settledOutcome } = nativeRuns.currentBundle() ?? {}
    // Publication may precede persistence of the settlement. Only a known
    // non-pausing outcome lets us skip the journal read.
    const handoff = !settledOutcome || settledOutcome === 'pause'
      ? await project.pendingReviewHandoff(invocationId) : undefined
    const questions = reviewQuestions(presentation?.conversation)
    const turn = presentation?.reviewTurn ?? (presentation?.conversation?.catchingUp ? admission : undefined)
    const current = invocationId && invocationId === nativeRuns.currentBundle()?.invocationId
    // 2. DSH distinguishes an edit (exact Panel consumption) from a reply
    // (new human input on this parent). Neither means the design is complete.
    const panelEdit = current && handoff === 'must_edit'
    const reply = current && handoff === 'user_continue' && turn?.input !== undefined
      && turn.input <= admission?.input
    // 3. Auto coalesces a declared batch or a second distinct invocation in the same parent turn.
    // Ordinary foreground activity and child completion have no such authority.
    const batch = current && policy.mode === 'auto' && admission?.multiple && turn?.running && turn.id === admission.id
    let turnWait
    if (reply || batch) turnWait = { invocationId, reply, batch, id: turn.id, input: admission.input }
    else if (!turn && previousTurn?.invocationId === invocationId) turnWait = previousTurn
    const conversationWaiting = automaticReviewForegroundWaiting(presentation, questions) || !!turnWait
    return { questions, panelEdit, turnWait, conversationWaiting, waiting: conversationWaiting || !!panelEdit }
  }
  const getReviewFeedback=async({manual=false,policy,lastReviewAt}={})=>{
    policy ??= await getReviewPolicy()
    if (manual) return reviews.readAutomaticFeedback({policy,manual,lastReviewAt})
    // Registry failures must leave the publication held. Only conversation
    // presentation is optional when checking the current owner's handoff.
    await nativeRuns.refreshForReview()
    let presentation
    try {presentation=await readConversationPresentation(undefined, await readReviewParent())}
    catch(error){console.error('Review foreground observation:',String(error.message??error))}
    const wait = await readReviewWait(policy, presentation, pendingTurn)
    waitingForPanelEdit = wait.panelEdit
    pendingTurn = wait.turnWait
    pendingQuestions = transcript?.questionReleased
      ? wait.questions.map(({ id, activityEpoch }) => ({ id, activityEpoch })) : []
    if (pendingQuestions.length || pendingTurn) watchAnswer()
    else clearWait()
    foregroundWasWaiting = wait.conversationWaiting
    return reviews.readAutomaticFeedback({policy,manual,foregroundWaiting:wait.waiting,lastReviewAt})
  }
  // Automatic reviews never go through the user conversation transport.
  reviewScheduler=executeReview ? createManagedReviewScheduler({reviews,project,knowledge,execute:executeReview,
    debounceMs:options.reviewDebounceMs ?? 30000,
    getFeedback:getReviewFeedback,
    getPolicy:async()=>{const policy=await getReviewPolicy();return options.reviewDebounceMs===undefined?policy:{...policy,autoMergeWindowMs:options.reviewDebounceMs}},
    onError:error=>console.error('Background review:',String(error.message??error))}) : undefined
  const observedWork = native => [
    ...native.executionAttempts.filter(run => ['queued', 'working'].includes(run.phase))
      .map(run => ({ skill: run.skill, artifactFile: run.artifactFile ?? null })),
    ...(native.activeMainBundles ?? []).map(run => ({ skill: run.skill, artifactFile: null })),
  ]
  const reviewStatus = async (workspace, native) => {
    workspace ??= await project.readWorkspace()
    if (!workspace.access?.writable) return []
    native ??= await nativeRuns.read(workspace)
    const rows = await reviews.readReviewStatus({ workspace, activeWork: observedWork(native) })
    // Desktop review state is independent of general Bundle subagent support.
    return presentReviews(backgroundReviewsSupported ? rows : rows.filter(row=>row.executionMode==='foreground'))
  }
  // 1. Only a committed Bundle or Panel publication supplies a new automatic target.
  // The review scheduler owns timing. Knowledge coalesces refreshes internally.
  function onPublished(checkpoint) {
    if (!checkpoint) return
    void reviewScheduler?.notify('', { checkpoint }).catch(error => console.error('Background review trigger:', String(error.message ?? error)))
    void knowledge.notify().catch(error => console.error('Knowledge publication refresh:', String(error.message ?? error)))
  }
  // A successful file save must not turn into a reported failure if review reads fail.
  const withReviewStatus = async (result, includeDerivedStatus = true) => {
    // Browser save-and-continue must be able to notify the host as soon as the
    // authoritative save/handoff is durable. Database opening and derived review
    // reads run on their independent status path, never on that acknowledgement.
    // Legacy tool callers retain the enriched receipt unless they opt out.
    if (!includeDerivedStatus) return { ...result, derivedStatus:'pending', reviewDispatchOwner,
      hostCapabilities:hostCapabilities() }
    const knowledgeStatus = await knowledge.status().catch(() => undefined)
    try { return { ...result, hostCapabilities:hostCapabilities(), reviewDispatchOwner, reviews: await reviewStatus(), ...(knowledgeStatus === undefined ? {} : { knowledge: knowledgeStatus }) } }
    catch { return { ...result, reviewStatusError: 'Review status unavailable; files remain saved. Check design_status before retrying.', ...(knowledgeStatus === undefined ? {} : { knowledge: knowledgeStatus }) } }
  }
  const transcript = options.transcriptPath ? (host === 'qwenwork'
    ? createQwenWorkTranscript({ path: options.transcriptPath, sessionId: connection.threadId, projectRoot: nativeCwd })
    : host === 'qoder'
    ? createQoderTranscript({ path: options.transcriptPath, sessionId: connection.threadId, projectRoot: nativeCwd })
    : host === 'claude-code' ? createClaudeTranscript({ path: options.transcriptPath, sessionId: connection.threadId, projectRoot: nativeCwd })
      : designConversation) : undefined
  mainContext = createCompanionMainContext({ project, reviews, knowledge })
  // A resumed evaluator may settle immediately. Its current-main check must
  // have the exact live input reader before any pending work is resumed.
  const mainAssessmentContext = async () => {
    try { return { available: true, ...await mainContext.context({ includeKnowledge: false }) } }
    catch (error) { return { available: false, error: String(error.message ?? error),
      ...(typeof (error.reasonCode ?? error.code) === 'string' ? { reasonCode: error.reasonCode ?? error.code } : {}) } }
  }
  const resumeAutomaticReviews = () => recoverReviews(scheduler => scheduler.resumeAutomatic())
  function onForegroundChange() {
    // A different service for this parent may have observed the wait. Without
    // local evidence, only revisit publications still held by this conversation.
    recoverReviews(scheduler => scheduler.resumeAutomatic({ heldOnly: !waitingForPanelEdit && !pendingTurn }))
  }
  const observeContinuation = createContinuationObserver()
  const resumeWait = () => {
    clearWait()
    resumeAutomaticReviews()
  }
  const readConversationPresentation = async (native, parent) => {
    const recorded = transcript ? parent ?? await transcript.read()
      : { available:false, recordedStatus:'unknown', rows:[], omitted:0, error:host === 'workbuddy' ? '未提供当前 WorkBuddy 会话的 Hook transcriptPath，无法同步对话历史。请用更新后的 yugoo Skill 重开当前项目面板；已保存文件不受影响。' : '尚未绑定原生会话日志。' }
    const presentation = partitionReviewConversation({ ...recorded, messageDeliveries: await messageDelivery.read() }, await reviews.readPresentationBindings(), {
      connectionPath,
      ...(native ? {
        foregroundActive: native.executionAttempts.some(run => ['queued', 'working'].includes(run.phase))
          || native.activeMainBundles?.length > 0,
        foregroundRunIds: native.executionAttempts.map(run => run.runId),
      } : nativeRuns.readConversationScope()),
    })
    Object.defineProperty(presentation, 'reviewTurn', { value: recorded.reviewTurn })
    return presentation
  }
  const readConversation = async native => {
    const presentation = await readConversationPresentation(native)
    if (!foregroundWasWaiting || questionPending() || turnStillWaiting(presentation.reviewTurn)
      || automaticReviewForegroundWaiting(presentation)) return presentation
    const value=presentation.conversation, delivery=latestUserDelivery(value)
    const known=conversationWork(value).status!=='unknown'||delivery&&['accepted','queued','queued_for_resume','not_submitted'].includes(delivery.submission)
    if (known) resumeWait()
    return presentation
  }
  const token = randomBytes(32).toString('hex')
  const browserGeneration = randomBytes(16).toString('hex')
  const browserBase = `/browser/${browserGeneration}/`
  media = createArtifactMedia({ open: (path, signal) => project.openMediaArtifact(path, signal), prefix: `/media/${browserGeneration}/` })
  let lastAuthenticatedActivityAt = Date.now()
  let origin
  const send = (response, status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    response.end(JSON.stringify(value))
  }
  // Panel-only sessions do not request the conversation. Successful Bundle
  // work is an opportunity to observe a reply, never proof of one.
  const sendBundleResult = (response, result) => {
    if (foregroundWasWaiting) recoverReviews(() => readConversation())
    return send(response, 200, result)
  }
  server = createServer(async (request, response) => {
    try {
      if (request.headers.host !== new URL(origin).host) return send(response, 403, { error: 'Invalid local Host.' })
      if (await media.serve(request, response)) return
      const browserRequest = request.url === `${browserBase}api`
      const browserPage = request.url?.split('?', 1)[0] === browserBase
      if (request.url?.startsWith('/browser/') &&
        (browserAccess !== 'local' || (!browserRequest && !browserPage))) {
        return send(response, 410, { error: 'This Companion page is no longer connected. Reopen it from the original conversation.' })
      }
      if (request.url?.startsWith('/design-system-assets/')) return cssAssets.handler(request, response)
      if (request.method === 'POST' && (request.url === '/api' || browserRequest)) {
        const supplied = request.headers['x-design-token']
        if (browserRequest ? !browserRequestAllowed(request.headers, origin)
          : request.headers.origin !== origin || typeof supplied !== 'string' || Buffer.byteLength(supplied) !== Buffer.byteLength(token)
            || !timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) return send(response, 403, { error: 'Unauthorized companion request.' })
        if (!request.headers['content-type']?.startsWith('application/json')) return send(response, 415, { error: 'JSON required.' })
        let size = 0
        const chunks = []
        for await (const chunk of request) {
          size += chunk.length
          if (size > STUDIO_ARCHIVE_MAX_JSON_BYTES) return send(response, 413, { error: 'Request exceeds 64 MiB.' })
          chunks.push(chunk)
        }
        const { method, params = {} } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        // Complete Studio sources need their base64 envelope. All other
        // authenticated operations keep the existing 12 MiB request limit.
        if (size > 12 * 1024 * 1024 && !['studioInstanceImportSources', 'studioContentReadArchive'].includes(method)) {
          return send(response, 413, { error: 'Request exceeds 12 MiB.' })
        }
        if (browserRequest) {
          if (!browserMethods.has(method)) return send(response, 403, { error: 'Operation is not available to the browser.' })
        }
        // Hosts that need a capability observation refresh it for native status
        // or an actual new dispatch. Ordinary browser polling and binding a
        // concrete launched child do not inspect unrelated native history.
        if (backgroundAdapter?.readReadiness && ((method === 'readWorkspace' && !browserRequest)
          || ['prepareReview', 'prepareReviews'].includes(method)
          || method === 'recheckReviews' && params.executionMode !== 'foreground')) await refreshReviewCapability()
        // This is service activity, never proof that its native input bridge is
        // online. Unauthenticated/static requests cannot extend the lifetime.
        lastAuthenticatedActivityAt = Date.now()
        if (method === 'desktopBridge') {
          if (!codexDesktop || typeof connection.desktopBridge !== 'function') throw Error('Codex desktop bridge is unavailable.')
          const receipt = await connection.desktopBridge(params)
          return send(response, 200, receipt)
        }
        if (method === 'readConversation') {
          // This bound, read-only Host projection verifies its native identity
          // and durable boundary on every read. It does not require a readable
          // Kit, project mutation queue, child logs, KAG or review execution.
          const fullPresentation = await readConversation()
          // Review-log consumers do not receive or render foreground messages.
          // This is a projection of the same native observer, not another log.
          const presentation = params.includeConversation === false
            ? { backgroundRows: fullPresentation.backgroundRows,
              available: fullPresentation.conversation.available,
              ...(fullPresentation.conversation.error ? { error: fullPresentation.conversation.error } : {}) } : fullPresentation
          return send(response, 200, Object.hasOwn(params, 'knownRevision')
            ? workspacePollResult(presentation, params.knownRevision) : presentation)
        }
        if (method === 'openProjectFolder') return send(response, 200, await openBoundProjectFolder(project, params))
        if (method === 'projectRevisit') return send(response, 200, await project.projectRevisit(params))
        // The operation owner validates current Kit bytes at execution or save.
        // Other requests need only the exact selected project identity.
        const ownsAccessCheck = ['readWorkspace', 'prepareBundle', 'savePanel', 'sendPrompt', 'readGit', 'experience',
          'reloadKit', 'listSkills', 'listProjects', 'listAdvisories', 'retainAutoPanel', 'prepareAutoPanel', 'submitAutoPanel',
          'beginMainBundle', 'focusArtifact', 'finishNativeRun', 'finishMainBundle', 'resolveMediaArtifact',
          'readArtifact', 'readBinaryArtifact', 'updateReviewPolicy'].includes(method)
        const kitOperations = ['decideAdvisory', 'claimReviewAction', 'settleReviewAction', 'readReviewAction', 'selectReviewAction']
        let identity
        if (kitOperations.includes(method)) await project.requireWritable()
        else if (!ownsAccessCheck || method === 'sendPrompt' && Object.hasOwn(params, 'studio')) identity = await project.refreshIdentity(true)
        if(method==='recheckReviews' && params.executionMode!==undefined && !['background','foreground'].includes(params.executionMode))throw Error('Invalid manual GRA execution mode')
        const reviewRequest = method === 'submitReview' ? await reviews.readRequestBinding(params.reviewId) : undefined
        // Only the explicit manual entry mints foreground requests. A submit
        // parameter cannot turn a background request into an unbound main run.
        const foregroundOperation = method==='recheckReviews' && params.executionMode==='foreground'
          || reviewRequest?.executionMode==='foreground' && typeof reviewRequest.manualRequestId==='string'
        const reviewOperation = ['prepareReview','prepareReviews','recheckReviews'].includes(method)
        if (!nativeAgentsAvailable && ['registerNativeRun','finishNativeRun','focusArtifact','readExecutionLog'].includes(method)) throw Error(`${nativeUnavailableHost} native agents are not supported by this adapter yet.`)
        if (!foregroundOperation && !backgroundReviewsSupported && reviewOperation) throw Error(`${nativeUnavailableHost} background reviews are not supported yet.`)
        if (!foregroundOperation && !reviewExecutionAvailable && reviewOperation) throw Error(reviewUnavailableReason)
        if (host === 'workbuddy' && method === 'registerNativeRun' && params.role !== 'producer') throw Error('WorkBuddy Workers are not verified; Producer must execute serially.')
        if (method === 'info') return send(response, 200, { host, projectFolderAvailable: ['darwin', 'linux'].includes(process.platform), threadId: connection.threadId, projectName: identity.metadata.name,
          ...(studioConversationRequests ? { studioConversation: studioConversationBinding } : {}),
          ...(trialEmbedOrigin === undefined ? {} : { trialPanel: { trialId: options.trialInput.id, parentOrigin: trialEmbedOrigin,
            ...(options.trialInput.locale === undefined ? {} : { locale: options.trialInput.locale }) } }) })
        if (method === 'reloadKit') return send(response, 200, await project.reloadKit())
        if (method === 'readGraph') {
          try {
            const result = await knowledgeReads.read(project.project.metadata.id, () => knowledge.readGraph(), () => knowledge.recoveryStatus())
            return send(response, 200, result.value ?? { content: JSON.stringify({ projectId: project.project.metadata.id,
              checkpoint: '', nodes: [], edges: [], warnings: [], knowledgeStatus: 'unavailable', recovery: result.recovery }) })
          }
          catch (error) { return send(response, 200, { content: JSON.stringify({ projectId: project.project.metadata.id,
            checkpoint: await project.store.head() ?? '', knowledgeStatus: 'unavailable', nodes: [], edges: [],
            coverage: { projection: 'unavailable', embedding: 'unknown', review: 'unknown' },
            recovery: knowledge.recoveryStatus(),
            warnings: ['统一 KAG 当前不可用，可继续使用设计文件。', String(error.message ?? error)],
          }) }) }
        }
        if (method === 'queryKnowledge') return send(response, 200, await knowledge.query(params))
        if (method === 'retryKnowledge') return send(response, 200, await knowledge.retryRecovery())
        if (method === 'mainContext') return send(response, 200, await mainContext.context())
        if (method === 'reportMainClarity') return send(response, 200, await mainContext.report(params))
        if (method === 'knowledgeStatus') return send(response, 200, await knowledge.status())
        if (method === 'refreshKnowledge') return send(response, 200, await knowledge.requestMaintenance())
        if (method === 'knowledgeContext') {
          try { return send(response, 200, { available: true, ...await knowledge.captureContext(await project.store.head()), method: KNOWLEDGE_AGENTIC_GUIDANCE }) }
          catch (error) { return send(response, 200, { available: false, error: String(error.message ?? error), method: KNOWLEDGE_AGENTIC_GUIDANCE }) }
        }
        if (method === 'prepareBundle') {
          const prepared = await project.prepareBundle(params)
          if (!nativeAgentsAvailable && prepared.execution.mode !== 'main') throw Error(`This Bundle requires an isolated native Producer; ${nativeUnavailableHost} support is not verified. The Bundle will not be run in main as a fallback.`)
          const workerMethod = prepared.reconstruct ? [
            DESIGN_WORKER_EVIDENCE_GUIDANCE,
            `Read-only evidence root: ${JSON.stringify(prepared.reconstruction_source_root)}`,
            RECONSTRUCTION_SOURCE_BOUNDARY, RECONSTRUCTION_WORKER_METHOD,
          ].join('\n\n') : DESIGN_WORKER_EVIDENCE_GUIDANCE
          return sendBundleResult(response, { ...prepared, knowledgeMethod: KNOWLEDGE_AGENTIC_GUIDANCE,
            cooperationMethod: DESIGN_EXECUTOR_EVIDENCE_GUIDANCE,
            ...(nativeWorkersAvailable ? { workerMethod } : {}) })
        }
        if (method === 'retryResourceVerification') return send(response, 200, project.retryResourceVerification())
        if (method === 'resolveMediaArtifact') {
          const controller = new AbortController()
          const cancel = () => { if (!response.writableEnded) controller.abort(new Error('Preview cancelled.')) }
          response.once('close', cancel)
          try { return send(response, 200, await media.resolve(params, controller.signal)) }
          finally { response.off('close', cancel) }
        }
        if (method === 'readWorkspace') {
          const workspace = await project.readWorkspace({ displayOnly: true, presentationOnly: params.presentationOnly === true })
          const native = await nativeRuns.read(workspace)
          const activeSkills = new Set(native.executionAttempts.filter(run => run.role === 'producer' && ['queued', 'working'].includes(run.phase)).map(run => run.skill))
          for (const run of native.activeMainBundles ?? []) activeSkills.add(run.skill)
          const reviewPresentation = workspace.access?.writable
            ? await reviews.readPresentation({ workspace, activeWork: observedWork(native) }).catch(error => ({
              reviews: [], clarity: { assessment: null, needsReassessment: true }, advisories: [],
              error: String(error.message ?? error),
            }))
            // Missing or unavailable project access cannot certify fresh scores.
            // Keep the existing access reason as the recovery authority; reads
            // never start an assessment merely to fill this display snapshot.
            : { reviews: [], clarity: { assessment: null, needsReassessment: true }, advisories: [] }
          const reviewStates = presentReviews(backgroundReviewsSupported ? reviewPresentation.reviews
            : reviewPresentation.reviews.filter(row=>row.executionMode==='foreground'))
          // The browser reads history independently. Legacy tool readers keep
          // the full projection; conversation-only updates do not retransmit a
          // whole Panel workspace to the new browser.
          const presentation = params.includeConversation === false ? undefined : await readConversation(native)
          const pending = workspace.continuations.filter(gate => !activeSkills.has(gate.skill))
          const panelRequest = (browserRequest || (browserAccess === 'token' && request.url === '/api')) &&
            params.panelOnly === true && params.includeConversation === false && params.presentationOnly === true
          const chatFeedback = panelRequest && workspace.access?.writable && await observeContinuation({
            pending, thread: connection.threadId, project: project.project.metadata.id,
            transcript: transcript && { read: async () => {
              const recorded = await transcript.read()
              if (!recorded?.available || recorded.catchingUp) return recorded
              const { conversation, backgroundRows } = partitionReviewConversation(recorded, await reviews.readPresentationBindings(), {
                connectionPath,
                foregroundActive: activeSkills.size > 0,
                foregroundRunIds: native.executionAttempts.map(run => run.runId),
              })
              const hidden = new Set(backgroundRows.map(row => row.id))
              return { ...conversation, rows: recorded.rows.filter(row => !hidden.has(row.id)) }
            } },
          })
          const snapshot = { ...workspace, ...native,
            clarity: reviewPresentation.clarity, advisories: reviewPresentation.advisories,
            reviews: reviewStates, reviewPolicy:await getReviewPolicy(), hostCapabilities:hostCapabilities(), reviewDispatchOwner,
            backgroundReviews: { reviews:reviewStates, rows:presentation?.backgroundRows ?? [],
              ...(reviewPresentation.error ? { error: reviewPresentation.error } : {}) },
            ...(reviewPresentation.error ? { reviewStatusError: reviewPresentation.error } : {}),
            continuations: pending, ...chatFeedback,
            ...(presentation ? { conversation: presentation.conversation } : {}) }
          if (params.presentationOnly === true) {
            snapshot.advisoryRuntime = advisoryRuntime(snapshot, reviewPresentation.queuedProfiles)
            if (reviewPresentation.retryableAcceptances) snapshot.retryableAcceptances = reviewPresentation.retryableAcceptances
            if (reviewPresentation.nextAction) snapshot.nextAction = reviewPresentation.nextAction
          }
          // Native status explicitly asks for the complete service read models.
          // Browser workspace polling and latency-sensitive save acknowledgements
          // do not open the knowledge provider or start an evaluator/indexer here.
          if (params.includeServices === true) {
            // Main U/S/T owns assessment needs. A missing optional clarity
            // request is not a fourth due review in the Agent's status.
            if (!browserRequest) {
              snapshot.reviews = reviewStates.filter(row => row.profile !== 'clarity' || row.reviewId)
              snapshot.backgroundReviews.reviews = snapshot.reviews
              if (reviewPresentation.readyAdvisoryIds?.length) snapshot.readyAdvisoryIds = reviewPresentation.readyAdvisoryIds
            }
            const [main, knowledgeStatus] = await Promise.all([
              mainAssessmentContext(), knowledge.status().catch(error => ({ state: 'unavailable', error: String(error.message ?? error) })),
            ])
            snapshot.services = derivedServicesStatus({ projectId: project.project.metadata.id,
              checkpoint: workspace.checkpoint, clarity: snapshot.clarity, mainContext: main, knowledge: knowledgeStatus,
              reviewPolicy: snapshot.reviewPolicy, hostCapabilities: snapshot.hostCapabilities,
              reviewDispatchOwner, reviews: reviewStates.filter(row => row.profile !== 'clarity') })
            if (reviewPresentation.error) snapshot.services.gra = { ...snapshot.services.gra,
              state: 'unavailable', error: reviewPresentation.error, dispatchAllowed: false }
          }
          // Legacy tools/internal readers retain the full response. Only the
          // browser opts into conditional transport, after all fresh reads.
          return send(response, 200, Object.hasOwn(params, 'knownRevision')
            ? workspacePollResult(snapshot, params.knownRevision) : snapshot)
        }
        if (method === 'readSettings') return send(response, 200, settings.read())
        if (method === 'readReviewPolicy') return send(response,200,await getReviewPolicy())
        if (method === 'updateReviewPolicy') {
          const policy=await project.mutateAssessment(async()=>{
            await project.refreshIdentity()
            const expectedHead=await project.store.head()
            const value=await writeDesignReviewPolicy(reviewPolicyRoot,params.policy,project.project.root)
            await commitDesignProjectRecords({projectRoot:project.project.root,
              paths:['design_records/reviews/gra-policy.json'],expectedHead,message:'Record Design review policy'})
            return value
          })
          if (policy.mode === 'off') clearWait()
          await reviewScheduler?.configure()
          return send(response,200,policy)
        }
        if (method === 'recheckReviews') {
          return send(response,200,reviewScheduler && params.executionMode!=='foreground' ? await reviewScheduler.requestManual(params) : await reviews.prepareManualReviews(params))
        }
        if (method === 'studioTrialAvailability') {
          // Presence in /info is not a native connection check. Never queue a
          // user message or start/resume a turn to probe this transport.
          if (options.studioTrial) return send(response, 200, { status: 'unavailable' })
          if (typeof connection.probe !== 'function') return send(response, 200, { status: 'unknown' })
          try {
            const result = await connection.probe()
            return send(response, 200, { status: ['available', 'unavailable', 'unknown'].includes(result?.status) ? result.status : 'unknown' })
          } catch (error) {
            const receipt = notificationErrorResponse(error)
            return send(response, 200, { status: 'unavailable', ...(receipt?.delivery === 'not-submitted' ? receipt : {}) })
          }
        }
        const trialMethods = { studioTrialStart: 'start', studioTrialRead: 'read', studioTrialList: 'list', studioTrialStop: 'stop', studioTrialRemove: 'remove' }
        if (method === 'submitTrialInput') return send(response, 200, await trialInputGate.submit(params))
        if (Object.hasOwn(trialMethods, method)) {
          const service = await getTrials()
          return send(response, 200, await service[trialMethods[method]](method === 'studioTrialStart' ? params : params.id))
        }
        const studioMethods = { studioWorkspace: 'workspace', studioKit: 'readKitWorkspace', studioBundle: 'readBundleWorkspace', studioFile: 'readBundleFile',
          studioInstanceList: 'listInstances', studioInstanceRead: 'readInstance', studioInstanceCopy: 'copyInstance', studioInstanceCreate: 'createInstance',
          studioInstanceImportSources: 'importInstanceSources',
          studioInstanceEditCurrent: 'editCurrentInstance',
          studioInstanceRename: 'renameInstance', studioInstanceRemove: 'removeInstance', studioInstanceFile: 'readInstanceFile',
          studioInstanceSave: 'saveInstanceFile', studioInstancePreview: 'previewInstance',
          studioInstancePrepareChanges: 'prepareInstanceChanges', studioInstanceSaveChanges: 'saveInstanceChanges',
          studioInstanceMounts: 'updateInstanceMounts',
          studioKitFiles: 'readKitFiles', studioKitFile: 'readKitFile',
          studioInstalledPreview: 'previewInstalledPanel',
          studioContentExport: 'exportContentArchive', studioContentReadArchive: 'readArchive' }
        if (method === 'studioAuthoringPrepareChanges') {
          if (!studioConversationRequests) throw Error('Studio authoring is unavailable in a trial service.')
          const candidate = await studioConversationRequests.prepareForConversation(params)
          const url = new URL(browserAccess === 'local' ? `${origin}${browserBase}` : `${origin}/`)
          url.searchParams.set('view', 'studio')
          url.searchParams.set('presentation', 'conversation')
          url.searchParams.set('studioTarget', JSON.stringify(candidate.authoring.studio))
          url.searchParams.set('studioRequest', candidate.authoring.requestId)
          return send(response, 200, { ...candidate, authoring: { ...candidate.authoring, url: url.href } })
        }
        if (method === 'studioAuthoringCandidateList' || method === 'studioAuthoringCandidateRead') {
          if (!studioConversationRequests) throw Error('Studio authoring is unavailable in a trial service.')
          return send(response, 200, await studioConversationRequests[method === 'studioAuthoringCandidateList' ? 'list' : 'read'](params))
        }
        if (Object.hasOwn(studioMethods, method)) {
          if (Object.hasOwn(params, 'authoringRequestId')) {
            if (method !== 'studioInstancePrepareChanges' || !studioConversationRequests) throw Error('Only prepareChanges can associate a Studio authoring request.')
            return send(response, 200, await studioConversationRequests.prepare(params))
          }
          return send(response, 200, await (await studio())[studioMethods[method]](params))
        }
        if (method === 'sendPrompt' && Object.hasOwn(params, 'studio')) {
          if (!studioConversationRequests || Object.keys(params).some(key => !['text', 'requestId', 'studio', 'context'].includes(key))
            || typeof params.text !== 'string' || !params.text.trim() || Buffer.byteLength(params.text) > 32768) throw Error('Invalid Studio conversation request.')
          const target = await studioConversationRequests.register(params)
          return send(response, 200, await project.sendPrompt({ text: params.text, requestId: params.requestId, saved: [], studio: target,
            verifyStudio: () => studioConversationRequests.read({ requestId: params.requestId, studio: params.studio }) }))
        }
        if (method === 'updateSettings') {
          const updated=await settings.write(params)
          if(Object.hasOwn(params,'maxSuggestions'))resumeAutomaticReviews()
          return send(response,200,updated)
        }
        if (method === 'readReview') return send(response, 200, await reviews.readReview(params))
        if (method === 'prepareReview' || method === 'prepareReviews') {
          const policy=await getReviewPolicy()
          const includesGra=method==='prepareReview' ? params.profile!=='clarity'
            : params.profiles===undefined || !Array.isArray(params.profiles) || params.profiles.some(profile=>profile!=='clarity')
          if(policy.mode==='off' && includesGra)throw new Error('GRA is disabled by the user. An explicit human recheck is required.')
          if(reviewScheduler)return send(response,200,await reviewScheduler.requestDue({profiles:method==='prepareReview'?[params.profile]:params.profiles,userContext:params.userContext,investigationFocus:params.investigationFocus}))
          if (includesGra) await nativeRuns.refreshForReview()
          const workspace = await project.readWorkspace()
          const native = await nativeRuns.read(workspace)
          const activeWork = observedWork(native)
          let foregroundWaiting = false
          if (includesGra) {
            const presentation = await readConversationPresentation(native, await readReviewParent())
            foregroundWaiting = (await readReviewWait(policy, presentation)).waiting
          }
          return send(response, 200, await reviews[method]({ ...params, activeWork, foregroundWaiting }))
        }
        if (method === 'bindReviewRuns') {
          if (!Array.isArray(params.bindings) || !params.bindings.length || params.bindings.length > 4
            || new Set(params.bindings.map(item=>item?.reviewId)).size !== params.bindings.length) throw new Error('Supply one to four distinct review bindings.')
          const results = []
          for (const binding of params.bindings) {
            let stage = 'resolveRun'
            try {
              const { reviewId } = binding
              const currentRequest = await reviews.readRequestBinding(reviewId)
              const resolved = await resolveReviewer(binding.nativeRun, currentRequest)
              stage = 'bindReviewRun'
              const request = await reviews.bindReviewRun({ reviewId, ...resolved })
              results.push(reviewBindingReceipt(request))
            } catch (error) {
              results.push({ reviewId: binding?.reviewId, error: String(error.message ?? error),
                ...(error.code === 'native-history-time-unverified' && error.timeDiagnostic
                  ? { timeDiagnostic: { stage, ...error.timeDiagnostic } } : {}) })
            }
          }
          return send(response, 200, { results })
        }
        if (method === 'submitReview' || method === 'bindReviewRun') {
          if(method==='submitReview' && foregroundOperation) {
            const result=await reviews.submitReview(params)
            if(result.status==='completed')resumeAutomaticReviews()
            return send(response,200,result)
          }
          const currentRequest = reviewRequest ?? await reviews.readRequestBinding(params.reviewId)
          const resolved = await resolveReviewer(params.nativeRun, currentRequest, method === 'submitReview')
          const result = await reviews[method]({ reviewId: params.reviewId, result: params.result, ...resolved })
          if(method==='submitReview' && result.status==='completed')resumeAutomaticReviews()
          return send(response, 200, method === 'bindReviewRun' ? reviewBindingReceipt(result) : result)
        }
        if (method === 'listAdvisories') return send(response, 200, (await project.refreshAccess(true)).writable ? await reviews.listAdvisories() : [])
        if (method === 'decideAdvisory') {
          const result=await reviews.decideAdvisory(params)
          resumeAutomaticReviews()
          return send(response,200,result)
        }
        if (method === 'readReviewAction' || method === 'selectReviewAction') {
          const result=await reviews[method](params)
          if(method==='selectReviewAction')resumeAutomaticReviews()
          return send(response,200,result)
        }
        if (method === 'claimReviewAction' || method === 'settleReviewAction') {
          if (!!params.runId === !!params.invocationId) throw new Error('Supply exactly one native runId or main invocationId.')
          const nativeBinding = params.invocationId ? nativeRuns.getMainInvocation(params.invocationId) : nativeRuns.getBinding(params.runId)
          if (nativeBinding.mode !== 'main') await verifyChild({ ...nativeBinding, projectRoot: nativeCwd })
          if (method === 'claimReviewAction') return send(response, 200, await reviews.claimReviewAction({ receiptId: params.receiptId, nativeBinding }))
          const observation = (await nativeRuns.read(await project.readWorkspace())).executionAttempts.find(run => run.runId === params.runId)
          if (nativeBinding.mode !== 'main' && (!observation || ['working', 'queued'].includes(observation.phase))) throw new Error('Native Producer has not ended; cannot settle its advisory action.')
          if (!nativeBinding.finished) throw new Error('Settle the Bundle files and Git audit before settling its advisory action.')
          // A superseded commit cannot fulfill this action or ask the user to edit an obsolete handoff.
          const state = nativeBinding.settlement?.recovery?.state === 'superseded'
            || (nativeBinding.mode !== 'main' && observation.phase !== 'completed')
            || ['failed', 'cancelled', 'no-progress'].includes(nativeBinding.settledOutcome)
            ? 'failed' : nativeBinding.settledScope === 'state' ? 'needs-user-input' : 'completed'
          const result = await reviews.settleReviewAction({ receiptId: params.receiptId, nativeBinding, state })
          resumeAutomaticReviews()
          return send(response, 200, result)
        }
        if (method === 'finishNativeRun' || method === 'finishMainBundle') return send(response, 200,
          await withReviewStatus(await finishWithAutoPanel({ method, params, nativeRuns, project })))
        if (method === 'registerNativeRun' || method === 'beginMainBundle') {
          await trialInputGate.assertExecution(params)
          if (method === 'registerNativeRun') {
            const binding = await resolveExecutionRun(params)
            return sendBundleResult(response, await nativeRuns.registerNativeRun({ ...params, ...binding }))
          }
          return sendBundleResult(response, await nativeRuns.beginMainBundle(params))
        }
        if (method === 'retainAutoPanel') return send(response, 200, await project.retainAutoPanel(params))
        if (method === 'prepareAutoPanel' || method === 'submitAutoPanel') return send(response, 200, await project[method](params))
        if (method === 'savePanel') {
          const saved = await project.savePanel(params)
          return send(response, 200, await withReviewStatus(saved, params.includeDerivedStatus !== false))
        }
        if (['registerNativeRun', 'focusArtifact', 'readExecutionLog'].includes(method)) return send(response, 200, await nativeRuns[method](params))
        if (method === 'readGit' && Object.hasOwn(params, 'reviewId')) {
          const { reviewId, ...args } = params
          const page = await project.readGit(args)
          if (desktopReviewAdapter && !browserRequest) {
            try { reviews.captureSourcePage(reviewId, args, page) }
            catch { /* Optional provenance cannot invalidate a successful Git read. */ }
          }
          return send(response, 200, page)
        }
        const methods = ['readWorkspace', 'readGit', 'reloadKit', 'savePanel', 'retainAutoPanel', 'readArtifact', 'readBinaryArtifact', 'sendPrompt', 'listSkills', 'listProjects', 'prepareBundle', 'experience']
        if (!methods.includes(method)) return send(response, 400, { error: 'Unsupported companion operation.' })
        if (method === 'sendPrompt') {
          try { return send(response, 200, await project.sendPrompt(params)) }
          catch (error) {
            // Preserve a native refusal across HTTP without exposing adapter
            // details. Structured transport failures keep their existing path.
            if (error?.notSubmitted === true && !error.delivery) {
              return send(response, 200, { accepted: false, status: 'unavailable', notSubmitted: true })
            }
            throw error
          }
        }
        return send(response, 200, await project[method](params))
      }
      if (request.method !== 'GET') return send(response, 405, { error: 'Method not allowed.' })
      // Development is an explicit caller-owned presentation capability. It
      // never handles API requests or relaxes the existing Host/token checks.
      if (devFrontend && request.headers.origin && request.headers.origin !== origin) return send(response, 403, { error: 'Invalid development Origin.' })
      if (devFrontend && !browserPage && request.url.split('?', 1)[0] !== '/') {
        if (await devFrontend.handle(request, response)) return
        return send(response, 404, { error: 'Not found.' })
      }
      const asset = staticAssetRequest(browserPage ? '/' : request.url, staticFiles)
      if (!asset) return send(response, 404, { error: 'Not found.' })
      const { name, type } = asset
      // Only this owned child HTML entry may be framed, by its exact parent.
      // Query parameters cannot grant embedding authority or relax API authentication.
      const trialPanel = trialEmbedOrigin !== undefined && name === 'index.html' && request.url === '/?view=trial-panel'
      const bytes = await readFile(name === 'index.html' ? options.indexPath ?? join(staticRoot, '../index.html') : join(staticRoot, name))
      let html = devFrontend && name === 'index.html' ? await devFrontend.html(request.url, bytes.toString('utf8')) : bytes
      if (name === 'index.html') {
        const page = html.toString('utf8')
        const meta = `<meta name="design-companion-default-view" content="${browserDefaultView}">`
        // Custom API-test entries may use an implicit head; retain their doctype.
        html = /<head\b[^>]*>/i.test(page)
          ? page.replace(/<head\b[^>]*>/i, head => head + meta)
          : page.replace(/^(?:<!doctype[^>]*>)?/i, doctype => doctype + meta)
      }
      response.writeHead(200, {
        'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        ...(trialPanel ? { 'Content-Security-Policy': `frame-ancestors ${trialEmbedOrigin}` } : { 'X-Frame-Options': 'DENY' }),
      })
      response.end(html)
    } catch (error) {
      send(response, 400, notificationErrorResponse(error) ?? {
        error: String(error.message ?? error),
        ...(error instanceof UnknownActionReceipt ? { advisoryId: error.advisoryId } : {}),
      })
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', resolve)
  })
  origin = `http://127.0.0.1:${server.address().port}`
  if (options.devFrontend) {
    devFrontend = await options.devFrontend({ server, origin })
  }
  connectionPath = join(options.stateRoot, 'connections', `${token.slice(0, 24)}.json`)
  await mkdir(dirname(connectionPath), { recursive: true, mode: 0o700 })
  await writeFile(connectionPath, JSON.stringify({ origin, token, host, threadId: connection.threadId, projectRoot: project.project.root, nativeCwd, ...(codexDesktop ? { codexDesktop: true } : {}) }), { mode: 0o600, flag: 'wx' })
  connectionFileOwned = true
  recoverReviews(scheduler => scheduler.resumePending())
  return { origin, token, connectionPath, browserAccess, browserGeneration, inputMode: connection.inputMode,
    nativeExecutionProtocol: desktopExecutionAdapter?.protocol,
    url: browserAccess === 'local' ? `${origin}${browserBase}` : `${origin}/#${token}`, project, knowledge,
    async readTrialEvidence({ id, projectId, source }) {
      if (!options.studioTrial || projectId !== project.project.metadata.id) throw new Error('Trial evidence identity mismatch.')
      const kit = await project.requireWritable()
      if (source.kit.name !== kit.name || source.kit.version !== String(kit.version)
        || !kit.skills.some(skill => skill.name === source.bundle.name && String(skill.version) === source.bundle.version)) throw new Error('Trial evidence identity mismatch.')
      const native = await nativeRuns.read(await project.readWorkspace())
      return studioTrialEvidence({ id, projectId, owners: nativeRuns.getTrialBindings(source.bundle.name),
        attempts: native.executionAttempts, mainLog: await transcript?.read() })
    }, get lastAuthenticatedActivityAt() { return lastAuthenticatedActivityAt }, async close() {
    try { await connection.close?.() } finally { await closeOpened() }
  } }
  } catch (error) {
    const failures = [error]
    try { await connection.close?.() } catch (error) { failures.push(error) }
    try { await closeOpened() } catch (error) { failures.push(error) }
    if (failures.length > 1) throw new AggregateError(failures, 'Companion startup failed during resource cleanup', { cause: error })
    throw error
  }
}
