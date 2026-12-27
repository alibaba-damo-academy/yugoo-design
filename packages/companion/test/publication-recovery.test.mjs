import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { openCompanionProject } from '../src/project.mjs'
import { createNativeRuns } from '../src/native-runs.mjs'
import { nativeScope } from '../src/native-identity.mjs'

const exec = promisify(execFile)
const state = { questions: { goal: { prompt: 'Goal?', kind: 'text', answer: 'An isolated test', detail: '' } } }
function sameSettlement(actual, expected) {
  // Background knowledge/review projections may advance between HTTP replies.
  assert.equal(actual.accepted, expected.accepted)
  assert.deepEqual(actual.settlement, expected.settlement)
}
async function writeQuestions(f) {
  const root = join(f.options.projectRoot, 'design_files/smart_questions')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'smart_questions.json'), JSON.stringify(state, null, 2) + '\n')
}

test('Publishing a native snapshot never writes it back over newer JSON or artifact edits', async t => {
  const f = await fixture({ smartQuestionsMode: 'main' })
  t.after(() => f.close())
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  const { invocationId } = await call('beginMainBundle', { skill: 'smart_questions' })
  const files = f.server.project.store
  const folder = join(f.options.projectRoot, 'design_files/smart_questions')
  const json = join(folder, 'smart_questions.json')
  const attachment = join(folder, 'notes.md')
  const submitted = JSON.stringify(state) + '\r\n'
  const newer = submitted.replace('An isolated test', 'An answer edited during publication')
  await mkdir(folder, { recursive: true })
  await writeFile(json, submitted)
  await writeFile(attachment, 'Original notes\n')
  const write = files.write.bind(files)
  t.mock.method(files, 'write', async (...args) => {
    // A native editor is not serialized by the Companion mutation queue.
    await writeFile(json, newer)
    await writeFile(attachment, 'User edits\n')
    return write(...args)
  })
  const input = { invocationId, scope: 'state' }
  const result = await call('finishMainBundle', input)
  assert.equal(await readFile(attachment, 'utf8'), 'User edits\n')
  assert.equal(await readFile(json, 'utf8'), newer)
  const commit = result.settlement.commit
  assert.equal(await files.readTextAt(commit, 'smart_questions/smart_questions.json'), submitted)
  assert.equal(await files.readTextAt(commit, 'smart_questions/notes.md'), 'Original notes\n')
  sameSettlement(await call('finishMainBundle', input), result)
  assert.equal(await readFile(json, 'utf8'), newer)
  assert.equal(await readFile(attachment, 'utf8'), 'User edits\n')
})

test('HTTP main finish accepts a committed publication despite an external index lock', async () => {
  const f = await fixture({ smartQuestionsMode: 'main' })
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  try {
    await exec('git', ['config', '--local', 'core.autocrlf', 'true'], { cwd: f.options.projectRoot })
    const invocation = await call('beginMainBundle', { skill: 'smart_questions' })
    await writeQuestions(f)
    const lockPath = join(f.options.projectRoot, '.git/index.lock')
    await writeFile(lockPath, 'external-index-owner\n')
    const input = { invocationId: invocation.invocationId, scope: 'state', outcome: 'pause' }
    const result = await call('finishMainBundle', input)
    assert.equal(result.accepted, true)
    assert.equal(result.settlement.indexMaintenance.state, 'deferred')
    assert.equal(await f.server.project.store.head(), result.settlement.commit)
    sameSettlement(await call('finishMainBundle', input), result)
    assert.equal(await readFile(lockPath, 'utf8'), 'external-index-owner\n')
    assert.equal((await call('readWorkspace', {})).activeMainBundles.length, 0)
  } finally { await f.close() }
})

test('HTTP finish exposes a post-commit recovery receipt and one exact retry repairs it', async t => {
  const f = await fixture({ smartQuestionsMode: 'main' })
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  try {
    const invocation = await call('beginMainBundle', { skill: 'smart_questions' })
    await writeQuestions(f)
    const store = f.server.project.store, original = store.write.bind(store)
    let fail = true
    store.write = (skill, value, options) => original(skill, value, { ...options,
      settleEvent: event => { if (fail) throw new Error('injected Journal outage'); return options.settleEvent(event) } })
    const input = { invocationId: invocation.invocationId, scope: 'state', outcome: 'pause' }
    const failed = await call('finishMainBundle', input)
    assert.equal(failed.accepted, false)
    assert.equal(failed.committed, true)
    assert.equal(failed.recovery.stage, 'journal')
    assert.equal(failed.recovery.action, 'retry-same-finish-once')
    assert.match(failed.recovery.instruction, /do not rewrite files/)
    assert.equal((await call('readWorkspace', {})).activeMainBundles.length, 1)
    assert.equal(await store.head(), failed.settlement.commit)
    fail = false
    const draft = join(f.options.projectRoot, 'design_files/smart_questions/smart_questions.json')
    await writeFile(draft, '{"unfinished":')
    await assert.rejects(call('finishMainBundle', { invocationId: input.invocationId, outcome: 'cancelled' }), /another outcome/)
    const writes = t.mock.method(store, 'write')
    const repaired = await call('finishMainBundle', input)
    assert.equal(repaired.accepted, true)
    assert.equal(writes.mock.callCount(), 0)
    assert.deepEqual(repaired.settlement.state, state)
    assert.equal(await readFile(draft, 'utf8'), '{"unfinished":')
    assert.equal(await store.head(), failed.settlement.commit)
    assert.equal(repaired.settlement.commit, failed.settlement.commit)
    assert.equal(repaired.settlement.diff, await store.diffCommit(failed.settlement.commit))
    // The Panel still validates the live draft independently of the receipt.
    await assert.rejects(call('readWorkspace', {}), /current JSON is incomplete or invalid/)
    await writeFile(draft, '{"questions":{}}')
    assert.equal((await call('readWorkspace', {})).activeMainBundles.length, 0)
    sameSettlement(await call('finishMainBundle', input), repaired)
    assert.equal(await readFile(draft, 'utf8'), '{"questions":{}}')
  } finally { await f.close() }
})

const producer = '00000000-0000-4000-8000-000000000002'
async function registerProducer(f, call) {
  const transcriptPath = join(f.root, 'producer.jsonl')
  await writeFile(transcriptPath, JSON.stringify({ type: 'session_meta', payload: { id: producer, cwd: f.options.projectRoot,
    source: { subagent: { thread_spawn: { parent_thread_id: threadId } } } } }) + '\n'
    + JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n')
  await call('registerNativeRun', { runId: producer, parentRunId: threadId, transcriptPath, role: 'producer', skill: 'smart_questions', artifactId: 'intake' })
  return { runId: producer }
}

for (const mode of ['main', 'subagent']) test(`${mode} binding failure preserves one commit and repairs on exact retry after reopen`, async () => {
  const f = await fixture({ smartQuestionsMode: mode })
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  try {
    const main = mode === 'main'
    const finish = main ? 'finishMainBundle' : 'finishNativeRun'
    const identity = main ? { invocationId: (await call('beginMainBundle', { skill: 'smart_questions' })).invocationId }
      : await registerProducer(f, call)
    await writeQuestions(f)
    const path = join(f.options.stateRoot, f.server.project.project.metadata.id, 'native-bindings', nativeScope('codex', threadId),
      main ? 'main-invocations.json' : 'bindings.json')
    const activeBytes = await readFile(path)
    await rm(path); await mkdir(path)
    const input = { ...identity, scope: 'state', outcome: 'pause' }
    const failed = await call(finish, input)
    assert.equal(failed.accepted, false)
    assert.equal(failed.committed, true)
    assert.equal(failed.recovery.stage, 'host-binding')
    assert.equal(await f.server.project.store.head(), failed.settlement.commit)
    await rm(path, { recursive: true }); await writeFile(path, activeBytes)
    const open = () => createNativeRuns({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
    const draft = join(f.options.projectRoot, 'design_files/smart_questions/smart_questions.json')
    await writeFile(draft, '{"questions":{}}')
    const altered = { ...identity, scope: 'completion', outcome: 'failed' }
    await assert.rejects((await open())[finish](altered), /another outcome/)
    if (main) await assert.rejects(call(finish, altered), /another outcome/)
    assert.equal(await f.server.project.store.head(), failed.settlement.commit)
    const repaired = main ? await call(finish, input) : await (await open())[finish](input)
    assert.equal(repaired.accepted, true)
    assert.equal(repaired.settlement.commit, failed.settlement.commit)
    assert.deepEqual(repaired.settlement.state, state)
    assert.equal(await readFile(draft, 'utf8'), '{"questions":{}}')
    if (main) assert.equal((await call('readWorkspace', {})).activeMainBundles.length, 0)
    const again = await open()
    assert.equal(again.readConversationScope().foregroundActive, false)
    sameSettlement(await again[finish](input), repaired)
    await assert.rejects(again[finish]({ ...identity, scope: 'completion', outcome: 'complete' }), /another outcome/)
    assert.equal(await f.server.project.store.head(), failed.settlement.commit)
  } finally { await f.close() }
})

test('a failed native attempt stays failed after a newer publication, even when the binding receipt was lost', async t => {
  const f = await fixture({ smartQuestionsMode: 'main' })
  t.after(() => f.close())
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  const project = f.server.project
  const skill = 'smart_questions'
  const { invocationId } = await call('beginMainBundle', { skill })
  const path = join(f.options.stateRoot, project.project.metadata.id, 'native-bindings', nativeScope('codex', threadId), 'main-invocations.json')
  const open = () => createNativeRuns({ project, stateRoot: f.options.stateRoot, threadId })
  // Still editable before any commit. A real failure remains auditable.
  await assert.rejects(call('finishMainBundle', { invocationId }), /missing/)
  await writeQuestions(f)
  const bytes = await readFile(path)
  const input = { invocationId, outcome: 'failed' }
  const first = await call('finishMainBundle', input)
  assert.equal(first.accepted, true)
  await writeFile(path, bytes)
  const newer = await project.settleBundle({ skill, invocationId: 'next' })
  const updated = structuredClone(state)
  updated.questions.goal.answer = 'Newer Panel edit'
  const panel = await project.savePanel({ skill, state: updated, eventId: 'after-next' })
  assert.notEqual(first.settlement.commit, newer.commit)
  const restored = await open()
  await assert.rejects(restored.finishMainBundle({ invocationId }), /another outcome/)
  sameSettlement(await restored.finishMainBundle(input), first)
  assert.equal(await project.store.head(), panel.commit)
  assert.deepEqual((await project.store.readPublishedSnapshot(skill)).state, updated)
})

test('a missing Journal entry cannot replace a newer publication even when the files are identical', async t => {
  const f = await fixture({ smartQuestionsMode: 'main' })
  t.after(() => f.close())
  const project = f.server.project
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  const skill = 'smart_questions'
  const { invocationId } = await call('beginMainBundle', { skill })
  await writeQuestions(f)
  const { store } = project
  const find = t.mock.method(store, 'readLatestInvocationOutcomeForSkillAt')
  const write = store.write.bind(store)
  t.mock.method(store, 'write').mock.mockImplementationOnce((name, state, options, ...args) =>
    write(name, state, { ...options, settleEvent: async () => { throw new Error('Journal unavailable') } }, ...args))
  const input = { invocationId }
  const first = await call('finishMainBundle', input)
  assert.equal(first.recovery.stage, 'journal')
  assert.equal(find.mock.calls.filter(c => c.arguments[1]?.invocationId === invocationId).length, 0)
  const next = await project.settleBundle({ skill, invocationId: 'later' })
  assert.notEqual(next.commit, first.settlement.commit)
  const before = (await project.readDesignJournal()).records
  const runs = await createNativeRuns({ project, stateRoot: f.options.stateRoot, threadId })
  await assert.rejects(runs.finishMainBundle({ ...input, outcome: 'failed' }), /another outcome/)
  const result = await runs.finishMainBundle(input)
  assert.equal(result.accepted, false)
  assert.equal(result.settlement.commit, first.settlement.commit)
  assert.equal(result.recovery.state, 'superseded')
  assert.equal(result.recovery.action, undefined)
  assert.equal(runs.readConversationScope().foregroundActive, false)
  const reopened = await createNativeRuns({ project, stateRoot: f.options.stateRoot, threadId })
  assert.deepEqual(await reopened.finishMainBundle(input), result)
  const fresh = await reopened.beginMainBundle({ skill })
  assert.notEqual(fresh.invocationId, invocationId)
  assert.deepEqual((await project.readDesignJournal()).records, before)
  assert.equal(await store.head(), next.commit)
})

test('a failed read keeps recovery retryable but an older commit cannot retarget project reviews', async t => {
  const f = await fixture({ smartQuestionsMode: 'main' })
  t.after(() => f.close())
  const notified = []
  const project = await openCompanionProject({ ...f.options, onPublished: commit => notified.push(commit) })
  const { store } = project
  const runs = await createNativeRuns({ project, stateRoot: f.options.stateRoot, threadId })
  const { invocationId } = await runs.beginMainBundle({ skill: 'smart_questions' })
  await writeQuestions(f)
  const input = { invocationId, scope: 'state' }
  const write = store.write.bind(store)
  t.mock.method(store, 'write').mock.mockImplementationOnce((name, state, options, ...args) =>
    write(name, state, { ...options, settleEvent: async () => { throw new Error('Journal unavailable') } }, ...args))
  const first = await runs.finishMainBundle(input)
  const newer = await store.write('other', { title: 'Separate Panel' }, { origin: 'panel',
    audit: { kind: 'panel-save', eventId: 'separate' }, settleEvent: async () => {} })
  t.mock.method(store, 'isCurrentPublicationAt').mock.mockImplementationOnce(async () => { throw new Error('read unavailable') })
  const pending = await runs.finishMainBundle(input)
  assert.equal(pending.accepted, false)
  assert.equal(pending.recovery.state, 'pending')
  assert.match(pending.recovery.message, /read unavailable/)
  assert.equal(runs.readConversationScope().foregroundActive, true)
  const done = await runs.finishMainBundle(input)
  assert.equal(done.accepted, false)
  assert.equal(done.recovery.state, 'superseded')
  assert.equal(done.settlement.commit, first.settlement.commit)
  assert.equal(runs.readConversationScope().foregroundActive, false)
  assert.equal(await store.head(), newer.commit)
  assert.deepEqual(notified, [])
  assert.equal((await project.readDesignJournal()).records.some(row => row.data?.commit === first.settlement.commit), false)
})

test('native Producer retry and reopening return the original settlement without new commits', async () => {
  const f = await fixture()
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  try {
    await registerProducer(f, call)
    await writeQuestions(f)
    const input = { runId: producer, scope: 'state', outcome: 'pause' }
    const result = await call('finishNativeRun', input)
    assert.equal(result.accepted, true)
    sameSettlement(await call('finishNativeRun', input), result)
    const reopened = await createNativeRuns({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
    const replay = await reopened.finishNativeRun(input)
    assert.equal(replay.accepted, true)
    assert.deepEqual(replay.settlement, result.settlement)
    assert.equal(await f.server.project.store.head(), result.settlement.commit)
    await assert.rejects(reopened.finishNativeRun({ runId: producer, scope: 'completion', outcome: 'complete' }), /another outcome/)
  } finally { await f.close() }
})

test('only newly published Bundle and Panel facts notify, even after reopening or repairing a receipt', async t => {
  const f = await fixture({ smartQuestionsMode: 'main' })
  t.after(() => f.close())
  const published = []
  const open = () => openCompanionProject({ ...f.options, onPublished: commit => published.push(commit) })
  const project = await open()
  const skill = 'smart_questions'
  const bundle = { skill, invocationId: 'main-receipt', scope: 'state', outcome: 'pause' }
  const edit = { skill, state: { questions: {} }, eventId: 'edit' }
  await writeQuestions(f)
  const first = await project.settleBundle(bundle)
  assert.deepEqual(published, [first.commit])
  await project.settleBundle(bundle)
  const saved = await project.savePanel(edit)
  await project.savePanel(edit)
  const reopened = await open()
  await reopened.savePanel(edit)
  await reopened.settleBundle({ skill, invocationId: 'cancelled', outcome: 'cancelled' })
  assert.deepEqual(published, [first.commit, saved.commit])
})
