/** Explicit in-memory DSH Fs-port fixture plus real Core/S2; not an installed Host. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureProjectKit, loadDesignBundle, loadDesignKit, projectKitResource } from 'dsh-design-core'
import { createStudioInstances, createStudioDraftPorts } from 'dsh-design-studio/node'
import { createDshStudioInstanceAdapters, registerDshStudioCurrentKitSource } from '../src/authoring-sources.ts'
import { openInstalledSourceFiles } from '../src/kit-files.ts'

const B = '/installed/exact-bundle', K = '/installed/old-kit', BAD = '/installed/unrelated-broken'

test('new-project source port uses installed defaults and saved local overrides without materializing an editor', async () => {
  const original = { name: 'library_kit', version: '1.0' }, current = { ...original, mindset: 'Current saved method' }
  let records = [], port, stopped = 0
  const loads = []
  const stop = registerDshStudioCurrentKitSource({
    listKits: () => [original],
    registerCurrentKitSource(value) { port = value; return () => { stopped++ } },
  }, {
    list: async names => { assert.deepEqual(names, [original.name]); return records },
    load: async (identity, installed) => {
      loads.push({ identity, installed })
      return records.some(record => record.kit.name === identity) ? current : installed
    },
  })
  assert.equal(await port.load('missing'), undefined)
  assert.equal(await port.load('library_kit'), original)
  assert.deepEqual(await port.list(), [])
  records = [{ id: 'current-library-object', revision: 2, kit: original, current: true }]
  assert.equal(await port.load('library_kit'), current)
  assert.deepEqual(loads, [{ identity: 'missing', installed: undefined }, { identity: 'library_kit', installed: original }, { identity: 'library_kit', installed: original }])
  assert.deepEqual(await port.list(), [{ ...original, titles: [] }])
  records[0].title = { zh: 'P3 客户反馈工作台', en: 'P3 Feedback Kit' }
  records[0].description = 'Preserve confirmed feedback.'
  assert.deepEqual(await port.list(), [{ ...original, titles: ['P3 客户反馈工作台', 'P3 Feedback Kit'], description: 'P3 客户反馈工作台 · P3 Feedback Kit · Preserve confirmed feedback.' }])
  assert.equal(current.mindset, 'Current saved method', 'display title projection does not rewrite saved source')
  stop(); assert.equal(stopped, 1)
})
const pin = { name: 'fork_alpha', version: '1.0' }, kitPin = { name: 'demo_kit', version: '1.0' }
const binary = Buffer.from([0, 255, 128, 10]), sourceId = 'package:trusted-exact'
const bundleFiles = {
  'SKILL.md': '---\nname: alpha\ndescription: Preserve supplied facts and exact source references.\n---\n\nRead reference/method.md before proposing changes.\n',
  'skill.yaml': 'name: alpha\nidentity: fork_alpha\nversion: "1.0"\ntitle: {zh: 事实, en: Facts}\nlabel: {zh: 事实, en: Facts}\nexecution: {handoff: none}\npresentation: {mode: none}\n',
  'schema.yaml': 'type: object\nproperties:\n  summary: {type: string}\n',
  'validation.yaml': 'skill: alpha\nrules:\n  - id: summary\n    scope: [completion]\n    code: alpha.summary\n    message: Required\n    check: {non_empty_string: summary}\n',
  'reference/method.md': 'Retain observations, sources and failure handling.\r\n',
  'assets/opaque.bin': binary,
  'NOTICE': 'Third-party provenance and license notices.\n',
}
const kitFiles = {
  'kit.yaml': 'version: 1\nmounts:\n  - {bindingKey: alpha, name: fork_alpha, version: "1.0"}\n',
  'mindset.md': '---\nname: demo_kit\nversion: "1.0"\ndescription: Judge supplied evidence.\n---\n\n# Mindset\n\n<design_skills>\n## alpha\n\nPreserve facts.\n</design_skills>\n',
  'reference/kit-method.md': 'Kit-owned instructions.\r\n', 'assets/kit.bin': binary, 'LICENSE': 'Kit license bytes.\n',
}

/** Backend-only maps give targets opaque keys; no consumer can use keys as paths. */
function memoryFs(seed) {
  const files = new Map(Object.entries(seed).map(([path, value]) => [path, Buffer.from(value)])), directories = new Set()
  for (const path of files.keys()) for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) directories.add(path.slice(0, i))
  const targets = new Map(), paths = new Map(), aliases = new Map(), versions = new Map(), calls = []
  const error = code => Object.assign(new Error(code), { code })
  const target = path => {
    path = aliases.get(path) ?? path
    if (!targets.has(path)) { const value = { targetKey: `opaque-id-${targets.size}`, displayPath: 'display://not-a-local-path' }; targets.set(path, value); paths.set(value.targetKey, path) }
    return targets.get(path)
  }
  const pathOf = t => { const path = paths.get(t.targetKey); assert.ok(path, 'backend-issued opaque target required'); return path }
  const fs = {
    files, directories, aliases, calls, versions, target,
    async resolve(path) { calls.push(['resolve', path]); const actual = aliases.get(path) ?? path; if (!files.has(actual) && !directories.has(actual)) throw error('FS_NOT_FOUND'); return target(path) },
    contains(parent, child) { const a = pathOf(parent), b = pathOf(child); return b === a || b.startsWith(a + '/') },
    async stat(t) { const path = pathOf(t); calls.push(['stat', path]); return files.has(path) ? { type: 'file', size: files.get(path).length, version: versions.get(path) ?? 'v1' } : directories.has(path) ? { type: 'directory', version: versions.get(path) ?? 'v1' } : undefined },
    async listDir(t) {
      const path = pathOf(t); calls.push(['listDir', path]); const prefix = path + '/', names = new Set()
      for (const key of [...files.keys(), ...directories]) if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split('/')[0])
      return [...names].reverse().map(name => { const child = aliases.get(prefix + name) ?? prefix + name; return { name, type: directories.has(child) ? 'directory' : 'file', target: target(prefix + name) } })
    },
    async readBytes(t, _signal, maxBytes) { const path = pathOf(t); calls.push(['readBytes', path, maxBytes]); const bytes = files.get(path); if (!bytes) throw error('FS_NOT_FOUND'); if (bytes.length > maxBytes) throw error('FS_TOO_LARGE'); return Buffer.from(bytes) },
    async readText() { throw new Error('source capture must use the Fs byte port') },
  }
  const loader = { readText: async path => files.get(path)?.toString('utf8'), readBytes: async path => files.get(path),
    listDir: async path => (await fs.listDir(target(path))).map(entry => entry.name), isDirectory: async path => directories.has(path), realPath: async path => path }
  return { fs, loader }
}
async function fixture({ bad = false } = {}) {
  const seed = Object.fromEntries([...Object.entries(bundleFiles).map(([p, b]) => [B + '/' + p, b]), ...Object.entries(kitFiles).map(([p, b]) => [K + '/' + p, b])])
  const { fs, loader } = memoryFs(seed)
  const content = await loadDesignBundle(loader, { rootDir: B, sourceId }, pin)
  const kit = await loadDesignKit(loader, K, { sourceId: 'package:kit-source', resolveBundle: async requested => { assert.deepEqual({ name: requested.name, version: requested.version }, pin); return content } })
  const contents = new Map([[pin.name + '@' + pin.version, content]]), kits = new Map([[kitPin.name + '@' + kitPin.version, kit]])
  kits.set(kitPin.name + '@2.0', { ...kit, version: '2.0', sourceRoot: '/installed/latest-kit' })
  if (bad) contents.set('bad@1.0', { ...content, resourceRoot: BAD, skill: { ...content.skill, name: 'bad', catalogName: 'bad' } })
  const lookups = []
  const design = {
    listBundles: () => [...contents.values()].map(value => value.skill).concat([{ ...content.skill, name: 'legacy', catalogName: 'legacy' }]),
    resolveBundle: requested => { lookups.push(['bundle', { ...requested }]); return contents.get(requested.name + '@' + requested.version) },
    resolveKit: requested => { lookups.push(['kit', { ...requested }]); return kits.get(requested.kit + '@' + requested.version) },
    listKits: () => { throw new Error('latest Kit list is not an exact resolver') },
  }
  fs.calls.length = 0
  return { fs, design, contents, kits, lookups, content, kit, adapters: createDshStudioInstanceAdapters({ design, fs }) }
}
const bytesAt = (capture, path) => Buffer.from(capture.files.find(entry => entry.path === path).base64, 'base64')
async function state(t) { const root = await realpath(await mkdtemp(join(tmpdir(), 'ygd-dsh-sources-'))); t.after(() => rm(root, { recursive: true, force: true })); return root }

test('installed Kit upgrade is used by a new project with an untouched Studio copy, preserving the old project and editor', async t => {
  const f = await fixture(), stateRoot = await state(t)
  const instances = await createStudioInstances({ stateRoot, ...f.adapters })
  const editor = await instances.editCurrent({ kind: 'kit', kit: kitPin })
  // Reproduce the record format of the installed 1.2 Studio: initial revision,
  // retained sources and no baseline metadata, as observed in the Mac upgrade.
  const editorPath = join(stateRoot, 'studio-instance-drafts', `${editor.id}.json`)
  const legacy = JSON.parse(await readFile(editorPath, 'utf8'))
  assert.equal(legacy.revision, 0)
  delete legacy.baseline
  await writeFile(editorPath, JSON.stringify(legacy))
  const loader = { ...f.kit.sourceFs, readResource: async path => f.fs.files.has(path) ? projectKitResource(path, f.fs.files.get(path)) : undefined }
  const readInstalled = async () => {
    const bundle = await loadDesignBundle(loader, { rootDir: B, sourceId }, pin)
    return loadDesignKit(loader, K, { sourceId: 'package:kit-source', resolveBundle: async () => bundle })
  }
  let installed = await readInstalled(), port
  registerDshStudioCurrentKitSource({
    listKits: () => [installed], registerCurrentKitSource(value) { port = value; return () => {} },
  }, instances.projectKitSource)
  const oldProject = join(stateRoot, 'old-project'), newProject = join(stateRoot, 'new-project')
  await mkdir(oldProject); await mkdir(newProject)
  const loadSource = () => port.load(kitPin.name)
  assert.equal((await ensureProjectKit(oldProject, { loadSource })).kit.version, '1.0')

  const newMindset = kitFiles['mindset.md'].replace('version: "1.0"', 'version: "1.1"') + '\nCurrent installed guidance.\n'
  const newMethod = bundleFiles['SKILL.md'] + '\nCurrent installed method.\n'
  f.fs.files.set(K + '/mindset.md', Buffer.from(newMindset))
  f.fs.files.set(B + '/SKILL.md', Buffer.from(newMethod))
  installed = await readInstalled()
  assert.deepEqual(await port.list(), [], 'installed identity remains the discoverable default')
  assert.equal(await loadSource(), installed, 'normal selection returns the actual currently registered Kit')
  assert.equal((await ensureProjectKit(newProject, { loadSource })).kit.version, '1.1')
  const projectMethod = root => readFile(join(root, 'design_kit', 'bundles', pin.name, 'SKILL.md'), 'utf8')
  assert.equal(await projectMethod(newProject), newMethod)
  assert.equal(await projectMethod(oldProject), bundleFiles['SKILL.md'])
  assert.equal((await ensureProjectKit(oldProject, { loadSource })).kit.version, '1.0')
  const retained = await instances.read(editor.id)
  assert.equal(retained.revision, editor.revision)
  assert.equal(retained.baseSnapshot, editor.baseSnapshot)
  assert.deepEqual(JSON.parse(await readFile(editorPath, 'utf8')), legacy, 'project selection never mutates the old editor record')
})

test('installed management preview reuses exact captures and Core samples without creating or saving library content', async () => {
  const { Context } = await import('@deepseek-ai/cordis')
  const { DshStudioManagementService } = await import('../src/service.ts')
  const f = await fixture({ bad: true })
  const put = (path, text) => f.fs.files.set(B + '/' + path, Buffer.from(text))
  put('skill.yaml', bundleFiles['skill.yaml'].replace('presentation: {mode: none}', 'presentation: {mode: declarative}'))
  put('schema.yaml', bundleFiles['schema.yaml'] + '  general:\n    type: map\n    value:\n      type: object\n      properties:\n        summary: {type: string}\n')
  put('panel.yaml', 'version: 1\npanel_kind: document\nsections: [{id: general, title: General}]\nfields: [{key: summary, label: Summary, control: textarea, applies_to: [general]}]\nui: {component: record_form, id: general, source: general}\n')
  put('reference/preview.json', JSON.stringify({ summary: 'Installed sample' }))
  put('reference/preview-artifacts.json', JSON.stringify({ version: 1, files: { 'alpha/artifacts/example.html': 'reference/preview-artifacts/example.html' } }))
  f.fs.directories.add(B + '/reference/preview-artifacts')
  put('reference/preview-artifacts/example.html', '<p>Confined sample document</p>')
  const before = [...f.fs.files].map(([path, bytes]) => [path, Buffer.from(bytes)])
  const ctx = new Context(); ctx.provide('design', f.design); ctx.provide('fs', f.fs)
  const fiber = ctx.plugin(DshStudioManagementService, { followInstalledSources: true }); await fiber
  try {
    const service = ctx.get('studioManagement')
    const standalone = await service.previewInstalled({ bundle: pin, revision: 3 })
    assert.deepEqual(standalone.diagnostics, [])
    assert.deepEqual(standalone.preview.bundle, pin)
    assert.equal(standalone.preview.kit, undefined)
    assert.deepEqual(standalone.preview.sample, { summary: 'Installed sample' })
    assert.equal(standalone.preview.artifacts['alpha/artifacts/example.html'], '<p>Confined sample document</p>')
    const beforeMount = f.fs.calls.length
    const mounted = await service.previewInstalled({ kit: kitPin, bundle: pin, revision: 4 })
    assert.deepEqual(mounted.diagnostics, [])
    assert.deepEqual(mounted.preview.kit, kitPin)
    assert.equal(mounted.panelSource, standalone.panelSource)
    assert.deepEqual(mounted.preview.artifacts, standalone.preview.artifacts)
    const reads = f.fs.calls.slice(beforeMount).filter(([operation]) => operation === 'readBytes').map(([, path]) => path)
    assert.deepEqual(reads.sort(), [...f.fs.files.keys()].sort(), 'capture each installed Kit and Bundle file once per preview')
    const sample = f.fs.files.get(B + '/reference/preview.json')
    put('reference/preview.json', JSON.stringify({ summary: 'Edited sample' }))
    const refreshed = await service.previewInstalled({ kit: kitPin, bundle: pin, revision: 4 })
    assert.equal(refreshed.preview.sample.summary, 'Edited sample', 'a repeated request reads current files')
    put('reference/preview.json', sample)
    const outside = await service.previewInstalled({ kit: kitPin, bundle: { ...pin, name: 'bad' }, revision: 4 })
    assert.equal(outside.diagnostics[0].code, 'preview.bundle_pin')
    assert.equal((await service.previewInstalled({ bundle: pin, revision: 5, sampleSource: '{' })).diagnostics[0].code, 'preview.sample_json')
    assert.equal((await service.previewInstalled({ bundle: pin, revision: 6, sampleSource: '{"summary":123}' })).diagnostics[0].code, 'preview.sample_schema')
    const missing = await service.previewInstalled({ bundle: { ...pin, version: '9.0' }, revision: 7 })
    assert.equal(missing.preview, undefined)
    assert.equal(missing.diagnostics[0].code, 'studio.source_unavailable')
    assert.match(missing.diagnostics[0].message, /not registered/)
    assert.throws(() => service.previewInstalled({ bundle: pin, revision: 0, id: 'must-not-use-a-local-instance' }))
    assert.deepEqual([...f.fs.files], before, 'installed source bytes remain unchanged')
    assert.ok(!f.fs.calls.some(([, path]) => path.startsWith(BAD)), 'unrelated broken source is never read')
  } finally { await fiber.dispose() }
})

test('exact independent Bundle capture retains raw bytes/method/assets/notices and trusted sourceId', async () => {
  const f = await fixture({ bad: true }), captured = await f.adapters.catalog.captureBundle(pin)
  assert.equal(captured.sourceId, sourceId); assert.equal(captured.runtimeName, 'alpha')
  for (const [path, bytes] of Object.entries(bundleFiles)) assert.deepEqual(bytesAt(captured, path), Buffer.from(bytes))
  assert.deepEqual(captured.files.map(file => file.path), Object.keys(bundleFiles).sort())
  assert.ok(!f.fs.calls.some(([, path]) => path.startsWith(BAD)))
  captured.files[0].base64 = 'mutated'
  assert.notEqual((await f.adapters.catalog.captureBundle(pin)).files[0].base64, 'mutated')
  assert.ok(f.lookups.every(([kind, requested]) => kind === 'bundle' && requested.name === pin.name && requested.version === pin.version))
})

test('old exact Kit capture uses resolveKit, keeps only Kit-owned bytes and exact mounts', async () => {
  const f = await fixture({ bad: true }), captured = await f.adapters.catalog.captureKit(kitPin)
  for (const [path, bytes] of Object.entries(kitFiles)) assert.deepEqual(bytesAt(captured, path), Buffer.from(bytes))
  assert.deepEqual(captured.mounts, [{ bindingKey: 'alpha', ...pin }])
  assert.ok(f.lookups.some(([kind, value]) => kind === 'kit' && value.kit === kitPin.name && value.version === '1.0'))
  assert.ok(!f.fs.calls.some(([, path]) => path.startsWith(BAD)))
  assert.ok(!f.fs.calls.some(([, path]) => path.startsWith('/installed/latest-kit')))
})

test('catalog enumerates loaded metadata without source I/O; broken registrations fail only when selected', async () => {
  const f = await fixture({ bad: true })
  const choices = await f.adapters.catalog.listBundles()
  assert.deepEqual(choices.map(({ name, version }) => ({ name, version })), [pin, { name: 'bad', version: '1.0' }].sort((a, b) => a.name.localeCompare(b.name)))
  const selected = choices.find(value => value.name === pin.name)
  assert.deepEqual(selected.title, f.content.skill.title)
  assert.equal(selected.runtimeName, f.content.skill.name)
  assert.equal(selected.description, f.content.skill.description)
  assert.deepEqual(selected.displayDescription, f.content.skill.pickerDescription)
  assert.equal(f.fs.calls.length, 0, 'discovery never captures or compiles installed trees')
  await assert.rejects(f.adapters.catalog.captureBundle({ name: 'bad', version: '1.0' }), /FS_NOT_FOUND/)
  for (const value of [undefined, '']) {
    f.contents.set(pin.name + '@' + pin.version, { ...f.content, sourceId: value })
    await f.adapters.catalog.listBundles()
    await assert.rejects(f.adapters.catalog.captureBundle(pin), /sourceId/)
  }
})

test('missing, mismatched or invalid pins/sourceId/root fail without guessing another source', async () => {
  const f = await fixture()
  await assert.rejects(f.adapters.catalog.captureBundle({ ...pin, version: '2.0' }), /not registered/)
  await assert.rejects(f.adapters.catalog.captureKit({ ...kitPin, version: '9.0' }), /not registered/)
  for (const change of [{ sourceId: undefined }, { sourceId: '' }, { resourceRoot: undefined }, { resourceRoot: 'relative' },
    { skill: { ...f.content.skill, version: '9.0' } }]) {
    f.contents.set(pin.name + '@' + pin.version, { ...f.content, ...change })
    await assert.rejects(f.adapters.catalog.captureBundle(pin), /sourceId|resourceRoot|absolute|pin/)
  }
  f.kits.set(kitPin.name + '@' + kitPin.version, { ...f.kit, sourceRoot: undefined })
  await assert.rejects(f.adapters.catalog.captureKit(kitPin), /sourceRoot/)
})

test('real S2 Bundle copy/read/reopen retains opaque bytes independently of installed source and unrelated bad root', async t => {
  const f = await fixture({ bad: true }), stateRoot = await state(t)
  const instances = await createStudioInstances({ stateRoot, ...f.adapters }), copied = await instances.copy({ kind: 'bundle', bundle: pin })
  assert.deepEqual((await instances.read(copied.id)).source.bundle, pin)
  assert.equal((await instances.read(copied.id)).files.find(file => file.path === 'assets/opaque.bin').editable, false)
  const ports = await createStudioDraftPorts({ stateRoot }, 'instance'), snapshot = await ports.sources.open(copied.baseSnapshot)
  assert.deepEqual(await snapshot.fs.readBytes(join(snapshot.root, 'assets/opaque.bin')), binary)
  assert.equal((await instances.readFile({ id: copied.id, path: 'reference/method.md' })).content, bundleFiles['reference/method.md'])
  f.fs.files.clear(); f.fs.calls.length = 0
  const fresh = await createStudioInstances({ stateRoot, ...f.adapters })
  assert.equal((await fresh.read(copied.id)).revision, 0)
  assert.equal((await fresh.readFile({ id: copied.id, path: 'NOTICE' })).content, bundleFiles.NOTICE)
  assert.equal(f.fs.calls.length, 0, 'retained Bundle reads do not return to installed sources')
})

test('embedded Kit editing and copying retain each selected source without a global Bundle registration', async t => {
  const seed = {}, kits = new Map(), stateRoot = await state(t)
  for (const name of ['first_kit', 'other_kit']) {
    const root = '/installed/' + name
    seed[root + '/mindset.md'] = kitFiles['mindset.md'].replace('demo_kit', name)
    seed[root + '/test/fixture.mjs'] = 'engineering fixture'
    for (const [path, bytes] of Object.entries(bundleFiles)) seed[root + '/skills/alpha/' + path] = path === 'NOTICE' ? name : bytes
  }
  const { fs, loader } = memoryFs(seed)
  for (const name of ['first_kit', 'other_kit']) kits.set(name, await loadDesignKit(loader, '/installed/' + name, { sourceId: 'directory:' + name }))
  const design = { listBundles: () => [...kits.values()].flatMap(kit => kit.skills), resolveBundle: () => undefined,
    resolveKit: requested => kits.get(requested.kit) }
  const adapters = createDshStudioInstanceAdapters({ design, fs })
  const service = await createStudioInstances({ stateRoot, ...adapters })
  const first = await service.editCurrent({ kind: 'kit', kit: { name: 'first_kit', version: '1.0' } })
  const other = await service.copy({ kind: 'kit', kit: { name: 'other_kit', version: '1.0' } })
  assert.deepEqual(await adapters.catalog.listBundles(), [])
  await assert.rejects(adapters.catalog.captureBundle(pin), /not registered/)
  fs.files.clear()
  const reopened = await createStudioInstances({ stateRoot, ...adapters })
  for (const record of [first, other]) {
    const capture = await reopened.captureKit({ id: record.id })
    assert.equal(capture.kitFiles.some(file => /^(skills|test)\//.test(file.path)), false)
    assert.ok(capture.kitFiles.some(file => file.path === 'kit.yaml'))
    const nested = await capture.resolveBundle(pin)
    assert.equal(nested.sourceId, 'directory:' + record.source.kit.name)
    assert.equal(bytesAt(nested, 'NOTICE').toString(), record.source.kit.name)
    assert.deepEqual(bytesAt(nested, 'assets/opaque.bin'), binary)
    await adapters.composition.validateKit(capture)
  }
})

test('real S2 Kit copy/read retains Kit and mounted opaque bytes with healthy catalog', async t => {
  const f = await fixture(), stateRoot = await state(t), instances = await createStudioInstances({ stateRoot, ...f.adapters })
  const copied = await instances.copy({ kind: 'kit', kit: kitPin })
  assert.deepEqual(copied.source.kit, kitPin); assert.equal(copied.mounts.length, 1)
  const ports = await createStudioDraftPorts({ stateRoot }, 'instance'), snapshot = await ports.sources.open(copied.baseSnapshot)
  assert.deepEqual(await snapshot.fs.readBytes(join(snapshot.root, 'assets/kit.bin')), binary)
  const mount = await ports.sources.open(copied.mounts[0].bundle.source.snapshot)
  assert.deepEqual(await mount.fs.readBytes(join(mount.root, 'assets/opaque.bin')), binary)
  assert.ok(!(await instances.read(copied.id)).files.some(file => file.path.startsWith('skills/')))
  const before = await instances.readFile({ id: copied.id, path: 'mindset.md' })
  // An unrelated broken installation must not prevent reading a saved source.
  f.contents.set('bad@1.0', { ...f.content, resourceRoot: BAD, skill: { ...f.content.skill, name: 'bad', catalogName: 'bad' } })
  assert.equal((await instances.read(copied.id)).revision, copied.revision)
  assert.equal((await instances.readFile({ id: copied.id, path: 'mindset.md' })).content, before.content)
})

test('capture shares containment, rejects escape instead of viewer skipping, and preserves viewer UTF-8/1MiB limit', async () => {
  const f = await fixture(), outside = '/outside/secret'; f.fs.files.set(outside, Buffer.from('secret'))
  f.fs.files.set(B + '/escape.md', Buffer.from('alias')); f.fs.aliases.set(B + '/escape.md', outside)
  const source = await openInstalledSourceFiles(f.fs, B)
  assert.ok(!(await source.listFiles(B)).includes('escape.md'), 'existing viewer behavior remains')
  await assert.rejects(source.captureTree(), /source_forbidden/)
  assert.ok(!f.fs.calls.some(([op, path]) => op === 'readBytes' && path === outside))
  f.fs.files.delete(B + '/escape.md'); f.fs.aliases.clear()
  f.fs.files.set(B + '/big.bin', Buffer.alloc(1024 * 1024 + 1, 255))
  const captured = await source.captureTree(); assert.equal(bytesAt({ files: captured }, 'big.bin').length, 1024 * 1024 + 1)
  await assert.rejects(source.readFile('big.bin'), /kit_file.too_large/)
  await assert.rejects(source.readFile('assets/opaque.bin'), /kit_file.binary/)
  await assert.rejects(source.readFile('../secret'), /kit_file.path_forbidden/)
  assert.equal((await source.readFile('reference/method.md')).content, bundleFiles['reference/method.md'])
})

test('technical directories are excluded for Kit and Bundle captures without losing authored hidden files', async () => {
  for (const kind of ['Kit', 'Bundle']) {
    const { fs } = memoryFs({ '/root/.git/config': 'git', '/root/Node_Modules/pkg/a': 'dependency', '/root/.authored': 'keep', '/root/method.md': 'method' })
    const source = await openInstalledSourceFiles(fs, '/root', kind), files = await source.captureTree()
    assert.deepEqual(files.map(file => file.path), ['.authored', 'method.md'])
    assert.ok(!fs.calls.some(([op, path]) => op === 'readBytes' && /config|dependency/.test(path)))
  }
})

test('capture rejects invalid entries, special files and repeated directory identity without partial success', async t => {
  for (const kind of ['traversal', 'duplicate', 'other', 'cycle']) await t.test(kind, async () => {
    const { fs } = memoryFs({ '/root/a': 'a' }), source = await openInstalledSourceFiles(fs, '/root')
    const original = fs.listDir
    fs.listDir = async target => kind === 'traversal' ? [{ name: '../outside', type: 'file', target: fs.target('/root/a') }]
      : kind === 'duplicate' ? [...await original(target), ...await original(target)]
      : kind === 'cycle' ? [{ name: 'loop', type: 'directory', target: fs.target('/root') }]
      : [{ name: 'special', type: 'other', target: fs.target('/root/a') }]
    if (kind === 'other') { const stat = fs.stat; fs.stat = async target => { const info = await stat(target); return info?.type === 'file' ? { ...info, type: 'other' } : info } }
    await assert.rejects(source.captureTree(), /source_invalid/)
  })
})

test('capture bounds total bytes/file count/entries/depth and detects changing files', async t => {
  for (const kind of ['bytes', 'files', 'entries', 'depth', 'changed']) await t.test(kind, async () => {
    const seed = kind === 'files' ? Object.fromEntries(Array.from({ length: 4097 }, (_, i) => ['/root/f' + i, '']))
      : kind === 'depth' ? { ['/root/' + 'd/'.repeat(32) + 'a']: 'a' } : { '/root/a': 'a' }
    const { fs } = memoryFs(seed), source = await openInstalledSourceFiles(fs, '/root')
    if (kind === 'bytes') { const stat = fs.stat; fs.stat = async target => { const info = await stat(target); return info?.type === 'file' ? { ...info, size: 64 * 1024 * 1024 + 1 } : info } }
    if (kind === 'entries') fs.listDir = async () => Array.from({ length: 20001 }, (_, i) => ({ name: 'f' + i, type: 'file', target: fs.target('/root/a') }))
    if (kind === 'changed') { const read = fs.readBytes; fs.readBytes = async (...args) => { const bytes = await read(...args); fs.versions.set('/root/a', 'v2'); return bytes } }
    await assert.rejects(source.captureTree(), kind === 'changed' ? /source_changed/ : /source_limit/)
  })
})

test('listed metadata rejects known file/directory drift before returning a capture', async t => {
  for (const kind of ['file-version', 'file-size', 'directory-version', 'directory-after-first-stat', 'size-without-stat-size']) await t.test(kind, async () => {
    const directory = kind.startsWith('directory'), file = directory ? '/root/d/a' : '/root/a'
    const { fs } = memoryFs({ [file]: 'new' }), source = await openInstalledSourceFiles(fs, '/root')
    const list = fs.listDir, stat = fs.stat
    fs.listDir = async target => (await list(target)).map(entry => {
      if (directory && entry.type === 'directory' && kind !== 'directory-after-first-stat') return { ...entry, version: 'v1' }
      if (!directory && entry.type === 'file') return { ...entry, ...(kind === 'file-version' ? { version: 'v1' } : { size: 2 }) }
      return entry
    })
    if (kind === 'file-version') fs.versions.set(file, 'v2')
    if (kind === 'directory-version') fs.versions.set('/root/d', 'v2')
    if (kind === 'directory-after-first-stat') {
      let first = true
      fs.stat = async target => {
        const info = await stat(target)
        if (first && target.targetKey === fs.target('/root/d').targetKey) { first = false; fs.versions.set('/root/d', 'v2') }
        return info
      }
    }
    if (kind === 'size-without-stat-size') fs.stat = async target => { const info = await stat(target); if (info?.type !== 'file') return info; const { size, ...unknownSize } = info; return unknownSize }
    await assert.rejects(source.captureTree(), error => error.code === 'studio.source_changed')
    if (['file-version', 'file-size', 'directory-version'].includes(kind)) assert.ok(!fs.calls.some(([op]) => op === 'readBytes'), 'known listing/first-stat conflicts fail before byte reads')
  })
})

test('listed optional metadata accepts absent/matching values and an unknown stat size without inventing values', async t => {
  for (const kind of ['absent', 'matching', 'listed-size-stat-unknown']) await t.test(kind, async () => {
    const { fs } = memoryFs({ '/root/d/a': binary }), source = await openInstalledSourceFiles(fs, '/root'), list = fs.listDir, stat = fs.stat
    if (kind !== 'absent') fs.listDir = async target => (await list(target)).map(entry => ({ ...entry,
      ...(kind === 'matching' ? { version: 'v1' } : {}), ...(entry.type === 'file' ? { size: binary.length } : {}) }))
    if (kind === 'listed-size-stat-unknown') fs.stat = async target => { const info = await stat(target); if (info?.type !== 'file') return info; const { size, ...unknownSize } = info; return unknownSize }
    assert.deepEqual(bytesAt({ files: await source.captureTree() }, 'd/a'), binary)
  })
})

test('selected complete Bundle above 16 MiB survives capture, composition, save and retained reopen', async t => {
  const f = await fixture(), stateRoot = await state(t)
  const bytes = Buffer.alloc(24 * 1024 * 1024, 0xa5)
  f.fs.files.set(B + '/assets/large.bin', bytes)
  const instances = await createStudioInstances({ stateRoot, ...f.adapters })
  const record = await instances.copy({ kind: 'bundle', bundle: pin })
  const content = bundleFiles['reference/method.md'] + '\nSaved after complete capture.\n'
  const saved = await instances.saveFile({ id: record.id, expectedRevision: record.revision, path: 'reference/method.md', content })
  assert.equal(saved.revision, record.revision + 1)
  await assert.rejects(instances.saveFile({ id: record.id, expectedRevision: record.revision, path: 'reference/method.md', content: 'stale' }), /changed/)
  const ports = await createStudioDraftPorts({ stateRoot }, 'instance')
  const snapshot = await ports.sources.open(record.baseSnapshot)
  assert.deepEqual(await snapshot.fs.readBytes(join(snapshot.root, 'assets/large.bin')), bytes)
  f.fs.files.clear(); f.fs.calls.length = 0
  const reopened = await createStudioInstances({ stateRoot, ...f.adapters })
  assert.equal((await reopened.readFile({ id: saved.id, path: 'reference/method.md' })).content, content)
  assert.equal((await reopened.read(saved.id)).files.find(file => file.path === 'assets/large.bin').bytes, bytes.length)
  assert.equal(f.fs.calls.length, 0, 'saved source does not fall back to the installed tree')
})
