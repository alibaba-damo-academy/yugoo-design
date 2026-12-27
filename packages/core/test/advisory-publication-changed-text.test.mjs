/** Source-level DesignService + real native Git fixture; no Host/model/installed-package claim. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Repository, Signature } from 'yugoo-design-git-native'
const { register } = await import('tsx/esm/api'); register()
const { default: DesignService } = await import('../src/design-service.ts')
const { executeNativeGit } = await import('../src/git-native.ts')
const { nativeGitOperation } = await import('../src/git-native-operation.ts')

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'advisory-publication-text-'))
  const repo = Repository.init(root), agent = {}, project = { projectId: 'publication-project', root }
  t.after(async () => { repo.free(); await rm(root, { recursive: true, force: true }) })
  let parent, serial = 0
  const commit = (value, note = '') => {
    const tree = repo.treebuilder()
    tree.insert('note.txt', repo.blob(Buffer.from(note)), 0o100644)
    if (value !== undefined) {
      const bundle = repo.treebuilder(), files = repo.treebuilder()
      bundle.insert('sample.json', repo.blob(Buffer.from(JSON.stringify(value))), 0o100644)
      files.insert('sample', bundle.write(), 0o040000)
      tree.insert('design_files', files.write(), 0o040000)
    }
    const signature = new Signature('Source fixture', 'fixture@invalid', new Date(1700000000000 + serial++ * 1000))
    parent = repo.commit('HEAD', signature, signature, `Fixture ${serial}`, repo.findTree(tree.write()), parent ? [parent] : [])
    return parent
  }
  const state = { projectId: project.projectId, revision: 1, afterOperation: undefined }, operations = []
  const spawn = Object.assign(async () => assert.fail('preparation must use native read-only Git operations'), {
    native: async request => {
      operations.push(request.operation)
      const result = await executeNativeGit(request.cwd, nativeGitOperation(request.operation), request.signal)
      await state.afterOperation?.(request.operation)
      return result
    },
  })
  const receiver = {
    selectionForAgent: caller => { assert.equal(caller, agent); return { projectId: state.projectId, revision: state.revision } },
    assertProjectSelection: DesignService.prototype.assertProjectSelection,
    projectIdentityForAgent: async caller => { assert.equal(caller, agent); return project },
    spawnAdapter: () => spawn,
  }
  const read = (checkpoint, signal = new AbortController().signal, projectId = project.projectId) =>
    DesignService.prototype.advisoryPublicationChangedText.call(receiver, agent, { project: projectId, checkpoint, skill: 'sample' }, signal)
  return { root, project, commit, state, operations, read }
}

test('publication changed-text reads its committed path delta despite later HEAD and dirty worktree bytes', async t => {
  const f = await fixture(t)
  f.commit({ old: 'unchanged', rule: 'reason required', removed: 'deleted text' })
  const publication = f.commit({ old: 'unchanged', rule: 'reason optional' })
  f.commit({ old: 'unchanged', rule: 'later publication' })
  await mkdir(join(f.root, 'design_files/sample'), { recursive: true })
  await writeFile(join(f.root, 'design_files/sample/sample.json'), JSON.stringify({ rule: 'dirty worktree' }))
  assert.deepEqual(await f.read(publication), ['reason optional'])
})

test('publication changed-text handles first publication and keeps unrelated or missing canonical versions out', async t => {
  const f = await fixture(t), first = f.commit({ rule: 'first committed rule' })
  assert.deepEqual(await f.read(first), ['first committed rule'])
  const unrelated = f.commit({ rule: 'first committed rule' }, 'Only unrelated metadata changed')
  assert.deepEqual(await f.read(unrelated), [])
  const removed = f.commit(undefined)
  assert.deepEqual(await f.read(removed), [], 'missing current bytes are not invented text')
  const restored = f.commit({ rule: 'restored canonical file' })
  assert.deepEqual(await f.read(restored), [], 'a missing prior committed version leaves discovery to ordinary reads')
})

test('publication changed-text preserves the existing one MiB read boundary', async t => {
  const f = await fixture(t), oversized = f.commit({ rule: 'x'.repeat(1048576) })
  await assert.rejects(f.read(oversized), error => error.name === 'GitBlobSizeLimitError' && error.maxBytes === 1048576)
})

test('publication changed-text rejects project changes and cancellation before exposing source strings', async t => {
  const f = await fixture(t), publication = f.commit({ rule: 'selected project text' })
  await assert.rejects(f.read(publication, undefined, 'another-project'), /selected Design Project changed/)
  assert.deepEqual(f.operations, [], 'wrong project never enters Git')
  f.state.afterOperation = () => { f.state.revision++ }
  await assert.rejects(f.read(publication), /selected Design Project changed/)
  assert.equal(f.operations.length, 1, 'selection change after history prevents source reads')
  f.state.afterOperation = undefined
  const controller = new AbortController(), reason = new Error('stop this preparation')
  controller.abort(reason)
  await assert.rejects(f.read(publication, controller.signal), error => error === reason)
  assert.equal(f.operations.length, 1, 'cancelled preparation does not enter Git')
})
