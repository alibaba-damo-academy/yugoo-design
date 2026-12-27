import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readdir, readFile, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const {register}=await import('tsx/esm/api');register()
const {default:DesignService}=await import('../src/design-service.ts')
const {DesignJournalStorage}=await import('../src/design-journal-storage.ts')
const {DesignAdvisoryJournal}=await import('../src/design-advisory-journal.ts')
const {DshAdvisoryScheduler}=await import('../src/dsh-advisory-plugin.ts')
const {OFFICIAL_GROUNDING_PROFILE:profile}=await import('../src/official-advisory-profiles.ts')
const agent={id:'durable-owner'}
async function fixture() {
  const root=await mkdtemp(join(tmpdir(),'dsh-review-queue-'))
  const project={projectId:'project-1', root, stateRoot:root}
  const storage=new DesignJournalStorage(root)
  await storage.append(project.projectId,{type:'design/kit-selected',data:{kit:'web_app',version:'1.0',operation:'activate'}})
  const first=await storage.append(project.projectId,{type:'design/changed',data:{kit:'web_app',version:'1.0',skill:'research',origin:'agent',state:{reports:{one:'authoritative'}},commit:'a'.repeat(40)}})
  const second=await storage.append(project.projectId,{type:'design/changed',data:{kit:'web_app',version:'1.0',skill:'research',origin:'agent',state:{reports:{two:'new'}},commit:'b'.repeat(40)}})
  const receiver=()=>({activeWorkspaces:new WeakMap(),journalMutations:new Map(),
    reviewFeedback:DesignService.prototype.reviewFeedback, foregroundAwaitingInput:()=>false, foregroundReviewBatchActive:()=>false,
    projectIdentityForAgent:async()=>project,selectionForAgent:()=>({revision:1}),
    withJournalForProject:DesignService.prototype.withJournalForProject,
    assertProjectSelection:()=>{},journals:{read:(directory,key)=>{
      assert.equal(directory,project.root)
      assert.equal(key,project.projectId)
      return storage.read(key)
    }}})
  const call=(service,operation)=>DesignService.prototype.reviewPublicationQueue.call(service,agent,profile,operation)
  return {root,project,storage,first,second,receiver,call,close:()=>rm(root,{recursive:true,force:true})}
}
test('empty GRA queues need no journal and unchanged operations leave durable state untouched', async () => {
  const f = await fixture()
  try {
    const service = f.receiver()
    const read = service.journals.read
    let reads = 0
    service.journals.read = (...args) => { reads++; return read(...args) }
    const queueFile = async () => (await readdir(f.root)).find(name => name.startsWith('gra-queue-'))
    const call = operation => f.call(service, operation)
    assert.equal(await call(queue => queue.size), 0)
    assert.equal(reads, 0)
    assert.equal(await queueFile(), undefined)
    const policy = { mode: 'every-publication', autoMergeWindowMs: 30000 }
    await call(queue => queue.configure(policy))
    const file = join(f.root, await queueFile())
    const identity = async () => (await stat(file, { bigint: true })).ino
    const configured = await identity()
    await call(queue => queue.configure(policy))
    assert.equal(await identity(), configured)
    assert.equal(reads, 0)
    const target = { checkpoint: 'a'.repeat(40), journal: f.first }
    assert.equal(await call(queue => queue.publish(target, 0)), true)
    assert.equal(reads, 1)
    const admitted = await identity()
    assert.notEqual(admitted, configured)
    assert.equal((await call(queue => queue.latest())).checkpoint, target.checkpoint)
    assert.equal(reads, 2, 'pending facts are still validated')
    assert.equal(await identity(), admitted)
    assert.equal(await call(queue => queue.publish(target, 0)), false)
    assert.equal(await identity(), admitted)
    service.journals.read = async () => { throw Object.assign(Error('missing journal'), {code: 'ENOENT'}) }
    await assert.rejects(call(queue => queue.take(0)), /missing journal/)
    assert.equal(await identity(), admitted)
    service.journals.read = read
    assert.equal((await call(queue => queue.take(0))).checkpoint, target.checkpoint)
  } finally { await f.close() }
})
test('persisted DSH queue stores references and restores exact historical folds, not latest facts',async()=>{
  const f=await fixture()
  try {
    await f.call(f.receiver(),queue=>{
      queue.configure({mode:'every-publication',autoMergeWindowMs:30000})
      queue.publish({checkpoint:'a'.repeat(40),journal:f.first},0)
      queue.publish({checkpoint:'b'.repeat(40),journal:f.second},0)
    })
    const file=(await readdir(f.root)).find(name=>name.startsWith('gra-queue-'))
    const persisted=JSON.parse(await readFile(join(f.root,file),'utf8'))
    assert.ok(persisted.pending.every(entry=>entry.target.journal===undefined))
    const first=await f.call(f.receiver(),queue=>queue.take(0))
    assert.equal(first.journal.snapshot.latestDesignChange.commit,'a'.repeat(40))
    assert.deepEqual(first.journal.snapshot.design.research.state,{reports:{one:'authoritative'}})
    const second=await f.call(f.receiver(),queue=>queue.take(0))
    assert.equal(second.checkpoint,'b'.repeat(40))
    assert.equal(await f.call(f.receiver(),queue=>queue.publish(first,0)),false)
    await assert.rejects(f.call(f.receiver(),queue=>queue.publish({checkpoint:'foreign',journal:f.first},0)),/must match/)
  }finally{await f.close()}
})
test('a GRA publication or restart configures and consumes each profile queue in one transaction', async () => {
  const f = await fixture()
  let scheduler
  try {
    let calls = 0
    const ports = { design: { reviewPublicationQueue: (_agent, _profile, operation) => {
      calls++
      return f.call(f.receiver(), operation)
    } }, subagents: {}, warn: assert.fail }
    const policy = { mode: 'auto', autoMergeWindowMs: 30000 }
    scheduler = new DshAdvisoryScheduler(ports, { profiles: [profile] })
    await scheduler.notifyPublication(agent, f.first, policy)
    assert.equal(calls, 1)
    scheduler.dispose()
    scheduler = new DshAdvisoryScheduler(ports, { profiles: [profile] })
    await scheduler.resumePending(agent, policy)
    assert.equal(calls, 2)
    assert.equal((await f.call(f.receiver(), q => q.latest())).checkpoint, 'a'.repeat(40))
    await scheduler.configureReviews(agent, { ...policy, mode: 'off' })
    assert.equal(calls, 3)
    assert.equal(await f.call(f.receiver(), q => q.size), 0)
  } finally { scheduler?.dispose(); await f.close() }
})
test('new scheduler resumes only durable pending work after disposal',async()=>{
  const f=await fixture()
  let first,second
  try {
    const calls=[]
    const ports={design:{reviewPublicationQueue:(_agent,_profile,operation)=>f.call(f.receiver(),operation)},subagents:{},warn:message=>assert.fail(message)}
    first=new DshAdvisoryScheduler(ports,{profiles:[profile]})
    await first.notifyPublication(agent,f.first,{mode:'auto',autoMergeWindowMs:30})
    first.dispose()
    second=new DshAdvisoryScheduler(ports,{profiles:[profile]})
    second.runProfile=async(_agent,_profile,revision,_signal,onStarted)=>{onStarted();calls.push(revision)}
    await second.resumePending(agent,{mode:'auto',autoMergeWindowMs:30})
    await new Promise(resolve=>setTimeout(resolve,100))
    assert.deepEqual(calls,[f.first.revision])
    await second.resumePending(agent,{mode:'auto',autoMergeWindowMs:30})
    await new Promise(resolve=>setTimeout(resolve,30))
    assert.equal(calls.length,1)
  }finally{first?.dispose();second?.dispose();await f.close()}
})

test('a restored binding waits for the project Kit before taking an immutable publication exactly once',async()=>{
 const agent={id:'restored-owner',status:'idle',session:{snapshotEvents:()=>[]}}
 const each={mode:'every-publication',autoMergeWindowMs:30000}
 const immediate={mode:'auto',autoMergeWindowMs:0}
 const ordinary={mode:'auto',autoMergeWindowMs:30000}
 for (const [admitted,policy,skip] of [[each,each,false],[immediate,immediate,false],[ordinary,ordinary,true],
  [each,ordinary,false],[immediate,ordinary,false],[ordinary,each,false],[ordinary,immediate,false]]) for (const cold of [true,false]) {
  const f=await fixture()
  let kit = cold ? undefined : {name:'web_app',version:'1.0'}
  const selection = {projectId:f.project.projectId,revision:1}
  let calls=0,completed=0,compares=0
  const warnings=[]
  const design=Object.assign(f.receiver(), {
   projectContentEpochs:new Map(),selectionForAgent:()=>selection,
   journalBinding: DesignService.prototype.journalBinding,
   captureReviewScope:DesignService.prototype.captureReviewScope,
   reviewPublicationQueue:DesignService.prototype.reviewPublicationQueue,
   projectForAgent:async()=>f.project,kitForAgent:()=>kit,
   readDesignJournal:async()=>f.storage.read(f.project.projectId),
   readReviewPolicy:async()=>policy,automaticReviewFeedback:async()=>({waitForChange:false}),
   reviewPublicationUnchanged:async()=>{compares++; return true},
   refreshAdvisoryProjection:async()=>{},
   publishAdvisoryReview:async(_,review,current)=>{
    assert.deepEqual(review.advisories,[])
    const read=await new DesignAdvisoryJournal(f.storage).publishAnalysis(f.project.projectId,review,current)
    assert.equal(read.snapshot.advisoryPublications.at(-1).id,review.id)
    return []
   },
   recordAdvisoryReviewCompletion:async(_,receipt)=>{
    assert.equal(receipt.commit,'a'.repeat(40),'keep the accepted target despite newer project history')
    completed++
    return {recorded:true}
   },
  })
  const scheduler=new DshAdvisoryScheduler({design,warn:value=>warnings.push(value),subagents:{
   start:async()=>{ calls++; return {id:'restored',result:Promise.resolve({
    stopReason:'completed',structured:{schemaVersion:1,inconsistencies:[]},
   }),dispose:async()=>{}} },
  }},{profiles:[profile]})
  const resume=async()=>{
   await scheduler.resumePending(agent,policy)
   for (const [key,entry] of scheduler.loops) {
    if (entry.timer===undefined) continue
    clearTimeout(entry.timer)
    entry.timer=undefined
    await scheduler.drain(key,entry)
   }
   assert.deepEqual(warnings,[])
  }
  try {
   await f.call(design,q=>{q.configure(admitted);q.publish({checkpoint:'a'.repeat(40),journal:f.first},0)})
   if(cold){
    await resume()
    assert.equal(await f.call(design,q=>q.size),1,'restoring identity alone must retain pending work')
    assert.deepEqual([calls,completed],[0,0])
    kit={name:'web_app',version:'1.0'}
   }
   await resume()
   assert.equal(await f.call(design,q=>q.size),0)
   await resume()
   assert.deepEqual([calls,completed,compares],skip?[0,0,1]:[1,1,0],JSON.stringify({admitted,policy,cold}))
   assert.equal((await f.storage.read(f.project.projectId)).snapshot.advisoryPublications?.length??0,skip?0:1)
  }finally{scheduler.dispose();await f.close()}
 }
})


test('queue feedback and admission use one current history while the reviewer keeps its exact publication', async () => {
  for (const interrupt of ['none','foreground','manual','dispose','backlog']) {
    const f = await fixture()
    const owner = {id:'durable-owner',status:'idle',session:{snapshotEvents:()=>[]}}
    const policy = {mode:'every-publication',autoMergeWindowMs:0}
    const service = f.receiver(), calls = [], warnings = []
    let reads = 0, waiting = false
    Object.assign(service, {
      reviewPublicationQueue: DesignService.prototype.reviewPublicationQueue,
      automaticReviewFeedback: DesignService.prototype.automaticReviewFeedback,
      foregroundAwaitingInput: () => waiting,
      withJournal: async (_agent, operation) => operation(f.project.root, f.project.projectId),
    })
    const scheduler = new DshAdvisoryScheduler({design:service, subagents:{}, warn:msg=>warnings.push(msg)}, {profiles:[profile]})
    scheduler.runProfile = async (_agent,_profile,revision,_signal,started,request,_complete,publication) => {
      calls.push({revision,id:request?.requestId,reads,commit:publication?.target.checkpoint})
      started()
    }
    try {
      await f.call(service, q => {q.configure(policy); q.publish({checkpoint:'a'.repeat(40),journal:f.first},0)})
      await scheduler.resumePending(owner, policy)
      const [[key, entry]] = scheduler.loops
      clearTimeout(entry.timer)
      entry.timer = undefined
      const read = service.journals.read
      service.journals.read = async (...args) => {
        const current = await read(...args)
        if (++reads === 1) {
          if (interrupt === 'foreground') waiting = true
          if (interrupt === 'manual') scheduler.requestManualReviews(owner, f.second.revision, [profile], 'manual-on-read')
          if (interrupt === 'dispose') scheduler.dispose()
        }
        if (interrupt !== 'backlog') return current
        return {...current, snapshot:{...current.snapshot, advisories:[{
          status:'pending',publishedAt:Date.now(),advisory:{profile,id:'newer',attention:'human-review',
            items:Array.from({length:32},(_,n)=>({id:String(n)}))},
        }]}}
      }
      await scheduler.drain(key,entry)
      assert.deepEqual(warnings, [])
      assert.notEqual(entry.phase,'failed',entry.lastError)
      if (interrupt === 'none') {
        assert.deepEqual(calls,[{revision:f.first.revision,id:undefined,reads:1,commit:'a'.repeat(40)}])
      } else if (interrupt === 'manual') {
        assert.deepEqual(calls,[{revision:f.second.revision,id:'manual-on-read',reads:1,commit:undefined}])
      } else {
        assert.deepEqual(calls,[])
        assert.equal(reads,1,interrupt)
      }
      assert.equal(await f.call(f.receiver(),q=>q.size),interrupt === 'none' ? 0 : 1,interrupt)
    } finally { scheduler.dispose(); await f.close() }
  }
})

test('restoring many publications checks every reference once and folds only a requested historical target', async () => {
  const f = await fixture()
  try {
    const versions = [f.first, f.second]
    for (const digit of 'cdef0123') versions.push(await f.storage.append(f.project.projectId, {
      type:'design/changed', data:{kit:'web_app',version:'1.0',skill:'research',origin:'agent',
        state:{reports:{value:digit}},commit:digit.repeat(40)},
    }))
    await f.call(f.receiver(), q => {
      q.configure({mode:'every-publication',autoMergeWindowMs:0})
      for (const journal of versions) q.publish({checkpoint:journal.snapshot.latestDesignChange.commit, journal},0)
    })
    const service = f.receiver(), latest = await f.storage.read(f.project.projectId)
    let inspections = 0
    const records = new Proxy(latest.records, {get(target,key,receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) inspections++
      return Reflect.get(target,key,receiver)
    }})
    service.journals.read = async () => ({...latest, records})
    const q = await f.call(service, queue => queue)
    assert.equal(q.size,versions.length)
    assert.equal(inspections,versions.length,'one indexed fact per restored reference, without restoring every historical snapshot')
    const first = q.take(0)
    assert.deepEqual(first.journal, f.first)
    assert.strictEqual(first.journal, first.journal)
    assert.equal(inspections, versions.length + f.first.revision,'one historical fold, shared within this target')
    assert.deepEqual(q.latest().journal.snapshot,latest.snapshot)
    assert.equal(inspections,versions.length + f.first.revision,'the latest full fold already exists')
    const file = join(f.root,(await readdir(f.root)).find(name=>name.startsWith('gra-queue-')))
    const raw = JSON.parse(await readFile(file,'utf8'))
    raw.pending.at(-1).target.journalRevision = f.first.revision
    await writeFile(file, JSON.stringify(raw))
    await assert.rejects(f.call(service,queue=>queue.take(0)), /no longer matches/, 'a corrupt later ref still blocks consumption')
  } finally { await f.close() }
})

for (const persistent of [false, true]) {
  test(`a feedback change during admission wakes a held publication exactly once (persistent=${persistent})`, async () => {
    const f = await fixture()
    const owner = {id:'durable-owner',status:'idle',session:{snapshotEvents:()=>[]}}
    const policy = {mode:'every-publication',autoMergeWindowMs:0}
    let waiting = true, checks = 0, calls = 0, legacyReads = 0
    const sample = () => {
      const value = waiting
      if (++checks === 1) queueMicrotask(() => { waiting = false; scheduler.feedbackChanged(owner) })
      return value
    }
    const service = Object.assign(f.receiver(), {
      foregroundAwaitingInput:sample,
      ...(persistent ? {
        reviewPublicationQueue: DesignService.prototype.reviewPublicationQueue,
        // A wrapping Host can still expose the two-argument standalone API.
        automaticReviewFeedback: (agent, options) => DesignService.prototype.automaticReviewFeedback.call(service,agent,options),
        withJournal: async (_agent, operation) => {
          legacyReads++
          return operation(f.project.root, f.project.projectId)
        },
      } : { automaticReviewFeedback: async () => ({waitForChange:sample()}) }),
    })
    const scheduler = new DshAdvisoryScheduler({design:service,subagents:{},warn:assert.fail},{profiles:[profile]})
    scheduler.runProfile = async (_a,_p,revision,_signal,started) => {
      assert.equal(revision, f.first.revision)
      calls++
      started()
    }
    try {
      if (persistent) {
        await f.call(service, q => {q.configure(policy);q.publish({checkpoint:'a'.repeat(40),journal:f.first},0)})
        await scheduler.resumePending(owner,policy)
      } else await scheduler.notifyPublication(owner, f.first, policy)
      const [[key,entry]] = scheduler.loops
      const drainScheduled = async () => {
        assert.ok(entry.timer,'feedback changed while the first wait decision was still pending')
        clearTimeout(entry.timer)
        entry.timer=undefined
        await scheduler.drain(key,entry)
      }
      await drainScheduled()
      assert.equal(calls,0)
      await drainScheduled()
      assert.equal(calls,1)
      assert.equal(entry.publications.size,0)
      assert.equal(entry.timer,undefined)
      assert.equal(legacyReads,0,'a standalone feedback wrapper must never re-enter the same journal lock')
    } finally { scheduler.dispose(); await f.close() }
  })
}

test('an asynchronous ready result cannot consume a publication after the foreground begins waiting', async () => {
  const f = await fixture(), owner={id:'change-during-sample',session:{snapshotEvents:()=>[]}}
  let checks=0, starts=0
  const scheduler = new DshAdvisoryScheduler({design:{automaticReviewFeedback:async () => {
    if (++checks === 1) {
      queueMicrotask(()=>scheduler.feedbackChanged(owner))
      return {waitForChange:false}
    }
    return {waitForChange:true}
  }},subagents:{},warn:assert.fail},{profiles:[profile]})
  scheduler.runProfile=async()=>{starts++}
  try {
    await scheduler.notifyPublication(owner,f.first,{mode:'every-publication',autoMergeWindowMs:0})
    const [[key,entry]]=scheduler.loops
    for (let i=0;i<2;i++) {
      assert.ok(entry.timer)
      clearTimeout(entry.timer)
      entry.timer=undefined
      await scheduler.drain(key,entry)
      assert.equal(starts,0)
      assert.equal(entry.publications.size,1)
    }
    assert.equal(entry.timer,undefined,'a stable wait requires an actual change')
  } finally { scheduler.dispose(); await f.close() }
})
