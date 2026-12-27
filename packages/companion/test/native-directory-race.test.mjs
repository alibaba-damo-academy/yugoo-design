import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { resolveCodexMainTranscript, resolveNativeRun } from '../src/native-run-resolution.mjs'

const producer = '00000000-0000-4000-8000-000000000072'
const worker = '00000000-0000-4000-8000-000000000073'
const record = (id, cwd, parent) => JSON.stringify({ type: 'session_meta', payload: { id, cwd,
  ...(parent ? { source: { subagent: { thread_spawn: { parent_thread_id: parent } } } } : {}) } }) + '\n'

// Only control the handover between two real readdir calls. No ENOENT is injected.
async function intercept(t, around, action) {
  const read = fs.readdir
  const spy = t.mock.method(fs, 'readdir', (path, options) => around(path, options, () => read(path, options)))
  syncBuiltinESMExports()
  try { return await action() }
  finally { spy.mock.restore(); syncBuiltinESMExports() }
}

test('a real review lock released after listing cannot break Producer registration', async t => {
  const f = await fixture({ withTranscript: true })
  try {
    const project = f.server.project
    const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId })
    const folder = join(f.options.stateRoot, project.project.metadata.id)
    const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
    for (const [id, parent] of [[producer, threadId], [worker, producer]]) {
      await fs.writeFile(join(f.root, 'rollout-' + id + '.jsonl'), record(id, f.options.projectRoot, parent))
    }
    await fs.mkdir(folder, { recursive: true })
    let releases = 0
    await intercept(t, async (path, options, read) => {
      if (path !== folder || !options?.withFileTypes || releases) return read()
      const listed = await reviews.mutateAssessment(async () => {
        const rows = await read()
        assert.ok(rows.some(row => row.isDirectory() && row.name === 'review.lock'))
        return rows
      })
      // The production lock owner has now removed both owner and lock.
      releases++
      return listed
    }, () => call('registerNativeRun', { runId: producer, role: 'producer', skill: 'research', artifactId: 'research' }))
    assert.equal(releases, 1)
    await call('registerNativeRun', { runId: worker, parentRunId: producer, role: 'worker', skill: 'research',
      artifactId: 'D-001', artifactFile: 'research/R-001/D-001.md' })
    const workspace = await call('readWorkspace', {})
    assert.equal(workspace.executionAttempts.find(x => x.runId === worker).invocationId, producer)
    await assert.rejects(call('registerNativeRun', { runId: worker, parentRunId: threadId, role: 'worker',
      skill: 'research', artifactId: 'D-001' }))
  } finally { await f.close() }
})

async function datedTree(t) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'lookup-dated-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const day = join(root, '2026', '12', '23')
  await fs.mkdir(day, { recursive: true })
  const main = join(day, 'rollout-' + threadId + '.jsonl')
  const child = join(day, 'rollout-' + producer + '.jsonl')
  await fs.writeFile(main, record(threadId, root))
  await fs.writeFile(child, record(producer, root, threadId))
  const mainLookup = () => resolveCodexMainTranscript({ threadId, nativeCwd: root, sessionsRoot: root })
  const childLookup = () => resolveNativeRun({ runId: producer }, { host: 'codex', threadId, mainTranscriptPath: main })
  return { root, day, main, child, mainLookup, childLookup }
}

for (const lane of ['main', 'child']) {
  test('Codex ' + lane + ' lookup survives removal of an unrelated sibling in a dated sessions tree', async t => {
    const tree = await datedTree(t)
    const transient = join(tree.root, 'unrelated')
    await fs.mkdir(transient)
    let listed = false
    const value = await intercept(t, async (path, options, read) => {
      const rows = await read()
      if (path === tree.root && !listed && options?.withFileTypes) {
        assert.ok(rows.some(row => row.name === 'unrelated'))
        listed = true
        await fs.rmdir(transient)
      }
      return rows
    }, lane === 'main' ? tree.mainLookup : tree.childLookup)
    assert.equal(listed, true)
    assert.equal(lane === 'main' ? value : value?.transcriptPath, tree[lane])
  })
}

test('missing roots, missing children, duplicate matches and non-ENOENT failures keep existing semantics', async t => {
  const tree = await datedTree(t)
  const other = join(tree.root, 'another')
  await fs.mkdir(other)
  const missing = join(tree.root, 'missing')
  await assert.rejects(resolveNativeRun({ runId: producer }, {
    host: 'codex', threadId, mainTranscriptPath: join(missing, 'main.jsonl')
  }), { code: 'ENOENT' })
  assert.equal(await resolveCodexMainTranscript({ threadId, nativeCwd: tree.root, sessionsRoot: missing }), undefined)
  await assert.rejects(resolveNativeRun({ runId: worker }, {
    host: 'codex', threadId, mainTranscriptPath: tree.main
  }), { code: 'NATIVE_TRANSCRIPT_MISSING' })
  await fs.writeFile(join(other, 'duplicate-' + producer + '.jsonl'), '')
  await fs.writeFile(join(other, 'duplicate-' + threadId + '.jsonl'), '')
  await assert.rejects(tree.childLookup(), /ambiguous/)
  await assert.rejects(tree.mainLookup(), /ambiguous/)
  await intercept(t, async (path, options, read) => {
    if (path === other) throw Object.assign(Error('controlled read failure'), { code: 'EACCES' })
    return read()
  }, async () => {
    await assert.rejects(tree.childLookup(), { code: 'EACCES' })
    await assert.rejects(tree.mainLookup(), { code: 'EACCES' })
  })
})
