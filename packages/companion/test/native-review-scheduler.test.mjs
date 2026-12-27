import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, threadId } from './fixture.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { callCompanion } from '../src/connection-file.mjs'
import { createManagedReviewScheduler } from '../src/managed-reviews.mjs'
import { createCompanionReviews, takeReviewPublication } from '../src/reviews.mjs'
import { startCompanion } from '../src/server.mjs'
import { DesignJournalStorage, designProjectRecordsRoot, writeDesignReviewPolicy } from '../../core/lib/index.js'

const policy = mode => ({ mode, autoMergeWindowMs: 1000 })
const state = answer => ({ questions: { goal: { prompt: 'Goal', kind: 'text', answer } } })
const fields = ['inconsistencies', 'researchNeeds', 'questions']

async function publishedAnswer(cwd) {
  const path = join(cwd, 'design_files', 'smart_questions', 'smart_questions.json')
  return JSON.parse(await readFile(path, 'utf8')).questions.goal.answer
}

test('direct automatic GRA coalesces saves at the latest committed checkpoint', async t => {
  const calls = []
  const f = await fixture({ serverOptions: {
    async reviewExecutor({ outputSchema, cwd }) {
      const field = fields.find(key => Object.hasOwn(outputSchema.properties, key))
      calls.push([await publishedAnswer(cwd), field])
      return { result: { schemaVersion: 1, [field]: [] } }
    },
  } })
  t.after(() => f.close())
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const registry = join(f.options.stateRoot, f.server.project.project.metadata.id, 'reviews-managed.json')
  // Pin admission time across real Git saves, leaving the I/O and timers intact.
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  await call('updateReviewPolicy', { policy: policy('auto') })
  const save = id => call('savePanel', { skill: 'smart_questions', state: state(id), eventId: id })
  const first = await save('first')
  const last = await save('last')
  await t.waitFor(async () => {
    const { publicationQueue } = JSON.parse(await readFile(registry, 'utf8'))
    assert.deepEqual(publicationQueue.seen, [first.commit, last.commit])
    assert.deepEqual(publicationQueue.pending.map(row => row.target.checkpoint), [last.commit])
  }, { timeout: 15000 })
  assert.deepEqual(calls, [])
  now += 1000
  await call('updateReviewPolicy', { policy: policy('auto') })
  await t.waitFor(async () => {
    const { requests, activePublication } = JSON.parse(await readFile(registry, 'utf8'))
    assert.equal(activePublication, undefined)
    assert.equal(Object.keys(requests).length, 3)
    for (const row of Object.values(requests)) {
      assert.equal(row.revision.checkpoint, last.commit)
      assert.equal(row.status, 'completed', row.error)
      assert.equal(row.dispatchSource, 'automatic-publication')
    }
  }, { timeout: 30000 })
  assert.deepEqual(calls, fields.map(field => ['last', field]))
  assert.deepEqual(f.messages, [])
})

test('direct per-publication reviews retain both snapshots without replaying a failed launch on restart', async t => {
  const gate = Promise.withResolvers(), calls = []
  const serverOptions = {
    async reviewExecutor({ outputSchema, cwd }) {
      const field = fields.find(key => Object.hasOwn(outputSchema.properties, key))
      calls.push([await publishedAnswer(cwd), field])
      if (calls.length === 1) {
        await gate.promise
        throw Error('Native launch outcome unknown')
      }
      return { result: { schemaVersion: 1, [field]: [] } }
    },
  }
  const f = await fixture({ serverOptions })
  let server = f.server
  t.after(async () => { gate.resolve(); await server.close(); await f.close() })
  const call = (method, params = {}) => callCompanion(server.connectionPath, { method, params })
  const save = id => call('savePanel', { skill: 'smart_questions', state: state(id), eventId: id })
  const registry = join(f.options.stateRoot, f.server.project.project.metadata.id, 'reviews-managed.json')
  await call('updateReviewPolicy', { policy: policy('every-publication') })
  const first = await save('earlier')
  await t.waitFor(() => assert.equal(calls.length, 1), { timeout: 15000 })
  const last = await save('later')
  gate.resolve()
  await t.waitFor(async () => {
    const { requests, activePublication, publicationQueue } = JSON.parse(await readFile(registry, 'utf8'))
    assert.equal(activePublication, undefined)
    assert.equal(publicationQueue.pending.length, 0)
    const batch = commit => Object.values(requests).filter(row => row.revision.checkpoint === commit)
    assert.equal(batch(first.commit).length, 3)
    assert.equal(batch(first.commit).filter(row => row.status === 'failed').length, 1)
    assert.equal(batch(last.commit).length, 3)
    assert.ok(batch(last.commit).every(row => row.status === 'completed'))
  }, { timeout: 30000 })
  await server.close()
  server = await startCompanion({ ...f.options, ...serverOptions })
  await call('readWorkspace')
  await call('updateReviewPolicy', { policy: policy('off') })
  await save('disabled')
  await server.close()
  assert.deepEqual(calls, ['earlier', 'later'].flatMap(answer => fields.map(field => [answer, field])))
  assert.deepEqual(f.messages, [])
})

test('restored publication provenance controls stale binding after policy changes', async t => {
  for (const [admitted, current, legacy, changeAfterPreparation] of [
    ['every-publication', 'auto'], ['auto', 'every-publication'], ['auto', 'auto', true],
    ['auto', 'every-publication', false, true],
  ]) await t.test(admitted + ' to ' + current + (legacy ? ' legacy' : '') + (changeAfterPreparation ? ' late change' : ''), async t => {
    const f = await fixture()
    t.after(() => f.close())
    const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
    const api = () => createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
    const save = id => call('savePanel', { skill: 'smart_questions', state: state(id), eventId: id })
    await call('updateReviewPolicy', { policy: policy(admitted) })
    const { commit } = await save('first')
    const revision = await api().publishedRevision(commit)
    // Preserve the admission data recorded by previous Companion versions.
    // A legacy target with no source cannot be classified from today's policy.
    const automatic = admitted === 'auto' && !legacy
    await api().publicationQueue(queue => {
      queue.configure(policy(admitted))
      queue.publish({ checkpoint: commit, revision, context: '', exactPublication: true,
        ...(automatic ? { dispatchSource: 'automatic-publication' } : {}) }, 0)
    })
    if (!changeAfterPreparation) await save('later')
    await call('updateReviewPolicy', { policy: policy(current) })
    const reviews = api()
    const target = await reviews.publicationQueue(queue => {
      queue.configure(policy(current))
      return takeReviewPublication(queue)
    })
    const { requests } = await reviews.preparePublicationReviews(target)
    if (automatic && !changeAfterPreparation) {
      assert.deepEqual(requests, [], 'obsolete automatic work must not displace a later publication')
      assert.deepEqual(await reviews.publicationQueue((_queue, saved) => Object.keys(saved.requests)), [])
      return
    }
    if (changeAfterPreparation) await save('later')
    assert.equal(requests.length, 3)
    const request = await call('readReview', { reviewId: requests[0].reviewId })
    assert.equal(request.revision.checkpoint, commit)
    assert.equal(request.revisionChanged, true)
    assert.equal(request.dispatchSource, automatic ? 'automatic-publication' : undefined)
    const bound = await reviews.bindReviewRun({ reviewId: request.reviewId, nativeRun: {
      runId: '00000000-0000-4000-8000-000000000096', parentRunId: threadId, transcriptPath: join(f.root, 'mode-child.jsonl') } })
    assert.equal(bound.status, automatic ? 'stale' : 'running')
    assert.equal(!!bound.nativeRun, !automatic)
    assert.deepEqual(f.messages, [])
  })
})

test('native publication reviewers use library Git pins and retain historical evidence after HEAD advances',async()=>{
  const f=await fixture()
  const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
  try {
    await call('updateReviewPolicy',{policy:policy('every-publication')})
    const first=await call('savePanel',{skill:'smart_questions',state:state('historical answer'),eventId:'review-library-first'})
    const reviews = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
    const { requests: refs } = await reviews.preparePublicationReviews({ revision: await reviews.publishedRevision(first.commit) })
    assert.equal(refs.length, 3)
    assert.equal(refs[0].profile, 'grounding')
    const manual=await call('recheckReviews',{requestId:'review-library-manual',profiles:['alignment']})
    const latest=await call('savePanel',{skill:'smart_questions',state:state('newer answer'),eventId:'review-library-later'})
    assert.deepEqual(f.messages, [])
    assert.notEqual(first.commit,latest.commit)
    const project=f.server.project.project.metadata.id
    for(const reviewId of [refs[0].reviewId,manual.requests[0].reviewId]) {
      const request=await call('readReview',{reviewId})
      assert.equal(request.revision.checkpoint,first.commit)
      assert.match(request.prompt,/Use design_git_read through the same exact private Companion connection you used for design_read_review/)
      assert.ok(request.prompt.includes(`project=${JSON.stringify(project)} and checkpoint=${JSON.stringify(first.commit)}`))
      assert.match(request.prompt,/action=list and path="design_files"/)
      assert.match(request.prompt,/action=read/)
      assert.match(request.prompt,/action=diff/)
      assert.match(request.prompt,/page\.nextOffset until page\.complete=true and page\.nextOffset=null/)
      assert.match(request.prompt,/limit is only the history\/list entry count: 1\.\.50, default 20/)
      assert.match(request.prompt,/Omit limit for read\/diff\/message\/status; text pages contain up to 16384 UTF-16 code units/)
      assert.match(request.prompt,/Preserve project, checkpoint, path and any from pin/)
      assert.match(request.prompt,/Do not omit or replace the checkpoint/)
      assert.match(request.prompt,/report the concrete coverage limitation/)
      assert.match(request.prompt,/checkpoint remains an immutable historical evidence pin/)
      assert.equal(request.dispatchSource, undefined, 'explicit every-publication and manual historical requests are not current-only automatic work')
      assert.doesNotMatch(request.prompt,/git ls-tree|git show/)
    }
    const runId='00000000-0000-4000-8000-000000000098', transcriptPath=join(f.root,'historical-publication-child.jsonl')
    const nativeRun={runId,parentRunId:threadId,transcriptPath}
    await writeFile(transcriptPath,JSON.stringify({type:'session_meta',payload:{id:runId,cwd:f.options.projectRoot,
      source:{subagent:{thread_spawn:{parent_thread_id:threadId}}}}})+'\n'+JSON.stringify({type:'event_msg',payload:{type:'task_started'}})+'\n')
    assert.equal((await call('bindReviewRun',{reviewId:refs[0].reviewId,nativeRun})).status,'running','explicit every-publication historical coverage is preserved after HEAD advances')
    assert.equal((await call('submitReview',{reviewId:refs[0].reviewId,nativeRun,result:{schemaVersion:1,inconsistencies:[]}})).status,'stale','historical result still cannot become current advice')
    const pins={project,checkpoint:first.commit}
    const list=await call('readGit',{...pins,action:'list',path:'design_files'})
    assert.equal(list.checkpoint,first.commit)
    assert.equal(list.page.complete,true)
    const path='design_files/smart_questions/smart_questions.json'
    assert.ok(list.entries.some(entry=>entry.path===path))
    const read=await call('readGit',{...pins,action:'read',path})
    assert.equal(read.checkpoint,first.commit)
    assert.equal(JSON.parse(read.text).questions.goal.answer,'historical answer')
    const diff=await call('readGit',{...pins,action:'diff'})
    assert.equal(diff.checkpoint,first.commit)
    assert.equal(diff.page.complete,true)
    assert.ok(diff.text.includes('historical answer'))
    assert.ok(!diff.text.includes('newer answer'))
    await assert.rejects(call('readGit',{...pins,action:'status'}),/historical checkpoint/)
    await assert.rejects(call('readGit',{...pins,project:'another-project',action:'list'}),/project pin/)
  }finally{await f.close()}
})

test('equivalent evidence cannot erase admitted review coverage on scheduler restore', async t => {
  const ordinary = policy('auto'), each = policy('every-publication'), zero = {...ordinary, autoMergeWindowMs: 0}
  for (const managed of [false, true]) await t.test(managed ? 'managed' : 'native', async () => {
    const f = await fixture()
    const project = f.server.project
    const api = () => createCompanionReviews({project, stateRoot: f.options.stateRoot, threadId, managedExecution: managed})
    const policyRoot = join(designProjectRecordsRoot(f.options.projectRoot), 'reviews')
    const save = async id => api().publishedRevision((await project.savePanel({
      skill: 'smart_questions', state: state('equivalent'), eventId: 'policy-coverage-' + id,
    })).commit)
    const results = []
    try {
      const first = await save('first')
      if (managed) {
        const reviews = api()
        const request = await reviews.claimManagedReview({profile:'alignment', ownerId:'prior', revision:first})
        await reviews.finishManagedReview({reviewId: request.reviewId, ownerId:'prior', attemptId: request.execution.attemptId,
          result:{schemaVersion:1, questions:[]}})
      } else await api().preparePublicationReviews({revision:first})
      for (const [admitted, current, legacy] of [
        [ordinary,ordinary], [each,ordinary], [zero,ordinary], [ordinary,each], [zero,each], [ordinary,ordinary,true],
      ]) {
        const revision = await save(results.length)
        assert.notEqual(revision.checkpoint, first.checkpoint)
        assert.equal(await project.store.sameDesignEvidenceAt(first.checkpoint, revision.checkpoint), true)
        await api().publicationQueue(queue => {
          queue.configure(admitted)
          queue.publish({checkpoint: revision.checkpoint, revision, context:'',
            exactPublication: !managed || admitted === each,
            ...(managed ? {profiles:['alignment']} : {}),
            ...(admitted !== each ? {dispatchSource:'automatic-publication'} : managed ? {dispatchSource:'explicit-publication'} : {})}, 0)
        })
        if (legacy) {
          const registry = join(f.options.stateRoot, project.project.metadata.id, `reviews-${managed ? 'managed' : threadId}.json`)
          const state = JSON.parse(await readFile(registry, 'utf8'))
          delete state.publicationQueue.pending[0].reuseUnchanged
          await writeFile(registry, JSON.stringify(state))
        }
        await writeDesignReviewPolicy(policyRoot, current, f.options.projectRoot)
        const reviews = api()
        let dispatched
        if (managed) {
          const observed = Promise.withResolvers()
          const scheduler = createManagedReviewScheduler({ project, getPolicy: async () => current, onError: observed.reject,
            reviews: { ...reviews, claimManagedReview: async input => {
              const request = await reviews.claimManagedReview(input)
              observed.resolve(request ? [request] : [])
              return request
            } },
            execute: async () => ({ result: { schemaVersion: 1, questions: [] } }),
          })
          try {
            await scheduler.resumePending()
            dispatched = await observed.promise
            await t.waitFor(async () => assert.ok(await reviews.publicationQueue((_queue, state) => !state.activePublication)), { timeout: 30000 })
          } finally { await scheduler.close() }
        } else {
          const target = await reviews.publicationQueue(queue => {
            queue.configure(current)
            return takeReviewPublication(queue)
          })
          const prepared = await reviews.preparePublicationReviews(target)
          dispatched = prepared.requests.filter(item => item.dispatch)
        }
        results.push(dispatched.length)
        for (const row of dispatched) assert.equal((await reviews.readReview({reviewId:row.reviewId})).revision.checkpoint, revision.checkpoint)
      }
      const all = managed ? 1 : 3
      assert.deepEqual(results, [0, all, all, all, all, all])
    } finally { await f.close() }
  })
})

test('failed second profile does not strand a partial native publication', async t => {
  const f = await fixture()
  try {
    const reviews = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
    const first = await f.server.project.savePanel({ skill: 'smart_questions', state: state('batch'), eventId: 'batch' })
    const revision = await reviews.publishedRevision(first.commit)
    // Both versions read the project journal for each profile. The current
    // prompt no longer needs the user's suggestion limit at preparation time.
    const conversation='project:'+f.server.project.project.metadata.id
    const originalRead=DesignJournalStorage.prototype.read
    let reads=0
    const failSecond=t.mock.method(DesignJournalStorage.prototype,'read',async function(id,...rest) {
      if(id===conversation && ++reads===2) throw Error('second profile unavailable')
      return originalRead.call(this,id,...rest)
    })
    try {
      await assert.rejects(reviews.preparePublicationReviews({ revision }), /second profile unavailable/)
      assert.equal(reads,2)
    } finally { failSecond.mock.restore() }
    assert.ok((await reviews.readReviewStatus()).every(row => row.status === 'due'))
    const { requests } = await reviews.preparePublicationReviews({ revision })
    assert.equal(requests.length, 3)
    assert.ok(requests.every(item => item.dispatch))
    assert.equal(new Set(requests.map(item => item.reviewId)).size, 3)
    assert.ok((await reviews.preparePublicationReviews({ revision })).requests.every(item => !item.dispatch))
  } finally { await f.close() }
})

test('publication preparation retains another conversation’s existing review and creates only missing profiles', async t => {
  const f = await fixture()
  t.after(() => f.close())
  const project = f.server.project
  const api = (id = threadId) => createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId: id })
  const first = await project.savePanel({ skill: 'smart_questions', state: state('shared'), eventId: 'shared' })
  const foreign = api('00000000-0000-4000-8000-000000000099')
  const target = { revision: await api().publishedRevision(first.commit), dispatchSource: 'automatic-publication' }
  const existing = await foreign.prepareReview({ profile: 'grounding', exactPublication: true })
  const { requests } = await api().preparePublicationReviews(target)
  const local = requests.filter(item => item.dispatch)
  assert.equal(local.length, 2)
  assert.equal(requests.find(item => !item.dispatch).reviewId, existing.reviewId)
  const saved = await api().publicationQueue((_queue, state) => state.requests)
  assert.deepEqual(Object.keys(saved).sort(), local.map(row => row.reviewId).sort())
  for (const { reviewId } of local) {
    assert.equal(saved[reviewId].status, 'prepared')
    assert.equal(saved[reviewId].dispatchSource, 'automatic-publication')
    assert.ok(!saved[reviewId].nativeRun)
  }
  const replay = await api().preparePublicationReviews(target)
  assert.deepEqual(replay.requests.map(row => row.reviewId), requests.map(row => row.reviewId))
  assert.ok(replay.requests.every(row => !row.dispatch))
  assert.deepEqual(f.messages, [])
})
