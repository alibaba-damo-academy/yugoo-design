import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import fsPromises, { mkdtemp, mkdir, readFile, readdir, rename, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadDesignKit, loadDesignBundle } from '../src/kit-loader.ts'
import { contentNodeFs, DesignContentStore } from '../src/content-store.ts'
import { ensureProjectKit, loadProjectKit, projectKitFiles, projectKitStatus } from '../src/project-kit-source.ts'
import { composeProjectKit, projectKitContentHash } from '../src/project-content.ts'
import { apply as applyKitLoader } from '../src/kit-loader-plugin.ts'
import { writeContentCatalog, writeContentBundle } from './fixtures/content-catalog.mjs'

import { DesignProjectRegistry } from '../src/design-project-registry.ts'
import { GitVersioning } from '../src/git.ts'
import { nodeDesignProjectSpawn } from '../src/design-project.ts'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'project-current-kit-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = await writeContentCatalog(join(root, 'library'), { bundles: [{ name: 'alpha', files: { 'reference/a.bin': Buffer.from([0,255,128]) } }] })
  const options = { sourceId: 'trusted:project-source-fixture' }
  const kit = await loadDesignKit(contentNodeFs, source.root, options)
  const project = join(root, 'project')
  await mkdir(project)
  return { root, source, options, kit, project }
}

test('status reads Kit and Bundle files only in the two independent content checks', async t => {
  const f = await fixture(t)
  const saved = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const files = new Map([
    [join(saved.kit.skills[0].resourceRoot, 'reference/a.bin'), 0],
    [join(saved.kit.skills[0].resourceRoot, 'SKILL.md'), 0],
    [join(saved.kit.sourceRoot, 'kit.yaml'), 0],
  ])
  const original = fsPromises.readFile
  const read = t.mock.method(fsPromises, 'readFile', async (path, ...args) => {
    if (files.has(path)) files.set(path, files.get(path) + 1)
    return original(path, ...args)
  })
  syncBuiltinESMExports()
  try {
    const status = await projectKitStatus(f.project)
    assert.equal(status.state, 'current')
    assert.deepEqual(status.actual, status.recorded)
    for (const [path, count] of files) assert.equal(count, 2, path)
  } finally {
    read.mock.restore()
    syncBuiltinESMExports()
  }
})

test('status detects same-size rewrites and deletions mid-load and never reuses bytes across observations or projects', async t => {
  const f = await fixture(t)
  const other = join(f.root, 'other')
  await mkdir(other)
  const options = { loadSource: async () => f.kit }
  const saved = await ensureProjectKit(f.project, options)
  await ensureProjectKit(other, options)
  const path = join(saved.kit.skills[0].resourceRoot, 'reference/a.bin')
  const original = await readFile(path)
  const replacement = Buffer.from([0, 255, 129])
  const list = contentNodeFs.listDir
  for (const change of [() => writeFile(path, replacement), () => rm(path)]) {
    let changed = false
    const duringLoad = t.mock.method(contentNodeFs, 'listDir', async dir => {
      if (!changed) {
        changed = true
        await change()
      }
      return list(dir)
    })
    await assert.rejects(projectKitStatus(f.project), /source changed while loading/)
    duringLoad.mock.restore()
    const status = await projectKitStatus(f.project)
    assert.equal(status.state, 'locally-modified')
    assert.deepEqual(status.changedBundles, ['alpha'])
    assert.equal((await projectKitStatus(other)).state, 'current')
    await writeFile(path, original)
    assert.equal((await projectKitStatus(f.project)).state, 'current')
  }
})

test('status follows the filesystem when Kit and Bundle directory casing differs', async t => {
  const f = await fixture(t)
  const saved = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const root = join(f.project, 'design_kit')
  await rename(join(root, 'kit'), join(root, 'Kit'))
  await rename(join(root, 'bundles', 'alpha'), join(root, 'bundles', 'Alpha'))
  if (!existsSync(saved.kit.sourceRoot)) {
    await assert.rejects(projectKitStatus(f.project))
    return
  }
  const status = await projectKitStatus(f.project)
  assert.equal(status.state, 'current')
  assert.deepEqual(status.actual, status.recorded)
  await writeFile(join(root, 'bundles', 'Alpha', 'reference/a.bin'), Buffer.from([0, 255, 129]))
  assert.deepEqual((await projectKitStatus(f.project)).changedBundles, ['alpha'])
})

test('status includes empty directories in subtree revisions and file capture preserves unmounted bytes', async t => {
  const f = await fixture(t)
  const saved = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const before = await projectKitFiles(f.project)
  await mkdir(join(saved.kit.sourceRoot, '.empty'))
  const status = await projectKitStatus(f.project)
  assert.equal(status.state, 'locally-modified')
  assert.notEqual(status.actual.kitRevision, status.recorded.kitRevision)
  assert.deepEqual(status.changedBundles, [])
  const extra = Buffer.from([0, 255, 128])
  await writeFile(join(f.project, 'design_kit', 'extra.bin'), extra)
  const after = await projectKitFiles(f.project)
  assert.notEqual(after.revision, before.revision)
  assert.deepEqual(after.files.get('design_kit/extra.bin'), extra)
  assert.deepEqual(after.files.get('design_kit/source.json'), before.files.get('design_kit/source.json'))
  assert.equal(after.files.size, before.files.size + 1)
})

test('native Kit loading and project copying share binary resource semantics', async t => {
  const f = await fixture(t)
  let loaded
  await applyKitLoader({
    design: {
      assertKitInstallable() {},
      registerBundleContent() {},
      registerKitSource(kit) { loaded = kit; return { dispose() {} } },
    },
    effect(operation) { t.after(operation()) },
  }, {
    kitDir: f.kit.sourceRoot,
    bundleRoots: [{ rootDir: f.source.bundlesRoot, sourceId: `directory:${f.kit.sourceRoot}` }],
    watch: false,
  })
  assert.ok(loaded)
  const copied = await ensureProjectKit(f.project, { loadSource: async () => loaded })
  assert.equal(projectKitContentHash(copied.kit), projectKitContentHash(loaded))
  assert.deepEqual(await readFile(join(copied.kit.skills[0].resourceRoot, 'reference/a.bin')), Buffer.from([0,255,128]))
  assert.equal(loaded.resources['alpha/reference/a.bin'], undefined)
  assert.equal(loaded.skills[0].metadata.opaqueResources['reference/a.bin'].byteLength, 3)
})

test('project copying still rejects a real library change after source loading', async t => {
  const f = await fixture(t)
  await writeFile(join(f.source.bundlesRoot, 'alpha/reference/a.bin'), Buffer.from([1,2,3,4]))
  await assert.rejects(ensureProjectKit(f.project, { loadSource: async () => f.kit }),
    /project Kit: source changed while copying; retry from the current source/)
})

test('project copying still detects physical source changes during copying', async t => {
  const f = await fixture(t)
  const original = f.kit.skills[0]
  const skill = { ...original }
  let changed = false
  Object.defineProperty(skill, 'sourceFs', { get() {
    // The Kit root is copied before the first Bundle. Change an unprojected
    // source file then, so this checks physical bytes rather than semantic refs.
    if (!changed) {
      changed = true
      writeFileSync(join(f.kit.sourceRoot, 'changed-during-copy.txt'), 'changed source bytes')
    }
    return original.sourceFs
  } })
  await assert.rejects(ensureProjectKit(f.project, { loadSource: async () => ({ ...f.kit, skills: [skill] }) }),
    /project Kit: source changed while copying; retry from current source/)
  assert.equal(changed, true)
})

test('project owns full current sources and resources, independent from later library edits', async t => {
  const f = await fixture(t)
  const initial = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  assert.equal(initial.kit.sourceRoot, join(f.project, 'design_kit/kit'))
  const skill = initial.kit.skills[0], bundleRoot = join(f.project, 'design_kit/bundles/alpha')
  assert.equal(skill.resourceRoot, bundleRoot)
  assert.equal(skill.authority, f.kit.skills[0].authority)
  assert.deepEqual(await readFile(join(bundleRoot, 'reference/a.bin')), Buffer.from([0,255,128]))
  await writeFile(join(f.source.bundlesRoot, 'alpha/SKILL.md'), 'broken library now')
  assert.equal((await ensureProjectKit(f.project, { loadSource: () => { throw new Error('must not consult library') } })).revision, initial.revision)
  const method = await readFile(join(bundleRoot, 'SKILL.md'), 'utf8')
  await writeFile(join(bundleRoot, 'SKILL.md'), method + '\nCurrent project instruction.\n')
  const next = await loadProjectKit(f.project)
  assert.notEqual(next.revision, initial.revision)
  assert.match(next.kit.skills[0].content, /Current project instruction/)
  assert.equal(next.kit.skills[0].resourceRoot, bundleRoot)
  await writeFile(join(bundleRoot, 'skill.yaml'), (await readFile(join(bundleRoot, 'skill.yaml'), 'utf8')).replace('0.1', '99.0'))
  assert.equal((await loadProjectKit(f.project)).kit.skills[0].version, '99.0', 'source version is provenance, not a mount lock')
  await writeFile(join(bundleRoot, 'skill.yaml'), (await readFile(join(bundleRoot, 'skill.yaml'), 'utf8')).replace(/^version:.*\n/m, ''))
  assert.ok((await loadProjectKit(f.project)).kit.skills[0], 'current source does not require release metadata')
})

test('a real retained closure with effective Bundle override materializes after library removal', async t => {
  const f = await fixture(t), store = new DesignContentStore(join(f.root, 'old-host'))
  const base = await store.retainKitClosure(f.source.root, f.options)
  const replacement = await writeContentBundle(join(f.root, 'replacement'), { name: 'alpha', version: '0.2', files: { 'reference/override.bin': Buffer.from([1,2,255]) } })
  const target = await store.retainBundle(replacement.root, f.options)
  const effective = composeProjectKit({ name: base.name, version: base.version, bundles: { alpha: '0.2' } }, base, [target])
  await rm(f.source.root, { recursive: true })
  await rm(replacement.root, { recursive: true })
  const result = await ensureProjectKit(f.project, { loadSource: async () => effective })
  assert.equal(result.kit.skills[0].version, '0.2')
  assert.deepEqual(await readFile(join(result.kit.skills[0].resourceRoot, 'reference/override.bin')), Buffer.from([1,2,255]))
})

test('existing empty or malformed project source reports actual errors without fallback', async t => {
  const f = await fixture(t)
  await mkdir(join(f.project, 'design_kit'))
  let fallback = 0
  await assert.rejects(ensureProjectKit(f.project, { loadSource: async () => { fallback++; return f.kit } }), /source.json/)
  assert.equal(fallback, 0)
  await rm(join(f.project, 'design_kit'), { recursive: true })
  const saved = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  await writeFile(join(saved.kit.skills[0].resourceRoot, 'schema.yaml'), 'type: [\n')
  await assert.rejects(ensureProjectKit(f.project, { loadSource: async () => { fallback++; return f.kit } }))
  assert.equal(fallback, 0)
})

test('source copying rejects symlinks and keeps project data intact on failure', async t => {
  const f = await fixture(t)
  await writeFile(join(f.project, 'human-data.json'), '{"keep":true}')
  await symlink(join(f.project, 'human-data.json'), join(f.source.bundlesRoot, 'alpha/reference/symlink'))
  await assert.rejects(ensureProjectKit(f.project, { loadSource: async () => f.kit }), /symlink/)
  assert.equal(await readFile(join(f.project, 'human-data.json'), 'utf8'), '{"keep":true}')
})

test('unchanged project source reuses its parsed snapshot and still observes local edits', async t => {
  const f = await fixture(t)
  const first = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  assert.equal(await loadProjectKit(f.project, first), first)
  assert.equal(await ensureProjectKit(f.project, {
    previous: first, loadSource: () => { throw new Error('must not consult library') },
  }), first)
  const path = join(first.kit.skills[0].resourceRoot, 'reference/a.bin')
  await writeFile(path, Buffer.from([0, 65, 128]))
  const changed = await loadProjectKit(f.project, first)
  assert.notEqual(changed, first)
  assert.notEqual(changed.revision, first.revision)
  assert.notEqual(projectKitContentHash(changed.kit), projectKitContentHash(first.kit))
  await writeFile(join(changed.kit.skills[0].resourceRoot, 'schema.yaml'), 'type: [\n')
  await assert.rejects(loadProjectKit(f.project, changed), /YAML|parse|flow|sequence/i)
})

test('file-backed snapshot fingerprints do not serialize their captured resources again', async t => {
  const f = await fixture(t)
  const snapshot = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const digest = projectKitContentHash(snapshot.kit)
  const resources = snapshot.kit.resources
  let reads = 0
  Object.defineProperty(snapshot.kit, 'resources', { get() { reads++; return resources } })
  assert.equal(projectKitContentHash(snapshot.kit), digest)
  assert.equal(projectKitContentHash(snapshot.kit), digest)
  assert.equal(reads, 0, 'an already captured snapshot needs no new resource traversal')
  const mutable = { ...snapshot.kit }
  const before = projectKitContentHash(mutable)
  mutable.mindset += '\nCaller-owned replacement.\n'
  assert.notEqual(projectKitContentHash(mutable), before, 'arbitrary caller objects are not memoized')
})

test('a cached snapshot cannot supply another project resource root', async t => {
  const f = await fixture(t)
  const first = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const otherRoot = join(f.root, 'other-project')
  await mkdir(otherRoot)
  const other = await ensureProjectKit(otherRoot, { loadSource: async () => f.kit })
  assert.equal(first.revision, other.revision)
  const loaded = await loadProjectKit(otherRoot, first)
  assert.notEqual(loaded.kit, first.kit)
  assert.equal(loaded.kit.sourceRoot, join(otherRoot, 'design_kit/kit'))
})

test('new project sources record format-2 identity without pinning the working copy', async t => {
  const f = await fixture(t)
  const saved = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const layout = JSON.parse(await readFile(join(f.project, 'design_kit/source.json'), 'utf8'))
  assert.equal(layout.format, 2)
  assert.equal(layout.kit.name, saved.kit.name)
  assert.equal(layout.kit.version, String(saved.kit.version))
  assert.match(layout.kit.revision, /^[a-f0-9]{64}$/)
  assert.equal(layout.kit.definitionHash, projectKitContentHash(saved.kit))
  assert.equal(layout.bundles.length, 1)
  const bundle = layout.bundles[0]
  assert.equal(bundle.name, 'alpha')
  assert.equal(bundle.version, String(saved.kit.skills[0].version))
  assert.match(bundle.revision, /^[a-f0-9]{64}$/)
  assert.equal(bundle.definitionHash.length, 64)
  assert.deepEqual(layout.baseline.bundleRevisions, { alpha: bundle.revision })
  assert.equal(layout.baseline.kitRevision, layout.kit.revision)
  assert.match(layout.baseline.capturedAt, /^\d{4}-\d{2}-\d{2}T/u)
  const status = await projectKitStatus(f.project)
  assert.equal(status.state, 'current')
  assert.equal(status.origin, 'imported')
  assert.deepEqual(status.changedBundles, [])
  assert.equal(status.recorded.definitionHash, layout.kit.definitionHash)
})

test('project status distinguishes local edits, updates and conflicts without rewriting files', async t => {
  const f = await fixture(t)
  const saved = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const sourcePath = join(f.project, 'design_kit/source.json')
  const before = await readFile(sourcePath, 'utf8')
  const bundleRoot = saved.kit.skills[0].resourceRoot
  await writeFile(join(bundleRoot, 'SKILL.md'), (await readFile(join(bundleRoot, 'SKILL.md'), 'utf8')) + '\nLocal instruction.\n')
  const modified = await projectKitStatus(f.project)
  assert.equal(modified.state, 'locally-modified')
  assert.deepEqual(modified.changedBundles, ['alpha'])
  assert.equal((await projectKitStatus(f.project, { ...f.kit, version: '99.0' })).state, 'content-conflict')
  await writeFile(join(bundleRoot, 'SKILL.md'), await readFile(join(f.source.bundlesRoot, 'alpha/SKILL.md')))
  assert.equal((await projectKitStatus(f.project, { ...f.kit, version: '99.0' })).state, 'update-available')
  const diverged = { ...f.kit, skills: [{ ...f.kit.skills[0], description: 'diverged at the same version' }] }
  assert.equal((await projectKitStatus(f.project, diverged)).state, 'content-conflict')
  assert.equal(await readFile(sourcePath, 'utf8'), before, 'status observation must not rewrite source identity')
})

test('legacy format-1 project sources remain readable and are reported unverified', async t => {
  const f = await fixture(t)
  const saved = await ensureProjectKit(f.project, { loadSource: async () => f.kit })
  const sourcePath = join(f.project, 'design_kit/source.json')
  const current = JSON.parse(await readFile(sourcePath, 'utf8'))
  const legacy = { format: 1, kit: { sourceId: current.kit.sourceId, mindset: current.kit.mindset, manifest: current.kit.manifest },
    bundles: current.bundles.map(({ name, sourceId }) => ({ name, sourceId })) }
  await writeFile(sourcePath, JSON.stringify(legacy))
  const loaded = await loadProjectKit(f.project)
  assert.equal(loaded.kit.skills[0].name, saved.kit.skills[0].name)
  const status = await projectKitStatus(f.project)
  assert.equal(status.state, 'unverified')
  assert.equal(status.origin, undefined)
  assert.equal(status.recorded, undefined)
  assert.equal(status.actual.definitionHash, projectKitContentHash(loaded.kit))
})

async function switchFixture(t) {
  const f = await fixture(t)
  const backend = process.env.YUGOO_GIT_BACKEND
  process.env.YUGOO_GIT_BACKEND = 'cli'
  t.after(() => { if (backend) process.env.YUGOO_GIT_BACKEND = backend; else delete process.env.YUGOO_GIT_BACKEND })
  const options = { projectsRoot: join(f.root, 'projects'), stateRoot: join(f.root, 'state') }
  const registry = new DesignProjectRegistry(options)
  const { projectId, root } = await registry.create('Switch', { provider: 'ladybug-wasm' })
  const other = await writeContentCatalog(join(f.root, 'second'), { name: 'second_kit', version: '2.0',
    bundles: [{ name: 'alpha', files: { 'reference/a.bin': Buffer.from([0,255,128]) } }, { name: 'beta' }] })
  const second = await loadDesignKit(contentNodeFs, other.root, f.options)
  const select = async (source, validate = () => {}) => registry.setKitPin(projectId,
    { name: source.name, version: source.version }, undefined, { previous: (await registry.open(projectId)).kit, source, validate })
  return { root, secondRoot: other.root, first: f.kit, second, select, reopen: () => new DesignProjectRegistry(options).open(projectId), git: new GitVersioning(nodeDesignProjectSpawn, root) }
}

test('switching Kits publishes the real closure and pin, retaining design facts, edits and binary resources', async t => {
  const { root, first, second, select, reopen, git } = await switchFixture(t)
  await select(first)
  const method = join(root, 'design_kit/bundles/alpha/SKILL.md')
  const edited = (await readFile(method, 'utf8')) + '\nProject-only instruction.\n'
  await writeFile(method, edited)
  await writeFile(join(root, 'design_kit/local-note.md'), 'Keep my note')
  await writeFile(join(root, 'design_files/my-note.txt'), 'Do not publish this')
  await select(second)
  const project = await reopen()
  assert.deepEqual(project.kit, { name: 'second_kit', version: '2.0' })
  const { kit } = await loadProjectKit(project.root)
  assert.equal(kit.name, project.kit.name)
  assert.deepEqual(kit.skills.map(skill => skill.name), ['alpha','beta'])
  assert.equal(await readFile(method, 'utf8'), edited)
  assert.deepEqual(await readFile(join(kit.skills[0].resourceRoot, 'reference/a.bin')), Buffer.from([0,255,128]))
  const head = await git.head()
  const paths = await git.listPathsAt(head)
  assert.ok(paths.includes('design_kit/bundles/beta/SKILL.md'))
  assert.ok(!paths.includes('design_files/my-note.txt'))
  assert.equal(await readFile(join(root, 'design_files/my-note.txt'), 'utf8'), 'Do not publish this')
  const { execFileSync } = await import('node:child_process')
  assert.equal(execFileSync('git', ['show', 'HEAD^:design_kit/local-note.md'], { cwd: root, encoding: 'utf8' }), 'Keep my note')
  await select(second)
  assert.equal(await git.head(), head)
  await select(first)
  assert.equal((await reopen()).kit.name, first.name)
  assert.equal((await loadProjectKit(root)).kit.name, first.name)
  assert.equal(await readFile(method, 'utf8'), edited)
  assert.ok(!(await git.listPathsAt(await git.head())).includes('design_kit/bundles/beta/SKILL.md'))
})

test('interrupted initial copy cannot bind B while serving A, and failed publication restores the prior pair', async t => {
  const { root, first, second, select, reopen } = await switchFixture(t)
  await ensureProjectKit(root, { loadSource: async () => first })
  await assert.rejects(select(second, () => { throw Error('unsupported') }), /unsupported/)
  assert.equal((await reopen()).kit, undefined)
  assert.equal((await loadProjectKit(root)).kit.name, first.name)
  await select(second)
  assert.equal((await reopen()).kit.name, second.name)
  assert.equal((await loadProjectKit(root)).kit.name, second.name)
  const before = await readFile(join(root, 'project.json'))
  const original = GitVersioning.prototype.commitExactReceipt
  const mock = t.mock.method(GitVersioning.prototype, 'commitExactReceipt', function(message, ...args) {
    if (message.startsWith('Select Design Kit')) throw Error('CAS failed')
    return original.call(this, message, ...args)
  })
  await assert.rejects(select(first), /CAS failed/)
  mock.mock.restore()
  assert.deepEqual(await readFile(join(root, 'project.json')), before)
  assert.equal((await loadProjectKit(root)).kit.name, second.name)
})

test('divergent shared Bundle edits report the affected path without replacing either definition', async t => {
  const { root, first, second, secondRoot, select, reopen, git } = await switchFixture(t)
  await select(first)
  const head = await git.head()
  const note = join(root, 'design_kit/bundles/alpha/project-only.md')
  await writeFile(note, 'keep')
  await writeFile(join(second.skills[0].resourceRoot, 'other.md'), 'upstream change')
  const changed = await loadDesignKit(contentNodeFs, secondRoot, { sourceId: 'trusted:project-source-fixture' })
  await assert.rejects(select(changed), /design_kit\/bundles\/alpha/)
  assert.equal(await readFile(note, 'utf8'), 'keep')
  assert.equal(await git.head(), head)
  assert.equal((await reopen()).kit.name, first.name)
})

test('a failed switch restores the old pair and keeps a concurrent edit of the rejected Kit', async t => {
  const { root, first, second, select, reopen } = await switchFixture(t)
  await select(first)
  const original = GitVersioning.prototype.commitExactReceipt
  t.mock.method(GitVersioning.prototype, 'commitExactReceipt', async function(message, ...args) {
    if (message.startsWith('Select Design Kit')) {
      await writeFile(join(root, 'design_kit/new-edit.txt'), 'unpublished work')
      throw Error('CAS failed')
    }
    return original.call(this, message, ...args)
  })
  await assert.rejects(select(second), /concurrent edit preserved at/)
  const retained = (await readdir(root)).find(name => name.startsWith('.project-'))
  assert.equal(await readFile(join(root, retained, 'design_kit/new-edit.txt'), 'utf8'), 'unpublished work')
  assert.equal((await reopen()).kit.name, first.name)
  assert.equal((await loadProjectKit(root)).kit.name, first.name)
})

for (const sameVersion of [false, true]) test(`unpinned namesake with ${sameVersion ? 'same' : 'older'} version cannot replace selected content`, async t => {
  const { root, first, select, reopen } = await switchFixture(t)
  await ensureProjectKit(root, { loadSource: async () => first })
  const version = sameVersion ? first.version : '3.0'
  const selected = await writeContentCatalog(join(root, '..', 'third'), {
    name: first.name, version, bundles: [{ name: 'gamma' }],
  })
  await select(await loadDesignKit(contentNodeFs, selected.root, { sourceId: 'trusted:project-source-fixture' }))
  assert.equal((await reopen()).kit.version, version)
  const { kit } = await loadProjectKit(root)
  assert.equal(kit.version, version)
  assert.deepEqual(kit.skills.map(skill => skill.name), ['gamma'])
})

test('reselecting a bound Kit keeps its local method even when the library changed', async t => {
  const { root, first, select } = await switchFixture(t)
  await select(first)
  const path = join((await loadProjectKit(root)).kit.skills[0].resourceRoot, 'SKILL.md')
  const edited = await readFile(path, 'utf8') + '\nLocal method.\n'
  await writeFile(path, edited)
  const changed = await writeContentCatalog(join(root, '..', 'third'), {
    name: first.name, version: first.version, bundles: [{ name: 'gamma' }],
  })
  await select(await loadDesignKit(contentNodeFs, changed.root, { sourceId: 'trusted:project-source-fixture' }))
  assert.equal(await readFile(path, 'utf8'), edited)
  assert.deepEqual((await loadProjectKit(root)).kit.skills.map(skill => skill.name), ['alpha'])
})

test('a missing old layout cannot block a switch with identical shared Bundle bytes', async t => {
  const { root, first, second, select, reopen } = await switchFixture(t)
  await select(first)
  await rm(join(root, 'design_kit/source.json'))
  await select(second)
  assert.equal((await reopen()).kit.name, second.name)
  assert.equal((await loadProjectKit(root)).kit.name, second.name)
})
