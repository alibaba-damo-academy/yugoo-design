import { nativeToolDetails } from './tool-details.mjs'
/** Read-only Qoder 1.1.45 records. No subprocess, model or native-log writes. */
import { open, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join } from 'node:path'
import { requireThreadId } from './codex-connection.mjs'
import { nativeQuestions, singleChoiceQuestion, qoderSelectedOption, withSelectedOption } from './native-questions.mjs'
import { reviewOperation } from './background-reviews.mjs'
import { mainReportOperation } from './native-main-report.mjs'
import { verifyTranscriptBoundary, transcriptAnchor } from './conversation-start.mjs'
import { verifyNativeWorkingDirectory } from './native-working-directory.mjs'

export function requireQoderAgentId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][\w-]{0,127}$/.test(id)) throw new Error('Exact Qoder agent ID required.')
  return id
}
async function readRegular(path, limit) {
  const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const s = await f.stat()
    if (!s.isFile() || s.size > limit) throw new Error('Qoder metadata file is not regular or exceeds read limit.')
    return await f.readFile('utf8')
  } finally { await f.close() }
}
const timestamp = value => typeof value === 'number' ? new Date(value).toISOString() : value
const millis = value => typeof value === 'number' ? value : Date.parse(value)
const blocks = event => Array.isArray(event.message?.content) ? event.message.content : []
function rowsFor(event, label = 'Qoder') {
  if (!['user', 'assistant'].includes(event.type) || event.isMeta) return []
  if (event.isApiErrorMessage) return [{ id:event.uuid, role:'assistant', label,
    text:JSON.stringify(event.errorDetails ?? '').includes('tpm_limit_exceeded')
      ? '模型服务限流：每分钟 Token 配额不足（tpm_limit_exceeded）。本轮未完成，不是拒绝设计任务。请稍后再试；不要自动重试或重复保存。'
      : `${label} 模型服务请求失败，本轮未完成。请查看原生服务错误；不要将通用错误文案当作模型拒答。`,
    status:'failed', timestamp:timestamp(event.timestamp), childRunIds:[] }]
  if (typeof event.message?.content === 'string') return [{ id:event.uuid, role:event.type, label:event.type === 'user' ? '你' : label, text:event.message.content, timestamp:timestamp(event.timestamp), childRunIds:[] }]
  return blocks(event).flatMap((block, i) => {
    const base = { id:`${event.uuid}:${i}`, activityEpoch:event.uuid, timestamp:timestamp(event.timestamp), childRunIds:[] }
    if (block.type === 'text') return [{...base, role:event.type, label:event.type === 'user' ? '你' : label, text:block.text ?? ''}]
    if (block.type === 'tool_use') {
      const questions = block.name === 'AskUserQuestion' ? nativeQuestions(block.input) : []
      return [{...base, id:block.id, role:'tool', label:block.name ?? '工具', text:'', status:'running',
        ...(block.name === 'AskUserQuestion' ? {} : {toolDetails:nativeToolDetails({name:block.name,input:block.input})}),
        mainReportOperation: mainReportOperation(block.name, block.input),
        nativeAgentCall: ['Agent','Task'].includes(block.name),
        reviewOperation: typeof block.name === 'string' && block.name.startsWith('mcp__plugin_design-system_design-system__')
          ? reviewOperation(block.name.slice('mcp__plugin_design-system_design-system__'.length), block.input) : undefined,
        targetRunIds: ['Agent','Task'].includes(block.name) && typeof block.input?.resume === 'string' ? [block.input.resume] : [],
        ...(questions.length ? { questions } : {})}]
    }
    // Private reasoning never enters presentation; tool data is a separate detail projection.
    return []
  })
}

export async function verifyQoderChild({ runId, parentRunId, transcriptPath, taskPath, sessionId, projectRoot }) {
  requireThreadId(sessionId); requireQoderAgentId(runId); requireQoderAgentId(parentRunId)
  const task = JSON.parse(await readRegular(taskPath, 2 * 1024 * 1024))
  if (task.sessionId !== sessionId || task.agentId !== runId || typeof task.parentToolUseId !== 'string' ||
      await realpath(task.transcriptPath) !== await realpath(transcriptPath)) throw new Error('Qoder native task identity does not match.')
  const folder = dirname(transcriptPath)
  const parentPath = parentRunId === sessionId ? join(folder, '../../', `${sessionId}.jsonl`) : join(folder, `agent-${parentRunId}.jsonl`)
  const records = (await readRegular(parentPath, 32 * 1024 * 1024)).split('\n').filter(Boolean).map(line => JSON.parse(line))
  const dispatch = records.find(event => blocks(event).some(block => block.type === 'tool_use' && block.id === task.parentToolUseId && ['Agent','Task'].includes(block.name)))
  if (!dispatch || dispatch.sessionId !== sessionId || (dispatch.agentId ?? sessionId) !== parentRunId) throw new Error('Qoder native parent dispatch does not match.')
  const log = await createQoderTranscript({path:transcriptPath, sessionId, agentId:runId, projectRoot, taskPath}).read()
  if (!log.available) throw new Error(log.error)
  if (log.executionSource.parentToolUseId !== task.parentToolUseId) throw new Error('Qoder native parent dispatch changed.')
  return log
}

export function createQoderTranscript({ path, sessionId, agentId, projectRoot, taskPath }) {
  return createClaudeStyleTranscript({path,sessionId,agentId,projectRoot,taskPath})
}

/** Shared JSONL reader; host wrappers retain their own native identity proofs. */
export function createClaudeStyleTranscript({ path, sessionId, agentId, projectRoot, taskPath, host='qoder', label='Qoder', source='qoder-native-transcript', nativeTaskStatus=true, classifyTurn = () => undefined, startBoundary, mainOnly = false, readHeader }) {
  requireThreadId(sessionId)
  if (agentId) requireQoderAgentId(agentId)
  let offset=0, pending=Buffer.alloc(0), identity, verified=false, leaf, dropped=0, busy, userTurn=0
  const nodes=new Map()
  // Only the bound Qoder main session needs to wake an idle review. Keep
  // identities outside the public history and independent of its 200-row view.
  const settled = host === 'qoder' && !agentId && !mainOnly ? new Map() : undefined
  // Keep only locators past the body cache. A branch shares its verified
  // prefix with its parent and indexes subsequent rows by absolute position.
  const positions = host === 'qoder' && !mainOnly ? new Map() : undefined
  const legacyTools = positions && new Map()
  let cursorGuard
  const reset=()=>{offset=startBoundary?.startOffset??0;pending=Buffer.alloc(0);verified=false;leaf=undefined;dropped=0;userTurn=0;nodes.clear();settled?.clear();positions?.clear();legacyTools?.clear()}
  reset()
  function indexEvent(event, rows, byteOffset) {
    const boundary = event.type === 'system' && event.subtype === 'compact_boundary'
      && event.parentUuid === null && !positions.has(event.uuid) && positions.get(event.logicalParentUuid)
    const parent = boundary || positions.get(event.parentUuid)
    const first = parent?.total ?? 0
    let branch = parent?.branch
    if (!branch || first !== branch.first + branch.anchors.length) {
      branch = { previous: branch, first, anchors: [] }
    }
    for (const { id, timestamp, role } of rows) {
      const anchor = { id, timestamp, eventUuid: event.uuid, byteOffset }
      if (role === 'tool') {
        // Older bindings only saved a tool ID, timestamp and sequence. If
        // two native events match, neither can safely claim that old binding.
        const key = JSON.stringify([id, timestamp, branch.first + branch.anchors.length + 1])
        const prior = legacyTools.get(key)
        if (prior) prior.ambiguous = anchor.ambiguous = true
        else legacyTools.set(key, anchor)
      }
      branch.anchors.push(anchor)
    }
    positions.set(event.uuid, { branch, total: first + rows.length,
      input: rows.find(row => row.role === 'user' && row.nativeTurn)?.nativeTurn ?? parent?.input,
      compacted: boundary ? { count: first } : parent?.compacted })
  }
  function anchorAt(position, seq) {
    if (!position || seq < 1 || seq > position.total) return
    let { branch } = position
    while (branch && seq <= branch.first) branch = branch.previous
    return branch?.anchors[seq - branch.first - 1]
  }
  const read=async(throughEnd)=>{
    let file
    try {
      file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
      const stat=await file.stat()
      if(!stat.isFile())throw new Error('Qoder transcript is not a regular file.')
      const current=`${stat.dev}:${stat.ino}`
      if(identity!==current || stat.size<offset){reset();identity=current}
      if(startBoundary){await verifyTranscriptBoundary(file,stat,startBoundary);if(cursorGuard)await verifyTranscriptBoundary(file,stat,cursorGuard);if(readHeader)await readHeader(file,{threadId:sessionId,projectRoot})}
      // For an artifact boundary, finish this one file snapshot in bounded
      // chunks. Do not follow later appends or re-project each partial chain.
      let bytesRead
      do {
        const buffer=Buffer.alloc(Math.min(2*1024*1024,Math.max(0,stat.size-offset)))
        bytesRead = (await file.read(buffer, 0, buffer.length, offset)).bytesRead
        offset+=bytesRead;pending=Buffer.concat([pending,buffer.subarray(0,bytesRead)])
        for(let end=pending.indexOf(10);end>=0;end=pending.indexOf(10)){
          if(end>8*1024*1024)throw new Error('Qoder record exceeds observer limit.')
          const byteOffset = offset - pending.length
          const line=pending.subarray(0,end).toString('utf8');pending=pending.subarray(end+1)
          if(!line.trim())continue
          const event=JSON.parse(line)
          if(!['active-leaf','user','assistant','system','attachment'].includes(event.type))continue
          if(event.sessionId!==sessionId)throw new Error('Qoder session identity mismatch.')
          if(event.type==='active-leaf'){leaf=event.leafUuid;continue}
          if(!event.uuid)continue
          if((event.agentId??undefined)!==(agentId??undefined))throw new Error('Qoder agent identity mismatch.')
          // A child can legitimately inherit a changed Bash cwd. Native task,
          // session and parent dispatch prove identity, not a fixed directory.
          if(!verified){
            if(!agentId)await verifyNativeWorkingDirectory(file,{host,sessionId,initialCwd:event.cwd,expectedCwd:projectRoot})
            verified=true
          }
          const toolResults=blocks(event).filter(b=>b.type==='tool_result')
          // Visibility follows the selected native parent chain, not message text.
          // Keep it on nodes across incremental reads and bounded ancestor eviction.
          const background = classifyTurn(event) ?? nodes.get(event.parentUuid)?.background ?? false
          const nativeTurn = event.type==='user' && !event.isMeta && !event.isCompactSummary && !toolResults.length && !background
            ? nodes.get(event.uuid)?.nativeTurn ?? ++userTurn : undefined
          // A Qoder answer map belongs to the whole event. Only the direct,
          // unique parent call may claim it. Never parse the tool-result prose.
          const eligible = host === 'qoder' && !agentId && !mainOnly && !background && !event.isMeta && !event.isApiErrorMessage
            && typeof event.uuid === 'string' && event.uuid.trim() && !nodes.has(event.uuid)
          const calls = eligible && event.type === 'assistant' ? blocks(event).filter(b => b.type === 'tool_use') : []
          const ask = calls.length === 1 && calls[0].name === 'AskUserQuestion' && typeof calls[0].id === 'string' && calls[0].id.trim()
            ? { id:calls[0].id, question:singleChoiceQuestion(calls[0].input) } : undefined
          const parent = nodes.get(event.parentUuid)?.ask
          const selected = eligible && event.type === 'user' && toolResults.length === 1 && parent
            && !event.toolUseResult?.agentId && parent.id === toolResults[0].tool_use_id
            && [undefined, false].includes(toolResults[0].is_error)
            ? qoderSelectedOption(parent.question, event.toolUseResult) : undefined
          const rows=rowsFor(event,label).map(row => background ? {...row, nativeBackground:true, activityEpoch:event.uuid} : row.role==='user' ? {...row,nativeTurn} : row)
          if (positions) indexEvent(event, rows, byteOffset)
          nodes.set(event.uuid,{id:event.uuid,parent:event.parentUuid, background, ask,
            userResult:eligible && event.type==='user',
            nativeTurn, rows, type:event.type, stop:event.message?.stop_reason,
            at:timestamp(event.timestamp), results:toolResults.map(b=>({
              id:b.tool_use_id, error:b.is_error, output:parent && parent.id === b.tool_use_id ? undefined : b.content,
              selected, answeredCall:selected ? parent : undefined,
              child:toolResults.length===1 && typeof event.toolUseResult?.agentId==='string'?event.toolUseResult.agentId:undefined}))})
          leaf=event.uuid
          if(nodes.size>2048){nodes.delete(nodes.keys().next().value);dropped++}
        }
        if(pending.length>8*1024*1024)throw new Error('Qoder record exceeds observer limit.')
      } while (throughEnd && bytesRead > 0 && offset < stat.size)
      const chain=[],seen=new Set();let cursor=leaf
      while(cursor && nodes.has(cursor) && !seen.has(cursor)){seen.add(cursor);const n=nodes.get(cursor);chain.unshift(n);cursor=n.parent}
      const selected=[...chain].reverse().find(n=>['user','assistant'].includes(n.type))
      let recordedStatus=!selected?'unknown':selected.type==='assistant'&&selected.stop==='end_turn'?'completed':'running'
      let parentToolUseId
      if(agentId && nativeTaskStatus){
        if(!taskPath)recordedStatus='unknown'
        else {
          const task=JSON.parse(await readRegular(taskPath,2*1024*1024))
          if(task.sessionId!==sessionId||task.agentId!==agentId||await realpath(task.transcriptPath)!==await realpath(path))throw new Error('Qoder task identity mismatch.')
          parentToolUseId = task.parentToolUseId
          recordedStatus=({running:'running',pending:'running',completed:'completed',failed:'failed',cancelled:'interrupted'})[task.status]??'unknown'
          // A resumed transcript must not inherit a prior task's terminal state.
          if(selected && millis(selected.at)>millis(task.updatedAt) && selected.stop!=='end_turn')recordedStatus='running'
        }
      }
      const catchingUp=offset<stat.size||pending.length>0
      const results = new Map(), ambiguous = new Set(), calls = new Map()
      settled?.clear()
      // A later real user turn on this same chain supersedes an abandoned
      // Ask. A tool result, compaction summary or a missing row cannot do so.
      const latestUser = !agentId ? chain.findLastIndex(node => node.nativeTurn && node.rows.length) : -1
      for (const [index, node] of chain.entries()) {
        for (const row of node.rows) if (row.role === 'tool') {
          if (calls.has(row.id)) ambiguous.add(row.id)
          calls.set(row.id, row.questions?.length ? row.activityEpoch : undefined)
          if (settled && !catchingUp && index < latestUser && row.questions?.length) settled.set(row.id, row.activityEpoch)
        }
        for (const result of node.results) {
          if (results.has(result.id) || (result.answeredCall && result.answeredCall !== nodes.get(node.parent)?.ask)) ambiguous.add(result.id)
          results.set(result.id, result)
          if (settled && !catchingUp && node.userResult && calls.get(result.id)) settled.set(result.id, calls.get(result.id))
        }
      }
      if (settled) for (const id of ambiguous) settled.delete(id)
      const rows=chain.flatMap(n=>n.rows).filter(r=>!mainOnly||r.role==='user'||r.mainReportOperation).map(r=>r.role==='tool'&&results.has(r.id)?{...r,status:results.get(r.id).error?'failed':'completed',
        ...(r.label === 'AskUserQuestion' ? {} : {toolDetails:{...r.toolDetails,...nativeToolDetails({output:results.get(r.id).output})}}),
        childRunIds:r.nativeAgentCall && results.get(r.id).child?[results.get(r.id).child]:[],
        targetRunIds:r.nativeAgentCall && results.get(r.id).child?[results.get(r.id).child]:(r.targetRunIds ?? [])}:r)
      // A remaining cursor means missing ancestry or a cycle in the active branch.
      const visible = rows.slice(-200).map(row => row.questions && row.status === 'completed' && !catchingUp && !cursor && !ambiguous.has(row.id)
        ? withSelectedOption(row, results.get(row.id)?.selected) : row)
      if(startBoundary)cursorGuard={identity:startBoundary.identity,startOffset:offset,anchor:await transcriptAnchor(file,offset)}
      const position = positions?.get(leaf), compacted = position?.compacted
      const log = {available:verified,source,threadId:agentId??sessionId,recordedStatus:catchingUp?'unknown':recordedStatus,
        catchingUp,activityEpoch:selected?.id,lastEventAt:selected?.at,rows:visible,
        omitted:compacted ? position.total-compacted.count-visible.length : dropped+Math.max(0,rows.length-200)}
      const input = position?.input ?? chain[latestUser]?.nativeTurn
      if (!agentId && offset === stat.size && input && verified) {
        // The selected branch's human message owns the turn. Each tool result
        // has its own UUID and must not split an in-progress group of Bundles.
        const last = chain.findLast(node => !node.background && (node.nativeTurn || node.type === 'assistant'))
        const running = last?.stop !== 'end_turn' && last?.rows[0]?.status !== 'failed'
        // Switching to an already recorded branch is not a new human reply.
        Object.defineProperty(log, 'reviewTurn', { value: { id: input, input, seen: userTurn, running } })
      }
      if (compacted) Object.defineProperty(log, 'compacted', { value: compacted })
      if (positions) Object.defineProperty(log, 'executionSource', { value: {
        identity: current, parentToolUseId, first: (position?.total ?? 0) - visible.length,
        anchorAt: seq => anchorAt(position, seq),
        incomplete: catchingUp,
      } })
      return log
    }catch(error){reset();identity=undefined;return {available:false,threadId:agentId??sessionId,recordedStatus:'unknown',rows:[],omitted:0,error:`原生日志暂不可读：${String(error.code??error.message).replaceAll('Qoder',label)}`}}
    finally{await file?.close()}
  }
  function snapshot(options) {
    const throughEnd = options?.throughEnd === true
    // Ordinary observers share work. An artifact or reply may have changed since an
    // in-flight read took its stat, so capture its size after that read.
    if (busy && !throughEnd) return busy
    const start = () => read(throughEnd)
    const current = (busy ? busy.then(start) : start()).finally(() => {
      if (busy === current) busy = undefined
    })
    busy = current
    return current
  }
  if (agentId || mainOnly) return { read: snapshot }
  return {
    read: snapshot,
    ...(settled ? { questionReleased: ({ id, activityEpoch }) => settled.has(id) && settled.get(id) === activityEpoch } : {}),
    readChanges: () => snapshot({ throughEnd: true }),
  }
}
