import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'

async function until(read, message) {
  const deadline = Date.now() + 15000
  do {
    const value = await read()
    if (value) return value
    await delay(20)
  } while (Date.now() < deadline)
  assert.fail(message)
}

test('Qoder invokes GRA once per Bundle finish and panel save, independently of the continuing conversation', { timeout: 45000 }, async t => {
  const skill = 'smart_questions', source = join('design_files', skill, skill + '.json')
  const state = answer => ({ questions: { goal: { prompt: '设计目标是什么？', kind: 'text', answer, detail: '' } } })
  const fields = { grounding: 'inconsistencies', reflection: 'researchNeeds', alignment: 'questions' }
  const calls = [], release = Promise.withResolvers()
  const f = await fixture({ focusedKit: true, smartQuestionsMode: 'main', serverOptions: {
    host: 'qoder', reviewDebounceMs: 0,
    async reviewExecutor({ prompt, outputSchema, cwd, signal }) {
      signal.throwIfAborted()
      assert.ok(prompt.trim())
      const field = Object.values(fields).find(key => Object.hasOwn(outputSchema.properties, key))
      const { questions } = JSON.parse(await readFile(join(cwd, source), 'utf8'))
      calls.push([questions.goal.answer, field])
      if (questions.goal.answer === 'second') await release.promise
      return { result: { schemaVersion: 1, [field]: [] } }
    },
  } })
  t.after(async () => { release.resolve(); await f.close() })
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  const registry = join(f.options.stateRoot, f.server.project.project.metadata.id, 'reviews-managed.json')
  async function completed(checkpoint, answer, count) {
    await until(() => calls.length >= count, 'Missing direct GRA calls for ' + answer)
    const requests = await until(async () => {
      const saved = JSON.parse(await readFile(registry, 'utf8'))
      return !saved.activePublication && !saved.publicationQueue.pending.length && Object.values(saved.requests)
    }, 'Managed reviews did not settle')
    assert.equal(requests.length, count)
    assert.deepEqual(calls.slice(count - 3), Object.values(fields).map(field => [answer, field]))
    const batch = requests.filter(row => row.revision.checkpoint === checkpoint)
    assert.deepEqual(batch.map(row => row.profile).sort(), Object.keys(fields).sort())
    for (const row of batch) {
      assert.equal(row.dispatchSource, 'automatic-publication')
      assert.equal(row.execution.kind, 'managed')
      assert.equal(row.status, 'completed', row.error)
    }
  }

  const { invocationId } = await call('beginMainBundle', { skill })
  const path = join(f.options.projectRoot, source)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(state('first')))
  const { settlement } = await call('finishMainBundle', { invocationId, scope: 'completion', outcome: 'complete' })
  await completed(settlement.commit, 'first', 3)
  assert.equal(f.messages.length, 0)

  const eventId = 'edited'
  const { commit } = await call('savePanel', { skill, state: state('second'), eventId, includeDerivedStatus: false })
  assert.notEqual(commit, settlement.commit)
  await until(() => calls.length > 3, 'Panel save must independently trigger GRA')
  // Leave the second review pending until the original conversation receives its continuation.
  const sent = await call('sendPrompt', { text: '语构，保存并继续', requestId: 'continue', saved: [{ eventId, commit }] })
  assert.equal(sent.accepted, true)
  assert.match(f.messages[0], /保存并继续/)
  release.resolve()
  await completed(commit, 'second', 6)
  assert.equal(f.messages.length, 1)
})
