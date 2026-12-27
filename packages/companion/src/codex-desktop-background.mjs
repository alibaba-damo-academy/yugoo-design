import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { readCodexHeader } from './conversation-start.mjs'

const WINDOW_BYTES = 4 * 1024 * 1024
const LINE_BYTES = 1024 * 1024
const millis = value => typeof value === 'number' ? value : Date.parse(value)
/** Bulk tool results are transport data, never launch, assignment, cwd or read
 * proof. In particular, role/content/item/thread fields must not be hidden by
 * this projection. All events() consumers retain the ordered placeholder; the
 * separate readCodexHeader/current-cwd verification still runs first. */
function opaqueTransportOutput(event) {
  const p = event?.payload
  return event?.type === 'response_item' && p && typeof p === 'object' && !Array.isArray(p)
    && ['function_call_output', 'custom_tool_call_output'].includes(p.type)
    && typeof p.call_id === 'string' && p.call_id.length > 0 && p.call_id.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(p.call_id)
    && Object.hasOwn(p, 'output') && (typeof p.output === 'string' || Array.isArray(p.output))
    && Object.keys(p).every(key => ['type', 'call_id', 'output'].includes(key))
}

/** Internal trusted native-file adapter, not an Agent/MCP operation. */
async function events(path, context, parentRunId) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw Error('Codex native evidence must be a regular file.')
    await readCodexHeader(file, { threadId: parentRunId ? context.runId : context.sessionId,
      projectRoot: context.projectRoot, ...(parentRunId ? { parentRunId } : {}) })
    const start = Math.max(0, stat.size - WINDOW_BYTES)
    const bytes = Buffer.alloc(Math.min(WINDOW_BYTES, stat.size - start))
    const { bytesRead } = await file.read(bytes, 0, bytes.length, start)
    let text = bytes.subarray(0, bytesRead).toString('utf8')
    if (start) text = text.slice(text.indexOf('\n') + 1)
    text = text.slice(0, text.lastIndexOf('\n') + 1)
    return text.split('\n').filter(Boolean).map(line => {
      const event = JSON.parse(line)
      // Compaction summaries can exceed the execution-record limit. The outer
      // read is still bounded by WINDOW_BYTES; summaries supply no native proof.
      if (event.type === 'compacted') return undefined
      const lineBytes = Buffer.byteLength(line)
      if (lineBytes > LINE_BYTES) {
        // JSON syntax and the complete record remain bounded by WINDOW_BYTES.
        // LINE_BYTES is proof admission, not a pre-parse memory guarantee.
        if (opaqueTransportOutput(event)) return { type: 'native_transport_output', byteLength: lineBytes }
        throw Error('Codex native evidence record exceeds limit.')
      }
      const expected = parentRunId ? context.runId : context.sessionId
      if (event.type === 'event_msg' && event.payload?.thread_id !== undefined
        && event.payload.thread_id !== expected) throw Error('Codex native event belongs to another conversation.')
      return event
    }).filter(Boolean)
  } finally { await file.close() }
}

function launches(rows, since, until = Date.now()) {
  return rows.flatMap(event => {
    const item = event.payload?.item, at = millis(event.timestamp)
    if (event.type !== 'event_msg' || event.payload?.type !== 'item_completed' || !Number.isFinite(at) || at < since || at > until) return []
    if (item?.type === 'SubAgentActivity' && item.kind === 'started') return [
      { runId: item.agent_thread_id, callId: item.id, agentPath: item.agent_path, at,
        started: event.payload.started_at_ms, completed: event.payload.completed_at_ms },
    ]
    if (item?.type === 'CollabAgentToolCall' && ['spawn_agent', 'spawnAgent'].includes(item.tool)) {
      return (item.receiver_thread_ids ?? []).map(runId => ({ runId, callId: item.id, agentPath: item.agent_path, at,
        started: event.payload.started_at_ms, completed: event.payload.completed_at_ms }))
    }
    return []
  })
}

function validLaunch(launch, since, now) {
  return [launch.started, launch.completed, launch.at].every(Number.isFinite)
    && launch.started >= since && launch.completed >= launch.started
    && launch.completed <= launch.at && launch.at <= now
}

export { events as readCodexDesktopEvents, launches as codexDesktopLaunches, validLaunch as validCodexDesktopLaunch }

export const desktopReviewerBinding = 'With the full design_read_review input, check status and nativeRun. Stop if settled. For a new unbound automatic-publication request, superseded:true or revisionChanged:true means obsolete; revisionChanged:null means currentness is unavailable. Leave that request unstarted and report its state. Otherwise use the existing binding or call design_bind_review with this exact reviewId and your own native launch locator (prefer nativeRun:{runId}). Use the returned nativeRun for design_submit_review. Pass this reviewId on design_git_read text reads for optional source reuse.'

export function codexDesktopBackgroundProtocol() {
  return { mode: 'cooperative-background', executionMode: 'cooperative-background',
    launch: { tool: 'collaboration.spawn_agent', fork_turns: 'none' },
    proof: 'Launch one actual reviewer per request. If needed, use collaboration.followup_task on that child to forward its actual runId, exact launchCallId or unique agentPath. Bind the actual child once. Do not wait for the review or run a capability probe.' }
}
