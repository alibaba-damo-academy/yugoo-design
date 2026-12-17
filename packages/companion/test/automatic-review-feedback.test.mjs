import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DesignReviewPublicationQueue,DesignJournalStorage,DesignAdvisoryJournal,computeAdvisoryReviewFeedback,OFFICIAL_GROUNDING_PROFILE} from '../../core/lib/index.js'
import {createNativeReviewScheduler} from '../src/native-review-scheduler.mjs'
import {createManagedReviewScheduler} from '../src/managed-reviews.mjs'
import {createCompanionReviews} from '../src/reviews.mjs'
import {automaticReviewForegroundWaiting} from '../src/server.mjs'
import {partitionReviewConversation} from '../src/background-reviews.mjs'
import {fixture,threadId} from './fixture.mjs'
import {callCompanion} from '../src/connection-file.mjs'

const flush=async()=>{for(let i=0;i<150;i++)await Promise.resolve()}
async function until(check){const end=performance.now()+10000;while(performance.now()<end){if(await check())return;await new Promise(setImmediate)}throw Error('Focused review did not settle')}
function clock(t){let now=1000000;t.mock.timers.enable({apis:['setTimeout']});t.mock.method(Date,'now',()=>now)
 return {now:()=>now,async tick(ms=0){now+=ms;t.mock.timers.tick(ms);await flush()}}}
function native(t,{policy={mode:'every-publication',autoMergeWindowMs:1000},getFeedback=async()=>({}),send}={}){
 const time=clock(t),queue=new DesignReviewPublicationQueue(policy),state={},messages=[],prepared=[],errors=[]
 const scheduler=createNativeReviewScheduler({getPolicy:async()=>policy,getFeedback,getConnectionPath:()=>'/private/connection.json',
  project:{project:{metadata:{name:'test'},designFilesRoot:'/project/design_files'},refreshAccess:async()=>({writable:true}),readWorkspace:async()=>({checkpoint:'current'})},
  connection:{sendEvent:async text=>{messages.push(text);return send?send():{accepted:true}}},
  reviews:{publicationQueue:async fn=>fn(queue,state),publishedRevision:async checkpoint=>({checkpoint}),readReviewStatus:async()=>[],
   preparePublicationReviews:async target=>{prepared.push(target);return {requests:[{reviewId:target.cycleId??target.checkpoint,dispatch:true}]}}},onError:error=>errors.push(error)})
 t.after(async()=>{t.mock.timers.reset();await scheduler.close()})
 return {time,queue,state,messages,prepared,errors,scheduler}
}

test('native wait retains the unconsumed target without polling and resumes exactly once on an event',async t=>{
 let waiting=true,calls=0
 const f=native(t,{getFeedback:async()=>{calls++;return {waitForChange:waiting}}})
 await f.scheduler.notify('',{checkpoint:'first'});await f.time.tick()
 assert.equal(f.queue.size,1);assert.equal(f.prepared.length,0);assert.equal(calls,1)
 await f.time.tick(600000)
 assert.equal(calls,1,'waiting creates no retry timer')
 waiting=false;await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.equal(f.messages.length,1);assert.equal(f.queue.size,0)
 await f.scheduler.resumeAutomatic();await f.time.tick(600000)
 assert.equal(f.messages.length,1,'accepted delivery is never replayed')
})

test('native cooldown respects both its absolute deadline and the original auto quiet window',async t=>{
 let deadline=1000500
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:1000},getFeedback:async()=>({notBefore:deadline})})
 await f.scheduler.notify('',{checkpoint:'first'});await f.scheduler.resumeAutomatic()
 await f.time.tick(999);assert.equal(f.messages.length,0)
 deadline=1005000;await f.time.tick(1)
 assert.equal(f.queue.size,1);assert.equal(f.prepared.length,0)
 await f.time.tick(3999);assert.equal(f.messages.length,0)
 await f.time.tick(1);assert.equal(f.messages.length,1)
})

test('native auto still merges new publications while waiting rather than preparing an obsolete target',async t=>{
 let waiting=true
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:1000},getFeedback:async()=>({waitForChange:waiting})})
 await f.scheduler.notify('',{checkpoint:'old'});await f.time.tick(1000)
 await f.scheduler.notify('',{checkpoint:'new'});await f.time.tick(1000)
 assert.equal(f.queue.size,1);assert.equal(f.prepared.length,0)
 waiting=false;await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.deepEqual(f.prepared.map(x=>x.checkpoint),['new'])
})

const backlogEntries=()=>['grounding','reflection','alignment'].map(profile=>({status:'pending',publishedAt:1000,
 advisory:{id:profile,profile:`design.${profile}/v1`,attention:'human-review',items:[{id:'one'},{id:'two'}]}}))
test('native actual pressure holds continued saves beyond cooldown and dispatches latest only after handling',async t=>{
 const entries=backlogEntries()
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:1000},
  getFeedback:async input=>computeAdvisoryReviewFeedback({...input,entries,now:Date.now()})})
 await f.scheduler.notify('',{checkpoint:'old'});await f.time.tick(1000)
 await f.time.tick(600000);assert.equal(f.messages.length,0)
 await f.scheduler.notify('',{checkpoint:'latest'});await f.time.tick(1000)
 assert.equal(f.queue.size,1);assert.equal(f.prepared.length,0)
 entries[0].status='rejected'
 await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.deepEqual(f.prepared.map(x=>x.checkpoint),['latest']);assert.equal(f.messages.length,1)
 await f.scheduler.resumeAutomatic();await f.time.tick(600000);assert.equal(f.messages.length,1)
})

test('native acceptance removes the item from the current unhandled count while retaining its stable cooldown',async t=>{
 const entries=backlogEntries()
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:1000},
  getFeedback:async input=>computeAdvisoryReviewFeedback({...input,entries,now:Date.now()})})
 await f.scheduler.notify('',{checkpoint:'pre-repair'});await f.time.tick(1000)
 Object.assign(entries[0],{status:'accepted',acceptanceReceiptId:'acceptance',executionStatus:'ready',
   actionReceipts:[{receiptId:'action',state:'ready'}]})
 Object.assign(entries[0].advisory,{schemaVersion:2,actionSpec:{kind:'bundle-revisions'}})
 await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.equal(f.prepared.length,0);assert.equal(f.queue.size,1)
 await f.time.tick(23999);assert.equal(f.prepared.length,0)
 await f.time.tick(1)
 assert.deepEqual(f.prepared.map(x=>x.checkpoint),['pre-repair']);assert.equal(f.messages.length,1)
})

test('native manual target bypasses feedback and uncertain transport never replays automatically',async t=>{
 const f=native(t,{getFeedback:async({manual})=>({waitForChange:!manual}),send:()=>{throw Error('delivery unknown')}})
 f.queue.publish({checkpoint:'manual',revision:{checkpoint:'manual'},manualRequestId:'human-request'},f.time.now())
 await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.equal(f.messages.length,1);assert.equal(f.errors.length,1)
 assert.equal(f.state.nativeDelivery.status,'delivery-unknown')
 await f.scheduler.resumeAutomatic();await f.time.tick(600000)
 assert.equal(f.messages.length,1)
})

test('native continuous holds one unsubmitted cycle and does not catch up missed ticks',async t=>{
 let waiting=true,calls=0
 const f=native(t,{policy:{mode:'continuous',autoMergeWindowMs:1000,continuousIntervalMs:60000},
  getFeedback:async()=>{calls++;return {waitForChange:waiting}}})
 await f.scheduler.configure();await f.time.tick(60000)
 const cycle=f.state.nativeDelivery.target.cycleId
 assert.equal(f.messages.length,0);assert.equal(f.prepared.length,0)
 await f.time.tick(120000)
 assert.equal(calls,1);assert.equal(f.state.nativeDelivery.target.cycleId,cycle)
 waiting=false;await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.equal(f.prepared.length,1);assert.equal(f.prepared[0].cycleId,cycle)
})

test('feedback read failure leaves the native target intact without an automatic error loop',async t=>{
 let failed=true,calls=0
 const f=native(t,{getFeedback:async()=>{calls++;if(failed)throw Error('journal unavailable');return {}}})
 await f.scheduler.notify('',{checkpoint:'saved'});await f.time.tick()
 assert.equal(f.queue.size,1);assert.equal(f.errors.length,1)
 await f.time.tick(600000);assert.equal(calls,1)
 failed=false;await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.equal(f.messages.length,1)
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
 return {root,checkpoint,policy,queue,state,calls,settled,errors,time,scheduler,target,reviews}
}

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
 await until(async()=>{await f.time.tick();return f.settled.length===2&&!f.state.activePublication})
 assert.deepEqual(f.calls.map(x=>x.profile),['reflection','alignment'])
 assert.equal(f.errors.length,1)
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

test('reviews feedback reads uncapped current Journal, keeps stale pending workload without reviving old advice, and does not write',async t=>{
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
 const reviews=createCompanionReviews({project,stateRoot:join(root,'local'),threadId,getSettings:()=>({maxSuggestions:1})})
 const before=await storage.read(conversation)
 const result=await reviews.readAutomaticFeedback({policy:{mode:'auto',autoMergeWindowMs:30000}})
 assert.equal(result.counts.pendingEntries,3,'stale remains unresolved; full selection excludes only the older grounding')
 assert.equal(result.counts.pendingItems,3)
 assert.equal((await reviews.listAdvisories()).length,1)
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

test('native convex cooldown keeps its first anchor when later saves only replace the queued target',async t=>{
 const entries=[{status:'pending',advisory:{id:'pending',profile:'design.grounding/v1',attention:'human-review',items:[{id:'a'},{id:'b'}]}}]
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:1000},getFeedback:async input=>
  computeAdvisoryReviewFeedback({...input,entries,maxSuggestions:4,now:Date.now()})})
 const anchor=f.time.now()
 await f.scheduler.notify('',{checkpoint:'first'})
 await f.time.tick(500)
 await f.scheduler.notify('',{checkpoint:'latest'})
 assert.equal(f.queue.feedbackAnchorAt,anchor)
 await f.time.tick(3499);assert.equal(f.messages.length,0)
 await f.time.tick(1)
 assert.deepEqual(f.prepared.map(item=>item.checkpoint),['latest'])
})

test('native count ceiling keeps Later unhandled and a dynamic M change re-evaluates the held target',async t=>{
 let maximum=2
 const entries=[{status:'deferred',advisory:{id:'later',profile:'design.grounding/v1',attention:'human-review',items:[{id:'a'},{id:'b'}]}}]
 let feedbackCalls=0
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:1000},getFeedback:async input=>{
  feedbackCalls++;return computeAdvisoryReviewFeedback({...input,entries,maxSuggestions:maximum,now:Date.now()})
 }})
 await f.scheduler.notify('',{checkpoint:'saved'})
 assert.equal(f.prepared.length,0)
 const heldCalls=feedbackCalls
 await f.time.tick(600000)
 assert.equal(feedbackCalls,heldCalls,'ceiling arms no retry timer')
 maximum=4
 await f.scheduler.resumeAutomatic();await f.time.tick()
 assert.deepEqual(f.prepared.map(item=>item.checkpoint),['saved'])
})

test('native waits longer than the Node timer range in bounded chunks without a one-millisecond retry loop',async t=>{
 const chunk=2_147_483_647,deadline=1000000+chunk*2+1000
 let feedbackCalls=0
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:0},getFeedback:async()=>{feedbackCalls++;return {notBefore:deadline}}})
 await f.scheduler.notify('',{checkpoint:'long-cooldown'})
 await f.time.tick(1)
 assert.equal(feedbackCalls,1);assert.equal(f.messages.length,0)
 await f.time.tick(chunk-1)
 assert.equal(feedbackCalls,2);assert.equal(f.messages.length,0)
 await f.time.tick(chunk)
 assert.equal(feedbackCalls,3);assert.equal(f.messages.length,0)
 await f.time.tick(999);assert.equal(f.messages.length,0)
 await f.time.tick(1)
 assert.equal(f.messages.length,1);assert.equal(feedbackCalls,4)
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

test('native automatic prepare cannot bypass the count ceiling and max-setting change wakes the existing target',async t=>{
 const f=await fixture(),call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 t.after(()=>f.close())
 let now=Date.now();t.mock.method(Date,'now',()=>now)
 await call('updateSettings',{maxSuggestions:1})
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:0}})
 const storage=new DesignJournalStorage(join(f.options.projectRoot,'design_records','reviews'))
 const journal=new DesignAdvisoryJournal(storage),projectId=f.server.project.project.metadata.id
 await journal.publish(`project:${projectId}`,{schemaVersion:1,id:'still-unhandled',profile:'design.grounding/v1',resultRef:'result',inputs:[{source:'fixture',revision:'original'}],
  kind:'reminder',attention:'human-review',summary:'Check current fact',items:[{id:'one',title:'Finding',detail:'Saved fact',references:['design_files/smart_questions/smart_questions.json']}],
  acceptanceInstruction:'Read before action',blocksConversation:false,authorizesDesignWrite:false})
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
 now+=120000
 await call('updateSettings',{maxSuggestions:2})
 await until(()=>f.messages.length===1)
 assert.equal(f.messages.length,1,'M update wakes the existing saved target without another save')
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

test('successful human review completion wakes an automatic target when a smaller replacement report lowers the count',async t=>{
 const f=await fixture(),call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 t.after(()=>f.close())
 await call('updateSettings',{maxSuggestions:2})
 await call('updateReviewPolicy',{policy:{mode:'auto',autoMergeWindowMs:1}})
 const storage=new DesignJournalStorage(join(f.options.projectRoot,'design_records','reviews'))
 const journal=new DesignAdvisoryJournal(storage),projectId=f.server.project.project.metadata.id
 await journal.publish(`project:${projectId}`,{schemaVersion:1,id:'pending-before-human-review',profile:OFFICIAL_GROUNDING_PROFILE,resultRef:'result',inputs:[{source:'fixture',revision:'saved'}],
  kind:'reminder',attention:'human-review',summary:'Check fact',items:['one','two'].map(id=>({id,title:'Finding',detail:'Fact',references:['design_files/smart_questions/smart_questions.json']})),
  acceptanceInstruction:'Read',blocksConversation:false,authorizesDesignWrite:false})
 await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'completion-wakes-held'})
 const held=await call('prepareReview',{profile:'alignment'})
 assert.equal(held.feedback.reason,'backlog');assert.equal(f.messages.length,0)
 const manual=await call('recheckReviews',{requestId:'human-clears-count',profiles:['grounding'],executionMode:'foreground'})
 assert.equal((await call('submitReview',{reviewId:manual.requests[0].reviewId,result:{schemaVersion:1,inconsistencies:[{id:'one',facets:['smart_questions','research'],
  summary:'One remaining fact needs alignment',authoritativeReference:'smart_questions/smart_questions.json',correction:'Verify the saved goal',affectedFacets:['smart_questions']}]}})).status,'completed')
 const reviews=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
 assert.equal((await reviews.readAutomaticFeedback({policy:await call('readReviewPolicy')})).counts.pendingItems,1)
 await until(()=>f.messages.length===1).catch(async error=>{throw Error(`${error.message}: ${JSON.stringify(await reviews.publicationQueue((queue,state)=>({queue:queue.snapshot(),delivery:state.nativeDelivery})))}`)})
 assert.equal(f.messages.length,1,'completion re-evaluates the held target without a new save or retry timer')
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
