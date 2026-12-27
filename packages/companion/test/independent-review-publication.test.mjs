// Real Companion API and project journal; synthetic reviewer identity/transport.
// This verifies persistence and recovery, not native model execution or quality.
import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { startCompanion } from '../src/server.mjs'
import { advisoryPublicationOutcome } from '../src/reviews.mjs'

test('the publication receipt distinguishes historical findings, duplicate suppression and empty results', () => {
  const review = { id: 'pass', advisories: [{ id: 'old' }] }
  const snapshot = { advisories: [], advisoryPublications: [
    { id: 'other', historicalOnlyIds: ['unrelated'] }, { id: 'pass', historicalOnlyIds: ['old'] },
  ] }
  const empty = { reviewId: 'run', status: 'completed', advisoryIds: [] }
  assert.deepEqual(advisoryPublicationOutcome('run', review, snapshot), { ...empty, historicalOnlyIds: ['old'] })
  const current = { id: 'current' }
  assert.deepEqual(advisoryPublicationOutcome('run', { ...review, advisories: [...review.advisories, current] },
    { ...snapshot, advisories: [{ publicationId: review.id, advisory: current }] }),
    { ...empty, historicalOnlyIds: ['old'], advisoryIds: ['current'], advisoryId: 'current' })
  const legacy = { advisories: [] }
  assert.deepEqual(advisoryPublicationOutcome('run', review, legacy), { ...empty, duplicateSuppressed: true })
  assert.deepEqual(advisoryPublicationOutcome('run', { ...review, advisories: [] }, legacy), empty)
})

test('one review publishes all independent matters and replay preserves separate decisions after restart', async () => {
  const f = await fixture({ withTranscript: true })
  let server = f.server
  const call = (method, params) => callCompanion(server.connectionPath, { method, params })
  const retries = async () => {
    const view = await call('readWorkspace', { presentationOnly: true, includeConversation: false, panelOnly: true })
    assert.equal(view.reviewStatusError, undefined)
    return view.retryableAcceptances ?? []
  }
  try {
    const { commit } = await server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'initial' })
    const continuation = { text: 'Resume my saved edit', requestId: 'save-only', saved: [{ eventId: 'initial', commit }] }
    const task = await call('prepareReview', { profile: 'alignment' })
    const nativeRun = { runId: '00000000-0000-4000-8000-000000000071', parentRunId: threadId, transcriptPath: join(f.root, 'reviewer.jsonl') }
    await writeFile(nativeRun.transcriptPath, JSON.stringify({ type: 'session_meta', payload: {
      id: nativeRun.runId, cwd: f.options.projectRoot,
      source: { subagent: { thread_spawn: { parent_thread_id: threadId } } },
    } }) + '\n')
    await call('bindReviewRun', { reviewId: task.reviewId, nativeRun })
    const result = { schemaVersion: 1, questions: Array.from({ length: 7 }, (_, index) => ({
      id: `question-${index}`, title: `Independent choice ${index}`, facets: ['smart_questions'],
      question: `Who confirms choice ${index}?`, rationale: 'The design needs this independent decision.',
    })) }
    const submission = { reviewId: task.reviewId, nativeRun, result }
    const outcome = await call('submitReview', submission)
    assert.equal(outcome.status, 'completed')
    assert.equal(outcome.advisoryIds.length, 7)
    const initial = await call('listAdvisories', {})
    assert.equal(initial.length, 7, 'the default threshold of five never truncates saved suggestions')
    assert.ok(initial.every(entry => entry.status === 'pending' && entry.advisory.items.length === 1))
    assert.equal(new Set(initial.map(entry => entry.publicationId)).size, 1)
    const [acceptedId, rejectedId, deferredId] = outcome.advisoryIds
    const original = initial.find(entry => entry.advisory.id === acceptedId).advisory
    assert.deepEqual(await retries(), [])
    f.failNotification(true)
    await assert.rejects(server.project.sendPrompt(continuation), /disconnected/)
    const savedStatus = async () => (await server.project.readWorkspace()).savedContinuations.find(item => item.eventId === 'initial').status
    assert.equal(await savedStatus(), 'not_submitted')
    const failed = await call('decideAdvisory', { advisoryId: acceptedId, decision: 'accepted' })
    assert.equal(failed.notification, 'failed')
    assert.ok(failed.acceptanceReceiptId, 'notification failure does not undo durable acceptance')
    const recovery = await retries()
    assert.equal(recovery.length, 1)
    assert.equal(recovery[0].id, acceptedId)
    assert.equal(recovery[0].acceptanceReceiptId, failed.acceptanceReceiptId)
    assert.equal(recovery[0].status, 'accepted')
    assert.deepEqual(recovery[0].items, original.items)
    await call('decideAdvisory', { advisoryId: rejectedId, decision: 'rejected' })
    await call('decideAdvisory', { advisoryId: deferredId, decision: 'deferred' })
    await server.close()
    f.failNotification(false)
    const other = '00000000-0000-4000-8000-000000000072'
    server = await startCompanion({ ...f.options, threadId: other, transcriptPath: undefined,
      connection: { ...f.options.connection, threadId: other } })
    assert.equal((await call('readReviewAction', { advisoryId: acceptedId })).entry.acceptanceReceiptId, failed.acceptanceReceiptId)
    assert.deepEqual(await retries(), [], 'another conversation sees the project decision but cannot retry its notification')
    assert.equal((await call('decideAdvisory', { advisoryId: acceptedId, decision: 'accepted' })).delivery, 'unknown')
    assert.equal(f.messages.length, 0, 'a stale accept in another conversation must not redirect the notice')
    await server.close()
    server = await startCompanion(f.options)
    assert.deepEqual(await retries(), recovery, 'the original conversation can recover the same notification after restart')
    assert.equal(f.messages.length, 0, 'reopening never sends a notification')
    const beforeReplay = await call('listAdvisories', {})
    assert.equal(beforeReplay.length, 5)
    assert.ok(!beforeReplay.some(entry => entry.advisory.id === acceptedId), 'recovery does not reopen the accepted suggestion')
    assert.equal(beforeReplay.find(entry => entry.advisory.id === deferredId).status, 'deferred')
    assert.deepEqual(await call('submitReview', submission), outcome)
    assert.deepEqual(await call('listAdvisories', {}), beforeReplay, 'same-run recovery cannot resurrect handled matters')
    const restored = await call('readReviewAction', { advisoryId: acceptedId })
    assert.equal(restored.entry.acceptanceReceiptId, failed.acceptanceReceiptId)
    assert.equal(restored.entry.status, 'accepted')
    const retry = await call('decideAdvisory', { advisoryId: acceptedId, decision: 'accepted' })
    assert.equal(retry.notification, 'sent')
    assert.equal(retry.acceptanceReceiptId, failed.acceptanceReceiptId)
    assert.deepEqual(await retries(), [], 'acknowledged notifications are no longer retryable')
    await call('decideAdvisory', { advisoryId: acceptedId, decision: 'accepted' })
    assert.equal(f.messages.length, 1, 'explicit recovery sends once without repeating the human decision')
    assert.ok(f.messages[0].includes(failed.acceptanceReceiptId))
    assert.equal(await savedStatus(), 'not_submitted', 'accepting advice must not deliver an unrelated saved edit')
    assert.doesNotMatch(f.messages[0], /<panel_save_context>/)
    await server.project.sendPrompt(continuation)
    await server.project.sendPrompt(continuation)
    assert.equal(f.messages.length, 2, 'only the explicit save retry delivers the edit, once')
    assert.match(f.messages[1], /<panel_save_context>/)
    assert.ok(f.messages[1].includes(commit))
    const modified = structuredClone(submission)
    modified.result.questions[0].question = 'A different decision'
    await assert.rejects(call('submitReview', modified), /different|conflict|already/i)
    assert.deepEqual(await call('listAdvisories', {}), beforeReplay)
    const uncertain = { advisoryId: outcome.advisoryIds[3], decision: 'accepted' }
    const attempts = []
    await server.close()
    f.options.connection.send = async (_, meta) => {
      attempts.push(meta.requestId)
      return { accepted: false, status: 'unknown' }
    }
    server = await startCompanion(f.options)
    const lost = await call('decideAdvisory', uncertain)
    assert.equal(lost.notification, 'failed')
    assert.equal(lost.delivery, 'unknown')
    assert.deepEqual(await retries(), [], 'a missing acknowledgment is not a refusal')
    await server.close()
    server = await startCompanion(f.options)
    assert.deepEqual(await retries(), [], 'neither acknowledged nor uncertain delivery can be retried after restart')
    assert.equal((await call('decideAdvisory', uncertain)).delivery, 'unknown')
    assert.deepEqual(attempts, [lost.acceptanceReceiptId])
  } finally {
    await server.close()
    await f.close()
  }
})
