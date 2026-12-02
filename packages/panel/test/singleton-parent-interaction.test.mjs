import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { contextManifest, contextData } from './fixtures/singleton-parent.mjs'
import { validatePanelManifest } from '../../core/src/panel-dsl.ts'
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://panel.test/' })
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'HTMLFormElement', 'HTMLInputElement', 'HTMLSelectElement', 'MutationObserver', 'CustomEvent', 'DocumentFragment', 'getComputedStyle']) globalThis[key] = dom.window[key]
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = clearTimeout
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react'); globalThis.React = React
const { createRoot } = await import('react-dom/client')
const { renderManifest, applyPanelUpdatesToDraft } = await import('../src/interpreter.ts')

async function harness(t) {
  const root = createRoot(document.getElementById('root'))
  const h = { manifest: contextManifest(), data: contextData(), editable: true, updates: [] }
  h.show = () => React.act(async () => root.render(renderManifest(h.manifest, h.data, {
    editable: h.editable, locale: 'en-US', beforeNavigate: navigate => { void Promise.resolve().then(navigate) }, onPanelUpdate: changes => {
      h.updates.push(structuredClone(changes)); h.data = applyPanelUpdatesToDraft(h.data, changes)
    },
  })))
  h.click = async element => { assert.ok(element); await React.act(async () => element.click()); await h.show() }
  h.type = async (element, value) => {
    assert.ok(element)
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(element, value)
      element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    }); await h.show()
  }
  h.nav = () => document.querySelector('nav')
  h.item = title => [...h.nav().querySelectorAll('button')].find(button => button.getAttribute('aria-label') === title)
  h.overview = () => document.querySelector('[data-parent-overview]')
  h.add = () => h.nav().querySelector('.dsh-panel-workspace-tree-add')
  t.after(async () => { await React.act(async () => root.unmount()) })
  await h.show()
  return h
}

test('header overview uses one canonical inspector and idempotently returns to the unsaved child', async t => {
  const h = await harness(t), original = structuredClone(h.data)
  assert.equal(h.item('Real project'), undefined, 'fixed parent does not occupy a tree row')
  const labels = [...h.nav().querySelectorAll('.dsh-panel-workspace-tree-item')].map(x => x.textContent)
  assert.deepEqual(labels.filter(x => ['Ten', 'Two', 'Extra'].includes(x)), ['Ten', 'Two', 'Extra'])
  assert.ok(labels.some(x => x.includes('Unlinked')), 'orphan remains selectable beside the valid compact branch')
  assert.equal(h.item('Ten').getAttribute('aria-current'), 'page')
  assert.ok(document.querySelector('.dsh-panel-header-meta').textContent.includes('Real project'))
  assert.equal(document.querySelectorAll('.dsh-record-inspector').length, 1)
  assert.equal(h.nav().querySelectorAll('.dsh-panel-workspace-tree-add').length, 1)
  assert.ok(h.nav().querySelector('.dsh-panel-workspace-tree-body').lastElementChild.contains(h.add()), 'Add belongs to the collection tail')
  await h.click(h.item('Two'))
  await h.type(document.querySelector('[data-field="body"] input'), 'Unsaved chapter change')
  await h.click(h.overview())
  assert.equal(document.querySelector('[data-testid="record-remove-actual"]'), null, 'none retains deletion protection')
  const purpose = document.querySelector('[data-field="purpose"] input')
  assert.equal(purpose.readOnly, false, 'none does not lock ordinary parent fields')
  await h.type(purpose, 'Unsaved overall goal')
  await h.click(h.overview())
  assert.ok(document.querySelector('.dsh-record-inspector-back').textContent.includes('Two'), 'repeated overview keeps original return target')
  await h.click(document.querySelector('.dsh-record-inspector-back'))
  assert.equal(h.item('Two').getAttribute('aria-current'), 'page')
  assert.equal(document.querySelector('[data-field="body"] input').value, 'Unsaved chapter change')
  assert.equal(h.data.owners.actual.purpose, 'Unsaved overall goal')
  assert.deepEqual(h.data.unrelated, original.unrelated)
  assert.deepEqual(h.data.items.orphan, original.items.orphan)
  await h.click(h.overview()); await h.click(h.item('Extra'))
  assert.equal(document.querySelector('.dsh-record-inspector-back'), null, 'ordinary sidebar selection clears explicit return context')
  const orphan = [...h.nav().querySelectorAll('button')].find(x => x.textContent.includes('Unlinked'))
  await h.click(orphan)
  assert.equal(document.querySelector('[data-field="body"] input').value, 'Keep this')
})

test('contextual Add resolves the current real parent and emits map/order once with scalar or array shape', async t => {
  const h = await harness(t)
  const before = structuredClone(h.data), count = h.updates.length
  await h.click(h.add())
  assert.equal(h.updates.length, count + 1)
  const created = Object.keys(h.data.items).find(id => !Object.hasOwn(before.items, id))
  assert.equal(h.data.items[created].owner, 'actual')
  assert.deepEqual(h.updates.at(-1).item_order, [...before.item_order, created])
  assert.deepEqual(Object.keys(h.updates.at(-1)).sort(), ['item_order', 'items'])
  for (const id of Object.keys(before.items)) assert.deepEqual(h.data.items[id], before.items[id])
  assert.equal(h.item('New chapter').getAttribute('aria-current'), 'page')
  h.data.owners = { replacement: { title: 'Current true parent', purpose: 'Different context' } }
  h.manifest.fields.find(field => field.key === 'owner').control = 'record_multi_select'
  await h.show()
  const priorIds = new Set(Object.keys(h.data.items)), previousWrites = h.updates.length
  await h.click(h.add())
  assert.equal(h.updates.length, previousWrites + 1)
  const next = Object.keys(h.data.items).find(id => !priorIds.has(id))
  assert.deepEqual(h.data.items[next].owner, ['replacement'], 'not selected child ID, stale parent ID or template')
  assert.equal(h.data.items[created].owner, 'actual', 'old child is not automatically rebound')
})

test('eligibility changes preserve selected draft, disclosure, workspace and scroll; legacy readonly roots remain', async t => {
  const h = await harness(t)
  h.manifest.sections[1].form.body[0] = { kind: 'group', title: 'Chapter detail', collapsible: true, default_open: false,
    items: [{ kind: 'field', field: 'body' }] }
  await h.show(); await h.click(h.item('Two'))
  const workspace = document.querySelector('.dsh-record-workspace'), sidebar = h.nav().querySelector('.dsh-panel-workspace-tree-body')
  sidebar.scrollTop = 37
  const details = document.querySelector('details')
  await React.act(async () => { details.open = true; details.dispatchEvent(new dom.window.Event('toggle')) })
  await h.type(document.querySelector('[data-field="body"] input'), 'Keep pending draft')
  h.data.owners.second = { title: 'Another root' }; await h.show()
  assert.ok(h.item('Real project')); assert.ok(h.item('Another root'))
  assert.equal(h.nav().querySelector('[role="status"]'), null, 'ordinary multiple real parents need no internal singleton-count explanation')
  assert.equal(document.querySelector('[data-field="body"] input').value, 'Keep pending draft')
  assert.ok(document.querySelector('details') === details); assert.equal(details.open, true)
  assert.ok(document.querySelector('.dsh-record-workspace') === workspace)
  delete h.data.owners.second; await h.show()
  assert.equal(h.item('Two').getAttribute('aria-current'), 'page')
  assert.equal(sidebar.scrollTop, 37)
  assert.equal(details.open, true)
  h.editable = false; await h.show()
  assert.equal(h.item('Real project'), undefined, 'permission toggle does not determine compact eligibility')
  assert.equal(h.add(), null); assert.ok(h.overview())
  delete h.manifest.ui.singleton_parent; await h.show()
  assert.ok(h.item('Real project'), 'ordinary readonly tree still has its meaningful real root')
  assert.equal(h.overview(), null)
})

test('multiple valid parent records are ordinary navigation; empty and malformed count fallbacks remain distinct', async t => {
  const h = await harness(t)
  h.data.owners.second = { title: 'Second real parent' }
  const multiple = structuredClone(h.data)
  await h.show()
  assert.equal(h.nav().querySelector('[role="status"]'), null)
  assert.ok(h.item('Real project')); assert.ok(h.item('Second real parent'))
  assert.ok([...h.nav().querySelectorAll('button')].some(button => button.textContent.includes('Unlinked')), 'orphan recovery is not hidden with the count banner')
  assert.deepEqual(h.data, multiple); assert.equal(h.updates.length, 0)
  h.editable = false; await h.show()
  assert.equal(h.nav().querySelector('[role="status"]'), null, 'readonly does not make normal multiplicity exceptional')
  assert.ok(h.item('Real project')); assert.ok(h.item('Second real parent'))
  h.data.owners = {}; await h.show()
  assert.ok(h.nav().querySelector('[role="status"]'), 'missing configured parents are not silently treated as normal multiple roots')
  h.data.owners = { actual: { title: 'Real project' }, malformed: null }; await h.show()
  assert.ok(h.nav().querySelector('[role="status"]'), 'a malformed map is not hidden by the multiple-parent presentation rule')
  assert.equal(h.data.owners.malformed, null); assert.equal(h.updates.length, 0)
})

test('empty child collection opens parent overview and creates its first child; per-collection none hides Add', async t => {
  const h = await harness(t)
  h.data.items = {}; h.data.item_order = []; await h.show()
  assert.ok(document.querySelector('[data-field="purpose"] input'))
  assert.ok(h.add()); await h.click(h.add())
  assert.equal(Object.values(h.data.items)[0].owner, 'actual')
  h.manifest.sections[1].add_mode = 'none'; await h.show()
  assert.equal(h.add(), null)
})


test('overview never retains a return action for a removed child scope', async t => {
  const h = await harness(t)
  await h.click(h.item('Two')); await h.click(h.overview())
  assert.ok(document.querySelector('.dsh-record-inspector-back'))
  h.manifest.sections.push({ ...h.manifest.sections[1], id: 'alternate' })
  for (const field of h.manifest.fields) if (field.applies_to.includes('items')) field.applies_to.push('alternate')
  h.manifest.ui.sources = ['owners', 'alternate']
  h.manifest.ui.singleton_parent.children = [{ section: 'alternate', reference: 'owner' }]
  h.data.alternate = {}; await h.show()
  assert.equal(document.querySelector('.dsh-record-inspector-back'), null)
  assert.equal(h.data.items['2'].body, 'Second', 'scope changes never delete the old child')
})

test('nested same-record fields and multiple child collections each keep one ordered atomic Add', async t => {
  const h = await harness(t), original = structuredClone(h.data)
  Object.assign(h.manifest.sections[0], { records_path: 'store.owners' })
  Object.assign(h.manifest.sections[1], { records_path: 'store.items', fields_path: 'details', order: 'store.order' })
  delete h.manifest.sections[1].form.header
  h.manifest.sections[1].create = { defaults: { body: 'New nested body' } }
  h.manifest.sections.push({ id: 'itemRoot', title: 'Chapter', records_path: 'store.items', add_mode: 'none',
    create: { id_field: 'id', defaults: { title: 'New nested chapter', retained: 'root default' } },
    form: { header: { variant: 'detail', title: { field: 'title', editable: true } } } })
  h.manifest.fields.find(field => field.key === 'title').applies_to = ['owners', 'itemRoot', 'notes']
  h.manifest.sections.push({ id: 'notes', title: 'Notes', navigation: 'contextual', add_mode: 'context', order: 'note_order',
    create: { defaults: { title: 'New note' } }, form: { header: { title: { field: 'title', editable: true } } } })
  h.manifest.fields.find(field => field.key === 'owner').applies_to.push('notes')
  h.manifest.ui.sources = ['owners', 'items', 'notes']
  h.manifest.ui.children[0].sources = ['owners', 'itemRoot', 'items', 'notes']
  h.manifest.ui.singleton_parent.children = [{ section: 'notes', reference: 'owner' }, { section: 'items', reference: 'owner' }]
  h.data = { store: { owners: original.owners, items: Object.fromEntries(Object.entries(original.items).map(([id, value]) =>
    [id, { id, title: value.title, details: { body: value.body, owner: value.owner } }])), order: original.item_order },
    notes: {}, note_order: [], unrelated: original.unrelated }
  await h.show()
  const adds = [...h.nav().querySelectorAll('.dsh-panel-workspace-tree-add')]
  assert.deepEqual(adds.map(button => button.textContent), ['＋Add Chapter', '＋Add Notes'], 'workspace source order wins over binding declaration order')
  assert.ok(adds.every(button => button.parentElement === button.parentElement.parentElement.lastElementChild), 'one action at each collection tail')
  const priorIds = new Set(Object.keys(h.data.store.items)), beforeWrites = h.updates.length
  await h.click(adds[0])
  const id = Object.keys(h.data.store.items).find(id => !priorIds.has(id))
  assert.equal(h.updates.length, beforeWrites + 1)
  assert.deepEqual(h.updates.at(-1)['store.order'], ['10', '2', id])
  assert.deepEqual(h.data.store.items[id], { id, title: 'New nested chapter', retained: 'root default', details: { body: 'New nested body', owner: 'actual' } })
  assert.equal(h.data.store.items['2'].details.body, 'Second')
  const notesAdd = [...h.nav().querySelectorAll('.dsh-panel-workspace-tree-add')][1]
  await h.click(notesAdd)
  assert.equal(Object.values(h.data.notes)[0].owner, 'actual')
  assert.equal(h.data.note_order.length, 1)
})

for (const reader of ['cards', 'math']) test(`${reader} detail keeps the ordinary selectable real parent instead of an unreachable overview`, async t => {
  const h = await harness(t)
  if (reader === 'cards') {
    h.manifest.fields.push({ key: 'summary', label: 'Summary', control: 'text', applies_to: ['owners', 'items'] })
    h.manifest.ui.children[0] = { component: 'record_inspector', id: 'cards', sources: ['owners', 'items'],
      record_cards: { label: 'title', description: 'summary', details_title: 'Details' } }
  } else {
    h.manifest.fields.push({ key: 'statements', control: 'rows', applies_to: ['items'], columns: [
      { key: 'formula', label: 'Formula', control: 'text' }, { key: 'meaning', label: 'Meaning', control: 'text' },
    ] })
    h.manifest.ui.children[0] = { component: 'math_document', id: 'math', source: 'items', math: {
      heading: 'title', statements: { field: 'statements', formula: 'formula', meaning: 'meaning' },
    } }
  }
  assert.deepEqual(validatePanelManifest(h.manifest), [])
  await h.show()
  assert.ok(h.item('Real project'))
  assert.equal(h.overview(), null)
  await h.click(h.item('Real project'))
  assert.equal(h.item('Real project').getAttribute('aria-current'), 'page')
  assert.ok(document.querySelector('[data-record="actual"]'))
})

test('nested scoped board keeps the real parent row when filtering two canonical parents down to one', async t => {
  const h = await harness(t), workspace = h.manifest.ui
  delete h.manifest.sections[1].order
  h.manifest.sections.push({ id: 'boards', title: 'Boards' })
  h.manifest.fields.find(field => field.key === 'title').applies_to.push('boards')
  h.manifest.fields.push({ key: 'description', label: 'Description', control: 'text', applies_to: ['boards'] },
    { key: 'board', label: 'Board', control: 'record_select', options_from_section: 'boards', readonly: true, hidden: true, applies_to: ['owners', 'items'] })
  h.manifest.ui = { component: 'record_board', id: 'scoped', source: 'boards',
    board: { label: 'title', description: 'description', detail_presentation: 'cover',
      detail_sources: [{ section: 'owners', reference: 'board' }, { section: 'items', reference: 'board' }] }, children: [workspace] }
  h.data = { boards: { a: { title: 'Board A', description: 'Scope A' }, b: { title: 'Board B', description: 'Scope B' } },
    owners: { first: { title: 'First real parent', purpose: 'Editable in A', board: 'a' }, second: { title: 'Second real parent', purpose: 'Retained outside A', board: 'b' } },
    items: { one: { title: 'First scoped child', body: 'Child in A', owner: 'first', board: 'a' }, two: { title: 'Second scoped child', body: 'Retained outside A', owner: 'second', board: 'b' } } }
  assert.deepEqual(validatePanelManifest(h.manifest), [], 'regression uses a legal nested scoped declaration')
  const second = structuredClone(h.data.owners.second), hiddenChild = structuredClone(h.data.items.two)
  await h.show()
  await h.click(document.querySelector('[data-board-record="a"] .dsh-record-board-open-details'))
  const nested = document.querySelector('.dsh-board-detail-workspace .dsh-record-workspace')
  assert.ok(nested)
  const buttons = [...nested.querySelectorAll('nav button')]
  const parent = buttons.find(button => button.getAttribute('aria-label') === 'First real parent')
  assert.ok(parent, 'filtered count=1 must not hide the real parent row')
  assert.ok(!buttons.some(button => button.getAttribute('aria-label') === 'Second real parent'), 'fallback does not broaden board read scope')
  assert.equal(nested.querySelector('[data-parent-overview]'), null)
  assert.ok(nested.querySelector('nav [role="status"]'))
  await h.click(parent)
  await h.type(nested.querySelector('[data-field="purpose"] input'), 'Scoped parent edit')
  assert.equal(h.data.owners.first.purpose, 'Scoped parent edit')
  assert.equal(h.data.owners.first.board, 'a')
  assert.deepEqual(h.data.owners.second, second, 'existing scope merge preserves hidden parent')
  assert.deepEqual(h.data.items.two, hiddenChild, 'hidden child is not rewritten or reparented')
})
