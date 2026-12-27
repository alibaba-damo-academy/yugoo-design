/** Model-facing transport views only. Never feed these back into service logic. */
import { projectAdvisoryActionRead } from '../../core/lib/index.js'

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const without = (value, keys) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]))

// Guidance for the main Agent's existing native conversation, not a new task,
// model turn or selector. A Producer only reports its result to that main Agent.
export const MAIN_DESIGN_RETURN_GUIDANCE = 'A Producer returns its actual result to the main Agent. For the main Agent: honor any already requested next task. If this current result needs its declared Panel edit or continuation, explain the saved result and use that existing action. When all requested work has actually settled in an interactive Kit and the next move is open, explain the result and offer useful concrete next actions, with reasons, based on current user intent and the current Kit and saved evidence. Use the Host native question when available, otherwise ask concisely in the conversation; retain the option to adjust or stop. Earlier unrelated handoffs do not block newer work. A replayed receipt, a score or a review notification alone does not create another decision.'

/** Reuse current prepared automatic references from a status read already made
 * by the owning service. These locators are not launch or delivery receipts. */
export function currentPreparedReviewRefs(rows) {
  if (!Array.isArray(rows)) return []
  return rows.filter(row => row?.status === 'prepared' && row.revisionChanged === false
      && row.superseded === false && row.dispatchSource === 'automatic-publication'
      && row.nativeRun === null && row.dispatchOwner === 'main' && typeof row.reviewId === 'string')
    .map(row => pick(row, ['reviewId', 'profile', 'status', 'dispatchSource']))
}
/** The actual MCP text envelope, also used when budgeting optional context. */
export const modelTextResult = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })

function compactSettlement(value) {
  return object(value) && object(value.settlement)
    ? { ...value, settlement: without(value.settlement, ['state', 'diff', 'note']) } : value
}

export function modelRequest(request) {
  return request.method === 'readWorkspace'
    ? { ...request, params: { ...request.params, includeServices: true, includeConversation: false } }
    : request
}

function capabilities(value) {
  if (!object(value?.backgroundReviewProtocol)) return value
  return { ...value, backgroundReviewProtocol: {
    ...pick(value.backgroundReviewProtocol, ['mode', 'executionMode', 'state', 'canAttemptReadiness', 'launch', 'bootstrap']),
    details: 'Use design_status with details=true for the complete host-specific background protocol.',
  } }
}

function workspace(value) {
  const result = pick(value, ['projectId', 'projectName', 'projectPath', 'checkpoint', 'access', 'kitReload',
    'publicationError', 'executionAttempts', 'artifactActivities', 'activeMainBundles', 'continuations',
    'savedContinuations', 'savedNotificationError', 'readyAdvisoryIds', 'reviews', 'reviewPolicy', 'reviewDispatchOwner', 'autoPanelDefinitions', 'autoPanelStates'])
  // Status needs every run's receipt, not another copy of its canonical files.
  if (Array.isArray(result.executionAttempts)) result.executionAttempts = result.executionAttempts.map(compactSettlement)
  if (value.clarity) result.clarity = without(value.clarity, ['assessment', 'explanation'])
  if (value.hostCapabilities) result.hostCapabilities = capabilities(value.hostCapabilities)
  if (value.services) result.services = { ...value.services,
    ...(value.services.ust ? { ust: without(value.services.ust, ['explanation']) } : {}),
    ...(value.services.gra ? { gra: without(value.services.gra, ['reviews']) } : {}),
  }
  return result
}

export function modelResponse(method, value, { details = false, params = {} } = {}) {
  // Detailed model reads still report current disposition, not a future
  // acceptance instruction. Raw browser/service objects remain untouched.
  if (method === 'listAdvisories' && Array.isArray(value)) return value.map(entry => projectAdvisoryActionRead(entry).entry)
  if (method === 'decideAdvisory' && object(value?.advisory)) return projectAdvisoryActionRead(value).entry
  if (method === 'readWorkspace' && details && Array.isArray(value?.advisories)) {
    return { ...value, advisories: value.advisories.map(entry => projectAdvisoryActionRead(entry).entry) }
  }
  if (details || !object(value)) return value
  if (method === 'readWorkspace') return workspace(value)
  if (method === 'prepareBundle') {
    // The complete version-pinned method already starts with these instructions.
    // Retain that text once, plus structured paths, placement and validation argv.
    const result = without(value, ['mainAssessmentContext'])
    if (object(value.executionContract) && typeof value.method === 'string'
      && typeof value.executionContract.instructions === 'string'
      && value.method.startsWith(value.executionContract.instructions)) {
      result.executionContract = without(value.executionContract, ['instructions'])
    }
    return result
  }
  if (['finishNativeRun', 'finishMainBundle', 'submitReview', 'bindReviewRun', 'bindReviewRuns'].includes(method)) {
    // Keep recovery, diagnostics, declared handoffs, Worker receipts and autoTask
    // prompts verbatim. A committed receipt is not necessarily accepted/complete.
    const result = compactSettlement(without(value, ['hostCapabilities', 'reviews']))
    const guidance = {}
    const bundleFinish = ['finishMainBundle', 'finishNativeRun'].includes(method) && value.accepted === true
      && object(value.settlement) && Object.hasOwn(value.settlement, 'state') && !!value.settlement.commit
    const stateStatus = value.settlement?.publication?.stateStatus
    const completed = bundleFinish && (stateStatus === undefined || stateStatus === 'complete')
      && (params.scope === undefined || params.scope === 'completion')
      && (params.outcome === undefined || params.outcome === 'complete')
    if (completed && value.settlement.commit && typeof value.settlement.diff === 'string' && value.settlement.diff.length > 0) {
      guidance.mainAssessmentGuidance = 'For the main Agent: before replying after the last authorized save, use mainContext and reportMainClarity if no current assessment covers it (MCP design_main_context and report_design_clarity). Reuse a current assessment for the same evidence and intent. Finish remaining authorized work first. A later user stop or instruction takes priority. Disclose unavailable or failed assessment without blocking authorized work or reopening the settled Bundle.'
    }
    if (completed || (bundleFinish && stateStatus === 'pending')) {
      guidance.mainHandoffGuidance = MAIN_DESIGN_RETURN_GUIDANCE
    }
    // Keep the actual settlement and its guidance together, before longer
    // derived-service details that may be omitted by a native Host.
    return Object.keys(guidance).length
      ? { ...pick(result, ['accepted', 'settlement']), ...guidance, ...without(result, ['accepted', 'settlement']) } : result
  }
  return value
}
