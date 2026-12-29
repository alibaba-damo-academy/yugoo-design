/** Real project records/Git; no native Host, transcript or model. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readFile, writeFile, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DesignProjectManager, GitVersioning, nodeDesignProjectSpawn, designProjectRecordsRoot, DESIGN_INTERACTIVE_GUIDANCE } from '../../core/lib/index.js'
import { createCompanionMainContext } from '../src/main-context.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { modelResponse, modelTextResult } from '../src/model-response.mjs'

const scores = { summary: 'Intent known; permissions need evidence', u: { score: 82, evidence: 'Owner and outcome are explicit' },
  s: { score: 70, evidence: 'Saved facts describe note boundaries' }, t: { score: 65, evidence: 'Privacy criteria need evidence' } }
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'companion-main-records-')); t.after(() => rm(root, { recursive: true, force: true }))
  const opened = await new DesignProjectManager().create({ root: join(root, 'project'), name: 'Clarity files', knowledge: { provider: 'ladybug-wasm' } })
  const store = new GitVersioning(nodeDesignProjectSpawn, opened.root, 'design_files')
  store.sameDesignEvidenceAt = async (a, b) => await store.designEvidenceRevisionAt(a) === await store.designEvidenceRevisionAt(b)
  const kit = { name: 'fixture', version: '1.0', runMode: 'interactive', mindset: 'Current project method', skills: [], resources: {} }
  let tail = Promise.resolve(), knowledgeReads = 0, reviewReads = 0, workspaceReads = 0
  const project = { project: opened, kit, get installedKit() { return this.kit }, store, async requireWritable() {},
    async readWorkspace() { workspaceReads++; return { checkpoint: await store.head() } },
    mutateAssessment(operation) { const result = tail.then(operation); tail = result.catch(() => {}); return result } }
  const create = project => createCompanionMainContext({ project,
    reviews: { mutateAssessment: operation => operation(), async readReviewStatus() { reviewReads++; return [] } },
    knowledge: { async status() { knowledgeReads++; return { state: 'unavailable' } } } })
  return { root, project, kit, store, create, api: create(project), knowledgeReads: () => knowledgeReads, reviewReads: () => reviewReads, workspaceReads: () => workspaceReads,
    authorityPath: join(designProjectRecordsRoot(opened.root), 'clarity.json') }
}

test('ordinary report needs no native log and records tracked project files without changing Design evidence', async t => {
  const f = await fixture(t), first = await f.api.context(), before = await f.store.head()
  assert.equal(first.clarity.state, 'unknown')
  assert.deepEqual(Object.keys(first.input).sort(), ['assessedCheckpoint', 'kitContentHash', 'projectId'])
  await writeFile(join(f.project.project.root, 'user-notes.txt'), 'Uncommitted user work')
  const result = await f.api.report({ input: first.input, ...scores })
  assert.equal(result.report.origin, 'main-agent')
  assert.equal('turn' in result.report, false); assert.equal('callId' in result.report, false)
  assert.equal(result.assessedCheckpoint, before)
  assert.notEqual(await f.store.head(), before)
  assert.equal(await f.store.sameDesignEvidenceAt(before, await f.store.head()), true)
  assert.equal((await f.api.context()).clarity.state, 'current')
  const git = new GitVersioning(nodeDesignProjectSpawn, f.project.project.root)
  const paths = await git.listPathsAt(await git.head())
  assert.ok(paths.includes('design_records/clarity.json'))
  assert.ok(paths.some(path => path.startsWith('design_records/journal/') && path.endsWith('.jsonl')))
  assert.equal(paths.includes('user-notes.txt'), false)
  assert.equal(paths.some(path => /native|review.lock|runtime/.test(path)), false)
})

test('same-input retry is a no-op and legitimate same-checkpoint corrections A to B to A are allowed', async t => {
  const f = await fixture(t), args = { input: (await f.api.context()).input, ...scores }
  const a = await f.api.report(args), head = await f.store.head()
  assert.equal((await f.api.report(args)).replayed, true)
  assert.equal(await f.store.head(), head)
  const b = await f.api.report({ ...args, summary: 'New conversation intent changes the interpretation' })
  assert.equal(b.replayed, false)
  assert.equal((await f.api.report(args)).replayed, false)
  assert.deepEqual((await f.api.context()).clarity.assessment, a.report)
})

test('wrong project, changed Kit, invalid scores and truly stale Design evidence do not replace the score', async t => {
  const f = await fixture(t), args = { input: (await f.api.context()).input, ...scores }
  await f.api.report(args)
  const before = await readFile(f.authorityPath, 'utf8')
  await assert.rejects(f.api.report({ ...args, input: { ...args.input, projectId: randomUUID() } }), /no longer current/)
  await assert.rejects(f.api.report({ ...args, u: { score: 101, evidence: 'Invalid' } }))
  await assert.rejects(f.api.report({ ...args, input: { ...args.input, scopeDigest: 'd'.repeat(64) } }), /Expected the project/)
  f.kit.resources['changed.md'] = 'Changed effective Kit'
  await assert.rejects(f.api.report(args), /no longer current/)
  delete f.kit.resources['changed.md']
  const git = new GitVersioning(nodeDesignProjectSpawn, f.project.project.root)
  await git.commitExact('Save new Design evidence', new Map([['design_files/test/facts.json', Buffer.from('{"changed":true}')]]), await git.head())
  assert.equal((await f.api.context()).clarity.state, 'due')
  await assert.rejects(f.api.report(args), /no longer current/)
  assert.equal(await readFile(f.authorityPath, 'utf8'), before)
})

test('copying the project with Git restores assessments in another runtime without native credentials', async t => {
  const f = await fixture(t), args = { input: (await f.api.context()).input, ...scores }
  await f.api.report(args)
  const copy = join(f.root, 'copy'); await cp(f.project.project.root, copy, { recursive: true })
  const opened = await new DesignProjectManager().open(copy)
  const other = { ...f.project, project: opened, store: new GitVersioning(nodeDesignProjectSpawn, copy, 'design_files') }
  other.store.sameDesignEvidenceAt = async (a, b) => await other.store.designEvidenceRevisionAt(a) === await other.store.designEvidenceRevisionAt(b)
  const restored = await f.create(other).context()
  assert.equal(restored.clarity.state, 'current')
  assert.equal(restored.clarity.assessment.u.score, 82)
})

test('save notification supplies a usable report input without workspace, KAG, review or transcript reads', async t => {
  const f = await fixture(t)
  const saved = { commit: await f.store.head() }
  const notice = await f.api.notification(saved)
  assert.match(notice, /files are durable/)
  const readInput = text => {
    const match = text.match(/Current design_clarity_input: (.+)/)
    assert.ok(match, 'the save notification should include current report input')
    return JSON.parse(match[1])
  }
  const input = readInput(notice)
  assert.equal(f.workspaceReads(), 0)
  assert.equal(f.knowledgeReads(), 0)
  assert.equal(f.reviewReads(), 0)
  assert.deepEqual(input, await f.api.input())
  const result = await f.api.report({ ...scores, input })
  assert.equal(result.assessedCheckpoint, saved.commit)
  // A records-only commit changes HEAD but leaves this Design evidence current.
  const next = await f.api.notification(saved)
  assert.deepEqual(readInput(next), await f.api.input())
  assert.match((await f.api.context()).method, /does not block|never gates/)
})

test('save notification withholds report input for missing or superseded evidence and an unavailable Kit', async t => {
  const f = await fixture(t), saved = { commit: await f.store.head() }
  const check = notice => {
    assert.doesNotMatch(notice, /design_clarity_input|kitContentHash/)
    assert.match(notice, /Read design_main_context/)
  }
  check(await f.api.notification({}))
  f.project.kit = undefined
  check(await f.api.notification(saved))
  f.project.kit = f.kit
  const git = new GitVersioning(nodeDesignProjectSpawn, f.project.project.root)
  await git.commitExact('Replace evidence', new Map([['design_files/test/facts.json', Buffer.from('{"changed":true}')]]), saved.commit)
  const notice = await f.api.notification(saved)
  assert.match(notice, /Newer Design evidence exists/)
  check(notice)
})

test('explicit main context uses its already captured project evidence for interactive guidance without reading reviews', async t => {
  const f = await fixture(t)
  const internal = await f.api.context({ includeKnowledge: false })
  assert.equal(internal.interactionGuidance, undefined)
  assert.doesNotMatch(internal.method, /nextAction/)
  assert.equal(internal.preparedReviews, undefined)
  assert.equal(f.reviewReads(), 0, 'internal derived status does not read reviews again')
  const current = await f.api.context()
  assert.equal(f.workspaceReads(), 2, 'each context uses one captured workspace')
  assert.equal(f.reviewReads(), 0)
  assert.equal(current.interactionGuidance, DESIGN_INTERACTIVE_GUIDANCE)
  assert.equal(current.method.split('Current project method').length, 2, 'the actual Mindset is delivered once in calibration')
  assert.match(current.method, /returned interactionGuidance.*Host native question/)
  assert.equal(current.preparedReviews, undefined)
})

test('interactive assessment keeps the preferred recommendation in the same optional report field', async t => {
  const f = await fixture(t)
  const { method } = await f.api.context()
  assert.match(method, /preferred next step and why.*optional nextAction.*same report_design_clarity call/)
  assert.match(method, /Omit it.*already chose.*deferred.*awaiting input.*no useful recommendation/)
  assert.match(method, /nextGap.*gaps only/)
  assert.match(method, /same recommendation.*alternatives/)
  const reference = await readFile(new URL('../plugin/design-system/skills/design-panel/native-execution.md', import.meta.url), 'utf8')
  const fields = reference.split('"method":"reportMainClarity"').at(1)?.split('###')[0] ?? ''
  assert.match(fields, /`nextGap`/)
  assert.match(fields, /`nextAction`/)
  delete f.kit.runMode
  assert.doesNotMatch((await f.api.context()).method, /nextAction/)
})

test('the main recommendation is independent of the internal gap and clears on omission', async t => {
  const f = await fixture(t)
  f.project.requireWritable = async () => f.kit
  const reviews = createCompanionReviews({ project: f.project, stateRoot: join(f.root, 'state'), threadId: randomUUID(), host: 'qoder' })
  const main = createCompanionMainContext({ project: f.project, reviews })
  const { input } = await main.context()
  const nextGap = 'Unresolved internal ownership'
  const nextAction = 'Decide who marks arrival so buyers know when the balance is due.'
  const args = { input, ...scores, nextGap }
  const read = async () => (await reviews.readClarity({
    checkpoint: await f.store.head(), worktreeRevision: 'unchanged',
  }))
  await main.report(args)
  assert.equal((await read()).nextAction, undefined)
  const updated = await main.report({ ...args, nextAction })
  assert.equal(updated.replayed, false)
  assert.equal((await read()).nextAction, nextAction)
  assert.equal((await read()).explanation.nextGap, nextGap)
  assert.equal((await main.report(args)).replayed, false)
  assert.equal((await read()).nextAction, undefined)
})

async function publicationFixture(t, host = 'qoder') {
  const f = await fixture(t)
  f.project.requireWritable = async () => f.kit
  const threadId = randomUUID(), stateRoot = join(f.root, 'state')
  const reviews = createCompanionReviews({ project: f.project, stateRoot, threadId, host })
  const main = createCompanionMainContext({ project: f.project, reviews })
  const early = await main.context()
  assert.equal(early.preparedReviews, undefined)
  const revision = await reviews.publishedRevision(early.checkpoint)
  const registry = join(stateRoot, f.project.project.metadata.id, 'reviews-' + (host === 'codex' ? '' : host + '-') + threadId + '.json')
  const { requests } = await reviews.preparePublicationReviews({ revision, dispatchSource: 'automatic-publication' })
  assert.equal(requests.length, 3)
  const notice = (status = 'queued', rows = requests, checkpoint = revision.checkpoint) =>
    reviews.publicationQueue((_, state) => { state.nativeDelivery = { status, requests: rows, checkpoint } })
  const report = async (summary = scores.summary, input = early.input) =>
    JSON.parse(modelTextResult(modelResponse('reportMainClarity', await main.report({ ...scores, summary, input }))).content[0].text)
  return { ...f, reviews, main, requests, notice, report, registry, threadId }
}

test('a queued legacy batch cannot dispatch through UST, even on replay or recovery', async t => {
  const f = await publicationFixture(t)
  await f.notice()
  const before = await readFile(f.registry, 'utf8')
  for (const api of [f.main, createCompanionMainContext({ project: f.project, reviews: f.reviews })]) {
    const context = await api.context()
    assert.equal(context.preparedReviews, undefined)
    const receipt = await api.report({ ...scores, input: context.input })
    assert.equal(receipt.preparedReviews, undefined)
    assert.equal(receipt.preparedReviewGuidance, undefined)
  }
  assert.equal(await readFile(f.registry, 'utf8'), before)
})

test('Qoder keeps binding and explicit status typo recovery separate from UST', async t => {
  const f = await publicationFixture(t)
  const [bound, eligible, omitted] = f.requests
  const nativeRun = { parentRunId: f.threadId, runId: 'reviewer-a', transcriptPath: join(f.root, 'a.jsonl'), taskPath: join(f.root, 'a.json') }
  await f.reviews.bindReviewRun({ reviewId: bound.reviewId, nativeRun })
  await f.notice('queued', [bound, eligible, eligible, { ...omitted, profile: bound.profile }])
  const before = await readFile(f.registry, 'utf8')
  assert.equal((await f.report()).preparedReviews, undefined)
  assert.equal(await readFile(f.registry, 'utf8'), before)
  await assert.rejects(f.reviews.bindReviewRun({ reviewId: bound.reviewId, nativeRun: { ...nativeRun, runId: 'reviewer-b' } }), /cannot be rebound/)
  await f.notice('delivery-unknown', [bound, eligible])
  await assert.rejects(f.reviews.readReview({ reviewId: randomUUID(), view: 'status' }), error => {
    assert.deepEqual(JSON.parse(error.message.split('\n').at(-1)), [{ profile: eligible.profile, reviewId: eligible.reviewId }])
    return true
  })
})

test('Qoder suppresses missing, unconfirmed, mismatched, disabled, corrupt and unreadable hints without failing UST', async t => {
  const f = await publicationFixture(t)
  const omitted = async summary => {
    const result = await f.report(summary)
    assert.ok(result.commit)
    assert.equal(result.preparedReviews, undefined)
    assert.equal(result.preparedReviewGuidance, undefined)
  }
  await omitted('No notice')
  for (const status of ['preparing', 'prepared-unavailable', 'delivery-unknown', 'cancelled-policy']) {
    await f.notice(status)
    await omitted(status)
  }
  await f.notice('queued', f.requests, '0'.repeat(40))
  await omitted('Wrong checkpoint')
  await f.notice()
  f.project.requireWritable = async () => { throw Error('Unreadable current revision') }
  await omitted('Cannot verify')
  f.project.requireWritable = async () => f.kit
  const folder = join(designProjectRecordsRoot(f.project.project.root), 'reviews')
  await mkdir(folder, { recursive: true })
  const policy = join(folder, 'gra-policy.json')
  await writeFile(policy, JSON.stringify({ mode: 'off', autoMergeWindowMs: 30000 }))
  await omitted('Disabled')
  await writeFile(policy, 'invalid')
  await omitted('Unreadable policy')
  await writeFile(policy, JSON.stringify({ mode: 'auto', autoMergeWindowMs: 30000 }))
  await omitted('Enabled')
})

test('Qoder suppresses obsolete publication IDs after a real Design change', async t => {
  const f = await publicationFixture(t)
  await f.notice()
  const git = new GitVersioning(nodeDesignProjectSpawn, f.project.project.root)
  await git.commitExact('New evidence', new Map([['design_files/test/facts.json', Buffer.from('{"new":true}')]]), await git.head())
  await assert.rejects(f.report(), /no longer current/)
  const result = await f.report('New evidence', await f.main.input())
  assert.ok(result.commit)
  assert.equal(result.preparedReviews, undefined)
})

test('Qoder suppresses superseded IDs across the project registry and leaves another host unchanged', async t => {
  const f = await publicationFixture(t)
  await f.notice()
  const other = createCompanionReviews({ project: f.project, stateRoot: join(f.root, 'state'), host: 'qoder', threadId: randomUUID() })
  const newer = await other.preparePublicationReviews({ revision: await other.publishedRevision(await f.store.head()), context: 'new independent request' })
  assert.ok(newer.requests.every(row => row.dispatch))
  assert.equal((await f.report()).preparedReviews, undefined)
  const codex = await publicationFixture(t, 'codex')
  await codex.notice()
  assert.equal((await codex.report()).preparedReviews, undefined)
})

test('Qoder never repeats a direct main context hint on its assessment, including after an internal status read', async t => {
  const f = await publicationFixture(t)
  await f.notice()
  const context = await f.main.context()
  assert.equal(context.preparedReviews, undefined)
  await f.main.context({ includeKnowledge: false })
  let checks = 0
  f.project.requireWritable = async () => { checks++; return f.kit }
  const result = await f.report('Already in context', context.input)
  assert.equal(checks, 0, 'an already visible notice must not trigger another revision lookup')
  assert.ok(result.commit)
  assert.equal(result.preparedReviews, undefined)
  assert.equal((await f.main.context()).preparedReviews, undefined)
})

test('Qoder skips settled, explicit and managed requests even if an old queue mentions them', async t => {
  const f = await publicationFixture(t)
  await f.notice()
  const [settled, explicit, managed] = f.requests
  await f.reviews.publicationQueue((_, state) => {
    state.requests[settled.reviewId].status = 'stale'
    state.requests[explicit.reviewId].dispatchSource = 'explicit-publication'
    state.requests[managed.reviewId].execution = { kind: 'managed' }
  })
  const before = await readFile(f.registry, 'utf8')
  const result = await f.report()
  assert.ok(result.commit)
  assert.equal(result.preparedReviews, undefined)
  assert.equal(result.preparedReviewGuidance, undefined)
  assert.equal(await readFile(f.registry, 'utf8'), before)
})
