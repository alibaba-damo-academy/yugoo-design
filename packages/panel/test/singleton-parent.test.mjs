import test from 'node:test'
import assert from 'node:assert/strict'
import { projectSingletonParent } from '../src/singleton-parent.ts'
import { contextManifest, contextData } from './fixtures/singleton-parent.mjs'

test('canonical identity, ordered integer IDs and local orphans project without rewriting data', () => {
  const manifest = contextManifest(), data = contextData(), before = structuredClone(data)
  const result = projectSingletonParent(manifest, manifest.ui, data)
  assert.equal(result.active, true)
  assert.deepEqual(result.parent, { section: 'owners', record: 'actual' })
  assert.deepEqual(result.children[0].ids, ['10', '2', 'extra'])
  assert.deepEqual(result.unlinked, [{ section: 'items', record: 'orphan' }])
  assert.deepEqual(data, before)
  delete manifest.ui.singleton_parent
  assert.equal(projectSingletonParent(manifest, manifest.ui, data), undefined)
})

test('only structural eligibility falls back; scalar/array invalid members remain untouched', () => {
  for (const change of [
    (m, d) => { d.owners = {} },
    (m, d) => { d.owners.second = { title: 'Second' } },
    (m, d) => { d.owners.invalid = null },
    (m) => { m.sections[0].add_mode = 'default' },
    (m, d) => { m.sections.push({ id: 'other', title: 'Other' }); m.ui.sources.push('other'); d.other = {} },
    (m, d) => { m.sections.push({ id: 'other', title: 'Other' }); m.fields[3].options_from_sections = ['owners', 'other']; delete m.fields[3].options_from_section; d.other = { actual: {} } },
  ]) {
    const m = contextManifest(), d = contextData(); change(m, d)
    assert.equal(projectSingletonParent(m, m.ui, d).active, false)
  }
  const m = contextManifest(), d = contextData(); m.fields[3].control = 'record_multi_select'
  d.items['10'].owner = ['actual', 'missing']; d.items['2'].owner = []
  const before = structuredClone(d), result = projectSingletonParent(m, m.ui, d)
  assert.equal(result.active, true)
  assert.deepEqual(result.children[0].ids, ['10', 'extra'])
  assert.deepEqual(result.unlinked.map(x => x.record), ['2', 'orphan'])
  assert.deepEqual(d, before)
})

test('nested fields/order use the same canonical collection and allow display aliases', () => {
  const m = contextManifest()
  Object.assign(m.sections[0], { records_path: 'store.owners' })
  Object.assign(m.sections[1], { records_path: 'store.items', fields_path: 'details', order: 'store.order' })
  m.sections.push({ id: 'itemDetails', title: 'Details', records_path: 'store.items', fields_path: 'details' })
  m.ui.sources.push('itemDetails')
  const data = { store: { owners: { dynamic: { title: 'Parent' } }, items: { '2': { id: '2', details: { title: 'Two', owner: 'dynamic' } },
    '10': { id: '10', details: { title: 'Ten', owner: 'dynamic' } } }, order: ['10', '2'] } }
  const result = projectSingletonParent(m, m.ui, data)
  assert.equal(result.active, true)
  assert.equal(result.parent.record, 'dynamic')
  assert.deepEqual(result.children[0].ids, ['10', '2'])
})


test('detail readers without the canonical overview header retain the real parent tree entry', () => {
  for (const children of [[], [{ component: 'record_inspector', id: 'cards', record_cards: {} }],
    [{ component: 'math_document', id: 'math' }], [{ component: 'tabs', id: 'views', children: [{ component: 'record_inspector', id: 'details' }] }]]) {
    const m = contextManifest(); m.ui.children = children
    assert.deepEqual(projectSingletonParent(m, m.ui, contextData()), { active: false, reason: 'view' })
  }
  const m = contextManifest(); m.ui.children.push({ component: 'record_preview', id: 'preview' })
  assert.equal(projectSingletonParent(m, m.ui, contextData()).active, true)
})


test('a filtered editing scope cannot establish complete canonical singleton eligibility', () => {
  const m = contextManifest(), d = contextData(), before = structuredClone(d)
  assert.deepEqual(projectSingletonParent(m, m.ui, d, false), { active: false, reason: 'filtered' })
  assert.deepEqual(d, before)
})
