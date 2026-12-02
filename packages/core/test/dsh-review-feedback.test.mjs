import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const { default: DesignService } = await import('../src/design-service.ts')
const { DshAdvisoryScheduler } = await import('../src/dsh-advisory-plugin.ts')
const { OFFICIAL_GROUNDING_PROFILE: profile } = await import('../src/official-advisory-profiles.ts')
const { OFFICIAL_ADVISORY_PROFILES } = await import('../src/official-advisory-profiles.ts')
const { computeAdvisoryReviewFeedback } = await import('../src/advisory-review-feedback.ts')
const { apply: installSkillTool } = await import('../src/dsh-run-design-skill-tool.ts')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

function foregroundFixture() {
  const events = [], changes = []
  let projectId = 'project-one'
  const owner = { foregroundObservations: new WeakMap(), selectionForAgent: () => ({ projectId }),
    notifyWorkspaceChange: change => changes.push(change),
    foregroundAwaitingInput: DesignService.prototype.foregroundAwaitingInput }
  const agent = { session: { snapshotEvents: () => events }, status: 'running' }
  return { agent, changes, observe: inputs => DesignService.prototype.observeForegroundExecution.call(owner, agent, inputs),
    waiting: () => owner.foregroundAwaitingInput(agent),
    input: kind => events.push({ type: 'user/message', data: { source: { kind } } }),
    select: value => { projectId = value } }
}

test('only a current structured await_user result pauses review; direct human input recovers', () => {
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
  const calls = [], feedbackCalls = [], agent = { id: 'feedback-agent' }
  const scheduler = new DshAdvisoryScheduler({ design: {
    automaticReviewFeedback: async (_agent, input) => {
      feedbackCalls.push(input)
      return { waitForChange: waiting, ...(notBefore === undefined ? {} : { notBefore }) }
    },
  }, subagents: {}, warn: assert.fail }, { profiles: [profile] })
  scheduler.runProfile = async (_agent, _profile, revision, _signal, started, attempt, completed) => {
    started(); calls.push({ revision, attempt }); completed()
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
    await pause(50)
    assert.deepEqual(calls.map(call => call.profile).sort(), [...profiles].sort())
    assert.ok(calls.every(call => call.revision === 2))
  } finally { scheduler.dispose() }
})
