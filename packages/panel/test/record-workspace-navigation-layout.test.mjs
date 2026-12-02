import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { installSelectDom } from './select-interaction.mjs'
const dom = new JSDOM('<div id="root"></div>', { url: 'https://panel.test/' })
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node']) globalThis[key] = dom.window[key]
installSelectDom(dom.window)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
globalThis.React = React
const { createRoot } = await import('react-dom/client')
const { renderNode } = await import('../src/interpreter.ts')
const { PanelLocaleContext } = await import('../src/panel-i18n.tsx')

test('explicit list presents real primary records and add actions while preserving related editors and default trees', async () => {
  const root = createRoot(document.getElementById('root'))
  const manifest = { version: 1, panel_kind: 'evidence_workbook', sections: [
    { id: 'parents', title: 'Parents', item_name: 'Parent', create: { id_field: 'id', defaults: { title: 'New parent' } } },
    { id: 'children', title: 'Children', navigation: 'contextual' },
    { id: 'others', title: 'Others' },
  ], fields: [
    { key: 'title', label: 'Title', control: 'text', applies_to: ['parents', 'children', 'others'] },
    { key: 'parent_ref', control: 'record_select', options_from_section: 'parents', hidden: true, applies_to: ['children'] },
    { key: 'other_ref', control: 'record_select', options_from_section: 'others', hidden: true, applies_to: ['children'] },
  ] }
  let data = { parents: { p: { id: 'p', title: 'First parent' }, q: { id: 'q', title: 'Second parent' } },
    children: { c: { title: 'Child', parent_ref: 'p' } }, others: { o: { title: 'Other record' } } }
  const before = structuredClone(data)
  let updates
  const show = async (layout, editable = false, sources = ['parents', 'children'], config = {}) => React.act(async () => root.render(renderNode({
    component: 'record_workspace', id: 'workspace', title: 'Workspace title', sources,
    ...(layout ? { navigation_layout: layout } : {}),
    ...(config.workspaceView ? { workspace_view: config.workspaceView } : {}),
    children: [{ component: 'record_inspector', id: 'inspector', children: config === false ? [] : [
      { component: 'record_related_editor', id: 'related', title: 'Related editor', source: 'children', bindings: { reference: config.reference ?? 'parent_ref' } },
    ] }],
  }, manifest, data, { locale: 'en-US', editable, onPanelUpdate: next => { updates = next } })))
  const nav = () => document.querySelector('nav')
  try {
    await show('list')
    assert.equal(nav().querySelector('h2').textContent, 'Workspace title')
    assert.equal(nav().querySelectorAll('h2').length, 1)
    assert.equal(nav().querySelectorAll('button').length, 2, 'only actual primary records, no collection/category or permission nodes')
    assert.equal(nav().querySelector('[aria-expanded]'), null)
    assert.ok(nav().classList.contains('dsh-panel-workspace-tree'), 'flat records use structure navigation, not round cards')
    assert.equal(nav().querySelector('.dsh-panel-workspace-tree-add'), null, 'read-only cannot add')
    assert.equal(document.querySelectorAll('.dsh-record-related-editor [data-record="c"]').length, 1)
    assert.deepEqual(data, before)
    const buttonFor = label => [...nav().querySelectorAll('button')].find(button => button.textContent === label)
    await React.act(async () => buttonFor('Second parent').click())
    assert.equal(buttonFor('Second parent').getAttribute('aria-current'), 'page')
    assert.equal(document.querySelector('.dsh-record-related-editor [data-record="c"]'), null)
    await React.act(async () => buttonFor('First parent').click())
    assert.ok(document.querySelector('.dsh-record-related-editor [data-record="c"]'))
    await show('list', true)
    const add = nav().querySelector('.dsh-panel-workspace-tree-add')
    assert.ok(add?.getAttribute('aria-label'), 'add remains accessible with the active panel locale')
    await React.act(async () => add.click())
    assert.equal(Object.keys(updates.parents).length, 3)
    assert.deepEqual(updates.parents.p, before.parents.p)
    assert.deepEqual(updates.parents.q, before.parents.q)
    assert.deepEqual(data, before, 'only emitted updates may change canonical state')
    data = { ...data, ...updates }
    await show('list', true)
    assert.equal(buttonFor('New parent').getAttribute('aria-current'), 'page', 'new record becomes selected after ordinary update')
    assert.deepEqual(data.children, before.children)
    assert.deepEqual(data.others, before.others)
    await show(undefined, false)
    assert.equal(nav().querySelectorAll('.dsh-panel-workspace-tree-group').length, 0, 'default tree shows one real collection directly without a redundant category')
    await React.act(async () => nav().querySelector('button[aria-label="First parent"]').click())
    assert.ok(nav().querySelector('button[aria-label="Child"]'), 'contextual navigation remains in tree')
    await show(undefined, false, ['parents', 'children'], { workspaceView: 'switch' })
    assert.equal(nav().querySelector('button[aria-label="Child"]'), null, 'canvas/form view uses the owner detail instead of duplicate contextual navigation')
    assert.ok(document.querySelector('.dsh-record-related-editor [data-record="c"]'), 'the related record remains reachable in its owner detail')
    await show(undefined, false, ['parents', 'children'], { workspaceView: 'switch', reference: 'other_ref' })
    assert.ok(nav().querySelector('button[aria-label="Child"]'), 'a different relation binding cannot hide the contextual record')
    await show(undefined, false, ['parents', 'children'], false)
    assert.ok(nav().querySelector('button[aria-label="Child"]'), 'without an inline editor the contextual child remains in the tree')
    await React.act(async () => nav().querySelector('button[aria-label="Child"]').click())
    assert.equal(nav().querySelector('button[aria-label="Child"]').getAttribute('aria-current'), 'page')
    assert.deepEqual(data.children, before.children, 'navigation projection does not rewrite the relationship')
    await show('tree', false, ['parents', 'children', 'others'])
    assert.equal(nav().querySelectorAll('.dsh-panel-workspace-tree-group').length, 2)
    const toggle = nav().querySelector('.dsh-panel-workspace-tree-group-toggle')
    await React.act(async () => toggle.click())
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(nav().querySelector('button[aria-label="First parent"]'), null)
    assert.ok(nav().querySelector('button[aria-label="Other record"]'))
  } finally { await React.act(async () => root.unmount()) }
})

test('single contextual child type has direct records and tail Add; multiple types retain distinct groups', async () => {
  const root = createRoot(document.getElementById('root'))
  const manifest = { version: 1, panel_kind: 'evidence_workbook', sections: [
    { id: 'owners', title: 'Owners', add_mode: 'none' },
    { id: 'parts', title: 'Parts', item_name: 'Part', navigation: 'contextual', add_mode: 'context', order: 'part_order',
      create: { id_field: 'id', defaults: { title: 'New part' } } },
    { id: 'notes', title: 'Notes', item_name: 'Note', navigation: 'contextual', add_mode: 'context' },
  ], fields: [
    { key: 'title', control: 'text', applies_to: ['owners', 'parts', 'notes'] },
    { key: 'owner', control: 'record_select', options_from_section: 'owners', applies_to: ['parts', 'notes'] },
  ] }
  let data = { owners: { current: { title: 'Actual owner' }, other: { title: 'Other owner' } },
    parts: { a: { title: 'Part A', owner: 'current' }, b: { title: 'Part B', owner: 'current' }, orphan: { title: 'Keep orphan', owner: 'missing' } },
    part_order: ['b', 'a', 'orphan'], notes: {} }, writes = []
  const original = structuredClone(data)
  const nav = () => document.querySelector('nav')
  const button = label => nav().querySelector(`button[aria-label="${label}"]`)
  const show = async (editable = false, multiple = false) => React.act(async () => root.render(React.createElement(PanelLocaleContext.Provider, { value: 'en-US' }, renderNode({
    component: 'record_workspace', id: 'child-outline', sources: ['owners', 'parts', ...(multiple ? ['notes'] : [])],
    children: [{ component: 'record_inspector', id: 'details' }],
  }, manifest, data, { locale: 'en-US', editable, onPanelUpdate: update => { writes.push(update); data = { ...data, ...update } } }))))
  const click = async (node, editable = false, multiple = false) => { assert.ok(node); await React.act(async () => node.click()); await show(editable, multiple) }
  try {
    await show()
    await click(button('Actual owner'))
    assert.ok(button('Other owner'), 'real roots remain selectable')
    assert.deepEqual([...nav().querySelectorAll('button[aria-label^="Part "]')].map(node => node.getAttribute('aria-label')), ['Part B', 'Part A'])
    assert.equal(nav().querySelector('.dsh-panel-workspace-tree-subgroup'), null, 'no redundant type/count layer')
    assert.equal(nav().querySelector('.dsh-panel-workspace-tree-add'), null, 'read-only retains navigation but no mutation entrance')
    assert.ok([...nav().querySelectorAll('[role="alert"] button')].some(node => node.textContent.includes('Keep orphan')))
    assert.deepEqual(data, original); assert.equal(writes.length, 0)
    await click(button('Part B'))
    const parentToggle = () => button('Actual owner').closest('.dsh-panel-workspace-tree-record').querySelector('.dsh-panel-workspace-tree-record-toggle')
    await click(parentToggle())
    assert.equal(parentToggle().getAttribute('aria-expanded'), 'false'); assert.equal(button('Part B'), null)
    await click(parentToggle())
    assert.equal(button('Part B').getAttribute('aria-current'), 'page', 'parent disclosure preserves selected child')
    assert.equal(writes.length, 0); assert.deepEqual(data, original)
    await show(true)
    const add = nav().querySelector('.dsh-panel-workspace-tree-add'); assert.equal(add.getAttribute('aria-label'), 'Add Part')
    const parentChildren = button('Actual owner').closest('.dsh-panel-workspace-tree-record').querySelector(':scope > .dsh-panel-workspace-tree-record-children')
    assert.equal(parentChildren.lastElementChild, add.parentElement, 'one Add is the final branch of the actual parent children container')
    await click(add, true)
    assert.equal(writes.length, 1); assert.deepEqual(Object.keys(writes[0]).sort(), ['part_order', 'parts'])
    const id = Object.keys(data.parts).find(key => !Object.hasOwn(original.parts, key))
    assert.equal(data.parts[id].owner, 'current'); assert.deepEqual(data.part_order, [...original.part_order, id])
    assert.equal(button('New part').getAttribute('aria-current'), 'page')
    for (const key of Object.keys(original.parts)) assert.deepEqual(data.parts[key], original.parts[key])
    assert.deepEqual(data.owners, original.owners)
    await show(true, true)
    const groups = nav().querySelectorAll('.dsh-panel-workspace-tree-subgroup')
    assert.equal(groups.length, 2, 'an empty second declared type still needs its distinct Add boundary')
    assert.deepEqual([...groups].map(group => group.querySelector('span').textContent), ['Parts', 'Notes'])
    assert.equal(button('New part').getAttribute('aria-current'), 'page', 'adding a type wrapper retains actual selection')
    assert.equal(writes.length, 1)
    await click(groups[0].querySelector('button'), true, true)
    assert.equal(button('Part A'), null); assert.ok(button('Add Note'), 'type disclosure remains independent')
    data = { ...data, parts: {}, part_order: [] }; await show(true)
    assert.equal(nav().querySelector('.dsh-panel-workspace-tree-subgroup'), null)
    assert.ok(button('Add Part'), 'empty single type keeps its context Add without an empty group')
    await show(false)
    assert.equal(nav().querySelector('.dsh-panel-workspace-tree-add'), null)
  } finally { await React.act(async () => root.unmount()) }
})

test.after(() => dom.window.close())
