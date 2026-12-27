import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'

for (const name of ['qoder', 'claude-code', 'qwenwork', 'codex', 'codex-desktop', 'workbuddy']) test(name + ' keeps automatic GRA out of the main conversation without a direct executor', async t => {
  const desktop = name === 'codex-desktop', host = desktop ? 'codex' : name
  const messages = []
  const serverOptions = { host, ...(desktop ? { codexDesktop: true, browserAccess: 'local' } : {}),
    connection: { host, threadId, ...(desktop ? { inputMode: 'desktop' } : {}),
      async send(text) { messages.push(text); return { accepted: true, threadId } },
      async sendEvent() { assert.fail('An automatic review must never enter the event transport') } } }
  const f = await fixture({ serverOptions })
  t.after(() => f.close())
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  await call('updateReviewPolicy', { policy: { mode: 'auto', autoMergeWindowMs: 0 } })
  const { commit } = await call('savePanel', { skill: 'smart_questions', state: { questions: {} }, eventId: 'save' })
  const status = await call('readWorkspace', { includeServices: true })
  assert.equal(status.hostCapabilities.automaticReviews, false)
  assert.equal(status.services.gra.dispatchAllowed, false)
  assert.deepEqual(messages, [])
  const sent = await call('sendPrompt', { text: '语构，保存并继续', requestId: 'continue', saved: [{ eventId: 'save', commit }] })
  assert.equal(sent.accepted, true)
  assert.equal(messages.length, 1)
  // Manual foreground review remains independent of live child availability.
  if (!status.hostCapabilities.backgroundReviews) {
    const manual = await call('recheckReviews', { requestId: 'human-' + name, profiles: ['alignment'], executionMode: 'foreground' })
    assert.equal(manual.requests.length, 1)
    assert.equal(messages.length, 1)
    return
  }
  const manual = await call('recheckReviews', { requestId: 'human-' + host, profiles: ['alignment'] })
  assert.equal(manual.requests.length, 1)
  assert.equal(manual.requests[0].dispatch, true)
  assert.equal(manual.requests[0].profile, 'alignment')
  assert.equal(messages.length, 1)
})
