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
  try {
    await server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'initial' })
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
    f.failNotification(true)
    const failed = await call('decideAdvisory', { advisoryId: acceptedId, decision: 'accepted' })
    assert.equal(failed.notification, 'failed')
    assert.ok(failed.acceptanceReceiptId, 'notification failure does not undo durable acceptance')
    await call('decideAdvisory', { advisoryId: rejectedId, decision: 'rejected' })
    await call('decideAdvisory', { advisoryId: deferredId, decision: 'deferred' })
    await server.close()
    server = await startCompanion(f.options)
    const beforeReplay = await call('listAdvisories', {})
    assert.equal(beforeReplay.length, 5)
    assert.equal(beforeReplay.find(entry => entry.advisory.id === deferredId).status, 'deferred')
    assert.deepEqual(await call('submitReview', submission), outcome)
    assert.deepEqual(await call('listAdvisories', {}), beforeReplay, 'same-run recovery cannot resurrect handled matters')
    const restored = await call('readReviewAction', { advisoryId: acceptedId })
    assert.equal(restored.entry.acceptanceReceiptId, failed.acceptanceReceiptId)
    assert.equal(restored.entry.status, 'accepted')
    f.failNotification(false)
    const retry = await call('decideAdvisory', { advisoryId: acceptedId, decision: 'accepted' })
    assert.equal(retry.notification, 'sent')
    assert.equal(retry.acceptanceReceiptId, failed.acceptanceReceiptId)
    await call('decideAdvisory', { advisoryId: acceptedId, decision: 'accepted' })
    assert.equal(f.messages.length, 1, 'explicit recovery sends once without repeating the human decision')
    const modified = structuredClone(submission)
    modified.result.questions[0].question = 'A different decision'
    await assert.rejects(call('submitReview', modified), /different|conflict|already/i)
    assert.deepEqual(await call('listAdvisories', {}), beforeReplay)
  } finally {
    await server.close()
    await f.close()
  }
})
