import test from 'node:test'
import assert from 'node:assert/strict'
import { validatePanelManifest, localizePanelManifest, panelTranslationKeys } from '../src/panel-dsl.ts'
import { autoPanelSnapshot } from '../src/auto-panel-spec.ts'
import { basicGenericManifest } from '../src/auto-panel-generation.ts'
import { questionContext } from './fixtures/declarative-question.mjs'

const fixture = () => ({ version: 1, panel_kind: 'evidence_workbook', sections: [
  { id: 'owners', title: 'Owners', add_mode: 'none' },
  { id: 'items', title: 'Items', navigation: 'contextual', add_mode: 'context', order: 'item_order' },
], fields: [
  { key: 'title', label: 'Title', control: 'text', applies_to: ['owners', 'items'] },
  { key: 'owner', control: 'record_select', options_from_section: 'owners', applies_to: ['items'] },
], ui: { component: 'record_workspace', id: 'workspace', sources: ['owners', 'items'],
  singleton_parent: { source: 'owners', children: [{ section: 'items', reference: 'owner' }] },
  children: [{ component: 'record_inspector', id: 'inspector' }],
} })

test('authored singleton contract is optional and retains nested/order/scalar/array bindings', () => {
  const manifest = fixture()
  assert.deepEqual(validatePanelManifest(manifest), [])
  delete manifest.ui.singleton_parent
  assert.deepEqual(validatePanelManifest(manifest), [])
  const nested = fixture()
  Object.assign(nested.sections[0], { records_path: 'store.owners' })
  Object.assign(nested.sections[1], { records_path: 'store.items', fields_path: 'details', order: 'store.order' })
  nested.fields[1].control = 'record_multi_select'
  assert.deepEqual(validatePanelManifest(nested), [], 'nested bindings and ordered maps remain supported')
  nested.sections[0].add_mode = 'default'
  assert.deepEqual(validatePanelManifest(nested), [], 'creation-enabled parent is runtime fallback, not a new authoring/save gate')
})

test('singleton declarations reject malformed shape and ambiguous collection ownership', () => {
  for (const bad of [null, false, 'yes', [], {}, { source: 'owners', children: [] },
    { source: 'missing', children: [{ section: 'items', reference: 'owner' }] },
    { source: 'owners', children: [{ section: 'items', reference: 'owner' }], script: 'run()' },
    ...['', '  ', 1, {}].map(overview_label => ({ source: 'owners', children: [{ section: 'items', reference: 'owner' }], overview_label })),
  ]) {
    const manifest = fixture(); manifest.ui.singleton_parent = bad
    assert.ok(validatePanelManifest(manifest).some(error => error.includes('singleton_parent')), JSON.stringify(bad))
  }
  for (const change of [
    p => { p.ui.component = 'stack' },
    p => { p.ui.singleton_parent.children.push({ section: 'items', reference: 'owner' }) },
    p => { p.ui.singleton_parent.children[0].section = 'owners' },
    p => { p.ui.singleton_parent.children[0].reference = 'title' },
    p => { p.ui.singleton_parent.children[0].reference = '__proto__' },
    p => { p.sections[1].navigation = 'primary' },
    p => { p.sections[1].add_mode = 'default' },
    p => { p.sections[1].records_path = 'owners' },
    p => { p.fields[1].options_from_section = 'items' },
  ]) {
    const manifest = fixture(); change(manifest)
    assert.ok(validatePanelManifest(manifest).some(error => error.includes('singleton_parent')))
  }
  for (const children of [[null], [{ component: 'stack', id: 'nested', children: [null] }]]) {
    const malformed = fixture(); malformed.ui.children = children
    assert.ok(validatePanelManifest(malformed).length, 'malformed children are diagnosed without throwing')
  }
  const aliases = fixture()
  aliases.sections.push({ ...aliases.sections[1], id: 'details', records_path: 'items', fields_path: 'details' })
  aliases.fields[1].applies_to.push('details'); aliases.ui.sources.push('details')
  aliases.ui.singleton_parent.children.push({ section: 'details', reference: 'owner' })
  assert.ok(validatePanelManifest(aliases).some(error => error.includes('distinct canonical collection')))
})

test('unsupported explicit navigation compositions are diagnosed, not silently ignored', () => {
  for (const config of [{ navigation_layout: 'list' }, { workspace_view: 'switch' }, { navigation_group_by: 'title' },
    { navigation_hierarchy: {} }, { children: [{ component: 'stack', id: 'stack', children: [{ component: 'reference_graph', id: 'graph' }] }] },
  ]) {
    const manifest = fixture(); Object.assign(manifest.ui, config)
    assert.ok(validatePanelManifest(manifest).some(error => error.includes('singleton_parent supports only')))
  }
})

test('overview label uses ordinary localization without translating bindings or defaults', () => {
  const manifest = fixture()
  manifest.ui.singleton_parent.overview_label = '$t:overview'
  manifest.sections[1].create = { defaults: { owner: '$t:not-a-label' } }
  manifest.i18n = { default_locale: 'en-US', locales: { 'en-US': 'locales/en-US.json', 'zh-CN': 'locales/zh-CN.json' },
    messages: { 'en-US': { overview: 'Project overview' }, 'zh-CN': { overview: '总纲' } } }
  assert.deepEqual(panelTranslationKeys(manifest), ['overview'])
  assert.deepEqual(validatePanelManifest(manifest), [])
  const localized = localizePanelManifest(manifest, 'zh-CN')
  assert.equal(localized.ui.singleton_parent.overview_label, '总纲')
  assert.equal(localized.ui.singleton_parent.children[0].reference, 'owner')
  assert.equal(localized.sections[1].create.defaults.owner, '$t:not-a-label')
  assert.equal(manifest.ui.singleton_parent.overview_label, '$t:overview')
})

test('generated profile does not gain singleton context authority', () => {
  const manifest = basicGenericManifest(questionContext)
  manifest.ui.singleton_parent = fixture().ui.singleton_parent
  const messages = [{ version: 'v0.9', createSurface: { surfaceId: 'auto-panel', catalogId: 'urn:dsh:panel-catalog:design-files:v1', sendDataModel: false } },
    { version: 'v0.9', updateComponents: { surfaceId: 'auto-panel', components: [{ id: 'root', component: 'DesignPanel', manifest }] } }]
  assert.throws(() => autoPanelSnapshot(questionContext, messages), /singleton_parent|singleton parent/)
})
