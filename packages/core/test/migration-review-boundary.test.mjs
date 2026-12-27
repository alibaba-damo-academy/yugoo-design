import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDshTestRuntime } from './dsh-asar-test-loader.mjs'
const { register } = await import('tsx/esm/api'); register()
const runtime = process.env.DSH_TEST_ASAR || process.env.DSH_TEST_WEB_ANCHOR
  ? loadDshTestRuntime({ asar: process.env.DSH_TEST_ASAR, webAnchor: process.env.DSH_TEST_WEB_ANCHOR }) : undefined
const { default: DesignService } = await import('../src/design-service.ts')
const { DshAdvisoryScheduler, apply: installAdvisoryPlugin } = await import('../src/dsh-advisory-plugin.ts')
const { OFFICIAL_ADVISORY_PROFILES } = await import('../src/official-advisory-profiles.ts')
const { DesignReviewPublicationQueue } = await import('../src/design-review-policy.ts')
test.after(() => runtime?.close())
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const profiles = Object.keys(OFFICIAL_ADVISORY_PROFILES)
const publication = revision => ({ revision, records: [], snapshot: {
  design: {}, advisories: [], latestDesignChange: { journalRevision: revision, commit: `saved-${revision}` },
} })

/** Real command adapter and feedback/queue; no model, storage or project authoring is simulated as E2E. */
function fixture() {
  const events = [], queues = new Map(), calls = []
  const agent = { id: 'migration-parent', status: 'idle', session: { header: {}, snapshotEvents: () => events } }
  const child = { id: 'migration-child', status: 'running', session: { header: { parentSession: agent.id }, snapshotEvents: () => [] } }
  const kit = { name: 'fixture', version: '1', skills: [{ name: 'first' }, { name: 'second' }] }
  const project = { projectId: 'migration-project', name: 'Migrated', root: '/fixture/migrated', kit: { name: kit.name, version: kit.version } }
  let selection, fail = false, scheduler
  const service = Object.assign(Object.create(DesignService.prototype), {
    foregroundReviewBatches: new WeakMap(), foregroundObservations: new WeakMap(),
    selectionForAgent: () => selection,
    listKits: () => [kit], resolveKit: () => kit, latestKit: () => kit,
    requireKnowledgeRuntime: () => ({ defaultProvider: 'fixture' }),
    projects: {
      inspectMigrationSource: async () => ({ metadata: { kit: project.kit } }),
      migrate: async () => { if (fail) throw Error('source unreadable'); return { ...project, sourceRoot: '/fixture/source', migratedBundles: ['first', 'second'] } },
      snapshot: async () => ({ checkpoint: 'initial', bundleStates: {} }),
      list: async () => [],
    },
    conversationPort: () => ({ current: async () => selection,
      select: async record => { selection = { projectId: record.projectId, revision: 1 }; return { revision: 1 } },
    }),
    withJournal: async (_agent, operation) => operation(undefined, 'conversation'),
    journals: { read: async () => ({ snapshot: { advisories: [] } }) },
    reviewPublicationQueue: async (_agent, profile, operation) => {
      const queue = queues.get(profile) ?? new DesignReviewPublicationQueue({ mode: 'auto', autoMergeWindowMs: 10 })
      queues.set(profile, queue)
      return operation(queue)
    },
  })
  function install() {
    scheduler = new DshAdvisoryScheduler({ design: {
      automaticReviewFeedback: (...args) => service.automaticReviewFeedback(...args),
      reviewPublicationQueue: (...args) => service.reviewPublicationQueue(...args),
    }, subagents: {}, warn: assert.fail }, { profiles })
    scheduler.runProfile = async (_agent, profile, revision, _signal, started, request, completed) => {
      started(); calls.push({ profile, revision, attempt:request?.cycle ?? request?.requestId }); completed()
    }
    return scheduler
  }
  function event(type, data = {}) { events.push({ seq: events.length, type, data }) }
  return { service, agent, child, calls, queues, events, install, event,
    migrate: () => service.executeProjectCommand(agent, 'migrate /fixture/source', new AbortController().signal),
    fail: () => { fail = true }, select: id => { selection = { projectId: id, revision: 2 } },
    start(turn = 1) { agent.status = 'running'; event('turn/start', { turn }) },
    stop(reason = 'completed') {
      // The native stopping hook precedes turn/end. Child hooks use the child Agent.
      service.finishForegroundReviewBatch(agent); scheduler?.feedbackChanged(agent)
      event('turn/end', { turn: 1, reason: { kind: reason } }); agent.status = 'idle'
    },
    feedback: (mode = 'auto') => service.automaticReviewFeedback(agent, { policy: { mode, autoMergeWindowMs: 10 }, maxSuggestions: 10, now: Date.now() }),
  }
}

test('only a successful native migrate command observes its owning parent turn', async () => {
  const f = fixture()
  const result = await f.migrate()
  assert.equal(result.kind, 'success')
  assert.match(result.conversationPrompt, /只读来源目录：\/fixture\/source/)
  assert.match(result.conversationPrompt, /尚未发布：first, second/)
  assert.match(result.conversationPrompt, /execution\.mode/)
  assert.match(result.conversationPrompt, /字节未变也要发布/)
  assert.equal(f.service.foregroundReviewBatchActive(f.agent), false, 'command admission does not invent a running turn')
  f.start(); assert.equal((await f.feedback()).waitForChange, true)
  f.service.finishForegroundReviewBatch(f.child)
  assert.equal((await f.feedback()).waitForChange, true, 'a nested Producer/Worker stopping cannot release its parent')
  f.event('turn/end', { turn: 1 })
  assert.equal((await f.feedback()).waitForChange, false, 'actual parent settlement releases even before another scheduler notification')
  f.start(2)
  assert.equal((await f.feedback()).waitForChange, false, 'ordinary next work does not inherit the migration observation')
  const failed = fixture(); failed.fail()
  assert.equal((await failed.migrate()).kind, 'error')
  failed.start(); assert.equal((await failed.feedback()).waitForChange, false)
  const ordinary = fixture(); ordinary.start()
  assert.equal((await ordinary.service.executeProjectCommand(ordinary.agent, 'list', new AbortController().signal)).kind, 'success')
  assert.equal((await ordinary.feedback()).waitForChange, false, 'running alone remains reviewable')
})

test('model tool migration attaches the current turn and project changes cannot retain it', async () => {
  const f = fixture(); f.start(7)
  assert.equal((await f.migrate()).kind, 'success')
  assert.equal((await f.feedback()).waitForChange, true)
  f.select('other-project')
  assert.equal((await f.feedback()).waitForChange, false)
  f.select('migration-project')
  assert.equal((await f.feedback()).waitForChange, false, 'switching back does not revive an ended observation')
})

test('installed native stopping hook releases only the owning parent, including cancellation', async () => {
  const f = fixture(), hooks = new Map(), disposals = []
  await f.migrate(); f.start()
  f.service.registerAdvisoryRuntime = () => () => {}
  f.service.registerWorkspaceChangeListener = () => () => {}
  installAdvisoryPlugin({ design: f.service, logger: { warn: assert.fail },
    inject() {}, on: (name, handler) => hooks.set(name, handler),
    effect: effect => disposals.push(effect()),
  })
  try {
    assert.equal((await f.feedback()).waitForChange, true)
    hooks.get('agent/turn-stopping')({ agent: f.child })
    assert.equal((await f.feedback()).waitForChange, true)
    hooks.get('agent/turn-stopping')({ agent: f.agent })
    assert.equal((await f.feedback()).waitForChange, false, 'stopping releases before turn/end is appended, for completion or cancellation')
  } finally { disposals.forEach(dispose => dispose()) }
})

test('a multi-Bundle request waits for actual admission in the current turn and stays project-local', async () => {
  const f = fixture()
  f.select('project'); f.start()
  f.service.observeForegroundExecution(f.agent, 1, 'first', true)({ kind: 'invalid' })
  assert.equal((await f.feedback()).waitForChange, false)
  f.service.observeForegroundExecution(f.agent, 1, 'second', true)
  f.service.foregroundExecutionStarted(f.agent, 'first')
  assert.equal((await f.feedback()).waitForChange, false)
  f.service.foregroundExecutionStarted(f.agent, 'second')
  assert.equal((await f.feedback()).waitForChange, true)
  for (const mode of ['continuous', 'every-publication']) assert.equal((await f.feedback(mode)).waitForChange, false)
  f.select('other-project')
  assert.equal((await f.feedback()).waitForChange, false)
  f.select('project')
  assert.equal((await f.feedback()).waitForChange, false)
  f.stop(); f.start(2)
  f.service.observeForegroundExecution(f.agent, 2, 'third', false)
  f.service.foregroundExecutionStarted(f.agent, 'third')
  assert.equal((await f.feedback()).waitForChange, false)
})

for (const origin of ['migration', 'multiple_bundles', 'interrupted batch']) test(`all three automatic queues retain the last save across long owner gaps for ${origin}`, async () => {
  const f = fixture()
  if (origin === 'migration') await f.migrate()
  else f.select('project')
  f.start()
  const scheduler = f.install(), policy = { mode: 'auto', autoMergeWindowMs: 10 }
  try {
    for (const revision of [5, 9, 17]) {
      if (origin !== 'migration') {
        const settle = f.service.observeForegroundExecution(f.agent, 1, String(revision), revision === 5)
        f.service.foregroundExecutionStarted(f.agent, String(revision))
        settle({ kind: 'completed' })
      }
      await scheduler.notifyPublication(f.agent, publication(revision), policy)
      await pause(30) // longer than the selected merge window, as in the real migration
      f.service.finishForegroundReviewBatch(f.child); scheduler.feedbackChanged(f.child)
      assert.deepEqual(f.calls, [])
      assert.equal(f.queues.size, 3)
      for (const queue of f.queues.values()) assert.equal(queue.latest().journal.snapshot.latestDesignChange.journalRevision, revision)
    }
    f.stop(origin === 'interrupted batch' ? 'cancelled' : 'completed'); await pause(40)
    assert.equal(f.calls.length, 3)
    assert.deepEqual(new Set(f.calls.map(x => x.profile)), new Set(profiles))
    assert.ok(f.calls.every(x => x.revision === 17 && x.attempt === undefined))
    assert.ok([...f.queues.values()].every(queue => queue.size === 0))
    await pause(30); assert.equal(f.calls.length, 3, 'no extra retry or model poll follows settlement')
  } finally { scheduler.dispose() }
})

test('manual review bypasses migration coalescing without losing the pending automatic target', async () => {
  const f = fixture(); await f.migrate(); f.start()
  const scheduler = f.install(), policy = { mode: 'auto', autoMergeWindowMs: 10 }
  try {
    await scheduler.notifyPublication(f.agent, publication(2), policy); await pause(25)
    scheduler.requestManualReviews(f.agent, 2, [profiles[0]], 'human-recheck')
    await pause(30)
    assert.deepEqual(f.calls, [{ profile: profiles[0], revision: 2, attempt: 'human-recheck' }])
    await scheduler.notifyPublication(f.agent, publication(3), policy)
    f.stop(); await pause(40)
    assert.equal(f.calls.filter(x => x.attempt === undefined).length, 3)
    assert.ok(f.calls.filter(x => x.attempt === undefined).every(x => x.revision === 3))
  } finally { scheduler.dispose() }
})

test('continuous retains its periodic cadence rather than becoming a publication queue', async () => {
  const f = fixture(); await f.migrate(); f.start()
  const scheduler = f.install(), policy = { mode: 'continuous', autoMergeWindowMs: 10, continuousIntervalMs: 60000 }
  try {
    assert.equal((await f.feedback('continuous')).waitForChange, false)
    await scheduler.notifyPublication(f.agent, publication(5), policy); await pause(25)
    assert.deepEqual(f.calls, [], 'continuous does not admit per-publication reviews')
    scheduler.ports.design.readDesignJournal = async () => publication(5)
    await scheduler.continuousClocks.get(String(f.agent.id)).tick()
    await pause(40)
    assert.equal(f.calls.length, 3)
    assert.ok(f.calls.every(x => x.revision === 5 && x.attempt && x.attempt === f.calls[0].attempt))
  } finally { scheduler.dispose() }
})

test('native cancellation and a recreated runtime release durably pending work', async () => {
  for (const recovery of ['cancel', 'restart']) {
    const f = fixture(); await f.migrate(); f.start()
    let scheduler = f.install()
    try {
      await scheduler.notifyPublication(f.agent, publication(4), { mode: 'auto', autoMergeWindowMs: 10 }); await pause(30)
      assert.deepEqual(f.calls, [])
      if (recovery === 'cancel') f.stop('aborted')
      else {
        scheduler.dispose()
        f.service.foregroundReviewBatches = new WeakMap() // new Service has no in-memory parent observation
        scheduler = f.install()
        await scheduler.resumePending(f.agent, { mode: 'auto', autoMergeWindowMs: 10 })
      }
      await pause(40)
      assert.equal(f.calls.length, 3, recovery)
      assert.ok(f.calls.every(x => x.revision === 4))
    } finally { scheduler.dispose() }
  }
})

test('explicit every-publication keeps FIFO semantics inside a migration', async () => {
  const f = fixture(); await f.migrate(); f.start()
  const scheduler = f.install(), policy = { mode: 'every-publication', autoMergeWindowMs: 10 }
  try {
    assert.equal((await f.feedback('every-publication')).waitForChange, false)
    for (const revision of [1, 2, 3]) await scheduler.notifyPublication(f.agent, publication(revision), policy)
    await pause(50)
    for (const profile of profiles) assert.deepEqual(f.calls.filter(x => x.profile === profile).map(x => x.revision), [1, 2, 3])
  } finally { scheduler.dispose() }
})

test('two actual admissions in one parent turn coalesce pending work even when scope is omitted', async () => {
  const f = fixture()
  f.select('project'); f.start()
  const scheduler = f.install()
  const policy = { mode: 'auto', autoMergeWindowMs: 10 }
  function admit(id) {
    const settle = f.service.observeForegroundExecution(f.agent, 1, id)
    f.service.foregroundExecutionStarted(f.agent, id)
    settle({ kind: 'completed' })
  }
  try {
    admit('one')
    admit('one')
    f.service.observeForegroundExecution(f.agent, 1, 'invalid')({ kind: 'invalid' })
    assert.equal((await f.feedback()).waitForChange, false)
    await scheduler.notifyPublication(f.agent, publication(5), policy)
    admit('two')
    assert.equal((await f.feedback()).waitForChange, true)
    for (const mode of ['continuous', 'every-publication']) assert.equal((await f.feedback(mode)).waitForChange, false)
    await pause(35)
    assert.deepEqual(f.calls, [])
    admit('three')
    await scheduler.notifyPublication(f.agent, publication(17), policy)
    await pause(35)
    assert.deepEqual(f.calls, [])
    f.stop('cancelled'); await pause(50)
    assert.equal(f.calls.length, 3)
    assert.ok(f.calls.every(call => call.revision === 17))
    f.start(2); admit('next')
    assert.equal((await f.feedback()).waitForChange, false)
    f.select('other'); admit('different')
    assert.equal((await f.feedback()).waitForChange, false)
  } finally { scheduler.dispose() }
})
