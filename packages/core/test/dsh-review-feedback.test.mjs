import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const { default: DesignService } = await import('../src/design-service.ts')
const { apply: installAdvisory, DshAdvisoryScheduler } = await import('../src/dsh-advisory-plugin.ts')
const { OFFICIAL_GROUNDING_PROFILE: profile } = await import('../src/official-advisory-profiles.ts')
const { OFFICIAL_ADVISORY_PROFILES } = await import('../src/official-advisory-profiles.ts')
const { computeAdvisoryReviewFeedback } = await import('../src/advisory-review-feedback.ts')
const { DesignReviewPublicationQueue } = await import('../src/design-review-policy.ts')
const { apply: installSkillTool } = await import('../src/dsh-run-design-skill-tool.ts')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

function foregroundFixture() {
  const events = [], changes = []
  let projectId = 'project-one', invocation = 0
  const owner = { foregroundReviewBatches: new WeakMap(), observeReviewBatch: DesignService.prototype.observeReviewBatch,
    foregroundObservations: new WeakMap(), selectionForAgent: () => ({ projectId }),
    notifyWorkspaceChange: change => changes.push(change),
    foregroundAwaitingInput: DesignService.prototype.foregroundAwaitingInput }
  const agent = { session: { snapshotEvents: () => events }, status: 'running' }
  return { agent, changes, observe: inputs => DesignService.prototype.observeForegroundExecution.call(owner, agent, inputs, String(++invocation)),
    waiting: () => owner.foregroundAwaitingInput(agent),
    started: (id = String(invocation)) => DesignService.prototype.foregroundExecutionStarted.call(owner, agent, id),
    input: kind => events.push({ type: 'user/message', data: { source: { kind } } }),
    select: value => { projectId = value } }
}

test('an ungated coordinator input request recovers on direct human input', () => {
  const f = foregroundFixture(), observe = f.observe(0)
  assert.equal(f.waiting(), false, 'running alone is not a wait')
  observe({ kind: 'await_user' }); assert.equal(f.waiting(), true)
  f.input('plugin'); assert.equal(f.waiting(), true)
  f.input('user'); assert.equal(f.waiting(), false)
  observe({ kind: 'await_user' }); assert.equal(f.waiting(), false, 'late settlement predates real input')
  const current = f.observe(1)
  current({ kind: 'await_user' }); assert.equal(f.waiting(), true)
  current({ kind: 'failed' }); assert.equal(f.waiting(), false, 'failure does not become a permanent wait')
  f.observe(undefined)({ kind: 'await_user' }); assert.equal(f.waiting(), false, 'unknown history cannot block')
})

const mustEditGate = (invocationId = 'questions') => ({ kind: 'must_edit', invocationId, pin: {
  invocationId, projectId: 'project-one', kitName: 'fixture', kitVersion: '1.0',
  skillName: 'sample', bundleVersion: '1.0', stateRevision: 'question-plan',
} })

test('must-edit remains waiting after ordinary human messages and rejected execution attempts', () => {
  const f = foregroundFixture()
  f.observe(0)({ kind: 'await_user', gate: mustEditGate() })
  f.input('user'); assert.equal(f.waiting(), true, 'a continue message is not an authoritative Panel save')
  f.input('user'); assert.equal(f.waiting(), true, 'another ordinary question still does not edit the saved plan')
  f.input('plugin'); assert.equal(f.waiting(), true)
  f.observe(1)({ kind: 'invalid' }); assert.equal(f.waiting(), true, 'an invalid Bundle never starts different work')
  f.observe(1)({ kind: 'failed' }); assert.equal(f.waiting(), true, 'failure before business admission cannot consume the old gate')
})

test('must-edit releases for actual new business execution while late old settlement stays inert', () => {
  const f = foregroundFixture(), old = f.observe(0)
  old({ kind: 'await_user', gate: mustEditGate() })
  f.input('user')
  const current = f.observe(1)
  assert.equal(f.waiting(), true, 'preparing another tool call does not prove new business has started')
  f.started(); assert.equal(f.waiting(), false)
  current({ kind: 'await_user', gate: mustEditGate('new-business') }); assert.equal(f.waiting(), true)
  f.started('1'); assert.equal(f.waiting(), true, 'a late earlier start cannot release the new invocation')
  old({ kind: 'completed' }); assert.equal(f.waiting(), true)
  f.select('project-two'); assert.equal(f.waiting(), false)
})

test('older callbacks and another selected project cannot block current work', () => {
  const f = foregroundFixture(), old = f.observe(0), current = f.observe(0)
  old({ kind: 'await_user' }); assert.equal(f.waiting(), false)
  current({ kind: 'await_user' }); assert.equal(f.waiting(), true)
  old({ kind: 'completed' }); assert.equal(f.waiting(), true)
  f.select('project-two'); assert.equal(f.waiting(), false)
  current({ kind: 'await_user' }); assert.equal(f.waiting(), false)
})

test('canonical tool reports its settled outcome and retains observation for main-mode settlement', async () => {
  for (const main of [false, true]) {
    const f = foregroundFixture(), observed = []
    let tool, settle
    f.agent.session.snapshotEvents = () => [{ type: 'tool/call', data: { callId: 'call', turn: 1, step: 1 } }]
    const waiting = { kind: 'await_user', summary: 'Needs user input' }
    installSkillTool({ on() {}, tools: { register(value) { tool = value } } }, {
      observeForegroundExecution(_agent, count) {
        assert.equal(count, 0)
        const observe = f.observe(count)
        return result => { observed.push(result.kind); observe(result) }
      },
      run: async () => main ? { kind: 'in_progress', summary: 'Working here' } : waiting,
      onMainSettlement(_agent, callback) { settle = callback },
    })
    const result = await tool.execute({ name: 'example' }, { agent: f.agent, rootCallId: 'call',
      signal: new AbortController().signal, concludeTurn() {} })
    assert.ok(result)
    if (main) { assert.equal(f.waiting(), false); await settle(waiting) }
    assert.deepEqual(observed, ['await_user'])
    assert.equal(f.waiting(), true)
  }
})

const publication = revision => ({ revision, records: [], snapshot: {
  design: {}, latestDesignChange: { journalRevision: revision, commit: `checkpoint-${revision}` },
} })
function schedulerFixture() {
  let waiting = true, notBefore
  const calls = [], feedbackCalls = [], agent = { id: 'feedback-agent', session: { snapshotEvents: () => [] } }
  const scheduler = new DshAdvisoryScheduler({ design: {
    automaticReviewFeedback: async (_agent, input) => {
      feedbackCalls.push(input)
      return { waitForChange: waiting, ...(notBefore === undefined ? {} : { notBefore }) }
    },
  }, subagents: {}, warn: assert.fail }, { profiles: [profile] })
  scheduler.runProfile = async (_agent, _profile, revision, _signal, started, request, completed) => {
    started(); calls.push({ revision, attempt:request?.requestId }); completed()
  }
  return { scheduler, agent, calls, feedbackCalls, ready() { waiting = false }, until(time) { waiting = false; notBefore = time } }
}

test('foreground wait keeps latest automatic target without polling; recovery does not bypass merge window', async () => {
  const f = schedulerFixture(), policy = { mode: 'auto', autoMergeWindowMs: 100 }
  try {
    await f.scheduler.notifyPublication(f.agent, publication(1), policy)
    f.scheduler.feedbackChanged(f.agent)
    await pause(20)
    assert.equal(f.calls.length, 0)
    assert.equal(f.feedbackCalls.length, 1)
    await pause(25); assert.equal(f.feedbackCalls.length, 1, 'waiting never starts polling')
    await f.scheduler.notifyPublication(f.agent, publication(2), policy)
    f.ready(); f.scheduler.feedbackChanged(f.agent)
    await pause(25); assert.equal(f.calls.length, 0, 'wake preserves actual quiet deadline')
    await pause(100); assert.deepEqual(f.calls, [{ revision: 2, attempt: undefined }])
  } finally { f.scheduler.dispose() }
})

test('automatic reviews wake on recorded input even when admission happens well after claim', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const flush = async () => { t.mock.timers.tick(1); await new Promise(resolve => setImmediate(resolve)) }
  const hooks = new Map(), calls = [], checks = []
  const f = foregroundFixture(), { agent } = f
  agent.id = 'waiting-agent'
  let scheduler
  installAdvisory({
    design: {
      registerAdvisoryRuntime(value) { scheduler = value; return () => {} },
      registerWorkspaceChangeListener: () => () => {},
      setAdvisoryInboxLimit() {},
      automaticReviewFeedback(_agent, input) {
        checks.push(f.waiting())
        return computeAdvisoryReviewFeedback({ ...input, entries: [], foregroundWaiting: checks.at(-1) })
      },
    },
    on: (name, handler) => hooks.set(name, handler), inject() {}, logger: { warn: assert.fail },
    effect: setup => t.after(setup()),
  })
  const profiles = Object.keys(OFFICIAL_ADVISORY_PROFILES).sort()
  scheduler.runProfile = async (_agent, profile, revision) => { calls.push({ profile, revision }) }
  const record = source => {
    const event = { type: 'user/message', data: { source } }
    agent.session.snapshotEvents().push(event)
    hooks.get('session/event')(agent.session, event)
  }
  f.observe(0)({ kind: 'await_user', gate: { kind: 'user_continue' } })
  await scheduler.notifyPublication(agent, publication(55), { mode: 'auto', autoMergeWindowMs: 0 })
  await flush()
  assert.deepEqual(checks, profiles.map(() => true))
  hooks.get('agent/inbox/claimed')?.({ agent, message: { source: { kind: 'user' } } })
  await flush()
  const claimChecks = checks.length
  record({ kind: 'plugin' })
  record({ kind: 'yugoo-design', form: 'project-entry', selection: 'unchanged' })
  hooks.get('session/event')({}, { type: 'user/message', data: { source: { kind: 'user' } } })
  await flush()
  assert.equal(checks.length, claimChecks, 'other sessions, notices and project context do not wake this queue')
  assert.deepEqual(calls, [])
  record({ kind: 'user' })
  await flush()
  assert.deepEqual(calls.map(c => c.profile).sort(), profiles, 'no subsequent tool or turn end is required')
  assert.ok(calls.every(c => c.revision === 55))
  assert.equal(claimChecks, profiles.length, 'claim alone must not cause an early feedback read')
  record({ kind: 'yugoo-design', form: 'project-entry', command: 'review' })
  await flush()
  assert.equal(calls.length, profiles.length, 'no replay')
})

test('must-edit ordinary input keeps all automatic profiles parked until real business starts', async () => {
  const f = foregroundFixture(), calls = [], profiles = Object.keys(OFFICIAL_ADVISORY_PROFILES)
  f.observe(0)({ kind: 'await_user', gate: mustEditGate() })
  const scheduler = new DshAdvisoryScheduler({ design: {
    automaticReviewFeedback: async (_agent, input) => computeAdvisoryReviewFeedback({
      ...input, entries: [], foregroundWaiting: f.waiting(),
    }),
  }, subagents: {}, warn: assert.fail }, { profiles })
  scheduler.runProfile = async (_agent, profile, revision) => { calls.push({ profile, revision }) }
  try {
    await scheduler.notifyPublication(f.agent, publication(1), { mode: 'auto', autoMergeWindowMs: 10 })
    await pause(20)
    f.input('user'); scheduler.feedbackChanged(f.agent)
    await scheduler.notifyPublication(f.agent, publication(2), { mode: 'auto', autoMergeWindowMs: 10 })
    await pause(30)
    assert.deepEqual(calls, [], 'ordinary chat and a newer publication cannot substitute for the missing save')
    assert.notEqual(scheduler.status(f.agent).phase, 'running')
    f.observe(1)({ kind: 'invalid' }); scheduler.feedbackChanged(f.agent)
    await pause(20); assert.deepEqual(calls, [])
    f.observe(1)
    f.started(); scheduler.feedbackChanged(f.agent)
    await pause(30)
    assert.deepEqual(calls.map(c => c.profile).sort(), [...profiles].sort())
    assert.ok(calls.every(c => c.revision === 2), 'recovery preserves the latest queued target')
  } finally { scheduler.dispose() }
})

test('pressure cooldown retains its target and an explicit manual request bypasses waiting', async () => {
  const f = schedulerFixture()
  try {
    f.until(Date.now() + 110)
    await f.scheduler.notifyPublication(f.agent, publication(1), { mode: 'every-publication', autoMergeWindowMs: 0 })
    await pause(25); assert.equal(f.calls.length, 0)
    f.scheduler.feedbackChanged(f.agent)
    await pause(20); assert.equal(f.calls.length, 0)
    await pause(100); assert.equal(f.calls[0]?.revision, 1)
  } finally { f.scheduler.dispose() }
  const manual = schedulerFixture()
  try {
    manual.scheduler.requestManualReviews(manual.agent, 3, [profile], 'human-explicit')
    await pause(25)
    assert.deepEqual(manual.calls, [{ revision: 3, attempt: 'human-explicit' }])
    assert.equal(manual.feedbackCalls.length, 0)
  } finally { manual.scheduler.dispose() }
})

test('must-edit also parks initiative and periodic admission while explicit manual recheck remains available', async () => {
  for (const source of ['initiative', 'periodic']) {
    const f = foregroundFixture(), calls = []
    f.observe(0)({ kind: 'await_user', gate: mustEditGate() })
    const scheduler = new DshAdvisoryScheduler({ design: {
      automaticReviewFeedback: async (_agent, input) => computeAdvisoryReviewFeedback({
        ...input, entries: [], foregroundWaiting: f.waiting(),
      }),
    }, subagents: {}, warn: assert.fail }, { profiles: [profile] })
    scheduler.runProfile = async (_agent, _profile, revision, _signal, _started, request) => { calls.push({ revision, attempt:request?.requestId }) }
    try {
      if (source === 'initiative') scheduler.requestReviews(f.agent, 1, [profile])
      else {
        scheduler.ports.design.readDesignJournal = async () => publication(1)
        await scheduler.configureReviews(f.agent, { mode:'continuous', autoMergeWindowMs:20 })
        await scheduler.continuousClocks.get(String(f.agent.id)).tick()
      }
      await pause(20)
      f.input('user'); scheduler.feedbackChanged(f.agent)
      await pause(20); assert.deepEqual(calls, [], source)
      scheduler.requestManualReviews(f.agent, 2, [profile], 'human-explicit-recheck')
      await pause(20)
      assert.deepEqual(calls, [{ revision: 2, attempt: 'human-explicit-recheck' }])
      assert.equal(f.waiting(), true, 'manual analysis does not consume the unanswered handoff')
    } finally { scheduler.dispose() }
  }
})

test('DSH actual backlog blocks all three automatic profiles across saves and resumes latest after handling', async () => {
  const profiles = Object.keys(OFFICIAL_ADVISORY_PROFILES), calls = []
  assert.equal(profiles.length, 3)
  const entries = profiles.map(profile => ({ status: 'pending', publishedAt: 1000,
    advisory: { id: profile, profile, attention: 'human-review', items: [{ id: 'one' }, { id: 'two' }] } }))
  const scheduler = new DshAdvisoryScheduler({ design: {
    automaticReviewFeedback: async (_agent, input) => computeAdvisoryReviewFeedback({ ...input, entries }),
  }, subagents: {}, warn: assert.fail }, { profiles })
  scheduler.runProfile = async (_agent, profile, revision) => { calls.push({ profile, revision }) }
  const agent = { id: 'backlog-agent' }, policy = { mode: 'auto', autoMergeWindowMs: 20 }
  try {
    await scheduler.notifyPublication(agent, publication(1), policy)
    await pause(50); assert.equal(calls.length, 0)
    await scheduler.notifyPublication(agent, publication(2), policy)
    await pause(50); assert.equal(calls.length, 0)
    entries[0].status = 'deferred'; scheduler.feedbackChanged(agent)
    await pause(50); assert.equal(calls.length, 0, 'Later is still unhandled')
    entries[0].status = 'accepted'; scheduler.feedbackChanged(agent)
    await pause(50); assert.equal(calls.length, 0, 'below capacity resumes at its nonlinear deadline')
    await pause(450)
    assert.deepEqual(calls.map(call => call.profile).sort(), [...profiles].sort())
    assert.ok(calls.every(call => call.revision === 2))
  } finally { scheduler.dispose() }
})

test('a long continuous backoff cannot overflow into a one millisecond review polling loop', async () => {
  const f = schedulerFixture()
  try {
    f.until(Date.now() + 8_640_000_000)
    await f.scheduler.notifyPublication(f.agent, publication(1), {mode:'every-publication',autoMergeWindowMs:0})
    await pause(40)
    assert.equal(f.calls.length,0)
    assert.equal(f.feedbackCalls.length,1)
  } finally { f.scheduler.dispose() }
})

test('restarted initiative and periodic entries hydrate completed-review anchors with no pending publication', async () => {
  for (const periodic of [false,true]) {
    const queue = new DesignReviewPublicationQueue()
    const completedAt = Date.now(); queue.reviewed(completedAt)
    const entries = [{status:'pending',publishedAt:1000,
      advisory:{id:'old',profile,attention:'human-review',items:[{id:'1'},{id:'2'},{id:'3'},{id:'4'}]}}]
    const calls = [], observations = []
    const scheduler = new DshAdvisoryScheduler({design:{
      reviewPublicationQueue: async (_agent,_profile,operation) => operation(queue),
      automaticReviewFeedback: async (_agent,input) => {
        observations.push(input.lastReviewAt)
        return computeAdvisoryReviewFeedback({...input,entries})
      },
    },subagents:{},warn:assert.fail},{profiles:[profile]})
    scheduler.runProfile = async (_agent,_profile,revision,_signal,started,_attempt,completed) => {
      started();calls.push(revision);completed()
    }
    const agent={id:`restored-${periodic}`,session:{snapshotEvents:()=>[]}}
    try {
      await scheduler.configureReviews(agent,{mode:periodic?'continuous':'auto',autoMergeWindowMs:20})
      if(periodic) {
        scheduler.ports.design.readDesignJournal=async()=>publication(7)
        await scheduler.continuousClocks.get(String(agent.id)).tick()
      }
      else scheduler.requestReviews(agent,7,[profile])
      await pause(30)
      assert.equal(calls.length,0)
      assert.equal(observations[0],completedAt)
      assert.equal(queue.size,0)
      entries[0].status='rejected';scheduler.feedbackChanged(agent)
      await pause(30);assert.deepEqual(calls,[7])
    } finally {scheduler.dispose()}
  }
})

test('DSH nonlinear cooldown survives saves and empty completions; dynamic capacity wakes the latest target', async () => {
  const entries = [{status: 'pending', publishedAt: 1000,
    advisory: {id: 'a',profile,attention: 'human-review',items: [{id:'1'},{id:'2'},{id:'3'},{id:'4'}]}}]
  const calls = [], scheduler = new DshAdvisoryScheduler({design: {
    automaticReviewFeedback: async (_agent,input) => computeAdvisoryReviewFeedback({...input,entries}),
    setAdvisoryInboxLimit() {}, refreshAdvisoryProjection: async () => {},
  }, subagents: {}, warn: assert.fail}, {profiles:[profile]})
  scheduler.runProfile = async (_agent,_profile,revision,_signal,started,_attempt,completed) => {
    started(); calls.push(revision); completed() // a real completed zero-finding pass
  }
  const agent = {id:'nonlinear'}, policy = {mode:'auto',autoMergeWindowMs:20}
  try {
    await scheduler.notifyPublication(agent,publication(1),policy)
    await pause(40); assert.equal(calls.length,0)
    scheduler.setMaxSuggestions(4)
    await scheduler.notifyPublication(agent,publication(2),policy)
    await pause(40); assert.equal(calls.length,0)
    scheduler.setMaxSuggestions(10)
    await pause(20); assert.deepEqual(calls,[2])
    await scheduler.notifyPublication(agent,publication(3),policy)
    await pause(25); assert.deepEqual(calls,[2], 'empty completion keeps nonlinear delay')
    await pause(70); assert.deepEqual(calls,[2,3])
  } finally {scheduler.dispose()}
})

test('a live sibling writer holds only its own automatic batch until the last save', async () => {
  const { designSkillInvocationId } = await import('../src/dsh-run-design-skill-tool.ts')
  const { livePublicationSibling } = await import('../src/dsh-advisory-context.ts')
  const { DesignReviewPublicationQueue } = await import('../src/design-review-policy.ts')
  const calls = ['first', 'second'].map(id => ({ type: 'tool-call', id, name: 'run_design_skill' }))
  const message = { type: 'assistant/message', data: { message: { content: calls } } }
  const running = id => ({ type: 'tool/call', data: { name: 'run_design_skill', callId: id } })
  const result = id => ({ type: 'tool/result', data: { message: { toolCallId: id } } })
  const events = [message, running('first'), result('first'), running('second')]
  const agent = { id: 'writer', status: 'running', session: { events } }
  const saved = (rev, id) => {
    const journal = publication(rev)
    journal.records.push({ type: 'design/changed', revision: rev, data: {
      commit: journal.snapshot.latestDesignChange.commit, execution: { invocationId: designSkillInvocationId(id) },
    } })
    return journal
  }
  const first = saved(1, 'first'), second = saved(2, 'second')
  assert.equal(livePublicationSibling(agent, first), 'second')
  assert.equal(livePublicationSibling(agent, saved(3, 'unrelated')), undefined)
  assert.equal(livePublicationSibling(agent, second), undefined)
  for (const mode of ['every-publication', 'auto']) {
    const q = new DesignReviewPublicationQueue({ mode, autoMergeWindowMs: 0 })
    q.publish({ checkpoint: 'first', journal: first }, 1)
    assert.equal(q.dueMergeableTarget(2), undefined)
    assert.ok(q.take(2))
  }
  const mixed = new DesignReviewPublicationQueue({ mode: 'every-publication', autoMergeWindowMs: 10 })
  mixed.publish({ checkpoint: 'immutable', journal: first }, 0)
  mixed.configure({ mode: 'auto', autoMergeWindowMs: 10 })
  mixed.publish({ checkpoint: 'latest', journal: second }, 1)
  assert.equal(mixed.dueMergeableTarget(20), undefined)
  assert.equal(mixed.take(20)?.checkpoint, 'immutable')
  assert.equal(mixed.dueMergeableTarget(20)?.checkpoint, 'latest')
  assert.equal(livePublicationSibling({ ...agent, status: 'idle' }, first), undefined)
  assert.equal(livePublicationSibling({ ...agent, session: {} }, first), undefined)
  const transitions = []
  const scheduler = new DshAdvisoryScheduler({ design: {}, subagents: {}, warn: assert.fail }, { profiles: [profile] })
  scheduler.runProfile = async (_a, _p, revision, _s, started, _id, completed) => {
    started(); transitions.push(revision); completed()
  }
  const policy = { mode: 'auto', autoMergeWindowMs: 10 }
  try {
    await scheduler.notifyPublication(agent, first, policy)
    await pause(50)
    assert.deepEqual(transitions, [])
    const entry = [...scheduler.loops.values()][0]
    assert.equal(entry.waitingSibling, 'second')
    assert.equal(entry.timer, undefined)
    scheduler.siblingSettled(agent.session, 'irrelevant')
    assert.equal(entry.timer, undefined)
    let finishSave
    const queuedSave = new Promise(resolve => { finishSave = resolve })
    events.push(result('second')); scheduler.siblingSettled(agent.session, 'second', () => queuedSave)
    scheduler.feedbackChanged(agent)
    await pause(30); assert.deepEqual(transitions, [], 'a result arriving before durable admission cannot wake the old target')
    await scheduler.notifyPublication(agent, second, policy); finishSave()
    await pause(50)
    assert.deepEqual(transitions, [2])
    // A sibling that fails without saving must release the retained first target.
    events.splice(-1)
    const retry = saved(4, 'first')
    await scheduler.notifyPublication(agent, retry, policy); await pause(50)
    assert.equal(entry.waitingSibling, 'second')
    events.push(result('second')); scheduler.siblingSettled(agent.session, 'second')
    await pause(40); assert.deepEqual(transitions, [2, 4])
    events.pop()
    const waiting = saved(5, 'first')
    await scheduler.notifyPublication(agent, waiting, policy)
    await pause(40)
    assert.equal(entry.waitingSibling, 'second')
    await scheduler.notifyPublication(agent, waiting, { ...policy, mode: 'every-publication' })
    await pause(40)
    assert.deepEqual(transitions, [2, 4, 5], 'changing policy wakes the retained target exactly once')
    events.push({ type: 'turn/end', data: {} })
    assert.equal(livePublicationSibling(agent, first), undefined)
  } finally { scheduler.dispose() }
})
