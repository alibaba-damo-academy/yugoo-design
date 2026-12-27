// Synthetic public Codex/Astra records only. Observe the same two public
// adapters as the server. No model, browser, user logs, or host connection.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCodexTranscript } from '../src/codex-transcript.mjs'
import { createContinuationObserver } from '../src/continuation-observer.mjs'

const thread = '00000000-0000-4000-8000-000000000001'
const foreign = '00000000-0000-4000-8000-000000000002'
const gate = { invocationId:'pages', skill:'page_design', routeId:'execute_plan', journalRevision:1,
  label:{ zh:'继续生成页面' }, aliases:{ zh:['生成全部页面'] } }
const tool = 'request_user_input_async', callId = 'ask-1'
const title = '接下来做什么？', proceed = gate.label.zh, adjust = '先调整'
const question = { title, options:[adjust, proceed, '稍后'] }
const selection = { questionItemId:JSON.stringify([tool, callId, 0]), question:title, answer:proceed }
const event = (type, fields = {}) => ({ type:'event_msg', payload:{ type, thread_id:thread, turn_id:'turn-1', ...fields } })
const response = (type, fields) => ({ type:'response_item', payload:{ type, ...fields } })
const ask = (questions = [question]) => response('function_call', { name:tool, call_id:callId, arguments:JSON.stringify({ questions }) })
const receipt = (accepted = true, id = callId) => response('function_call_output', { call_id:id, output:JSON.stringify({ accepted }) })
const wrap = answers => '<send_user_message_question_reply>' + JSON.stringify(answers) + '</send_user_message_question_reply>'
const reply = (answer = {}) => wrap([{ ...selection, ...answer }])
const input = (text = reply(), id = 'input-1') => response('message', {
  role:'user', id, content:[{ type:'input_text', text }] })
const display = (text = reply(), id = 'display-1') => event('item_completed', {
  item:{ type:'UserMessage', id, client_id:'client-1', content:[{ type:'text', text, text_elements:[] }] } })

async function fixture(t, pending = [gate]) {
  const root = await mkdtemp(join(tmpdir(), 'asynchronous-continuation-'))
  t.after(() => rm(root, { recursive:true, force:true }))
  const path = join(root, 'synthetic.jsonl')
  const transcript = createCodexTranscript({ path, projectRoot:root, threadId:thread })
  let time = 0
  const observe = createContinuationObserver({ now:() => time, idleMs:100 })
  const read = async (...records) => {
    if (records.length) await appendFile(path, records.map(record => JSON.stringify(record) + '\n').join(''))
    return (await observe({ transcript, thread, project:'fixture', pending }))?.continuationInChat
  }
  assert.equal(await read({ type:'session_meta', payload:{ id:thread, cwd:root } }, event('task_started')), undefined)
  return { read, expire:() => { time += 101 } }
}

test('async: acceptance is not an answer; both verbatim user records with distinct ids activate the matching gate', async t => {
  const { read } = await fixture(t)
  assert.equal(await read(ask()), undefined)
  assert.equal(await read(receipt()), undefined)
  assert.equal(await read(input()), undefined)
  assert.equal(await read(display()), gate.invocationId)
  assert.equal(await read(), gate.invocationId)
  assert.equal(await read(event('task_complete')), undefined)
})

test('async: a complete pair arriving between polls can select an exact option alias', async t => {
  const { read } = await fixture(t)
  const answer = gate.aliases.zh[0], text = reply({ answer })
  const call = ask([{ title, options:[answer, adjust] }])
  assert.equal(await read(call, receipt(), input(text), display(text)), gate.invocationId)
})

test('async: missing, rejected, failed or foreign receipts and single-layer replies do not count', async t => {
  const failed = receipt()
  failed.payload.is_error = true
  for (const records of [
    [input(), display()], [receipt(false), input(), display()], [failed, input(), display()],
    [receipt(true, 'other'), input(), display()], [receipt()], [receipt(), input()], [receipt(), display()],
    [receipt(), input(reply({ answer:adjust })), display()], [receipt(), input(), display(reply({ answer:adjust }))]
  ]) {
    const { read } = await fixture(t)
    assert.equal(await read(ask(), ...records), undefined)
  }
})

test('async: no fuzzy matching, free text, other question, malformed reply or ambiguous choice', async t => {
  for (const text of [
    reply({ answer:adjust }), reply({ answer:proceed + '，先等等' }), reply({ answer:[proceed] }),
    reply({ question:'另一题？' }), reply({ questionItemId:JSON.stringify([tool, 'other', 0]) }),
    reply({ questionItemId:JSON.stringify([tool, callId, 1]) }), reply({ questionItemId:'bad' }),
    reply({ questionItemId:JSON.stringify(['request_user_input', callId, 0]) }),
    wrap([selection, selection]), wrap([]), '引用：' + reply(), reply() + '，请再核对'
  ]) {
    const { read } = await fixture(t)
    assert.equal(await read(ask(), receipt(), input(text), display(text)), undefined, text)
  }
  for (const options of [[adjust, '返回'], [proceed, proceed]]) {
    const { read } = await fixture(t)
    assert.equal(await read(ask([{ title, options }]), receipt(), input(), display()), undefined)
  }
})

test('async: a multi-question prompt cannot be reduced to a single apparent approval', async t => {
  const other = { title:'是否更改标题？', options:['保留', '修改'] }
  const second = { questionItemId:JSON.stringify([tool, callId, 1]), question:other.title, answer:'保留' }
  for (const text of [reply(), wrap([selection, second])]) {
    const { read } = await fixture(t)
    assert.equal(await read(ask([question, other]), receipt(), input(text), display(text)), undefined)
  }
})

test('async: a new task or another thread cannot inherit an earlier prompt or partial reply', async t => {
  const next = event('task_started', { turn_id:'turn-2' })
  const other = display()
  other.payload.thread_id = foreign
  for (const records of [
    [next, input(), display()], [input(), next, display()], [input(), other],
    [event('turn_aborted'), next, input(), display()], [event('task_complete'), next, input(), display()]
  ]) {
    const { read } = await fixture(t)
    assert.equal(await read(ask(), receipt()), undefined)
    assert.equal(await read(...records), undefined)
  }
})

test('async: a new message id cannot replay an already observed answer', async t => {
  const { read, expire } = await fixture(t)
  assert.equal(await read(ask(), receipt(), input(), display()), gate.invocationId)
  expire()
  assert.equal(await read(), undefined)
  assert.equal(await read(input(reply(), 'input-2'), display(reply(), 'display-2')), undefined)
})

test('async: no current or uniquely matching descriptor means no visual acknowledgement', async t => {
  for (const pending of [[], [{ ...gate, label:{ zh:'继续调研' } }], [gate, { ...gate, invocationId:'other' }]]) {
    const { read } = await fixture(t, pending)
    assert.equal(await read(ask(), receipt(), input(), display()), undefined)
  }
})

test('async: an outstanding question cannot migrate to another invocation or revision with the same label', async t => {
  for (const seen of [true, false]) for (const edit of [{ invocationId:'replacement' }, { journalRevision:2 }]) {
    const pending = [gate]
    const { read } = await fixture(t, pending)
    if (seen) assert.equal(await read(ask(), receipt()), undefined)
    pending[0] = { ...gate, ...edit }
    assert.equal(await read(...(seen ? [] : [ask(), receipt()])), undefined)
    assert.equal(await read(input(), display()), undefined)
  }
})

test('async: a later removal cannot disambiguate the original question', async t => {
  const pending = [gate, { ...gate, skill:'other', invocationId:'other' }]
  const { read } = await fixture(t, pending)
  assert.equal(await read(ask(), receipt()), undefined)
  pending.pop()
  assert.equal(await read(), undefined)
  assert.equal(await read(input(), display()), undefined)
})

test('async: unrelated handoffs can change before, with or after the matching answer', async t => {
  for (const separateRead of [false, true]) {
    const pending = [gate]
    const { read } = await fixture(t, pending)
    assert.equal(await read(ask(), receipt()), undefined)
    pending.push({ skill:'other', invocationId:'other', label:{ zh:'继续调研' } })
    if (separateRead) assert.equal(await read(), undefined)
    assert.equal(await read(input(), display()), gate.invocationId)
    pending.pop()
    assert.equal(await read(), gate.invocationId)
    pending[0] = { ...gate, journalRevision:2 }
    assert.equal(await read(), undefined)
  }
})

test('async: terminal events, new prompts and repeated receipts revoke the related signal', async t => {
  const later = ask()
  later.payload.call_id = 'ask-2'
  const next = [event('task_complete'), event('task_started', { turn_id:'turn-2' })]
  for (const more of [next, [receipt(false)], [receipt()], [later]]) {
    const { read } = await fixture(t)
    assert.equal(await read(ask(), receipt(), input(), display()), gate.invocationId)
    assert.equal(await read(...more), undefined)
  }
  const { read } = await fixture(t)
  assert.equal(await read(ask(), receipt(), input(), display(), ...next), undefined)
})

test('async: only the unmodified public user event from this task can match', async t => {
  for (const change of [
    r => { r[0].payload.isMeta = true }, r => { r[0].payload.status = 'failed' },
    r => { r[1].payload.item.content[0].type = 'output_text' },
    r => { r[1].payload.turn_id = 'wrong' },
    r => { r[1].payload.item.content[0].text += ' ' },
  ]) {
    const { read } = await fixture(t)
    const records = [input(), display()]
    change(records)
    assert.equal(await read(ask(), receipt(), ...records), undefined)
  }
})

test('async: a previous prompt already present when a new gate appears cannot accept it', async t => {
  const pending = []
  const { read } = await fixture(t, pending)
  await read(ask(), receipt())
  pending.push(gate)
  assert.equal(await read(), undefined)
  assert.equal(await read(input(), display()), undefined)
})

test('async: conflicting task, delivery and reply fields cannot acknowledge', async t => {
  for (const change of [
    r => { r[0].payload.turn_id = 'other' }, r => { r[2].payload.turn_id = 'other' },
    r => { r[1].payload.output = JSON.stringify({ accepted:true, status:'failed' }) },
    r => { r[2] = input(reply({comment:'wait'})); r[3] = display(reply({comment:'wait'})) },
    r => { r[2].payload.id = null },
  ]) {
    const records = [ask(), receipt(), input(), display()]
    change(records)
    const { read } = await fixture(t)
    assert.equal(await read(...records), undefined)
  }
})
