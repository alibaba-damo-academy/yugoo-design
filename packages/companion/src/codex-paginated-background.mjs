/** Codex paginated GRA evidence. Never launches, resumes or writes a thread. */
import { isAbsolute } from 'node:path'
import { requireThreadId } from './codex-connection.mjs'
import { CodexHistoryError, codexHistoryTimes, failHistoryTime } from './codex-paginated-history.mjs'

const fail = code => { throw new CodexHistoryError(code) }
const terminal = status => ['completed', 'failed', 'interrupted'].includes(status)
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

// Only the requested launch is needed. A child can still be working and
// its transcript may be stored exclusively by the native paginated service.
export function createCodexHistoryBackgroundAdapter({ sessionId, codexHistory: reader }) {
  return {
    retainActiveRuns: ids => reader.retainActiveRuns(ids),
    resolveRun(input, since) {
      return reader.read(async api => {
        if (api.main.historyMode !== 'paginated') fail('native-history-origin-unverified')
        if (input.parentRunId !== undefined && input.parentRunId !== sessionId) fail('native-history-lineage-mismatch')
        if (!input.runId && !input.launchCallId && !input.agentPath) fail('native-history-launch-unverified')
        const matches = rows => launches(rows, sessionId, since, api.now)
          .filter(l => (!input.runId || input.runId === l.runId) && (!input.launchCallId || l.callIds.includes(input.launchCallId))
            && (!input.agentPath || l.agentPaths.includes(input.agentPath)))
        const candidates = matches(await mainActivity(api, since,
          input.runId || input.launchCallId ? rows => matches(rows).length > 0 : undefined))
        if (candidates.length !== 1) fail('native-history-launch-unverified')
        const launch = candidates[0], runId = launch.runId
        const child = await api.thread(runId)
        if (child.parentThreadId !== sessionId || child.historyMode !== 'paginated') fail('native-history-lineage-mismatch')
        const first = await api.firstTurn(runId)
        // Native child metadata rounds to seconds. The parent launch has
        // millisecond precision and owns the review creation boundary.
        if (!launch.rootTurnId || launch.rootTurnId !== first.rootTurnId || child.createdAt * 1000 > launch.completed
          || (child.createdAt + 1) * 1000 <= since || first.startedAt < child.createdAt || first.startedAt * 1000 > api.now) fail('native-history-launch-stale')
        if (!isAbsolute(child.path ?? '') || child.path === api.main.path) fail('native-history-locator-unavailable')
        if (input.transcriptPath !== undefined && input.transcriptPath !== child.path) fail('native-history-locator-mismatch')
        return { runId, parentRunId: sessionId, transcriptPath: child.path }
      })
    },
    createObserver: input => { let pending, cached, expires = 0; return { async read() {
      if (cached && Date.now() < expires) return structuredClone(cached)
      if (pending) return structuredClone(await pending)
      pending = (async () => {
        let value
        try {
          value = await reader.read(async api => {
            if (api.main.historyMode !== 'paginated' || input.parentRunId !== sessionId) fail('native-history-lineage-mismatch')
            return observation(await childActivity(api, input.threadId, sessionId))
          })
        }
        catch (error) { value = { available: false, threadId: input.threadId, recordedStatus: 'unknown', rows: [], omitted: 0,
          error: error instanceof CodexHistoryError ? error.code : 'native-history-unavailable' } }
        cached = value; expires = Date.now() + 1000
        return value
      })()
      try { return structuredClone(await pending) } finally { pending = undefined }
    } } },
  }
}
