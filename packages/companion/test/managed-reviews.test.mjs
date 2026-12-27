import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile,mkdtemp,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fixture,threadId} from './fixture.mjs'
import {startCompanion} from '../src/server.mjs'
import {createCompanionReviews} from '../src/reviews.mjs'
import {reviewSnapshot,createManagedReviewScheduler} from '../src/managed-reviews.mjs'
import {callCompanion} from '../src/connection-file.mjs'
import {fork} from 'node:child_process'
import {GitVersioning,designProjectRecordsRoot,writeDesignReviewPolicy} from '../../core/lib/index.js'
const alignment={schemaVersion:1,questions:[]}
const api=(f,id=threadId)=>createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId:id,managedExecution:true})
const identity=r=>({reviewId:r.reviewId,ownerId:r.execution.ownerId,attemptId:r.execution.attemptId})
async function until(check,attempts=300){for(let i=0;i<attempts;i++){if(await check())return;await new Promise(r=>setTimeout(r,10))}throw new Error('Timed out')}

test('managed lightbulb shows a queued publication before claim, never a bare due or obsolete publication',async t=>{
 const calls=[]
 const f=await fixture({focusedKit:true,serverOptions:{reviewExecutor:async r=>{calls.push(r);throw new Error('unexpected execution')}}})
 t.after(()=>f.close())
 const reviews=api(f),project=f.server.project
 const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 const display=async()=> (await call('readWorkspace',{presentationOnly:true,includeConversation:false})).advisoryRuntime
 const policy={mode:'auto',autoMergeWindowMs:30000}
 await call('updateReviewPolicy',{policy})
 const save=answer=>project.savePanel({skill:'smart_questions',state:{questions:{goal:{kind:'text',prompt:'Goal',answer}}},eventId:answer})
 assert.equal(await display(),undefined)
 const saved=()=>reviews.publicationQueue((q,s)=>[q.size,Object.keys(s.requests).length],{readOnly:true})
 await save('one')
 await until(async()=> (await saved())[0]===1)
 assert.deepEqual(await saved(),[1,0])
 const waiting=await display()
 assert.equal(waiting?.phase,'scheduled')
 assert.deepEqual(waiting.profileStatus,['grounding','reflection','alignment'].map(profile=>({profile,phase:'scheduled'})))
 assert.deepEqual(await saved(),[1,0])
 const before=await project.readWorkspace()
 const revision=await reviews.reviewRevision(before)
 const claim={profile:'alignment',ownerId:'owner',revision,exactPublication:true}
 const scoped=await reviews.claimManagedReview({...claim,manualRequestId:'specific',userContext:'Specific',
  investigationFocus:{projectId:project.project.metadata.id,taskId:'specific',paths:['design_files/smart_questions/smart_questions.json']}})
 await reviews.finishManagedReview({...identity(scoped),result:alignment})
 assert.deepEqual((await display()).profiles,waiting.profiles,'a different investigation does not cover automatic work')
 const same=await reviews.claimManagedReview({...claim,manualRequestId:'same'})
 await reviews.finishManagedReview({...identity(same),result:alignment})
 const remaining=await display()
 assert.equal(await reviews.claimManagedReview({...claim,dispatchSource:'automatic-publication'}),null)
 assert.deepEqual(remaining.profiles,['grounding','reflection'],'the same investigation is already covered')
 const {commit}=await save('two')
 await until(()=>reviews.publicationQueue((_q,s)=>s.publicationQueue?.pending.at(-1)?.target.checkpoint===commit,{readOnly:true}))
 assert.equal((await reviews.readPresentation({workspace:before})).queuedProfiles,undefined)
 assert.deepEqual((await display()).profiles,waiting.profiles,'a new publication needs all three profiles')
 await call('updateReviewPolicy',{policy:{...policy,mode:'off'}})
 assert.equal(await display(),undefined)
 assert.deepEqual(calls,[])
})

test('managed continuous cadence rechecks unchanged committed evidence with fresh requests',async t=>{
 const f=await fixture();let scheduler
 try {
  await callCompanion(f.server.connectionPath,{method:'updateReviewPolicy',params:{policy:{mode:'off',autoMergeWindowMs:30000}}})
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'periodic-source'})
  const reviews=api(f), calls=[], results=[{schemaVersion:1,inconsistencies:[]},{schemaVersion:1,researchNeeds:[]},alignment]
  let policy={mode:'continuous',autoMergeWindowMs:30000,continuousIntervalMs:60000}
  t.mock.timers.enable({apis:['setTimeout']})
  scheduler=createManagedReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>policy,
   execute:async request=>{calls.push(request);return {result:results[(calls.length-1)%3]}},onError:error=>{throw error}})
  await scheduler.configure()
  const settle=async expected=>{
   const start=performance.now();let advanced=0
   // Three real Git-backed profile publications exceed 10s in this fixture;
   // retain the exact completion assertions while mocking only the cadence.
   while(performance.now()-start<60000){
    // Advance real I/O lock waits too, without fast-forwarding another cadence.
    const elapsed=Math.floor(performance.now()-start)
    t.mock.timers.tick(elapsed-advanced);advanced=elapsed
    await new Promise(resolve=>setImmediate(resolve))
    if(calls.length===expected && await reviews.publicationQueue((_q,state)=>!state.activePublication))return
   }
   throw new Error(`Periodic reviews did not settle: ${JSON.stringify({calls:calls.length,state:await reviews.publicationQueue((_q,state)=>({active:state.activePublication,manual:state.manualPublications}))})}`)
  }
  t.mock.timers.tick(60000);await settle(3)
  t.mock.timers.tick(60000);await settle(6)
  assert.ok(calls.every(request => request.manualRecheck===undefined), 'periodic IDs are not human manual review provenance')
  const rows=await reviews.readReviewStatus()
  assert.ok(rows.filter(row=>row.profile!=='clarity').every(row=>row.status==='completed'))
  policy={...policy,mode:'off'};await scheduler.configure()
  t.mock.timers.tick(600000)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(calls.length,6)
 }finally{t.mock.timers.reset();await scheduler?.close();await f.close()}
})

test('managed claim is project-wide, identity is separate, immediate output settles once',async()=>{
 const f=await fixture()
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'first'})
  const a=api(f),b=api(f,'00000000-0000-4000-8000-000000000088')
  const claimed=await Promise.all([a,b].map((x,i)=>x.claimManagedReview({profile:'alignment',ownerId:`owner-${i}`})))
  assert.equal(claimed.filter(Boolean).length,1)
  const request=claimed.find(Boolean),owner=claimed[0]?a:b
  assert.ok(request.prompt.includes('dominant language of the inspected originals'))
  assert.equal(request.nativeRun,undefined)
  await assert.rejects(owner.bindReviewRun({reviewId:request.reviewId,nativeRun:{}}),/background service/)
  await assert.rejects(owner.finishManagedReview({...identity(request),ownerId:'wrong',result:alignment}),/ownership/)
  assert.equal((await owner.finishManagedReview({...identity(request),result:alignment})).status,'completed')
  assert.equal((await b.readReviewStatus()).find(x=>x.profile==='alignment').status,'completed')
  assert.equal((await owner.finishManagedReview({...identity(request),result:alignment})).status,'completed')
  assert.equal(await b.claimManagedReview({profile:'alignment',ownerId:'third'}),null)
  const legacy=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
  await assert.rejects(legacy.prepareReview({profile:'alignment'}),/mixed review dispatch modes/)
  assert.equal(f.messages.length,0)
 }finally{await f.close()}
})

test('managed stale output is not published; expired owners are unknown, never stolen',async()=>{
 const f=await fixture()
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'first'})
  const a=api(f),r=await a.claimManagedReview({profile:'alignment',ownerId:'owner'})
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{goal:{prompt:'Goal',kind:'text',answer:'changed'}}},eventId:'second'})
  assert.equal((await a.finishManagedReview({...identity(r),result:alignment})).status,'stale')
  assert.deepEqual(await a.listAdvisories(),[])
  const next=await a.claimManagedReview({profile:'alignment',ownerId:'owner'})
  const file=join(f.options.stateRoot,f.server.project.project.metadata.id,'reviews-managed.json')
  const state=JSON.parse(await readFile(file,'utf8'))
  state.requests[next.reviewId].execution.expiresAt=0
  await writeFile(file,JSON.stringify(state))
  assert.equal(await a.claimManagedReview({profile:'alignment',ownerId:'replacement'}),null)
  assert.equal((await a.readReviewStatus()).find(x=>x.profile==='alignment').status,'unknown')
  await assert.rejects(a.finishManagedReview({...identity(next),result:alignment}),/already ended/)
 }finally{await f.close()}
})

test('snapshot uses committed bytes rather than live design edits',async()=>{
 const f=await fixture();let snapshot
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'first'})
  const w=await f.server.project.readWorkspace()
  const path='design_files/smart_questions/smart_questions.json'
  const original=await readFile(join(f.options.projectRoot,path),'utf8')
  await writeFile(join(f.options.projectRoot,path),'not published')
  snapshot=await reviewSnapshot(f.options.projectRoot,w.checkpoint)
  assert.equal(await readFile(join(snapshot.root,path),'utf8'),original)
 }finally{await snapshot?.close();await f.close()}
})

for(const withSignal of [false,true])test(`snapshot Git reads use the caller signal unchanged (${withSignal?'provided':'absent'})`,async t=>{
 const f=await fixture();let snapshot
 try{
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'snapshot-signal'})
  const {checkpoint}=await f.server.project.readWorkspace(),signal=withSignal?new AbortController().signal:undefined
  const observed=[]
  for(const [method,index]of [['listEntriesAt',1],['readBytesAt',2]]){
   const original=GitVersioning.prototype[method]
   t.mock.method(GitVersioning.prototype,method,function(...args){observed.push(args[index]);return original.apply(this,args)})
  }
  snapshot=await reviewSnapshot(f.options.projectRoot,checkpoint,signal)
  assert.ok(observed.length>1,'list and file reads both run')
  for(const actual of observed)assert.equal(actual,signal)
  assert.ok((await readFile(join(snapshot.root,'design_files/smart_questions/smart_questions.json'),'utf8')).length)
 }finally{t.mock.restoreAll();await snapshot?.close();await f.close()}
})

test('caller cancellation during a snapshot read rejects and removes only its temporary snapshot',async t=>{
 const f=await fixture(),controller=new AbortController(),previousTmp=process.env.TMPDIR
 const scratch=await mkdtemp(join(tmpdir(),'review-snapshot-cancel-test-'))
 let started
 const reading=new Promise(resolve=>{started=resolve})
 try{
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'snapshot-cancel'})
  const {checkpoint}=await f.server.project.readWorkspace()
  t.mock.method(GitVersioning.prototype,'readBytesAt',async function(_checkpoint,_path,signal){
   started(signal)
   await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  })
  process.env.TMPDIR=scratch
  const running=reviewSnapshot(f.options.projectRoot,checkpoint,controller.signal)
  const rejection=assert.rejects(running,/Host closed/)
  const actualSignal=await reading
  controller.abort(new Error('Host closed'))
  await rejection
  assert.equal(actualSignal,controller.signal)
  assert.deepEqual(await readdir(scratch),[])
 }finally{
  t.mock.restoreAll()
  if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp
  await rm(scratch,{recursive:true,force:true});await f.close()
 }
})

test('switching dispatch mode cannot silently strand or duplicate a native request',async()=>{
 const f=await fixture()
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'first'})
  const native=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
  await native.prepareReview({profile:'alignment'})
  const managed=api(f)
  assert.equal(await managed.claimManagedReview({profile:'alignment',ownerId:'new'}),null)
  const state=(await managed.readReviewStatus()).find(r=>r.profile==='alignment')
  assert.equal(state.status,'unavailable');assert.match(state.error,/other dispatch mode/)
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{goal:{prompt:'Goal',kind:'text',answer:'new'}}},eventId:'second'})
  assert.ok(await managed.claimManagedReview({profile:'alignment',ownerId:'new'}))
 }finally{await f.close()}
})

test('save dispatches without foreground tools; reads do not launch; close cancels own execution',async()=>{
 let started=0,aborted=false
 const f=await fixture({serverOptions:{backgroundReviews:true,reviewDebounceMs:0,reviewExecutor:async({signal})=>{
  started++
  await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason)},{once:true}))
 }}})
 const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 try {
  await call('readWorkspace');await call('readWorkspace');assert.equal(started,0)
  const prepared=await call('prepareReviews');assert.equal(prepared.dispatchOwner,'companion');assert.deepEqual(prepared.requests,[])
  await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'first'})
  // Admission now reads current Journal/worktree facts before the first child.
  await until(()=>started===1,3000)
  const {advisoryRuntime}=await call('readWorkspace',{presentationOnly:true,includeConversation:false})
  assert.equal(advisoryRuntime.phase,'running')
  assert.deepEqual(advisoryRuntime.profileStatus,[
   {profile:'grounding',phase:'running'},{profile:'reflection',phase:'scheduled'},{profile:'alignment',phase:'scheduled'}])
  assert.equal(started,1)
  assert.equal((await call('readWorkspace')).reviewDispatchOwner,'companion')
  assert.equal(f.messages.length,0)
 }finally{await f.close()}
 assert.equal(aborted,true)
})

test('two OS processes atomically claim exactly one project review',async()=>{
 const f=await fixture(),children=[]
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'first'})
  const workspace=await f.server.project.readWorkspace()
  const options={managedExecution:true,stateRoot:f.options.stateRoot,workspace,project:{project:f.server.project.project,kit:{name:'web_app',version:'1.0',skills:[]}}}
  async function start(id) {
   const child=fork(new URL('./review-process.mjs',import.meta.url),[JSON.stringify({...options,threadId:id})],{silent:true})
   children.push(child)
   await new Promise((resolve,reject)=>{child.once('message',resolve);child.once('error',reject)})
   return ()=>new Promise((resolve,reject)=>{
    child.once('message',m=>m.error?reject(new Error(m.error)):resolve(m.value))
    child.send({id:1,method:'claimManagedReview',params:{profile:'alignment',ownerId:id}})
   })
  }
  const a=await start(threadId),b=await start('00000000-0000-4000-8000-000000000088')
  assert.equal((await Promise.all([a(),b()])).filter(Boolean).length,1)
 }finally{for(const child of children)child.kill();await f.close()}
})

test('a non-callable review executor cannot silently select the built-in CLI', async () => {
  await assert.rejects(startCompanion({host:'qoder',backgroundReviews:true,reviewExecutor:'codex'}), /Invalid review executor/)
})

for (const host of ['codex', 'codex-desktop', 'qoder', 'claude-code', 'qwenwork', 'workbuddy']) test(`${host}: service collects GRA profiles and runs independent clarity only when explicitly requested`,async()=>{
 let calls=0
 const gate=Promise.withResolvers()
 const results=[{schemaVersion:1,inconsistencies:[]},{schemaVersion:1,researchNeeds:[]},alignment,
  {summary:'评估',u:{score:60,evidence:'目标'},s:{score:30,evidence:'部分'},t:{score:10,evidence:'待补'}}]
 const options = host === 'codex-desktop'
   ? { host: 'codex', codexDesktop: true, browserAccess: 'local', connection: undefined }
   : { host }
 const f=await fixture({serverOptions:{...options,backgroundReviews:true,reviewDebounceMs:0,reviewExecutor:async()=>{
   const index=calls++
   if(index===3)await gate.promise
   return {result:results[index]}
 }}})
 const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 try {
  await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'first'})
  await until(async()=> (await call('readWorkspace')).reviews.filter(r=>r.profile!=='clarity' && r.status==='completed').length===3)
  const status=await call('readWorkspace',{includeServices:true})
  assert.equal(status.reviewDispatchOwner,'companion')
  assert.equal(status.services.gra.execution.mode,'managed')
  assert.equal(status.hostCapabilities.automaticReviews,true)
  assert.equal(status.hostCapabilities.backgroundReviewReadiness,undefined)
  assert.equal(status.hostCapabilities.backgroundReviews,true)
  assert.equal(status.hostCapabilities.backgroundReviewProtocol,undefined)
  for(const row of status.reviews.filter(r=>r.profile!=='clarity')) {
    assert.equal(row.dispatchOwner,'companion')
    assert.equal(row.nativeRun,null)
  }
  assert.equal(calls,3,'ordinary publication does not launch a second U/S/T assessment')
  assert.equal((await call('prepareReview',{profile:'clarity'})).outcome,'accepted')
  await until(async()=> (await call('readWorkspace')).reviews.find(r=>r.profile==='clarity')?.status==='running' && calls===4)
  assert.equal((await call('prepareReviews',{profiles:['clarity']})).outcome,'noop')
  gate.resolve()
  await until(async()=> (await call('readWorkspace')).reviews.find(r=>r.profile==='clarity')?.status==='completed')
  assert.equal(calls,4)
  assert.equal((await call('readWorkspace')).clarity.assessment.u,60)
  assert.equal((await call('prepareReview',{profile:'clarity'})).outcome,'noop')
  await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'first'})
  await new Promise(r=>setTimeout(r,30));assert.equal(calls,4)
  assert.equal(f.messages.length,0)
 }finally{gate.resolve();await f.close()}
})


test('managed manual recheck joins the same question without losing the human ID and preserves distinct questions at the same focus',async()=>{
 const f=await fixture();let scheduler,release
 const barrier=new Promise(resolve=>{release=resolve}),calls=[],errors=[]
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'managed-task-focus'})
  const reviews=api(f),focus={projectId:f.server.project.project.metadata.id,taskId:'task-1',paths:['design_files/smart_questions/smart_questions.json']}
  const claim=reviews.claimManagedReview
  reviews.claimManagedReview=async params=>{const request=await claim(params);if(request)calls.push(request);return request}
  scheduler=createManagedReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>({mode:'auto',autoMergeWindowMs:30000}),
   execute:async input=>{assert.match(input.prompt,/Current-task investigation locators/);if(calls.length===1)await barrier;return {result:alignment}},onError:error=>errors.push(String(error))})
  assert.equal((await scheduler.requestDue({profiles:['alignment'],userContext:'Check current saved question',investigationFocus:focus})).outcome,'accepted')
  await until(()=>calls.length===1,2000)
  assert.deepEqual(calls[0].investigationFocus,focus)
  assert.equal((await scheduler.requestManual({requestId:'same-question',profiles:['alignment'],userContext:'Check current saved question',investigationFocus:focus})).outcome,'noop')
  const joined=await reviews.readReview({reviewId:calls[0].reviewId})
  assert.equal(joined.manualRecheck,true);assert.equal(joined.manualRequestId,'same-question')
  assert.equal(joined.requestKey,calls[0].requestKey)
  assert.equal(joined.dispatchSource,calls[0].dispatchSource)
  const changed={...focus}
  assert.equal((await scheduler.requestManual({requestId:'scope-two',profiles:['alignment'],userContext:'New scoped question',investigationFocus:changed})).outcome,'accepted')
  const queued=await reviews.publicationQueue((_q,state)=>state.manualPublications)
  assert.deepEqual(queued[0].investigationFocus,changed)
  assert.equal((await scheduler.requestManual({requestId:'scope-two',profiles:['alignment']})).outcome,'noop')
  release()
  await until(async()=>calls.length===2 && await reviews.publicationQueue((_q,state)=>!state.activePublication),2000)
  assert.equal((await reviews.readReview({reviewId:calls[0].reviewId})).status,'completed')
  assert.equal(calls[1].manualRecheck,true, 'the managed human recheck retains its source')
  assert.deepEqual(calls[1].investigationFocus,changed)
  assert.equal(calls[1].input.userContextSummary,'New scoped question')
  assert.notEqual(calls[0].requestKey,calls[1].requestKey)
  assert.equal((await scheduler.requestManual({requestId:'same-question',profiles:['alignment'],userContext:'Check current saved question',investigationFocus:focus})).outcome,'noop')
  assert.equal(calls.length,2)
  assert.deepEqual(errors,[])
  await assert.rejects(scheduler.requestDue({profiles:['alignment'],userContext:'Foreign',investigationFocus:{...focus,projectId:'foreign'}}),/this project/)
 }finally{release();await scheduler?.close();await f.close()}
})


test('restart after selecting a publication but before claim recovers each profile once', async t => {
 const f=await fixture({focusedKit:true}), project=f.server.project
 const first=api(f), resumed=api(f), selected=Promise.withResolvers(), release=Promise.withResolvers()
 const calls=[],errors=[]
 const options={project,debounceMs:0,onError:error=>errors.push(String(error)),
  async execute({outputSchema}){
   const field=['inconsistencies','researchNeeds','questions'].find(key=>Object.hasOwn(outputSchema.properties,key))
   calls.push(field)
   return {result:{schemaVersion:1,[field]:[]}}
  }}
 // Stop before the first claim reaches the registry. The replacement reads
 // only persisted state and receives no new save or publication.
 first.claimManagedReview=async()=>{selected.resolve();await release.promise;return null}
 const before=createManagedReviewScheduler({...options,reviews:first})
 const after=createManagedReviewScheduler({...options,reviews:resumed})
 t.after(async()=>{release.resolve();await before.close();await after.close();await f.close()})
 await project.savePanel({skill:'smart_questions',state:{questions:{goal:{prompt:'Goal',kind:'text',answer:'Open a shop'}}},eventId:'recover-selected'})
 await before.notify()
 await until(()=>first.publicationQueue((_q,state)=>state.activePublication?.runningProfile==='grounding',{readOnly:true}))
 await selected.promise
 const idle=()=>resumed.publicationQueue((queue,state)=>!queue.size && !state.activePublication,{readOnly:true})
 await after.resumePending()
 await until(idle,1000)
 assert.deepEqual(calls,['inconsistencies','researchNeeds','questions'])
 assert.deepEqual(errors,[])
})

for(const failure of [true,false])test(`manual recheck survives a ${failure?'failed':'competing'} claim on the last profile`,async t=>{
 const f=await fixture({focusedKit:true}), project=f.server.project
 const first=api(f), second=api(f), claim=first.claimManagedReview
 const release=Promise.withResolvers(), finish=Promise.withResolvers(), errors=[]
 let selected=false,calls=0
 first.claimManagedReview=async input=>{
  selected=true;await release.promise
  if(failure)throw new Error('claim failed')
  return claim(input)
 }
 const options={project,onError:error=>errors.push(error.message),async execute(){calls++;await finish.promise;return {result:alignment}}}
 const before=createManagedReviewScheduler({...options,reviews:first})
 const after=createManagedReviewScheduler({...options,reviews:second})
 t.after(async()=>{release.resolve();finish.resolve();await before.close();await after.close();await f.close()})
 await project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'last-profile'})
 const input={profiles:['alignment'],userContext:'Review the saved answer'}
 const manual={...input,requestId:'human-join'}
 await before.requestDue(input)
 await until(()=>selected)
 if(failure){
  assert.equal((await before.requestManual(manual)).outcome,'noop')
  release.resolve();await before.close()
  assert.deepEqual(await second.publicationQueue((_q,s)=>s.activePublication?.remainingProfiles,{readOnly:true}),['alignment'])
 }
 await after.resumePending()
 await until(()=>calls===1,1000)
 if(!failure){release.resolve();await before.close()}
 assert.equal((await after.requestManual(manual)).outcome,'noop')
 finish.resolve()
 await until(()=>second.publicationQueue((_q,s)=>!s.activePublication&&!s.manualPublications?.length,{readOnly:true}),1000)
 const rows=await second.publicationQueue((_q,s)=>Object.values(s.requests),{readOnly:true})
 assert.deepEqual(rows.map(r=>[r.manualRequestId,r.status]),[['human-join','completed']])
 assert.equal(calls,1)
 assert.deepEqual(errors,failure?['claim failed']:[])
})

test('a human recheck during managed profile claim keeps the existing execution and request identity',async()=>{
 const f=await fixture();let scheduler,release,claimEntered=false
 const barrier=new Promise(resolve=>{release=resolve}),calls=[],errors=[]
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'manual-join-before-claim'})
  const reviews=api(f),focus={projectId:f.server.project.project.metadata.id,taskId:'refund',paths:['design_files/smart_questions/smart_questions.json']}
  const claim=reviews.claimManagedReview
  reviews.claimManagedReview=async params=>{
   claimEntered=true;await barrier
   const request=await claim(params);if(request)calls.push(request);return request
  }
  scheduler=createManagedReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>({mode:'auto',autoMergeWindowMs:30000}),
   execute:async()=>({result:alignment}),onError:error=>errors.push(String(error))})
  const question={profiles:['alignment'],userContext:'Check who approves refunds',investigationFocus:focus}
  assert.equal((await scheduler.requestDue(question)).outcome,'accepted')
  await until(()=>claimEntered,2000)
  assert.equal((await scheduler.requestManual({...question,requestId:'user-refund'})).outcome,'noop')
  release()
  await until(async()=>calls.length===1 && await reviews.publicationQueue((_q,state)=>!state.activePublication),2000)
  assert.equal(calls[0].manualRequestId,'user-refund')
  assert.equal(calls[0].manualRecheck,true)
  assert.equal(calls[0].dispatchSource,'agent-initiative')
  assert.deepEqual(calls[0].investigationFocus,focus)
  assert.equal((await reviews.readReview({reviewId:calls[0].reviewId})).status,'completed')
  assert.equal((await scheduler.requestManual({...question,requestId:'user-refund'})).outcome,'noop')
  assert.deepEqual(await reviews.publicationQueue((_q,state)=>state.manualPublications??[]),[])
  assert.deepEqual(errors,[])
 }finally{release();await scheduler?.close();await f.close()}
})


for(const mode of ['auto','every-publication'])test(`publishing during reflection preserves the correct profiles (${mode})`,async t=>{
 const f=await fixture({focusedKit:true}), project=f.server.project, reviews=api(f)
 const release=Promise.withResolvers(), calls=[], errors=[]
 const fields=['inconsistencies','researchNeeds','questions']
 const scheduler=createManagedReviewScheduler({project,reviews,getPolicy:async()=>({mode,autoMergeWindowMs:0}),onError:e=>errors.push(String(e)),
  async execute({cwd,outputSchema}){
   const field=fields.find(key=>Object.hasOwn(outputSchema.properties,key))
   const {questions}=JSON.parse(await readFile(join(cwd,'design_files/smart_questions/smart_questions.json'),'utf8'))
   calls.push([questions.goal.answer,field])
   if(field==='researchNeeds' && questions.goal.answer==='first')await release.promise
   return {result:{schemaVersion:1,[field]:[]}}
  }})
 t.after(async()=>{release.resolve();await scheduler.close();await f.close()})
 const publish=async answer=>{
  const state={questions:{goal:{prompt:'Goal',kind:'text',answer}}}
  const {commit}=await project.savePanel({skill:'smart_questions',state,eventId:answer})
  await scheduler.notify('',{checkpoint:commit})
  return commit
 }
 const first=await publish('first')
 await until(()=>calls.length===2,2000)
 const second=await publish('second')
 release.resolve()
 await until(()=>reviews.publicationQueue((queue,state)=>!queue.size && !state.activePublication,{readOnly:true}),4000)
 assert.deepEqual(errors,[])
 const firstFields=mode==='auto'?fields.slice(0,2):fields
 assert.deepEqual(calls,[...firstFields.map(field=>['first',field]),...fields.map(field=>['second',field])])
 const rows=await reviews.publicationQueue((_,state)=>Object.values(state.requests),{readOnly:true})
 assert.deepEqual(rows.filter(r=>r.revision.checkpoint===first).map(r=>[r.profile,r.status]),
  [['grounding','completed'],['reflection','stale'],...(mode==='auto'?[]:[['alignment','stale']])])
 assert.equal(rows.filter(r=>r.revision.checkpoint===second && r.status==='completed').length,3)
})

test('managed same-checkpoint pending automatic scope is replaced before execute while the active child settles',async()=>{
 const f=await fixture();let scheduler,release
 const barrier=new Promise(resolve=>{release=resolve}),calls=[],errors=[]
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'scope-queue-replace'})
  const reviews=api(f),focus={projectId:f.server.project.project.metadata.id,taskId:'old-task',paths:['design_files/smart_questions/smart_questions.json']}
  const claim=reviews.claimManagedReview
  reviews.claimManagedReview=async params=>{const r=await claim(params);if(r)calls.push(r);return r}
  let executing=false
  scheduler=createManagedReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>({mode:'auto',autoMergeWindowMs:30000}),
   execute:async()=>{if(calls.length===1){executing=true;await barrier}return {result:calls.at(-1).profile==='grounding'?{schemaVersion:1,inconsistencies:[]}:alignment}},onError:e=>errors.push(String(e))})
  await scheduler.requestDue({profiles:['grounding','alignment'],userContext:'Old task',investigationFocus:focus})
  await until(()=>executing,2000)
  await scheduler.requestDue({profiles:['alignment'],userContext:'Intermediate task',investigationFocus:{...focus,taskId:'intermediate'}})
  const latest={...focus,taskId:'latest-task'}
  await scheduler.requestDue({profiles:['alignment'],userContext:'Latest task',investigationFocus:latest})
  const state=await reviews.publicationQueue((_q,s)=>s)
  assert.deepEqual(state.agentPublications.map(r=>r.investigationFocus.taskId),['latest-task'])
  assert.deepEqual(state.activePublication.remainingProfiles,[])
  release()
  await until(async()=>calls.length===2 && await reviews.publicationQueue((_q,s)=>!s.activePublication && !s.agentPublications.length),2000)
  assert.deepEqual(calls.map(r=>[r.profile,r.investigationFocus.taskId]),[['grounding','old-task'],['alignment','latest-task']])
  assert.equal((await reviews.readReview({reviewId:calls[0].reviewId})).status,'completed','already executing child is not cancelled')
  assert.deepEqual(errors,[])
 }finally{release();await scheduler?.close();await f.close()}
})

for(const publication of ['changed','audit-only','older','human-joined'])test(`queued publication after Agent claim: ${publication}`,async t=>{
 const f=await fixture({focusedKit:true}),project=f.server.project,reviews=api(f)
 const gate=Promise.withResolvers(),calls=[],errors=[]
 let claimed
 const claim=reviews.claimManagedReview
 reviews.claimManagedReview=async params=>{
  claimed=await claim(params)
  await gate.promise
  return claimed
 }
 const scheduler=createManagedReviewScheduler({project,reviews,getPolicy:async()=>({mode:'auto',autoMergeWindowMs:30000}),
  execute:async({cwd})=>{
   const state=JSON.parse(await readFile(join(cwd,'design_files/smart_questions/smart_questions.json'),'utf8'))
   calls.push(state.questions.q.answer)
   return {result:alignment}
  },onError:e=>errors.push(String(e))})
 t.after(async()=>{gate.resolve();await scheduler.close();await f.close()})
 const save=async(answer,eventId)=>(await project.savePanel({skill:'smart_questions',eventId,
  state:{questions:{q:{prompt:'Which?',kind:'text',answer}}}})).commit
 const older=publication==='older'?await save('previous','prior-question'):undefined
 const original=await save('original','current-question')
 const request={profiles:['alignment'],userContext:'Check the current design'}
 await scheduler.requestDue(request)
 await until(()=>!!claimed,2000)
 assert.equal(claimed.revision.checkpoint,original)
 if(publication==='human-joined')await scheduler.requestManual({...request,requestId:'keep-original'})
 const checkpoint=older??await save(publication==='audit-only'?'original':'corrected','next-save')
 assert.notEqual(checkpoint,original)
 await scheduler.notify('',{checkpoint})
 gate.resolve()
 await until(()=>reviews.publicationQueue((_,state)=>!state.activePublication,{readOnly:true}),2000)
 assert.deepEqual(calls,publication==='changed'?[]:['original'])
 const result=await reviews.readReview({reviewId:claimed.reviewId})
 assert.equal(result.status,publication==='changed'?'interrupted':publication==='human-joined'?'stale':'completed')
 assert.deepEqual(errors,[])
})

test('managed scope changes after claim but before execute spend no model call on the obsolete request',async()=>{
 const f=await fixture();let scheduler,release
 const barrier=new Promise(resolve=>{release=resolve}),claimed=[],executed=[],errors=[]
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'scope-before-execute'})
  const reviews=api(f),focus={projectId:f.server.project.project.metadata.id,taskId:'obsolete',paths:['design_files/smart_questions/smart_questions.json']}
  const claim=reviews.claimManagedReview
  reviews.claimManagedReview=async params=>{const r=await claim(params);if(r){claimed.push(r);if(claimed.length===1)await barrier}return r}
  scheduler=createManagedReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>({mode:'auto',autoMergeWindowMs:30000}),
   execute:async input=>{executed.push(input.prompt);return {result:alignment}},onError:e=>errors.push(String(e))})
  await scheduler.requestDue({profiles:['alignment'],userContext:'Old task',investigationFocus:focus})
  await until(()=>claimed.length===1,2000)
  await scheduler.requestDue({profiles:['alignment'],userContext:'New task',investigationFocus:{...focus,taskId:'replacement'}})
  release()
  await until(async()=>claimed.length===2 && await reviews.publicationQueue((_q,s)=>!s.activePublication && !s.agentPublications.length),2000)
  assert.equal(executed.length,1);assert.match(executed[0],/"taskId":"replacement"/)
  const old=await reviews.readReview({reviewId:claimed[0].reviewId})
  assert.equal(old.status,'interrupted');assert.equal(old.resultDigest,undefined)
  assert.match(old.error,/scope changed before managed execution/)
  assert.deepEqual(errors,[])
 }finally{release();await scheduler?.close();await f.close()}
})


test('review correction: omitted managed scope is distinct',async()=>{
 const f=await fixture()
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'scope-correction'})
  const reviews=api(f),revision=await reviews.reviewRevision(await f.server.project.readWorkspace())
  const focus={projectId:f.server.project.project.metadata.id,taskId:'task-a',paths:['design_files/smart_questions/smart_questions.json']}
  const scoped=await reviews.claimManagedReview({profile:'alignment',ownerId:'owner',revision,exactPublication:true,userContext:'Scoped',investigationFocus:focus})
  await reviews.finishManagedReview({...identity(scoped),result:alignment})
  const plain=await reviews.claimManagedReview({profile:'alignment',ownerId:'owner',revision,exactPublication:true,userContext:'Default scope'})
  assert.ok(plain,'omitted focus must not match an earlier explicit scope')
  assert.equal(plain.investigationFocus,undefined)
  await reviews.finishManagedReview({...identity(plain),result:alignment})
  const back=await reviews.claimManagedReview({profile:'alignment',ownerId:'owner',revision,exactPublication:true,userContext:'Scoped again',investigationFocus:focus})
  assert.ok(back,'A to default to A must compare the newest request at the checkpoint')
  assert.notEqual(back.reviewId,scoped.reviewId)
  await reviews.finishManagedReview({...identity(back),result:alignment})

 }finally{await f.close()}
})

for(const source of ['explicit-publication',undefined])for(const phase of ['claimed','executing'])test(`review correction: managed ${source??'unknown'} publication survives a new task scope (${phase})`,async()=>{
 const f=await fixture();let scheduler,release
 const barrier=new Promise(resolve=>{release=resolve}),calls=[],errors=[]
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'protected-publication'})
  const reviews=api(f),claim=reviews.claimManagedReview
  let executing=false,policy={mode:'every-publication',autoMergeWindowMs:0}
  reviews.claimManagedReview=async params=>{const r=await claim(params);if(r){calls.push(r);if(calls.length===1&&phase==='claimed')await barrier}return r}
  const results={grounding:{schemaVersion:1,inconsistencies:[]},reflection:{schemaVersion:1,researchNeeds:[]},alignment}
  scheduler=createManagedReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>policy,
   execute:async()=>{const r=calls.at(-1);if(calls.length===1){executing=true;await barrier}return {result:results[r.profile]}},onError:e=>errors.push(String(e))})
  if(source)await scheduler.notify('Each published revision')
  else {
   const revision=await reviews.reviewRevision(await f.server.project.readWorkspace())
   await reviews.publicationQueue((_q,s)=>{s.activePublication={checkpoint:revision.checkpoint,revision,context:'Restored unknown source',exactPublication:true,remainingProfiles:['grounding','reflection','alignment']}})
   await scheduler.resumePending()
  }
  await until(()=>phase==='claimed'?calls.length===1:executing,2000)
  policy={mode:'auto',autoMergeWindowMs:0}
  await scheduler.configure()
  const focus={projectId:f.server.project.project.metadata.id,taskId:'new-task',paths:['design_files/smart_questions/smart_questions.json']}
  await scheduler.requestDue({profiles:['alignment'],investigationFocus:focus,userContext:'New task'})
  const pending=await reviews.publicationQueue((_q,s)=>s.activePublication)
  assert.deepEqual(pending.remainingProfiles,['reflection','alignment'],'explicit and unknown publication coverage must survive')
  if(source==='explicit-publication' && phase==='executing') {
   const view=await reviews.readPresentation({workspace:await f.server.project.readWorkspace()})
   assert.deepEqual(view.queuedProfiles,pending.remainingProfiles,'new task scope cannot suppress explicit coverage')
  }
  release()
  await until(async()=>await reviews.publicationQueue((_q,s)=>!s.activePublication&&!s.agentPublications?.length),2000)
  assert.deepEqual(calls.map(r=>[r.profile,r.dispatchSource]),[
   ['grounding',source],['reflection',source],['alignment',source],['alignment','agent-initiative']])
  assert.deepEqual(errors,[])
 }finally{release();await scheduler?.close();await f.close()}
})


test('review correction: exact manual replay precedes active joining',async()=>{
 const f=await fixture()
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'manual-replay-correction'})
  const reviews=api(f),focus={projectId:f.server.project.project.metadata.id,taskId:'task-a',paths:['design_files/smart_questions/smart_questions.json']}
  const revision=await reviews.publishedRevision((await f.server.project.readWorkspace()).checkpoint)
  const a=await reviews.claimManagedReview({profile:'alignment',ownerId:'owner',revision,exactPublication:true,manualRequestId:'manual-a',investigationFocus:focus,userContext:'A'})
  await reviews.finishManagedReview({...identity(a),result:alignment})
  const b=await reviews.claimManagedReview({profile:'alignment',ownerId:'owner',revision,exactPublication:true,manualRequestId:'manual-b',investigationFocus:focus,userContext:'B'})
  const replay=await reviews.prepareManualReviews({requestId:'manual-a',profiles:['alignment'],investigationFocus:focus,userContext:'Retry A'})
  assert.equal(replay.requests[0].reviewId,a.reviewId,'same manual ID must win over a newer running review')
  assert.equal(replay.requests[0].dispatch,false)
  await reviews.finishManagedReview({...identity(b),result:alignment})
 }finally{await f.close()}
})

test('review correction: retained explicit queue work does not supersede an Agent task',async()=>{
 const f=await fixture();let scheduler,release
 const barrier=new Promise(resolve=>{release=resolve}),calls=[],errors=[]
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'retained-explicit'})
  const reviews=api(f),claim=reviews.claimManagedReview
  let executing=false
  reviews.claimManagedReview=async params=>{const r=await claim(params);if(r)calls.push(r);return r}
  const results={grounding:{schemaVersion:1,inconsistencies:[]},reflection:{schemaVersion:1,researchNeeds:[]},alignment}
  scheduler=createManagedReviewScheduler({reviews,project:f.server.project,getPolicy:async()=>({mode:'auto',autoMergeWindowMs:0}),
   execute:async()=>{const r=calls.at(-1);if(calls.length===1){executing=true;await barrier}return {result:results[r.profile]}},onError:e=>errors.push(String(e))})
  const focus={projectId:f.server.project.project.metadata.id,taskId:'current-task',paths:['design_files/smart_questions/smart_questions.json']}
  await scheduler.requestDue({profiles:['grounding','alignment'],investigationFocus:focus,userContext:'Current task'})
  await until(()=>executing,2000)
  // The existing manual-preemption path retains a pass in this pending list.
  // Its position does not turn an explicit historical pass into a new task.
  await reviews.publicationQueue((_q,s)=>{const {checkpoint,revision}=s.activePublication;s.agentPublications.push({
   checkpoint,revision,context:'Retained publication',exactPublication:true,dispatchSource:'explicit-publication',remainingProfiles:['reflection']})})
  release()
  await until(async()=>calls.length===3 && await reviews.publicationQueue((_q,s)=>!s.activePublication&&!s.agentPublications.length),2000)
  assert.deepEqual(calls.map(r=>[r.profile,r.dispatchSource]),[
   ['grounding','agent-initiative'],['alignment','agent-initiative'],['reflection','explicit-publication']])
  assert.deepEqual(errors,[])
 }finally{release();await scheduler?.close();await f.close()}
})


for (const origin of ['queued', 'current']) test(`managed publication reuse (${origin}) requires the current method, depth and task input as well as the design evidence`, async () => {
  const f = await fixture()
  try {
    const reviews = api(f), project = f.server.project
    const policyRoot = join(designProjectRecordsRoot(f.options.projectRoot),'reviews')
    const results = []
    let original
    for (const [depth, userContext] of [
      ['standard','first'], ['standard','first'], ['thorough','first'], ['thorough','second'],
      ['thorough','second'], ['standard','first'],
    ]) {
      await writeDesignReviewPolicy(policyRoot,{mode:'auto',autoMergeWindowMs:30000,depth},f.options.projectRoot)
      const saved = await project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'identity-' + results.length})
      const revision = await reviews.publishedRevision(saved.commit)
      original ??= saved.commit
      assert.equal(await project.store.sameDesignEvidenceAt(original,saved.commit),true)
      const target = {profile:'alignment',ownerId:'owner',userContext,
        ...(origin==='queued' ? {dispatchSource:'automatic-publication',exactPublication:false,reuseUnchanged:true,revision} : {})}
      const request = await reviews.claimManagedReview(target)
      results.push(!!request)
      if (request) {
        assert.equal(request.revision.checkpoint, saved.commit)
        assert.equal(request.depth, depth)
        assert.ok(request.prompt.includes('requested language, otherwise the primary request language'))
        assert.ok(!request.prompt.includes('dominant language of the inspected originals'))
        await reviews.finishManagedReview({...identity(request),result:alignment})
      }
      assert.equal(await reviews.claimManagedReview(target),null,'a replay never duplicates the same published request')
    }
    assert.deepEqual(results,[true,false,true,true,false,true])
  } finally { await f.close() }
})
