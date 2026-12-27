import test from 'node:test'
import assert from 'node:assert/strict'
import { createContinuationObserver } from '../src/continuation-observer.mjs'
import { withSelectedOption } from '../src/native-questions.mjs'
import { requireNotificationAccepted } from '../src/notification-result.mjs'

const page = { skill: 'pages', invocationId: 'p', routeId: 'shared', journalRevision: 1,
  label: { zh: '继续生成页面', en: 'Generate' }, aliases: { zh: ['继续生成全部页面'], en: [] } }
const research = { ...page, skill: 'research', invocationId: 'r', label: { zh: '继续调研', en: 'Research' }, aliases: {} }
const question = (answer, id = 'q') => withSelectedOption({
  role:'tool', id, questions:[{}], status:'completed'
}, answer)
const user = (nativeTurn, text) => ({ role:'user', id:'u' + nativeTurn, nativeTurn, text })
function fixture(pending = [page]) {
  let time = 0
  const data = { available: true, threadId: 't', rows: [], recordedStatus: 'running' }
  const observe = createContinuationObserver({now:() => time, idleMs:100})
  const read = (extra = {}) => observe({
    project:'project', thread:'t', pending, transcript: { read:async () => data }, ...extra
  })
  return { data, tick() { time += 101 }, read, check: async extra => (await read(extra))?.continuationInChat }
}

test('a foreground reply is visible without treating free text as a continuation', async () => {
  const { data, read, tick } = fixture()
  data.rows.push(user(1, '语构，先看样页'))
  assert.equal(await read(), undefined)
  for (const text of ['语构，先不继续，只问一下交期。', '语构，样页可以了，请继续生成页面，完成刚才约定的总览跳转。']) {
    data.rows.push(user(data.rows.length + 1, text))
    data.recordedStatus = 'running'
    assert.deepEqual(await read(), { chatReplyPending:true })
    assert.deepEqual(await read(), { chatReplyPending:true })
    data.recordedStatus = 'completed'
    assert.equal(await read(), undefined)
  }
  data.recordedStatus = 'running'
  data.rows.push(user(4, '语构，换个角度讨论'))
  assert.deepEqual(await read(), { chatReplyPending:true })
  tick()
  assert.equal(await read(), undefined)
  data.backgroundActivity = true
  data.rows.push(user(5, '语构，稍后'))
  assert.equal(await read(), undefined)
  data.backgroundActivity = false
  data.rows.push(user(6, '继续生成页面'))
  assert.deepEqual(await read(), { continuationInChat:'p' })
})

test('only the current declared action hides its own bar, never unrelated chat, rejection, or background', async () => {
  const { data, check, tick } = fixture([page, research])
  data.rows.push(user(1, '继续生成页面'))
  assert.equal(await check(), undefined, 'initial history is not a new confirmation')
  for (const row of [user(2, '暂时别继续生成页面'), question('先修改'), question(undefined, 'skip'),
    { ...user(3, '继续生成页面'), nativeBackground:true }, { ...user(4, '继续生成页面'), nativeTurn:undefined }]) {
    data.rows.push(row)
    assert.equal(await check(), undefined)
  }
  data.rows.push(question('继续生成全部页面（推荐）', 'confirm'))
  assert.equal(await check(), 'p')
  assert.equal(await check(), 'p')
  tick()
  assert.equal(await check(), undefined)
  data.rows.push(user(5, 'Research'))
  assert.equal(await check(), 'r')
  data.rows.push(user(6, '运费多少？'))
  assert.equal(await check(), undefined)
  data.rows.push(user(7, 'Generate'))
  assert.equal(await check(), 'p')
  data.recordedStatus = 'interrupted'
  assert.equal(await check(), undefined)
  data.recordedStatus = 'running'
  assert.equal(await check(), undefined)
})

test('an edited or revoked answer with the same native ID stops the transient signal', async () => {
  const { data, check } = fixture()
  await check()
  data.rows.push(question('Generate'))
  assert.equal(await check(), 'p')
  data.rows[0] = question('Adjust')
  assert.equal(await check(), undefined)
  data.rows[0] = question('Generate')
  assert.equal(await check(), undefined)
})

test('branch, thread, project and invocation changes never adopt a previous answer', async () => {
  const { data, check } = fixture()
  data.rows = [user(1, 'Hello')]
  await check()
  data.rows = [user(2, 'Generate')]
  assert.equal(await check(), undefined)
  data.rows.push(user(3, 'Generate'))
  assert.equal(await check(), 'p')
  assert.equal(await check({ project: 'other' }), undefined)
  assert.equal(await check({ thread: 'other' }), undefined)
  await check()
  data.rows.push(user(4, 'Generate'))
  assert.equal(await check({ pending:[{...page,invocationId:'new'}] }), undefined)
  assert.equal(await check({pending:[]}), undefined)
})

test('ambiguous labels and unverified reads do not suppress an action', async () => {
  const { data, check } = fixture([page, {...page, invocationId:'other'}])
  await check()
  data.rows.push(user(1, 'Generate'))
  assert.equal(await check(), undefined)
  data.catchingUp = true
  assert.equal(await check(), undefined)
  assert.equal(await check({transcript:{read:async()=>{throw Error('disconnected')}}}), undefined)
})

test('retry is possible only on explicit non-submission', () => {
  for (const status of ['busy','denied','expired','held','unknown','unavailable']) {
    assert.throws(() => requireNotificationAccepted({accepted:false,status},'Qoder'),
      error => Boolean(error.notSubmitted) === ['busy','denied','expired'].includes(status))
  }
  assert.throws(() => requireNotificationAccepted({accepted:false,status:'unavailable',notSubmitted:true},'Codex'),
    error => error.notSubmitted === true)
})
