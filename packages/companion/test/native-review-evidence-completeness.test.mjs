import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture, threadId } from './fixture.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { DesignAdvisoryJournal } from '../../core/lib/index.js'

test('full input survives binding and a failed optional evidence write cannot reject or replay a typed result', async t => {
  const f = await fixture()
  t.after(() => f.close())
  const project = f.server.project
  await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'optional-source' })
  const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, desktopReviewAdapter: true })
  const request = await reviews.prepareReview({ profile: 'alignment', exactPublication: true })
  const { reviewId } = request
  const nativeRun = { runId: '00000000-0000-4000-8000-000000000096', parentRunId: threadId, transcriptPath: join(f.root, 'child.jsonl') }
  await reviews.bindReviewRun({ reviewId, nativeRun, nativeHistory: 'paginated' })
  const full = await reviews.readReview({ reviewId })
  assert.equal(full.nativeHistory, undefined)
  assert.deepEqual(full.nativeRun, nativeRun)
  for (const key of ['input', 'schema', 'prompt']) assert.deepEqual(full[key], request[key])
  const status = await reviews.readReview({ reviewId, view: 'status' })
  assert.equal(status.prompt, undefined)
  assert.deepEqual(status.pins, full.input.pins)
  const args = { action: 'read', project: project.project.metadata.id, checkpoint: request.revision.checkpoint,
    path: 'design_files/smart_questions/smart_questions.json' }
  const page = await project.readGit(args)
  reviews.captureSourcePage(reviewId, args, page)
  const write = t.mock.method(DesignAdvisoryJournal.prototype, 'recordEvidence', async () => { throw Error('optional journal unavailable') })
  const submit = () => reviews.submitReview({ reviewId, nativeRun, result: { schemaVersion: 1, questions: [] } })
  assert.equal((await submit()).status, 'completed')
  assert.equal((await submit()).status, 'completed')
  assert.equal(write.mock.callCount(), 1)
  assert.deepEqual((await reviews.readReview({ reviewId })).evidenceCapture,
    { status: 'unknown', reads: 0, error: 'optional journal unavailable' })
})
