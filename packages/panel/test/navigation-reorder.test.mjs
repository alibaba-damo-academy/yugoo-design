import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const { register } = await import('tsx/esm/api'); register()
const { JSDOM } = await import('jsdom')
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://panel.test/', pretendToBeVisual: true })
for (const key of ['window','document','HTMLElement','Element','Node','Event','MouseEvent','MutationObserver','getComputedStyle']) {
  if (globalThis[key] === undefined) globalThis[key] = dom.window[key]
}
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
globalThis.localStorage = dom.window.localStorage
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { loadDesignBundle } = await import('../../core/src/kit-loader.ts')
const { localizePanelManifest } = await import('../../core/src/panel-i18n.ts')
const { renderManifest } = await import('../src/interpreter.ts')
const { applyDesignEditToDraft, applyPanelUpdatesToDraft } = await import('../src/record-state.ts')
const { reorderNavigationSiblings, sectionNavigationReorder } = await import('../src/navigation-reorder.tsx')
const { createNavigationOrderPreferences, preferredNavigationIds } = await import('../src/navigation-order.ts')
const { createPanelComponentExample } = await import('../src/component-examples.ts')
const { parsePanelManifest } = await import('../../core/src/panel-dsl.ts')
const fs = { readText: async path => { try { return await readFile(path, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error } },
  listDir: readdir, realPath: realpath, isDirectory: async path => (await stat(path)).isDirectory() }
const bundle = await loadDesignBundle(fs, { rootDir: fileURLToPath(new URL('../../skills-web-app/bundles/smart_questions/', import.meta.url)), sourceId: 'navigation-reorder-test' })
const manifest = localizePanelManifest(bundle.skill.metadata.panelManifest, 'en-US')
const input = (element, value) => {
  const prototype = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
  element.dispatchEvent(new window.Event('input', { bubbles: true }))
}
const key = (element, name) => element.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, altKey: true, bubbles: true, cancelable: true }))
function fixture() {
  return { round_order: ['2', '1', '0', '99'], rounds: {
    '0': { title: 'Foundation', description: 'Original context' },
    '1': { title: 'Decisions', description: '' },
    '2': { title: 'Latest', description: '' },
    '99': { title: 'Isolated metadata', description: 'Never becomes an interview' },
  }, questions: {
    a: { prompt: 'Earlier question', kind: 'text', answer: 'Earlier answer', round: 0 },
    b: { prompt: 'Second question', kind: 'text', answer: '', round: 1 },
    c: { prompt: 'Current question', kind: 'text', answer: '', round: 2 },
  } }
}
async function mount(initial, configuration = manifest, editable = true) {
  const element = document.getElementById('root'), root = createRoot(element)
  let draft = structuredClone(initial), saved = structuredClone(initial)
  const writes = []
  const show = () => root.render(renderManifest(configuration, draft, { locale: 'en-US', editable,
    onEdit(edit) { writes.push(edit); draft = applyDesignEditToDraft(draft, configuration, edit); show() },
    onPanelUpdate(updates) { writes.push(updates); draft = applyPanelUpdatesToDraft(draft, updates); show() },
  }))
  await React.act(show)
  return { element, writes, data: () => draft,
    save: async () => React.act(() => { saved = structuredClone(draft); show() }),
    cancel: async () => React.act(() => { draft = structuredClone(saved); show() }),
    replace: async value => React.act(() => { draft = structuredClone(value); show() }),
    close: () => React.act(() => root.unmount()),
  }
}
const nav = (element, label) => [...element.querySelectorAll('nav button')].find(button =>
  button.getAttribute('aria-label') === label || button.querySelector('.dsh-panel-workspace-nav-label')?.textContent === label)
function transfer() {
  const values = new Map()
  return { effectAllowed: '', dropEffect: '', setData: (type, value) => values.set(type, value), getData: type => values.get(type) ?? '' }
}
function drag(element, type, dataTransfer, clientY = 39) {
  element.getBoundingClientRect = () => ({ top: 0, height: 40 })
  const event = new window.Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, { dataTransfer: { value: dataTransfer }, clientY: { value: clientY } })
  element.dispatchEvent(event)
  return event
}

test('the order transaction preserves unseen entries and refuses non-siblings', () => {
  assert.deepEqual(reorderNavigationSiblings(['parent','a','unseen','b'], ['a','b'], 'b','a','before'), ['parent','b','a','unseen'])
  assert.equal(reorderNavigationSiblings(['a','b'], ['a'], 'a','b','after'), undefined)
  assert.deepEqual(reorderNavigationSiblings(['a'], ['a','new'], 'new','a','before'), ['new','a'])
})

test('QA keyboard order and title edits keep the selected live editor, canonical identity and cancel/save baseline', async () => {
  const source = fixture(), f = await mount(source)
  try {
    assert.equal(f.element.textContent.includes('Isolated metadata'), false)
    const editor = f.element.querySelector('[data-question-id="c"] textarea')
    await React.act(() => input(editor, 'Unsaved current answer'))
    await React.act(() => key(nav(f.element, 'Latest'), 'ArrowDown'))
    assert.deepEqual(f.data().round_order, source.round_order)
    assert.deepEqual([...f.element.querySelectorAll('nav .dsh-panel-workspace-nav-label')].map(el => el.textContent).filter(value => ['Latest','Decisions'].includes(value)), ['Decisions','Latest'])
    assert.equal(f.element.querySelector('[data-question-id="c"] textarea'), editor)
    assert.equal(editor.value, 'Unsaved current answer')
    const title = f.element.querySelector('[data-panel-title=editable]')
    await React.act(() => input(title, 'My topic name'))
    assert.equal(f.data().rounds['2'].title, 'My topic name')
    assert.equal(f.data().questions.c.prompt, source.questions.c.prompt)
    assert.equal(f.element.querySelector('[data-question-id="c"] textarea'), editor)
    await f.cancel()
    assert.deepEqual(f.data(), source)
    await React.act(() => input(f.element.querySelector('[data-panel-title=editable]'), 'Saved topic'))
    await f.save()
    await React.act(() => input(f.element.querySelector('[data-panel-title=editable]'), 'Cancelled rename'))
    await f.cancel()
    assert.equal(f.data().rounds['2'].title, 'Saved topic')
    assert.deepEqual(f.data().questions, source.questions)
  } finally { await f.close() }
})

test('tree drag moves only siblings; parent selection and disclosure are independent and invalid parents remain reachable', async () => {
  const source = fixture()
  source.rounds['1'].parent = '0'; source.rounds['2'].parent = '0'
  const f = await mount(source)
  try {
    const editor = f.element.querySelector('[data-question-id="c"] textarea')
    await React.act(() => input(editor, 'Keep during drag'))
    const from = nav(f.element, 'Latest').closest('.dsh-panel-navigation-reorder')
    const to = nav(f.element, 'Decisions').closest('.dsh-panel-navigation-reorder')
    const dt = transfer()
    await React.act(() => drag(from, 'dragstart', dt))
    let over
    await React.act(() => { over = drag(to, 'dragover', dt) })
    assert.equal(over.defaultPrevented, true)
    assert.equal(to.dataset.dropPosition, 'after')
    await React.act(() => drag(to, 'drop', dt))
    assert.deepEqual(f.data().round_order, source.round_order)
    assert.deepEqual([...f.element.querySelectorAll('nav .dsh-panel-workspace-nav-label')].map(el => el.textContent).filter(value => ['Latest','Decisions'].includes(value)), ['Decisions','Latest'])
    assert.equal(f.element.querySelector('[data-question-id="c"] textarea'), editor)
    assert.equal(editor.value, 'Keep during drag')
    assert.equal(f.data().rounds['2'].parent, '0')
    const before = structuredClone(f.data()), writes = f.writes.length
    await React.act(() => drag(nav(f.element, 'Latest').closest('.dsh-panel-navigation-reorder'), 'dragstart', dt))
    await React.act(() => drag(nav(f.element, 'Foundation'), 'drop', dt))
    await React.act(() => key(nav(f.element, 'Latest'), 'ArrowDown'))
    assert.equal(f.writes.length, writes, 'no cross-parent drop or out-of-range keyboard write')
    assert.deepEqual(f.data(), before)
    await React.act(() => nav(f.element, 'Foundation').click())
    assert.ok(f.element.querySelector('[data-question-id="a"]'))
    assert.equal(f.element.querySelector('[data-question-id="b"]'), null)
    const toggle = f.element.querySelector('[aria-expanded=true]')
    await React.act(() => toggle.click())
    assert.ok(f.element.querySelector('[data-question-id="a"]'))
    const broken = structuredClone(source)
    broken.rounds['0'].parent = '1'; broken.rounds['1'].parent = '0'; broken.rounds['2'].parent = 'missing'
    await f.replace(broken)
    for (const label of ['Foundation','Decisions','Latest']) assert.ok(nav(f.element, label), label)
    assert.match(f.element.querySelector('[role=alert]').textContent, /missing/)
    assert.match(f.element.querySelector('[role=alert]').textContent, /saved relationships are unchanged/)
    assert.doesNotMatch(f.element.querySelector('[role=alert]').textContent, /inheritance|before saving/i)
  } finally { await f.close() }
})

test('legacy metadata is seeded only for the renamed real group; missing order appends new real groups without changing current', async () => {
  const source = fixture(); delete source.rounds['2']; source.round_order = ['0','99']
  const f = await mount(source)
  try {
    assert.ok(f.element.querySelector('[data-question-id="c"] textarea'), 'current is chronological, not the first saved order entry')
    assert.ok(nav(f.element, 'Decisions'), 'real group omitted from order remains reachable')
    assert.equal(f.element.textContent.includes('Isolated metadata'), false)
    assert.equal(f.data().rounds['2'], undefined, 'reading never backfills metadata')
    await React.act(() => input(f.element.querySelector('[data-panel-title=editable]'), 'New title'))
    assert.deepEqual(f.data().rounds['2'], { description: '', title: 'New title' })
    for (const key of ['0','1','99']) assert.deepEqual(f.data().rounds[key], source.rounds[key])
    assert.deepEqual(f.data().questions, source.questions)
  } finally { await f.close() }
})

test('read-only navigation and a consumer without declared order expose no reorder writes', async () => {
  for (const mode of ['readonly', 'no-order', 'reorder-disabled']) {
    const config = structuredClone(manifest)
    const editable = mode !== 'readonly'
    if (mode === 'no-order') delete config.sections.find(section => section.id === 'rounds').order
    if (mode === 'reorder-disabled') config.sections.find(section => section.id === 'rounds').form = { reorder: false }
    const f = await mount(fixture(), config, editable)
    try {
      assert.equal(f.element.querySelector('[draggable=true]'), null)
      await React.act(() => key(nav(f.element, 'Latest'), 'ArrowDown'))
      assert.equal(f.writes.length, 0)
    } finally { await f.close() }
  }
})

test('the public record workspace keeps reading order after cancel without changing its canonical order', async () => {
  const example = createPanelComponentExample('record_workspace', 'en')
  const config = parsePanelManifest(example.panelYaml)
  const f = await mount(example.sample, config)
  try {
    const first = f.element.querySelector('nav [aria-label="Reading Plan"]')
    assert.ok(first.closest('[draggable=true]'))
    await React.act(() => key(first, 'ArrowDown'))
    assert.deepEqual(f.data().item_order, example.sample.item_order)
    assert.deepEqual([...f.element.querySelectorAll('nav [aria-label]')].map(el => el.getAttribute('aria-label')).filter(value => ['Reading Plan','Reading Notes'].includes(value)), ['Reading Notes','Reading Plan'])
    assert.deepEqual(f.data().items, example.sample.items)
    assert.equal(f.element.querySelector('nav [aria-current=page]').getAttribute('aria-label'), 'Reading Plan')
    await f.cancel()
    assert.deepEqual(f.data(), example.sample)
  } finally { await f.close() }
})

test('the generic record sidebar preserves an explicit form reorder opt-out', async () => {
  const example = createPanelComponentExample('record_workspace', 'en')
  const config = parsePanelManifest(example.panelYaml)
  config.sections.find(section => section.id === 'items').form.reorder = false
  const f = await mount(example.sample, config)
  try {
    assert.equal(f.element.querySelector('nav [draggable=true]'), null)
    await React.act(() => key(f.element.querySelector('nav [aria-label="Reading Plan"]'), 'ArrowDown'))
    assert.equal(f.writes.length, 0)
  } finally { await f.close() }
})

test('round title editing keeps the declared field visibility and readonly behavior', async () => {
  for (const restriction of [{ readonly: true }, { hidden: true }, { visible_when: { field: 'description', in: ['only-explicit-context'] } }]) {
    const config = structuredClone(manifest)
    Object.assign(config.fields.find(field => field.key === 'title' && field.applies_to.includes('rounds')), restriction)
    const f = await mount(fixture(), config)
    try { assert.equal(f.element.querySelector('[data-panel-title=editable]'), null); assert.equal(f.writes.length, 0) }
    finally { await f.close() }
  }
})


test('rows have no drag glyph, parent disclosure is real and leaves reserve a blank aligned slot', async () => {
  const data = fixture(); data.rounds['1'].parent = '0'
  const f = await mount(data)
  try {
    assert.equal(f.element.querySelector('.dsh-panel-navigation-grip'), null)
    assert.ok(nav(f.element, 'Foundation').closest('[draggable=true]'))
    const parent = f.element.querySelector('button[aria-label="Collapse Foundation"]')
    assert.ok(parent.querySelector('svg path'))
    const leaf = nav(f.element, 'Latest').closest('.dsh-panel-workspace-tree-record-row')
    assert.ok(leaf.querySelector('.dsh-panel-workspace-tree-record-slot'))
    assert.equal(leaf.querySelector('.dsh-panel-workspace-tree-record-slot svg'), null)
    await React.act(() => nav(f.element, 'Foundation').click())
    assert.equal(f.writes.length, 0)
    assert.equal(parent.getAttribute('aria-expanded'), 'true')
  } finally { await f.close() }
})

test('shared section reading order preserves other sibling groups and canonical data', () => {
  const example = createPanelComponentExample('record_workspace', 'en'), config = parsePanelManifest(example.panelYaml)
  const data = { ...example.sample, item_order: ['REC-001', 'unseen', 'REC-002'] }, writes = []
  const preference = createNavigationOrderPreferences(undefined, () => {})
  preference.write('items', ['other-a','REC-001','unseen','REC-002','other-b'])
  const read = () => ({ manifest: config, data, options: { editable: true, navigationOrder: preference, onPanelUpdate: value => writes.push(value) } })
  const binding = sectionNavigationReorder(read, 'items', 'REC-001', ['REC-001','REC-002'])
  binding.onMove('REC-001', 'REC-002', 'after')
  assert.deepEqual(preference.read('items'), ['other-a','REC-002','unseen','REC-001','other-b'])
  assert.deepEqual(data.item_order, ['REC-001','unseen','REC-002'])
  assert.equal(writes.length, 0)
  config.sections.find(s => s.id === 'items').form.reorder = false
  assert.equal(sectionNavigationReorder(read, 'items', 'REC-001', ['REC-001','REC-002']), undefined)
  delete config.sections.find(s => s.id === 'items').form.reorder
  assert.equal(sectionNavigationReorder(() => ({...read(),options:{editable:false}}), 'items','REC-001',['REC-001','REC-002']), undefined)
})

test('local reading preferences reopen within their project, append new records and tolerate unavailable storage', () => {
  const scope = 'project-one:bundle'
  const first = createNavigationOrderPreferences(scope, () => {})
  first.write('items', ['b','a'])
  const reopened = createNavigationOrderPreferences(scope, () => {})
  assert.deepEqual(preferredNavigationIds({navigationOrder: reopened}, 'items', ['a','b','new']), ['b','a','new'])
  assert.deepEqual(preferredNavigationIds({navigationOrder: createNavigationOrderPreferences('another-project', () => {})}, 'items', ['a','b']), ['a','b'])
  assert.deepEqual(preferredNavigationIds({navigationOrder: reopened}, 'items', ['a','new']), ['a','new'])
})

test('malformed and unavailable navigation preference storage preserves local reading and design editing', () => {
  localStorage.setItem('dsh-design-navigation-order-v1:' + JSON.stringify(['bad','items']), '{broken')
  const bad = createNavigationOrderPreferences('bad', () => {})
  assert.deepEqual(preferredNavigationIds({navigationOrder:bad}, 'items', ['a','b']), ['a','b'])
  const saved = globalThis.localStorage
  globalThis.localStorage = { getItem(){throw Error('unavailable')}, setItem(){throw Error('unavailable')} }
  try {
    const memory = createNavigationOrderPreferences('unavailable', () => {})
    memory.write('items', ['b','a'])
    assert.deepEqual(preferredNavigationIds({navigationOrder:memory}, 'items', ['a','b']), ['b','a'])
  } finally {globalThis.localStorage = saved}
})

test('canvas and diagram catalog sidebars use declared order without altering record contents', async () => {
  for (const kind of ['canvas_workspace','diagram_workspace']) {
    const example = createPanelComponentExample(kind, 'en'), config = parsePanelManifest(example.panelYaml)
    config.sections.find(section => section.id === 'items').order = 'item_order'
    config.sections.find(section => section.id === 'items').form.reorder = true
    const first = Object.keys(example.sample.items)[0]
    example.sample.items.extra = {...example.sample.items[first],title:'Extra record'}
    example.sample.item_order = [first,'extra']
    const f = await mount(example.sample, config)
    try {
      const row = f.element.querySelector('nav [aria-current=page]')
      assert.ok(row.closest('[draggable=true]'),kind)
      const selectedTitle = row.textContent
      await React.act(() => key(row,'ArrowDown'))
      assert.equal(f.element.querySelector('nav [aria-current=page]').textContent,selectedTitle,kind)
      assert.deepEqual(f.data().item_order,example.sample.item_order,kind)
      assert.equal(f.writes.length,0,kind)
      assert.deepEqual(f.data().items,example.sample.items,kind)
      await f.cancel(); assert.deepEqual(f.data(),example.sample)
    } finally { await f.close() }
  }
})

test('artifact root and child orders persist separately and cannot cross parents', async () => {
  const example = createPanelComponentExample('artifact_workspace','en'), config = parsePanelManifest(example.panelYaml)
  const a = config.ui.artifacts
  a.order_path = 'round_order'; a.children.order_field = 'direction_order'
  const data = {[a.records_path]:{one:{[a.title_field]:'Round one',[a.children.records_field]:{x:{[a.children.title_field]:'Direction X'},y:{[a.children.title_field]:'Direction Y'}},[a.children.order_field]:['x','y']},two:{[a.title_field]:'Round two',[a.children.records_field]:{}}},[a.order_path]:['one','two']}
  const f = await mount(data,config)
  try {
    await React.act(() => key(nav(f.element,'Direction X'),'ArrowDown'))
    assert.deepEqual(f.data()[a.records_path].one[a.children.order_field],['x','y'])
    assert.deepEqual([...f.element.querySelectorAll('nav button[aria-label]')].map(el => el.getAttribute('aria-label')).filter(value => value.startsWith('Direction')), ['Direction Y','Direction X'])
    assert.deepEqual(f.data()[a.order_path],['one','two'])
    await React.act(() => key(nav(f.element,'Round one'),'ArrowDown'))
    assert.deepEqual(f.data()[a.order_path],['one','two'])
    assert.equal(f.data()[a.records_path].one[a.title_field],'Round one')
    await f.save(); await f.replace(structuredClone(f.data()));
    assert.deepEqual(f.data()[a.order_path],['one','two'])
    await f.replace(data); await f.cancel()
    assert.deepEqual(f.data()[a.order_path],['one','two'])
  } finally { await f.close() }
})
