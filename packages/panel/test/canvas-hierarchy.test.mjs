/** Source contracts and pure hierarchy edits; browser and durable Host checks are separate. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const { register } = await import('tsx/esm/api'); register()
const { removeHierarchyItem, projectRecordHierarchy, hierarchyKey } = await import('../src/record-hierarchy.ts')
const { loadDesignBundle } = await import('../../core/src/kit-loader.ts')
const { validatePanelManifest, parsePanelManifest } = await import('../../core/src/panel-dsl.ts')
const { validateSkillDesign } = await import('../../core/src/validate-design.ts')
const { validateIndex } = await import('../../skills-web-app/bundles/whiteboard/scripts/scene.mjs')
const { createPanelComponentExample } = await import('../src/component-examples.ts')
const root = fileURLToPath(new URL('../../skills-web-app/bundles/whiteboard/', import.meta.url))
const fs = { readText: async path => { try { return await readFile(path, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e } }, listDir: readdir, isDirectory: async path => (await stat(path)).isDirectory() }
const { skill } = await loadDesignBundle(fs, { rootDir: root, sourceId: 'canvas-hierarchy-test' })
const board = (id, parent) => ({ id, title: `Board ${id}`, artifact_file: `whiteboard/boards/${id}.json`, ...(parent ? { parent } : {}) })
const state = () => ({ boards: { root: board('root'), parent: board('parent', 'root'), child: board('child', 'parent'), deep: board('deep', 'child'), other: board('other') }, board_order: ['root', 'parent', 'other', 'child', 'deep'] })
const issues = value => validateSkillDesign(skill, value, { scopes: ['state', 'completion'], artifactText: async () => '{}' })

test('the actual Whiteboard opts into the shared same-source hierarchy without requiring parents on legacy records', async () => {
  const flat = { boards: { root: board('root') }, board_order: ['root'] }, before = structuredClone(flat)
  assert.deepEqual(validateIndex(flat), flat)
  assert.deepEqual(await issues(flat), [])
  assert.deepEqual(flat, before)
  const panel = skill.metadata.panelManifest
  assert.deepEqual(panel.ui.navigation_hierarchy, { field: 'parent', root_source: 'boards', child_source: 'boards' })
  assert.deepEqual(validatePanelManifest(panel), [])
  assert.deepEqual(validateIndex(state()), state())
  assert.deepEqual(await issues(state()), [])
})

test('missing and cyclic parents fail at their existing data boundary; no new depth restriction', async () => {
  for (const parent of ['absent', 'parent', 'deep']) {
    const value = state(); value.boards.parent.parent = parent
    assert.throws(() => validateIndex(value), /parent/)
    assert.ok((await issues(value)).some(issue => /parent/.test(issue.code)))
  }
  const value = state()
  for (let i = 0; i < 8; i++) value.boards[`extra${i}`] = board(`extra${i}`, i ? `extra${i - 1}` : 'deep')
  value.board_order.push(...Array.from({ length: 8 }, (_, i) => `extra${i}`))
  assert.deepEqual(await issues(value), [])
  assert.doesNotThrow(() => validateIndex(value))
})

test('keep-children removal promotes direct children only and preserves independent content and sibling order', () => {
  const value = state(), before = structuredClone(value)
  const result = removeHierarchyItem(value.boards, value.board_order, 'parent', 'parent', false)
  assert.deepEqual([...result.removed], ['parent'])
  assert.equal(result.records.child.parent, 'root')
  assert.equal(result.records.deep.parent, 'child')
  assert.deepEqual(result.records.other, before.boards.other)
  assert.equal(result.records.child.artifact_file, before.boards.child.artifact_file)
  assert.deepEqual(result.order, ['root', 'other', 'child', 'deep'])
  assert.deepEqual(value, before, 'a plan does not mutate the current draft')
  const top = removeHierarchyItem(value.boards, value.board_order, 'parent', 'root', false)
  assert.equal(Object.hasOwn(top.records.parent, 'parent'), false)
  assert.equal(top.records.child.parent, 'parent')
})

test('only an explicit subtree choice removes descendants; other roots and original records remain intact', () => {
  const value = state(), result = removeHierarchyItem(value.boards, value.board_order, 'parent', 'parent', true)
  assert.deepEqual([...result.removed].sort(), ['parent', 'child', 'deep'].sort())
  assert.deepEqual(Object.keys(result.records), ['root', 'other'])
  assert.deepEqual(result.order, ['root', 'other'])
  const tree = projectRecordHierarchy(Object.entries(value.boards).map(([id, row]) => ({ section: 'boards', id, parent: row.parent })))
  assert.deepEqual(tree.children.get(hierarchyKey({ section: 'boards', id: 'parent' })).map(row => row.id), ['child'])
})

test('canvas hierarchy rejects undeclared or cross-collection parent bindings and the catalog example shows three levels plus a leaf', () => {
  const panel = skill.metadata.panelManifest
  for (const edit of [p => { p.ui.navigation_hierarchy.field = 'title' }, p => { p.ui.navigation_hierarchy.child_source = 'other' }]) {
    const invalid = structuredClone(panel); edit(invalid)
    assert.ok(validatePanelManifest(invalid).some(message => message.includes('navigation_hierarchy')))
  }
  const example = createPanelComponentExample('canvas_workspace', 'en')
  const declaration = parsePanelManifest(example.panelYaml)
  assert.deepEqual(validatePanelManifest(declaration), [])
  assert.equal(example.sample.items['WB-003'].parent, 'WB-002')
  assert.equal(example.sample.items['WB-002'].parent, 'WB-001')
  assert.equal(example.sample.items['WB-004'].parent, undefined)
  for (const item of Object.values(example.sample.items)) assert.ok(example.artifacts[item.file])
})
