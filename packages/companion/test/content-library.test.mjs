import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'
import { writeContentCatalog } from '../../core/test/fixtures/content-catalog.mjs'
import { DesignProjectManager, loadDesignKit, DESIGN_INTERACTIVE_GUIDANCE } from '../../core/lib/index.js'
import { companionFs, openCompanionProject } from '../src/project.mjs'
import { assertCompanionKitContributions, createCompanionContentLibrary } from '../src/content-library.mjs'
import { createCompanionStudio } from '../src/studio.mjs'

test('Companion reopens the retained exact closure after editable Kit and Bundle sources disappear', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-content-library-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const original = join(root, 'source')
  const source = await writeContentCatalog(original)
  const compiled = await loadDesignKit(companionFs, original, { sourceId: 'companion:explicit-kit' })
  const kitRoot = join(root, 'installed/kits/catalog_fixture')
  await cp(source.kitRoot, kitRoot, { recursive: true })
  await cp(join(original, 'bundles'), join(root, 'installed/bundles'), { recursive: true })
  await writeFile(join(kitRoot, 'kit.yaml'), stringify({ version: 1, mounts: compiled.skills.map(skill => ({
    bindingKey: skill.name, name: skill.name, version: String(skill.version),
  })) }))
  const options = { fs: companionFs, kitRoot, stateRoot: join(root, 'state') }
  const library = createCompanionContentLibrary(options)
  const kit = await library.store.retainKitClosure(kitRoot, { sourceId: 'companion:explicit-kit', resolveBundle: async pin => (await import('../../core/lib/index.js')).loadDesignBundle(companionFs, { rootDir: join(root, 'installed/bundles', pin.name), sourceId: 'companion:explicit-kit' }, pin) })
  const pin = { name: kit.name, version: String(kit.version) }
  const first = kit.skills[0], before = await readFile(join(first.resourceRoot, 'SKILL.md'))
  await rm(join(root, 'installed'), { recursive: true })
  const reopened = await createCompanionContentLibrary(options).resolveProject(pin)
  assert.equal(reopened.name, pin.name)
  assert.equal(String(reopened.version), pin.version)
  assert.equal(reopened.skills.length, compiled.skills.length)
  assert.deepEqual(await readFile(join(reopened.skills[0].resourceRoot, 'SKILL.md')), before)
  assert.equal(reopened.skills[0].authority, first.authority)
  for (const name of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
    const expected = await readFile(join(original, name))
    assert.deepEqual(await readFile(join(reopened.sourceRoot, name)), expected)
    for (const bundle of reopened.skills) assert.deepEqual(await readFile(join(bundle.resourceRoot, name)), expected)
  }
})

test('Bundle catalog exposes the retained Mindset for an explicit package root with nested content', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-package-mindset-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = await writeContentCatalog(join(root, 'installed-package'), { name: 'nested_fixture' })
  const kitRoot = source.root
  const sourceMindset = await readFile(join(source.kitRoot, 'mindset.md'), 'utf8')
  await assert.rejects(readFile(join(kitRoot, 'mindset.md')), { code: 'ENOENT' })
  const installed = await loadDesignKit(companionFs, kitRoot, { sourceId: 'companion:explicit-kit' })
  const projectRoot = join(root, 'project')
  await new DesignProjectManager().create({ root: projectRoot, name: 'Nested package Mindset',
    knowledge: { provider: 'ladybug-wasm' }, kit: { name: installed.name, version: installed.version } })
  const api = await openCompanionProject({ projectRoot, kitRoot, stateRoot: join(root, 'state'),
    connection: { host: 'codex', threadId: 'package-mindset-test', send: async () => ({ accepted: true }) } })
  const catalog = await api.listSkills()
  assert.equal(catalog.mindset, installed.name)
  assert.equal(catalog.runMode, 'interactive')
  assert.equal(catalog.interactionGuidance, DESIGN_INTERACTIVE_GUIDANCE)
  assert.equal(catalog.skills.length, installed.skills.length)
  assert.equal(catalog.mindsetMethod, join(api.installedKit.sourceRoot, 'mindset.md'))
  assert.notEqual(catalog.mindsetMethod, join(kitRoot, 'mindset.md'))
  assert.equal(await readFile(catalog.mindsetMethod, 'utf8'), sourceMindset)
  const prepared = await api.prepareBundle({ skill: catalog.skills[0].id })
  assert.equal(catalog.mindsetMethod, prepared.mindset)
  const withMode = sourceMindset.replace('---\n', '---\nrun_mode: interactive\n')
  await writeFile(catalog.mindsetMethod, withMode.replace('run_mode: interactive', 'run_mode: unexpected'))
  await assert.rejects(api.listSkills(), /run_mode.*unexpected/)
  await writeFile(catalog.mindsetMethod, withMode)
  assert.equal((await api.listSkills()).runMode, 'interactive')
  assert.equal(await readFile(join(source.kitRoot, 'mindset.md'), 'utf8'), sourceMindset)
})

// Real source adapters and a fresh CLI process; no native model or installed-package claim.
const execute = promisify(execFile)
const cli = fileURLToPath(new URL('../src/plugin-cli.mjs', import.meta.url))
async function contentFixture(root, name, { version = '1.9', native = false, sentinel, bundleName = `${name}_alpha` } = {}) {
  const kitRoot = join(root, name, version)
  const files = {
    'package.json': JSON.stringify({ name: `fixture-${name}`, designSystem: { kit: {
      root: `kits/${name}`, mindset: `kits/${name}/mindset.md`, manifest: `kits/${name}/kit.yaml`, bundles: 'bundles',
    } } }),
    [`kits/${name}/mindset.md`]: `---\nname: ${name}\nversion: "${version}"\n---\n<design_skills>\n## alpha\nRead the retained alpha method.\n</design_skills>\n`,
    [`kits/${name}/kit.yaml`]: `version: 1\nmounts:\n  - {bindingKey: alpha, name: ${bundleName}, version: "1.0"}\n`,
    [`kits/${name}/LICENSE`]: 'Synthetic fixture license\n',
    [`kits/${name}/NOTICE`]: 'Synthetic fixture notice\n',
    [`bundles/${bundleName}/SKILL.md`]: '---\nname: alpha\ndescription: Retained alpha fixture\n---\nRead [output](reference/artifact-contract.md).\n',
    [`bundles/${bundleName}/skill.yaml`]: stringify({ identity: bundleName, name: 'alpha', version: '1.0',
      title: { zh: 'Alpha', en: 'Alpha' }, label: { zh: 'Alpha', en: 'Alpha' },
      presentation: native ? { mode: 'native', renderer: 'fixture.alpha.panel/v1' } : { mode: 'declarative' },
      execution: { handoff: 'none' },
    }),
    [`bundles/${bundleName}/schema.yaml`]: 'type: object\nproperties:\n  summary: {type: string}\n',
    [`bundles/${bundleName}/validation.yaml`]: 'skill: alpha\nrules:\n  - id: summary\n    scope: [completion]\n    code: alpha.summary\n    message: Summary required\n    check: {non_empty_string: summary}\n',
    [`bundles/${bundleName}/reference/artifact-contract.md`]: '# Retained output\r\nCanonical alpha/alpha.json contains summary.\r\n',
    [`bundles/${bundleName}/reference/sample.bin`]: Buffer.from([0, 255, 128, 42]),
    [`bundles/${bundleName}/assets/pixel.png`]: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    [`bundles/${bundleName}/LICENSE`]: 'Synthetic fixture license\n',
    [`bundles/${bundleName}/NOTICE`]: 'Synthetic fixture notice\n',
    ...(sentinel ? { [`bundles/${bundleName}/scripts/never-run.mjs`]: `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(sentinel)}, 'unexpected execution')\nthrow new Error('Content adoption must stay inert')\n` } : {}),
    ...(!native ? { [`bundles/${bundleName}/panel.yaml`]: stringify({ version: 1, panel_kind: 'document', sections: [], fields: [],
      ui: { component: 'stack', id: 'alpha', children: [{ component: 'text_block', id: 'guidance', text: 'Retained fixture panel' }] },
    }) } : {}),
  }
  for (const [path, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(kitRoot, path)), { recursive: true })
    await writeFile(join(kitRoot, path), bytes)
  }
  return { kitRoot, files, bundleName }
}
async function studioFixture(kitRoot, stateRoot) {
  const library = createCompanionContentLibrary({ fs: companionFs, kitRoot, stateRoot })
  const kit = await library.loadInstalled()
  return { library, kit, studio: await createCompanionStudio(kit, kitRoot, stateRoot, library) }
}
async function exportAndImport(author, receiver) {
  const source = await author.studio.exportContentArchive({ kind: 'kit', pin: { name: author.kit.name, version: author.kit.version },
    provenance: { source: 'fixture:independent-author', license: 'Synthetic fixture only' } })
  const archive = receiver.studio.readArchive({ source })
  return { instance: await receiver.studio.importInstanceSources({ kind: archive.kind, title: archive.title,
    files: archive.files.map(({ path, base64 }) => ({ path, base64 })) }) }
}
function commandFixture(kitRoot, stateRoot, projectsRoot) {
  const env = { ...process.env, CODEX_THREAD_ID: undefined, CODEX_APP_TOOLS_PIPE_PATH: undefined }
  return async input => JSON.parse((await execute(process.execPath, ['--experimental-transform-types', cli, 'command',
    '--kit', kitRoot, '--state-root', stateRoot, '--projects-root', projectsRoot,
    '--host', 'codex', '--thread', 'isolated-retained-selection', '--input', input], { env, timeout: 30_000 })).stdout)
}

for (const retained of [false, true]) {
  test(`current Kit selection captures installed Bundle sources with ${retained ? 'retained history' : 'fresh state'}`, async t => {
    const root = await mkdtemp(join(tmpdir(), 'companion-retained-selection-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const installed = await contentFixture(root, 'current_fixture')
    const stateRoot = join(root, 'state')
    const library = createCompanionContentLibrary({ fs: companionFs, kitRoot: installed.kitRoot, stateRoot })
    const bundleRoot = join(installed.kitRoot, 'bundles', installed.bundleName)
    const original = await readFile(join(bundleRoot, 'SKILL.md'))
    const historical = retained ? await library.store.retainBundle(bundleRoot, { sourceId: 'fixture:historical' }) : undefined
    await writeFile(join(bundleRoot, 'SKILL.md'), original + '\nCurrent installed method.\n')
    const selected = await library.latestInstalled('current_fixture')
    assert.match(selected.skills[0].content, /Current installed method/)
    assert.notEqual(selected.skills[0].sourceId, 'fixture:historical')
    if (historical) assert.deepEqual(await readFile(join(historical.resourceRoot, 'SKILL.md')), original)
    const command = commandFixture(installed.kitRoot, stateRoot, join(root, 'projects'))
    await command('new Retained upgrade selection')
    const result = await command('kit current_fixture')
    assert.equal(result.selected.kit.name, 'current_fixture')
  })
}

for (const retained of [false, true]) {
  test(`installed Kit and standalone previews preserve text and opaque resources with ${retained ? 'retained history' : 'fresh state'}`, async t => {
    const root = await mkdtemp(join(tmpdir(), 'companion-retained-preview-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const installed = await contentFixture(root, 'preview_current')
    const stateRoot = join(root, 'state')
    const library = createCompanionContentLibrary({ fs: companionFs, kitRoot: installed.kitRoot, stateRoot })
    const bundleRoot = join(installed.kitRoot, 'bundles', installed.bundleName)
    const historical = retained ? await library.store.retainBundle(bundleRoot, { sourceId: 'fixture:historical' }) : undefined
    const panel = await readFile(join(bundleRoot, 'panel.yaml'), 'utf8')
    await writeFile(join(bundleRoot, 'panel.yaml'), panel.replace('Retained fixture panel', 'Current installed panel'))
    const kit = await library.loadInstalled()
    const studio = await createCompanionStudio(kit, installed.kitRoot, stateRoot, library)
    const bundle = { name: installed.bundleName, version: '1.0' }
    for (const input of [{}, { kit: { name: kit.name, version: String(kit.version) } }]) {
      const result = await studio.previewInstalledPanel({ ...input, bundle, revision: 0, sampleSource: '{"summary":"Preview"}' })
      assert.deepEqual(result.diagnostics, [])
      assert.ok(JSON.stringify(result.preview).includes('Current installed panel'))
    }
    if (historical) assert.equal(await readFile(join(historical.resourceRoot, 'panel.yaml'), 'utf8'), panel)
    for (const path of ['reference/sample.bin', 'assets/pixel.png']) {
      assert.deepEqual(await readFile(join(bundleRoot, path)), installed.files[`bundles/${installed.bundleName}/${path}`])
    }
  })
}

test('installed Bundle reads still reject traversal and source symlinks with retained history', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-retained-confinement-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = await contentFixture(root, 'confined_current')
  const { library, kit, studio } = await studioFixture(installed.kitRoot, join(root, 'state'))
  await library.store.retainBundle(kit.skills[0].resourceRoot, { sourceId: 'fixture:historical' })
  const outside = join(root, 'outside.md')
  await writeFile(outside, 'Synthetic private source outside the registered Bundle.')
  await symlink(outside, join(kit.skills[0].resourceRoot, 'reference', 'external.md'))
  const pin = { name: installed.bundleName, version: '1.0' }
  assert.deepEqual((await studio.readBundleFile({ ...pin, path: 'SKILL.md' })).diagnostics, [])
  for (const path of ['../../outside.md', 'reference/external.md']) {
    const rejected = await studio.readBundleFile({ ...pin, path })
    assert.equal(rejected.file, undefined)
    assert.ok(rejected.diagnostics.length > 0)
  }
  assert.equal(await readFile(outside, 'utf8'), 'Synthetic private source outside the registered Bundle.')
})

test('ordinary binary assets survive source import, S2 Kit edit, preview and durable reopen', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-binary-draft-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const base = await contentFixture(root, 'receiver_base')
  const sentinel = join(root, 'script-executed')
  const donor = await contentFixture(root, 'binary_donor', { bundleName: 'alpha', sentinel })
  const stateRoot = join(root, 'receiver-state')
  const receiver = await studioFixture(base.kitRoot, stateRoot)
  const author = await studioFixture(donor.kitRoot, join(root, 'author-state'))
  const adopted = await exportAndImport(author, receiver)
  const mindset = await receiver.studio.readInstanceFile({ id: adopted.instance.id, path: 'mindset.md' })
  const copy = await receiver.studio.saveInstanceFile({ id: adopted.instance.id, expectedRevision: 0,
    path: 'mindset.md', content: mindset.content + '\n<!-- Retained binary working-copy edit -->\n' })
  await rm(donor.kitRoot, { recursive: true })
  await rm(join(root, 'author-state'), { recursive: true })
  const reopened = await studioFixture(base.kitRoot, stateRoot)
  assert.deepEqual(await reopened.studio.readInstance({ id: copy.id }), copy)
  const preview = await reopened.studio.previewInstance({ id: copy.id, expectedRevision: 1,
    bundle: { name: 'alpha', version: '1.0' }, sampleSource: '{"summary":"Binary retained"}' })
  assert.deepEqual(preview.diagnostics, [])
  assert.equal(preview.preview.sample.summary, 'Binary retained')
  const exported = JSON.parse(await reopened.studio.exportContentArchive({ id: copy.id, expectedRevision: copy.revision, provenance: { source: 'fixture:binary', license: 'Synthetic fixture' } }))
  for (const path of ['reference/sample.bin', 'assets/pixel.png']) {
    const file = exported.files.find(file => file.path.endsWith('/' + path))
    assert.deepEqual(Buffer.from(file.base64, 'base64'), donor.files[`bundles/alpha/${path}`])
  }
  await assert.rejects(readFile(sentinel), { code: 'ENOENT' }, 'export/import/adopt/preview never execute scripts')
})

test('adopting native IDs stays inert and cannot borrow another Bundle authority at selection', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-adopt-native-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const base = await contentFixture(root, 'receiver_native', { native: true })
  const donor = await contentFixture(root, 'untrusted_native', { native: true })
  const stateRoot = join(root, 'receiver-state')
  const receiver = await studioFixture(base.kitRoot, stateRoot)
  const adopted = await exportAndImport(await studioFixture(donor.kitRoot, join(root, 'author-state')), receiver)
  const command = commandFixture(base.kitRoot, stateRoot, join(root, 'projects'))
  await command('new Native trust')
  await assert.rejects(command('mindset ' + adopted.instance.kit.name), /required Host native Panel contribution.*Bundle authority/)
  assert.equal((await command('status')).selected.kit, undefined)
  assert.equal((await command('mindset receiver_native')).selected.kit.name, 'receiver_native')
})

test('selection contribution guard binds every executable reference to its installed authority', () => {
  const references = [
    { skillManifest: { runtime: { driver: 'fixture.runtime/v1' } } },
    { skillManifest: { presentation: { mode: 'native', renderer: 'fixture.panel/v1' } } },
    { skillManifest: { capabilities: ['fixture.capability/v1'] } },
    { validationDocument: { rules: [{ check: { driver: 'fixture.validation/v1' } }] } },
  ]
  for (const metadata of references) {
    const kit = authority => ({ skills: [{ authority, metadata }] })
    assert.doesNotThrow(() => assertCompanionKitContributions(kit('trusted'), kit('trusted')))
    assert.throws(() => assertCompanionKitContributions(kit('imported'), kit('trusted')), /required Host.*contribution/)
    assert.throws(() => assertCompanionKitContributions(kit('trusted'), { skills: [] }), /required Host.*contribution/)
  }
  assert.doesNotThrow(() => assertCompanionKitContributions({ skills: [{ authority: 'imported', metadata: {
    skillManifest: { presentation: { mode: 'declarative' }, semantic_capabilities: ['fixture.semantic/v1'] },
  } }] }, { skills: [] }))
})

test('mindset name discovery tolerates conflicting same-pin source without retaining it', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-readonly-catalog-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = await writeContentCatalog(join(root, 'content'))
  const library = createCompanionContentLibrary({ fs: companionFs, kitRoot: source.kitRoot, stateRoot: join(root, 'state') })
  const installed = await library.loadInstalled()
  const mindset = join(source.kitRoot, 'mindset.md')
  const original = await readFile(mindset, 'utf8')
  await writeFile(mindset, original + '\nChanged mutable method at the same version.\n')
  const reader = createCompanionContentLibrary({ fs: companionFs, kitRoot: source.kitRoot, stateRoot: join(root, 'state') })
  assert.ok((await reader.availableMindsetNames()).includes(installed.name))
  assert.match((await reader.loadInstalled()).mindsetSource, /Changed mutable method/)
})

test('an untouched local capture yields to the updated installation for new projects', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-shadow-selection-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = await contentFixture(root, 'shadow_fixture')
  const stateRoot = join(root, 'state')
  const library = createCompanionContentLibrary({ fs: companionFs, kitRoot: installed.kitRoot, stateRoot })
  const kit = await library.loadInstalled(), pin = { name: kit.name, version: String(kit.version) }
  const studio = await createCompanionStudio(kit, installed.kitRoot, stateRoot, library)
  const working = await studio.editCurrentInstance({ kind: 'kit', kit: pin })
  assert.equal(working.freshness.state, 'fresh')
  const bundleRoot = join(installed.kitRoot, 'bundles', installed.bundleName)
  await writeFile(join(bundleRoot, 'SKILL.md'), await readFile(join(bundleRoot, 'SKILL.md'), 'utf8') + '\nUpdated installed method.\n')
  await library.reloadInstalled()
  assert.equal((await library.availableKits()).filter(item => item.name === pin.name).length, 1)
  const selected = await library.latestInstalled(pin.name)
  assert.match(selected.skills[0].content, /Updated installed method/)
  const projectKit = await library.selectKit(pin)
  assert.match(projectKit.skills[0].content, /Updated installed method/)
  const local = await library.loadCurrentKit(pin)
  assert.doesNotMatch(local.skills[0].content, /Updated installed method/)
  const command = commandFixture(installed.kitRoot, stateRoot, join(root, 'projects'))
  await command('new Installed replacement project')
  const result = await command('kit shadow_fixture')
  assert.equal(result.selected.kit.name, pin.name)
  assert.match(await readFile(join(result.selected.root, 'design_kit', 'bundles', installed.bundleName, 'SKILL.md'), 'utf8'), /Updated installed method/)
})

test('local freshness follows installed revisions and only rebases an unedited working copy', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-local-freshness-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = await contentFixture(root, 'freshness_fixture')
  const stateRoot = join(root, 'state')
  const first = await studioFixture(installed.kitRoot, stateRoot)
  const pin = { name: first.kit.name, version: String(first.kit.version) }
  const current = await first.studio.editCurrentInstance({ kind: 'kit', kit: pin })
  assert.equal(current.freshness.state, 'fresh')
  assert.equal(current.baseline.origin, 'installed')
  assert.equal(current.baseline.snapshot, current.baseSnapshot)
  assert.match(current.baseline.kit.revision, /^[a-f0-9]{64}$/)
  assert.equal(current.baseline.bundles.length, 1)
  const bundleRoot = join(installed.kitRoot, 'bundles', installed.bundleName)
  await writeFile(join(bundleRoot, 'SKILL.md'), await readFile(join(bundleRoot, 'SKILL.md'), 'utf8') + '\nUpdated installed method.\n')
  const replacement = await studioFixture(installed.kitRoot, stateRoot)
  const updated = await replacement.studio.readInstance({ id: current.id })
  assert.equal(updated.freshness.state, 'update-available')
  assert.deepEqual(updated.freshness.changedBundles, [installed.bundleName])
  assert.equal(updated.baseSnapshot, current.baseSnapshot)
  const adopted = await replacement.studio.adoptInstanceBaseline({ id: current.id, expectedRevision: updated.revision })
  assert.equal(adopted.freshness.state, 'fresh')
  assert.equal(adopted.baseSnapshot, adopted.baseline.snapshot)
  const adoptedMethod = (await replacement.studio.loadCurrentKit(pin)).skills[0].content
  assert.match(adoptedMethod, /Updated installed method/)
  await replacement.studio.saveInstanceFile({ id: adopted.id, expectedRevision: adopted.revision, path: 'mindset.md', content: '# Locally revised mindset\n' })
  const diverged = await replacement.studio.readInstance({ id: adopted.id })
  assert.equal(diverged.freshness.state, 'diverged')
  await assert.rejects(replacement.studio.adoptInstanceBaseline({ id: adopted.id, expectedRevision: diverged.revision }), /local changes/)
})

test('the Companion command switches an existing project to a local Kit and reloads its actual methods', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-switch-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const installed = await contentFixture(root, 'installed_source')
  const other = await contentFixture(root, 'other_source')
  const stateRoot = join(root, 'state'), kitRoot = installed.kitRoot
  const receiver = await studioFixture(kitRoot, stateRoot)
  await writeFile(join(other.kitRoot, 'bundles', other.bundleName, 'SKILL.md'),
    other.files[`bundles/${other.bundleName}/SKILL.md`] + '\nMethod from the second Kit.\n')
  const { instance } = await exportAndImport(await studioFixture(other.kitRoot, join(root, 'author')), receiver)
  const command = commandFixture(kitRoot, stateRoot, join(root, 'projects'))
  const created = await command('new Switch')
  const initial = await command('kit installed_source')
  const projectRoot = initial.selected.root
  const open = () => openCompanionProject({ projectRoot, kitRoot, stateRoot,
    connection: { host: 'codex', threadId: 'isolated-retained-selection', send: async () => ({ accepted: true }) } })
  const running = await open()
  const selected = await command('kit ' + instance.kit.name)
  assert.equal(selected.selected.projectId, created.selected.projectId)
  assert.equal(selected.selected.kit.name, instance.kit.name)
  for (const api of [running, await open()]) {
    assert.equal((await api.listSkills()).mindset, instance.kit.name)
    assert.match(api.installedKit.skills[0].content, /Method from the second Kit/)
    assert.equal(api.installedKit.sourceRoot, join(projectRoot, 'design_kit/kit'))
  }
  await command('kit installed_source')
  assert.equal((await running.listSkills()).mindset, 'installed_source')
  assert.doesNotMatch(running.installedKit.skills[0].content, /Method from the second Kit/)
})
