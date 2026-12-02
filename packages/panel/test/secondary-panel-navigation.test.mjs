import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { panelNavigation, panelPresentation } from '../src/client/native-panel-registry.ts'
import { resetPanelStore, syncProjection, panelStore, editDraft, selectTab, isDirty, revertAll } from '../src/client/store.ts'

const registry = { get: () => undefined }
const bundle = (title, navigation, order = 0) => ({ state: { title }, skillManifest: {
  order, presentation: { mode: 'declarative', ...(navigation ? { navigation } : {}) },
} })
const sync = (design, activity) => syncProjection(design, true, registry, activity)

test('secondary loading keeps complete owners and drafts without implicit focus theft', () => {
  resetPanelStore('secondary-owners')
  const main = bundle('Main', undefined, 1), auxiliary = bundle('Inventory', 'secondary', 0)
  sync({ auxiliary, main })
  assert.deepEqual(panelStore.getSnapshot().skills, ['auxiliary', 'main'], 'owner ordering is unchanged')
  assert.equal(panelStore.getSnapshot().active, 'main')
  editDraft('auxiliary', { title: 'Pending inventory review' })
  assert.equal(isDirty('auxiliary', registry), true)
  const before = panelStore.getSnapshot().draftBases.auxiliary
  sync({ main, auxiliary: bundle('Concurrent published inventory', 'secondary') })
  assert.equal(panelStore.getSnapshot().drafts.auxiliary.title, 'Pending inventory review')
  assert.equal(panelStore.getSnapshot().draftBases.auxiliary, before, 'normal owner conflict baseline remains')
  assert.equal(panelStore.getSnapshot().unread.auxiliary, true)
  selectTab('auxiliary')
  assert.equal(panelStore.getSnapshot().active, 'auxiliary')
  assert.equal(panelStore.getSnapshot().unread.auxiliary, undefined)
  selectTab('main')
  assert.equal(panelStore.getSnapshot().drafts.auxiliary.title, 'Pending inventory review')
  const third = bundle('Later audit', 'secondary')
  sync({ main, auxiliary, third })
  assert.equal(panelStore.getSnapshot().active, 'main', 'a fresh auxiliary owner alone does not navigate')
  assert.ok(panelStore.getSnapshot().drafts.third)
  revertAll()
  assert.equal(isDirty('auxiliary', registry), false, 'ordinary Cancel covers auxiliary owners')
  resetPanelStore()
})

test('explicit existing activity, primary focus and loaded-owner recovery remain reachable', () => {
  resetPanelStore('secondary-focus')
  const main = bundle('Main'), audit = bundle('Audit', 'secondary')
  sync({ main })
  sync({ main, audit }, 'audit')
  assert.equal(panelStore.getSnapshot().active, 'audit', 'explicit fresh activity still selects the true owner')
  const next = bundle('New primary')
  sync({ main, audit, next })
  assert.equal(panelStore.getSnapshot().active, 'next', 'unopted primary behavior is unchanged')
  sync({ audit })
  assert.equal(panelStore.getSnapshot().active, 'audit', 'removed primary falls back to the available owner')
  resetPanelStore('only-secondary')
  sync({ audit })
  assert.equal(panelStore.getSnapshot().active, 'audit')
  sync({ audit, second: bundle('Second audit', 'secondary') })
  assert.equal(panelStore.getSnapshot().active, 'audit')
  selectTab('second')
  assert.equal(panelStore.getSnapshot().active, 'second')
  resetPanelStore()
})

test('role is presentation metadata; invalid values diagnose rather than hiding an owner', () => {
  for (const mode of ['declarative', 'native', 'auto']) {
    assert.equal(panelNavigation({ presentation: { mode, navigation: 'secondary' } }), 'secondary')
    assert.equal(panelNavigation({ presentation: { mode } }), 'primary')
  }
  assert.deepEqual(panelPresentation({ presentation: { mode: 'none', navigation: 'secondary' } }), { mode: 'none' })
  const invalid = bundle('Invalid role'); invalid.skillManifest.presentation.navigation = 'hidden'
  assert.equal(panelPresentation(invalid.skillManifest).mode, 'invalid')
  assert.equal(panelNavigation(invalid.skillManifest), 'primary')
  resetPanelStore(); sync({ invalid })
  assert.deepEqual(panelStore.getSnapshot().skills, ['invalid'])
  resetPanelStore()
})

const dom = new JSDOM('<div id="root"></div>', { url: 'https://panel.test/', pretendToBeVisual: true })
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node']) globalThis[key] = dom.window[key]
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react'); globalThis.React = React
const { createRoot } = await import('react-dom/client')
const { DesignTabsBar } = await import('../src/client/ported/design/DesignTabsBar.tsx')
after(() => dom.window.close())

test('All panels exposes on-demand owners without overflow, preserves badges and returns to primary', async t => {
  const container = document.getElementById('root'), root = createRoot(container)
  t.after(async () => React.act(async () => root.unmount()))
  let select, value = 'main', secondary = false
  const render = () => root.render(React.createElement(DesignTabsBar, {
    value, addDisabled: true, onAddPanel: () => assert.fail('read-only must not add'),
    onChange: next => { value = next; select = next; render() },
    options: [{ value: 'main', label: 'Main' }, ...(secondary ? [
      { value: 'inventory', label: 'Inventory', secondary: true, badge: true },
      { value: 'history', label: 'History', secondary: true, unread: true },
    ] : [])],
  }))
  const click = async selector => { const el = container.querySelector(selector); assert.ok(el, selector); await React.act(async () => el.click()) }
  await React.act(render)
  assert.equal(container.querySelector('[data-testid="chat-design-tabs-overflow"]'), null, 'default no-overflow behavior is retained')
  secondary = true; await React.act(render)
  assert.equal(container.querySelector('[data-testid="chat-design-tab-inventory"]'), null)
  assert.ok(container.querySelector('[data-testid="chat-design-tabs-add"]').disabled)
  await click('[data-testid="chat-design-tabs-overflow"]')
  assert.equal(container.querySelectorAll('[role="menuitem"]').length, 3)
  assert.ok(container.querySelector('[data-testid="chat-design-tabs-overflow-item-inventory"] .rounded-full'), 'target dirty badge stays discoverable')
  assert.match(container.querySelector('[data-testid="chat-design-tabs-overflow-item-history"]').textContent, /new/)
  const menu = container.querySelector('[role="menu"]')
  await React.act(async () => menu.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true })))
  assert.equal(document.activeElement.dataset.testid, 'chat-design-tabs-overflow-item-history')
  await React.act(async () => menu.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(container.querySelector('[role="menu"]'), null)
  assert.equal(document.activeElement.dataset.testid, 'chat-design-tabs-overflow')
  await click('[data-testid="chat-design-tabs-overflow"]')
  await click('[data-testid="chat-design-tabs-overflow-item-inventory"]')
  assert.equal(select, 'inventory')
  assert.equal(container.querySelector('[data-testid="chat-design-tab-inventory"]').getAttribute('aria-pressed'), 'true')
  await click('[data-testid="chat-design-tab-main"]')
  assert.equal(container.querySelector('[data-testid="chat-design-tab-inventory"]'), null)
  assert.equal(container.querySelectorAll('.dsh-design-tab').length, 1)
  await click('[data-testid="chat-design-tabs-overflow"]')
  secondary = false; await React.act(render)
  assert.equal(container.querySelector('[role="menu"]'), null)
  assert.equal(container.querySelector('[data-testid="chat-design-tabs-overflow"]'), null)
  assert.equal(document.activeElement.dataset.testid, 'chat-design-tab-main')
})
