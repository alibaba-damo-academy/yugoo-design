import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { createCodexDesktopRelay } from '../src/codex-desktop-relay.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { startCompanion } from '../src/server.mjs'

test('desktop restart, ready and wake leave old review references out of the user relay', async t => {
  let now = 0, server
  const sent = [], events = []
  const desktop = () => {
    const relay = createCodexDesktopRelay(threadId, { now: () => now, leaseMs: 20, waitMs: 5 })
    const connection = {
      ...relay,
      send(text) { sent.push(text); return relay.send(text) },
      sendEvent(text) { events.push(text); return relay.sendEvent(text) },
    }
    return { codexDesktop: true, browserAccess: 'local', connection,
      connectCodexHistory: async () => { throw Error('No history service') } }
  }
  const f = await fixture({ smartQuestionsMode: 'main', withTranscript: true, serverOptions: desktop() })
  server = f.server
  t.after(async () => { await server.close(); await f.close() })
  const call = (method, params) => callCompanion(server.connectionPath, { method, params })
  await call('updateReviewPolicy', { policy: { mode: 'auto', autoMergeWindowMs: 0 } })
  const eventId = 'before-ready'
  const { commit } = await call('savePanel', { skill: 'smart_questions', state: { questions: {} }, eventId })

  // Simulate an older installation that prepared three reviews while offline.
  // Their source pins must survive the upgrade without starting a main turn.
  const reviews = createCompanionReviews({ project: server.project, stateRoot: f.options.stateRoot, threadId })
  const target = { checkpoint: commit, revision: await reviews.publishedRevision(commit),
    context: '', exactPublication: true, dispatchSource: 'automatic-publication' }
  const { requests } = await reviews.preparePublicationReviews(target)
  assert.equal(requests.length, 3)
  await reviews.publicationQueue((_queue, state) => {
    state.nativeDelivery = { checkpoint: commit, target, status: 'prepared-unavailable', requests }
  })
  await server.close()
  server = await startCompanion({ ...f.options, ...desktop() })
  const instance = randomUUID()
  let generation
  const bridge = (operation, params) => call('desktopBridge', { operation, instance, generation, ...params })
  const connect = async () => { generation = (await bridge('ready', { threadId })).generation }
  await connect()
  assert.equal((await bridge('next')).message, null)
  now += 21
  assert.equal((await bridge('next')).message, null)
  await bridge('stop')
  await connect()
  const workspace = await call('readWorkspace', { includeServices: true })
  assert.equal(workspace.hostCapabilities.automaticReviews, false)
  assert.equal((await call('mainContext')).preparedReviews, undefined)
  for (const { reviewId } of requests) {
    const request = await call('readReview', { reviewId })
    assert.equal(request.revision.checkpoint, commit)
    assert.equal(request.status, 'prepared')
    assert.ok(!request.nativeRun)
  }
  assert.deepEqual(events, [])
  assert.deepEqual(sent, [])

  const text = 'Continue from the saved design'
  const continuation = call('sendPrompt', { text, requestId: 'after-ready', saved: [{ eventId, commit }] })
  let message
  await t.waitFor(async () => {
    message = (await bridge('next')).message
    assert.ok(message)
  }, { timeout: 15000 })
  assert.ok(message.text.includes(text))
  for (const { reviewId } of requests) assert.ok(!message.text.includes(reviewId))
  await bridge('settle', { messageId: message.id, receipt: { accepted: true, status: 'submitted_unverified', threadId } })
  assert.equal((await continuation).messageId, message.id)
  assert.equal((await bridge('next')).message, null)
  assert.deepEqual(events, [])
  assert.deepEqual(sent, [message.text])
})

test('a claimed review and a waiting foreground call cannot cross into a new admission', async t => {
  let now = 0
  const relay = createCodexDesktopRelay(threadId, { now: () => now, leaseMs: 20, waitMs: 1 })
  t.after(() => relay.close())
  const instance = randomUUID()
  const ready = () => relay.desktopBridge({ operation: 'ready', instance, threadId })
  const old = await ready()
  const claimed = assert.rejects(relay.sendEvent('review'), e => e.delivery === 'unknown')
  assert.equal((await relay.desktopBridge({ operation: 'next', instance, generation: old.generation })).message.text, 'review')
  const waiting = assert.rejects(relay.send('foreground'), e => e.notSubmitted === true && /UNAVAILABLE/.test(e.message))
  await assert.rejects(relay.send('another foreground'), /BUSY/)
  await assert.rejects(relay.sendEvent('another review'), /BUSY/)
  now = 21
  const fresh = await ready()
  await Promise.all([claimed, waiting])
  assert.equal((await relay.desktopBridge({ operation: 'next', instance, generation: fresh.generation })).message, null)
})

test('a heartbeat cannot revive a foreground call waiting on an expired lease', async t => {
  let now = 0
  const relay = createCodexDesktopRelay(threadId, { now: () => now, leaseMs: 20, waitMs: 1 })
  t.after(() => relay.close())
  const instance = randomUUID()
  const { generation } = await relay.desktopBridge({ operation: 'ready', instance, threadId })
  const review = assert.rejects(relay.sendEvent('old review'), e => e.notSubmitted === true)
  const input = relay.send('old input').catch(error => error)
  now = 21
  const { message } = await relay.desktopBridge({ operation: 'next', instance, generation })
  assert.equal(message, null)
  assert.equal((await relay.desktopBridge({ operation: 'next', instance, generation })).message, null)
  await review
  assert.equal((await input).notSubmitted, true)
})

test('only a fresh binding or a real lease recovery signals availability', async t => {
  let now = 0, signals = 0
  const relay = createCodexDesktopRelay(threadId, { now: () => now, leaseMs: 20, waitMs: 1 })
  t.after(() => relay.close())
  const instance = randomUUID()
  const call = params => relay.desktopBridge({ instance, ...params }, () => { signals++ })
  const { generation } = await call({ operation: 'ready', threadId })
  const next = () => call({ operation: 'next', generation })
  await next()
  assert.equal(signals, 1)
  const pending = next()
  now += 21
  await pending
  await next()
  assert.equal(signals, 2, 'expiry inside the long poll is observed once')
  now += 21
  await assert.rejects(call({ operation: 'next', generation: randomUUID() }), /UNAVAILABLE/)
  assert.equal(signals, 2)
  await next()
  assert.equal(signals, 3)
})
