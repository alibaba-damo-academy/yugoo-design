import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { register } = await import('tsx/esm/api'); register()
const { DEFAULT_DESIGN_REVIEW_POLICY, parseDesignReviewPolicy, readDesignReviewPolicy, writeDesignReviewPolicy,
  DesignReviewPublicationQueue, DesignContinuousReviewClock } = await import('../src/design-review-policy.ts')
const { designReviewDepth, renderDesignReviewDepth, renderDesignReviewStartingPoints } = await import('../src/design-review-depth.ts')

test('depth changes investigation scope and stopping conditions without a finding quota or read barrier', () => {
  for (const depth of ['light', 'standard', 'thorough']) {
    const text = renderDesignReviewDepth(depth)
    assert.match(text, /same profile threshold/)
    assert.match(text, /Outside-scope clues.*explicitly unverified/)
    assert.match(text, /without silently broadening/)
    assert.match(text, /substantiated material findings, and none when that threshold is not met/)
    assert.doesNotMatch(text, /single most useful|up to (three|five)|suggested finding count/)
  }
  assert.match(renderDesignReviewDepth('light'), /directly involved saved facts/)
  assert.match(renderDesignReviewDepth('standard'), /relevant neighboring evidence/)
  assert.match(renderDesignReviewDepth('standard'), /active profile.*explicit dependencies across owning files/)
  assert.match(renderDesignReviewDepth('thorough'), /current saved design results/)
  const paths = ['design_files/changed/changed.json', 'design_files/related/detail.svg', 'scenarios/demo.json']
  const text = renderDesignReviewStartingPoints([{skill:'changed'}, {skill:'related',artifactFile:'related/detail.svg'},
    {skill:'related',artifactFile:'related/missing.svg'}, {skill:'unknown'}, {skill:'scenario'}], paths)
  const points = JSON.parse(text.split('\n')[0].split(': ').at(-1))
  assert.deepEqual(points, [{bundle:'changed',file:paths[0]}, {bundle:'related',file:paths[1]}, {bundle:'related',prefix:'design_files/related/'}])
  assert.match(text, /do not exclude other necessary evidence/)
  assert.doesNotMatch(text.split('\n')[0], /unknown|missing|scenarios/)
  assert.equal(renderDesignReviewStartingPoints([{skill:'unknown'}], paths), '')
})

test('starting-point availability distinguishes supplied complete and partial originals without claiming review coverage', () => {
  const paths = ['design_files/current/current.json', 'design_files/related/related.json', 'design_files/other/other.json']
  const text = renderDesignReviewStartingPoints(['current', 'related', 'other'].map(skill => ({ skill })), paths, [
    { path: paths[0], offset: 0, complete: true },
    { path: paths[1], offset: 0, complete: false, nextOffset: 12000 },
    { path: paths[2], offset: 5, complete: true },
  ])
  const lines = text.split('\n')
  const attached = lines.find(line => line.startsWith('Starting files read in full:'))
  const outstanding = lines.find(line => line.startsWith('Additional priority locations,'))
  assert.ok(attached)
  assert.deepEqual(JSON.parse(attached.split(': ').at(-1)), [paths[0]])
  assert.doesNotMatch(text, /Initial read complete/)
  assert.match(text, /Reuse them.*within the selected scope.*only missing context/)
  assert.deepEqual(JSON.parse(outstanding.split(': ').at(-1)), [
    { bundle: 'related', file: paths[1], nextOffset: 12000 },
    { bundle: 'other', file: paths[2] },
  ])
  assert.match(text, /do not establish review coverage or exclude other necessary evidence/)
})

test('fully supplied starting files retain target order without narrowing the selected scope', () => {
  const paths = ['design_files/a/a.json', 'design_files/b/view.svg']
  const a = { skill: 'a' }
  const b = { skill: 'b', artifactFile: 'b/view.svg' }
  const pages = paths.map(path => ({ path, offset: 0, complete: true }))
  const text = renderDesignReviewStartingPoints([b, a, b], paths, pages)
  assert.equal(text.split('\n')[0], 'Starting files read in full: ' + JSON.stringify([paths[1], paths[0]]))
  assert.match(text, /Check related evidence within the selected scope/)
  assert.doesNotMatch(text, /Additional priority locations|Initial read complete/)
})

test('a final excerpt alone and an unavailable file cannot establish full coverage', () => {
  const paths = ['design_files/a/a.json']
  const text = renderDesignReviewStartingPoints([{ skill: 'a' }], paths, [
    { path: paths[0], offset: 40, complete: true },
    { path: 'design_files/missing/missing.json', offset: 0, complete: true },
  ])
  assert.doesNotMatch(text, /read in full|Initial read complete|missing.json/)
  assert.deepEqual(JSON.parse(text.split('\n')[0].split(': ').at(-1)), [{ bundle: 'a', file: paths[0] }])
})

test('manual review depth persists per project without enabling reviews or changing cadence', async t => {
  const root = await mkdtemp(join(tmpdir(), 'gra-depth-'))
  t.after(() => rm(root, {recursive: true, force: true}))
  assert.equal(designReviewDepth((await readDesignReviewPolicy(root)).depth), 'standard')
  for (const depth of ['light', 'standard', 'thorough']) {
    const policy = {mode: 'off', autoMergeWindowMs: 45000, depth}
    await writeDesignReviewPolicy(root, policy)
    assert.deepEqual(await readDesignReviewPolicy(root), policy)
    assert.equal(new DesignReviewPublicationQueue(policy).publish({checkpoint: depth}, 0), false)
    assert.match(renderDesignReviewDepth(depth), new RegExp(`User-selected review depth: ${depth}`))
  }
  for (const depth of [null, 'auto', 'unlimited', 1]) assert.throws(() => parseDesignReviewPolicy({mode:'auto',autoMergeWindowMs:30000,depth}), /depth/)
  assert.equal(designReviewDepth((await readDesignReviewPolicy(join(root, 'other'))).depth), 'standard')
})

test('changing depth alone keeps the last saved mode and timing', async t => {
  const f = await servicePolicyFixture(t)
  const { TYPERT_REMOTE } = await import('../src/typert.remote-client.ts')
  const remote = TYPERT_REMOTE.descriptors.find(d => d.method === 'updateReviewPolicy')
  const input = remote.parameters.find(p => p.name === 'policy').codec.create()
  const output = remote.result.create()
  assert.equal(input.safeParse({ typo: true }).success, false)
  assert.equal(output.safeParse({ depth: 'light' }).success, false)
  const latest = { mode: 'off', autoMergeWindowMs: 45000, continuousIntervalMs: 900000 }
  await f.service.updateReviewPolicy(f.agent, latest)
  for (const depth of ['thorough', 'light']) {
    const updated = await f.service.updateReviewPolicy(f.agent, input.parse({ depth }))
    assert.deepEqual(output.parse(updated), { ...latest, depth })
    assert.deepEqual(await f.service.readReviewPolicy(f.agent), { ...latest, depth })
  }
})

test('continuous cadence repeats without publications, preserves timer on reread, and stops when disabled', async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const policy={mode:'continuous',autoMergeWindowMs:30000,continuousIntervalMs:60000}
  let calls=0
  const clock=new DesignContinuousReviewClock(async()=>{calls++},error=>{throw error})
  clock.configure(policy)
  t.mock.timers.tick(30000)
  clock.configure(policy)
  t.mock.timers.tick(30000)
  await Promise.resolve(); await Promise.resolve()
  assert.equal(calls,1)
  t.mock.timers.tick(60000)
  await Promise.resolve(); await Promise.resolve()
  assert.equal(calls,2)
  clock.configure({...policy,mode:'off'})
  t.mock.timers.tick(600000)
  assert.equal(calls,2)
  clock.close()
  const queue=new DesignReviewPublicationQueue(policy)
  assert.equal(queue.publish({checkpoint:'unchanged'},0),false)
  assert.throws(()=>parseDesignReviewPolicy({...policy,continuousIntervalMs:59000}))
})

test('project policy defaults to 30 seconds and persists independently', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gra-policy-'))
  try {
    assert.deepEqual(await readDesignReviewPolicy(root), DEFAULT_DESIGN_REVIEW_POLICY)
    await writeDesignReviewPolicy(root, { mode: 'off', autoMergeWindowMs: 45000 })
    assert.deepEqual(await readDesignReviewPolicy(root), { mode: 'off', autoMergeWindowMs: 45000 })
    assert.deepEqual(await readDesignReviewPolicy(join(root, 'another-project')), DEFAULT_DESIGN_REVIEW_POLICY)
    await writeFile(join(root, 'gra-policy.json'), '{broken')
    await assert.rejects(readDesignReviewPolicy(root))
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('invalid modes and timing cannot silently enable reviews', () => {
  for (const mode of ['unknown', null]) assert.throws(() => parseDesignReviewPolicy({ mode, autoMergeWindowMs: 30000 }))
  for (const autoMergeWindowMs of [-1, 1.5, Infinity, '30000', 3600001]) {
    assert.throws(() => parseDesignReviewPolicy({ mode: 'auto', autoMergeWindowMs }))
  }
})
test('auto merges quiet-window publications; duplicate notifications do not postpone dispatch', () => {
  const q = new DesignReviewPublicationQueue()
  q.publish({ checkpoint: 'a' }, 0)
  q.publish({ checkpoint: 'b' }, 10000)
  assert.equal(q.publish({ checkpoint: 'b' }, 39000), false)
  assert.equal(q.take(39999), undefined)
  assert.deepEqual(q.take(40000), { checkpoint: 'b' })
})
test('every publication retains exact targets and off clears pending without automatic retry', () => {
  const q = new DesignReviewPublicationQueue({ mode: 'every-publication', autoMergeWindowMs: 30000 })
  for (const checkpoint of ['a', 'b', 'c', 'c']) q.publish({ checkpoint }, 0)
  assert.equal(q.size, 3)
  assert.deepEqual(q.take(0), { checkpoint: 'a' })
  q.configure({ mode: 'off', autoMergeWindowMs: 30000 })
  assert.equal(q.size, 0)
  assert.equal(q.publish({ checkpoint: 'd' }, 0), false)
  q.configure(DEFAULT_DESIGN_REVIEW_POLICY)
  assert.equal(q.publish({ checkpoint: 'c' }, 0), false)
  assert.equal(q.publish({ checkpoint: 'd' }, 0), true)
  assert.deepEqual(q.take(0, true), { checkpoint: 'd' })
})
test('changing every-publication to auto cannot merge away an already admitted target', () => {
  const q = new DesignReviewPublicationQueue({ mode: 'every-publication', autoMergeWindowMs: 30000 })
  q.publish({ checkpoint: 'a' }, 0)
  q.configure(DEFAULT_DESIGN_REVIEW_POLICY)
  q.publish({ checkpoint: 'b' }, 0)
  q.publish({ checkpoint: 'c' }, 0)
  assert.equal(q.size, 2)
  assert.deepEqual(q.take(30000), { checkpoint: 'a' })
  assert.deepEqual(q.take(30000), { checkpoint: 'c' })
})
test('queue roundtrip resumes pending versions but does not re-admit an attempted version', () => {
  const q = new DesignReviewPublicationQueue({ mode: 'every-publication', autoMergeWindowMs: 30000 })
  q.publish({ checkpoint: 'a' }, 0)
  q.publish({ checkpoint: 'b' }, 0)
  assert.deepEqual(q.take(0), { checkpoint: 'a' })
  const resumed = DesignReviewPublicationQueue.restore(JSON.parse(JSON.stringify(q.snapshot())), value => value)
  assert.equal(resumed.publish({ checkpoint: 'a' }, 0), false)
  assert.deepEqual(resumed.take(0), { checkpoint: 'b' })
  assert.equal(resumed.size, 0)
  assert.throws(() => DesignReviewPublicationQueue.restore({schemaVersion: 1, seen: [], pending: [], dueAt: -1}, value=>value))
})
test('review backoff anchor is stable across saves, restoration and capacity-independent policy changes', () => {
  const q = new DesignReviewPublicationQueue()
  q.publish({checkpoint:'first'},1000)
  q.publish({checkpoint:'second'},2000)
  assert.equal(q.feedbackAnchorAt,1000)
  q.reviewed(5000)
  q.publish({checkpoint:'third'},9000)
  const restored = DesignReviewPublicationQueue.restore(JSON.parse(JSON.stringify(q.snapshot())),v=>v)
  assert.equal(restored.feedbackAnchorAt,5000)
  restored.configure({mode:'auto',autoMergeWindowMs:100})
  assert.equal(restored.feedbackAnchorAt,5000)
  assert.equal(restored.latest().checkpoint,'third')
  for (const value of [-1,NaN,Infinity,1.5]) assert.throws(()=>restored.reviewed(value))
  const legacy = q.snapshot(); delete legacy.reviewAnchorAt
  assert.equal(DesignReviewPublicationQueue.restore(legacy,v=>v).feedbackAnchorAt,9000)
  assert.throws(()=>DesignReviewPublicationQueue.restore({...q.snapshot(),reviewAnchorAt:-1},v=>v))
})
test('long-lived completed identity history does not make persisted queues unreadable',()=>{
  const q=new DesignReviewPublicationQueue({mode:'every-publication',autoMergeWindowMs:30000})
  for(let i=0;i<10001;i++){q.publish({checkpoint:`c-${i}`},0);q.take(0)}
  const restored=DesignReviewPublicationQueue.restore(JSON.parse(JSON.stringify(q.snapshot())),value=>value)
  assert.equal(restored.size,0)
  assert.equal(restored.publish({checkpoint:'c-0'},0),false)
})
test('mixed mode queues do not postpone every-publication work behind a later auto window',()=>{
  const q=new DesignReviewPublicationQueue({mode:'every-publication',autoMergeWindowMs:30000})
  q.publish({checkpoint:'every'},0)
  q.configure(DEFAULT_DESIGN_REVIEW_POLICY)
  q.publish({checkpoint:'auto'},0)
  assert.equal(q.delay(1),0)
  assert.deepEqual(q.take(1),{checkpoint:'every'})
  assert.equal(q.take(1),undefined)
  q.configure({mode:'auto',autoMergeWindowMs:100})
  assert.deepEqual(q.take(100),{checkpoint:'auto'})
})

/** Real registered temporary repositories; no Host Agent/model or installed profile. */
async function servicePolicyFixture(t, { brokenKit = false } = {}) {
  const { Context } = await import('@deepseek-ai/cordis')
  const { default: DesignService } = await import('../lib/index.js')
  const { nodeDesignProjectSpawn } = await import('../src/design-project.ts')
  const root = await mkdtemp(join(tmpdir(), 'kit-independent-policy-'))
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  ctx.provide('systemPrompt', { variable() {}, section() {}, context() {} })
  ctx.provide('tools', { register() {}, get() {} })
  ctx.provide('subprocess', {})
  const service = new DesignService(ctx, { stateRoot: join(root, 'state'), projectsRoot: join(root, 'projects'), hostInstanceId: 'policy-test' })
  service.spawnAdapter = () => nodeDesignProjectSpawn
  const agent = { id: 'policy-agent', ctx, session: { id: 'policy-agent', header: {} } }
  const projects = []
  for (const name of ['first', 'second']) {
    const created = await service.projects.create(name, { provider: 'fixture' })
    if (brokenKit) await service.projects.setKitPin(created.projectId, { name: 'missing_fixture_kit', version: '1.0' })
    if (brokenKit === 'malformed') {
      await mkdir(join(created.root, 'design_kit'), { recursive: true })
      await writeFile(join(created.root, 'design_kit/kit.yaml'), 'name: [malformed\n')
      await writeFile(join(created.root, 'design_kit/mindset.md'), '# Broken fixture Kit\n')
    }
    projects.push(await service.projects.require(created.projectId))
  }
  let revision = 0
  const select = project => service.setActiveWorkspace(agent, { project, binding: { revision: ++revision }, values: {} })
  select(projects[0])
  return { service, agent, projects, select, root }
}

function pendingPolicyStep() {
  let resolve
  const promise = new Promise(yes => { resolve = yes })
  return { promise, resolve }
}

test('policy update stays in the project selection lane until configuration settles', async t => {
  const f = await servicePolicyFixture(t), entered = pendingPolicyStep(), release = pendingPolicyStep()
  f.service.advisoryRuntime = { provider: { async configureReviews() { entered.resolve(); await release.promise } } }
  const update = f.service.updateReviewPolicy(f.agent, { mode: 'off', autoMergeWindowMs: 30000 })
  let changing, changed = false
  try {
    await entered.promise
    changing = f.service.serializeProjectMutation(f.agent, f.projects[0].projectId, 'selection', async () => {
      changed = true
    }).then(() => f.select(f.projects[1]))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(changed, false, 'selection must wait for the original project policy operation')
  } finally {
    release.resolve()
    await update
    await changing
  }
  assert.equal(changed, true)
  assert.deepEqual(await f.service.readReviewPolicy(f.agent), DEFAULT_DESIGN_REVIEW_POLICY, 'second project policy must remain unchanged')
})

test('registered Git and policy operations do not consume missing or malformed Kit definitions', async t => {
  for (const brokenKit of [true, 'malformed']) {
    const f = await servicePolicyFixture(t, { brokenKit })
    const { DshAdvisoryScheduler } = await import('../lib/dsh-advisory-plugin.js')
    const { OFFICIAL_GROUNDING_PROFILE } = await import('../src/official-advisory-profiles.ts')
    const scheduler = new DshAdvisoryScheduler({ design: f.service, subagents: {}, warn: message => assert.fail(message) }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
    f.service.advisoryRuntime = { provider: scheduler }
    try {
      let kitFailure
      await assert.rejects(f.service.projectForAgent(f.agent), error => { kitFailure = error.message; return true })
      assert.ok(kitFailure, 'fixture must expose a real missing or malformed Kit problem')
      const git = await f.service.queryDesignGit(f.agent, { action: 'status' })
      assert.equal(git.project, f.projects[0].projectId)
      assert.equal(git.live, true)
      assert.deepEqual(await f.service.readReviewPolicy(f.agent), DEFAULT_DESIGN_REVIEW_POLICY)
      // Exercises the cold queue path, then the same real provider inside policy update.
      await scheduler.configureReviews(f.agent, { mode: 'off', autoMergeWindowMs: 30000 })
      const policy = { mode: brokenKit === 'malformed' ? 'auto' : 'off', autoMergeWindowMs: 45000, depth: 'thorough' }
      assert.deepEqual(await f.service.updateReviewPolicy(f.agent, policy), policy)
      assert.deepEqual(await f.service.readReviewPolicy(f.agent), policy)
      const queues = (await readdir(f.projects[0].stateRoot)).filter(name => name.startsWith('gra-queue-'))
      assert.equal(queues.length, 1)
      const queueFile = join(f.projects[0].stateRoot, queues[0])
      const queue = JSON.parse(await readFile(queueFile, 'utf8'))
      assert.deepEqual(queue.policy, policy)
      assert.deepEqual(await readDesignReviewPolicy(join(f.projects[1].root, 'design_records/reviews'), f.projects[1].root), DEFAULT_DESIGN_REVIEW_POLICY)
      const corrupt = JSON.stringify({ ...queue, pending: [{ mergeable: false, target: { checkpoint: '0'.repeat(40), journalRevision: 1 } }] })
      await writeFile(queueFile, corrupt)
      await assert.rejects(scheduler.configureReviews(f.agent, policy), /Queued GRA publication no longer matches its journal fact/)
      assert.equal(await readFile(queueFile, 'utf8'), corrupt, 'invalid queue facts must not be silently rewritten')
      // Real design consumers still require the missing source, including after settings work.
      await assert.rejects(f.service.projectForAgent(f.agent), error => error.message === kitFailure)
      const { nodeFs } = await import('../src/service-tools.ts')
      await assert.rejects(f.service.designFiles(f.agent, nodeFs), error => error.message === kitFailure)
    } finally { scheduler.dispose() }
  }
})

test('a queued policy operation rejects invalidated selection before any write', async t => {
  const f = await servicePolicyFixture(t), entered = pendingPolicyStep(), release = pendingPolicyStep()
  let configured = 0
  f.service.advisoryRuntime = { provider: { async configureReviews() { configured++ } } }
  const selection = f.service.serializeProjectMutation(f.agent, f.projects[0].projectId, 'selection', async () => {
    entered.resolve(); await release.promise
  })
  await entered.promise
  const update = f.service.updateReviewPolicy(f.agent, { mode: 'off', autoMergeWindowMs: 30000 })
  const rejected = assert.rejects(update, /selected Design Project changed/)
  const invalidated = assert.rejects(selection, /selected Design Project changed/)
  try { await new Promise(resolve => setImmediate(resolve)); f.select(f.projects[1]) } finally { release.resolve() }
  await invalidated; await rejected
  assert.equal(configured, 0)
  for (const project of f.projects) assert.deepEqual(await readDesignReviewPolicy(join(project.root, 'design_records/reviews'), project.root), DEFAULT_DESIGN_REVIEW_POLICY)
})

test('policy operations preserve registry failures, no-selection errors and real provider failure', async t => {
  const f = await servicePolicyFixture(t)
  f.service.advisoryRuntime = { provider: { async configureReviews() { throw Error('fixture provider failure') } } }
  const policy = { mode: 'off', autoMergeWindowMs: 30000 }
  await assert.rejects(f.service.updateReviewPolicy(f.agent, policy), /fixture provider failure/)
  assert.deepEqual(await f.service.readReviewPolicy(f.agent), policy, 'a provider failure must not disguise the persisted setting or replay the write')
  await assert.rejects(f.service.updateReviewPolicy(f.agent, { ...policy, mode: 'invented' }), /Invalid GRA mode/)
  const cancelled = new AbortController()
  cancelled.abort(Error('fixture cancelled policy update'))
  await assert.rejects(f.service.updateReviewPolicy(f.agent, policy, cancelled.signal), /fixture cancelled policy update/)
  f.service.activeWorkspaces.delete(f.agent)
  await assert.rejects(f.service.readReviewPolicy(f.agent), /no Design Project is selected/)
  await assert.rejects(f.service.queryDesignGit(f.agent, { action: 'status' }), /No selected Design Project/)
  f.select(f.projects[0])
  await rm(f.projects[0].root, { recursive: true, force: true })
  await assert.rejects(f.service.readReviewPolicy(f.agent))
  await assert.rejects(f.service.updateReviewPolicy(f.agent, policy))
  await assert.rejects(f.service.queryDesignGit(f.agent, { action: 'status' }))
  assert.deepEqual(await readDesignReviewPolicy(join(f.projects[1].root, 'design_records/reviews'), f.projects[1].root), DEFAULT_DESIGN_REVIEW_POLICY)
})

test('a zero-window automatic publication may coalesce but cannot authorize skipping on unchanged evidence',()=>{
  const q = new DesignReviewPublicationQueue({mode:'auto',autoMergeWindowMs:0})
  q.publish({checkpoint:'instant'},0)
  q.configure(DEFAULT_DESIGN_REVIEW_POLICY)
  const resume = value => DesignReviewPublicationQueue.restore(JSON.parse(JSON.stringify(value)),v=>v)
  const pending = resume(q.snapshot())
  assert.equal(pending.takeEntry(30000).reuseUnchanged,false)
  q.publish({checkpoint:'later'},0)
  assert.equal(q.size,1)
  const ordinary=resume(q.snapshot()).takeEntry(30000)
  assert.equal(ordinary.target.checkpoint,'later')
  assert.equal(ordinary.reuseUnchanged,true)
  const legacy=JSON.parse(JSON.stringify(q.snapshot()))
  delete legacy.pending[0].reuseUnchanged
  assert.equal(resume(legacy).takeEntry(30000).reuseUnchanged,false,'a legacy entry cannot prove its original window')
  legacy.pending[0].reuseUnchanged='true'
  assert.throws(()=>resume(legacy),/pending entry/)
  legacy.pending[0].mergeable=false
  legacy.pending[0].reuseUnchanged=true
  assert.throws(()=>resume(legacy),/pending entry/)
})
