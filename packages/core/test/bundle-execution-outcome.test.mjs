import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const { register } = await import('tsx/esm/api'); register()
const { DesignFilesStore } = await import('../src/design-files.ts')
const { nodeFs } = await import('../src/service-tools.ts')
const { projectBundleExecutionOutcome, recordedBundleFailureDiagnostics } = await import('../src/bundle-execution-outcome.ts')
const { renderDesignExecutionProvenance } = await import('../src/dsh-execution-provenance.ts')
const { renderResult } = await import('../src/dsh-run-design-skill-tool.ts')
const { DesignPanelRemote } = await import('../src/panel-remote.ts')
const { TYPERT_REMOTE } = await import('../src/typert.remote-client.ts')
const built = await import('../lib/index.js')
const { DesignPanelRemote: BuiltDesignPanelRemote } = await import('../lib/panel-remote.js')
const exec = promisify(execFile)
const publication = (skill, invocationId, complete = false) => ({ skill, bundleVersion: '1.0', invocationId,
  stateStatus: complete ? 'complete' : 'pending', handoff: 'user_continue', outcome: complete ? 'complete' : 'pause' })

for (const backend of ['cli', 'native']) test(`${backend}: reopened Bundle keeps terminal audits through Panel saves; success supersedes them`, async t => {
  const root = await mkdtemp(join(tmpdir(), 'bundle-outcome-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = new built.GitVersioning(built.nodeDesignProjectSpawn, root, 'design_files', true, backend)
  await git.ensureRepo()
  await exec('git', ['config', 'user.name', 'Outcome fixture'], { cwd: root })
  await exec('git', ['config', 'user.email', 'outcome@localhost'], { cwd: root })
  let store = new built.DesignFilesStore(nodeFs, git, join(root, 'design_files'))
  const write = (skill, state, extra = {}) => store.write(skill, state, { origin: 'agent', settleEvent: async () => {}, ...extra })
  await write('research', { plan: 'Preserve the plan', directions: [] }, { publication: publication('research', 'plan') })
  const failure = await store.auditInvocation('research', { eventId: 'research-failed', outcome: 'failed' })
  assert.equal(failure.change, 'unchanged', 'a failed invocation with no new artifact must still be visible')
  await store.auditInvocation('flows', { eventId: 'other-bundle', outcome: 'cancelled' })
  await write('research', { plan: 'User edited the saved plan', directions: [] },
    { origin: 'panel', audit: { kind: 'panel-save', eventId: 'edit-plan' } })
  // Restore a new reader: the outcome must not depend on transient live state.
  store = new built.DesignFilesStore(nodeFs, git, join(root, 'design_files'))
  let head = await store.head(), before = await readFile(join(root, 'design_files/research/research.json'))
  let outcome = await store.readLatestInvocationOutcomeForSkillAt(head, 'research')
  assert.deepEqual(outcome, { commit: failure.commit, invocationId: 'research-failed', outcome: 'failed' })
  assert.equal(await store.readLatestInvocationOutcomeForSkillAt(head, 'never-run'), undefined)
  assert.equal((await store.readLatestInvocationOutcomeForSkillAt(head, 'flows')).invocationId, 'other-bundle')
  assert.deepEqual(await readFile(join(root, 'design_files/research/research.json')), before)
  assert.equal(await store.head(), head, 'reading feedback never writes or republishes a plan')
  await write('research', { plan: 'User edited the saved plan', directions: [] }, { publication: publication('research', 'success', true) })
  outcome = await store.readLatestInvocationOutcomeForSkillAt(await store.head(), 'research')
  assert.equal(outcome.outcome, 'complete')
  assert.equal(projectBundleExecutionOutcome('project', 'research', await store.head(), outcome, []).lastOutcome, undefined)
  const readAttempt = async invocationId => store.readLatestInvocationOutcomeForSkillAt(await store.head(), { skill: 'research', invocationId })
  assert.equal(await readAttempt('other-bundle'), undefined)
  assert.deepEqual(await readAttempt('research-failed'), { commit: failure.commit, invocationId: 'research-failed', outcome: 'failed' })
  assert.equal((await readAttempt('plan')).outcome, 'pause')
  // A real DSH continuation may reuse the plan ID. The reader reports
  // facts, it does not decide which hosts may reopen an execution.
  await write('research', { plan: 'Continued' }, { publication: publication('research', 'plan', true) })
  assert.equal((await readAttempt('plan')).outcome, 'complete')
  const currentPlan = await store.head()
  await write('flows', { name: 'Separate design' })
  assert.equal(await store.isCurrentPublicationAt(currentPlan, await store.head(), 'research'), false)
  assert.equal(await store.isCurrentPublicationAt(currentPlan, await store.head(), 'research', undefined, 'handoff'), true)
  assert.equal(await store.isCurrentPublicationAt(currentPlan, await store.head(), 'research'), false)
  await write('research', { plan: 'Continued' }, { artifacts: { 'research/report.txt': 'Later attachment' } })
  assert.equal(await store.isCurrentPublicationAt(currentPlan, await store.head(), 'research', undefined, 'handoff'), false)
  for (const kind of ['cancelled', 'no-progress']) {
    const result = await store.auditInvocation('research', { eventId: kind, outcome: kind })
    assert.deepEqual(await store.readLatestInvocationOutcomeForSkillAt(await store.head(), 'research'),
      { commit: result.commit, invocationId: kind, outcome: kind })
  }
  for (const complete of [false, true]) {
    const legacy = publication('research', complete ? 'legacy-complete' : 'legacy-pause', complete)
    delete legacy.outcome
    await write('research', { plan: 'User edited the saved plan', directions: [] }, { publication: legacy })
    const latest = await store.readLatestInvocationOutcomeForSkillAt(await store.head(), 'research')
    assert.equal(latest.outcome, complete ? 'complete' : 'pause')
    assert.equal(projectBundleExecutionOutcome('project', 'research', await store.head(), latest, []).lastOutcome, undefined)
  }
  await assert.rejects(store.readLatestInvocationOutcomeForSkillAt(await store.head(), '../other'), /skill|path|invalid/i)
})

for (const backend of ['cli', 'native']) test(`${backend}: recorded failure reasons survive Panel saves and restart without changing audit identity or crossing projects`, async t => {
  const project = async () => {
    const root = await mkdtemp(join(tmpdir(), 'bundle-failure-reason-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const git = new built.GitVersioning(built.nodeDesignProjectSpawn, root, 'design_files', true, backend)
    await git.ensureRepo()
    await exec('git', ['config', 'user.name', 'Failure fixture'], { cwd: root })
    await exec('git', ['config', 'user.email', 'failure@localhost'], { cwd: root })
    const read = () => new built.DesignFilesStore(nodeFs, git, join(root, 'design_files'))
    return { git, read, store: read() }
  }
  const original = await project(), foreign = await project()
  const reasons = [['HTTP 429 Throttling interrupted the Producer'], ['HTTP 402 / Client Challenge'], ['EACCES: source document cannot be read'], undefined, []]
  for (const [index, diagnostics] of reasons.entries()) {
    const audit = { eventId: `failure-${index}`, outcome: 'failed', ...(diagnostics === undefined ? {} : { diagnostics }) }
    const result = await original.store.auditInvocation('research', audit)
    const retry = await original.store.auditInvocation('research', { ...audit, diagnostics: ['A later retry cannot replace the first recorded result'] })
    assert.equal(retry.commit, result.commit, 'diagnostics do not change the stable invocation idempotence marker')
    const saved = { plan: `Keep the unfinished plan ${index}`, directions: [] }
    await original.store.write('research', saved, { origin: 'panel', audit: { kind: 'panel-save', eventId: `panel-${index}` }, settleEvent: async () => {} })
    const reader = original.read(), head = await reader.head()
    const latest = await reader.readLatestInvocationOutcomeForSkillAt(head, 'research')
    assert.deepEqual(latest.diagnostics, diagnostics)
    const feedback = projectBundleExecutionOutcome('original', 'research', head, latest, [{
      projectId: 'foreign', skill: 'research', invocationId: audit.eventId, role: 'producer', artifactId: 'research', phase: 'failed', diagnostics: ['Foreign live cause'],
    }])
    assert.deepEqual(feedback.lastOutcome.diagnostics, diagnostics ?? [])
    assert.deepEqual(await reader.read('research'), saved)
    const other = await foreign.store.auditInvocation('research', { ...audit, diagnostics: ['Different project, same invocation text'] })
    assert.deepEqual((await foreign.read().readLatestInvocationOutcomeForSkillAt(other.commit, 'research')).diagnostics, ['Different project, same invocation text'])
    assert.deepEqual((await reader.readLatestInvocationOutcomeForSkillAt(head, 'research')).diagnostics, diagnostics)
    assert.equal(await reader.head(), head, 'restoring a failure cause is read-only')
  }
})

test('selected-Bundle history is paged only for legacy nonterminal saves; a current terminal reads one message', async () => {
  const id = n => n.toString(16).padStart(40, '0')
  const event = `DSH-Design-Event: ${Buffer.from(JSON.stringify({ eventId: 'old-failure', kind: 'invocation', outcome: 'failed' })).toString('base64url')}`
  const marker = 'DSH-Design-Skill: "research"'
  const messages = new Map([[id(1), `${marker}\n${event}`], [id(40), `${marker}\nPanel-only save`]])
  const calls = []
  const git = {
    projectFiles() { return this },
    latestCommitWithMessage: async () => id(40),
    commitMessageAt: async commit => messages.get(commit) ?? 'Unrelated history',
    historyAt: async (from, limit, path, signal, offset, messageMarker) => {
      assert.equal(messageMarker, marker, 'only selected-Bundle matched history crosses the facade')
      calls.push({ from, limit, offset })
      return Array.from({ length: Math.min(limit, 40 - offset) }, (_, i) => ({ commit: id(40 - offset - i) }))
    },
  }
  const store = new DesignFilesStore({}, git, '/unused')
  assert.equal((await store.readLatestInvocationOutcomeForSkillAt(id(40), 'research')).invocationId, 'old-failure')
  assert.deepEqual(calls.map(c => [c.limit, c.offset]), [[32, 1], [32, 33]])
  calls.length = 0; messages.set(id(40), `${marker}\n${event}`)
  await store.readLatestInvocationOutcomeForSkillAt(id(40), 'research')
  assert.equal(calls.length, 0)
  for (const detail of [{ eventId: 'other-invocation', diagnostics: ['Wrong cause'] }, { eventId: 'old-failure', diagnostics: [42] }]) {
    messages.set(id(40), `${marker}\n${event}\nDSH-Design-Invocation-Diagnostics: ${Buffer.from(JSON.stringify(detail)).toString('base64url')}`)
    assert.equal((await store.readLatestInvocationOutcomeForSkillAt(id(40), 'research')).diagnostics, undefined)
  }
})

test('only the same Producer invocation may explain a Bundle failure; artifact and foreign failures stay separate', () => {
  const latest = { commit: 'audit', invocationId: 'same-run', outcome: 'failed' }
  const base = { projectId: 'project', skill: 'research', invocationId: 'same-run', role: 'producer', artifactId: 'research', phase: 'failed', diagnostics: ['Recorded native failure'] }
  const variants = [
    { projectId: 'other' }, { skill: 'flows' }, { invocationId: 'older' },
    { role: 'worker', artifactId: 'direction-a' }, { artifactId: 'direction-a' }, { phase: 'working' },
  ].map(changes => ({ ...base, ...changes }))
  const result = projectBundleExecutionOutcome('project', 'research', 'head', latest, [base, ...variants])
  assert.deepEqual(result.lastOutcome.diagnostics, ['Recorded native failure'])
  assert.deepEqual(projectBundleExecutionOutcome('project', 'research', 'head', { ...latest, diagnostics: ['Recorded Git cause'] }, [base]).lastOutcome.diagnostics, ['Recorded Git cause'])
  assert.deepEqual(projectBundleExecutionOutcome('project', 'research', 'head', { ...latest, diagnostics: [] }, [base]).lastOutcome.diagnostics, [])
  assert.deepEqual(projectBundleExecutionOutcome('project', 'research', 'head', latest, variants).lastOutcome.diagnostics, [])
  assert.equal(projectBundleExecutionOutcome('project', 'research', 'head', { ...latest, outcome: 'complete' }, [base]).lastOutcome, undefined)
  assert.equal(projectBundleExecutionOutcome('project', 'research', 'head', undefined, [base]).lastOutcome, undefined)
  assert.equal(Object.isFrozen(result.lastOutcome.diagnostics), true)
})

test('Remote reads only the selected Bundle, caches immutable Git facts, and refreshes matching native diagnostics', async () => {
  let project = { projectId: 'project-a', root: '/a' }, head = 'same-head', reads = 0, attempts = []
  const store = { head: async () => head, readLatestInvocationOutcomeForSkillAt: async (_head, skill) => {
    reads++; assert.equal(skill, 'research'); return { commit: 'audit', invocationId: 'run', outcome: 'cancelled' }
  } }
  const remote = Object.create(DesignPanelRemote.prototype)
  remote.design = {
    projectForAgent: async () => project,
    requireKitForAgent: () => ({ skills: [{ name: 'research' }, { name: 'flows' }] }),
    designFilesForProject: async () => store,
    executionAttemptsFor: () => attempts,
    assertProjectSelection: (_agent, id) => assert.equal(id, project.projectId),
    readDesignJournal: () => { throw Error('No Journal or native-log scan is needed') },
  }
  const signal = new AbortController().signal
  assert.deepEqual((await remote.readBundleExecutionOutcome({}, 'research', signal)).lastOutcome.diagnostics, [])
  attempts = [{ projectId: project.projectId, skill: 'research', invocationId: 'run', role: 'producer', artifactId: 'research', phase: 'cancelled', diagnostics: ['User cancelled'] }]
  assert.deepEqual((await remote.readBundleExecutionOutcome({}, 'research', signal)).lastOutcome.diagnostics, ['User cancelled'])
  assert.equal(reads, 1, 'repeat reads of an unchanged selected checkpoint do not traverse history')
  project = { projectId: 'project-b', root: '/b' }
  assert.equal((await remote.readBundleExecutionOutcome({}, 'research', signal)).projectId, 'project-b')
  assert.equal(reads, 2, 'same commit text does not share outcome across projects')
  head = undefined
  assert.equal((await remote.readBundleExecutionOutcome({}, 'research', signal)).lastOutcome, undefined)
  await assert.rejects(remote.readBundleExecutionOutcome({}, 'unknown', signal), /unknown|Bundle|skill/i)
})

test('the selected-Bundle Typert read preserves strict optional feedback without granting an artifact status', () => {
  const descriptor = Object.values(TYPERT_REMOTE).flat().find(item => item?.method === 'readBundleExecutionOutcome')
  assert.ok(descriptor)
  const schema = descriptor.result.create()
  assert.deepEqual(schema.parse({ projectId: 'p', skill: 'research', checkpoint: null }), { projectId: 'p', skill: 'research', checkpoint: null })
  const value = { projectId: 'p', skill: 'research', checkpoint: 'head', lastOutcome: { outcome: 'failed', invocationId: 'run', commit: 'audit', diagnostics: [] } }
  assert.deepEqual(schema.parse(value), value)
  assert.equal(schema.safeParse({ ...value, lastOutcome: { ...value.lastOutcome, artifactId: 'invented-direction' } }).success, false)
})

function legacyFailureFixture() {
  const parent = 'session-bba15cda-dfa2-4bb3-a625-45d141969959'
  const project = '995cccc7-330f-4089-bdf9-59b539c67703', callId = 'toolu_6564ff5a876843ada1e23df3'
  const latest = { commit: 'd82d2ffd905ce7b7c75c3d25d26bcc4fe8e38354', invocationId: 'design-6649b782956fdf5d9bce6313556f1cc83edf9101e66942c46c5c4bebde840b34', outcome: 'failed' }
  const diagnostics = ['web_search returned HTTP 402', 'Mozilla returned JS Client Challenge, not article content', 'The readable MDN reference was outside the approved source scope', 'No verified source; keep the unfinished plan']
  const provenance = { source: 'host-observations', projectId: project, skill: 'research', invocationId: latest.invocationId,
    stateRevision: latest.commit, parentSessionId: parent, rootCallId: 'toolu_978b0740b5474eaa83d388cd', bundleVersion: '1.1', mode: 'main', coverage: 'bounded',
    producerRunIds: [], workerAttempts: [], integratedWorkerReceipts: [], diagnostics: ['No admitted Worker attempt is present; this is not an interruption cause'] }
  const call = { type: 'tool/call', seq: 135, data: { name: 'design_publish', callId, arguments: JSON.stringify({ action: 'failed', diagnostics }) } }
  const result = (value = provenance) => ({ type: 'tool/result', seq: 136, sourceEventSeqs: [135], data: { message: {
    role: 'tool', isError: false, toolCallId: callId, source: { kind: 'tool', callId },
    content: [{ type: 'text', text: `The invocation did not complete.\n${diagnostics.join('\n')}\n${renderDesignExecutionProvenance(value)}` }],
  } } })
  return { parent, project, latest, diagnostics, provenance, call, result }
}

test('a legacy failure recovers only its exactly bound loaded design_publish settlement, never Worker provenance diagnostics', () => {
  const { parent, project, latest, diagnostics, provenance, call, result } = legacyFailureFixture()
  const read = (events, target = latest, parentId = parent) => recordedBundleFailureDiagnostics(project, 'research', parentId, target, events)
  assert.deepEqual(read([call, result()]), diagnostics)
  for (const changes of [{ projectId: 'foreign' }, { skill: 'flows' }, { invocationId: 'other' }, { stateRevision: 'older' }, { parentSessionId: 'other' }]) {
    assert.equal(read([call, result({ ...provenance, ...changes })]), undefined)
  }
  assert.equal(read([call, result()], latest, 'new-unrelated-session'), undefined)
  assert.equal(read([call, result()], { ...latest, diagnostics: [] }), undefined, 'Git diagnostics already own the explanation')
  for (const mutate of [
    value => { value.data.message.toolCallId = 'different' },
    value => { value.data.message.source.callId = 'different' },
    value => { value.sourceEventSeqs = [134] },
    value => { value.data.message.isError = true },
    value => { value.data.message.role = 'assistant' },
    value => { value.data.message.content[0].text = diagnostics.join('\n') },
  ]) { const value = result(); mutate(value); assert.equal(read([call, value]), undefined) }
  const wrongCall = { ...call, data: { ...call.data, arguments: JSON.stringify({ action: 'complete', diagnostics }) } }
  assert.equal(read([wrongCall, result()]), undefined)
})

test('the selected read restores loaded legacy reasons without caching them as Git facts or borrowing another parent', async () => {
  const f = legacyFailureFixture(), agent = { session: { id: f.parent, snapshotEvents: () => events } }
  let events = [f.call, f.result()], reads = 0
  const remote = Object.create(DesignPanelRemote.prototype)
  remote.design = {
    projectForAgent: async () => ({ projectId: f.project, root: '/legacy-project' }),
    requireKitForAgent: () => ({ skills: [{ name: 'research' }] }),
    designFilesForProject: async () => ({ head: async () => 'head', readLatestInvocationOutcomeForSkillAt: async () => { reads++; return f.latest } }),
    executionAttemptsFor: () => [], assertProjectSelection() {},
  }
  const read = () => remote.readBundleExecutionOutcome(agent, 'research', new AbortController().signal)
  assert.deepEqual((await read()).lastOutcome.diagnostics, f.diagnostics)
  assert.equal(f.latest.diagnostics, undefined)
  events = []
  assert.deepEqual((await read()).lastOutcome.diagnostics, [])
  events = [f.call, f.result()]; agent.session.id = 'unrelated-parent'
  assert.deepEqual((await read()).lastOutcome.diagnostics, [])
  assert.equal(reads, 1, 'immutable Git facts remain cached separately from Host history')
})

function legacyRunFailureFixture(diagnostics = ['design producer: 429 Throttling', 'EACCES: source could not be read\nKeep the saved plan']) {
  const f = legacyFailureFixture()
  const callId = 'root-run-call'
  const provenance = { ...f.provenance, rootCallId: callId, mode: 'subagent' }
  const call = { type: 'tool/call', seq: 111, data: { name: 'run_design_skill', callId, arguments: JSON.stringify({ name: 'research', brief: 'Continue the current task' }) } }
  const result = (value = provenance, reasons = diagnostics) => ({ type: 'tool/result', seq: 112, sourceEventSeqs: [111], data: { message: {
    role: 'tool', isError: false, toolCallId: callId, source: { kind: 'tool', callId },
    content: [{ type: 'text', text: renderResult({ kind: 'failed', summary: '设计技能「调研分析」未能完成。', diagnostics: reasons, execution: value }) }],
  } } })
  return { ...f, provenance, call, result, diagnostics }
}

test('an older run_design_skill result restores its rendered failure causes with exact root call binding', () => {
  const f = legacyRunFailureFixture()
  const read = (events, latest = f.latest, parent = f.parent) => recordedBundleFailureDiagnostics(f.project, 'research', parent, latest, events)
  assert.deepEqual(read([f.call, f.result()]), f.diagnostics)
  assert.equal(Object.isFrozen(read([f.call, f.result()])), true)
  for (const changes of [{ projectId: 'foreign' }, { skill: 'flows' }, { invocationId: 'other' }, { stateRevision: 'older' }, { parentSessionId: 'other' }, { rootCallId: 'other-root' }]) {
    assert.equal(read([f.call, f.result({ ...f.provenance, ...changes })]), undefined)
  }
  assert.equal(read([f.call, f.result()], f.latest, 'foreign-parent'), undefined)
  assert.equal(read([f.call, f.result()], { ...f.latest, diagnostics: [] }), undefined)
  assert.equal(read([f.call, f.result()], { ...f.latest, outcome: 'complete' }), undefined)
  assert.equal(read([f.result()]), undefined)
  for (const change of [
    { name: 'unrelated_tool' },
    { arguments: JSON.stringify({ name: 'flows' }) },
    { arguments: '{invalid JSON' },
  ]) assert.equal(read([{ ...f.call, data: { ...f.call.data, ...change } }, f.result()]), undefined)
  for (const mutate of [
    value => { value.data.message.toolCallId = 'different' },
    value => { value.data.message.source.callId = 'different' },
    value => { value.sourceEventSeqs = [110] },
    value => { value.data.message.isError = true },
    value => { value.data.message.role = 'assistant' },
    value => { value.data.message.content[0].text = 'An unstructured report with 429 Throttling\n' + renderDesignExecutionProvenance(f.provenance) },
    value => { value.data.message.content[0].text = f.result().data.message.content[0].text.replace('The Design skill is not complete. Report this terminal result and do not count missing evidence as complete.', 'truncated') },
  ]) { const value = f.result(); mutate(value); assert.equal(read([f.call, value]), undefined) }
  assert.deepEqual(read([f.call, f.result(f.provenance, [])]), [], 'an explicit reason-free failure never borrows Worker coverage warnings')
})

test('the built Remote restores an older root invocation failure without native filesystem scans or a stale cause cache', async () => {
  const f = legacyRunFailureFixture(), agent = { session: { id: f.parent, snapshotEvents: () => events } }
  let events = [f.call, f.result()], reads = 0
  const remote = Object.create(BuiltDesignPanelRemote.prototype)
  remote.design = {
    projectForAgent: async () => ({ projectId: f.project, root: '/legacy-run-project' }),
    requireKitForAgent: () => ({ skills: [{ name: 'research' }] }),
    designFilesForProject: async () => ({ head: async () => 'head', readLatestInvocationOutcomeForSkillAt: async () => { reads++; return f.latest } }),
    executionAttemptsFor: () => [], assertProjectSelection() {},
  }
  const read = () => remote.readBundleExecutionOutcome(agent, 'research', new AbortController().signal)
  assert.deepEqual((await read()).lastOutcome.diagnostics, f.diagnostics)
  assert.equal(f.latest.diagnostics, undefined)
  events = []
  assert.deepEqual((await read()).lastOutcome.diagnostics, [])
  assert.equal(reads, 1, 'Git facts stay separately cached while loaded Host history changes')
})
