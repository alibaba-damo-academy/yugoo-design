/** Real isolated Files/CLI Git save and reopen; no native Host or Agent claim. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { contextManifest, contextData } from './fixtures/singleton-parent.mjs'
import { insertVisualRecord } from '../src/visual-components.tsx'
import { applyDesignEditToDraft, applyPanelUpdatesToDraft } from '../src/record-state.ts'
import { projectSingletonParent } from '../src/singleton-parent.ts'
import { DesignFilesStore } from '../../core/src/design-files.ts'
import { applyPanelEdit } from '../../core/src/panel-save.ts'
import { GitVersioning } from '../../core/src/git.ts'
import { nodeDesignProjectSpawn } from '../../core/src/design-project.ts'
import { nodeFs } from '../../core/src/service-tools.ts'

test('canonical parent edits and contextual map/order insertion survive the existing save and fresh store reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'singleton-parent-save-'))
  const exec = promisify(execFile)
  const git = new GitVersioning(async request => {
    if (request.binaryStdout !== undefined) return nodeDesignProjectSpawn(request)
    try {
      const out = await exec(request.argv[0], request.argv.slice(1), { cwd: request.cwd, signal: request.signal,
        env: { ...process.env, ...request.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@localhost',
          GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@localhost' } })
      return { exitCode: 0, ...out }
    } catch (error) { return { exitCode: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '' } }
  }, directory, undefined, false, 'cli')
  try {
    await git.ensureRepo()
    const original = contextData(), manifest = contextManifest(), store = new DesignFilesStore(nodeFs, git, directory)
    await store.write('story_fixture', original, { origin: 'agent', settleEvent: async () => {} })
    let draft = applyDesignEditToDraft(original, manifest, { section: 'owners', record: 'actual', field: 'purpose', value: 'Confirmed overall goal' })
    draft = applyDesignEditToDraft(draft, manifest, { section: 'items', record: '2', field: 'body', value: 'Confirmed second chapter' })
    const writes = []
    const parent = projectSingletonParent(manifest, manifest.ui, draft).parent
    const id = insertVisualRecord({ manifest, node: manifest.ui, data: draft, options: { editable: true,
      onPanelUpdate: update => { writes.push(update); draft = applyPanelUpdatesToDraft(draft, update) },
    } }, 'items', { owner: parent.record })
    assert.equal(writes.length, 1)
    assert.deepEqual(Object.keys(writes[0]).sort(), ['item_order', 'items'])
    const settled = []
    await applyPanelEdit(store, { skill: 'story_fixture', state: draft, before: original }, async event => { settled.push(event) })
    const reopened = new DesignFilesStore(nodeFs, git, directory)
    const saved = await reopened.readPublished('story_fixture')
    assert.deepEqual(saved, draft)
    assert.equal(settled.length, 1)
    assert.equal(saved.owners.actual.purpose, 'Confirmed overall goal')
    assert.equal(saved.items['2'].body, 'Confirmed second chapter')
    assert.equal(saved.items[id].owner, 'actual')
    assert.deepEqual(saved.items.orphan, original.items.orphan)
    assert.deepEqual(saved.unrelated, original.unrelated)
    assert.deepEqual(projectSingletonParent(manifest, manifest.ui, saved).children[0].ids, ['10', '2', id, 'extra'])
    assert.deepEqual(original, contextData(), 'the input fixture itself was not mutated')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
