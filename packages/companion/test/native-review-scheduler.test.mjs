import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, threadId } from './fixture.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { callCompanion } from '../src/connection-file.mjs'
import { createManagedReviewScheduler } from '../src/managed-reviews.mjs'
import { createNativeReviewScheduler } from '../src/native-review-scheduler.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { DesignReviewPublicationQueue, designProjectRecordsRoot, writeDesignReviewPolicy } from '../../core/lib/index.js'

test('continuous native notices create fresh cycles at the same checkpoint and do not overlap active requests', async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let current={mode:'continuous',autoMergeWindowMs:30000,continuousIntervalMs:60000}, busy=false, obsoletePrepared=false
  const q=new DesignReviewPublicationQueue(current), cycles=[], messages=[]
  const scheduler=createNativeReviewScheduler({
    getPolicy:async()=>current,
    getConnectionPath:()=>'/test/connection.json',
    project:{project:{metadata:{name:'fixture'},designFilesRoot:'/test/design_files'},refreshAccess:async()=>({writable:true}),readWorkspace:async()=>({checkpoint:'same'})},
    connection:{send:async()=>{throw Error('Background notice must not use user-input transport')},sendEvent:async message=>{messages.push(message);return {accepted:true}}},
    reviews:{publicationQueue:async fn=>fn(q,{}),publishedRevision:async()=>({checkpoint:'same'}),
      reconcileAutomaticReviews:async()=>{obsoletePrepared=false},
      readReviewStatus:async()=>obsoletePrepared?[{status:'prepared'}]:busy?[{status:'running'}]:[],
      preparePublicationReviews:async target=>{assert.equal(target.dispatchSource,'automatic-publication');cycles.push(target.cycleId);return {requests:[{reviewId:target.cycleId,dispatch:true}]}}},
    onError:error=>{throw error},
  })
  const flush=async()=>{for(let i=0;i<60;i++)await Promise.resolve()}
  try {
    await scheduler.configure()
    t.mock.timers.tick(60000);await flush()
    t.mock.timers.tick(60000);await flush()
    assert.equal(messages.length,2)
    assert.notEqual(cycles[0],cycles[1])
    assert.match(messages[0],/queued notice is not a running reviewer/)
    obsoletePrepared=true;t.mock.timers.tick(60000);await flush()
    assert.equal(messages.length,3,'scheduler reconciles obsolete prepared work before checking whether the clock is busy')
    busy=true;t.mock.timers.tick(60000);await flush()
    assert.equal(messages.length,3)
    current={...current,mode:'off'};await scheduler.configure()
    t.mock.timers.tick(600000);await flush()
    assert.equal(messages.length,3)
  } finally {await scheduler.close()}
})
const policy = mode => ({ mode, autoMergeWindowMs: 1000 })
test('definite input setup failure retains exact prepared refs without an automatic retry loop', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let current = {...policy('auto'),autoMergeWindowMs:0}
  const q = new DesignReviewPublicationQueue(current), state = {}
  const refs = [{ reviewId: 'same-review', dispatch: true }]
  let available = false, prepared = 0, sends = 0
  const scheduler = createNativeReviewScheduler({
    getPolicy: async () => current, getConnectionPath: () => '/exact/connection.json',
    project: { project: { metadata: { name: 'fixture' }, designFilesRoot: '/test/design_files' }, refreshAccess: async () => ({ writable: true }) },
    connection: { send: async () => { sends++; return available ? { accepted: true } : { accepted: false, status: 'unavailable', notSubmitted: true } } },
    reviews: { publicationQueue: async fn => fn(q, state), publishedRevision: async checkpoint => ({ checkpoint }),
      preparePublicationReviews: async target => { assert.equal(target.dispatchSource, 'automatic-publication'); prepared++; return { requests: refs } } },
    onError: error => { throw error },
  })
  const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve() }
  try {
    await scheduler.notify('', { checkpoint: 'published' })
    t.mock.timers.tick(0); await flush()
    assert.equal(sends, 1); assert.equal(prepared, 1)
    assert.equal(state.nativeDelivery.status, 'prepared-unavailable')
    assert.deepEqual(state.nativeDelivery.requests, refs)
    assert.equal(state.nativeDelivery.target.dispatchSource,'automatic-publication')
    t.mock.timers.tick(600000); await flush()
    assert.equal(sends, 1, 'unavailable input does not create a timer retry')
    current=policy('every-publication')
    available = true
    await scheduler.resumePending()
    t.mock.timers.tick(0); await flush()
    assert.equal(sends, 2); assert.equal(prepared, 1, 'explicit recovery uses the original prepared requests')
    assert.equal(state.nativeDelivery.status, 'queued')
    await scheduler.resumePending()
    t.mock.timers.tick(600000); await flush()
    assert.equal(sends, 2, 'accepted delivery is not replayed')
  } finally { await scheduler.close() }
})

test('native admission provenance survives queue restore and both policy switch directions',async t=>{
  for(const [admittedMode,dispatchMode,legacy] of [
    ['every-publication','auto',false], ['auto','every-publication',false], ['auto','auto',true],
  ])await t.test(`${admittedMode} to ${dispatchMode}${legacy?' legacy unknown':''}`,async()=>{
    const f=await fixture(), messages=[]
    let current=policy(admittedMode), available=false, scheduler
    const api=()=>createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
    let reviews=api()
    const create=()=>createNativeReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>current,
      canDispatch:async()=>available,getConnectionPath:()=>f.server.connectionPath,
      connection:{sendEvent:async message=>{messages.push(message);return {accepted:true}}},onError:error=>{throw error}})
    const policyRoot=join(designProjectRecordsRoot(f.options.projectRoot),'reviews')
    const registry=join(f.options.stateRoot,f.server.project.project.metadata.id,`reviews-${threadId}.json`)
    try {
      await writeDesignReviewPolicy(policyRoot,current,f.options.projectRoot)
      scheduler=create()
      const first=await f.server.project.savePanel({skill:'smart_questions',state:state('first'),eventId:'mode-first'})
      await scheduler.notify('',{checkpoint:first.commit})
      const persisted=JSON.parse(await readFile(registry,'utf8'))
      assert.equal(persisted.publicationQueue.pending.length,1)
      assert.equal(persisted.publicationQueue.pending[0].target.dispatchSource,
        admittedMode==='auto'?'automatic-publication':undefined)
      // Existing queues with no source cannot be reclassified from their
      // persisted mergeable flag or the mode in effect during recovery.
      if(legacy){delete persisted.publicationQueue.pending[0].target.dispatchSource;await writeFile(registry,JSON.stringify(persisted))}
      await scheduler.close()
      await f.server.project.savePanel({skill:'smart_questions',state:state('later fact'),eventId:'mode-later'})
      current=policy(dispatchMode)
      await writeDesignReviewPolicy(policyRoot,current,f.options.projectRoot)
      reviews=api();scheduler=create();available=true
      await scheduler.resumePending()
      await until(()=>messages.length===1,30000)
      await scheduler.close()
      const refs=JSON.parse(messages[0].match(/Exact prepared review references: (\[[^\n]+\])\./)[1])
      const request=await reviews.readReview({reviewId:refs[0].reviewId})
      assert.equal(request.revision.checkpoint,first.commit)
      assert.equal(request.revisionChanged,true)
      const automatic=admittedMode==='auto'&&!legacy
      assert.equal(request.dispatchSource,automatic?'automatic-publication':undefined)
      const bound=await reviews.bindReviewRun({reviewId:request.reviewId,nativeRun:{
        runId:'00000000-0000-4000-8000-000000000096',parentRunId:threadId,transcriptPath:join(f.root,'mode-child.jsonl')}})
      assert.equal(bound.status,automatic?'stale':'running',
        automatic?'auto origin remains current-only after switching to every-publication':'historical or unknown origin keeps its binding semantics after switching to auto')
      assert.equal(!!bound.nativeRun,!automatic)
    }finally{await scheduler?.close();await f.close()}
  })
})
const state = answer => ({ questions: { goal: { prompt: 'Goal', kind: 'text', answer } } })
async function until(check,timeoutMs=10000) {
  const deadline=performance.now()+timeoutMs
  while(performance.now()<deadline){ if(await check())return; await new Promise(resolve=>setTimeout(resolve,10)) }
  throw new Error('Timed out')
}
test('native auto coalesces publications into one background notice with committed evidence pins',async t=>{
  const f=await fixture()
  const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
  // Real Git saves can take longer than the merge window on a loaded machine.
  // Hold admission time until both publications exist; keep real I/O/timers.
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  try {
    await call('updateReviewPolicy',{policy:policy('auto')})
    await call('savePanel',{skill:'smart_questions',state:state('first'),eventId:'native-auto-first'})
    const last=await call('savePanel',{skill:'smart_questions',state:state('second'),eventId:'native-auto-second'})
    const queueFile=join(f.options.stateRoot,f.server.project.project.metadata.id,`reviews-${threadId}.json`)
    // HTTP save deliberately does not wait for optional derived admission.
    await until(async()=>JSON.parse(await readFile(queueFile,'utf8')).publicationQueue?.seen.includes(last.commit))
    assert.equal(f.messages.length,0)
    now+=1000
    await call('updateReviewPolicy',{policy:policy('auto')})
    await until(()=>f.messages.length===1)
    assert.match(f.messages[0],new RegExp(last.commit))
    assert.match(f.messages[0],/queued notice is not a running reviewer/)
    const workspace=await call('readWorkspace')
    for(const profile of ['grounding','reflection','alignment']) {
      const status=workspace.reviews.find(item=>item.profile===profile)
      assert.equal(status.status,'prepared')
      assert.equal(status.revisionChanged,false)
      const request=await call('readReview',{reviewId:status.reviewId})
      assert.equal(request.dispatchSource,'automatic-publication')
      assert.equal(request.revision.checkpoint,last.commit)
      assert.ok(request.prompt.includes(`read only Design Files committed at ${last.commit}`))
    }
    await call('readWorkspace')
    await new Promise(resolve=>setTimeout(resolve,100))
    assert.equal(f.messages.length,1)
  }finally{await f.close()}
})
test('native every-publication retains both checkpoint notices and off prevents automatic delivery',async()=>{
  const f=await fixture()
  const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
  try {
    await call('updateReviewPolicy',{policy:policy('every-publication')})
    const a=await call('savePanel',{skill:'smart_questions',state:state('a'),eventId:'native-every-a'})
    const b=await call('savePanel',{skill:'smart_questions',state:state('b'),eventId:'native-every-b'})
    await until(()=>f.messages.length===2)
    assert.match(f.messages[0],new RegExp(a.commit))
    assert.match(f.messages[1],new RegExp(b.commit))
    await call('updateReviewPolicy',{policy:policy('off')})
    await call('savePanel',{skill:'smart_questions',state:state('c'),eventId:'native-off-c'})
    await new Promise(resolve=>setTimeout(resolve,150))
    assert.equal(f.messages.length,2)
  }finally{await f.close()}
})
test('native publication reviewers use library Git pins and retain historical evidence after HEAD advances',async()=>{
  const f=await fixture()
  const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
  try {
    await call('updateReviewPolicy',{policy:policy('every-publication')})
    const first=await call('savePanel',{skill:'smart_questions',state:state('historical answer'),eventId:'review-library-first'})
    // Three real Git-backed requests can exceed 10s under concurrent fixture load.
    await until(()=>f.messages.length===1,30000)
    const refs=JSON.parse(f.messages[0].match(/Exact prepared review references: (\[[^\n]+\])\./)[1])
    const manual=await call('recheckReviews',{requestId:'review-library-manual',profiles:['alignment']})
    const latest=await call('savePanel',{skill:'smart_questions',state:state('newer answer'),eventId:'review-library-later'})
    await until(()=>f.messages.length===2,30000)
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
test('uncertain native delivery is not automatically resent or described as execution',async()=>{
  const f=await fixture()
  const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
  try {
    f.failNotification('delivery outcome is unknown')
    await call('updateReviewPolicy',{policy:policy('every-publication')})
    await call('savePanel',{skill:'smart_questions',state:state('a'),eventId:'native-unknown-a'})
    await until(async()=>(await call('readWorkspace')).reviews.some(item=>item.status==='prepared'))
    await new Promise(resolve=>setTimeout(resolve,120))
    f.failNotification(false)
    await call('updateReviewPolicy',{policy:policy('every-publication')})
    await new Promise(resolve=>setTimeout(resolve,100))
    assert.equal(f.messages.length,0)
    assert.equal((await call('readWorkspace')).reviews.some(item=>item.status==='running'),false)
  }finally{await f.close()}
})
test('publication fallback does not duplicate reviews already prepared by Agent initiative',async()=>{
  const f=await fixture()
  const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
  try {
    await call('updateReviewPolicy',{policy:policy('auto')})
    await call('savePanel',{skill:'smart_questions',state:state('a'),eventId:'native-agent-first'})
    const prepared=await call('prepareReviews',{profiles:['grounding','reflection','alignment']})
    assert.ok(prepared.requests.every(item=>item.dispatch))
    await new Promise(resolve=>setTimeout(resolve,1300))
    assert.equal(f.messages.length,0)
    const status=await call('readWorkspace')
    assert.deepEqual(status.reviews.filter(item=>item.profile!=='clarity').map(item=>item.reviewId),prepared.requests.map(item=>item.reviewId))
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
        const reviews = api(), observed = Promise.withResolvers()
        const options = {project, getPolicy:async () => current, onError: observed.reject}
        const scheduler = managed ? createManagedReviewScheduler({...options,
          reviews:{...reviews, claimManagedReview:async input => {
            const request = await reviews.claimManagedReview(input)
            observed.resolve(request ? [request] : [])
            return request
          }},
          execute:async () => ({result:{schemaVersion:1, questions:[]}}),
        }) : createNativeReviewScheduler({...options,
          reviews:{...reviews, preparePublicationReviews:async target => {
            const prepared = await reviews.preparePublicationReviews(target)
            observed.resolve(prepared.requests.filter(item => item.dispatch))
            return prepared
          }},
          getConnectionPath:() => f.server.connectionPath,
          connection:{sendEvent:async () => ({accepted:true})},
        })
        try {
          await scheduler.resumePending()
          const dispatched = await observed.promise
          results.push(dispatched.length)
          for (const row of dispatched) assert.equal((await reviews.readReview({reviewId:row.reviewId})).revision.checkpoint, revision.checkpoint)
          if (managed) await until(() => reviews.publicationQueue((_queue, state) => !state.activePublication), 30000)
        } finally { await scheduler.close() }
      }
      const all = managed ? 1 : 3
      assert.deepEqual(results, [0, all, all, all, all, all])
    } finally { await f.close() }
  })
})

test('only a known pre-dispatch failure can resume, with no new publication or timer loop', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const current = { ...policy('auto'), autoMergeWindowMs: 0 }
  const q = new DesignReviewPublicationQueue(current), state = {}, errors = []
  let writable = true, preparations = 0, sends = 0
  const scheduler = createNativeReviewScheduler({
    getPolicy: async () => current, getConnectionPath: () => '/exact/connection.json',
    project: { project: { metadata: { name: 'fixture' }, designFilesRoot: '/test/design_files' }, refreshAccess: async () => ({ writable }) },
    connection: { sendEvent: async () => { sends++; throw Error('ambiguous transport result') } },
    reviews: { publicationQueue: async fn => fn(q, state), publishedRevision: async checkpoint => ({ checkpoint }),
      preparePublicationReviews: async target => {
        assert.equal(target.checkpoint, 'original')
        if (++preparations === 1) throw Error('preparation failed')
        return { requests: [{ reviewId: 'original-request', dispatch: true }] }
      } },
    onError: error => errors.push(error.message),
  })
  const tick = async () => { t.mock.timers.tick(60000); for (let i = 0; i < 100; i++) await Promise.resolve() }
  try {
    await scheduler.notify('', { checkpoint: 'original' })
    writable = false
    await tick()
    assert.equal(state.nativeDelivery.status, 'prepared-unavailable')
    assert.equal(state.nativeDelivery.target.checkpoint, 'original')
    writable = true
    await scheduler.resumePending()
    await tick(); await tick()
    assert.equal(preparations, 1)
    assert.equal(sends, 0)
    assert.equal(state.nativeDelivery.status, 'prepared-unavailable')
    await scheduler.resumePending()
    await tick()
    assert.equal(state.nativeDelivery.status, 'delivery-unknown')
    await scheduler.resumePending()
    await tick()
    assert.equal(sends, 1)
    assert.equal(preparations, 2)
    assert.deepEqual(errors, ['Project Kit is not writable', 'preparation failed', 'ambiguous transport result'])
  } finally { await scheduler.close() }
})

test('failed second profile does not strand a partial native publication', async () => {
  const f = await fixture()
  try {
    let settingsReads = 0
    const reviews = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId,
      getSettings: () => {
        if (++settingsReads === 2) throw Error('second profile unavailable')
        return {}
      } })
    const first = await f.server.project.savePanel({ skill: 'smart_questions', state: state('batch'), eventId: 'batch' })
    const revision = await reviews.publishedRevision(first.commit)
    await assert.rejects(reviews.preparePublicationReviews({ revision }), /second profile unavailable/)
    assert.ok((await reviews.readReviewStatus()).every(row => row.status === 'due'))
    const { requests } = await reviews.preparePublicationReviews({ revision })
    assert.equal(requests.length, 3)
    assert.ok(requests.every(item => item.dispatch))
    assert.equal(new Set(requests.map(item => item.reviewId)).size, 3)
    assert.ok((await reviews.preparePublicationReviews({ revision })).requests.every(item => !item.dispatch))
  } finally { await f.close() }
})
