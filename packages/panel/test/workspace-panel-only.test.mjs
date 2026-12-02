import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import React from 'react'
import { JSDOM } from 'jsdom'
import { createRoot } from 'react-dom/client'

test('panel-only hides workspace chrome and delegates dirty/save/retract to the unchanged workspace', async () => {
  const require = createRequire(import.meta.url)
  const { build } = await import(pathToFileURL(createRequire(require.resolve('tsx')).resolve('esbuild')).href)
  const output = await mkdtemp(fileURLToPath(new URL('./.workspace-controls-', import.meta.url)))
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://127.0.0.1:32123/', pretendToBeVisual: true })
  const keys = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'React', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver']
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]]))
  for (const key of keys.slice(0, 5)) globalThis[key] = dom.window[key]
  globalThis.React = React; globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
  globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
  const resizeCallbacks = new Set()
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; resizeCallbacks.add(callback) } observe() {} disconnect() { resizeCallbacks.delete(this.callback) } }
  let root
  try {
    // Graph and browser-only canvas engines are not exercised by this control test.
    await build({ stdin: { contents: "export { DesignWorkspace } from './workspace.tsx'; export { editDraft, resetPanelStore, setSaving } from './store.ts'; export { bindDesignHostLocale } from './ported/host.ts'", resolveDir: fileURLToPath(new URL('../src/client/', import.meta.url)), loader: 'tsx' },
      outfile: join(output, 'workspace.mjs'), bundle: true, packages: 'external', platform: 'node', format: 'esm', jsx: 'automatic',
      plugins: [{ name: 'unexercised-graph', setup(b) {
        b.onResolve({ filter: /bpmn-runtime\.ts$/ }, () => ({ path: 'bpmn', namespace: 'not-exercised' }))
        b.onResolve({ filter: /excalidraw-surface\.tsx$/ }, () => ({ path: 'canvas', namespace: 'not-exercised' }))
        b.onResolve({ filter: /\.css$/ }, () => ({ path: 'css', namespace: 'not-exercised' }))
        b.onResolve({ filter: /^\.\/graph-panel\.tsx$/ }, () => ({ path: 'graph', namespace: 'not-exercised' }))
        b.onResolve({ filter: /^katex$/ }, () => ({ path: 'math', namespace: 'not-exercised' }))
        b.onLoad({ filter: /.*/, namespace: 'not-exercised' }, args => ({ contents: args.path === 'css' ? ''
          : args.path === 'bpmn' ? 'export class Modeler { constructor() { throw new Error("BPMN is not exercised") } }; export class NavigatedViewer extends Modeler {}'
          : args.path === 'canvas' ? 'export default function Canvas() { throw new Error("Canvas is not exercised") }'
          : args.path === 'math' ? 'export default { renderToString() { throw new Error("Math is not exercised") } }'
          : 'export function GraphPanel({footer}) { return React.createElement("div", {"data-testid": "graph-chrome-probe"}, footer) }' }))
      } }] })
    const { DesignWorkspace, editDraft, setSaving, bindDesignHostLocale } = await import(pathToFileURL(join(output, 'workspace.mjs')).href)
    const registry = { subscribe: () => () => {}, revision: () => 0, get: id => id === 'fixture' ? {
      scrollOwner: 'panel', equalsDraft: (a, b) => JSON.stringify(a) === JSON.stringify(b),
      render: () => React.createElement('div', { 'data-testid': 'original-renderer' }, 'Original panel'),
    } : undefined }
    const saved = [], prompts = [], cancels = []
    let controls
    const runtime = { nativePanels: registry, savePanel: async (...args) => { saved.push(args); return { commit: 'fixture-save' } },
      cancelPendingNextStepQuestion: async id => { cancels.push(id); return false }, sendPrompt: async (...args) => prompts.push(args), readGraph: async () => ({ content: '{}' }) }
    const props = { projectId: 'fixture-project', projectName: 'Fixture project', projectPath: '/isolated/fixture', checkpoint: 'fixture',
      worktreeRevision: null, sessionId: 'fixture-session', dockOpen: true, access: { mode: 'writable', writable: true, kit: { name: 'fixture', version: '1.0' } }, executionAttempts: [],
      design: { example: { state: { title: 'Original' }, skillManifest: { title: { zh: '示例面板', en: 'Fixture bundle' }, presentation: { mode: 'native', renderer: 'fixture' } } } },
      runtime, onControlsChange: value => { controls = value } }
    const container = document.getElementById('root'); root = createRoot(container)
    const render = presentation => React.act(async () => root.render(React.createElement(DesignWorkspace, { ...props, presentation })))
    await render(undefined)
    assert.equal(container.querySelector('[data-testid="chat-design-tab-example"]').textContent, 'Fixture bundle', 'tab uses the English title in an English Host')
    assert.equal(container.querySelector('[data-testid="chat-design-tabs-add"]').getAttribute('aria-label'), 'New design panel')
    assert.ok(container.querySelector('[data-testid="design-project-header"]'))
    assert.ok(container.querySelector('[data-testid="design-view-switcher"]'))
    const tabs = container.querySelector('[data-testid="chat-design-tabs"]'), strip = tabs.querySelector('.dsh-design-tabs-scroll')
    let available = 480
    Object.defineProperty(tabs, 'clientWidth', { configurable: true, get: () => available })
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, get: () => 500 })
    Object.defineProperty(strip, 'clientWidth', { configurable: true, get: () => available - (container.querySelector('[data-testid="chat-design-tabs-overflow"]') ? 34 : 0) })
    const resizeTabs = () => React.act(async () => { for (const callback of resizeCallbacks) callback() })
    await resizeTabs()
    assert.ok(container.querySelector('[data-testid="chat-design-tabs-overflow"]'), 'narrow strip offers all panels')
    available = 520
    await resizeTabs()
    assert.equal(container.querySelector('[data-testid="chat-design-tabs-overflow"]'), null, 'menu disappears as soon as the tabs themselves fit, excluding its own footprint')
    available = 480
    await resizeTabs()
    await React.act(async () => container.querySelector('[data-testid="chat-design-tabs-overflow"]').click())
    assert.ok(container.querySelector('[role="menu"]'))
    available = 520
    await resizeTabs()
    assert.equal(container.querySelector('[role="menu"]'), null)
    assert.equal(document.activeElement, container.querySelector('[data-testid="chat-design-tab-example"]'), 'removing an open overflow menu restores a reachable tab')
    available = 480
    await resizeTabs()
    assert.equal(container.querySelector('[role="menu"]'), null, 'overflow returning does not reopen an old menu')
    available = 520
    await resizeTabs()
    props.evidenceVerification = 'pending'; props.displayRevision = 'display:first'
    props.resourceErrors = { 'broken/broken.json': 'Current JSON is invalid.' }
    await render(undefined)
    assert.ok(container.querySelector('[data-testid="original-renderer"]'), 'a separate bad Bundle must not hide readable Panels')
    assert.equal(container.querySelector('.dsh-design-resource-notice'), null, 'resource state must not insert global chrome')
    assert.doesNotMatch(container.textContent, /broken\/broken.json/, 'unrelated resource errors stay out of the active Panel')
    props.evidenceVerification = 'unavailable'
    await render('panel-only')
    assert.ok(container.querySelector('[data-testid="original-renderer"]'))
    assert.equal(container.querySelector('.dsh-design-resource-notice'), null)
    delete props.evidenceVerification; delete props.displayRevision; delete props.resourceErrors
    await render(undefined)
    const fullButtons = container.querySelectorAll('button').length
    const hint = () => container.querySelector('[data-testid="design-must-edit-hint"]')
    assert.equal(hint(), null, 'the workspace does not repeat the existing save action in a fixed hint')
    const handoff = { skill: 'example', pin: { projectId: props.projectId, kitName: 'fixture', kitVersion: '1.0',
      skillName: 'example', bundleVersion: '1.0', stateRevision: props.checkpoint, invocationId: 'fixture-run' } }
    props.mustEditHandoffs = [handoff]
    await render(undefined)
    assert.equal(hint(), null, 'a real matching must_edit handoff adds no redundant fixed hint')
    assert.match(container.querySelector('[data-testid="dsh-design-save"]').textContent, /Save & continue/)
    assert.equal(container.querySelectorAll('button').length, fullButtons, 'the handoff adds no second action')
    assert.equal(controls.saveDisabled, true, 'an unchanged draft does not release must_edit')
    assert.equal(saved.length, 0); assert.equal(prompts.length, 0)
    for (const pin of [{ ...handoff.pin, projectId: 'other' }, { ...handoff.pin, kitVersion: '2.0' },
      { ...handoff.pin, kitName: 'other' }, { ...handoff.pin, skillName: 'other' }, { ...handoff.pin, stateRevision: 'old' }]) {
      props.mustEditHandoffs = [{ ...handoff, pin }]; await render(undefined)
      assert.equal(hint(), null, 'a different owner or checkpoint cannot show this instruction')
    }
    props.mustEditHandoffs = [handoff]
    props.activeMainBundles = [{ skill: 'example', invocationId: 'fixture-run' }]
    await render(undefined); assert.equal(hint(), null, 'the active main Bundle is not waiting for user input')
    props.activeMainBundles = []
    props.executionAttempts = [{ skill: 'example', invocationId: 'fixture-run', attemptId: 'producer', role: 'producer', phase: 'working', sequence: 1 }]
    await render(undefined); assert.equal(hint(), null, 'running work must not be presented as editable')
    props.executionAttempts = []
    await React.act(async () => setSaving(true)); assert.equal(hint(), null)
    assert.equal(controls.saveDisabled, true, 'an active save keeps the existing save action disabled')
    await React.act(async () => setSaving(false, 'Save failed')); assert.equal(hint(), null, 'a failure retains its own recovery message')
    assert.ok(container.textContent.includes('Save failed'), 'removing the hint retains save error feedback')
    await React.act(async () => setSaving(false))
    const originalAccess = props.access
    props.access = { mode: 'recovery', writable: false, kit: { name: 'fixture', version: '1.0' } }
    await render(undefined); assert.equal(hint(), null)
    assert.equal(controls.saveDisabled, true, 'read-only recovery still prevents saving')
    assert.ok(container.querySelector('[data-testid="dsh-design-workspace-readonly"]'))
    props.access = originalAccess
    props.publicationError = 'Publication unavailable'
    await render(undefined); assert.equal(hint(), null)
    assert.equal(controls.saveDisabled, true, 'unavailable publication state still prevents saving')
    delete props.publicationError
    props.demonstrationSave = true
    await render(undefined); assert.equal(hint(), null, 'a Studio demonstration cannot advertise a real edit gate')
    delete props.demonstrationSave
    await render(undefined)
    let releaseLocale
    await React.act(async () => { releaseLocale = bindDesignHostLocale({ getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} }) })
    assert.equal(hint(), null, 'the Chinese locale does not restore the redundant hint')
    assert.match(container.querySelector('[data-testid="dsh-design-save"]').textContent, /保存并继续/)
    assert.equal(container.querySelector('[data-testid="chat-design-tab-example"]').textContent, '示例面板', 'mounted tab follows the Host language without waiting for a design update')
    assert.equal(container.querySelector('[data-testid="chat-design-tabs-add"]').getAttribute('aria-label'), '新建设计面板')
    await React.act(async () => releaseLocale())
    assert.equal(container.querySelector('[data-testid="chat-design-tab-example"]').textContent, 'Fixture bundle', 'switching back restores the English title')
    props.mustEditHandoffs = []
    await render(undefined); assert.equal(hint(), null, 'a consumed handoff adds no fixed hint')
    props.mustEditHandoffs = [handoff]
    await render('panel-only')
    assert.equal(hint(), null, 'panel-only presentation also omits the redundant hint')
    assert.equal(container.querySelector('[data-testid="design-project-header"]'), null)
    assert.equal(container.querySelector('[data-testid="design-view-switcher"]'), null)
    assert.ok(container.querySelector('[data-testid="original-renderer"]'))
    assert.ok(container.querySelectorAll('button').length < fullButtons)
    assert.equal(controls.saveDisabled, true)
    await React.act(async () => editDraft('example', { title: 'Edited' }))
    assert.equal(controls.dirty, true); assert.equal(controls.saveDisabled, false)
    await React.act(async () => { controls.retract() })
    assert.equal(controls.dirty, false)
    await React.act(async () => editDraft('example', { title: 'Saved through original control' }))
    await React.act(async () => { controls.save(); await new Promise(resolve => setTimeout(resolve, 0)) })
    assert.equal(saved.length, 1)
    assert.deepEqual(saved[0].slice(0, 3), ['fixture-session', 'example', { title: 'Saved through original control' }])
    assert.equal(prompts.length, 1); assert.deepEqual(cancels, ['fixture-session'])
    assert.equal(controls.dirty, false, 'successful owner save acknowledges the exact wire state before the projection refresh')
    assert.equal(controls.saving, false)
    await React.act(async () => root.render(React.createElement(DesignWorkspace, { ...props, presentation: 'panel-only',
      design: { example: { ...props.design.example, state: { title: 'Saved through original control' } } } })))
    assert.equal(controls.dirty, false, 'the subsequent Host projection retains the confirmed saved baseline')
    const demoProps = { ...props, presentation: 'panel-only', demonstrationSave: true }
    await React.act(async () => root.render(React.createElement(DesignWorkspace, demoProps)))
    await React.act(async () => editDraft('example', { title: 'Demonstration only' }))
    await React.act(async () => { controls.save(); await new Promise(resolve => setTimeout(resolve, 0)) })
    assert.equal(controls.dirty, false, 'demo save accepts a local UI baseline')
    assert.equal(saved.length, 1, 'demo must never call runtime.savePanel')
    assert.equal(prompts.length, 1, 'demo must never notify the Agent')
    assert.equal(cancels.length, 1, 'demo must not alter pending Agent work')
    await React.act(async () => root.render(React.createElement(DesignWorkspace, { ...demoProps, design: structuredClone(props.design) })))
    assert.equal(controls.dirty, false, 'polling the same source preserves demo baseline')
    await React.act(async () => editDraft('example', { title: 'Undo this' }))
    await React.act(async () => controls.retract())
    assert.equal(controls.dirty, false)
    const preferences = { language: 'en', effectiveAppearance: 'light', onLanguageChange() {}, onAppearanceChange() {} }
    await React.act(async () => root.render(React.createElement(DesignWorkspace, { ...props, preferences })))
    assert.equal(container.querySelector('[data-testid="dsh-design-dock-close"]'), null, 'the Host toggle owns closing; no duplicate visible close action')
    assert.equal(container.querySelectorAll('[data-testid="design-project-header"] [data-workspace-preference]').length, 2)
    assert.ok(container.querySelector('[data-testid="design-workspace-preferences"]'))
    const retainedPreference = container.querySelector('[data-testid="design-workspace-preferences"]')
    await React.act(async () => container.querySelector('[data-testid="design-view-switcher"] button:last-child').click())
    assert.ok(container.querySelector('[data-testid="graph-chrome-probe"]'))
    assert.equal(container.querySelector('[data-testid="design-workspace-preferences"]') === retainedPreference, true, 'KAG navigation retains in-flight preference feedback and the original controls')
    await React.act(async () => container.querySelector('[data-testid="design-view-switcher"] button:first-child').click())
    await React.act(async () => root.render(React.createElement(DesignWorkspace, { ...props, preferences, experienceAvailable: true })))
    await React.act(async () => container.querySelectorAll('[data-testid="design-view-switcher"] button')[1].click())
    assert.equal(container.querySelector('[data-testid="design-workspace-preferences"]') === retainedPreference, true, 'Experience retains the same common preference controls')
    await React.act(async () => container.querySelector('[data-testid="design-view-switcher"] button:first-child').click())
    const emptyProps = { ...props, design: {}, preferences }
    await React.act(async () => root.render(React.createElement(DesignWorkspace, emptyProps)))
    assert.equal(container.querySelector('[data-testid="dsh-design-dock-close"]'), null)
    assert.equal(container.querySelectorAll('[data-testid="design-project-header"] [data-workspace-preference]').length, 2, 'empty workspaces retain preferences')
    await React.act(async () => root.render(React.createElement(DesignWorkspace, { ...emptyProps, hideProjectHeader: true })))
    assert.equal(container.querySelector('[data-testid="design-project-header"]'), null)
    assert.equal(container.querySelectorAll('.dsh-design-dock-toolbar [data-workspace-preference]').length, 2, 'the compact design-only entry retains preferences without restoring metadata')
    assert.equal(container.querySelector('[data-testid="dsh-design-dock-close"]'), null)
    await React.act(async () => root.render(React.createElement(DesignWorkspace, { ...props, preferences, presentation: 'panel-only' })))
    assert.equal(container.querySelector('[data-testid="design-workspace-preferences"]'), null, 'Studio nested Panel previews do not duplicate Host preferences')
    await React.act(async () => root.unmount()); root = undefined
    assert.equal(controls, undefined, 'unmounted workspace withdraws its controls')
  } finally {
    if (root) await React.act(async () => root.unmount())
    dom.window.close()
    for (const key of keys) { if (previous[key] === undefined) delete globalThis[key]; else globalThis[key] = previous[key] }
    await rm(output, { recursive: true, force: true })
  }
})
