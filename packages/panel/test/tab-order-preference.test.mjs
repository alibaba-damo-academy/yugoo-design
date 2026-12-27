/** Local UI ordering survives store reloads without becoming design content. */
import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const values = new Map(), writes = []
globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); writes.push([key, value]) } }
const { NativePanelRegistry } = await import('../src/client/native-panel-registry.ts')
const { Context } = await import('@deepseek-ai/cordis')
const registry = new NativePanelRegistry(new Context())
const projection = (extra = {}) => ({ a: { state: { title: 'A user-owned design' }, skillManifest: { order: 1, presentation: { mode: 'declarative' } } }, b: { state: {}, skillManifest: { order: 2, presentation: { mode: 'declarative' } } }, c: { state: {}, skillManifest: { order: 3, presentation: { mode: 'declarative' } } }, ...extra })

test('tab drag preference survives a fresh store module and appends newly available Panels', async () => {
  const first = await import('../src/client/store.ts?tab-order-first')
  first.resetPanelStore('preference-project'); first.syncProjection(projection(), true, registry)
  first.moveTab('c', 'a', false)
  assert.deepEqual(first.panelStore.getSnapshot().skills, ['c', 'a', 'b'])
  assert.equal(first.hasPendingChanges(registry), false)
  assert.deepEqual(JSON.parse(values.get('dsh-design-tab-order-v1:preference-project')), ['c', 'a', 'b'])
  const reopened = await import('../src/client/store.ts?tab-order-reopened')
  reopened.resetPanelStore('preference-project'); reopened.syncProjection(projection({ d: { state: {}, skillManifest: { order: 0, presentation: { mode: 'declarative' } } } }), true, registry)
  assert.deepEqual(reopened.panelStore.getSnapshot().skills, ['c', 'a', 'b', 'd'])
  assert.equal(reopened.hasPendingChanges(registry), false)
  assert.deepEqual(reopened.panelStore.getSnapshot().originals.a, { title: 'A user-owned design' })
  assert.ok(writes.filter(([key]) => key.startsWith('dsh-design-tab-order')).every(([, value]) => !value.includes('user-owned')))
})

test('tab ordering is scoped to the project and invalid stored preferences do not hide Panels', async () => {
  const store = await import('../src/client/store.ts?tab-order-projects')
  store.resetPanelStore('another-project'); store.syncProjection(projection(), true, registry)
  assert.deepEqual(store.panelStore.getSnapshot().skills, ['a', 'b', 'c'])
  values.set('dsh-design-tab-order-v1:invalid-order', '{broken')
  store.resetPanelStore('invalid-order'); store.syncProjection(projection(), true, registry)
  assert.deepEqual(store.panelStore.getSnapshot().skills, ['a', 'b', 'c'])
})

test('unavailable browser storage retains ordinary editing and current-session ordering', async () => {
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem() { throw Error('unavailable') }, setItem() { throw Error('unavailable') } }
  try {
    const store = await import('../src/client/store.ts?tab-order-unavailable')
    store.resetPanelStore('memory-project'); store.syncProjection(projection(), true, registry)
    store.moveTab('b', 'a', false)
    assert.deepEqual(store.panelStore.getSnapshot().skills, ['b', 'a', 'c'])
    store.editDraft('a', { title: 'Edited' }); assert.equal(store.isDirty('a', registry), true)
    store.revertAll(); assert.equal(store.isDirty('a', registry), false)
    assert.deepEqual(store.panelStore.getSnapshot().skills, ['b', 'a', 'c'])
  } finally { globalThis.localStorage = previous }
})
