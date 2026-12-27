import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, appendFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createQoderTranscript, createClaudeStyleTranscript } from '../src/qoder-transcript.mjs'
import { createCodexTranscript } from '../src/codex-transcript.mjs'
import { selectedQuestionOption } from '../src/native-questions.mjs'
import { createContinuationObserver } from '../src/continuation-observer.mjs'
import { partitionReviewConversation } from '../src/background-reviews.mjs'

const sessionId = '00000000-0000-4000-8000-000000000001'
const next = '继续生成全部页面（推荐）', edit = '先调整', secret = 'PRIVATE'
const question = () => ({ header:'选择', question:'下一步？', options:[next, edit, '稍后'].map(label => ({ label, description:'' })) })

async function fixture(t, host, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'native-selection-'))
  t.after(() => rm(root, { recursive:true, force:true }))
  const path = join(root, 'test.jsonl')
  const reader = host === 'codex' ? createCodexTranscript({ path, threadId:sessionId, projectRoot:root, ...options })
    : (host === 'qoder' ? createQoderTranscript : createClaudeStyleTranscript)({ path, sessionId, projectRoot:root, ...options })
  async function append(...events) {
    const lines = events.map(e => JSON.stringify(host === 'codex' ? e : { cwd:root, sessionId, ...e }) + '\n')
    await appendFile(path, lines.join(''))
  }
  if (host === 'codex') await append({ type:'session_meta', payload:{ id:sessionId, cwd:root } })
  const read = async (...events) => {
    if (events.length) await append(...events)
    const result = await reader.read()
    assert.equal(result.available, true, result.error)
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|selectedQuestionOption/)
    const { conversation } = partitionReviewConversation(result, [], {})
    for (const row of conversation.rows) assert.ok(!Object.hasOwn(row, selectedQuestionOption))
    return result.rows
  }
  read.transcript = reader
  return read
}

function noSelection(rows) {
  for (const row of rows) assert.ok(!Object.hasOwn(row, selectedQuestionOption))
}
function exactSelection(rows, label) {
  assert.equal(rows.length, 1)
  const [row] = rows
  assert.equal(row.role, 'tool')
  assert.equal(row.status, 'completed')
  assert.equal(row.toolDetails, undefined)
  assert.equal(row[selectedQuestionOption], label)
  assert.ok(!Object.hasOwn({ ...row }, selectedQuestionOption))
}

function qoder(label = next) {
  const q = question()
  const ask = { type:'tool_use', name:'AskUserQuestion', id:'ask', input:{ questions:[q] } }
  const result = { type:'tool_result', tool_use_id:'ask', content:secret }
  const reply = { questions:[{ ...structuredClone(q), multiSelect:false }], answers:{ [q.question]:label } }
  const call = { type:'assistant', uuid:'q', message:{ content:[ask] } }
  const output = { type:'user', uuid:'a', parentUuid:'q', message:{ content:[result] }, toolUseResult:reply }
  return { q, ask, call, output, reply, result }
}

test('Qoder uses the echoed single choice on the active leaf only, including a non-continuation answer', async t => {
  const read = await fixture(t, 'qoder')
  const { call, output } = qoder()
  noSelection(await read(call))
  exactSelection(await read(output), next)
  noSelection(await read({ type:'active-leaf', leafUuid:'q' }))
  exactSelection(await read({ ...qoder(edit).output, uuid:'b' }), edit)
  exactSelection(await read({ type:'active-leaf', leafUuid:'a' }), next)
  noSelection(await read({ ...output, uuid:'again', parentUuid:'a' }))
})

test('Qoder does not infer answers from prose, broken linkage, failure, duplicates or a changed echo', async t => {
  for (const change of [
    p => { delete p.output.toolUseResult; p.result.content = next },
    p => { p.result.tool_use_id = 'other' }, p => { p.output.parentUuid = 'missing' },
    p => { p.output.isMeta = true }, p => { p.result.is_error = true }, p => { p.reply.agentId = 'child' },
    p => { p.call.parentUuid = 'missing' }, p => { p.call.parentUuid = 'a' },
    p => { p.output.message.content.push(p.result) }, p => { p.call.message.content.push(p.ask) },
    p => { p.reply.questions[0].options.reverse() }, p => { p.reply.questions[0].options[0].description = 'changed' },
    p => { p.reply.questions[0].multiSelect = true }, p => { delete p.reply.questions[0].multiSelect },
    p => { p.reply.answers.other = next }, p => { p.reply.answers[p.q.question] = next + secret },
    p => { p.ask.input.questions.push({}) }, p => { p.reply.questions[0].question = 'other' },
    p => { p.q.options[1].label = p.reply.questions[0].options[1].label = next }
  ]) {
    const pair = qoder()
    change(pair)
    const read = await fixture(t, 'qoder')
    noSelection(await read(pair.call, pair.output))
  }
})

test('Qoder never claims a replaced parent, background call, or another host’s answer', async t => {
  const { call, output } = qoder()
  const read = await fixture(t, 'qoder')
  noSelection(await read(call, output, call, { type:'active-leaf', leafUuid:'a' }))
  for (const options of [{ host:'claude-code' }, { host:'qwenwork' }, { classifyTurn:() => true }, { mainOnly:true }]) {
    const shared = await fixture(t, 'shared', options)
    noSelection(await shared(call, output))
  }
})

function codex(label = next) {
  const q = { id:'next', ...question() }
  const input = { questions:[q] }, reply = { answers:{ next:{ answers:[label] } } }
  const call = { type:'response_item', payload:{ type:'function_call', name:'request_user_input', call_id:'ask', arguments:input } }
  const output = { type:'response_item', payload:{ type:'function_call_output', call_id:'ask', output:reply } }
  const completed = { type:'event_msg', payload:{ type:'item_completed', item:{ type:'DynamicToolCall', id:'ask',
    tool:'request_user_input', arguments:input, status:'completed', result:secret } } }
  return { call, output, completed, input, q, reply }
}

test('Codex uses exact call and question ids, retains selection through matching presentation and rejects replay', async t => {
  for (const label of [next, edit]) {
    const read = await fixture(t, 'codex')
    const { call, output, completed } = codex(label)
    if (label === edit) call.payload.name = 'functions.request_user_input'
    call.payload.arguments = JSON.stringify(call.payload.arguments)
    output.payload.output = JSON.stringify(output.payload.output)
    noSelection(await read(call))
    exactSelection(await read(output), label)
    exactSelection(await read(completed), label)
    noSelection(await read(output))
  }
})

test('Codex rejects guessed ids, free text, ambiguous answers, malformed questions and unsuccessful results', async t => {
  for (const change of [
    p => { p.output.payload.call_id = 'other' }, p => { p.output.payload.thread_id = 'other' },
    p => { p.output.payload.is_error = true }, p => { p.output.payload.status = 'cancelled' },
    p => { p.call.payload.status = 'failed' }, p => { p.call.payload.is_error = true },
    p => { p.output.payload.output = next }, p => { p.output.payload.output = secret },
    p => { p.reply.answers.next.answers = [next + secret] }, p => { p.reply.answers.next.answers = [next, edit] },
    p => { p.reply.answers.next.answers = [] }, p => { p.reply.answers.other = { answers:[next] } },
    p => { delete p.q.id; p.reply.answers = { 0:{ answers:[next] } } }, p => { p.q.id = 'other' },
    p => { p.input.questions.push({}) }, p => { p.q.options[1].label = next }, p => { p.q.multiSelect = true },
    p => { p.q.options[0].label = 'x'.repeat(501); p.reply.answers.next.answers = ['x'.repeat(500)] }
  ]) {
    const pair = codex()
    change(pair)
    const read = await fixture(t, 'codex')
    noSelection(await read(pair.call, pair.output))
  }
})

test('Codex completion alone, reordered or repeated calls, interruptions and a changed presentation do not select', async t => {
  const { call, output, completed } = codex()
  const changed = structuredClone(completed)
  changed.payload.item.arguments.questions[0].options.reverse()
  for (const events of [
    [call, completed], [output, call], [call, call, output], [call, output, changed],
    [call, { type:'event_msg', payload:{ type:'turn_aborted' } }, output],
    [call, { type:'event_msg', payload:{ type:'task_started' } }, output]
  ]) {
    const read = await fixture(t, 'codex')
    noSelection(await read(...events))
  }
})

for (const host of ['qoder', 'codex']) test(host + ' keeps an outstanding choice with its original continuation', async t => {
  const page = { skill:'pages', invocationId:'original', routeId:'resume', journalRevision:1,
    label:{ zh:'继续生成全部页面' } }
  for (const seen of [true, false]) for (const change of [{ invocationId:'another' }, { journalRevision:2 }, {}]) {
    const read = await fixture(t, host)
    const observe = createContinuationObserver()
    const check = async item => (await observe({ thread:sessionId, project:'test', pending:[item], transcript:read.transcript }))?.continuationInChat
    const { call, output, completed } = host === 'qoder' ? qoder() : codex()
    if (host === 'codex') await read({ type:'event_msg', payload:{ type:'task_started' } })
    else if (!seen) {
      await read({ type:'user', uuid:'start', message:{ content:'语构，先看样页' } })
      call.parentUuid = 'start'
    }
    if (seen) await read(call)
    assert.equal(await check(page), undefined)
    const current = { ...page, ...change }
    if (!seen) await read(call)
    assert.equal(await check(current), undefined)
    await read(output, ...(completed ? [completed] : []))
    assert.equal(await check(current), Object.keys(change).length ? undefined : page.invocationId)
  }
})

// Original adapter regressions: completing a question with “先调整” is activity
// but must not suppress the pending action. Only a fresh matching choice may.
for (const host of ['qoder', 'codex']) test(host + ' hands only a new matching selection to the continuation observer', async t => {
  const pending = [{ skill:'page_design', invocationId:'pages', routeId:'execute_plan', journalRevision:1, label:{ zh:'继续生成页面' }, aliases:{ zh:['继续生成全部页面'] } }]
  for (const answer of [next, edit, next + secret]) {
    const read = await fixture(t, host)
    const observe = createContinuationObserver()
    const check = async () => {
      const feedback = await observe({ thread:sessionId, project:'test', pending, transcript:read.transcript })
      assert.equal(feedback?.chatReplyPending, undefined, 'a native answer is not free text')
      return feedback?.continuationInChat
    }
    const { call, output } = host === 'qoder' ? qoder(answer) : codex(answer)
    if (host === 'codex') await read({ type:'event_msg', payload:{ type:'task_started' } })
    await read(call)
    assert.equal(await check(), undefined)
    await read(output)
    assert.equal(await check(), answer === next ? 'pages' : undefined)
    assert.equal(await check(), answer === next ? 'pages' : undefined)
    if (host === 'qoder') await read({ ...qoder(edit).output, uuid:'changed' })
    else await read({ type:'event_msg', payload:{ type:'task_complete' } })
    assert.equal(await check(), undefined)
  }
})
