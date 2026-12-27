import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile, lstat, realpath, stat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createStudioInstances } from '../src/studio-instances.mjs'
import { join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'
import { loadDesignBundle, deriveDesignBundleAuthorityId, parseFrontmatter } from 'dsh-design-core'
import { createStudioInstanceAdapters } from '../src/studio-instance-composition.mjs'
import { prepareStudioPanelPreview } from '../../studio/src/panel-preview.ts'

const packageRoot = fileURLToPath(new URL('../../skills-web-app/', import.meta.url))
const originalPin = { name: 'business_rules', version: '1.0' }
const otherPin = { name: 'smart_questions', version: '1.1' }
const kitPin = { name: 'web_app', version: '1.1' }
const sourceId = 'trusted:studio-adapter-test'
const entry = (path, text) => ({ path, base64: Buffer.from(text).toString('base64') })
const textOf = (files, path) => Buffer.from(files.find(file => file.path === path).base64, 'base64').toString('utf8')
async function captureDirectory(root) {
  const entries = []
  async function walk(path) {
    for (const name of (await readdir(path)).sort()) {
      const file = join(path, name), info = await lstat(file)
      assert.equal(info.isSymbolicLink(), false)
      if (info.isDirectory()) await walk(file)
      else entries.push({ path: relative(root, file).replaceAll('\\', '/'), base64: (await readFile(file)).toString('base64') })
    }
  }
  await walk(root); return entries
}
async function fixture() {
  const bundleFiles = new Map(await Promise.all([originalPin, otherPin].map(async pin => [pin.name, await captureDirectory(join(packageRoot, 'bundles', pin.name))])))
  const owned = await captureDirectory(join(packageRoot, 'kits/web_app'))
  const choices = [originalPin, otherPin].map(pin => {
    const files = bundleFiles.get(pin.name), manifest = parse(textOf(files, 'skill.yaml'))
    const zh = JSON.parse(textOf(files, 'locales/zh-CN.json')), en = JSON.parse(textOf(files, 'locales/en-US.json'))
    return { ...pin, title: manifest.title, runtimeName: manifest.name,
      description: parseFrontmatter(textOf(files, 'SKILL.md'), 'SKILL.md').meta.description,
      displayDescription: { zh: zh.bundleDescription, en: en.bundleDescription } }
  })
  let projected
  const trusted = {
    async listBundles() { return structuredClone(choices) },
    async captureBundle(pin) {
      if (!choices.some(item => item.name === pin.name && item.version === pin.version)) throw new Error('Missing exact fixture source')
      return { files: structuredClone(bundleFiles.get(pin.name)), sourceId }
    },
    async captureKit(pin) { assert.deepEqual(pin, kitPin); return { files: projected } },
  }
  const adapters = createStudioInstanceAdapters(trusted)
  projected = await adapters.composition.projectMounts({ kit: kitPin, kitFiles: owned, mounts: [{ bindingKey: originalPin.name, ...originalPin }] })
  return { ...adapters, trusted, owned, projected, bundleFiles }
}
const mountsFor = (...pins) => pins.map(pin => ({ bindingKey: pin.runtimeName ?? pin.name, bundle: { name: pin.name, version: pin.version } }))

test('catalog reuses loaded Bundle titles, runtime names and exact Kit mounts', async () => {
  const f = await fixture(), before = structuredClone([...f.bundleFiles])
  const catalog = await f.catalog.listBundles()
  assert.deepEqual(catalog.map(item => item.name), [originalPin.name, otherPin.name])
  assert.deepEqual(catalog[0].title, { zh: '业务规则', en: 'Business Rules' })
  assert.equal(catalog[0].runtimeName, originalPin.name)
  assert.equal(catalog[0].description, parseFrontmatter(textOf(f.bundleFiles.get(originalPin.name), 'SKILL.md'), 'SKILL.md').meta.description)
  const english = JSON.parse(textOf(f.bundleFiles.get(originalPin.name), 'locales/en-US.json'))
  const chinese = JSON.parse(textOf(f.bundleFiles.get(originalPin.name), 'locales/zh-CN.json'))
  assert.deepEqual(catalog[0].displayDescription, { zh: chinese.bundleDescription, en: english.bundleDescription })
  const captured = await f.catalog.captureKit(kitPin)
  assert.deepEqual(captured.mounts, [{ bindingKey: originalPin.name, ...originalPin }])
  assert.ok(captured.files.every(file => !file.path.startsWith('skills/')))
  await f.composition.validateKit({ kit: kitPin, kitFiles: captured.files, mounts: mountsFor(originalPin), resolveBundle: pin => f.catalog.captureBundle(pin) })
  assert.deepEqual([...f.bundleFiles], before)
  assert.equal(typeof f.composition.preview, 'function', 'retained preview uses the actual Core loaders by default')
})

test('fork changes only identity; real loader preserves runtime paths and cannot inherit original authority', async () => {
  const f = await fixture(), original = f.bundleFiles.get(originalPin.name)
  const binary = { path: 'reference/preserved.bin', base64: Buffer.from([0, 255, 128, 13, 10]).toString('base64') }
  const files = [...original, binary, entry('scripts/never-run.mjs', 'throw new Error("Studio must not execute Bundle scripts")\n')], forkPin = { name: 'local_bundle_storage_test', version: '1.0' }
  const fork = await f.composition.forkBundle({ files, from: originalPin, to: forkPin, runtimeName: originalPin.name })
  for (const file of files) if (file.path !== 'skill.yaml') assert.deepEqual(fork.find(item => item.path === file.path), file)
  const manifest = parse(textOf(fork, 'skill.yaml'))
  assert.equal(manifest.name, originalPin.name)
  assert.equal(manifest.identity, forkPin.name)
  assert.ok(textOf(fork, 'skill.yaml').endsWith(textOf(original, 'skill.yaml').slice(textOf(original, 'skill.yaml').indexOf('name:'))))
  const root = resolve('/adapter-fork-test'), map = new Map(fork.map(file => [resolve(root, file.path), Buffer.from(file.base64, 'base64')]))
  const fs = {
    async readText(path) { return map.get(path)?.toString('utf8') },
    async listDir(path) { const prefix = `${path}/`; return [...new Set([...map.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length).split('/')[0]))] },
    async isDirectory(path) { return [...map.keys()].some(key => key.startsWith(`${path}/`)) },
  }
  const compiled = await loadDesignBundle(fs, { rootDir: root, sourceId: `local:bundle:${forkPin.name}` }, forkPin)
  assert.equal(compiled.skill.name, originalPin.name)
  assert.equal(compiled.skill.catalogName, forkPin.name)
  assert.notEqual(compiled.skill.authority, deriveDesignBundleAuthorityId(sourceId, originalPin.name))
  const projected = await f.composition.projectMounts({ kit: kitPin, kitFiles: f.projected, mounts: [{ bindingKey: originalPin.name, ...forkPin }] })
  await f.composition.validateKit({ kit: kitPin, kitFiles: projected, mounts: mountsFor({ ...forkPin, runtimeName: originalPin.name }),
    resolveBundle: async () => ({ files: fork, sourceId: `local:bundle:${forkPin.name}` }) })
  const second = await f.composition.forkBundle({ files: fork, from: forkPin, to: { name: 'local_bundle_second', version: '1.0' }, runtimeName: originalPin.name })
  assert.equal(parse(textOf(second, 'skill.yaml')).identity, 'local_bundle_second')
  assert.equal(textOf(second, 'SKILL.md'), textOf(original, 'SKILL.md'))
})

test('Kit projection preserves the entire domain body while exact mounts own membership', async () => {
  const f = await fixture(), original = textOf(f.owned, 'mindset.md')
  const newKit = { name: 'x', version: '1.0' }
  const projected = await f.composition.projectMounts({ kit: newKit, kitFiles: f.owned, mounts: [{ bindingKey: otherPin.name, ...otherPin }, { bindingKey: originalPin.name, ...originalPin }] })
  const body = textOf(projected, 'mindset.md')
  const stripOwned = text => text.replace(/^name:.*$/m, '').replace(/^version:.*$/m, '')
  assert.equal(stripOwned(body), stripOwned(original))
  assert.equal(parseFrontmatter(body, 'mindset.md').body, parseFrontmatter(original, 'mindset.md').body)
  await f.composition.validateKit({ kit: newKit, kitFiles: projected, mounts: mountsFor(otherPin, originalPin), resolveBundle: pin => f.catalog.captureBundle(pin) })
  await assert.rejects(f.composition.validateKit({ kit: newKit, kitFiles: projected, mounts: mountsFor(originalPin), resolveBundle: pin => f.catalog.captureBundle(pin) }), /authoritative kit.yaml/)
  const staleXml = projected.map(file => file.path === 'mindset.md' ? entry(file.path, body + '\n<design_skills>\n## absent_bundle\nKeep custom reasoning.\n</design_skills>\n') : file)
  await f.composition.validateKit({ kit: newKit, kitFiles: staleXml, mounts: mountsFor(otherPin, originalPin), resolveBundle: pin => f.catalog.captureBundle(pin) })
  const customProjected = await f.composition.projectMounts({ kit: newKit, kitFiles: staleXml, mounts: [{ bindingKey: originalPin.name, ...originalPin }] })
  assert.equal(textOf(customProjected, 'mindset.md'), textOf(staleXml, 'mindset.md'))
  const wrongBinding = await f.composition.projectMounts({ kit: newKit, kitFiles: f.projected, mounts: [{ bindingKey: 'wrong_runtime', ...originalPin }] })
  await assert.rejects(f.composition.validateKit({ kit: newKit, kitFiles: wrongBinding,
    mounts: [{ bindingKey: 'wrong_runtime', bundle: originalPin }], resolveBundle: pin => f.catalog.captureBundle(pin) }), /bindingKey must preserve/)
  await assert.rejects(f.composition.projectMounts({ kit: newKit, kitFiles: f.projected, mounts: [] }), /nonempty/)
})

test('Kit identity projection rebases only owned relation identifiers and retains namespace guards', async () => {
  const f = await fixture(), nextKit = { name: 'copied_kit', version: '1.0' }
  const relations = `schema_version: 1
# Keep the author comment about web_app:corroborates.
relations:
  - type: web_app:corroborates # typed identity
    meaning: web_app:supports
    direction: forward
    label: {zh: 佐证, en: 'web_app:corroborates label'}
    description: {zh: 原始说明, en: 'Keep web_app/problem and web_app:corroborates in prose.'}
    domain: [web_app/business_rules#/properties/rules/value, design/artifact#file]
    range: [web_app/business_rules#/properties/rules/value]
    inverse: web_app:contradicts
  - type: web_app:contradicts
    meaning: contradicts
    direction: symmetric
    label: {zh: 反证, en: Contradicts}
    description: {zh: 保留来源, en: Keep supplied source.}
    inverse: web_app:corroborates
`.replaceAll('\n', '\r\n')
  const reference = entry('reference/namespace-notes.md', 'Keep web_app:corroborates and web_app/problem as supplied method evidence.\r\n')
  const owned = [...f.projected.filter(file => file.path !== 'relations.yaml'), entry('relations.yaml', relations), reference]
  const before = structuredClone(owned), mounts = [{ bindingKey: originalPin.name, ...originalPin }]
  await f.composition.validateKit({ kit: kitPin, kitFiles: owned, mounts: mountsFor(originalPin), resolveBundle: pin => f.catalog.captureBundle(pin) })
  const projected = await f.composition.projectMounts({ kit: nextKit, kitFiles: owned, mounts })
  const output = textOf(projected, 'relations.yaml'), parsed = parse(output)
  assert.deepEqual(parsed.relations.map(row => row.type), ['copied_kit:corroborates', 'copied_kit:contradicts'])
  assert.equal(parsed.relations[0].meaning, 'copied_kit:supports')
  assert.equal(parsed.relations[1].meaning, 'contradicts', 'Core meanings retain their authority')
  assert.deepEqual(parsed.relations[0].domain, ['copied_kit/business_rules#/properties/rules/value', 'design/artifact#file'])
  assert.deepEqual(parsed.relations[0].range, ['copied_kit/business_rules#/properties/rules/value'])
  assert.deepEqual(parsed.relations.map(row => row.inverse), ['copied_kit:contradicts', 'copied_kit:corroborates'])
  assert.equal(parsed.relations[0].label.en, 'web_app:corroborates label')
  assert.equal(parsed.relations[0].description.en, 'Keep web_app/problem and web_app:corroborates in prose.')
  assert.ok(output.includes('# Keep the author comment about web_app:corroborates.\r\n'))
  assert.ok(output.includes('# typed identity\r\n'))
  assert.equal(output.replaceAll('\r\n', '').includes('\n'), false, 'CRLF survives scalar edits')
  assert.deepEqual(projected.find(file => file.path === reference.path), reference)
  assert.deepEqual(owned, before, 'captured input is never rewritten')
  const input = { kit: nextKit, kitFiles: projected, mounts: mountsFor(originalPin), resolveBundle: pin => f.catalog.captureBundle(pin) }
  await f.composition.validateKit(input)
  const sameIdentity = await f.composition.projectMounts({ kit: nextKit, kitFiles: projected, mounts })
  assert.equal(textOf(sameIdentity, 'relations.yaml'), output, 'ordinary mount updates retain relation bytes')
  for (const invalid of [relations.replace('type: web_app:corroborates', 'type: unrelated:corroborates'),
    relations.replace('range: [web_app/business_rules#/properties/rules/value]', 'range: [unrelated/result]')]) {
    const bad = await f.composition.projectMounts({ kit: nextKit, kitFiles: owned.map(file => file.path === 'relations.yaml' ? entry(file.path, invalid) : file), mounts })
    await assert.rejects(f.composition.validateKit({ ...input, kitFiles: bad }), /current Kit namespace|ontology types must use/)
  }
})

test('real loader failures, unsafe captures, identity mismatch and absent authority are never successful validation', async () => {
  const f = await fixture(), files = f.bundleFiles.get(originalPin.name), target = { name: 'local_bundle_rejected', version: '1.0' }
  const relabelled = await f.composition.forkBundle({ files, from: { ...originalPin, version: '99.0' }, to: { ...target, version: '99.0' }, runtimeName: originalPin.name })
  assert.equal(textOf(relabelled, 'SKILL.md'), textOf(files, 'SKILL.md'), 'upstream version metadata does not block a retained local source')
  await assert.rejects(f.composition.forkBundle({ files, from: { ...originalPin, name: 'wrong_identity' }, to: target, runtimeName: originalPin.name }), /identity|name|pin/)
  await assert.rejects(f.composition.forkBundle({ files, from: originalPin, to: target, runtimeName: 'wrong' }), /runtime name/)
  const invalid = files.map(file => file.path === 'schema.yaml' ? entry(file.path, 'properties: [') : file)
  await assert.rejects(f.composition.forkBundle({ files: invalid, from: originalPin, to: target, runtimeName: originalPin.name }))
  for (const bad of [[...files, entry('../escape', 'x')], [...files, files[0]], [...files, { path: 'invalid', base64: '!!!' }]]) {
    await assert.rejects(f.composition.forkBundle({ files: bad, from: originalPin, to: target, runtimeName: originalPin.name }), /path|base64/)
  }
  const noTrust = createStudioInstanceAdapters({ ...f.trusted, captureBundle: async () => ({ files }) })
  await assert.rejects(noTrust.catalog.captureBundle(originalPin), /source identity/)
  const absent = createStudioInstanceAdapters({ ...f.trusted, captureBundle: async () => ({ files: [], sourceId }) })
  await assert.rejects(absent.catalog.captureBundle(originalPin), /Missing/)
  const duplicated = createStudioInstanceAdapters({ ...f.trusted, listBundles: async () => { const [choice] = await f.trusted.listBundles(); return [choice, choice] } })
  await assert.rejects(duplicated.catalog.listBundles(), /Ambiguous/)
  await assert.rejects(f.composition.forkBundle({ files: Array.from({ length: 4097 }, (_, index) => entry(`f${index}`, '')), from: originalPin, to: target, runtimeName: originalPin.name }), /4096 files/)
})

test('identity-only YAML edit supports document directives, CRLF and flow mappings without rewriting methods', async () => {
  const f = await fixture(), original = f.bundleFiles.get(originalPin.name), manifest = textOf(original, 'skill.yaml')
  for (const source of [`%YAML 1.2\r\n---\r\n${manifest.replaceAll('\n', '\r\n')}`, JSON.stringify(parse(manifest))]) {
    const input = original.map(file => file.path === 'skill.yaml' ? entry(file.path, source) : file)
    const fork = await f.composition.forkBundle({ files: input, from: originalPin, to: { name: 'local_format_fork', version: '1.0' }, runtimeName: originalPin.name })
    assert.equal(parse(textOf(fork, 'skill.yaml')).identity, 'local_format_fork')
    assert.equal(textOf(fork, 'SKILL.md'), textOf(original, 'SKILL.md'))
    assert.equal(textOf(fork, 'validation.yaml'), textOf(original, 'validation.yaml'))
    assert.deepEqual(fork.filter(file => file.path !== 'skill.yaml'), input.filter(file => file.path !== 'skill.yaml'))
  }
})

test('mount edits do not copy descriptions into Mindset; loaded catalog retains descriptions and native-only forks reject', async () => {
  const f = await fixture(), original = f.bundleFiles.get(originalPin.name), forkPin = { name: 'local_described_fork', version: '1.0' }
  const fork = await f.composition.forkBundle({ files: original, from: originalPin, to: forkPin, runtimeName: originalPin.name })
  const withoutRules = await f.composition.projectMounts({ kit: kitPin, kitFiles: f.owned, mounts: [{ bindingKey: otherPin.name, ...otherPin }] })
  let resolves = 0
  const withFork = await f.composition.projectMounts({ kit: kitPin, kitFiles: withoutRules, mounts: [{ bindingKey: otherPin.name, ...otherPin }, { bindingKey: originalPin.name, ...forkPin }],
    resolveBundle: async pin => { resolves++; assert.deepEqual(pin, forkPin); return { files: fork, sourceId: `local:bundle:${forkPin.name}` } } })
  assert.equal(resolves, 0, 'mount projection preserves the method and does not fetch descriptions to rewrite it')
  const description = parseFrontmatter(textOf(original, 'SKILL.md'), 'SKILL.md').meta.description
  assert.equal(textOf(withFork, 'mindset.md'), textOf(withoutRules, 'mindset.md'))
  const input = { kit: kitPin, kitFiles: withFork, mounts: mountsFor(otherPin, { ...forkPin, runtimeName: originalPin.name }),
    resolveBundle: pin => pin.name === forkPin.name ? Promise.resolve({ files: fork, sourceId: `local:bundle:${forkPin.name}` }) : f.catalog.captureBundle(pin) }
  await f.composition.validateKit(input)
  const loaded = await f.composition.loadKit(input)
  assert.equal(loaded.skills.find(skill => skill.name === originalPin.name).description, description)
  const malformed = f.projected.map(file => file.path === 'mindset.md' ? entry(file.path, 'Missing YAML frontmatter.') : file)
  await assert.rejects(f.composition.projectMounts({ kit: kitPin, kitFiles: malformed, mounts: [{ bindingKey: originalPin.name, ...originalPin }] }), /frontmatter/)
  const nativeManifest = parse(textOf(original, 'skill.yaml'))
  nativeManifest.presentation = { mode: 'native', renderer: 'test.native-panel/v1' }
  delete nativeManifest.summary
  const native = original.filter(file => file.path !== 'panel.yaml' && !file.path.startsWith('locales/')).map(file => file.path === 'skill.yaml' ? entry(file.path, stringify(nativeManifest)) : file)
  await assert.rejects(f.composition.forkBundle({ files: native, from: originalPin, to: forkPin, runtimeName: originalPin.name }), /Native-only Bundles cannot be forked/)
})

test('standalone retained Bundle preview has no invented Kit and uses retained sample/compiled translations', async () => {
  const f = await fixture(), forkPin = { name: 'local_standalone_preview', version: '1.0' }
  const original = f.bundleFiles.get(originalPin.name)
  const fork = await f.composition.forkBundle({ files: original, from: originalPin, to: forkPin, runtimeName: originalPin.name })
  const sample = { schema_version: 4, rules: { r1: { id: 'r1', title: 'Retained sample' } }, rule_order: ['r1'] }
  const retained = fork.map(file => file.path === 'reference/preview.json' ? entry(file.path, JSON.stringify(sample)) : file)
  const input = { kind: 'bundle', bundle: forkPin, runtimeName: originalPin.name, sourceId: `local:bundle:${forkPin.name}`, bundleFiles: retained, revision: 7 }
  const result = await f.composition.preview(input)
  assert.deepEqual(result.diagnostics, [])
  assert.equal(result.preview.revision, 7)
  assert.equal(Object.hasOwn(result.preview, 'kit'), false)
  assert.deepEqual(result.preview.bundle, forkPin)
  assert.deepEqual(result.preview.sample, sample)
  assert.match(result.preview.panelYaml, /messages:/)
  assert.deepEqual(f.bundleFiles.get(originalPin.name), original)
  const explicit = await f.composition.preview({ ...input, sampleSource: JSON.stringify({ ...sample, rule_order: [] }) })
  assert.deepEqual(explicit.preview.sample.rule_order, [])
  const kitLie = await f.composition.preview({ ...input, kit: kitPin })
  assert.equal(kitLie.preview, undefined)
  assert.equal(kitLie.diagnostics[0].code, 'preview.request')
  const relabelled = await f.composition.preview({ ...input, bundle: { ...forkPin, version: '9.9' } })
  assert.deepEqual(relabelled.diagnostics, [], 'local preview does not require an upstream version upgrade')
  const mismatch = await f.composition.preview({ ...input, bundle: { ...forkPin, name: 'wrong_identity' } })
  assert.equal(mismatch.preview, undefined)
  const wrongRuntime = await f.composition.preview({ ...input, runtimeName: 'wrong_runtime' })
  assert.equal(wrongRuntime.diagnostics[0].code, 'preview.bundle_pin')
  const invalidPanel = retained.map(file => file.path === 'panel.yaml' ? entry(file.path, 'components: [') : file)
  assert.equal((await f.composition.preview({ ...input, bundleFiles: invalidPanel })).preview, undefined)
  const oversized = retained.map(file => file.path === 'panel.yaml' ? entry(file.path, 'x'.repeat(1_048_577)) : file)
  assert.equal((await f.composition.preview({ ...input, bundleFiles: oversized })).diagnostics[0].code, 'preview.size')
})

test('retained preview sample fallback is explicit and never hides invalid reference or native definitions', async () => {
  const f = await fixture(), files = f.bundleFiles.get(originalPin.name)
  const input = { kind: 'bundle', bundle: originalPin, runtimeName: originalPin.name, sourceId, bundleFiles: files, revision: 1 }
  const missingReference = files.filter(file => file.path !== 'reference/preview.json')
  const initial = await f.composition.preview({ ...input, bundleFiles: missingReference })
  assert.deepEqual(initial.diagnostics, [])
  assert.deepEqual(initial.preview.sample, { schema_version: 4 })
  const invalidReference = files.map(file => file.path === 'reference/preview.json' ? entry(file.path, '{') : file)
  assert.equal((await f.composition.preview({ ...input, bundleFiles: invalidReference })).diagnostics[0].code, 'preview.sample_json')
  for (const [sampleSource, code] of [['[]', 'preview.sample_json'], ['{"schema_version":999}', 'preview.sample_schema'], ['x'.repeat(262145), 'preview.size']]) {
    const result = await f.composition.preview({ ...input, sampleSource })
    assert.equal(result.preview, undefined)
    assert.equal(result.diagnostics[0].code, code)
  }
  const panel = parse(textOf(files, 'panel.yaml')); delete panel.initial_values
  const withoutSample = missingReference.map(file => file.path === 'panel.yaml' ? entry(file.path, stringify(panel)) : file)
  const noSample = await f.composition.preview({ ...input, bundleFiles: withoutSample })
  assert.equal(noSample.diagnostics[0].code, 'preview.sample_missing')
  assert.equal(noSample.panelSource, textOf(withoutSample, 'panel.yaml'), 'a missing sample does not discard readable saved source')
  const nativeManifest = parse(textOf(files, 'skill.yaml')); nativeManifest.presentation = { mode: 'native', renderer: 'test.preview-native/v1' }; delete nativeManifest.summary
  const native = files.filter(file => file.path !== 'panel.yaml').map(file => file.path === 'skill.yaml' ? entry(file.path, stringify(nativeManifest)) : file)
  assert.equal((await f.composition.preview({ ...input, bundleFiles: native })).diagnostics[0].code, 'preview.not_declarative')
  assert.equal((await f.composition.preview({ ...input, revision: -1 })).diagnostics[0].code, 'preview.request')
})

test('retained previews return original source separately from compiled YAML from one captured Bundle', async () => {
  const f = await fixture(), crlf = String.fromCharCode(13, 10)
  const raw = '# 保存原文 · keep my comment' + crlf + textOf(f.bundleFiles.get(originalPin.name), 'panel.yaml').replaceAll('\n', crlf)
  const retained = f.bundleFiles.get(originalPin.name).map(file => file.path === 'panel.yaml' ? entry(file.path, raw) : structuredClone(file))
  let reads = 0
  const input = { kind: 'kit', kit: kitPin, kitFiles: f.projected, bundle: originalPin, mounts: mountsFor(originalPin), revision: 8,
    resolveBundle: async pin => { reads++; assert.deepEqual(pin, { bindingKey: originalPin.name, ...originalPin }); return { files: retained, sourceId } } }
  for (const request of [input, { kind: 'bundle', bundle: originalPin, runtimeName: originalPin.name, sourceId, bundleFiles: retained, revision: 8 }]) {
    const result = await f.composition.preview(request)
    assert.deepEqual(result.diagnostics, [])
    assert.equal(result.panelSource, raw, 'comments, Unicode and CRLF survive without recompilation or a second source read')
    assert.notEqual(result.preview.panelYaml, raw)
    assert.match(result.preview.panelYaml, /messages:/, 'rendering still uses loader-resolved translations')
    const invalidSample = await f.composition.preview({ ...request, sampleSource: '{' })
    assert.equal(invalidSample.diagnostics[0].code, 'preview.sample_json')
    assert.equal(invalidSample.panelSource, raw, 'a sample error cannot hide the readable original source')
  }
  assert.equal(reads, 2, 'each Kit preview resolves the selected saved Bundle exactly once')
  const oversized = retained.map(file => file.path === 'panel.yaml' ? entry(file.path, 'x'.repeat(1_048_577)) : file)
  const oversizedResult = await f.composition.preview({ kind: 'bundle', bundle: originalPin, runtimeName: originalPin.name, sourceId, bundleFiles: oversized, revision: 8 })
  assert.equal(oversizedResult.diagnostics[0].code, 'preview.size')
  assert.equal(oversizedResult.panelSource, undefined, 'source metadata does not bypass the existing source size limit')
})

test('retained Kit preview verifies real Kit and mount pins and captures revision before awaits', async () => {
  const f = await fixture(), retained = structuredClone(f.bundleFiles.get(originalPin.name))
  let reads = 0
  const input = { kind: 'kit', kit: { ...kitPin }, kitFiles: f.projected, bundle: { ...originalPin }, mounts: mountsFor(originalPin), revision: 8,
    resolveBundle: async pin => { reads++; assert.deepEqual(pin, { bindingKey: originalPin.name, ...originalPin }); return { files: retained, sourceId } } }
  const pending = f.composition.preview(input)
  input.revision = 99; input.kit.name = 'other_kit'; input.bundle.version = '9.9'; input.sampleSource = '{}'
  const result = await pending
  assert.deepEqual(result.diagnostics, [])
  assert.deepEqual(result.preview.kit, kitPin)
  assert.deepEqual(result.preview.bundle, originalPin)
  assert.equal(result.preview.revision, 8)
  assert.equal(reads, 1, 'compiled Panel and default sample use the same retained selected source')
  const base = { ...input, kit: kitPin, bundle: originalPin, revision: 9, sampleSource: undefined }
  assert.deepEqual((await f.composition.preview({ ...base, kit: { ...kitPin, version: '9.9' } })).diagnostics, [])
  assert.equal((await f.composition.preview({ ...base, kit: { ...kitPin, name: 'wrong_identity' } })).preview, undefined)
  assert.equal((await f.composition.preview({ ...base, bundle: otherPin })).diagnostics[0].code, 'preview.bundle_pin')
})

test('existing shared Kit preview keeps identity checks and compiles independent Panel overlays', async () => {
  const f = await fixture(), kitRoot = join(packageRoot, 'kits/web_app'), bundleRoot = join(packageRoot, 'bundles', originalPin.name)
  const overrides = new Map(f.projected.map(file => [join(kitRoot, file.path), Buffer.from(file.base64, 'base64').toString('utf8')]))
  const source = {
    async readText(path) { if (overrides.has(path)) return overrides.get(path); try { return await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return undefined; throw error } },
    listDir: path => readdir(path), isDirectory: async path => (await stat(path)).isDirectory(), realPath: path => realpath(path),
  }
  const options = { bundles: [{ ...originalPin, rootDir: bundleRoot, sourceId }] }
  const request = { kit: kitPin, bundle: originalPin, revision: 2, panelSource: textOf(f.bundleFiles.get(originalPin.name), 'panel.yaml'), sampleSource: '{"schema_version":4}' }
  const result = await prepareStudioPanelPreview(source, kitRoot, request, options)
  assert.deepEqual(result.diagnostics, [])
  assert.deepEqual(result.preview.kit, kitPin)
  assert.deepEqual((await prepareStudioPanelPreview(source, kitRoot, { ...request, kit: { ...kitPin, version: '9.9' }, bundle: { ...originalPin, version: '9.9' } }, options)).diagnostics, [])
  assert.equal((await prepareStudioPanelPreview(source, kitRoot, { ...request, kit: { ...kitPin, name: 'wrong_identity' } }, options)).diagnostics[0].code, 'preview.kit_pin')
  assert.equal((await prepareStudioPanelPreview(source, kitRoot, { ...request, bundle: { ...originalPin, name: 'wrong_identity' } }, options)).diagnostics[0].code, 'preview.bundle_pin')
  assert.equal((await prepareStudioPanelPreview(source, kitRoot, { ...request, panelSource: 'components: [' }, options)).diagnostics[0].code, 'preview.definition')
})

test('only explicit blank drafts can keep an empty Kit; adding its first real mount uses Core and preserves authored prose', async () => {
  const f = await fixture(), kit = { name: 'local_kit_blank_fixture', version: '1.0' }
  const body = '---\nname: local_kit_blank_fixture\nversion: "1.0"\ndescription: "New Kit"\n---\n\nUser-owned purpose.\n'
  const files = [entry('mindset.md', body), entry('kit.yaml', 'version: 1\nmounts: []\n')]
  await assert.rejects(f.composition.projectMounts({ kit, kitFiles: files, mounts: [] }), /nonempty/)
  const blank = await f.composition.projectMounts({ kit, kitFiles: files, mounts: [], allowEmptyDraft: true })
  assert.equal(parseFrontmatter(textOf(blank, 'mindset.md'), 'mindset.md').body, parseFrontmatter(body, 'mindset.md').body)
  await assert.rejects(f.composition.validateKit({ kit, kitFiles: blank, mounts: [], resolveBundle: pin => f.catalog.captureBundle(pin) }), /nonempty/)
  const mounted = await f.composition.projectMounts({ kit, kitFiles: blank, mounts: [{ bindingKey: originalPin.name, ...originalPin }], allowEmptyDraft: true })
  assert.equal(parseFrontmatter(textOf(mounted, 'mindset.md'), 'mindset.md').body, parseFrontmatter(body, 'mindset.md').body)
  await f.composition.validateKit({ kit, kitFiles: mounted, mounts: mountsFor(originalPin), resolveBundle: pin => f.catalog.captureBundle(pin) })
})


test('new source objects save and reopen through the real adapter; incomplete Bundle is not a valid preview and Kit can mount its first Bundle', async t => {
  const f = await fixture(), stateRoot = await mkdtemp(join(tmpdir(), 'studio-blank-core-'))
  t.after(() => rm(stateRoot, { recursive: true, force: true }))
  const options = { stateRoot, kitRoot: packageRoot, readInstalledKit: async () => kitPin, catalog: f.catalog, composition: f.composition }
  const service = await createStudioInstances(options)
  const title = { zh: '空白创作', en: 'New authoring' }
  const kit = await service.create({ kind: 'kit', title })
  const mindset = await service.readFile({ id: kit.id, path: 'mindset.md' })
  assert.equal(parseFrontmatter(mindset.content, 'mindset.md').meta.run_mode, 'interactive')
  const saved = await service.saveFile({ id: kit.id, expectedRevision: kit.revision, path: 'mindset.md', content: mindset.content + '\nMy domain purpose.\n' })
  const bundle = await service.create({ kind: 'bundle', title })
  const rejected = await service.preview({ id: bundle.id, expectedRevision: bundle.revision })
  assert.equal(rejected.preview, undefined, 'unfinished validation and domain content are not accepted as a usable Bundle')
  assert.ok(rejected.diagnostics.length > 0)
  const mounted = await service.updateMounts({ id: saved.id, expectedRevision: saved.revision, bundles: [originalPin] })
  assert.equal(mounted.mounts.length, 1)
  assert.deepEqual(mounted.mounts[0].bundle.name, originalPin.name)
  const reopened = await createStudioInstances(options)
  const reopenedMindset = (await reopened.readFile({ id: kit.id, path: 'mindset.md' })).content
  assert.equal(parseFrontmatter(reopenedMindset, 'mindset.md').meta.run_mode, 'interactive')
  assert.match(reopenedMindset, /My domain purpose\./)
  assert.doesNotMatch(reopenedMindset, /<design_skills>/)
  const preview = await reopened.preview({ id: kit.id, expectedRevision: mounted.revision, bundle: originalPin })
  assert.ok(preview.preview, 'first real mount uses the actual Core loader and shared declarative preview')
})

test('catalog keeps loaded descriptions while selected capture reflects changed source copy', async () => {
  const f = await fixture()
  const files = f.bundleFiles.get(originalPin.name)
  for (const path of ['locales/zh-CN.json', 'locales/en-US.json']) {
    const locale = JSON.parse(textOf(files, path)); delete locale.bundleDescription
    files.find(file => file.path === path).base64 = entry(path, JSON.stringify(locale)).base64
  }
  const before = structuredClone([...f.bundleFiles])
  const selected = (await f.catalog.listBundles()).find(item => item.name === originalPin.name)
  assert.equal(selected.description, parseFrontmatter(textOf(files, 'SKILL.md'), 'SKILL.md').meta.description)
  assert.equal(Object.hasOwn(selected, 'displayDescription'), true, 'loaded catalog metadata does not recapture changed sources')
  assert.equal(Object.hasOwn(await f.catalog.captureBundle(originalPin), 'displayDescription'), false, 'selected source capture still reads and validates its current bytes')
  assert.deepEqual([...f.bundleFiles], before, 'catalog projection does not rewrite author-owned locale or method bytes')
})
