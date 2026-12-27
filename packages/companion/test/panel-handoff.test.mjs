/** Source regression: real shared schema/files/Git/journal; no host/model/browser claim. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parse } from 'yaml'
import * as core from '../../core/lib/index.js'
import { openCompanionProject } from '../src/project.mjs'
import { copyFixtureKit } from './fixture.mjs'
const threadId = '00000000-0000-4000-8000-000000000051'
async function fixture(mode = 'main', onPublished, skills = ['smart_questions']) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'companion-handoff-source-')))
  const kitRoot = await copyFixtureKit(root, skills)
  const { version } = parse((await readFile(join(kitRoot, 'mindset.md'), 'utf8')).split('---')[1])
  const manifest = join(kitRoot, 'skills/smart_questions/skill.yaml')
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('  mode: main\n', `  mode: ${mode}\n`))
  const projectRoot = join(root, 'project'), stateRoot = join(root, 'state')
  await new core.DesignProjectManager().create({ root: projectRoot, name: 'Source handoff regression', knowledge: { provider: 'ladybug-wasm' }, kit: { name: 'web_app', version: String(version) } })
  const options = { projectRoot, stateRoot, kitRoot, onPublished, connection: { host: 'codex', threadId } }
  let project = await openCompanionProject(options)
  assert.equal(project.kit.skills.find(s => s.name === 'smart_questions').execution.mode, mode)
  const journal = new core.DesignJournalStorage(join(stateRoot, project.project.metadata.id))
  const records = async () => (await journal.read(`codex:${threadId}`)).records
  const state = { questions: { fixture: { prompt: 'Synthetic regression question', kind: 'text', answer: '', detail: '' } } }
  await mkdir(join(projectRoot, 'design_files/smart_questions'), { recursive: true })
  await writeFile(join(projectRoot, 'design_files/smart_questions/smart_questions.json'), JSON.stringify(state))
  const published = await project.settleBundle({ skill: 'smart_questions', invocationId: `fixture-${mode}`, scope: 'state', outcome: 'pause' })
  const draft = answer => ({ ...published.state, questions: { ...published.state.questions, fixture: { ...published.state.questions.fixture, answer } } })
  return { root, published, draft, records, options, get project() { return project }, async reopen() { project = await openCompanionProject(options); return project }, async close() { await rm(root, { recursive: true, force: true }) } }
}
const dispositions = records => records.filter(record => record.type === 'design/execution-handoff-consumed')
for (const mode of ['main', 'subagent']) test(`${mode} policy: real pending publication and Panel save consume exact A/B once`, async () => {
  const f = await fixture(mode)
  try {
    const agent = (await f.records()).find(record => record.type === 'design/changed' && record.data.origin === 'agent')
    assert.equal(agent.data.execution.invocationId, `fixture-${mode}`)
    assert.equal(agent.data.execution.handoff, 'must_edit')
    const args = { skill: 'smart_questions', state: f.draft('actual saved answer'), eventId: 'save-1' }
    const saved = await f.project.savePanel(args)
    const consumed = dispositions(await f.records())
    assert.equal(consumed.length, 1)
    assert.equal(consumed[0].data.pin.stateRevision, f.published.commit)
    assert.equal(consumed[0].data.invocationId, `fixture-${mode}`)
    assert.equal(consumed[0].data.panelStateRevision, saved.commit)
    assert.equal(consumed[0].data.pin.projectId, f.project.project.metadata.id)
    assert.deepEqual(await f.project.savePanel(args), saved)
    await f.reopen()
    assert.deepEqual(await f.project.savePanel(args), saved)
    assert.equal(dispositions(await f.records()).length, 1)
    const later = await f.project.savePanel({ ...args, state: f.draft('later answer'), eventId: 'save-2' })
    assert.notEqual(later.commit, saved.commit)
    assert.equal(dispositions(await f.records())[0].data.panelStateRevision, saved.commit)
  } finally { await f.close() }
})
test('schema refusal appends nothing and retains pending exact publication', async () => {
  const f = await fixture()
  try {
    const before = await f.records(), head = await f.project.store.head()
    const state = f.draft(17)
    await assert.rejects(f.project.savePanel({ skill: 'smart_questions', state, eventId: 'invalid' }), /expected string/)
    assert.equal(await f.project.store.head(), head)
    assert.deepEqual(await f.records(), before)
    assert.equal(dispositions(await f.records()).length, 0)
  } finally { await f.close() }
})
test('consumption append failure retains Panel commit and exact same-event retry recovers after reopening', async () => {
  const f = await fixture()
  const original = core.DesignJournalStorage.prototype.atomicMutate
  let fail = true
  core.DesignJournalStorage.prototype.atomicMutate = function (conversation, mutator) {
    return original.call(this, conversation, current => {
      const candidate = mutator(current)
      if (fail && candidate?.type === 'design/execution-handoff-consumed') { fail = false; throw new Error('Injected consumption append failure') }
      return candidate
    })
  }
  try {
    const args = { skill: 'smart_questions', state: f.draft('answer before failure'), eventId: 'uncertain-save' }
    await assert.rejects(f.project.savePanel(args), /Injected consumption append failure/)
    const committed = await f.project.store.head()
    assert.notEqual(committed, f.published.commit)
    assert.equal(dispositions(await f.records()).length, 0)
    await f.reopen()
    const recovered = await f.project.savePanel(args)
    assert.equal(recovered.commit, committed)
    const consumed = dispositions(await f.records())
    assert.equal(consumed.length, 1)
    assert.equal(consumed[0].data.panelStateRevision, committed)
    assert.equal(consumed[0].data.pin.stateRevision, f.published.commit)
  } finally { core.DesignJournalStorage.prototype.atomicMutate = original; await f.close() }
})
test('failed consumption retried in-memory clears rejected save cache', async () => {
  const f = await fixture()
  const original = core.DesignExecutionHandoffJournal.prototype.consume
  let fail = true
  core.DesignExecutionHandoffJournal.prototype.consume = async function (...args) {
    if (fail) { fail = false; throw new Error('Injected first consume failure') }
    return original.apply(this, args)
  }
  try {
    const args = { skill: 'smart_questions', state: f.draft('retry same active connection'), eventId: 'same-connection-retry' }
    await assert.rejects(f.project.savePanel(args), /Injected first consume failure/)
    const committed = await f.project.store.head()
    assert.equal((await f.project.savePanel(args)).commit, committed)
    assert.equal(dispositions(await f.records()).length, 1)
  } finally { core.DesignExecutionHandoffJournal.prototype.consume = original; await f.close() }
})
test('new event after failed consumption retains earliest real Panel B instead of later C', async () => {
  const f = await fixture()
  const original = core.DesignExecutionHandoffJournal.prototype.consume
  let fail = true
  core.DesignExecutionHandoffJournal.prototype.consume = async function (...args) {
    if (fail) { fail = false; throw new Error('Injected first consume failure') }
    return original.apply(this, args)
  }
  try {
    await assert.rejects(f.project.savePanel({ skill: 'smart_questions', state: f.draft('first real edit'), eventId: 'first-edit' }), /Injected first consume failure/)
    const firstPanel = await f.project.store.head()
    const later = await f.project.savePanel({ skill: 'smart_questions', state: f.draft('second real edit'), eventId: 'second-edit' })
    assert.notEqual(later.commit, firstPanel)
    assert.equal(dispositions(await f.records()).length, 1)
    assert.equal(dispositions(await f.records())[0].data.panelStateRevision, firstPanel)
  } finally { core.DesignExecutionHandoffJournal.prototype.consume = original; await f.close() }
})
test('semantic no-op audit is retained but cannot consume; subsequent real edit uses its own B', async () => {
  const f = await fixture()
  try {
    const noop = await f.project.savePanel({ skill: 'smart_questions', state: f.published.state, eventId: 'audit-only' })
    assert.ok(noop.commit)
    assert.equal(dispositions(await f.records()).length, 0)
    const saved = await f.project.savePanel({ skill: 'smart_questions', state: f.draft('real edit after audit'), eventId: 'real-after-audit' })
    assert.notEqual(saved.commit, noop.commit)
    assert.equal(dispositions(await f.records()).length, 1)
    assert.equal(dispositions(await f.records())[0].data.panelStateRevision, saved.commit)
    assert.equal(dispositions(await f.records())[0].data.pin.stateRevision, f.published.commit)
  } finally { await f.close() }
})
test('artifact-only Panel change consumes after an audit no-op without changing canonical JSON', async () => {
  const f = await fixture()
  try {
    await f.project.savePanel({ skill: 'smart_questions', state: f.published.state, eventId: 'artifact-noop' })
    const saved = await f.project.savePanel({ skill: 'smart_questions', state: f.published.state,
      artifacts: [{ path: 'smart_questions/fixture.txt', content: 'actual artifact edit' }], eventId: 'artifact-edit' })
    assert.equal(dispositions(await f.records()).length, 1)
    assert.equal(dispositions(await f.records())[0].data.panelStateRevision, saved.commit)
    assert.deepEqual(await f.project.store.read('smart_questions'), f.published.state)
    assert.equal(await f.project.store.readWorktreeText('smart_questions/fixture.txt'), 'actual artifact edit')
  } finally { await f.close() }
})
test('exact historical diff read failure rejects before any new save or disposition', async () => {
  const f = await fixture()
  try {
    await f.project.savePanel({ skill: 'smart_questions', state: f.published.state, eventId: 'historical-noop' })
    const records = await f.records(), head = await f.project.store.head()
    f.project.store.diffCommit = async () => { throw new Error('Injected exact Git diff read failure') }
    await assert.rejects(f.project.savePanel({ skill: 'smart_questions', state: f.draft('must not be written'), eventId: 'blocked-read' }), /Injected exact Git diff read failure/)
    assert.equal(await f.project.store.head(), head)
    assert.deepEqual(await f.records(), records)
    assert.equal(dispositions(await f.records()).length, 0)
  } finally { await f.close() }
})
test('a completed publication ends prior pending authority before a later Panel save', async () => {
  const f = await fixture()
  try {
    await f.project.settleBundle({ skill: 'smart_questions', invocationId: 'completed-next', scope: 'completion', outcome: 'complete' })
    await f.project.savePanel({ skill: 'smart_questions', state: f.draft('edit after completion'), eventId: 'post-complete' })
    assert.equal(dispositions(await f.records()).length, 0)
  } finally { await f.close() }
})

test('an unrelated save leaves the first genuine Panel edit able to consume the pending handoff', async t => {
  const f = await fixture()
  t.after(() => f.close())
  const id = 'fixture-main'
  assert.equal(await f.project.pendingReviewHandoff(id), 'must_edit')
  await f.project.store.write('other', { title: 'Separate Panel' }, { origin: 'panel',
    audit: { kind: 'panel-save', eventId: 'other-save' }, settleEvent: async () => {} })
  assert.equal(await f.project.pendingReviewHandoff(id), 'must_edit')
  const saved = await f.project.savePanel({ skill: 'smart_questions', state: f.draft('actual answer'), eventId: 'my-save' })
  assert.equal(await f.project.pendingReviewHandoff(id), undefined)
  const consumed = dispositions(await f.records())
  assert.equal(consumed.length, 1)
  assert.equal(consumed[0].data.pin.stateRevision, f.published.commit)
  assert.equal(consumed[0].data.panelStateRevision, saved.commit)
})

for (const reopen of [false, true]) test(`a failed handoff survives another Bundle save and exact retry (reopen=${reopen})`, async t => {
  const f = await fixture()
  t.after(() => f.close())
  t.mock.method(core.DesignExecutionHandoffJournal.prototype, 'consume').mock.mockImplementationOnce(async () => {
    throw new Error('Injected release failure')
  })
  const args = { skill: 'smart_questions', state: f.draft('my answer'), eventId: 'original-answer' }
  await assert.rejects(f.project.savePanel(args), /Injected release failure/)
  const answer = await f.project.store.head()
  const other = await f.project.store.write('other', { title: 'Other' }, { origin: 'panel',
    audit: { kind: 'panel-save', eventId: 'other-save' }, settleEvent: async () => {} })
  if (reopen) await f.reopen()
  assert.equal((await f.project.savePanel(args)).commit, answer)
  assert.equal(await f.project.store.head(), other.commit)
  const consumed = dispositions(await f.records())
  assert.equal(consumed.length, 1)
  assert.equal(consumed[0].data.pin.stateRevision, f.published.commit)
  assert.equal(consumed[0].data.panelStateRevision, answer)
  assert.equal(await f.project.pendingReviewHandoff('fixture-main'), undefined)
  const parents = t.mock.method(f.project.store, 'panelParentAt')
  await f.project.savePanel({ ...args, state: f.draft('a later edit'), eventId: 'later-edit' })
  assert.equal(parents.mock.callCount(), 0, 'a completed handoff does not replay on subsequent saves')
  assert.deepEqual(dispositions(await f.records()), consumed)
})

test('replaying a Panel edit cannot release an invocation superseded before the edit', async t => {
  const f = await fixture()
  t.after(() => f.close())
  const skill = 'smart_questions'
  const newer = await f.project.store.write(skill, f.published.state, { origin: 'agent',
    publication: { skill, bundleVersion: f.project.kit.skills.find(s => s.name === skill).version,
      invocationId: 'completed-run', stateStatus: 'complete', handoff: 'none', outcome: 'complete' },
    settleEvent: async () => {} })
  assert.notEqual(newer.commit, f.published.commit)
  const args = { skill, state: f.draft('answer after completion'), eventId: 'answer-after-completion' }
  const saved = await f.project.savePanel(args)
  assert.equal(dispositions(await f.records()).length, 0)
  await f.reopen()
  assert.equal((await f.project.savePanel(args)).commit, saved.commit)
  assert.equal(await f.project.store.head(), saved.commit)
  assert.equal(dispositions(await f.records()).length, 0)
})

function interruptPanelJournal(t) {
  const mutate = core.DesignJournalStorage.prototype.atomicMutate
  return t.mock.method(core.DesignJournalStorage.prototype, 'atomicMutate', function (id, select) {
    return mutate.call(this, id, current => {
      const record = select(current)
      if (record?.type === 'design/changed' && record.data.origin === 'panel') throw new Error('Panel Journal unavailable')
      return record
    })
  })
}

for (const later of ['none', 'other', 'same']) test(`reopen and retry an unjournaled answer after a later save by ${later}`, async t => {
  const notifications = []
  const f = await fixture('main', commit => notifications.push(commit))
  t.after(() => f.close())
  const skill = 'smart_questions'
  const fail = interruptPanelJournal(t)
  const args = { skill, state: f.draft('earlier answer'), eventId: 'earlier-answer' }
  await assert.rejects(f.project.savePanel(args), error => error.cause?.message === 'Panel Journal unavailable')
  fail.mock.restore()
  const earlier = await f.project.store.head()
  if (later !== 'same') {
    if (later === 'other') await f.project.store.write('other', { title: 'Independent' }, { origin: 'panel',
      audit: { kind: 'panel-save', eventId: 'other-save' }, settleEvent: async () => {} })
    const head = await f.project.store.head()
    await f.reopen()
    notifications.length = 0
    assert.equal((await f.project.savePanel(args)).commit, earlier)
    assert.equal(await f.project.store.head(), head)
    assert.equal(await f.project.pendingReviewHandoff('fixture-main'), undefined)
    const consumed = dispositions(await f.records())
    assert.equal(consumed.length, 1)
    assert.equal(consumed[0].data.pin.stateRevision, f.published.commit)
    assert.equal(consumed[0].data.panelStateRevision, earlier)
    assert.deepEqual(notifications, later === 'other' ? [] : [earlier])
    return
  }
  const latest = await f.project.settleBundle({ skill, invocationId: 'next-pause', scope: 'state', outcome: 'pause' })
  assert.notEqual(latest.commit, earlier)
  const before = await f.records()
  await f.reopen()
  assert.equal((await f.project.savePanel(args)).commit, earlier)
  assert.equal(await f.project.store.head(), latest.commit)
  assert.equal(await f.project.pendingReviewHandoff('next-pause'), 'must_edit')
  assert.deepEqual(await f.records(), before)
  const edited = await f.project.savePanel({ skill, state: f.draft('new answer'), eventId: 'new-answer' })
  const [consumed] = dispositions(await f.records())
  assert.equal(consumed.data.pin.stateRevision, latest.commit)
  assert.equal(consumed.data.panelStateRevision, edited.commit)
})

for (const reopen of [false, true]) test(`old no-op retry must not release the interrupted later edit (Companion reopen=${reopen})`, async t => {
  const f = await fixture()
  t.after(() => f.close())
  const released = t.mock.fn()
  f.options.onHandoffConsumed = released
  await f.reopen()
  const noop = { skill: 'smart_questions', state: f.published.state, eventId: 'noop-b' }
  const edit = { ...noop, state: f.draft('New edit'), eventId: 'edit-c' }
  const b = await f.project.savePanel(noop)
  t.mock.method(core.DesignExecutionHandoffJournal.prototype, 'consume').mock.mockImplementationOnce(async () => { throw Error('Injected release failure') })
  await assert.rejects(f.project.savePanel(edit), /Injected release failure/)
  const c = await f.project.store.head()
  const before = await f.records()
  assert.equal(dispositions(before).length, 0)
  if (reopen) await f.reopen()
  assert.equal((await f.project.savePanel(noop)).commit, b.commit)
  assert.equal(await f.project.store.head(), c)
  const after = await f.records()
  assert.equal(released.mock.callCount(), 0)
  assert.equal((await f.project.savePanel(edit)).commit, c)
  assert.equal(released.mock.callCount(), 1)
  await f.reopen()
  assert.equal((await f.project.savePanel(edit)).commit, c)
  assert.equal(released.mock.callCount(), 1)
  const final = await f.records()
  assert.equal(dispositions(final).length, 1)
  assert.equal(dispositions(final)[0].data.panelStateRevision, c)
  assert.deepEqual(after, before)
})

const researchPlan = () => ({ rounds: { 'R-001': { round_id: 'R-001', stage: 'identified', topic: 'Evidence',
  directions: { 'D-001': { direction_id: 'D-001', title: 'Scope', research_points: ['Find evidence'] } }, direction_order: ['D-001'] } },
  round_order: ['R-001'], current_round_id: 'R-001' })

for (const timing of ['before settlement', 'during settlement']) test(`a delayed answer keeps a newer research review (${timing})`, async t => {
  const published = []
  const f = await fixture('main', commit => published.push(commit), ['smart_questions', 'research'])
  t.after(() => f.close())
  const writer = f.project, other = await f.reopen()
  const write = writer.store.write.bind(writer.store)
  let research
  published.length = 0
  t.mock.method(writer.store, 'write', (skill, state, options, ...rest) =>
    write(skill, state, { ...options, settleEvent: async event => {
      const publishResearch = async () => {
        await other.store.writeWorktreeText('research/research.json', JSON.stringify(researchPlan()))
        research = await other.settleBundle({ skill: 'research', invocationId: 'research-next', scope: 'state', outcome: 'pause' })
      }
      if (timing === 'before settlement') await publishResearch()
      else {
        const mutate = core.DesignJournalStorage.prototype.atomicMutate
        t.mock.method(core.DesignJournalStorage.prototype, 'atomicMutate').mock.mockImplementationOnce(async function (...args) {
          await publishResearch()
          return mutate.apply(this, args)
        })
      }
      return options.settleEvent(event)
    } }, ...rest))
  const edit = { skill: 'smart_questions', state: f.draft('Friday'), eventId: 'answer' }
  const answer = await writer.savePanel(edit)
  assert.equal(await writer.store.head(), research.commit)
  const reopened = await f.reopen()
  const { records, snapshot } = await reopened.readDesignJournal()
  assert.equal(snapshot.latestDesignChange.commit, research.commit)
  assert.deepEqual(snapshot.design.smart_questions.state, edit.state)
  assert.deepEqual(dispositions(records).map(row => row.data.panelStateRevision), [answer.commit])
  assert.deepEqual(published, [research.commit])
  assert.deepEqual(await reopened.savePanel(edit), answer)
  assert.deepEqual(await f.records(), records)
  assert.deepEqual(published, [research.commit])
})

test('a failed evidence read cannot mark a pending answer historical and lose the review', async t => {
  const notified = []
  const f = await fixture('main', commit => notified.push(commit))
  t.after(() => f.close())
  const edit = { skill: 'smart_questions', state: f.draft('Answer'), eventId: 'pending-evidence' }
  const fail = interruptPanelJournal(t)
  await assert.rejects(f.project.savePanel(edit), error => error.cause?.message === 'Panel Journal unavailable')
  fail.mock.restore()
  const { store } = f.project
  const saved = await store.head()
  await store.projectFiles().commitExperienceFiles('derived', { 'scenarios/derived/view.json': '{}' })
  const head = await store.head()
  assert.notEqual(saved, head)
  assert.equal(await store.sameDesignEvidenceAt(saved, head), true)
  const before = await f.records()
  notified.length = 0
  const evidence = core.GitVersioning.prototype.designEvidenceRevisionAt
  const fault = t.mock.method(core.GitVersioning.prototype, 'designEvidenceRevisionAt', function (pin, signal, skill) {
    if (!skill) throw Error('Project evidence unavailable')
    return evidence.call(this, pin, signal, skill)
  })
  await assert.rejects(f.project.savePanel(edit), /Project evidence unavailable/)
  fault.mock.restore()
  assert.deepEqual(await f.records(), before)
  assert.deepEqual(notified, [])
  const reopened = await f.reopen()
  assert.equal((await reopened.savePanel(edit)).commit, saved)
  assert.equal(await store.head(), head)
  assert.deepEqual(notified, [saved])
  assert.deepEqual(dispositions(await f.records()).map(row => row.data.panelStateRevision), [saved])
})
