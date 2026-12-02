/** Shared menu/confirmation interaction. Native canvas/browser/Host checks are separate. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
const { register } = await import('tsx/esm/api'); register()
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://panel.test/', pretendToBeVisual: true })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'Node', 'Event', 'MouseEvent', 'MutationObserver', 'getComputedStyle']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(dom.window.HTMLDialogElement.prototype, 'showModal', { value() { this.setAttribute('open', '') } })
Object.defineProperty(dom.window.HTMLDialogElement.prototype, 'close', { value() { this.removeAttribute('open') } })
const React = await import('react'), { createRoot } = await import('react-dom/client')
const { PanelWorkspaceTreeRecord, PanelHierarchyDeleteConfirmation } = await import('../src/panel-workspace.tsx')
const { PanelLocaleContext } = await import('../src/panel-i18n.tsx')
const key = (element, name, props = {}) => element.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...props }))

async function mount(node) {
  const element = document.getElementById('root'), root = createRoot(element)
  await React.act(() => root.render(React.createElement(PanelLocaleContext.Provider, { value: 'en-US' }, node)))
  return { element, close: () => React.act(() => root.unmount()) }
}

test('right click and Shift+F10 reach the same first-child action without selecting or mutating a record', async () => {
  const events = []
  const f = await mount(React.createElement(PanelWorkspaceTreeRecord, { label: 'Independent board', ariaLabel: 'Independent board', reserveToggle: true,
    onSelect: () => events.push('select'), contextActions: [
      { id: 'sibling', label: 'New sibling', onSelect: () => events.push('sibling') },
      { id: 'child', label: 'New child', onSelect: () => events.push('child') },
    ] }))
  try {
    const trigger = f.element.querySelector('.dsh-panel-workspace-tree-item')
    assert.equal(f.element.querySelector('.dsh-panel-workspace-tree-record-toggle'), null, 'a first child does not require a fake disclosure')
    await React.act(() => trigger.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 })))
    const menu = document.querySelector('[role=menu]')
    assert.ok(menu && !f.element.contains(menu), 'the shared popup escapes the sidebar scroll clipping')
    assert.deepEqual(events, [])
    assert.equal(document.activeElement.textContent, 'New sibling')
    await React.act(() => key(menu, 'ArrowDown'))
    assert.equal(document.activeElement.textContent, 'New child')
    await React.act(() => document.activeElement.click())
    assert.deepEqual(events, ['child'])
    assert.equal(document.querySelector('[role=menu]'), null)
    await React.act(() => key(trigger, 'F10', { shiftKey: true }))
    assert.ok(document.querySelector('[role=menu]'))
    await React.act(() => key(document.activeElement, 'Escape'))
    assert.equal(document.querySelector('[role=menu]'), null)
    assert.equal(document.activeElement, trigger)
    assert.deepEqual(events, ['child'], 'canceling does not create another record')
    await React.act(() => key(trigger, 'F10', { shiftKey: true }))
    await React.act(() => window.dispatchEvent(new window.Event('resize')))
    assert.equal(document.querySelector('[role=menu]'), null, 'viewport changes close the popup without treating Window as a DOM Node')
  } finally { await f.close() }
})

test('readonly tree records expose no creation menu and retain ordinary selection', async () => {
  let selected = false
  const f = await mount(React.createElement(PanelWorkspaceTreeRecord, { label: 'Readonly', onSelect: () => { selected = true } }))
  try {
    const trigger = f.element.querySelector('button')
    assert.equal(trigger.hasAttribute('aria-haspopup'), false)
    await React.act(() => key(trigger, 'F10', { shiftKey: true }))
    assert.equal(document.querySelector('[role=menu]'), null)
    await React.act(() => trigger.click()); assert.equal(selected, true)
  } finally { await f.close() }
})

for (const [label, result] of [['Cancel', 'cancel'], ['Delete only this item', false], ['Delete with children', true]]) {
  test(`parent deletion requires the distinct ${label} choice`, async () => {
    const events = []
    const f = await mount(React.createElement(PanelHierarchyDeleteConfirmation, { item: 'Parent board', descendants: 3,
      onCancel: () => events.push('cancel'), onDelete: mode => events.push(mode) }))
    try {
      assert.ok(f.element.querySelector('dialog[open]'))
      assert.ok(f.element.textContent.includes('3 descendants'))
      assert.equal(document.activeElement.textContent, 'Cancel', 'confirmation never defaults to deleting the subtree')
      assert.deepEqual(events, [])
      await React.act(() => [...f.element.querySelectorAll('button')].find(button => button.textContent === label).click())
      assert.deepEqual(events, [result])
    } finally { await f.close() }
  })
}

test('the shared organization tree uses one creation capability for context and collection-tail actions', async () => {
  const { renderNode } = await import('../src/interpreter.ts')
  const { applyPanelUpdatesToDraft } = await import('../src/record-state.ts')
  let current, setAllowed, setReadonly
  const base = { version: 1, panel_kind: 'evidence_workbook', sections: [{ id: 'boards', title: 'Boards', item_name: 'Board', order: 'board_order', create: { id_field: 'id', id_prefix: 'BOARD', defaults: { title: 'New board' } } }], fields: [
    { key: 'title', label: 'Title', control: 'text', applies_to: ['boards'] },
    { key: 'parent', control: 'record_select', options_from_section: 'boards', hidden: true, applies_to: ['boards'] },
  ] }
  const node = { component: 'record_workspace', id: 'boards', sources: ['boards'], navigation_hierarchy: { field: 'parent', root_source: 'boards', child_source: 'boards' }, children: [{ component: 'record_inspector', id: 'detail' }] }
  function Harness() {
    const [data, setData] = React.useState({ boards: { root: { title: 'Parent' }, child: { title: 'Child', parent: 'root' }, leaf: { title: 'Leaf' } }, board_order: ['root', 'child', 'leaf'] })
    const [allowed, allow] = React.useState(true), [readonly, read] = React.useState(false)
    current = data; setAllowed = allow; setReadonly = read
    return renderNode(node, { ...base, sections: [{ ...base.sections[0], add_mode: allowed ? 'default' : 'none' }] }, data, {
      locale: 'en-US', editable: !readonly, onPanelUpdate: next => setData(value => applyPanelUpdatesToDraft(value, next)), onEdit: () => {},
    })
  }
  const f = await mount(React.createElement(Harness))
  try {
    const nav = () => f.element.querySelector('nav')
    const label = name => [...nav().querySelectorAll('.dsh-panel-workspace-tree-item')].find(e => e.textContent === name)
    const branch = name => label(name).closest('.dsh-panel-workspace-tree-record')
    assert.equal(branch('Leaf').querySelector('.dsh-panel-workspace-tree-record-toggle'), null, 'no first-child placeholder disclosure')
    assert.equal(branch('Child').querySelector('.dsh-panel-workspace-tree-record-toggle'), null)
    assert.ok(branch('Parent').querySelector('.dsh-panel-workspace-tree-add'), 'existing expanded child collection keeps its tail Add')
    await React.act(() => label('Child').click())
    assert.ok(label('Child'), 'selecting a child preserves its visible ancestor path')
    await React.act(() => key(label('Leaf'), 'F10', { shiftKey: true }))
    await React.act(() => [...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent === 'New child').click())
    const created = Object.keys(current.boards).find(id => !['root', 'child', 'leaf'].includes(id))
    assert.equal(current.boards[created].parent, 'leaf')
    assert.ok(branch('Leaf').querySelector('.dsh-panel-workspace-tree-record-toggle'))
    const tail = branch('Leaf').querySelector('.dsh-panel-workspace-tree-add')
    assert.ok(tail)
    await React.act(() => tail.click())
    assert.equal(Object.values(current.boards).filter(row => row.parent === 'leaf').length, 2, 'tail Add uses this exact parent')
    await React.act(() => setAllowed(false))
    assert.equal(nav().querySelector('.dsh-panel-workspace-tree-add'), null)
    await React.act(() => key(label('Leaf'), 'F10', { shiftKey: true }))
    assert.equal(document.querySelector('[role=menu]'), null, 'creation disabled independently from editing')
    assert.ok(f.element.querySelector('input:not(:disabled)'), 'ordinary fields still editable')
    await React.act(() => setAllowed(true))
    await React.act(() => setReadonly(true))
    assert.equal(nav().querySelector('.dsh-panel-workspace-tree-add'), null)
    const parentToggle = branch('Parent').querySelector('.dsh-panel-workspace-tree-record-toggle')
    if (parentToggle.getAttribute('aria-expanded') !== 'true') await React.act(() => parentToggle.click())
    assert.equal(branch('Child').querySelector('.dsh-panel-workspace-tree-record-toggle'), null, 'readonly leaf stays a leaf')
  } finally { await f.close() }
})
