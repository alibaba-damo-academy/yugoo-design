import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'

for (const host of ['codex', 'claude-code', 'qoder']) test(`${host} ordinary input exposes delivery separately and retains only concise bound context`, async () => {
  let consumed = false
  const sent = []
  const connection = { host, threadId, async send(text) {
    sent.push(text)
    return { accepted: true, status: host === 'codex' ? 'queued' : 'hook_received', ...(host === 'codex' ? { clientUserMessageId: 'exact-client' } : {}) }
  }, ...(host === 'codex' ? { async readMessageDeliveries(records) { return records.map(record => ({ id: record.id, consumption: consumed ? 'consumed' : 'pending' })) } } : {}) }
  const f = await fixture({ serverOptions: { host, connection } })
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  try {
    await call('sendPrompt', { text: 'Did you receive my QA question?', saved: [] })
    let view = await call('readConversation', {})
    assert.equal(view.conversation.messageDeliveries.length, 1)
    assert.equal(view.conversation.messageDeliveries[0].text, 'Did you receive my QA question?')
    assert.equal(view.conversation.messageDeliveries[0].submission, host === 'codex' ? 'queued' : 'hook_received')
    assert.equal(view.conversation.messageDeliveries[0].consumption, host === 'codex' ? 'pending' : 'unconfirmed')
    assert.equal(sent.length, 1)
    assert.ok(sent[0].length < 800)
    assert.ok(sent[0].includes(f.server.connectionPath))
    assert.ok(sent[0].includes(f.options.projectRoot + '/design_files'))
    assert.match(sent[0], /Kit: .*; Access: writable/)
    assert.match(sent[0], /Bundle mode, saved files, U\/S\/T and GRA/)
    assert.match(sent[0], /Automatic GRA must not block foreground work/)
    assert.match(sent[0], /synchronous GRA requires the user's informed choice/)
    assert.ok(!sent[0].includes(f.server.token))
    assert.doesNotMatch(sent[0], /Producer\/Worker|turn off automatic GRA|temporary-status-request|Read the current Design Files/)
    if (host === 'codex') {
      consumed = true
      view = await call('readConversation', {})
      assert.equal(view.conversation.messageDeliveries[0].consumption, 'consumed')
      assert.equal(sent.length, 1, 'readback cannot submit another message')
    }
  } finally { await f.close() }
})
