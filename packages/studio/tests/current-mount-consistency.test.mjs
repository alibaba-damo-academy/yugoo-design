import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudioInstances } from '../src/node/studio-instances.mjs'
import { createStudioInstanceAdapters } from '../src/node/studio-instance-composition.mjs'
import { createStudioDraftPorts } from '../src/node/studio-panel-drafts.mjs'
import { ensureProjectKit } from '../../core/src/project-kit-source.ts'
import { originalFiles, entry, textOf, pin, choice } from '../../companion/test/fixtures/studio-changes-fixture.mjs'

const kit = { name: 'current_mount_fixture', version: '1.0' }
const kitFiles = [
  entry('mindset.md', '---\nname: current_mount_fixture\nversion: "1.0"\n---\n<design_skills>\n## observations\nRecord supplied evidence.\n## research\nRead current research.\n</design_skills>\n'),
  entry('kit.yaml', 'version: 1\nmounts:\n  - {bindingKey: observations, name: observations, version: "1.0"}\n  - {bindingKey: research, name: research, version: "1.1"}\n'),
]
function researchFiles(version) {
  return originalFiles.map(file => file.path === 'reference/preview.json' ? entry(file.path, JSON.stringify({ items: { item_01: { title: 'Research sample ' + version, status: 'open' } } })) : file.path.endsWith('.bin') ? file : entry(file.path,
    textOf(originalFiles, file.path).replaceAll('observations', 'research').replaceAll('Observations', 'Research').replaceAll('观察记录', '调研')
      .replace('version: "1.0"', 'version: "' + version + '"') + (file.path === 'SKILL.md' ? '\nResearch source ' + version + '.\n' : '')))
}
async function fixture(t, edit = true) {
  const stateRoot = await mkdtemp(join(tmpdir(), 'studio-current-mount-'))
  t.after(() => rm(stateRoot, { recursive: true, force: true }))
  const old = researchFiles('1.0'), current = researchFiles('1.1')
  const captures = []
  const captureBundle = async requested => {
    captures.push({ ...requested })
    if (requested.name === pin.name) return { files: originalFiles, sourceId: 'trusted:mount-fixture' }
    if (requested.name === 'research' && ['1.0', '1.1'].includes(requested.version)) return { files: requested.version === '1.0' ? old : current, sourceId: 'trusted:mount-fixture' }
    throw new Error('Unavailable declared source.')
  }
  const adapters = createStudioInstanceAdapters({
    listBundles: async () => [choice, ...['1.0', '1.1'].map(version => ({ name: 'research', version, title: { zh: '调研', en: 'Research' }, runtimeName: 'research' }))],
    captureKit: async () => ({ files: kitFiles }),
    captureBundle,
  })
  const options = { stateRoot, ...adapters }, service = await createStudioInstances(options)
  if (edit) {
    const questions = await service.editCurrent({ kind: 'bundle', bundle: pin })
    await service.saveFile({ id: questions.id, expectedRevision: questions.revision, path: 'SKILL.md', content: textOf(originalFiles, 'SKILL.md') + '\n<!-- CURRENT_CONTENT_UI -->\n' })
  }
  return { stateRoot, options, service, adapters, old, captures, captureBundle }
}

async function installation(f, version = '1.1', includeResearch = true) {
  const source = await f.adapters.catalog.captureKit(kit)
  const files = source.files.map(file => {
    const text = textOf(source.files, file.path)
    if (file.path === 'mindset.md') return entry(file.path, text.replace('version: "1.0"', 'version: "' + version + '"') + '\nInstalled method.\n')
    return includeResearch ? file : entry(file.path, text.replace(/^.*bindingKey: research.*$/m, ''))
  })
  return f.adapters.composition.loadKit({ kit: { ...kit, version }, kitFiles: files,
    mounts: source.mounts.filter(m => includeResearch || m.name !== 'research'), resolveBundle: f.captureBundle })
}

test('new projects use installed bytes without creating or refreshing Studio records, even for old pre-baseline captures', async t => {
  const f = await fixture(t, false), source = f.service.projectKitSource
  const installed = await installation(f), repack = await installation(f, kit.version)
  const { repository } = await createStudioDraftPorts(f.options, 'instance')
  assert.equal(await source.load(kit.name, installed), installed)
  assert.equal(await source.load('unknown'), undefined)
  assert.deepEqual(await repository.list(), [])
  const local = await f.service.editCurrent({ kind: 'kit', kit })
  assert.equal(await source.load(kit.name, repack), repack, 'a same-version replacement is still the actual installation')
  const path = join(f.stateRoot, 'studio-instance-drafts', local.id + '.json')
  const record = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(record.revision, 0)
  assert.ok(record.mounts.every(m => m.bundle.source.snapshot && !m.bundle.instanceId))
  delete record.baseline
  await writeFile(path, JSON.stringify(record))
  const before = await readFile(path)
  assert.deepEqual(await source.list([kit.name]), [])
  assert.equal(await source.load(kit.name, installed), installed)
  assert.equal((await source.list([]))[0].id, local.id)
  assert.equal((await source.load(kit.name)).version, kit.version)
  assert.equal((await f.service.editCurrent({ kind: 'kit', kit: installed })).id, local.id)
  assert.deepEqual(await readFile(path), before)
  const changed = await f.service.rename({ id: local.id, expectedRevision: 0, title: { zh: '本地', en: 'Local' } })
  assert.equal((await source.list([kit.name]))[0].title.en, 'Local')
  assert.equal((await source.load(kit.name, installed)).version, kit.version, 'an old saved record without baseline is retained')
  await f.service.updateMounts({ id: local.id, expectedRevision: changed.revision, bundles: [] })
  await assert.rejects(source.load(kit.name, installed), /mount|catalog|Bundle/i, 'an incomplete edit is never silently replaced')
})

test('project capture composes only mounted custom Bundles with the actual installation, preserving independent projects', async t => {
  const f = await fixture(t), source = f.service.projectKitSource
  const installed = await installation(f), smaller = await installation(f, '1.2', false)
  const research = await f.service.editCurrent({ kind: 'bundle', bundle: { name: 'research', version: '1.0' } })
  const { repository } = await createStudioDraftPorts(f.options, 'instance')
  const records = await repository.list()
  f.captures.length = 0
  const loaded = await source.load(kit.name, installed)
  assert.equal(loaded.version, installed.version)
  assert.match(loaded.mindsetSource, /Installed method/)
  assert.match(loaded.skills[0].content, /CURRENT_CONTENT_UI/)
  assert.equal(loaded.skills[1], installed.skills[1], 'an untouched older Bundle cannot shadow a registered source')
  assert.deepEqual(f.captures, [], 'no second catalog capture or retention')
  assert.deepEqual(await repository.list(), records)
  const project = join(f.stateRoot, 'selected'); await mkdir(project)
  const saved = await ensureProjectKit(project, { loadSource: () => source.load(kit.name, installed) })
  assert.match(saved.kit.skills[0].content, /CURRENT_CONTENT_UI/)
  assert.match(saved.kit.skills[1].content, /Research source 1\.1/)
  const current = await f.service.editCurrent({ kind: 'kit', kit })
  await f.service.saveFile({ id: research.id, expectedRevision: research.revision, path: 'SKILL.md',
    content: textOf(f.old, 'SKILL.md') + '\nCustom research.\n' })
  assert.match((await source.load(kit.name, installed)).skills[1].content, /Custom research/)
  assert.deepEqual((await source.load(kit.name, smaller)).skills.map(s => s.name), [pin.name])
  assert.doesNotMatch((await ensureProjectKit(project, { loadSource: () => assert.fail('existing project must stay independent') })).kit.skills[1].content, /Custom research/)
  await f.service.saveFile({ id: current.id, expectedRevision: current.revision, path: 'mindset.md',
    content: textOf(kitFiles, 'mindset.md') + '\nLocal method.\n' })
  const customized = await source.load(kit.name, smaller)
  assert.match(customized.mindsetSource, /Local method/)
  assert.match(customized.skills[1].content, /Custom research/, 'a customized Kit retains its own bindings')
})

test('project selection retains uncertain local origins and surfaces errors in customized Bundles', async t => {
  const f = await fixture(t, false), source = f.service.projectKitSource
  const installed = await installation(f)
  const local = await f.service.editCurrent({ kind: 'kit', kit })
  const path = join(f.stateRoot, 'studio-instance-drafts', local.id + '.json')
  const original = JSON.parse(await readFile(path, 'utf8'))
  for (const change of [
    { source: {} },
    { baseline: { ...original.baseline, snapshot: '0'.repeat(64) } },
    { overlays: { 'mindset.md': textOf(kitFiles, 'mindset.md') + '\nLocal method.\n' } },
  ]) {
    await writeFile(path, JSON.stringify({ ...original, ...change }))
    assert.equal((await source.list([kit.name]))[0].id, local.id)
    assert.equal((await source.load(kit.name, installed)).version, kit.version)
  }
  await writeFile(path, JSON.stringify(original))
  const bundle = await f.service.editCurrent({ kind: 'bundle', bundle: pin })
  await f.service.saveFile({ id: bundle.id, expectedRevision: bundle.revision, path: 'schema.yaml', content: 'type: [' })
  await assert.rejects(source.load(kit.name, installed), /schema|yaml|flow sequence/i)
  assert.equal((await f.service.readFile({ id: bundle.id, path: 'schema.yaml' })).content, 'type: [')
})

test('first Kit activation preserves its declared source when the catalog also contains an older version', async t => {
  const f = await fixture(t)
  const selected = await f.service.editCurrent({ kind: 'kit', kit })
  assert.equal(selected.mounts.find(mount => mount.bundle.name === 'research').bundle.version, '1.1')
  const loaded = await f.service.loadKit({ id: selected.id, expectedRevision: selected.revision })
  assert.match(loaded.skills.find(skill => skill.name === pin.name).content, /CURRENT_CONTENT_UI/)
  assert.match(loaded.skills.find(skill => skill.name === 'research').content, /Research source 1\.1/)
  const project = join(f.stateRoot, 'project'); await mkdir(project)
  const saved = await ensureProjectKit(project, { loadSource: () => f.service.loadKit({ id: selected.id }) })
  assert.match(await readFile(join(saved.kit.skills.find(skill => skill.name === pin.name).resourceRoot, 'SKILL.md'), 'utf8'), /CURRENT_CONTENT_UI/)
  assert.match(await readFile(join(saved.kit.skills.find(skill => skill.name === 'research').resourceRoot, 'SKILL.md'), 'utf8'), /Research source 1\.1/)
})

test('Kit preview and preparation release the lock before Core and keep the captured live Bundle bytes', async t => {
  const f = await fixture(t), selected = await f.service.editCurrent({ kind: 'kit', kit })
  const local = await f.service.editCurrent({ kind: 'bundle', bundle: pin })
  const target = { id: selected.id, expectedRevision: selected.revision, bundle: pin }
  const method = await f.service.readFile({ id: selected.id, path: 'mindset.md' })
  const request = { ...target, changes: [{ path: method.path, content: method.content + '\nReview the current source.\n' }] }
  const composition = { ...f.adapters.composition, async preview(input) {
    const file = await f.service.readFile({ id: local.id, path: 'SKILL.md' })
    const current = await f.service.read(local.id)
    await f.service.saveFile({ id: local.id, expectedRevision: current.revision, path: file.path, content: file.content + '\nA newer edit.\n' })
    const captured = await input.resolveBundle(pin)
    assert.equal(textOf(captured.files, file.path), file.content)
    return f.adapters.composition.preview(input)
  } }
  const service = await createStudioInstances({ ...f.options, composition })
  assert.ok((await service.preview(target)).preview)
  const candidate = await service.prepareChanges(request)
  assert.equal(candidate.valid, true, JSON.stringify(candidate.diagnostics))
  await assert.rejects(service.saveChanges({ ...request, mode: 'validated', digest: candidate.digest }), /digest changed/)
  assert.equal((await service.read(selected.id)).revision, selected.revision)
})

test('mounted display follows current local title and content without rewriting the Kit', async t => {
  const f = await fixture(t), selected = await f.service.editCurrent({ kind: 'kit', kit })
  let local = await f.service.editCurrent({ kind: 'bundle', bundle: pin })
  local = await f.service.rename({ id: local.id, expectedRevision: local.revision, title: { zh: '我的观察', en: 'My observations' } })
  await f.service.saveFile({ id: local.id, expectedRevision: local.revision, path: 'SKILL.md', content: textOf(originalFiles, 'SKILL.md').replace('Record supplied observations without inventing missing facts.', 'Use the current library description.') })
  const { repository } = await createStudioDraftPorts(f.options, 'instance')
  const stored = await repository.read(selected.id)
  const read = await f.service.read(selected.id)
  assert.deepEqual(read.mounts[0].display.title, local.title)
  assert.equal(read.mounts[0].display.description, 'Use the current library description.')
  assert.deepEqual(await repository.read(selected.id), stored)
  assert.deepEqual(read.mounts[0].bundle, stored.mounts[0].bundle)
})

test('an already captured current Kit uses its authoritative declaration without rewriting the saved source record', async t => {
  const f = await fixture(t), selected = await f.service.editCurrent({ kind: 'kit', kit })
  const { repository } = await createStudioDraftPorts(f.options, 'instance')
  const stale = await repository.transaction(async tx => {
    const record = await tx.read(selected.id), old = await tx.retainTree(f.old)
    return tx.replace(record.id, record.revision, { ...record, mounts: record.mounts.map(mount => mount.bundle.name === 'research'
      ? { ...mount, bundle: { ...mount.bundle, version: '1.0', source: { ...mount.bundle.source, snapshot: old.id } } } : mount) })
  })
  const file = join(f.stateRoot, 'studio-instance-drafts', stale.id + '.json'), before = await readFile(file)
  const reopened = await createStudioInstances(f.options)
  const loaded = await reopened.loadKit({ id: stale.id, expectedRevision: stale.revision })
  assert.equal(loaded.skills.find(skill => skill.name === 'research').version, '1.1')
  assert.match(loaded.skills.find(skill => skill.name === 'research').content, /Research source 1\.1/)
  assert.match(loaded.skills.find(skill => skill.name === pin.name).content, /CURRENT_CONTENT_UI/)
  assert.deepEqual(await readFile(file), before, 'no implicit migration, save or source rewrite')
})

test('Kit capture still rejects changed members, order, runtime bindings and duplicate selections', async t => {
  const f = await fixture(t), selected = await f.service.editCurrent({ kind: 'kit', kit }), input = await f.service.captureKit({ id: selected.id })
  const [first, second] = input.mounts
  for (const mounts of [
    [second, first], [first], [first, first],
    [first, { ...second, bindingKey: 'other_runtime' }],
    [first, { ...second, bundle: { ...second.bundle, name: 'unlisted_bundle' } }],
  ]) await assert.rejects(f.adapters.composition.loadKit({ ...input, mounts }), /Selected mounts differ from authoritative kit\.yaml/)
  const provenanceOnly = input.mounts.map(mount => ({ ...mount, bundle: { ...mount.bundle, version: '99.0' } }))
  assert.equal((await f.adapters.composition.loadKit({ ...input, mounts: provenanceOnly })).skills.length, 2)
})


test('candidate preview and projected mounts use their supplied Kit declaration, never an older owner or preview hint', async t => {
  const f = await fixture(t), selected = await f.service.editCurrent({ kind: 'kit', kit }), input = await f.service.captureKit({ id: selected.id })
  const targetFiles = kitFiles.map(file => file.path === 'kit.yaml' ? entry(file.path, textOf(kitFiles, file.path).replace('version: "1.1"', 'version: "1.0"')) : file)
  f.captures.length = 0
  const preview = await f.adapters.composition.preview({ ...input, kind: 'kit', kitFiles: targetFiles, bundle: { name: 'research', version: '1.1' }, revision: 1, resolveBundle: f.captureBundle })
  assert.deepEqual(preview.diagnostics, [])
  assert.equal(preview.preview.sample.items.item_01.title, 'Research sample 1.0')
  assert.ok(f.captures.some(pin => pin.name === 'research' && pin.version === '1.0'))
  assert.equal(f.captures.some(pin => pin.name === 'research' && pin.version === '1.1'), false)
  f.captures.length = 0
  const projected = await f.adapters.composition.projectMounts({ kit, kitFiles, mounts: [{ ...pin, bindingKey: pin.name }, { name: 'research', version: '1.0', bindingKey: 'research' }], resolveBundle: f.captureBundle })
  assert.match(textOf(projected, 'kit.yaml'), /version: "1.0"/)
  const loaded = await f.adapters.composition.loadKit({ kit, kitFiles: projected, mounts: [{ ...pin, bindingKey: pin.name }, { name: 'research', version: '1.0', bindingKey: 'research' }], resolveBundle: f.captureBundle })
  assert.match(loaded.skills.find(skill => skill.name === 'research').content, /Research source 1\.0/)
  assert.ok(f.captures.some(pin => pin.name === 'research' && pin.version === '1.0'))
  assert.equal(f.captures.some(pin => pin.name === 'research' && pin.version === '1.1'), false)
})


test('imported missing mounts do not block draft edits to other Kit files', async t => {
  const f = await fixture(t)
  const files = kitFiles.map(file => entry(file.path, textOf(kitFiles, file.path) + (file.path === 'kit.yaml' ? '  - {bindingKey: missing_source, name: missing_source, version: "1.0"}\n' : '')))
  const imported = await f.service.importSources({ kind: 'kit', files })
  assert.equal(imported.readiness.ready, false)
  const method = await f.service.readFile({ id: imported.id, path: 'mindset.md' })
  const request = { id: imported.id, expectedRevision: imported.revision, changes: [{ path: 'mindset.md', content: method.content + '\nHuman draft guidance.\n' }] }
  const candidate = await f.service.prepareChanges(request)
  assert.equal(candidate.valid, false)
  const saved = await f.service.saveChanges({ ...request, mode: 'draft', digest: candidate.digest })
  assert.match((await f.service.readFile({ id: saved.id, path: 'mindset.md' })).content, /Human draft guidance/)
  assert.equal(saved.mounts.some(mount => mount.bundle.name === 'missing_source'), true)
  await assert.rejects(f.service.loadKit({ id: saved.id }))
})

test('a Bundle kit.yaml resource is saved as ordinary source rather than parsed as Kit membership', async t => {
  const f = await fixture(t), current = await f.service.editCurrent({ kind: 'bundle', bundle: pin })
  const content = 'version: 1\nmounts:\n  - {bindingKey: unrelated, name: unrelated, version: "1.0"}\n'
  const request = { id: current.id, expectedRevision: current.revision, changes: [{ path: 'kit.yaml', content }] }
  const candidate = await f.service.prepareChanges(request)
  assert.equal(candidate.valid, true, JSON.stringify(candidate.diagnostics))
  const saved = await f.service.saveChanges({ ...request, mode: 'draft', digest: candidate.digest })
  assert.equal((await f.service.readFile({ id: saved.id, path: 'kit.yaml' })).content, content)
})

for (const supplied of [true, false]) test(`imported Kit ${supplied ? 'supplied closure' : 'catalog fallback'} stays independent from a same-name current Bundle through copy and unrelated membership saves`, async t => {
  const f = await fixture(t)
  const closure = supplied ? [...originalFiles.map(file => ({ ...file, path: `bundles/${pin.name}/${pin.version}/${file.path}` })),
    ...researchFiles('1.1').map(file => ({ ...file, path: `bundles/research/1.1/${file.path}` }))] : []
  let imported = await f.service.importSources({ kind: 'kit', files: [...kitFiles, ...closure] })
  const current = await f.service.editCurrent({ kind: 'bundle', bundle: pin })
  const original = imported.mounts.find(m => m.bundle.name === pin.name)
  assert.equal(original.bundle.instanceId, undefined)
  assert.doesNotMatch((await f.service.loadKit({ id: imported.id })).skills.find(s => s.name === pin.name).content, /CURRENT_CONTENT_UI/)
  assert.equal((await f.service.read(current.id)).refs.some(ref => ref.id === imported.id), false)
  const copied = await f.service.copy({ kind: 'kit', sourceId: imported.id })
  assert.doesNotMatch((await f.service.loadKit({ id: copied.id })).skills.find(s => s.name === pin.name).content, /CURRENT_CONTENT_UI/)
  imported = await f.service.updateMounts({ id: imported.id, expectedRevision: imported.revision, bundles: [pin] })
  assert.deepEqual(imported.mounts[0].bundle, original.bundle, 'removing research preserves the other selected snapshot exactly')
  const reopened = await createStudioInstances(f.options)
  assert.doesNotMatch((await reopened.loadKit({ id: imported.id })).skills[0].content, /CURRENT_CONTENT_UI/)
  imported = await reopened.updateMounts({ id: imported.id, expectedRevision: imported.revision,
    bundles: [{ ...pin, instanceId: current.id, replaceSource: true }] })
  assert.equal(imported.mounts[0].bundle.instanceId, current.id)
  assert.match((await reopened.loadKit({ id: imported.id })).skills[0].content, /CURRENT_CONTENT_UI/)
  assert.equal((await reopened.read(current.id)).refs.some(ref => ref.id === imported.id), true)
})
