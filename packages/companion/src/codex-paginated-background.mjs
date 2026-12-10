/** Codex paginated GRA evidence. Never launches, resumes or writes a thread. */
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { nativeReviewEvidenceReceipt, isCompleteNativeReviewRequest } from './native-review-evidence.mjs'
import { requireThreadId } from './codex-connection.mjs'
import { CodexHistoryError, codexHistoryTimes, failHistoryTime } from './codex-paginated-history.mjs'

const fail = code => { throw new CodexHistoryError(code) }
const terminal = status => ['completed', 'failed', 'interrupted'].includes(status)
const unavailable = reasonCode => ({ state: 'unverified', reasonCode, observedMode: 'unknown',
  canAttemptReadiness: reasonCode === 'native-background-not-observed', diagnostics: { issues: [] } })
const fatalReadinessErrors = new Set(['native-history-interface-unsupported', 'native-history-transport-unavailable',
  'native-history-item-too-large', 'native-history-byte-bound', 'native-history-item-bound',
  'native-history-identity-bound', 'native-history-method-rejected'])

function readinessIssues(omitted, skipped) {
  return [
    ...(omitted ? [{ field: 'native-launch-window', expected: 'newest 8 candidates inspected; older launches omitted', actualType: 'number', actual: omitted }] : []),
    ...[...skipped].map(([code, count]) => ({ field: `native-child:${code}`, expected: 'candidate-local metadata unavailable; independent candidates still inspected', actualType: 'number', actual: count })),
  ]
}

async function mainActivity(api, since, proven) {
  const turns = await api.turns(api.main.id, since), entries = []
  // The parent may still be in one very long turn. Inspect newest native pages
  // for the requested positive proof, not the entire unrelated old prefix.
  // No timestamp ordering is assumed and absence still requires bounded scans.
  for (const turn of turns) {
    // Older history can explicitly report null. In that case only a child
    // naming this exact parent turn as its root can prove the association.
    const rootTurnId = turn.rootTurnId === null ? turn.id : turn.rootTurnId
    for await (const page of api.itemPages(api.main.id, turn.id, 'desc')) {
      entries.push(...turnWorkItems(page, turn).map(entry => ({ ...entry, rootTurnId })))
      if (proven && await proven(entries)) return entries
    }
  }
  return entries
}

function turnWorkItems(entries, turn) {
  // The host attaches subsequent child lifecycle notifications to the spawning
  // turn even after it ends. Only the launch is work performed by this turn.
  const work = entries.filter(({ item }) => item.type !== 'subAgentActivity' || item.kind === 'started')
  for (const entry of work) {
    if (entry.completedAtMs == null) continue
    const time = codexHistoryTimes(entry)
    if (time.start < turn.startedAt * 1000) {
      failHistoryTime('entry-before-turn', { startMs: time.start, turnStartSec: turn.startedAt }, entry)
    }
    if (terminal(turn.status) && turn.completedAt !== null && time.completed >= (turn.completedAt + 1) * 1000) {
      failHistoryTime('entry-after-turn', { endMs: time.completed, turnEndSec: turn.completedAt }, entry)
    }
  }
  return work
}

function launches(entries, mainId, since, now) {
  const result = []
  for (const entry of entries) {
    const i = entry.item
    if (!(i.type === 'subAgentActivity' && i.kind === 'started')
      && !(i.type === 'collabAgentToolCall' && i.tool === 'spawnAgent' && i.status === 'completed')) continue
    const time = codexHistoryTimes(entry)
    if (time.start < since || time.completed > now) continue
    if (i.type === 'collabAgentToolCall' && i.senderThreadId !== mainId) fail('native-history-lineage-mismatch')
    const ids = i.type === 'subAgentActivity' ? [i.agentThreadId] : i.receiverThreadIds
    if (!Array.isArray(ids)) fail('native-history-launch-invalid')
    for (const runId of ids) {
      requireThreadId(runId)
      result.push({ runId, callId: i.id, agentPath: i.agentPath, turnId: entry.turnId, rootTurnId: entry.rootTurnId,
        started: time.start, completed: time.completed, at: time.completed })
    }
  }
  // The API may expose both spawn and started activity for the same actual child.
  const unique = new Map()
  for (const launch of result) {
    const prior = unique.get(launch.runId)
    if (prior) {
      if (prior.turnId !== launch.turnId) fail('native-history-launch-invalid')
      prior.callIds.push(launch.callId)
      if (launch.agentPath) prior.agentPaths.push(launch.agentPath)
      prior.at = prior.completed = Math.max(prior.at, launch.completed)
    } else unique.set(launch.runId, { ...launch, callIds: [launch.callId], agentPaths: launch.agentPath ? [launch.agentPath] : [] })
  }
  return [...unique.values()].sort((a, b) => b.at - a.at)
}

function checkChildEnd(ended, first, last, now) {
  let check
  if (!Number.isFinite(ended)) check = 'child-end-unavailable'
  else if (ended > now) check = 'child-end-after-observation'
  else if (ended < first.startedAt * 1000) check = 'child-end-before-first-turn'
  if (check) failHistoryTime(check, { endMs: ended, firstStartSec: first.startedAt, lastEndSec: last.completedAt })
}

async function childActivity(api, runId, parentId) {
  const child = await api.thread(runId)
  if (child.parentThreadId !== parentId || child.historyMode !== 'paginated') fail('native-history-lineage-mismatch')
  const turns = await api.turns(runId, 0, true)
  if (!turns.length) fail('native-history-child-incomplete')
  const first = turns.at(-1), last = turns[0]
  const entries = []
  for (const turn of turns) entries.push(...turnWorkItems(await api.items(runId, turn.id), turn))
  // A terminal status with no completion clock is legal. Earlier completed work
  // can prove a read without proving that the child has finished.
  let observedThrough = api.now
  if (terminal(last.status)) {
    const clockEntries = last.completedAt === null ? entries : entries.filter(e => e.turnId === last.id)
    const clocks = clockEntries.filter(e => e.completedAtMs != null).map(e => e.completedAtMs)
    if (last.completedAt !== null) clocks.push(last.completedAt * 1000)
    observedThrough = clocks.length ? Math.max(...clocks) : null
  }
  if (last.startedAt * 1000 > api.now || first.startedAt * 1000 > api.now) {
    failHistoryTime('child-start-after-observation', { firstStartSec: first.startedAt, lastStartSec: last.startedAt })
  }
  if (observedThrough !== null) checkChildEnd(observedThrough, first, last, api.now)
  return { child, first, last, entries, observedThrough, created: child.createdAt * 1000,
    terminal: terminal(last.status) && last.completedAt !== null }
}

async function readinessChild(api, runId) {
  const child = await api.thread(runId, { retain: false })
  if (child.historyMode !== 'paginated') fail('native-history-child-format-unsupported')
  const { first, last } = await api.edgeTurns(runId)
  const ended = terminal(last.status) ? last.completedAt * 1000 : api.now
  if (terminal(last.status) && last.completedAt === null || ended > api.now
    || ended < first.startedAt * 1000) fail('native-history-time-unverified')
  // Readiness needs lifetime only. Full child item history belongs to exact
  // review consumption and is deliberately not read for these candidates.
  return { child, first, last, ended, created: child.createdAt * 1000, terminal: terminal(last.status) }
}

function freshChild(life, launch, since) {
  return life.created >= since && life.created <= launch.completed
    && typeof launch.rootTurnId === 'string' && launch.rootTurnId.length > 0
    && life.first.rootTurnId === launch.rootTurnId && life.first.startedAt * 1000 >= life.created
}

function row(entry) {
  const i = entry.item, role = i.type === 'agentMessage' ? 'assistant' : i.type === 'userMessage' ? 'user' : 'tool'
  const labels = { commandExecution: ['运行命令', 'Run command'], fileChange: ['修改文件', 'Edit files'],
    subAgentActivity: ['子代理', 'Subagent'], collabAgentToolCall: ['子代理', 'Subagent'] }
  const label = labels[i.type]
  return { id: `${entry.turnId}:${i.id}`, role, label: i.tool ?? label?.[0] ?? i.type,
    ...(label ? { labelText: { zh: label[0], en: label[1] } } : {}),
    text: i.type === 'agentMessage' ? (i.text ?? '').slice(0, 8192) : '',
    status: i.status ?? (entry.completedAtMs === null ? 'running' : 'completed'),
    timestamp: new Date(entry.completedAtMs ?? entry.startedAtMs).toISOString(),
    targetRunIds: [], childRunIds: [] }
}

function observation(life) {
  return { available: true, catchingUp: false, threadId: life.child.id,
    recordedStatus: life.last.status === 'inProgress' ? 'running' : life.terminal ? life.last.status : 'unknown',
    rows: life.entries.filter(e => ['agentMessage', 'mcpToolCall', 'commandExecution', 'fileChange', 'imageView'].includes(e.item.type)).map(row),
    omitted: 0 }
}

/** Select only from exact Host metadata. RPC failure is never a legacy fallback. */
export function createCodexHistoryBackgroundAdapter(context, legacy) {
  const reader = context.codexHistory
  const locators = new Map()
  const remember = binding => {
    if (!isAbsolute(binding.transcriptPath ?? '')) fail('native-history-locator-unavailable')
    const prior = locators.get(binding.runId)
    if (prior !== undefined && prior !== binding.transcriptPath) fail('native-history-locator-mismatch')
    if (!locators.has(binding.runId) && locators.size >= 64) fail('native-history-identity-bound')
    locators.set(binding.runId, binding.transcriptPath)
    return binding
  }
  const withSource = async (paged, old) => {
    let legacyError
    const result = await reader.read(async api => {
      if (api.main.historyMode === 'paginated') return paged(api)
      if (!isAbsolute(context.mainTranscriptPath ?? '') || api.main.path !== context.mainTranscriptPath) fail('native-history-origin-unverified')
      // Preserve the selected adapter's binding rejection after the reader's
      // final identity check. A rejected review is not a proxy transport error.
      try { return await old() } catch (error) { legacyError = error }
    })
    if (legacyError) throw legacyError
    return result
  }
  const resolve = async (api, input, stored) => {
    if (input.parentRunId !== undefined && input.parentRunId !== context.sessionId) fail('native-history-lineage-mismatch')
    if (stored) {
      if (input.runId !== stored.runId || input.parentRunId !== undefined && input.parentRunId !== stored.parentRunId
        || input.transcriptPath !== undefined && input.transcriptPath !== stored.transcriptPath
        || stored.parentRunId !== context.sessionId) fail('native-history-locator-mismatch')
      await api.thread(stored.runId)
      return remember({ runId: stored.runId, parentRunId: stored.parentRunId, transcriptPath: stored.transcriptPath })
    }
    if (input.runId && !input.launchCallId && !input.agentPath) {
      // Exact stored bindings can finish after reopening. NEW binding freshness
      // is checked by verifyNewChild, not by a pathname/launch rediscovery here.
      const child = await api.thread(input.runId), path = child.path
      if (!isAbsolute(path ?? '') || path === api.main.path || path === context.mainTranscriptPath) fail('native-history-locator-unavailable')
      if (input.transcriptPath !== undefined && input.transcriptPath !== path) fail('native-history-locator-mismatch')
      return remember({ runId: input.runId, parentRunId: context.sessionId, transcriptPath: path })
    }
    const matches = rows => launches(rows, context.sessionId, context.readinessSince, api.now)
      .filter(l => (!input.runId || input.runId === l.runId) && (!input.launchCallId || l.callIds.includes(input.launchCallId))
        && (!input.agentPath || l.agentPaths.includes(input.agentPath)))
    // Native UUID/call IDs identify one launch. A path alone may name multiple
    // children and keeps the existing bounded uniqueness scan.
    const candidates = matches(await mainActivity(api, context.readinessSince,
      input.runId || input.launchCallId ? rows => matches(rows).length > 0 : undefined))
    if (!input.runId && !input.launchCallId && !input.agentPath || candidates.length !== 1) fail('native-history-launch-unverified')
    const launch = candidates[0], life = await childActivity(api, launch.runId, context.sessionId)
    if (!freshChild(life, launch, context.readinessSince)) fail('native-history-launch-stale')
    const path = life.child.path
    if (!isAbsolute(path ?? '') || path === api.main.path || path === context.mainTranscriptPath) fail('native-history-locator-unavailable')
    if (input.transcriptPath !== undefined && input.transcriptPath !== path) fail('native-history-locator-mismatch')
    return remember({ runId: launch.runId, parentRunId: context.sessionId, transcriptPath: path })
  }
  const verify = async (api, input, request) => {
    requireThreadId(input.runId)
    if (input.parentRunId !== context.sessionId || !isAbsolute(input.transcriptPath ?? '')) fail('native-history-lineage-mismatch')
    const life = await childActivity(api, input.runId, context.sessionId)
    if (request && !locators.has(input.runId) && life.child.path === input.transcriptPath) remember(input)
    if (locators.get(input.runId) !== input.transcriptPath || input.transcriptPath === api.main.path) fail('native-history-locator-mismatch')
    if (request) {
      const since = Math.max(context.readinessSince, request.notBefore)
      if (!Number.isFinite(since) || typeof request.reviewId !== 'string' || !request.reviewId) fail('native-history-request-unverified')
      const exact = rows => launches(rows, context.sessionId, since, api.now).filter(l => l.runId === input.runId)
      const matches = exact(await mainActivity(api, since, rows => exact(rows).length > 0))
      if (matches.length !== 1 || !freshChild(life, matches[0], since)) fail('native-history-launch-stale')
      const connection = context.getConnectionPath?.()
      if (!isAbsolute(connection ?? '')) fail('native-history-request-unverified')
      let consumed = false
      for (let entry of life.entries.filter(e => e.item.type === 'mcpToolCall'
        && e.item.server === 'design-system' && e.item.tool === 'design_read_review' && e.item.status === 'completed')) {
        if (entry.outputDeferred) {
          const full = await api.readItem(input.runId, entry.turnId, entry.item.id)
          if (full.item.type !== entry.item.type || full.item.server !== entry.item.server || full.item.tool !== entry.item.tool
            || full.item.status !== entry.item.status || !isDeepStrictEqual(full.item.arguments, entry.item.arguments)
            || full.startedAtMs !== entry.startedAtMs || full.completedAtMs !== entry.completedAtMs) fail('native-history-item-changed')
          entry = full
        }
        const i = entry.item, time = codexHistoryTimes(entry)
        if (time.start < Math.max(since, life.created) || life.observedThrough === null
          || time.completed > life.observedThrough || time.completed > api.now
          || i.error != null || i.result?.isError === true) continue
        if (i.arguments?.view !== undefined && i.arguments.view !== 'full') continue
        if (typeof i.arguments?.reviewId !== 'string' || !i.arguments.reviewId) continue
        if (i.arguments?.reviewId !== request.reviewId) fail('native-history-review-conflict')
        const content = i.result?.content
        if (!Array.isArray(content) || content.length !== 1 || content[0].type !== 'text' || typeof content[0].text !== 'string') continue
        let read
        try { read = JSON.parse(content[0].text) } catch { continue }
        if (read?.view === 'status') continue
        // Missing/malformed output, including a Host-truncated nested wrapper,
        // supplies no assignment proof. It is not a positive different ID and
        // must not poison a later complete read by the same fresh child.
        if (typeof read?.reviewId !== 'string' || !read.reviewId) continue
        if (read?.reviewId !== request.reviewId) fail('native-history-review-conflict')
        if (isCompleteNativeReviewRequest(read, request) && i.arguments?.connection === connection && i.result?.error == null) consumed = true
      }
      if (!consumed) fail('native-history-review-read-unverified')
    } else if (life.observedThrough === null) {
      failHistoryTime('child-end-unavailable', { endMs: null, firstStartSec: life.first.startedAt, lastEndSec: life.last.completedAt })
    }
    return observation(life)
  }
  return {
    readEvidence: (binding, request) => withSource(async api => {
      remember(binding)
      const life = await childActivity(api, binding.runId, context.sessionId)
      if (binding.parentRunId !== context.sessionId || life.child.path !== binding.transcriptPath) fail('native-history-locator-mismatch')
      const since = Math.max(context.readinessSince, request.notBefore, life.created)
      const reads = []
      for (let entry of life.entries.filter(e => e.item.type === 'mcpToolCall'
        && e.item.server === 'design-system' && e.item.tool === 'design_git_read' && e.item.status === 'completed')) {
        if (entry.outputDeferred) {
          const full = await api.readItem(binding.runId, entry.turnId, entry.item.id)
          if (full.item.type !== entry.item.type || full.item.server !== entry.item.server || full.item.tool !== entry.item.tool
            || full.item.status !== entry.item.status || !isDeepStrictEqual(full.item.arguments, entry.item.arguments)
            || full.startedAtMs !== entry.startedAtMs || full.completedAtMs !== entry.completedAtMs) fail('native-history-item-changed')
          entry = full
        }
        const time = codexHistoryTimes(entry)
        if (!Number.isFinite(since) || time.start < since || life.observedThrough === null || time.completed > life.observedThrough || time.completed > api.now || entry.item.error != null) continue
        const receipt = nativeReviewEvidenceReceipt(entry.item.arguments, entry.item.result,
          { ...request, connection: context.getConnectionPath?.() })
        if (receipt) reads.push(receipt)
      }
      return { status: 'observed', reads }
    }, () => legacy.readEvidence?.(binding, request) ?? { status: 'unknown', reads: [] }),
    retainActiveRuns(ids) {
      reader.retainActiveRuns(ids)
      for (const id of locators.keys()) if (!ids.has(id)) locators.delete(id)
    },
    async readReadiness() {
      try {
        return await withSource(async api => {
          const skipped = new Map(), skippedRuns = new Set(), children = new Map()
          let ready, omitted = 0
          await mainActivity(api, context.readinessSince, async rows => {
            const candidates = launches(rows, context.sessionId, context.readinessSince, api.now)
            omitted = Math.max(0, candidates.length - 8)
            for (const launch of candidates.slice(0, 8)) {
              let life
              try {
                if (!children.has(launch.runId)) {
                  try { children.set(launch.runId, { life: await readinessChild(api, launch.runId) }) }
                  catch (error) { children.set(launch.runId, { error }) }
                }
                const child = children.get(launch.runId)
                if (child.error) throw child.error
                life = child.life
              }
              catch (error) {
                if (!(error instanceof CodexHistoryError) || fatalReadinessErrors.has(error.code)) throw error
                if (!skippedRuns.has(launch.runId)) { skippedRuns.add(launch.runId); skipped.set(error.code, (skipped.get(error.code) ?? 0) + 1) }
                continue
              }
              if (!life.terminal || !freshChild(life, launch, context.readinessSince)) continue
              const overlap = rows.some(entry => {
                if (!['agentMessage', 'mcpToolCall', 'commandExecution', 'fileChange'].includes(entry.item.type)) return false
                if (entry.completedAtMs == null) return false
                const time = codexHistoryTimes(entry)
                return time.start > Math.max(launch.at, life.created) && time.completed < life.ended && time.completed <= api.now
              })
              if (overlap) { ready = { state: 'ready', reasonCode: 'native-background-ready', observedMode: 'background', canAttemptReadiness: false,
                diagnostics: { callId: launch.callId, historyMode: 'paginated',
                  omittedLaunches: omitted, mainHistoryScope: 'recent-native-pages-through-positive-proof', boundaryPrecision: 'conservative-second-child-lifetime-and-native-main-item-ms', issues: readinessIssues(omitted, skipped) } }; return true }
            }
            return false
          })
          if (ready) return ready
          return { ...unavailable(omitted ? 'native-history-launch-window-incomplete'
            : skipped.size ? 'native-history-candidates-unverified' : 'native-background-not-observed'),
            canAttemptReadiness: true, diagnostics: { issues: readinessIssues(omitted, skipped) } }
        }, legacy.readReadiness)
      } catch (error) {
        const reason = error instanceof CodexHistoryError ? error.code : 'native-history-unavailable'
        // This readiness operation reads only parent items; child lifetime
        // checks read metadata. Exhausting the parent window proves neither
        // readiness nor incapability. Keep dispatch unverified while offering
        // the existing one bounded fresh probe, never an automatic retry.
        if (reason === 'native-history-item-bound') return { ...unavailable(reason), canAttemptReadiness: true }
        return unavailable(reason)
      }
    },
    protocol(readiness) {
      const protocol = legacy.protocol(readiness)
      return { ...protocol,
        installedContract: 'Exact Host thread metadata selects official paginated read-only API or verified legacy JSONL. Paths are locators, never paginated proof.',
        proof: [protocol.proof, 'Paginated history requires the successful typed read receipt for this exact connection and review ID; legacy v2 retains its version gate. A returned READY or Agent-written text cannot replace consumed assignment proof.'].filter(Boolean).join(' ') }
    },
    resolveRun: (input, stored) => withSource(api => resolve(api, input, stored), () => legacy.resolveRun(input)),
    // These two entry points receive persisted review bindings, never an
    // unverified launch supplied by the caller. NEW bindings use verifyNewChild.
    verifyChild: input => withSource(api => { remember(input); return verify(api, input) }, () => legacy.verifyChild(input)),
    verifyNewChild: (input, request) => withSource(api => verify(api, input, request), () => legacy.verifyNewChild(input, request)),
    createObserver: input => { let oldObserver, pending, cached, expires = 0; return { async read() {
      if (cached && Date.now() < expires) return structuredClone(cached)
      if (pending) return structuredClone(await pending)
      const binding = { runId: input.threadId, parentRunId: input.parentRunId, transcriptPath: input.path }
      pending = (async () => {
        let value
        try { value = await withSource(api => { remember(binding); return verify(api, binding) },
          () => (oldObserver ??= legacy.createObserver(input)).read()) }
        catch (error) { value = { available: false, threadId: input.threadId, recordedStatus: 'unknown', rows: [], omitted: 0,
          error: error instanceof CodexHistoryError ? error.code : 'native-history-unavailable' } }
        cached = value; expires = Date.now() + 1000
        return value
      })()
      try { return structuredClone(await pending) } finally { pending = undefined }
    } } },
  }
}
