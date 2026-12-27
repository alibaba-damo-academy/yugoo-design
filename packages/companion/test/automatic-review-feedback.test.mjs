import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile,appendFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DesignReviewPublicationQueue,DesignExecutionHandoffJournal,DesignJournalStorage,DesignAdvisoryJournal,computeAdvisoryReviewFeedback,OFFICIAL_GROUNDING_PROFILE} from '../../core/lib/index.js'
import {createManagedReviewScheduler} from '../src/managed-reviews.mjs'
import {createCompanionReviews} from '../src/reviews.mjs'
import {automaticReviewForegroundWaiting,startCompanion} from '../src/server.mjs'
import {partitionReviewConversation} from '../src/background-reviews.mjs'
import {fixture,threadId} from './fixture.mjs'
import {callCompanion} from '../src/connection-file.mjs'

const flush=async()=>{for(let i=0;i<150;i++)await Promise.resolve()}
async function until(check){const end=performance.now()+10000;while(performance.now()<end){if(await check())return;await new Promise(setImmediate)}throw Error('Focused review did not settle')}
function clock(t){let now=1000000;t.mock.timers.enable({apis:['setTimeout']});t.mock.method(Date,'now',()=>now)
 return {now:()=>now,async tick(ms=0){now+=ms;t.mock.timers.tick(ms);await flush()}}}

test('a main question opened during the merge window keeps its publication pending until observed completion',async t=>{
 const policy={mode:'auto',autoMergeWindowMs:1000}
 const raw={available:true,recordedStatus:'running',rows:[]}
 const reasons=[]
 const f=await managed(t,{getFeedback:async()=>{
  const view=partitionReviewConversation(raw,[],{connectionPath:'/private/connection.json'})
  const feedback=computeAdvisoryReviewFeedback({entries:[],policy,now:Date.now(),foregroundWaiting:automaticReviewForegroundWaiting(view)})
  reasons.push(feedback.reason)
  return feedback
 }})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure()
 await f.time.tick(800)
 raw.rows.push({id:'ask',label:'AskUserQuestion',role:'tool',questions:[{question:'Next?'}],status:'running'})
 await f.time.tick(200)
 assert.equal(reasons.at(-1),'foreground-waiting')
 const calls=reasons.length
 await f.time.tick(70778)
 assert.equal(reasons.length,calls)
 assert.equal(f.queue.size,1)
 assert.equal(f.calls.length,0)
 raw.rows[0].status='completed'
 await f.scheduler.resumeAutomatic();await f.time.tick()
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.deepEqual(f.calls.map(target=>target.revision.checkpoint),Array(3).fill(f.checkpoint))
 assert.equal(f.queue.size,0)
 assert.deepEqual(f.errors,[])
})

const backlogEntries=()=>['grounding','reflection','alignment'].map(profile=>({status:'pending',publishedAt:1000,
 advisory:{id:profile,profile:`design.${profile}/v1`,attention:'human-review',items:[{id:'one'},{id:'two'}]}}))
test('managed acceptance removes the item from the current unhandled count while retaining its stable cooldown',async t=>{
 const entries=backlogEntries()
 const f=await managed(t,{
  getFeedback:async input=>computeAdvisoryReviewFeedback({...input,entries,now:Date.now()})})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 Object.assign(entries[0],{status:'accepted',acceptanceReceiptId:'acceptance',executionStatus:'ready',
   actionReceipts:[{receiptId:'action',state:'ready'}]})
 Object.assign(entries[0].advisory,{schemaVersion:2,actionSpec:{kind:'bundle-revisions'}})
 await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.equal(f.calls.length,0);assert.equal(f.queue.size,1)
 await f.time.tick(23999);assert.equal(f.calls.length,0)
 await f.time.tick(1)
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.equal(f.calls.length,3)
})

async function managed(t,{getFeedback=async()=>({}),execute}={}){
 const root=await mkdtemp(join(tmpdir(),'automatic-review-feedback-'))
 await mkdir(join(root,'design_files'));await writeFile(join(root,'design_files/facts.json'),'{"saved":true}')
 const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim()}
 git('init','--quiet');git('add','design_files');git('-c','user.name=Test','-c','user.email=test@local','commit','--quiet','-m','Saved evidence')
 const checkpoint=git('rev-parse','HEAD'),policy={mode:'auto',autoMergeWindowMs:1000},queue=new DesignReviewPublicationQueue(policy),state={}
 const calls=[],settled=[],errors=[],time=clock(t)
 const revision={checkpoint},target={checkpoint,revision,context:'',exactPublication:true}
 const project={project:{root,metadata:{name:'test'}},refreshAccess:async()=>({writable:true}),readWorkspace:async()=>({checkpoint}),store:{sameDesignEvidenceAt:async()=>true}}
 const reviews={publicationQueue:async fn=>fn(queue,state),reviewRevision:async()=>revision,renewManagedOwner:async()=>{},
  claimManagedReview:async input=>{calls.push(input);return {reviewId:`review-${calls.length}`,profile:input.profile,revision,prompt:'Read saved evidence',schema:{},execution:{attemptId:`attempt-${calls.length}`}}},
  finishManagedReview:async input=>{settled.push(input)}}
 const scheduler=createManagedReviewScheduler({project,reviews,getPolicy:async()=>policy,getFeedback,
  execute:async request=>execute?execute(request,calls.length):{result:{}},onError:error=>errors.push(error)})
 t.after(async()=>{t.mock.timers.reset();t.mock.restoreAll();await scheduler.close();await rm(root,{recursive:true,force:true})})
 return {root,checkpoint,policy,queue,state,calls,settled,errors,time,scheduler,target,reviews,project}
}

test('publication and recovery reuse their queue snapshot and observation never rewrites it',async t=>{
 const f=await managed(t)
 let writes=0,reads=0
 const reduce=f.reviews.publicationQueue
 f.reviews.publicationQueue=(fn,options)=>{
  if(options?.readOnly) reads++
  else writes++
  return reduce(fn)
 }
 const access=t.mock.method(f.project,'refreshAccess')
 await f.scheduler.notify('',{checkpoint:f.checkpoint})
 assert.equal(writes,1)
 assert.equal(reads,0)
 assert.equal(access.mock.callCount(),1)
 await f.scheduler.resumePending()
 assert.equal(writes,2)
 assert.equal(reads,0)
 await f.time.tick(1000)
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.ok(reads>=4)
 assert.deepEqual(f.errors,[])
})

test('reopening a live pass leaves the next profile with its owner and respects new advice',async t=>{
 const entries=[]
 const f=await managed(t,{getFeedback:async input=>computeAdvisoryReviewFeedback({...input,
  entries,maxSuggestions:1,now:Date.now()})})
 const active={...f.target,dispatchSource:'automatic-publication',runningProfile:'grounding',
  remainingProfiles:['reflection','alignment']}
 f.state.activePublication=active
 const original={profile:'grounding',revision:active.revision,dispatchSource:active.dispatchSource,status:'running',
  execution:{kind:'managed',ownerId:'original',expiresAt:f.time.now()+60000}}
 f.state.requests={original}
 await f.scheduler.resumePending()
 await f.time.tick(1000)
 assert.deepEqual(f.calls.map(x=>x.profile),[],'reopening must not start reflection while grounding is running')
 assert.equal(active.runningProfile,'grounding')
 original.status='completed'
 entries.push(backlogEntries()[0])
 await f.time.tick(60000)
 assert.equal(f.calls.length,0,'the first result has filled the suggestion limit')
 entries[0].status='rejected'
 await f.scheduler.resumeAutomatic()
 await f.time.tick()
 await until(()=>f.settled.length===2&&!f.state.activePublication)
 assert.deepEqual(f.calls.map(x=>x.profile),['reflection','alignment'])
 assert.deepEqual(f.errors,[])
})

test('after losing the live owner, resume only unclaimed profiles without another save',async t=>{
 const f=await managed(t)
 f.state.activePublication={...f.target,runningProfile:'grounding',remainingProfiles:['reflection','alignment']}
 f.state.requests={original:{profile:'grounding',revision:f.target.revision,status:'running',
  execution:{kind:'managed',ownerId:'original',expiresAt:f.time.now()+60000}}}
 await f.scheduler.resumePending()
 await f.time.tick(60000)
 assert.equal(f.calls.length,0)
 await f.time.tick(1)
 await until(()=>f.settled.length===2&&!f.state.activePublication)
 assert.deepEqual(f.calls.map(x=>x.profile),['reflection','alignment'])
 assert.deepEqual(f.errors,[])
})

test('a new save can release its own foreground wait behind another live manual review',async t=>{
 let waiting=true
 const f=await managed(t,{getFeedback:async ({manual})=>waiting&&!manual
  ? {reason:'foreground-waiting',waitForChange:true} : {}})
 f.project.publicationSource='publishing-window'
 f.state.activePublication={...f.target,manualRequestId:'human',runningProfile:'alignment',remainingProfiles:[]}
 f.state.requests={original:{profile:'alignment',revision:f.target.revision,manualRequestId:'human',status:'running',
  execution:{kind:'managed',ownerId:'original',expiresAt:f.time.now()+60000}}}
 await f.scheduler.notify()
 assert.equal(f.queue.latest().publicationSource,f.project.publicationSource)
 waiting=false
 await f.scheduler.resumeAutomatic()
 assert.equal(f.queue.latest().publicationSource,undefined)
 await f.time.tick(1000)
 assert.equal(f.calls.length,0)
 assert.equal(f.state.activePublication.runningProfile,'alignment')
})

test('foreground recovery only revisits this parent’s holds and preserves the merge deadline',async t=>{
 let observations=0
 const f=await managed(t,{getFeedback:async()=>{observations++;return {}}})
 f.project.publicationSource='other'
 const recover=()=>f.scheduler.resumeAutomatic({heldOnly:true})
 const before=t.mock.method(f.reviews,'publicationQueue')
 await recover()
 f.queue.publish({...f.target,publicationSource:'original'},f.time.now())
 await f.time.tick(600)
 await recover()
 assert.equal(observations,0)
 assert.ok(before.mock.calls.every(call=>call.arguments[1]?.readOnly))
 assert.equal(f.queue.latest().publicationSource,'original')
 f.project.publicationSource='original'
 await recover()
 assert.equal(observations,1)
 assert.equal(f.queue.latest().publicationSource,undefined)
 await recover()
 assert.equal(observations,1)
 await f.time.tick(399)
 assert.equal(f.calls.length,0)
 await f.time.tick(1)
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.deepEqual(f.errors,[])
})

test('managed wait leaves publication unconsumed and resumeAutomatic adds no clarity job',async t=>{
 let waiting=true,calls=0
 const f=await managed(t,{getFeedback:async()=>{calls++;return {waitForChange:waiting}}})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 assert.equal(f.queue.size,1);assert.equal(f.calls.length,0)
 await f.time.tick(600000);assert.equal(calls,1)
 waiting=false;await f.scheduler.resumeAutomatic();await f.time.tick()
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.deepEqual(f.calls.map(x=>x.profile),['grounding','reflection','alignment'])
 assert.equal(f.errors.length,0)
})

test('managed actual pressure retains all three profiles until a disposition event',async t=>{
 const entries=backlogEntries()
 const f=await managed(t,{getFeedback:async input=>computeAdvisoryReviewFeedback({...input,entries,now:Date.now()})})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 await f.time.tick(600000);assert.equal(f.calls.length,0);assert.equal(f.queue.size,1)
 entries[0].status='deferred'
 await f.scheduler.resumeAutomatic();await f.time.tick(600000)
 assert.equal(f.calls.length,0,'Later is still unhandled workload')
 entries[0].status='rejected'
 await f.scheduler.resumeAutomatic();await f.time.tick()
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.deepEqual(f.calls.map(x=>x.profile),['grounding','reflection','alignment'])
 assert.equal(f.errors.length,0)
})

test('managed checks new feedback before consuming remaining profiles and lets manual pass the held work',async t=>{
 let holding=false,holdAfterRun=true
 const f=await managed(t,{getFeedback:async({manual})=>({waitForChange:holding&&!manual}),
  execute:async()=>{if(holdAfterRun)holding=true;return {result:{}}}})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 await until(()=>f.settled.length===1&&f.state.activePublication?.remainingProfiles.length===2)
 assert.deepEqual(f.state.activePublication.remainingProfiles,['reflection','alignment'])
 assert.equal((await f.scheduler.requestManual({requestId:'explicit',profiles:['alignment']})).outcome,'accepted')
 await until(async()=>{await f.time.tick();return f.settled.length===2&&!f.state.activePublication})
 assert.equal(f.calls[1].manualRequestId,'explicit')
 assert.deepEqual(f.state.agentPublications[0].remainingProfiles,['reflection','alignment'])
 holding=false;holdAfterRun=false
 await f.scheduler.resumeAutomatic();await f.time.tick()
 await until(async()=>{await f.time.tick();return f.settled.length===4&&!f.state.activePublication})
 assert.equal(f.calls[2].profile,'reflection')
 assert.equal(f.calls.filter(x=>x.profile==='grounding').length,1)
})

test('managed cooldown preserves quiet-window dueAt and a fixed later feedback deadline',async t=>{
 const deadline=1005000
 const f=await managed(t,{getFeedback:async()=>({notBefore:deadline})})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 assert.equal(f.queue.size,1);assert.equal(f.calls.length,0)
 await f.time.tick(3999);assert.equal(f.calls.length,0)
 await f.time.tick(1)
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.equal(f.errors.length,0)
})

test('managed manual recheck joins its actual running child instead of duplicating it',async t=>{
 let release
 const f=await managed(t,{execute:async()=>{await new Promise(resolve=>{release=resolve});return {result:{}}}})
 f.queue.publish({...f.target,profiles:['alignment']},f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 await until(()=>!!release)
 try {
  const request=await f.scheduler.requestManual({requestId:'same-running-profile',profiles:['alignment']})
  assert.equal(request.outcome,'noop')
  assert.equal(f.state.manualPublications?.length??0,0)
 } finally {release()}
 await until(async()=>{await f.time.tick();return f.settled.length===1&&!f.state.activePublication})
 assert.equal(f.calls.length,1)
})

test('managed feedback read failure retains its target and waits for an ordinary recovery event',async t=>{
 let failed=true,calls=0
 const f=await managed(t,{getFeedback:async()=>{calls++;if(failed)throw Error('journal unavailable');return {}}})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 await until(()=>f.errors.length===1)
 assert.equal(f.queue.size,1);assert.equal(f.calls.length,0)
 await f.time.tick(600000);assert.equal(calls,1)
 failed=false;await f.scheduler.resumeAutomatic();await f.time.tick()
 await until(()=>f.settled.length===3&&!f.state.activePublication)
})

test('a failed managed profile admission still leaves independent remaining profiles runnable',async t=>{
 const f=await managed(t),claim=f.reviews.claimManagedReview
 f.reviews.claimManagedReview=async input=>{if(input.profile==='grounding')throw Error('profile admission failed');return claim(input)}
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 await until(async()=>{await f.time.tick();return f.settled.length===2&&!f.state.activePublication?.runningProfile})
 assert.deepEqual(f.calls.map(x=>x.profile),['reflection','alignment'])
 assert.deepEqual(f.state.activePublication.remainingProfiles,['grounding'])
 await f.time.tick(600000)
 assert.equal(f.errors.length,1)
 f.reviews.claimManagedReview=claim
 await f.scheduler.resumePending();await f.time.tick()
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.deepEqual(f.calls.map(x=>x.profile),['reflection','alignment','grounding'])
})

test('managed close joins the final queue write after its finite child has settled',async t=>{
 const f=await managed(t),reduce=f.reviews.publicationQueue
 let finalizing=false,release,closed=false
 const barrier=new Promise(resolve=>{release=resolve})
 f.reviews.publicationQueue=async fn=>{
  const result=await reduce(fn)
  if(f.settled.length===1&&!f.state.activePublication){finalizing=true;await barrier}
  return result
 }
 f.queue.publish({...f.target,profiles:['alignment']},f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 await until(()=>finalizing)
 t.mock.timers.reset()
 const closing=f.scheduler.close().then(()=>{closed=true})
 try {await flush();assert.equal(closed,false)}finally{release()}
 await closing
 assert.equal(closed,true)
})

test('managed close joins an already admitted notification write',async t=>{
 const f=await managed(t),reduce=f.reviews.publicationQueue
 let writing=false,release,closed=false
 const barrier=new Promise(resolve=>{release=resolve})
 f.reviews.publicationQueue=async fn=>{const result=await reduce(fn);writing=true;await barrier;return result}
 const notifying=f.scheduler.notify('',f.target)
 await until(()=>writing)
 t.mock.timers.reset()
 const closing=f.scheduler.close().then(()=>{closed=true})
 try {await flush();assert.equal(closed,false)}finally{release()}
 await notifying;await closing
 assert.equal(closed,true)
})

test('a foreground wait arriving during a finite managed reviewer never cancels that running child',async t=>{
 let waiting=false,release,activeSignal
 const f=await managed(t,{getFeedback:async()=>({waitForChange:waiting}),execute:async request=>{
  activeSignal=request.signal;await new Promise(resolve=>{release=resolve});return {result:{}}
 }})
 f.queue.publish({...f.target,profiles:['grounding']},f.time.now());await f.scheduler.configure();await f.time.tick(1000)
 await until(()=>!!release)
 waiting=true;await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.equal(activeSignal.aborted,false)
 release();await until(()=>f.settled.length===1&&!f.state.activePublication)
 assert.equal(f.errors.length,0)
})

test('server foreground evidence excludes background questions and queued/unknown input',()=>{
 const raw={available:true,recordedStatus:'running',rows:[{id:'review-question',role:'tool',questions:[{id:'q'}],status:'running',nativeBackground:true}]}
 const partition=partitionReviewConversation(raw,[],{connectionPath:'/private/connection.json'})
 const ask={role:'tool',questions:[{id:'a'}],status:'running'}
 const current=rows=>automaticReviewForegroundWaiting({conversation:{...raw,rows:[ask,{role:'user',text:'next task'},...rows]}})
 assert.equal(current([]),false)
 assert.equal(current([{...ask,status:'completed'}]),false)
 assert.equal(current([{...ask}]),true)
 assert.equal(automaticReviewForegroundWaiting(partition),false)
 assert.equal(automaticReviewForegroundWaiting({conversation:{...raw,rows:[{id:'main-question',role:'tool',questions:[{id:'q'}],status:'running'}]}}),true)
 for(const submission of ['queued','queued_for_resume','accepted','unknown'])assert.equal(automaticReviewForegroundWaiting({conversation:{available:true,recordedStatus:'running',rows:[],messageDeliveries:[{submission,consumption:'pending'}]}}),false)
 assert.equal(automaticReviewForegroundWaiting({conversation:{...raw,available:false}}),false)
})

test('server only treats the latest unresolved definite user non-submission as blocked',()=>{
 const failed={id:'failed',createdAt:'2026-12-01T00:00:00Z',submission:'not_submitted',consumption:'unconfirmed'}
 const value={available:true,recordedStatus:'completed',rows:[],messageDeliveries:[failed]}
 assert.equal(automaticReviewForegroundWaiting({conversation:value}),true)
 assert.equal(automaticReviewForegroundWaiting({conversation:{...value,messageDeliveries:[{...failed,consumption:'consumed'}]}}),false)
 assert.equal(automaticReviewForegroundWaiting({conversation:{...value,rows:[{role:'user',timestamp:'2026-12-01T00:00:01Z'}]}}),false)
 const accepted={id:'retry',createdAt:'2026-12-01T00:00:02Z',submission:'queued',consumption:'pending'}
 assert.equal(automaticReviewForegroundWaiting({conversation:{...value,messageDeliveries:[accepted,failed]}}),false,'updated native IDs need not retain insertion order')
})

test('no-work and paused feedback require no review-registry scan or unrelated workspace/settings reads',async t=>{
 const root=await mkdtemp(join(tmpdir(),'review-feedback-empty-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const unnecessary=async()=>{throw Error('Unrelated read')}
 const project={project:{root,metadata:{id:'empty-project'}},kit:{name:'fixture',version:'1.0',skills:[]},readWorkspace:unnecessary}
 let settingsNeeded=false
 const reviews=createCompanionReviews({project,stateRoot:join(root,'local'),threadId:'00000000-0000-4000-8000-000000000001',
  getSettings:()=>settingsNeeded?{maxSuggestions:1}:unnecessary()})
 const registryRoot=join(root,'local','empty-project');await mkdir(registryRoot,{recursive:true})
 await writeFile(join(registryRoot,'reviews-00000000-0000-4000-8000-000000000001.json'),'deliberately invalid registry; feedback does not need it')
 const policy={mode:'auto',autoMergeWindowMs:30000}
 assert.equal((await reviews.readAutomaticFeedback({policy})).reason,'ready')
 assert.equal((await reviews.readAutomaticFeedback({policy,foregroundWaiting:true})).waitForChange,true)
 assert.equal((await reviews.readAutomaticFeedback({policy:{...policy,mode:'off'},manual:true})).reason,'manual')
 const journal=new DesignAdvisoryJournal(new DesignJournalStorage(join(root,'design_records','reviews')))
 await journal.publish('project:empty-project',{schemaVersion:1,id:'held',profile:OFFICIAL_GROUNDING_PROFILE,resultRef:'result',inputs:[{source:'fixture',revision:'saved'}],
  kind:'reminder',attention:'human-review',summary:'Check fact',items:[{id:'one',title:'Finding',detail:'Fact',references:['design_files/facts.json']}],
  acceptanceInstruction:'Read',blocksConversation:false,authorizesDesignWrite:false})
 assert.equal((await reviews.readAutomaticFeedback({policy,manual:true})).reason,'manual')
 assert.equal((await reviews.readAutomaticFeedback({policy:{...policy,mode:'off'}})).reason,'policy-off')
 assert.equal((await reviews.readAutomaticFeedback({policy,foregroundWaiting:true})).reason,'foreground-waiting')
 settingsNeeded=true
 assert.equal((await reviews.readAutomaticFeedback({policy})).reason,'backlog','count ceiling needs settings but no review-registry scan')
})

test('the suggestion ceiling pauses new reviews without hiding current advice, reviving old advice or writing to the Journal',async t=>{
 const root=await mkdtemp(join(tmpdir(),'review-feedback-journal-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const projectId='feedback-project',threadId='00000000-0000-4000-8000-000000000001'
 const storage=new DesignJournalStorage(join(root,'design_records','reviews')),journal=new DesignAdvisoryJournal(storage),conversation=`project:${projectId}`
 const advice=(id,profile,inputs=[{source:'fixture',revision:'saved'}])=>({schemaVersion:1,id,profile,resultRef:`result-${id}`,inputs,kind:'reminder',attention:'human-review',summary:'Verify evidence',
  items:[{id:'i',title:'Finding',detail:'Saved fact',references:['design_files/facts.json']}],acceptanceInstruction:'Read before action',blocksConversation:false,authorizesDesignWrite:false})
 await journal.publish(conversation,advice('old','design.grounding/v1'))
 await journal.publish(conversation,advice('stale','design.grounding/v2',[{source:'design-worktree',revision:'wrong-evidence'}]))
 await journal.publish(conversation,advice('reflection','design.reflection/v1'))
 await journal.publish(conversation,advice('alignment','design.alignment/v1'))
 const project={project:{root,metadata:{id:projectId}},kit:{name:'fixture',version:'1.0',skills:[]},
  readWorkspace:async()=>({checkpoint:'a'.repeat(40),worktreeRevision:'current-live'}),store:{designEvidenceRevisionAt:async()=> 'current-evidence'}}
 let maxSuggestions=1
 const reviews=createCompanionReviews({project,stateRoot:join(root,'local'),threadId,getSettings:()=>({maxSuggestions})})
 const before=await storage.read(conversation)
 const policy={mode:'auto',autoMergeWindowMs:30000}
 const result=await reviews.readAutomaticFeedback({policy})
 assert.equal(result.counts.pendingEntries,3,'stale remains unresolved; full selection excludes only the older grounding')
 assert.equal(result.counts.pendingItems,3)
 assert.equal(result.reason,'backlog')
 assert.equal(result.waitForChange,true)
 const entries=await reviews.listAdvisories()
 assert.deepEqual(entries.map(({advisory,stale})=>[advisory.id,stale]).sort(),[
  ['alignment',false],['reflection',false],['stale',true],
 ])
 maxSuggestions=4
 assert.equal((await reviews.readAutomaticFeedback({policy})).waitForChange,false,'raising the ceiling releases the backlog without handling any item')
 assert.equal((await storage.read(conversation)).revision,before.revision)
})

test('Companion keeps unhandled count stable across unrelated and relevant source saves',async t=>{
 const root=await mkdtemp(join(tmpdir(),'feedback-native-pins-'));t.after(()=>rm(root,{recursive:true,force:true}))
 await mkdir(join(root,'design_files'))
 const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim()}
 git('init','--quiet');git('config','user.name','Test');git('config','user.email','test@local')
 const profiles=['grounding','reflection','alignment'],facts=Object.fromEntries(profiles.flatMap(p=>[[`${p}One`,false],[`${p}Two`,false]]))
 let checkpoint
 const save=async()=>{await writeFile(join(root,'design_files/facts.json'),JSON.stringify(facts));git('add','design_files');git('commit','--quiet','--allow-empty','-m','Saved');checkpoint=git('rev-parse','HEAD')}
 await save();const original=checkpoint,projectId='pins-project',threadId='00000000-0000-4000-8000-000000000001'
 const storage=new DesignJournalStorage(join(root,'design_records','reviews')),journal=new DesignAdvisoryJournal(storage)
 const requests={}
 for(const profile of profiles){
  requests[profile]={input:{runId:profile,resultId:'result'},revision:{checkpoint:original}}
  await journal.publish(`project:${projectId}`,{schemaVersion:1,id:`${profile}/result`,profile:`design.${profile}/v1`,resultRef:'result',inputs:[{source:'design-worktree',revision:'old'}],
   kind:'reminder',attention:'human-review',summary:'Review',items:['One','Two'].map(id=>({id,title:id,detail:'Saved rule',references:[`design_files/facts.json#/${profile}${id}`]})),
   acceptanceInstruction:'Check',blocksConversation:false,authorizesDesignWrite:false})
 }
 const local=join(root,'local');await mkdir(join(local,projectId),{recursive:true})
 await writeFile(join(local,projectId,`reviews-${threadId}.json`),JSON.stringify({schemaVersion:1,projectId,threadId,sequence:0,notifications:{},requests}))
 const project={project:{root,metadata:{id:projectId}},kit:{name:'test',version:'1',skills:[]},readWorkspace:async()=>({checkpoint,worktreeRevision:'live'})}
 const reviews=createCompanionReviews({project,stateRoot:local,threadId}),policy={mode:'auto',autoMergeWindowMs:30000}
 const read=()=>reviews.readAutomaticFeedback({policy,now:Date.now()+600000})
 const journalBefore=await storage.read(`project:${projectId}`)
 await save();assert.equal((await read()).reason,'backlog','audit commit cannot erase workload')
 facts.unrelated=true;await save();assert.equal((await read()).counts.pendingItems,6)
 facts.groundingOne=true;await save();assert.equal((await read()).counts.pendingItems,6,'source changes do not handle user suggestions')
 assert.equal((await read()).waitForChange,true)
 facts.groundingTwo=true;await save();assert.equal((await read()).reason,'backlog')
 assert.equal((await read()).counts.pendingItems,6)
 assert.equal((await storage.read(`project:${projectId}`)).revision,journalBefore.revision,'relevance does not resolve journal advice')
})

test('managed convex cooldown keeps its first anchor when later saves only replace the queued target',async t=>{
 const entries=[{status:'pending',advisory:{id:'pending',profile:'design.grounding/v1',attention:'human-review',items:[{id:'a'},{id:'b'}]}}]
 const f=await managed(t,{getFeedback:async input=>
  computeAdvisoryReviewFeedback({...input,entries,maxSuggestions:4,now:Date.now()})})
 const anchor=f.time.now()
 f.queue.publish({...f.target,checkpoint:'first',revision:{checkpoint:'first'}},anchor);await f.scheduler.configure()
 await f.time.tick(500)
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure()
 assert.equal(f.queue.feedbackAnchorAt,anchor)
 await f.time.tick(3499);assert.equal(f.calls.length,0)
 await f.time.tick(1)
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.deepEqual(f.calls.map(item=>item.revision.checkpoint),Array(3).fill(f.checkpoint))
})

test('managed count ceiling keeps Later unhandled and a dynamic M change re-evaluates the held target',async t=>{
 let maximum=2
 const entries=[{status:'deferred',advisory:{id:'later',profile:'design.grounding/v1',attention:'human-review',items:[{id:'a'},{id:'b'}]}}]
 let feedbackCalls=0
 const f=await managed(t,{getFeedback:async input=>{
  feedbackCalls++;return computeAdvisoryReviewFeedback({...input,entries,maxSuggestions:maximum,now:Date.now()})
 }})
 f.queue.publish(f.target,f.time.now());await f.scheduler.configure()
 assert.equal(f.calls.length,0)
 const heldCalls=feedbackCalls
 await f.time.tick(600000)
 assert.equal(feedbackCalls,heldCalls,'ceiling arms no retry timer')
 maximum=4
 await f.scheduler.resumeAutomatic();await f.time.tick()
 await until(()=>f.settled.length===3&&!f.state.activePublication)
 assert.equal(f.calls.length,3)
})

test('successful zero-finding native completion persists a stable anchor across reads and later saves',async t=>{
 const f=await fixture(),call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 t.after(()=>f.close())
 await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'zero-review-anchor'})
 const reviews=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
 const manual=await reviews.prepareManualReviews({requestId:'zero-findings-anchor',profiles:['alignment'],executionMode:'foreground'})
 let now=Date.now();t.mock.method(Date,'now',()=>now)
 assert.equal((await reviews.submitReview({reviewId:manual.requests[0].reviewId,result:{schemaVersion:1,questions:[]}})).status,'completed')
 const completedAt=now,policy={mode:'auto',autoMergeWindowMs:1000}
 const feedback=()=>reviews.readAutomaticFeedback({policy})
 assert.equal(await reviews.publicationQueue(queue=>queue.feedbackAnchorAt),completedAt)
 assert.equal((await feedback()).intervalMs,1000,'n=0 preserves the configured normal cadence')
 const storage=new DesignJournalStorage(join(f.options.projectRoot,'design_records','reviews'))
 const journal=new DesignAdvisoryJournal(storage),projectId=f.server.project.project.metadata.id
 await journal.publish(`project:${projectId}`,{schemaVersion:1,id:'older-pending',profile:'design.grounding/v1',resultRef:'result',inputs:[{source:'fixture',revision:'saved'}],
  kind:'reminder',attention:'human-review',summary:'Check fact',items:[{id:'one',title:'Finding',detail:'Fact',references:['design_files/smart_questions/smart_questions.json']}],
  acceptanceInstruction:'Read',blocksConversation:false,authorizesDesignWrite:false})
 assert.equal((await feedback()).notBefore,completedAt+1563)
 now+=300
 assert.equal((await feedback()).notBefore,completedAt+1563,'reading never postpones the deadline')
 const saved=await f.server.project.savePanel({skill:'smart_questions',state:{questions:{goal:{prompt:'Goal',kind:'text',answer:'updated'}}},eventId:'after-zero-review'})
 const revision=await reviews.publishedRevision(saved.commit)
 await reviews.publicationQueue(queue=>queue.publish({checkpoint:saved.commit,revision,context:'',exactPublication:true},now))
 assert.equal((await feedback()).notBefore,completedAt+1563,'new saves only replace the pending target')
})

async function publishPending(f,count=1,id='still-unhandled'){
 const storage=new DesignJournalStorage(join(f.options.projectRoot,'design_records','reviews'))
 const journal=new DesignAdvisoryJournal(storage),projectId=f.server.project.project.metadata.id
 await journal.publish(`project:${projectId}`,{schemaVersion:1,id,profile:'design.grounding/v1',resultRef:id,inputs:[{source:'fixture',revision:'original'}],
  kind:'reminder',attention:'human-review',summary:'Check '+id,items:Array.from({length:count},(_,i)=>({id:'item-'+i,title:'Finding '+i,detail:'Saved fact '+id,references:['design_files/smart_questions/smart_questions.json']})),
  acceptanceInstruction:'Read before action',blocksConversation:false,authorizesDesignWrite:false})
}

test('native automatic prepare cannot bypass the count ceiling',async t=>{
 const f=await fixture(),call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 t.after(()=>f.close())
 await call('updateSettings',{maxSuggestions:1})
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:0}})
 await publishPending(f)
 await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'held-native-prepare'})
 const single=await call('prepareReview',{profile:'alignment'})
 assert.equal(single.outcome,'deferred');assert.equal(single.feedback.reason,'backlog');assert.deepEqual(single.requests,[])
 const batch=await call('prepareReviews',{profiles:['grounding','reflection','alignment']})
 assert.equal(batch.outcome,'deferred');assert.deepEqual(batch.requests,[])
 const manual=await call('recheckReviews',{requestId:'human-ceiling-bypass',profiles:['alignment']})
 assert.equal(manual.requests.length,1,'explicit human recheck remains available')
 const reused=await call('prepareReviews')
 assert.equal(reused.outcome,'deferred');assert.deepEqual(reused.requests,[],'existing prepared batch requests cannot bypass the count ceiling')
 assert.equal(f.messages.length,0)
 await call('updateSettings',{maxSuggestions:2})
 assert.equal(f.messages.length,0)
})

const reviewResearchState={
 rounds:{'R-001':{round_id:'R-001',stage:'identified',topic:'Research evidence',
  directions:{'D-001':{direction_id:'D-001',title:'Evidence',research_points:['Read primary sources']}},direction_order:['D-001']}},
 round_order:['R-001'],current_round_id:'R-001'}

for(const mode of ['must_edit','user_continue','multiple_bundles'])test('native preparation observes '+mode,async t=>{
 const f=await fixture({withTranscript:true,focusedKit:true,smartQuestionsMode:'main',researchMode:'main'})
 t.after(()=>f.close())
 const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 const event=payload=>appendFile(f.options.transcriptPath,JSON.stringify({type:'event_msg',payload})+'\n')
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:0}})
 await event({type:'task_started',turn_id:'turn-1'})
 await event({type:'user_message',message:'Prepare the next decision'})
 const research=mode==='user_continue',skill=research?'research':'smart_questions'
 const state=research?reviewResearchState:{questions:{q:{prompt:'Which?',kind:'text',answer:'',detail:''}}}
 const writer=await startCompanion(f.options)
 const write=(method,params)=>callCompanion(writer.connectionPath,{method,params})
 let invocationId
 try {
  invocationId=(await write('beginMainBundle',{skill,...(mode==='multiple_bundles'?{user_request_scope:mode}:{})})).invocationId
  const folder=join(f.options.projectRoot,'design_files',skill)
  await mkdir(folder,{recursive:true})
  await writeFile(join(folder,skill+'.json'),JSON.stringify(state))
  await write('finishMainBundle',{invocationId,scope:'state',outcome:'pause'})
 }finally{await writer.close()}
 const answer=()=>call('savePanel',{skill,state:{questions:{q:{...state.questions.q,answer:'Yes'}}},eventId:'answer',includeDerivedStatus:false})
 if(mode==='multiple_bundles')await answer()
 if(mode==='must_edit')await event({type:'user_message',message:'Acknowledged'})
 if(research)await event({type:'user_message',message:'Task finished',origin:{kind:'task-notification'}})
 const handoff=await f.server.project.pendingReviewHandoff(invocationId)
 assert.equal(handoff,mode==='multiple_bundles'?undefined:mode)
 const one=await call('prepareReview',{profile:'grounding'})
 const batch=await call('prepareReviews',{profiles:['reflection','alignment']})
 assert.equal(one.outcome,'deferred')
 assert.equal(one.dispatch,false)
 assert.equal(one.feedback.reason,'foreground-waiting')
 assert.deepEqual(batch.requests,[])
 assert.equal(batch.feedback.reason,'foreground-waiting')
 if(mode==='must_edit'){
  const mixed=await call('prepareReviews',{profiles:['clarity','alignment']})
  assert.deepEqual(mixed.requests.map(r=>[r.profile,r.dispatch]),[['clarity',true]])
  const manual=await call('recheckReviews',{requestId:'explicit-user-recheck',profiles:['reflection'],executionMode:'foreground'})
  assert.equal(manual.requests.length,1)
  assert.equal(manual.requests[0].dispatch,true)
  assert.equal((await call('prepareReview',{profile:'alignment'})).feedback.reason,'foreground-waiting')
 }
 if(mode==='multiple_bundles')await event({type:'task_complete',turn_id:'turn-1'})
 else if(research)await event({type:'user_message',message:'Proceed'})
 else await answer()
 const after=await call('prepareReviews')
 assert.equal(after.requests.length,3)
 assert.ok(after.requests.every(r=>r.dispatch))
 assert.deepEqual(f.messages,[])
})

async function managedServer(t,options={}){
 const executed=[]
 const serverOptions={backgroundReviews:true,reviewExecutor:async({outputSchema})=>{
  const field=['inconsistencies','researchNeeds','questions'].find(key=>Object.hasOwn(outputSchema.properties,key))
  executed.push(field)
  return {result:{schemaVersion:1,[field]:[]}}
 }}
 const f=await fixture({focusedKit:true,...options,serverOptions})
 t.after(()=>f.close())
 const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 const reviews=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId,managedExecution:true})
 const registry=join(f.options.stateRoot,f.server.project.project.metadata.id,'reviews-managed.json')
 const settled=()=>t.waitFor(async()=>{
  const state=JSON.parse(await readFile(registry,'utf8'))
  assert.equal(state.publicationQueue.pending.length,0)
  assert.equal(state.activePublication,undefined)
  assert.ok(Object.values(state.requests).some(r=>r.execution?.kind==='managed'))
  for(const row of Object.values(state.requests))assert.equal(row.status,'completed',row.error)
 },{timeout:15000})
 return {f,call,reviews,executed,settled,serverOptions}
}

// The original service has never read the new invocation. Its first scheduling
// decision must observe the writer's foreground handoff without a workspace read.
async function peerHandoff(t,options,publish){
 const {f,call,reviews,executed,settled,serverOptions}=await managedServer(t,options)
 const project=f.server.project
 const latest=()=>reviews.publicationQueue(queue=>queue.latest(),{readOnly:true})
 const policy={mode:'auto',autoMergeWindowMs:0}
 await call('updateReviewPolicy',{policy})
 const writer=await startCompanion({...f.options,...serverOptions})
 const write=(method,params)=>callCompanion(writer.connectionPath,{method,params})
 let checkpoint
 try{
  checkpoint=await publish(f,write)
  assert.ok(checkpoint)
  await t.waitFor(async()=>assert.equal((await latest())?.checkpoint,checkpoint),{timeout:10000})
  await write('updateReviewPolicy',{policy})
 }finally{await writer.close()}
 const held=async()=>{
  assert.equal((await latest())?.publicationSource,project.publicationSource)
  assert.deepEqual(executed,[])
 }
 await held()
 const reconfigure=async()=>{
  await call('updateReviewPolicy',{policy})
  await held()
 }
 return {f,call,held,checkpoint,reconfigure,reviews,serverOptions,completed:async(expected=checkpoint)=>{
  await settled()
  assert.deepEqual(executed.sort(),['inconsistencies','questions','researchNeeds'])
  const targets=await reviews.publicationQueue((_,state)=>Object.values(state.requests).map(row=>row.revision.checkpoint),{readOnly:true})
  assert.deepEqual(targets,Array(3).fill(expected))
  // The three review records advance HEAD independently of design publications.
  const history=spawnSync('git',['rev-list',expected+'..HEAD','--','design_files'],{cwd:f.options.projectRoot,encoding:'utf8'})
  assert.equal(history.status,0,history.stderr)
  assert.equal(history.stdout,'')
  assert.deepEqual(f.messages,[])
 }}
}

async function peerQuestions(t,interrupt=false){
 const skill='smart_questions'
 const state={questions:{q:{prompt:'Which input?',kind:'text',answer:'',detail:''}}}
 const answer={skill,state,eventId:'release-by-exact-save',includeDerivedStatus:false}
 let invocationId
 const peer=await peerHandoff(t,{smartQuestionsMode:'main',researchMode:'main'},async(f,write)=>{
  const main=await write('beginMainBundle',{skill})
  invocationId=main.invocationId
  const folder=join(f.options.projectRoot,'design_files',skill)
  await mkdir(folder,{recursive:true})
  await writeFile(join(folder,skill+'.json'),JSON.stringify(state))
  const {settlement}=await write('finishMainBundle',{invocationId,scope:'state',outcome:'pause'})
  state.questions.q.answer='The user supplied this answer'
  if(!interrupt)return settlement.commit
  const failure=t.mock.method(DesignExecutionHandoffJournal.prototype,'consume',async()=>{throw Error('Interrupted consumption')})
  try{await assert.rejects(write('savePanel',answer),/Interrupted consumption/)}
  finally{failure.mock.restore()}
  const saved=await f.server.project.store.head()
  assert.notEqual(saved,settlement.commit)
  return saved
 })
 assert.equal(await peer.f.server.project.pendingReviewHandoff(invocationId),'must_edit')
 return {...peer,invocationId,answer}
}

test('an older service keeps a main publication held until the matching Panel edit',async t=>{
 const {f,call,checkpoint,completed,reconfigure,answer,invocationId}=await peerQuestions(t)
 await reconfigure()
 const saved=await call('savePanel',answer)
 assert.ok(saved.commit)
 assert.notEqual(saved.commit,checkpoint)
 assert.equal(await f.server.project.pendingReviewHandoff(invocationId),undefined)
 await completed(saved.commit)
})

test('another conversation cannot start an Agent review while the publishing parent waits for an answer',async t=>{
 const {f,call,held,completed,answer,reviews,serverOptions,checkpoint}=await peerQuestions(t)
 const request=await call('prepareReview',{profile:'grounding',userContext:'Check the evidence'})
 assert.equal(request.outcome,'accepted')
 const threadId='00000000-0000-4000-8000-000000000005'
 const other=await startCompanion({...f.options,...serverOptions,threadId,connection:{...f.options.connection,threadId}})
 try{
  await callCompanion(other.connectionPath,{method:'updateReviewPolicy',params:{policy:{mode:'auto',autoMergeWindowMs:0}}})
  await held()
  const pending=await reviews.publicationQueue((_,state)=>state.agentPublications.map(row=>
   [row.checkpoint,row.publicationSource,row.profiles]),{readOnly:true})
  assert.deepEqual(pending,[[checkpoint,f.server.project.publicationSource,['grounding']]])
 }finally{await other.close()}
 const saved=await call('savePanel',answer)
 assert.notEqual(saved.commit,checkpoint)
 await completed(saved.commit)
})

test('an older service repairs the Panel handoff and resumes reviews without a second publication',async t=>{
 const {f,call,checkpoint,completed,answer,invocationId}=await peerQuestions(t,true)
 const project=f.server.project
 const saved=await call('savePanel',answer)
 assert.equal(saved.commit,checkpoint)
 assert.equal(await project.pendingReviewHandoff(invocationId),undefined)
 await completed()
})

test('an older service only supersedes the review wait when another Bundle actually starts',async t=>{
 const {f,call,held,completed,invocationId}=await peerQuestions(t)
 await assert.rejects(call('beginMainBundle',{skill:'missing'}),/Unknown Bundle/)
 await held()
 await call('beginMainBundle',{skill:'research'})
 await completed()
 assert.equal(await f.server.project.pendingReviewHandoff(invocationId),'must_edit')
})

test('an older service keeps a Producer publication held until a direct parent reply',async t=>{
 const event=payload=>JSON.stringify({type:'event_msg',payload})+'\n'
 const runId='00000000-0000-4000-8000-000000000002'
 const {f,reconfigure,completed}=await peerHandoff(t,{withTranscript:true},async(f,write)=>{
  await appendFile(f.options.transcriptPath,event({type:'task_started',turn_id:'turn'})+
   event({type:'user_message',message:'Plan the research'}))
  const transcriptPath=join(f.root,'producer.jsonl')
  await writeFile(transcriptPath,JSON.stringify({type:'session_meta',payload:{id:runId,cwd:f.options.nativeCwd,
   source:{subagent:{thread_spawn:{parent_thread_id:threadId}}}}})+'\n'+event({type:'task_started'}))
  await write('registerNativeRun',{role:'producer',runId,parentRunId:threadId,transcriptPath,skill:'research',artifactId:'research'})
  const folder=join(f.options.projectRoot,'design_files','research')
  await mkdir(folder,{recursive:true})
  await writeFile(join(folder,'research.json'),JSON.stringify(reviewResearchState))
  const {settlement}=await write('finishNativeRun',{runId,scope:'state',outcome:'pause'})
  return settlement.commit
 })
 await reconfigure()
 assert.equal(await f.server.project.pendingReviewHandoff(runId),'user_continue')
 await appendFile(f.options.transcriptPath,event({type:'user_message',message:'Finished',origin:{kind:'task-notification'}}))
 await reconfigure()
 await appendFile(f.options.transcriptPath,event({type:'user_message',message:'Proceed'}))
 await completed()
})

test('empty managed siblings share one admission and preserve the next review deadline',async t=>{
 const {f,call,reviews,executed,settled}=await managedServer(t)
 const policy={mode:'auto',autoMergeWindowMs:30000}
 await call('updateReviewPolicy',{policy})
 await call('updateSettings',{maxSuggestions:5})
 let now=Date.now()
 t.mock.method(Date,'now',()=>now)
 await publishPending(f,3)
 const saved=await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'single-admission'})
 await until(()=>reviews.publicationQueue(queue=>queue.latest()?.checkpoint===saved.commit,{readOnly:true}))
 const feedback=()=>reviews.readAutomaticFeedback({policy})
 assert.equal((await feedback()).notBefore,now+187500)
 now+=187499
 await call('updateReviewPolicy',{policy})
 assert.deepEqual(executed,[])
 now++
 await call('updateReviewPolicy',{policy})
 await settled()
 assert.deepEqual(executed,['inconsistencies','researchNeeds','questions'])
 assert.equal(await reviews.publicationQueue(queue=>queue.feedbackAnchorAt,{readOnly:true}),now)
 assert.equal((await feedback()).notBefore,now+187500)
 assert.deepEqual(f.messages,[])
})

test('a resumed managed pass still observes new advice and the live ceiling after an empty result',async t=>{
 const f=await fixture({focusedKit:true});t.after(()=>f.close())
 const project=f.server.project,policy={mode:'auto',autoMergeWindowMs:30000}
 const saved=await project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'resumed-pass'})
 let now=Date.now(),maxSuggestions=5
 t.mock.method(Date,'now',()=>now)
 const open=()=>createCompanionReviews({project,stateRoot:f.options.stateRoot,threadId,managedExecution:true,getSettings:()=>({maxSuggestions})})
 const reviews=open(),revision=await reviews.publishedRevision(saved.commit)
 await publishPending(f,3)
 now+=187500
 await reviews.publicationQueue((queue,state)=>{
  state.activePublication={checkpoint:saved.commit,revision,context:'',exactPublication:false,
   runningProfile:'grounding',remainingProfiles:['reflection','alignment']}
 })
 const request=await reviews.claimManagedReview({profile:'grounding',ownerId:'managed-resume',revision})
 await reviews.finishManagedReview({reviewId:request.reviewId,ownerId:'managed-resume',attemptId:request.execution.attemptId,
  result:{schemaVersion:1,inconsistencies:[]}})
 const reopened=open()
 const feedback=()=>reopened.readAutomaticFeedback({policy})
 assert.equal((await feedback()).reason,'ready')
 maxSuggestions=3
 assert.equal((await feedback()).reason,'backlog')
 maxSuggestions=5
 assert.equal((await feedback()).reason,'ready')
 assert.equal((await reopened.readAutomaticFeedback({policy,foregroundWaiting:true})).reason,'foreground-waiting')
 // A failed manual interjection leaves the original pass at the head of the pending list.
 await reopened.publicationQueue((_queue,state)=>{
  delete state.activePublication.runningProfile
  state.agentPublications=[state.activePublication]
  delete state.activePublication
 })
 assert.equal((await feedback()).reason,'ready')
 now+=1000
 await publishPending(f,1,'additional-finding')
 const updated=await feedback()
 assert.equal(updated.reason,'cooldown')
 assert.equal(updated.notBefore,now+updated.intervalMs)
})

test('raising the suggestion ceiling wakes the held managed publication without a new save',async t=>{
 const {f,call,reviews,executed,settled}=await managedServer(t)
 await call('updateSettings',{maxSuggestions:1})
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:1}})
 await publishPending(f)
 const saved=await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'held-managed-prepare'})
 await until(()=>reviews.publicationQueue(queue=>queue.latest()?.checkpoint===saved.commit))
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:1}})
 assert.deepEqual(executed,[])
 await call('updateSettings',{maxSuggestions:2})
 await settled()
 assert.deepEqual(executed,['inconsistencies','researchNeeds','questions'])
 assert.deepEqual(f.messages,[])
})

test('managed zero-finding success records actual completion rather than an admission or status-read time',async t=>{
 const f=await fixture();t.after(()=>f.close())
 await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'managed-zero-anchor'})
 const reviews=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId,managedExecution:true})
 const request=await reviews.claimManagedReview({profile:'alignment',ownerId:'zero-anchor-owner',manualRequestId:'managed-zero-anchor'})
 assert.equal(await reviews.publicationQueue(queue=>queue.feedbackAnchorAt),undefined,'preparation and admission are not a completed review')
 let now=Date.now();t.mock.method(Date,'now',()=>now)
 assert.equal((await reviews.finishManagedReview({reviewId:request.reviewId,ownerId:request.execution.ownerId,attemptId:request.execution.attemptId,
  result:{schemaVersion:1,questions:[]}})).status,'completed')
 const completedAt=now
 assert.equal(await reviews.publicationQueue(queue=>queue.feedbackAnchorAt),completedAt)
 now+=10000
 await reviews.readReview({reviewId:request.reviewId,view:'status'})
 await reviews.readAutomaticFeedback({policy:{mode:'auto',autoMergeWindowMs:1000}})
 assert.equal(await reviews.publicationQueue(queue=>queue.feedbackAnchorAt),completedAt)
})

test('successful human review completion wakes an automatic target after earlier matters are resolved',async t=>{
 const {f,call,reviews,executed,settled}=await managedServer(t)
 await call('updateSettings',{maxSuggestions:2})
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:1}})
 // Seed actual, independent advisories at a published checkpoint. A smaller
 // later report is not proof that earlier independent matters were resolved.
 await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'before-human-review'})
 const seed=await reviews.prepareManualReviews({requestId:'earlier-two-matters',profiles:['grounding'],executionMode:'foreground'})
 const earlier=await reviews.submitReview({reviewId:seed.requests[0].reviewId,result:{schemaVersion:1,inconsistencies:['one','two'].map(id=>({id,
  facets:['smart_questions','research'],summary:`Fact ${id} needs attention`,authoritativeReference:'smart_questions/smart_questions.json',
  correction:`Check distinct fact ${id}`,affectedFacets:['smart_questions']}))}})
 assert.equal(earlier.status,'completed');assert.equal(earlier.advisoryIds.length,2)
 await call('savePanel',{skill:'smart_questions',state:{questions:{goal:{prompt:'Goal',kind:'text',answer:'New evidence'}}},eventId:'completion-wakes-held'})
 assert.deepEqual(executed,[])
 await until(()=>reviews.publicationQueue(queue=>queue.size===1))
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:1}})
 const manual=await call('recheckReviews',{requestId:'human-clears-count',profiles:['grounding'],executionMode:'foreground'})
 // Persist the user's dispositions through the ordinary review owner. Use
 // the lower-level operation here to isolate completion as the wake event,
 // rather than the server's independent decision-triggered wake event.
 for(const advisoryId of earlier.advisoryIds)await reviews.decideAdvisory({advisoryId,decision:'rejected'})
 assert.equal((await reviews.readAutomaticFeedback({policy:await call('readReviewPolicy')})).counts.pendingItems,0)
 assert.deepEqual(executed,[])
 assert.equal((await call('submitReview',{reviewId:manual.requests[0].reviewId,result:{schemaVersion:1,inconsistencies:[{id:'one',facets:['smart_questions','research'],
  summary:'One remaining fact needs alignment',authoritativeReference:'smart_questions/smart_questions.json',correction:'Verify the saved goal',affectedFacets:['smart_questions']}]}})).status,'completed')
 assert.equal((await reviews.readAutomaticFeedback({policy:await call('readReviewPolicy')})).counts.pendingItems,1)
 await settled()
 assert.deepEqual(executed,['researchNeeds','questions'],'foreground grounding already covered this checkpoint')
 assert.deepEqual(f.messages,[])
})

test('managed convex deadlines beyond the Node timer range are re-armed in bounded chunks',async t=>{
 const chunk=2_147_483_647,deadline=1000000+chunk*2+1000
 let feedbackCalls=0
 const f=await managed(t,{getFeedback:async()=>{feedbackCalls++;return {notBefore:deadline}}})
 f.queue.publish({...f.target,profiles:['alignment']},f.time.now())
 await f.scheduler.configure();await f.time.tick(1)
 assert.equal(feedbackCalls,1);assert.equal(f.calls.length,0)
 await f.time.tick(chunk-1)
 assert.equal(feedbackCalls,2);assert.equal(f.calls.length,0)
 await f.time.tick(chunk)
 assert.equal(feedbackCalls,3);assert.equal(f.calls.length,0)
 await f.time.tick(1000)
 await until(()=>f.settled.length===1&&!f.state.activePublication)
 assert.equal(f.calls.length,1)
 assert.ok(feedbackCalls<=5,'long intervals do not become a one-millisecond polling loop')
})
