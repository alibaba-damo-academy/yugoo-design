import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const { DshAdvisoryScheduler } = await import('../src/dsh-advisory-plugin.ts')
const { OFFICIAL_GROUNDING_PROFILE } = await import('../src/official-advisory-profiles.ts')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const agent = { id: 'policy-test', session: { snapshotEvents: () => [] } }
const profile = OFFICIAL_GROUNDING_PROFILE
const publication = revision => ({ revision, records: [], snapshot: {
  design: {}, latestDesignChange: { journalRevision: revision, commit: `checkpoint-${revision}` },
} })

test('DSH continuous dispatch carries fresh bounded cycle IDs without file updates',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const requests=[]
  const scheduler=new DshAdvisoryScheduler({design:{readDesignJournal:async()=>publication(1)},subagents:{},warn:message=>{throw new Error(message)}},{profiles:[profile]})
  scheduler.schedule=()=>{}
  scheduler.runProfile=async (_agent,_profile,revision,_signal,_started,request)=>requests.push({revision,kind:request.kind,id:request.cycle})
  const dispatch = async () => {
    t.mock.timers.tick(60000)
    for(let i=0;i<10;i++)await Promise.resolve()
    const [key, entry]=[...scheduler.loops][0]
    await scheduler.drain(key, entry)
  }
  try {
    await scheduler.configureReviews(agent,{mode:'continuous',autoMergeWindowMs:30000,continuousIntervalMs:60000})
    await dispatch()
    await dispatch()
    assert.deepEqual(requests.map(item=>item.revision),[1,1])
    assert.notEqual(requests[0].id,requests[1].id)
    assert.ok(requests.every(r=>r.kind==='periodic' && r.id.length>0 && r.id.length<=64))
    await scheduler.configureReviews(agent,{mode:'off',autoMergeWindowMs:30000})
    t.mock.timers.tick(600000)
    assert.equal(requests.length,2)
  }finally{scheduler.dispose()}
})
function harness(design = {}) {
  const calls = []
  const scheduler = new DshAdvisoryScheduler({ design, subagents: {}, warn: message => { throw new Error(message) } }, { profiles: [profile] })
  scheduler.runProfile = async (_agent, _profile, revision, signal, onStarted, request, onCompleted, publication) => {
    onStarted()
    calls.push({ revision, signal, attemptId:request?.requestId, journal: publication?.target.journal })
    await sleep(15)
    onCompleted()
  }
  return { scheduler, calls }
}

const continuous = {mode:'continuous', autoMergeWindowMs:30, continuousIntervalMs:60000}
const automatic = {mode:'auto', autoMergeWindowMs:30}
for (const race of ['manual','reconfigured','same-policy']) {
  test('a continuous tick revalidates its cadence and idle slot after reading the journal: '+race,async()=>{
    const read=Promise.withResolvers()
    const {scheduler,calls}=harness({readDesignJournal:()=>read.promise})
    scheduler.schedule=()=>{}
    try {
      await scheduler.configureReviews(agent,continuous)
      const pending=scheduler.continuousClocks.get(agent.id).tick()
      if (race==='manual') {
        assert.deepEqual(scheduler.requestManualReviews(agent,1,[profile],'periodic-user',{...automatic,depth:'light'}),[profile])
      } else {
        if (race==='reconfigured') await scheduler.configureReviews(agent,automatic)
        await scheduler.configureReviews(agent,continuous)
      }
      read.resolve(publication(1))
      await pending
      for (const [key,entry] of scheduler.loops) await scheduler.drain(key,entry)
      assert.equal(calls.length,race==='reconfigured'?0:1)
      if (race==='manual') assert.equal(calls[0].attemptId,'periodic-user')
    } finally {scheduler.dispose()}
  })
}

test('disabling a cycle while feedback is being sampled cannot leave a phantom scheduled job',async()=>{
  const feedback=Promise.withResolvers()
  const {scheduler,calls}=harness({readDesignJournal:async()=>publication(1),automaticReviewFeedback:()=>feedback.promise})
  try {
    await scheduler.configureReviews(agent,continuous)
    await scheduler.continuousClocks.get(agent.id).tick()
    const [[key,entry]]=scheduler.loops
    clearTimeout(entry.timer)
    const pending=scheduler.drain(key,entry)
    await scheduler.configureReviews(agent,automatic)
    feedback.resolve({waitForChange:true})
    await pending
    assert.equal(scheduler.status(agent).phase,'idle')
    assert.deepEqual(calls,[])
  } finally {scheduler.dispose()}
})

test('an explicit same-input request can replace a cycle parked behind feedback even with a periodic-looking request id',async()=>{
  const {scheduler,calls}=harness({readDesignJournal:async()=>publication(1),automaticReviewFeedback:async()=>({waitForChange:true})})
  scheduler.schedule=()=>{}
  try {
    await scheduler.configureReviews(agent,continuous)
    await scheduler.continuousClocks.get(agent.id).tick()
    const [[key,entry]]=scheduler.loops
    await scheduler.drain(key,entry)
    assert.equal(entry.ready.kind,'periodic')
    assert.deepEqual(scheduler.requestManualReviews(agent,1,[profile],'periodic-5'),[profile])
    scheduler.notify(agent,2)
    await scheduler.configureReviews(agent,{...automatic,mode:'off'})
    await scheduler.drain(key,entry)
    assert.deepEqual(calls.map(r=>[r.revision,r.attemptId]),[[1,'periodic-5']])
  } finally {scheduler.dispose()}
})
test('every-publication runs pinned FIFO without cancelling active reviewer', async () => {
  const { scheduler, calls } = harness()
  try {
    const policy = { mode: 'every-publication', autoMergeWindowMs: 30000 }
    scheduler.notifyPublication(agent, publication(1), policy)
    await sleep(5)
    scheduler.notifyPublication(agent, publication(2), policy)
    scheduler.notifyPublication(agent, publication(3), policy)
    scheduler.notifyPublication(agent, publication(3), policy)
    await sleep(90)
    assert.deepEqual(calls.map(call => call.revision), [1, 2, 3])
    assert.ok(calls.every(call => !call.signal.aborted))
    assert.ok(calls.every(call => call.journal.snapshot.latestDesignChange.journalRevision === call.revision))
  } finally { scheduler.dispose() }
})
test('auto coalesces pending publications using configured window', async () => {
  const { scheduler, calls } = harness()
  try {
    const policy = { mode: 'auto', autoMergeWindowMs: 20 }
    scheduler.notifyPublication(agent, publication(1), policy)
    scheduler.notifyPublication(agent, publication(2), policy)
    assert.equal(calls.length, 0)
    await sleep(60)
    assert.deepEqual(calls.map(call => call.revision), [2])
  } finally { scheduler.dispose() }
})
test('updating the merge window reschedules already pending work',async()=>{
  const {scheduler,calls}=harness()
  try {
    await scheduler.notifyPublication(agent,publication(1),{mode:'auto',autoMergeWindowMs:1000})
    await scheduler.configureReviews(agent,{mode:'auto',autoMergeWindowMs:0})
    await sleep(40)
    assert.deepEqual(calls.map(call=>call.revision),[1])
  }finally{scheduler.dispose()}
})
test('a queued explicit review keeps priority when a publication enters the merge window', async () => {
  const { scheduler, calls } = harness()
  try {
    scheduler.requestManualReviews(agent, 1, [profile], 'human-request-1')
    await scheduler.notifyPublication(agent, publication(2), { mode: 'auto', autoMergeWindowMs: 30000 })
    await sleep(50)
    assert.deepEqual(calls.map(call => [call.revision, call.attemptId]), [[1, 'human-request-1']])
    assert.equal([...scheduler.loops.values()][0].publications.latest().checkpoint, 'checkpoint-2')
  } finally { scheduler.dispose() }
})
test('same publication wakes a retained queue after a transient read failure without re-admitting it', async () => {
  const { DesignReviewPublicationQueue } = await import('../src/design-review-policy.ts')
  const queue = new DesignReviewPublicationQueue()
  const policy = { mode: 'every-publication', autoMergeWindowMs: 30000 }
  let fail = false
  const { scheduler, calls } = harness({ async reviewPublicationQueue(_agent, _profile, operation) {
    if (fail) throw Error('queue read unavailable')
    return operation(queue)
  } })
  try {
    await scheduler.notifyPublication(agent, publication(1), policy)
    fail = true
    await sleep(30)
    assert.equal([...scheduler.loops.values()][0].phase, 'failed')
    assert.equal(queue.size, 1)
    fail = false
    await scheduler.notifyPublication(agent, publication(1), policy)
    await sleep(50)
    assert.deepEqual(calls.map(call => call.revision), [1])
    assert.equal(queue.size, 0)
  } finally { scheduler.dispose() }
})
test('off removes queued automatic work but explicit human recheck bypasses mode and window', async () => {
  const { scheduler, calls } = harness()
  try {
    scheduler.notifyPublication(agent, publication(1), { mode: 'auto', autoMergeWindowMs: 1000 })
    scheduler.configureReviews(agent, { mode: 'off', autoMergeWindowMs: 1000 })
    assert.throws(() => scheduler.requestReviews(agent, 1, [profile]), /disabled by user/)
    scheduler.notifyPublication(agent, publication(2), { mode: 'off', autoMergeWindowMs: 1000 })
    await sleep(10)
    assert.equal(calls.length, 0)
    scheduler.requestManualReviews(agent, 2, [profile], 'human-request-1')
    await sleep(50)
    assert.deepEqual(calls.map(call => [call.revision, call.attemptId]), [[2, 'human-request-1']])
  } finally { scheduler.dispose() }
})
