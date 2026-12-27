import assert from 'node:assert/strict'
import test from 'node:test'
import { createMessageDelivery, messagePreview } from '../src/message-delivery.mjs'
import { createCodexConnection } from '../src/codex-connection.mjs'

test('send progress, queue acceptance and native consumption are separate projections', async () => {
  let complete, consumed = false, sends = 0
  const delivery = createMessageDelivery({
    send: async (_text, { requestId }) => { sends++; await new Promise(resolve => { complete = resolve }); return { accepted: true, status: 'queued', clientUserMessageId: requestId } },
    readMessageDeliveries: async records => records.map(record => ({ id: record.id, consumption: consumed ? 'consumed' : 'pending', ...(consumed ? { evidence: { turnId: 'native-turn', itemId: 'native-user' } } : {}) })),
  })
  const sending = delivery.connection.send('native context plus body', { messageText: 'My design question' })
  assert.equal((await delivery.read())[0].submission, 'sending')
  complete(); await sending
  assert.equal((await delivery.read())[0].consumption, 'pending')
  consumed = true
  assert.equal((await delivery.read())[0].consumption, 'consumed')
  assert.equal(sends, 1, 'observation never submits or repeats input')
})

for (const host of ['claude-code', 'qoder']) test(`${host} Hook reception is visible without claiming model consumption`, async () => {
  const delivery = createMessageDelivery({ host, send: async () => ({ accepted: true, status: 'hook_received' }) })
  await delivery.connection.send('context', { messageText: 'Question' })
  assert.deepEqual((await delivery.read()).map(({ submission, consumption }) => ({ submission, consumption })), [{ submission: 'hook_received', consumption: 'unconfirmed' }])
})

test('uncertain delivery and observation failure do not replay or invent an unsent result', async () => {
  let sends = 0
  const delivery = createMessageDelivery({ send: async () => { sends++; throw Object.assign(Error('connection closed'), { clientUserMessageId: 'client-id' }) }, readMessageDeliveries: async () => { throw Error('read unavailable') } })
  await assert.rejects(delivery.connection.send('body', { messageText: 'Question' }), /connection closed/)
  const [record] = await delivery.read()
  assert.equal(record.id, 'client-id'); assert.equal(record.submission, 'unknown'); assert.equal(record.consumption, 'unconfirmed'); assert.equal(sends, 1)
})

test('background messages are not turned into user composer receipts', async () => {
  const delivery = createMessageDelivery({ send: async () => ({ accepted: true, status: 'queued' }) })
  await delivery.connection.send('background review event')
  assert.deepEqual(await delivery.read(), [])
})

test('display preview removes only the recognized Companion envelope', () => {
  assert.equal(messagePreview('<yugoo-context>\nProject: Example\n</yugoo-context>\n\nFirst paragraph\n\nSecond paragraph'), 'First paragraph\n\nSecond paragraph')
  assert.equal(messagePreview('User context\n\nSecond paragraph'), 'User context\n\nSecond paragraph')
})

test('Codex queue disappearance and unrelated user item cannot prove consumption', async () => {
  const threadId = '00000000-0000-4000-8000-000000000001'
  const clientId = '00000000-0000-4000-8000-000000000002'
  let matching = false
  const calls = []
  const connection = createCodexConnection(threadId, async () => ({
    notify() {}, close() {}, async request(method) {
      calls.push(method)
      if (method === 'initialize') return {}
      if (method === 'thread/queue/list') return { data: [], nextCursor: null }
      if (method === 'thread/turns/list') return { data: [{ id: 'actual-turn', startedAt: Date.now() / 1000, items: [{ type: 'userMessage', id: clientId, clientId: matching ? clientId : 'another-client' }] }], nextCursor: null }
      throw Error(`Unexpected mutation ${method}`)
    },
  }))
  try {
    const records = [{ id: clientId, createdAt: new Date().toISOString(), receipt: { clientUserMessageId: clientId } }]
    assert.equal((await connection.readMessageDeliveries(records))[0].consumption, 'unconfirmed', 'even item.id equality is insufficient')
    matching = true
    assert.deepEqual((await connection.readMessageDeliveries(records))[0], { id: clientId, consumption: 'consumed', evidence: { turnId: 'actual-turn', itemId: clientId } })
    assert.ok(calls.every(method => ['initialize', 'thread/queue/list', 'thread/turns/list'].includes(method)))
  } finally { await connection.close() }
})

test('Codex native queue is paged and exposes pending input after a browser reconnect', async () => {
  let page = 0
  const connection = createCodexConnection('00000000-0000-4000-8000-000000000001', async () => ({
    notify() {}, close() {}, async request(method, params) {
      if (method === 'initialize') return {}
      assert.equal(method, 'thread/queue/list')
      page++
      if (!params.cursor) return { data: [], nextCursor: 'next' }
      return { data: [{ id: 'native-queue', clientUserMessageId: 'native-client', input: [{ type: 'text', text: 'Still waiting' }] }], nextCursor: null }
    },
  }))
  try {
    const delivery = createMessageDelivery(connection)
    const [record] = await delivery.read()
    assert.equal(page, 2); assert.equal(record.id, 'native-client'); assert.equal(record.submission, 'queued'); assert.equal(record.consumption, 'pending')
  } finally { await connection.close() }
})

test('restored queue receipts without timestamps find exact consumption beyond the first turns page', async () => {
  let queued = true, matching = false
  const cursors = []
  const connection = createCodexConnection('00000000-0000-4000-8000-000000000001', async () => ({
    notify() {}, close() {}, async request(method, params) {
      if (method === 'initialize') return {}
      if (method === 'thread/queue/list') return { data: queued ? [{ id: 'native-queue', clientUserMessageId: 'restored-client', input: [{ type: 'text', text: 'Restored question' }] }] : [], nextCursor: null }
      assert.equal(method, 'thread/turns/list')
      cursors.push(params.cursor ?? 'first')
      return params.cursor
        ? { data: [{ id: 'older-turn', startedAt: 1, items: [{ type: 'userMessage', id: 'restored-client', clientId: matching ? 'restored-client' : 'other' }] }], nextCursor: null }
        : { data: [{ id: 'newer-turn', startedAt: 2, items: [] }], nextCursor: 'older' }
    },
  }))
  try {
    const delivery = createMessageDelivery(connection)
    const [restored] = await delivery.read()
    assert.equal(restored.createdAt, undefined, 'native queue does not provide a creation timestamp')
    queued = false
    assert.equal((await delivery.read())[0].consumption, 'unconfirmed', 'disappearance and item.id do not prove consumption')
    matching = true
    const [consumed] = await delivery.read()
    assert.equal(consumed.consumption, 'consumed')
    assert.deepEqual(consumed.evidence, { turnId: 'older-turn', itemId: 'restored-client' })
    assert.deepEqual(cursors, ['first', 'older', 'first', 'older'])
  } finally { await connection.close() }
})
