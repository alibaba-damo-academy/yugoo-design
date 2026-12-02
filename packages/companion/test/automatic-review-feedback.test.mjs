import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DesignReviewPublicationQueue,DesignJournalStorage,DesignAdvisoryJournal,computeAdvisoryReviewFeedback} from '../../core/lib/index.js'
import {createNativeReviewScheduler} from '../src/native-review-scheduler.mjs'
import {createManagedReviewScheduler} from '../src/managed-reviews.mjs'
import {createCompanionReviews} from '../src/reviews.mjs'
import {automaticReviewForegroundWaiting} from '../src/server.mjs'
import {partitionReviewConversation} from '../src/background-reviews.mjs'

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

test('native acceptance keeps the target held until a real execution settlement event',async t=>{
 const entries=backlogEntries()
 const f=native(t,{policy:{mode:'auto',autoMergeWindowMs:1000},
  getFeedback:async input=>computeAdvisoryReviewFeedback({...input,entries,now:Date.now()})})
 await f.scheduler.notify('',{checkpoint:'pre-repair'});await f.time.tick(1000)
 Object.assign(entries[0],{status:'accepted',acceptanceReceiptId:'acceptance',executionStatus:'ready',
   actionReceipts:[{receiptId:'action',state:'ready'}]})
 Object.assign(entries[0].advisory,{schemaVersion:2,actionSpec:{kind:'bundle-revisions'}})
 await f.scheduler.resumeAutomatic();await f.time.tick(600000)
 assert.equal(f.prepared.length,0);assert.equal(f.queue.size,1)
 entries[0].executionStatus='completed'
 await f.scheduler.resumeAutomatic();await f.time.tick()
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

test('empty Journal feedback requires no unrelated workspace or settings read, but still respects actual foreground waiting',async t=>{
 const root=await mkdtemp(join(tmpdir(),'review-feedback-empty-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const unnecessary=async()=>{throw Error('Unrelated read')}
 const project={project:{root,metadata:{id:'empty-project'}},kit:{name:'fixture',version:'1.0',skills:[]},readWorkspace:unnecessary}
 const reviews=createCompanionReviews({project,stateRoot:join(root,'local'),threadId:'00000000-0000-4000-8000-000000000001',getSettings:unnecessary})
 const policy={mode:'auto',autoMergeWindowMs:30000}
 assert.equal((await reviews.readAutomaticFeedback({policy})).reason,'ready')
 assert.equal((await reviews.readAutomaticFeedback({policy,foregroundWaiting:true})).waitForChange,true)
 assert.equal((await reviews.readAutomaticFeedback({policy:{...policy,mode:'off'},manual:true})).reason,'manual')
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

test('Companion maps persisted native request pins and rechecks only changed pending items',async t=>{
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
 await writeFile(join(local,projectId,`reviews-${threadId}.json`),JSON.stringify({schemaVersion:1,projectId,requests}))
 const project={project:{root,metadata:{id:projectId}},kit:{name:'test',version:'1',skills:[]},readWorkspace:async()=>({checkpoint,worktreeRevision:'live'})}
 const reviews=createCompanionReviews({project,stateRoot:local,threadId}),policy={mode:'auto',autoMergeWindowMs:30000}
 const read=()=>reviews.readAutomaticFeedback({policy,now:Date.now()+600000})
 const journalBefore=await storage.read(`project:${projectId}`)
 await save();assert.equal((await read()).reason,'backlog','audit commit cannot erase workload')
 facts.unrelated=true;await save();assert.equal((await read()).counts.pendingItems,6)
 facts.groundingOne=true;await save();assert.equal((await read()).counts.pendingItems,5,'other item in the same advisory stays pending')
 assert.equal((await read()).waitForChange,true)
 facts.groundingTwo=true;await save();assert.equal((await read()).reason,'ready')
 assert.equal((await read()).counts.pendingItems,4)
 assert.equal((await storage.read(`project:${projectId}`)).revision,journalBefore.revision,'relevance does not resolve journal advice')
})
