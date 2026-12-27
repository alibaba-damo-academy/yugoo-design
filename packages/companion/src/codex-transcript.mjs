/** Read-only observer of an explicitly bound native Codex rollout (0.153.4). */
import { codexToolDetails, nativeToolDetails } from './tool-details.mjs'
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { requireRecordedCwd, verifyNativeWorkingDirectory } from './native-working-directory.mjs'
import { requireThreadId } from './codex-connection.mjs'
import { createAsyncChoice, nativeQuestions, singleChoiceQuestion, sameChoiceQuestion, codexSelectedOption, withSelectedOption } from './native-questions.mjs'
import { reviewOperation } from './background-reviews.mjs'
import { mainReportOperation } from './native-main-report.mjs'
import { readCodexHeader, transcriptAnchor, verifyTranscriptBoundary } from './conversation-start.mjs'

const READ_BYTES = 2 * 1024 * 1024
const MAX_LINE = 8 * 1024 * 1024
const MAX_ROWS = 200
const isQuestion = name => ['request_user_input', 'functions.request_user_input'].includes(name)

// Codex writes the envelope type before its payload. Compaction snapshots can
// contain the entire model context; they are not conversation presentation.
// Discard unobserved envelopes before buffering/parsing their potentially large
// payload, just as the projection already ignores them after JSON parsing.
const OBSERVED_RECORDS = new Set(['session_meta', 'event_msg', 'response_item'])
export function unobservedRecord(buffer, observed = OBSERVED_RECORDS) {
  const header = buffer.subarray(0, 512).toString('utf8')
  // Native versions can add scalar metadata (for example ordinal) before type.
  // Stay at the root: a nested type or text mentioning one must not classify it.
  const type = /^\s*\{\s*(?:"(?:[^"\\]|\\.)*"\s*:\s*(?:"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\s*,\s*)*"type"\s*:\s*"([^"\\]+)"\s*[,}]/.exec(header)?.[1]
  return type !== undefined && !observed.has(type)
}

// Use native classifications for labels; original tool data lives in separate details.
function commandLabel(item, locale = 'zh') {
  const zh = locale === 'zh'
  const actions = Array.isArray(item.parsed_cmd) ? item.parsed_cmd : []
  const labels = actions.map(action => {
    const name = typeof action?.path === 'string' ? action.path.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) : undefined
    switch (action?.type) {
      case 'read': return name ? (zh ? `读取文件：${name}` : `Read file: ${name}`) : (zh ? '读取文件' : 'Read file')
      case 'list_files': return name ? (zh ? `查看目录：${name}` : `List directory: ${name}`) : (zh ? '查看目录' : 'List directory')
      case 'search': return zh ? '搜索文件' : 'Search files'
      default: return zh ? '运行命令' : 'Run command'
    }
  })
  return [...new Set(labels)].join(zh ? '；' : '; ') || (zh ? '运行命令' : 'Run command')
}

export function executionRowMessage(row, locale = 'zh') {
  const label = row.labelText?.[locale] ?? row.label
  if (row.role !== 'tool') return row.text || label
  const status = (locale === 'zh'
    ? { completed: '已完成', failed: '失败', running: '运行中', in_progress: '运行中', cancelled: '已取消', interrupted: '已中断' }
    : { completed: 'Completed', failed: 'Failed', running: 'Running', in_progress: 'Running', cancelled: 'Cancelled', interrupted: 'Interrupted' })[row.status]
  return `${row.text || label}${status ? ` · ${status}` : ''}`
}

const textBlocks = blocks => (Array.isArray(blocks) ? blocks : []).map(block => {
  if (['text', 'Text', 'input_text', 'output_text'].includes(block.type)) return block.text ?? ''
  return `[${block.type ?? '非文本内容'}]`
}).join('\n')

// Embedded MCP text resources carried inside a visible assistant message.
function publicMessageParts(blocks) {
  if (!Array.isArray(blocks)) return undefined
  const parts = blocks.map(block => {
    const resource = block?.type === 'resource' && block.resource
    if (resource && ['text/markdown', 'text/plain', 'application/json'].includes(resource.mimeType) && typeof resource.text === 'string') {
      return { type:'document', title:block.name || resource.uri, mimeType:resource.mimeType, text:resource.text }
    }
    return { type:'text', text:textBlocks([block]) }
  })
  return parts.some(part => part.type === 'document') ? parts : undefined
}

export function transcriptRow(event) {
  const item = event.payload?.item
  if (!item || typeof item.id !== 'string') return undefined
  let role = 'tool', text, label = item.type, labelText
  // Both display values are projection metadata, never the current UI language
  // or a rewritten native message. Keep label for older readers.
  const systemLabel = (zh, en) => { labelText = { zh, en }; return zh }
  switch (item.type) {
    case 'UserMessage': role = 'user'; label = systemLabel('你', 'You'); text = textBlocks(item.content); break
    case 'AgentMessage': role = 'assistant'; label = 'Codex'; text = textBlocks(item.content); break
    case 'Reasoning':
      // Only the native public summary. Never expose raw/encrypted reasoning.
      role = 'assistant'; label = systemLabel('思考摘要', 'Reasoning summary'); text = (item.summary_text ?? []).join('\n'); break
    case 'Plan': role = 'assistant'; label = systemLabel('计划', 'Plan'); text = item.text; break
    case 'CommandExecution': label = systemLabel(commandLabel(item), commandLabel(item, 'en')); break
    case 'FileChange': label = systemLabel('修改文件', 'Edit files'); break
    case 'McpToolCall': case 'DynamicToolCall': label = item.tool ?? item.tool_name ?? item.type; break
    case 'WebSearch': label = systemLabel('搜索', 'Search'); break
    case 'CollabAgentToolCall': label = systemLabel('子代理', 'Subagent'); break
    case 'SubAgentActivity': label = systemLabel('子代理', 'Subagent'); break
    default: label = item.type ?? systemLabel('原生事件', 'Native event')
  }
  if (item.type === 'Reasoning' && !text) return undefined
  const question = role === 'tool' && isQuestion(item.tool ?? item.tool_name)
  const questions = question ? nativeQuestions(item.arguments ?? item.args ?? item.input) : undefined
  if (question && !questions.length) return undefined
  if (question) { label = 'Codex 提问'; labelText = {zh:'Codex 提问',en:'Codex question'} }
  const parts = item.type === 'AgentMessage' ? publicMessageParts(item.content) : undefined
  return { id: `${event.payload.turn_id ?? ''}:${item.id}`, role, label, ...(parts ? {parts} : {}), ...(item.type === 'Reasoning' ? { presentationKind:'reasoning' } : {}), ...(labelText ? { labelText } : {}),
    text: typeof text === 'string' ? text : '',
    ...(role === 'tool' ? { toolCallId: item.call_id ?? item.id, ...(question ? { questions } : { toolDetails: codexToolDetails(item) }) } : {}),
    status: item.status ?? (event.payload.type === 'item_completed' ? 'completed' : 'running'),
    timestamp: event.timestamp,
    ...(item.type === 'McpToolCall' && item.server === 'design-system'
      ? { reviewOperation: reviewOperation(item.tool, item.arguments), mainReportOperation: mainReportOperation(item.tool, item.arguments) } : {}),
    targetRunIds: item.type === 'SubAgentActivity' && typeof item.agent_thread_id === 'string'
      ? [item.agent_thread_id] : item.type === 'CollabAgentToolCall'
        ? (item.receiver_thread_ids ?? []).filter(id => typeof id === 'string') : [],
    childRunIds: item.type === 'SubAgentActivity' && item.kind === 'started' && typeof item.agent_thread_id === 'string'
      ? [item.agent_thread_id]
      : item.type === 'CollabAgentToolCall' && ['spawn_agent', 'spawnAgent'].includes(item.tool)
        ? (item.receiver_thread_ids ?? []).filter(id => typeof id === 'string') : [],
  }
}

export function createCodexTranscript({ path, threadId, projectRoot, parentRunId, startBoundary, openFile = open, mainOnly = false }) {
  requireThreadId(threadId)
  let identity, offset = 0, pending = Buffer.alloc(0), verified = false
  let rows = [], omitted = 0, recordedStatus = 'unknown', lastEventAt
  let activityEpoch = 0, userTurn = 0
  let parentTurn, parentRunning = false, directInput = 0
  const callStates = new Map()
  // Tied to live rows, so eviction and transcript resets cannot retain raw answers.
  const questionChoices = new WeakMap()
  const asyncChoice = !mainOnly && !parentRunId ? createAsyncChoice(threadId) : undefined
  // A result alone does not establish a visible call in this conversation.
  const pendingResults = new Map()
  const rememberCall = (id, status) => {
    callStates.set(id, status)
    if (callStates.size > 2048) callStates.delete(callStates.keys().next().value)
  }
  let busy
  let cursorGuard, skippingRecord = false
  const reset = () => {
    offset = startBoundary?.startOffset ?? 0; pending = Buffer.alloc(0); verified = false; rows = []; omitted = 0
    recordedStatus = 'unknown'; lastEventAt = undefined; activityEpoch = 0; userTurn = 0
    parentTurn = undefined; parentRunning = false; directInput = 0
    skippingRecord = startBoundary?.anchor.partial ?? false; callStates.clear(); pendingResults.clear(); asyncChoice?.reset()
  }
  reset()
  const read = async () => {
    let file
    try {
      file = await openFile(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      const stat = await file.stat()
      if (!stat.isFile()) throw new Error('Codex transcript is not a regular file.')
      const current = `${stat.dev}:${stat.ino}`
      if (startBoundary) {
        await verifyTranscriptBoundary(file, stat, startBoundary)
        if (cursorGuard && (stat.size < cursorGuard.offset || (await transcriptAnchor(file, cursorGuard.offset)).hash !== cursorGuard.hash)) throw new Error('Native transcript design-session cursor was changed.')
      }
      if (identity !== current || stat.size < offset) { reset(); identity = current }
      if (startBoundary) {
        await readCodexHeader(file, { threadId, projectRoot, parentRunId,
          transcriptCwd: startBoundary.transcriptCwd ?? startBoundary.nativeCwd })
        verified = true
      }
      const buffer = Buffer.alloc(Math.min(READ_BYTES, Math.max(0, stat.size - offset)))
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset)
      offset += bytesRead
      pending = Buffer.concat([pending, buffer.subarray(0, bytesRead)])
      if (startBoundary) cursorGuard = { offset, ...(await transcriptAnchor(file, offset)) }
      while (pending.length) {
        const newline = pending.indexOf(10)
        if (skippingRecord || (verified && unobservedRecord(pending))) {
          // Also skip a pre-activation partial record without retaining its
          // bytes. Its length says nothing about this design conversation.
          skippingRecord = newline < 0
          pending = pending.subarray(newline < 0 ? pending.length : newline + 1)
          continue
        }
        if (newline < 0) break
        if (newline > MAX_LINE) throw new Error('Native transcript record exceeds the observer limit.')
        const lineOffset = offset - pending.length
        const line = pending.subarray(0, newline).toString('utf8')
        pending = pending.subarray(newline + 1)
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (!verified) {
          if (event.type !== 'session_meta' || event.payload?.id !== threadId) throw new Error('Codex transcript UUID does not match the bound conversation.')
          if (parentRunId && event.payload.source?.subagent?.thread_spawn?.parent_thread_id !== parentRunId) throw new Error('Codex transcript parent does not match the bound native child.')
          // Child identity comes from the exact native parent/child launch, not
          // from inheriting the main conversation's current working directory.
          if (parentRunId) requireRecordedCwd(event.payload.cwd)
          else await verifyNativeWorkingDirectory(file, { host: 'codex', sessionId: threadId,
            initialCwd: event.payload.cwd, expectedCwd: projectRoot })
          verified = true
          continue
        }
        // Native public function calls/results can precede their presentation item.
        // Join exact call IDs only; other response envelopes and reasoning stay excluded.
        if (event.type === 'response_item') {
          const p = event.payload
          asyncChoice?.observe(p, activityEpoch, () => callStates.has(p.call_id) || rows.some(row => row.toolCallId === p.call_id))
          if (mainOnly && p?.type === 'function_call' && typeof p.call_id === 'string') {
            const status = callStates.get(p.call_id) ?? 'running'
            rememberCall(p.call_id, status)
            const operation = mainReportOperation(p.name, p.arguments)
            const prior = rows.find(row => row.id === p.call_id)
            if (prior?.status === 'running') prior.mainReportOperation = operation
            else if (!prior && operation) rows.push({ id: p.call_id, toolCallId:p.call_id, role: 'tool', label: p.name, text: '', status, mainReportOperation: operation })
          } else if (mainOnly && p?.type === 'function_call_output' && typeof p.call_id === 'string') {
            // Outputs are native lifecycle evidence even when the earlier call
            // had incomplete/unrecognized args and produced no report row.
            rememberCall(p.call_id, 'completed')
            const row = rows.find(row => row.id === p.call_id)
            if (row) row.status = 'completed'
          }
          if (!mainOnly && typeof p?.call_id === 'string' && ['function_call','function_call_output'].includes(p.type)) {
            let row = rows.find(value => value.role === 'tool' && (value.toolCallId === p.call_id || value.id === p.call_id))
            if (p.type === 'function_call') {
              const question = isQuestion(p.name)
              const questions = question ? nativeQuestions(p.arguments) : undefined
              if (question && !questions.length) {
                if (row) questionChoices.delete(row)
                pendingResults.delete(p.call_id)
                continue
              }
              const original = question && !parentRunId && !row && !callStates.has(p.call_id) && p.call_id.trim()
                && [undefined, false].includes(p.is_error) && [undefined, 'running', 'in_progress', 'completed'].includes(p.status)
                && (p.thread_id === undefined || p.thread_id === threadId) ? singleChoiceQuestion(p.arguments) : undefined
              if (!row) {
                row = { id:p.call_id, toolCallId:p.call_id, role:'tool', label:p.name ?? '工具', text:'', status:callStates.get(p.call_id) ?? 'running', timestamp:event.timestamp, activityEpoch }
                rows.push(row)
              }
              asyncChoice?.bind(row)
              if (original) questionChoices.set(row, { question:original })
              else questionChoices.delete(row)
              if (row.label === '工具' && p.name) row.label = p.name
              if (question) {
                delete row.toolDetails
                Object.assign(row, {label:'Codex 提问',labelText:{zh:'Codex 提问',en:'Codex question'},questions})
              } else if (!row.questions) {
                row.toolDetails = { ...row.toolDetails, ...pendingResults.get(p.call_id), ...nativeToolDetails({name:p.name,input:p.arguments}) }
                row.mainReportOperation = mainReportOperation(p.name, p.arguments)
                const method = typeof p.name === 'string' && /^mcp__design[-_]system__/.test(p.name) ? p.name.replace(/^mcp__design[-_]system__/, '') : undefined
                row.reviewOperation = reviewOperation(method, p.arguments)
              }
              pendingResults.delete(p.call_id)
            } else {
              const status = p.is_error ? 'failed' : 'completed'
              rememberCall(p.call_id, status)
              const details = nativeToolDetails({output:p.output})
              if (row) {
                const choice = questionChoices.get(row)
                if (choice) {
                  // Only an exact, successful response to this original call.
                  // A second output is ambiguous, even if its text looks valid.
                  if (Object.hasOwn(choice, 'selected') || row.activityEpoch !== activityEpoch
                    || row.toolCallId !== p.call_id || !['running','in_progress','completed'].includes(row.status)
                    || ![undefined, false].includes(p.is_error) || ![undefined, 'completed'].includes(p.status)
                    || (p.thread_id !== undefined && p.thread_id !== threadId)) {
                    questionChoices.delete(row)
                  } else choice.selected = codexSelectedOption(choice.question, p.output)
                }
                row.status = status
                if (!row.questions) row.toolDetails = { ...row.toolDetails, ...details }
              } else {
                pendingResults.set(p.call_id, details)
                if (pendingResults.size > MAX_ROWS) pendingResults.delete(pendingResults.keys().next().value)
              }
            }
          }
          if (rows.length > MAX_ROWS) { omitted += rows.length - MAX_ROWS; rows = rows.slice(-MAX_ROWS) }
          continue
        }
        if (event.type !== 'event_msg') continue
        const payload = event.payload ?? {}
        if (payload.thread_id && payload.thread_id !== threadId) throw new Error('Native event belongs to another conversation.')
        // A panel may attach halfway through a turn, after task_started.
        if (payload.turn_id && (payload.type === 'task_started' ||
          (!parentTurn && ['item_started','item_completed'].includes(payload.type)))) {
          parentTurn = payload.turn_id
          parentRunning = true
        }
        if (parentTurn && payload.turn_id === parentTurn &&
          ['task_complete','turn_aborted','task_failed'].includes(payload.type)) parentRunning = false
        if (!payload.isMeta && payload.type === 'user_message' && typeof payload.message === 'string' && payload.message.trim()) {
          if (payload.origin?.kind !== 'task-notification') directInput = lineOffset + 1
          if (!mainOnly) continue
          rows.push({ id: `native-user:${lineOffset}`, role: 'user', text: payload.message, nativeTurn: ++userTurn })
          if (rows.length > MAX_ROWS) { rows.shift(); omitted++ }
          continue
        }
        if (['task_started','task_complete','task_failed','turn_aborted','error'].includes(payload.type)) asyncChoice?.reset(payload.turn_id)
        if (payload.type === 'task_started') { recordedStatus = 'running'; activityEpoch++ }
        else if (payload.type === 'task_complete') recordedStatus = 'completed'
        else if (payload.type === 'turn_aborted') recordedStatus = 'interrupted'
        else if (payload.type === 'task_failed') recordedStatus = 'failed'
        else if (payload.type === 'error') recordedStatus = 'unknown'
        if (['task_complete', 'turn_aborted', 'task_failed'].includes(payload.type)) {
          for (const row of rows) if (row.questions && row.status === 'running') row.status = 'interrupted'
        }
        if (['task_started', 'task_complete', 'turn_aborted', 'task_failed', 'error'].includes(payload.type)) lastEventAt = event.timestamp
        // Presentation and public function records share an exact native call ID,
        // so partial and completed details update one visible tool row.
        if (!['item_started', 'item_completed'].includes(payload.type)) continue
        const row = transcriptRow(event)
        if (!row) continue
        if (mainOnly && row.role !== 'user' && !row.mainReportOperation) continue
        row.activityEpoch = activityEpoch
        if (row.role === 'tool') {
          if (!row.questions && pendingResults.has(row.toolCallId)) row.toolDetails = { ...pendingResults.get(row.toolCallId), ...row.toolDetails }
          if (['running','in_progress'].includes(row.status) && callStates.has(row.toolCallId)) row.status = callStates.get(row.toolCallId)
          pendingResults.delete(row.toolCallId)
        }
        const index = rows.findIndex(prior => prior.id === row.id || row.role === 'tool' && prior.role === 'tool' && prior.toolCallId === row.toolCallId)
        if (row.role === 'user') row.nativeTurn = index < 0 ? ++userTurn : rows[index].nativeTurn
        if (row.role === 'user' && index < 0 && !payload.isMeta && !payload.item.isMeta && payload.item.origin?.kind !== 'task-notification')
          directInput = lineOffset + 1
        const prior = rows[index]
        if (row.role === 'user' && payload.type === 'item_completed')
          asyncChoice?.user(row, rows, payload, prior)
        if (index >= 0) rows[index] = { ...rows[index], ...row, id:rows[index].id, ...(row.role === 'tool' ? { status: ['completed','failed'].includes(rows[index].status) && row.status === 'running' ? rows[index].status : row.status, toolDetails: rows[index].questions || row.questions ? undefined : { ...rows[index].toolDetails, ...row.toolDetails } } : {}) }
        else rows.push(row)
        const choice = questionChoices.get(prior)
        if (choice && row.questions && prior.toolCallId === row.toolCallId && prior.activityEpoch === activityEpoch
          && ['running','in_progress','completed'].includes(row.status)) {
          const item = payload.item
          if (sameChoiceQuestion(choice.question, singleChoiceQuestion(item.arguments ?? item.args ?? item.input))) {
            // The Host echoed the same question. Keep its original identity
            // through the new presentation row for the continuation observer.
            rows[index].questions = prior.questions
            questionChoices.set(rows[index], choice)
          }
        }
        if (rows.length > MAX_ROWS) { rows.shift(); omitted++ }
      }
      if (pending.length > MAX_LINE) throw new Error('Native transcript record exceeds the observer limit.')
      const catchingUp = offset < stat.size || pending.length > 0 || skippingRecord
      const log = { available: verified, source: 'codex-native-transcript', threadId,
        ...(startBoundary ? { designSessionStartedAt: startBoundary.activatedAt } : {}),
        recordedStatus: catchingUp ? 'unknown' : recordedStatus, activityEpoch, lastEventAt, catchingUp,
        rows: verified ? rows.map(row => {
          if (catchingUp) return row
          const selected = row.status === 'completed' && row.activityEpoch === activityEpoch
            ? questionChoices.get(row)?.selected : undefined
          return withSelectedOption(asyncChoice?.project(row) ?? row, selected)
        }) : [], omitted,
      }
      if (bytesRead && offset < stat.size) Object.defineProperty(log, 'moreRecords', { value: true })
      // A partial trailing record does not erase the last fully observed turn.
      if (verified && offset === stat.size) Object.defineProperty(log, 'reviewTurn', {
        value: { id: parentTurn, running: parentRunning, input: directInput },
      })
      return log
    } catch (error) {
      // Next successful read must revalidate metadata; never retain a terminal
      // status from a missing, replaced, or malformed native file.
      reset(); identity = undefined
      return { available: false, threadId, recordedStatus: 'unknown', rows: [], omitted: 0,
        ...(!file && error.code === 'ENOENT' ? { missing: true } : {}),
        error: `原生日志暂不可读：${error.code ?? error.message}` }
    } finally { await file?.close() }
  }
  return { read() { if (!busy) busy = read().finally(() => { busy = undefined }); return busy } }
}
