import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, open, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture } from './fixture.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { callCompanion } from '../src/connection-file.mjs'

async function until(read, predicate) {
  for (let i = 0; i < 100; i++) {
    const value = await read()
    if (predicate(value)) return value
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw Error('Workspace verification did not settle.')
}

test('Companion first paint is independent of cold media hashing; exact reviews and explicit recovery remain separate', async t => {
  const f = await fixture(); t.after(() => f.close())
  const project = f.server.project, store = project.store
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'initial-media-fixture' })
  const context = await call('mainContext')
  await call('reportMainClarity', { input: context.input, summary: 'Saved assessment before media changes',
    u: { score: 82, evidence: 'Confirmed audience' }, s: { score: 70, evidence: 'Saved structure' },
    t: { score: 65, evidence: 'Existing test evidence' } })
  const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId: f.options.threadId })
  // This assertion needs a live-worktree review. Manual reviews are pinned
  // to the published files, independent of later unsaved media.
  const { reviewId } = await reviews.prepareReview({ profile: 'grounding' })
  const nativeRun = { runId: '00000000-0000-4000-8000-000000000061', parentRunId: f.options.threadId,
    transcriptPath: join(f.root, 'live-review.jsonl') }
  await reviews.bindReviewRun({ reviewId, nativeRun })
  const savedReview = await reviews.submitReview({ reviewId, nativeRun,
    result: { schemaVersion: 1, inconsistencies: [{ id: 'audience', facets: ['smart_questions', 'research'],
      summary: 'Check the audience definition', authoritativeReference: 'smart_questions/smart_questions.json',
      correction: 'Confirm the intended audience', affectedFacets: ['smart_questions'] }] } })
  assert.equal(savedReview.status, 'completed')
  await mkdir(join(store.rootDir, 'research'), { recursive: true })
  await writeFile(join(store.rootDir, 'research/research.json'), '{"title":"Production records"}')
  const path = 'research/take.mp4', file = await open(join(store.rootDir, path), 'wx')
  await file.truncate(80 * 1024 * 1024); await file.close()
  let release
  const held = new Promise(resolve => { release = resolve })
  const actualDigest = store.digestWorktreeFile.bind(store)
  store.digestWorktreeFile = async (...args) => { await held; return actualDigest(...args) }
  const read = () => call('readWorkspace', { presentationOnly: true, includeConversation: false })
  try {
    const first = await read()
    assert.equal(first.design.research.state.title, 'Production records')
    assert.equal(first.evidenceVerification, 'pending')
    assert.equal(first.worktreeRevision, null)
    assert.match(first.artifactVersions[path], /^metadata:/)
    assert.equal(first.artifactFiles[path], undefined)
    assert.equal(first.clarity.assessment.u, 82, 'pending fingerprints must not erase saved UST')
    assert.equal(first.clarity.needsReassessment, true)
    assert.ok(first.advisories.some(entry => entry.advisory.id === savedReview.advisoryId && entry.stale))
    assert.ok(first.reviews.some(entry => entry.reviewId === reviewId && entry.needsReview))
    await assert.rejects(reviews.reviewRevision(first), /not verified/)
  } finally { release() }
  const ready = await until(read, value => value.evidenceVerification === 'ready')
  assert.match(ready.artifactFiles[path], /^[a-f0-9]{64}$/)
  assert.match(ready.worktreeRevision, /^worktree:/)
  const media = await call('resolveMediaArtifact', { path, revision: 'worktree:live' })
  assert.equal(media.byteLength, 80 * 1024 * 1024)
  const response = await fetch(f.server.origin + media.url, { headers: { Range: 'bytes=0-9' } })
  assert.equal(response.status, 206); assert.equal((await response.arrayBuffer()).byteLength, 10)
  store.digestWorktreeFile = async () => { throw Error('Synthetic transient storage failure') }
  await writeFile(join(store.rootDir, path), 'changed media')
  const failed = await until(read, value => value.evidenceVerification === 'unavailable')
  assert.equal(failed.clarity.assessment.u, 82, 'failed fingerprints must not erase historical UST')
  assert.ok(failed.advisories.some(entry => entry.advisory.id === savedReview.advisoryId && entry.stale))
  store.digestWorktreeFile = actualDigest
  await call('retryResourceVerification')
  assert.equal((await until(read, value => value.evidenceVerification === 'ready')).design.research.state.title, 'Production records')
})

test('publishing an empty review keeps verified design files and the matching main assessment current', async t => {
  const f = await fixture(); t.after(() => f.close())
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const project = f.server.project
  await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'initial' })
  const { input } = await call('mainContext')
  await call('reportMainClarity', { input, summary: 'Scope recorded',
    u: { score: 82, evidence: 'Audience' }, s: { score: 70, evidence: 'Design' }, t: { score: 65, evidence: 'Acceptance' } })
  const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId: f.options.threadId })
  const batch = await reviews.prepareManualReviews({ requestId: 'review-only', profiles: ['alignment'], executionMode: 'foreground' })
  const read = () => call('readWorkspace', { presentationOnly: true, includeConversation: false })
  const before = await until(read, snapshot => snapshot.evidenceVerification === 'ready')
  assert.equal(before.clarity.needsReassessment, false)
  await reviews.submitReview({ reviewId: batch.requests[0].reviewId, result: { schemaVersion: 1, questions: [] } })
  const after = await read()
  assert.notEqual(after.checkpoint, before.checkpoint)
  assert.equal(after.evidenceVerification, 'ready')
  assert.equal(after.clarity.needsReassessment, false)
  assert.equal(after.worktreeRevision, before.worktreeRevision)
  await writeFile(join(project.store.rootDir, 'smart_questions', 'notes.txt'), 'Unpublished change')
  const changed = await read()
  assert.equal(changed.evidenceVerification, 'pending')
  assert.equal(changed.clarity.needsReassessment, true)
  assert.equal(changed.reviews.find(row => row.reviewId === batch.requests[0].reviewId).needsReview, false,
    'pending live changes cannot invalidate a review of the unchanged published files')
})
