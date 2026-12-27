/** Actual DSH Service constructor, loader and project selection over isolated Node storage/Git.
 * Host prompt/tool registration and knowledge lifecycle are finite fixtures; no model or running Host. */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink, rename, stat, utimes } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import DesignService from '../src/design-service.ts'
import { apply, loadConfiguredDesignKit } from '../src/kit-loader-plugin.ts'
import { contentNodeFs } from '../src/content-store.ts'
import { GitVersioning } from '../src/git.ts'
import { nodeDesignProjectSpawn } from '../src/design-project.ts'
import { DesignPanelRemote } from '../src/panel-remote.ts'
import { projectKitContentHash } from '../src/project-content.ts'
import { designClarityDigest, parseDesignClarityReported } from '../src/design-clarity-report.ts'
import { commitDesignProjectRecords } from '../src/design-project-records.ts'
import { nodeFs } from '../src/service-tools.ts'
import { writeContentCatalog, writeContentBundle } from './fixtures/content-catalog.mjs'

async function sourceFiles(root, prefix = '') {
  const files = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = prefix + entry.name
    if (entry.isDirectory()) files.push(...await sourceFiles(join(root, entry.name), path + '/'))
    else files.push({ path, base64: (await readFile(join(root, entry.name))).toString('base64') })
  }
  return files
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-accepted-content-'))
  const oldHome = process.env.DSH_HOME
  const oldGit = process.env.YUGOO_GIT_BACKEND
  process.env.DSH_HOME = join(root, 'home')
  process.env.YUGOO_GIT_BACKEND = 'cli' // Real Git; this source test does not build the unchanged worker entry.
  const stateRoot = join(root, 'runtime'), projectsRoot = join(root, 'projects'), sourceRoot = join(root, 'source')
  const definition = async (version = '1.1', bundleVersion = '1.0') => writeContentCatalog(sourceRoot, {
    version, bundles: [{ name: 'alpha', version: bundleVersion,
      files: { 'reference/preserved.bin': Buffer.from([0, 255, 128, bundleVersion === '1.0' ? 1 : 2]) } }, { name: 'beta', version: '1.0' }],
  })
  const source = await definition()
  const packageName = 'fixture-catalog_fixture', host = join(root, 'host')
  await mkdir(join(host, 'node_modules'), { recursive: true })
  await symlink(sourceRoot, join(host, 'node_modules', packageName), 'dir')
  const services = []
  t.after(async () => {
    for (const f of services.reverse()) await f.close()
    if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome
    if (oldGit === undefined) delete process.env.YUGOO_GIT_BACKEND; else process.env.YUGOO_GIT_BACKEND = oldGit
    await rm(root, { recursive: true, force: true })
  })
  let number = 0
  async function start({ contentStateRoot, legacyRoot, discovery = false, watch = false, extraBundles } = {}) {
    const ctx = new Context()
    const contexts = new Map()
    ctx.provide('systemPrompt', { variable() {}, section() {}, context(definition) { contexts.set(definition.name, definition) } })
    ctx.provide('tools', { register() {}, get() {} })
    let preExecute
    const on = ctx.on.bind(ctx)
    ctx.on = (name, ...args) => { if (name === 'tools/pre-execute') preExecute = args[0]; return on(name, ...args) }
    ctx.provide('subprocess', {})
    const service = new DesignService(ctx, { stateRoot, projectsRoot, hostInstanceId: 'isolated', ...(contentStateRoot ? { contentStateRoot } : {}) })
    service.spawnAdapter = () => nodeDesignProjectSpawn
    service.requireKnowledgeRuntime = () => ({ defaultProvider: 'fixture' })
    service.advisoryRuntimeStatus = () => undefined
    service.knowledgeLifecycleFor = () => ({ prepare: async () => ({ finalize: async () => ({}), abort: async () => {} }), close: async () => {}, restore: async () => {} })
    service.notifyWorkspaceChange = () => {}
    const agent = { id: `isolated-${++number}`, session: { header: {} } }, signal = new AbortController().signal
    const disposers = [], warnings = []
    const config = { watch, watchUsePolling: true, watchPollIntervalMs: 20, watchStabilityThresholdMs: 40, watchDebounceMs: 20,
      ...(legacyRoot ? { contentStateRoot: legacyRoot } : {}),
      ...(discovery ? { discoveryRoots: [join(sourceRoot, 'kits')], bundleRoots: [{ rootDir: source.bundlesRoot, sourceId: 'package:independent' }] }
        : { packageName, discoveryRoots: [], ...(extraBundles ? { bundleRoots: [{ rootDir: extraBundles, sourceId: 'package:fixture-catalog_fixture' }] } : {}) }) }
    const loader = { design: service, baseUrl: pathToFileURL(join(host, 'host.mjs')).href,
      effect: fn => disposers.push(fn()), logger: { warn: text => warnings.push(String(text)) } }
    const unload = async () => { for (const dispose of disposers.splice(0).reverse()) await dispose?.() }
    let closed = false
    const f = { service, agent, signal, warnings, unload, guard: execution => preExecute({ agent, signal, ...execution }, async () => ({ kind: 'allow' })), reload: async () => { await unload(); await apply(loader, config) },
      context: name => contexts.get(name).text({ agent }),
      async create(name = 'saved project') {
        const result = await service.executeProjectCommand(agent, `new ${name}`, signal)
        assert.equal(result.kind, 'success', result.text)
        return service.projects.require((await service.currentSelection(agent)).projectId)
      },
      async open(id) { const result = await service.executeProjectCommand(agent, `open ${id}`, signal); assert.equal(result.kind, 'success', result.text) },
      async accept() { return service.selectProjectMindset(agent, 'catalog_fixture', signal) },
      async close() { if (!closed) { closed = true; await unload(); await ctx.fiber.dispose() } },
    }
    services.push(f)
    await apply(loader, config)
    return f
  }
  return { root, stateRoot, sourceRoot, source, start, definition,
    index: contentRoot => readFile(join(contentRoot ?? stateRoot, 'content/index.json'), 'utf8') }
}


for (const discovery of [false, true]) test(`${discovery ? 'discovered' : 'packaged'} project source survives library changes and fresh Service, without a local release`, async t => {
  const f = await fixture(t), first = await f.start({ discovery })
  const project = await first.create()
  await first.accept()
  const accepted = first.service.requireKitForAgent(first.agent)
  assert.equal(accepted.sourceRoot, join(project.root, 'design_kit/kit'))
  const alpha = accepted.skills.find(skill => skill.name === 'alpha')
  const oldMethod = alpha.content
  await first.close()
  await f.definition('1.2', '1.1')
  const restarted = await f.start({ discovery })
  await restarted.open(project.projectId)
  const old = restarted.service.requireKitForAgent(restarted.agent)
  assert.equal(old.skills.find(skill => skill.name === 'alpha').content, oldMethod)
  assert.deepEqual(await readFile(join(old.skills.find(skill => skill.name === 'alpha').resourceRoot, 'reference/preserved.bin')), Buffer.from([0, 255, 128, 1]))
  await restarted.accept()
  assert.equal(restarted.service.requireKitForAgent(restarted.agent).version, '1.1')
  const next = await restarted.create('next project')
  await restarted.accept()
  assert.equal(restarted.service.requireKitForAgent(restarted.agent).version, '1.2')
  assert.equal((await restarted.service.projects.require(project.projectId)).kit.version, '1.1')
  assert.notEqual(next.root, project.root)
})

test('current project source changes refresh subsequent methods and invalidate already issued stores without a reopen gate', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create(); await host.accept()
  const before = host.service.requireKitForAgent(host.agent), source = before.skills.find(skill => skill.name === 'alpha').resourceRoot
  const files = await host.service.designFilesForProject(host.agent, project.projectId, contentNodeFs)
  const method = await readFile(join(source, 'SKILL.md'), 'utf8')
  await writeFile(join(source, 'SKILL.md'), method + '\nNew project instruction.\n')
  await host.service.refreshProjectKit(host.agent)
  assert.match(host.service.requireKitForAgent(host.agent).skills.find(skill => skill.name === 'alpha').content, /New project instruction/)
  await assert.rejects(files.head(), /previous content/)
  assert.equal((await host.service.projectForAgent(host.agent)).projectId, project.projectId)
  await rm(f.sourceRoot, { recursive: true })
  await host.accept()
  assert.match(host.service.requireKitForAgent(host.agent).skills.find(skill => skill.name === 'alpha').content, /New project instruction/)
})

test('file-backed workspace reads reuse the Kit snapshot and still load edited project methods', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create(); await host.accept()
  const root = host.service.requireKitForAgent(host.agent).skills.find(skill => skill.name === 'alpha').resourceRoot
  await writeFile(join(root, 'reference/large.js'), '/* captured resource */\n' + 'x'.repeat(1024 * 1024))
  await host.service.refreshProjectKit(host.agent)
  const first = host.service.requireKitForAgent(host.agent)
  const fingerprint = projectKitContentHash(first)
  for (let index = 0; index < 3; index++) {
    await host.service.readProjectWorkspaceSnapshot(host.agent, project.projectId, host.signal)
    assert.equal(host.service.requireKitForAgent(host.agent), first,
      'ordinary file-backed workspace polling must not rebuild the same Kit')
    assert.equal(projectKitContentHash(first), fingerprint)
  }
  const method = join(root, 'SKILL.md')
  await writeFile(method, await readFile(method, 'utf8') + '\nCurrent user-authored method.\n')
  await host.service.readProjectWorkspaceSnapshot(host.agent, project.projectId, host.signal)
  const next = host.service.requireKitForAgent(host.agent)
  assert.notEqual(next, first)
  assert.match(next.skills.find(skill => skill.name === 'alpha').content, /Current user-authored method/)
  assert.notEqual(projectKitContentHash(next), fingerprint)
})

test('concurrent reviewers share only the current Kit check at the same publication and stage', async t => {
  const f = await fixture(t), { service, agent, signal, create, accept } = await f.start()
  const { projectId } = await create()
  await accept()
  const method = () => service.requireKitForAgent(agent).skills.find(skill => skill.name === 'alpha')
  const file = join(method().resourceRoot, 'SKILL.md')
  const original = await readFile(file, 'utf8')
  const checkpoint = (await service.projects.status(projectId)).lastCheckpoint
  const admission = { phase: 'admission', checkpoint }
  const review = (scope = admission, cancel = signal) => service.projectForAgent(agent, cancel, scope)
  // Enter the Kit check together regardless of filesystem/registry scheduling.
  const resolve = service.projects.require.bind(service.projects)
  const project = await resolve(projectId)
  t.mock.method(service.projects, 'require', async id => {
    assert.equal(id, projectId)
    return project
  })
  const read = fs.readFile
  const cancel = new AbortController()
  let reads = 0
  const observed = t.mock.method(fs, 'readFile', (path, ...args) => {
    if (path === file) {
      reads++
      cancel.abort()
    }
    return read(path, ...args)
  })
  syncBuiltinESMExports()
  t.after(() => { observed.mock.restore(); syncBuiltinESMExports() })
  await Promise.all([assert.rejects(review(admission, cancel.signal), { name: 'AbortError' }), review(), review()])
  assert.equal(reads, 1)
  reads = 0
  await Promise.all([review(), review({ ...admission, checkpoint: '0'.repeat(40) }),
    review({ ...admission, phase: 'evidence' }), service.projectForAgent(agent, signal)])
  assert.equal(reads, 4, 'another commit, evidence capture and ordinary consumers read independently')
  reads = 0
  await Promise.all([0, 1, 2].map(() => service.advisoryEvidence(agent, checkpoint, signal)))
  assert.equal(reads, 1)
  await writeFile(file, original + '\nRevised while the project is open.\n')
  await review()
  assert.match(method().content, /Revised while/)
  await rm(file)
  const failed = await Promise.allSettled([review(), review()])
  assert.deepEqual(failed.map(result => result.status), ['rejected', 'rejected'])
  await writeFile(file, original)
  await review()
  assert.doesNotMatch(method().content, /Revised while/)
})

for (const race of ['cancel', 'replace', 'fail', 'reopen', 'restored', 'repaired']) {
  test(`a late Kit check cannot serve another review or displace its source (${race})`, async t => {
    const f = await fixture(t), host = await f.start()
    const project = await host.create()
    await host.accept()
    const { service, agent, signal } = host
    const method = () => service.requireKitForAgent(agent).skills.find(skill => skill.name === 'alpha')
    const file = join(method().resourceRoot, 'SKILL.md')
    const original = await readFile(file, 'utf8')
    const epoch = service.projectContentEpochs.get(project.projectId)
    if (race === 'restored') await writeFile(file, original + '\nTemporary definition.\n')
    const checkpoint = (await service.projects.status(project.projectId)).lastCheckpoint
    const review = (phase, abort = signal) => service.projectForAgent(agent, abort, { phase, checkpoint })
    const paused = Promise.withResolvers(), release = Promise.withResolvers()
    const read = fs.readFile
    let first = true, layoutReads = 0
    const observed = t.mock.method(fs, 'readFile', async (path, ...args) => {
      if (path === join(project.root, 'design_kit/source.json')) layoutReads++
      const bytes = await read(path, ...args)
      // Hold the final walk of the changed definition, after initial hash and layout.
      if (path === file && first && (race !== 'restored' || layoutReads >= 3)) {
        first = false
        paused.resolve()
        await release.promise
        if (race === 'fail' || race === 'repaired') throw new Error('interrupted old read')
      }
      return bytes
    })
    syncBuiltinESMExports()
    t.after(() => { release.resolve(); observed.mock.restore(); syncBuiltinESMExports() })
    const abort = new AbortController()
    const originalRead = Promise.allSettled([review('admission', abort.signal)])
    await paused.promise
    try {
      if (race === 'reopen') {
        await host.create('different project')
        await host.open(project.projectId)
      } else if (race === 'restored' || race === 'repaired') {
        await writeFile(file, original)
        await review('evidence')
        assert.doesNotMatch(method().content, /Temporary definition/)
      } else {
        if (race === 'cancel') abort.abort()
        await writeFile(file, original + '\nChanges made after the first read.\n')
        if (race === 'cancel') {
          // Let the replacement join or start its own check before releasing the old bytes.
          const entered = Promise.withResolvers()
          const check = service.prepareReviewKit.bind(service)
          t.mock.method(service, 'prepareReviewKit', (...args) => {
            const result = check(...args)
            entered.resolve()
            return result
          })
          const next = review('admission')
          await entered.promise
          release.resolve()
          await next
        } else await review('evidence')
        assert.match(method().content, /Changes made after/)
      }
    } finally { release.resolve() }
    const [old] = await originalRead
    if (race === 'restored' || race === 'repaired') {
      assert.doesNotMatch(method().content, /Temporary definition/)
      assert.equal(service.projectContentEpochs.get(project.projectId), epoch)
    } else if (race !== 'reopen') assert.match(method().content, /Changes made after/)
    assert.equal(old.status, 'rejected')
    assert.match(old.reason.message, { cancel: /abort/i, replace: /source changed/, fail: /interrupted old read/,
      restored: /source changed/, repaired: /interrupted old read/,
      reopen: /selected Design Project changed/ }[race])
  })
}

test('display refresh checks the current Kit inventory without rereading unchanged assets', async t => {
  const f = await fixture(t), { service, agent, signal, create, accept } = await f.start()
  const { projectId } = await create()
  await accept()
  const current = () => service.requireKitForAgent(agent)
  const display = () => service.withWorkspaceRead(agent, signal,
    () => service.readProjectWorkspaceSnapshot(agent, projectId, signal))
  const root = current().skills.find(skill => skill.name === 'alpha').resourceRoot
  const asset = join(root, 'reference/opaque.bin')
  await writeFile(asset, Buffer.from([0, 255, 128]))
  await display()
  const first = current()
  const read = fs.readFile
  let reads = 0
  const observed = t.mock.method(fs, 'readFile', (file, ...args) => {
    if (file === asset) reads++
    return read(file, ...args)
  })
  syncBuiltinESMExports()
  t.after(() => { observed.mock.restore(); syncBuiltinESMExports() })
  await display()
  assert.equal(current(), first)
  assert.equal(reads, 0, 'unchanged display did not need the binary bytes')
  await service.refreshProjectKit(agent)
  assert.ok(reads > 0, 'ordinary consumption still verifies current bytes')
  const original = await stat(asset)
  await writeFile(asset, Buffer.from([0, 127, 128]))
  await utimes(asset, original.atime, original.mtime)
  await display()
  const edited = current()
  assert.notEqual(projectKitContentHash(edited), projectKitContentHash(first))
  await writeFile(asset + '.new', Buffer.from([0, 255, 128]))
  await utimes(asset + '.new', original.atime, original.mtime)
  await rename(asset + '.new', asset)
  await display()
  assert.equal(projectKitContentHash(current()), projectKitContentHash(first))
  await rm(asset)
  await display()
  assert.notEqual(projectKitContentHash(current()), projectKitContentHash(first))
})

test('workspace output cannot cross a project switch during final checks', async t => {
  const f = await fixture(t), { service, agent, signal, create, accept } = await f.start()
  await create()
  await accept()
  const active = service.activeWorkspaces.get(agent)
  await assert.rejects(service.withWorkspaceRead(agent, signal, async () => {
    service.workspaceReadScope.getStore().checks.push(async () => {
      service.activeWorkspaces.set(agent, { ...active, project: { ...active.project, projectId: 'other-project' } })
    })
  }), /project selection changed/)
})

test('new project selection uses Host current-source port; existing projects never reconsult it', async t => {
  const f = await fixture(t), host = await f.start()
  const library = host.service.listKits()[0]
  let loads = 0
  const dispose = host.service.registerCurrentKitSource({ load: async name => { loads++; assert.equal(name, library.name); return library }, list: async () => [{ name: library.name, version: library.version }] })
  await host.create(); await host.accept()
  assert.equal(loads, 1)
  await host.accept()
  assert.equal(loads, 1)
  await host.create('another'); await host.accept()
  assert.equal(loads, 2)
  dispose()
})

test('the assessment pin survives only record refreshes under the same selection and Kit', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create(); await host.accept()
  const { service, agent, signal } = host
  const refresh = () => service.readProjectWorkspaceSnapshot(agent, project.projectId, signal)
  const input = () => service.clarityInputForAgent(agent)
  const record = async n => {
    const path = 'design_records/reviews/fixture.json'
    await mkdir(join(project.root, path, '..'), { recursive: true })
    await writeFile(join(project.root, path), JSON.stringify({ n }))
    return commitDesignProjectRecords({ projectRoot: project.root, paths: [path], message: 'Review fixture' })
  }
  const baseline = input()
  const first = await record(1)
  assert.notEqual(first, baseline.assessedCheckpoint)
  assert.equal((await refresh()).checkpoint, first)
  assert.equal(service.activeWorkspaces.get(agent).checkpoint, first)
  assert.deepEqual(input(), baseline)
  const second = await record(2)
  assert.equal((await refresh()).checkpoint, second)
  assert.deepEqual(input(), baseline)
  const file = join(project.root, 'design_kit/bundles/alpha/SKILL.md')
  await writeFile(file, await readFile(file, 'utf8') + '\nUpdated method.\n')
  await service.refreshProjectKit(agent)
  assert.notEqual(input().kitContentHash, baseline.kitContentHash)
  assert.equal(input().assessedCheckpoint, second)
  await refresh()
  const next = input()
  await record(3)
  await refresh()
  assert.deepEqual(input(), next)
  const git = async (...args) => {
    const res = await nodeDesignProjectSpawn({ argv: ['git', ...args], cwd: project.root })
    assert.equal(res.exitCode, 0, res.stderr)
    return res.stdout.trim()
  }
  await writeFile(join(project.designFilesRoot, 'evidence.bin'), Buffer.from([0, 255, 0]))
  await git('add', '--', 'design_files/evidence.bin')
  await git('-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-qm', 'New evidence', '--', 'design_files/evidence.bin')
  const changed = await git('rev-parse', 'HEAD')
  assert.equal((await refresh()).checkpoint, changed)
  assert.equal(input().assessedCheckpoint, changed, 'matching Bundle JSON alone is insufficient')
  const later = await record(4)
  await refresh()
  assert.equal(input().assessedCheckpoint, changed)
  // Hold an actual projection across A → B → A. A matching project ID alone
  // must not let that stale read reinstall the old conversation's input.
  const registry = service.projects
  const snapshot = registry.snapshot.bind(registry)
  const captured = Promise.withResolvers(), resume = Promise.withResolvers()
  registry.snapshot = async (...args) => {
    const result = await snapshot(...args)
    registry.snapshot = snapshot
    captured.resolve()
    await resume.promise
    return result
  }
  const stale = refresh()
  await captured.promise
  await host.create('different project')
  await host.open(project.projectId)
  resume.resolve()
  await assert.rejects(stale, /selected Design Project changed/)
  assert.notEqual(input().selectionRevision, baseline.selectionRevision)
  assert.equal(input().assessedCheckpoint, later)
})

test('a display read started before Kit selection cannot remove the selected Kit from the next model request', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create()
  const { service, agent, signal } = host
  const read = Promise.withResolvers(), resume = Promise.withResolvers()
  const display = service.withWorkspaceRead(agent, signal, async () => {
    const unbound = await service.projects.require(project.projectId, signal)
    read.resolve(unbound.kit)
    await resume.promise
    return service.readProjectWorkspaceSnapshot(agent, project.projectId, signal)
  })
  assert.equal(await read.promise, undefined)
  await host.accept()
  const selected = service.requireKitForAgent(agent)
  resume.resolve()
  await assert.rejects(display, /Kit .*changed while reading/)
  assert.equal(service.kitForAgent(agent), selected)
  assert.match(service.renderMindset(agent), /<design_skill_catalog>/)
  assert.doesNotMatch(service.renderMindset(agent), /no active Design Kit/)
  const next = await service.readProjectWorkspaceSnapshot(agent, project.projectId, signal)
  assert.equal(next.kit.name, selected.name)
})

test('a single workspace read refreshes both changed Kit and changed evidence, including overlapping reads', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create(); await host.accept()
  const { service, agent, signal } = host
  const refresh = () => service.readProjectWorkspaceSnapshot(agent, project.projectId, signal)
  const input = () => service.clarityInputForAgent(agent)
  const base = input()
  const method = join(project.root, 'design_kit/bundles/alpha/SKILL.md')
  await writeFile(method, await readFile(method, 'utf8') + '\nUpdated method during refresh.\n')
  const publish = async n => {
    const command = async (...args) => {
      const res = await nodeDesignProjectSpawn({ argv: ['git', ...args], cwd: project.root })
      assert.equal(res.exitCode, 0, res.stderr)
      return res.stdout.trim()
    }
    await writeFile(join(project.designFilesRoot, 'source.bin'), Buffer.from([n, 255]))
    await command('add', '--', 'design_files/source.bin')
    await command('-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-qm', 'Source change', '--', 'design_files/source.bin')
    return command('rev-parse', 'HEAD')
  }
  const initial = await publish(1)
  assert.equal((await refresh()).checkpoint, initial)
  assert.notEqual(input().kitContentHash, base.kitContentHash)
  assert.equal(input().assessedCheckpoint, initial)
  const registry = service.projects
  const snapshot = registry.snapshot.bind(registry)
  const hold = async () => {
    const captured = Promise.withResolvers(), resume = Promise.withResolvers()
    registry.snapshot = async (...args) => {
      const result = await snapshot(...args)
      registry.snapshot = snapshot
      captured.resolve()
      await resume.promise
      return result
    }
    const pending = refresh()
    await captured.promise
    return async () => { resume.resolve(); return pending }
  }
  for (const n of [2, 3]) {
    const earlier = await hold()
    const current = await publish(n)
    const later = await hold()
    if (n === 2) { await earlier(); await later() }
    else { await later(); await earlier() }
    assert.equal(service.activeWorkspaces.get(agent).checkpoint, current)
    assert.equal(input().assessedCheckpoint, current)
  }
  const latest = await publish(4)
  const complete = await hold()
  registry.snapshot = async () => { throw new Error('later read failed') }
  await assert.rejects(refresh(), /later read failed/)
  registry.snapshot = snapshot
  await complete()
  assert.equal(input().assessedCheckpoint, latest, 'a failed poll cannot discard the successful refresh')

  // An earlier caller can sample HEAD last. Completion and invocation order
  // both give the wrong answer when a read waits inside the registry.
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  registry.snapshot = async (...args) => {
    registry.snapshot = snapshot
    started.resolve()
    await release.promise
    return snapshot(...args)
  }
  const first = refresh()
  await started.promise
  const second = await hold()
  const newest = await publish(5)
  release.resolve()
  assert.equal((await first).checkpoint, newest)
  await second()
  assert.equal(service.activeWorkspaces.get(agent).checkpoint, newest)
  assert.equal(input().assessedCheckpoint, newest)

  const display = () => service.withWorkspaceRead(agent, signal, refresh)
  // The display hint is older than the projection already installed.
  const staleHint = await snapshot(project.projectId, signal)
  const freshCommit = await publish(6)
  await refresh()
  registry.snapshot = async () => { registry.snapshot = snapshot; return staleHint }
  const displayed = await display()
  assert.equal(service.activeWorkspaces.get(agent).checkpoint, freshCommit)
  assert.equal(input().assessedCheckpoint, freshCommit)

  // An unchanged read can finish while Git is confirming a newer display
  // checkpoint. Returning equal data must not invalidate the new projection.
  const earlier = await hold()
  const next = await publish(7)
  const candidate = await snapshot(project.projectId, signal)
  registry.snapshot = async () => { registry.snapshot = snapshot; return candidate }
  const sampled = Promise.withResolvers(), resume = Promise.withResolvers()
  const head = GitVersioning.prototype.head
  const probe = t.mock.method(GitVersioning.prototype, 'head', async function (...args) {
    const value = await head.apply(this, args)
    if (this.repoRoot === project.root && value === next) {
      sampled.resolve()
      await resume.promise
    }
    return value
  })
  const pending = display()
  await sampled.promise
  const queued = Promise.withResolvers()
  const serialize = service.serializeConversationMutation.bind(service)
  service.serializeConversationMutation = (...args) => { queued.resolve(); return serialize(...args) }
  const older = earlier()
  await Promise.race([queued.promise, older])
  resume.resolve()
  const [result, previous] = await Promise.all([pending, older])
  probe.mock.restore()
  service.serializeConversationMutation = serialize
  assert.equal(result.checkpoint, next)
  assert.equal(service.activeWorkspaces.get(agent).checkpoint, next)
  assert.equal(input().assessedCheckpoint, next)
  assert.equal(previous.checkpoint, next)
  assert.equal(displayed.checkpoint, freshCommit)

  // A publication uses the existing store and Journal outside the read queue.
  // It must win even when the disputed snapshot has already been resolved.
  const files = await service.designFilesForProject(agent, project.projectId, nodeFs)
  const kit = service.requireKitForAgent(agent)
  const state = { summary: 'Published while verifying the display.' }
  let saved
  registry.snapshot = async (...args) => {
    if (args[2] !== 'current') return staleHint
    registry.snapshot = snapshot
    const confirmed = await snapshot(...args)
    saved = await files.write('alpha', state, {
      origin: 'panel',
      settleEvent: ({ state, commit }) => service.recordDesignChange(agent, project.projectId, {
        kit: kit.name, version: kit.version, skill: 'alpha', origin: 'panel', state, commit,
      }),
    })
    return confirmed
  }
  const final = await display()
  assert.ok(saved.commit)
  assert.equal(input().assessedCheckpoint, saved.commit)
  assert.equal(final.checkpoint, saved.commit)
  assert.deepEqual(final.design.alpha.state, state)
})

test('the assessment links a declared diagram at the exact save and ignores a later working copy', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create()
  await host.accept()
  const { service, agent } = host
  const kit = service.requireKitForAgent(agent)
  const alpha = kit.skills.find(skill => skill.name === 'alpha')
  const nodes = { source: 'steps', process_field: 'trip', element_field: 'element', label_field: 'purpose' }
  const ui = { component: 'diagram_workspace', source: 'tours', diagram: { format: 'bpmn', file_field: 'asset', inspector: { nodes } } }
  const metadata = { ...alpha.metadata, skillManifest: { presentation: { mode: 'declarative' } }, panelManifest: { ui },
    rendererManifest: { collections: [{ title: 'Tours', source: 'steps', fields: ['purpose'] }] } }
  const declared = { ...kit, skills: [{ ...alpha, metadata }] }
  t.mock.method(service, 'resolveProjectKit', () => declared)
  const path = join(project.designFilesRoot, 'alpha', 'plan.xml')
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, '<task id="Go"/>\n<edge from="Go" to="Done"/>\n<end id="Done"/>')
  for (const args of [['add', '--', path],
    ['-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-qm', 'Saved plan', '--', path]]) {
    const res = await nodeDesignProjectSpawn({ argv: ['git', ...args], cwd: project.root })
    assert.equal(res.exitCode, 0, res.stderr)
  }
  const save = async (asset, publish = operation => operation) => {
    const files = await service.designFilesForProject(agent, project.projectId, nodeFs)
    const state = { tours: { T: { asset } }, steps: { S: { trip: 'T', element: 'Go', purpose: 'Reserve a seat' } } }
    return files.write('alpha', state, { origin: 'agent', settleEvent: async ({ state, commit }) => {
      await writeFile(path, '<task id="Go" label="unpublished"/>')
      await publish(service.recordDesignChange(agent, project.projectId, {
        kit: kit.name, version: kit.version, skill: 'alpha', origin: 'agent', state, commit,
      }, ['/steps/S/purpose']))
    } })
  }
  await save('alpha/plan.xml')
  assert.match(host.context('design:state'), /design_files\/alpha\/plan.xml.*Done/)
  assert.doesNotMatch(host.context('design:state'), /unpublished/)
  assert.doesNotMatch(service.renderDesignState(agent), /Done/)
  await save('alpha/unavailable.xml')
  assert.match(host.context('design:state'), /Reserve a seat/)
  assert.doesNotMatch(host.context('design:state'), /Done|unpublished/)
  const captured = Promise.withResolvers(), resume = Promise.withResolvers()
  const original = GitVersioning.prototype.readBytesAt
  t.mock.method(GitVersioning.prototype, 'readBytesAt', async function (...args) {
    const bytes = await original.apply(this, args)
    if (args[1] === 'alpha/plan.xml') { captured.resolve(); await resume.promise }
    return bytes
  })
  let reading
  await save('alpha/plan.xml', operation => { reading = operation })
  await Promise.race([captured.promise, reading.then(() => assert.fail('expected a linked artifact read'))])
  let latest
  try { latest = await save('alpha/unavailable.xml') } finally { resume.resolve() }
  await reading
  assert.equal(service.clarityInputForAgent(agent).assessedCheckpoint, latest.commit)
  assert.doesNotMatch(host.context('design:state'), /Done|unpublished/)
})

test('only the main assessment at the saved checkpoint receives additional original fields', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create()
  await host.accept()
  const { service, agent } = host
  const kit = service.requireKitForAgent(agent)
  const alpha = kit.skills.find(skill => skill.name === 'alpha')
  const metadata = { ...alpha.metadata, skillManifest: { presentation: { mode: 'declarative' } },
    rendererManifest: { collections: [{ title: 'Tours', source: 'tours', fields: ['purpose'] }] } }
  t.mock.method(service, 'kitForAgent', () => ({ ...kit, skills: [{ ...alpha, metadata }] }))
  const save = async (purpose, paths) => {
    const files = await service.designFilesForProject(agent, project.projectId, nodeFs)
    const state = { tours: { choice: { purpose, actions: { select: 'Reserve a seat' } } } }
    return files.write('alpha', state, { origin: 'agent', settleEvent: ({ state, commit }) =>
      service.recordDesignChange(agent, project.projectId, {
        kit: kit.name, version: kit.version, skill: 'alpha', origin: 'agent', state, commit,
      }, paths) })
  }
  const first = await save('Visit the museum', ['/tours/choice/purpose'])
  assert.equal(service.clarityInputForAgent(agent).assessedCheckpoint, first.commit)
  assert.match(host.context('design:state'), /alpha#\/tours\/choice.*Reserve a seat/)
  assert.doesNotMatch(service.renderDesignState(agent), /Reserve a seat/, 'the next Producer receives the declared summary')
  // A review can record its admission before the first read of the saved commit.
  const path = 'design_records/reviews/fixture.json'
  await mkdir(join(project.root, path, '..'), { recursive: true })
  await writeFile(join(project.root, path), '{}')
  const journal = await commitDesignProjectRecords({ projectRoot: project.root, paths: [path], message: 'Review fixture' })
  assert.notEqual(journal, first.commit)
  const refresh = () => service.readProjectWorkspaceSnapshot(agent, project.projectId, host.signal)
  assert.equal((await refresh()).checkpoint, journal)
  assert.equal(service.clarityInputForAgent(agent).assessedCheckpoint, first.commit)
  assert.match(host.context('design:state'), /alpha#\/tours\/choice.*Reserve a seat/)
  await save('Observe the river', ['/tours/choice/purpose'])
  // A non-JSON change outside the Bundle also counts as changed evidence.
  await writeFile(join(project.designFilesRoot, 'evidence.bin'), Buffer.from([255, 0]))
  for (const args of [['add', '--', 'design_files/evidence.bin'],
    ['-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-qm', 'New evidence', '--', 'design_files/evidence.bin']]) {
    const res = await nodeDesignProjectSpawn({ argv: ['git', ...args], cwd: project.root })
    assert.equal(res.exitCode, 0, res.stderr)
  }
  const changed = await refresh()
  assert.equal(service.clarityInputForAgent(agent).assessedCheckpoint, changed.checkpoint)
  assert.doesNotMatch(host.context('design:state'), /Reserve a seat/)
  // A real settlement can land while the immutable prior tree is being read.
  const prior = await save('Explore the garden', ['/tours/choice/purpose'])
  await writeFile(join(project.root, path), '{"review":2}')
  await commitDesignProjectRecords({ projectRoot: project.root, paths: [path], message: 'Second review' })
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const readEvidence = GitVersioning.prototype.designEvidenceRevisionAt
  t.mock.method(GitVersioning.prototype, 'designEvidenceRevisionAt', async function (commit, signal) {
    if (commit === prior.commit) {
      started.resolve()
      await release.promise
    }
    return readEvidence.call(this, commit, signal)
  })
  const pending = refresh()
  await Promise.race([started.promise, pending.then(() => assert.fail('missing comparison at prior commit'))])
  let latest
  try { latest = await save('See the exhibition') } finally { release.resolve() }
  assert.equal((await pending).checkpoint, latest.commit)
  assert.equal(service.clarityInputForAgent(agent).assessedCheckpoint, latest.commit)
  assert.match(host.context('design:state'), /See the exhibition/)
  assert.doesNotMatch(host.context('design:state'), /Reserve a seat/)
})

test('Panel clarity follows project definitions after library removal; system records stay fresh and real changes expire it', async t => {
  const f = await fixture(t), host = await f.start()
  const project = await host.create(); await host.accept()
  const methodPath = join(project.root, 'design_kit/bundles/alpha/SKILL.md')
  const method = await readFile(methodPath, 'utf8')
  await writeFile(methodPath, method + '\nProject-owned instruction before assessment.\n')
  await host.service.refreshProjectKit(host.agent)
  const kit = host.service.requireKitForAgent(host.agent)
  const pin = (await host.service.projects.require(project.projectId)).kit
  assert.notEqual(projectKitContentHash(kit), projectKitContentHash(host.service.resolveProjectKit(pin)),
    'the library and project have the same identity but different current content')
  const remote = Object.create(DesignPanelRemote.prototype)
  Object.assign(remote, { design: host.service, worktreeProjections: new Map() })
  const read = () => remote.readWorkspace(host.agent, host.signal)
  const files = () => host.service.designFilesForProject(host.agent, project.projectId, nodeFs)
  const report = async () => {
    const checkpoint = await (await files()).head()
    const input = { summary: 'Saved project evidence.', u: { score: 72, evidence: 'User intent.' },
      s: { score: 55, evidence: 'Saved structure.' }, t: { score: 40, evidence: 'Observable outcome.' } }
    const current = host.service.requireKitForAgent(host.agent)
    await host.service.reportClarity(host.agent, parseDesignClarityReported({ ...input, origin: 'main-agent',
      kit: current.name, version: current.version, kitContentHash: projectKitContentHash(current),
      digest: designClarityDigest(input, current.name, current.version) }),
    { expectedProjectId: project.projectId, assessedCheckpoint: checkpoint, signal: host.signal })
    return checkpoint
  }
  const assessedCheckpoint = await report()
  let snapshot = await read()
  assert.equal(snapshot.publicationError, undefined)
  assert.equal(snapshot.access.mode, 'writable')
  assert.equal(snapshot.clarity.needsReassessment, false, 'the report used the project content, not the library copy')
  assert.deepEqual(snapshot.clarity.assessment, { kit: kit.name, version: kit.version, u: 72, s: 55, t: 40 })

  await host.unload()
  assert.equal(host.service.resolveProjectKit(pin), undefined, 'the library source is no longer registered')
  assert.equal((await read()).clarity.needsReassessment, false, 'project content remains sufficient without the library')
  const recordPaths = ['design_records/reviews/fixture.json', 'design_records/knowledge/archive.json']
  for (const path of recordPaths) {
    await mkdir(join(project.root, path, '..'), { recursive: true })
    await writeFile(join(project.root, path), '{}\n')
  }
  await commitDesignProjectRecords({ projectRoot: project.root, paths: recordPaths, message: 'Record fixture decisions' })
  snapshot = await read()
  assert.notEqual(snapshot.checkpoint, assessedCheckpoint)
  assert.equal(await (await files()).sameDesignEvidenceAt(assessedCheckpoint, snapshot.checkpoint), true)
  assert.equal(snapshot.clarity.needsReassessment, false, 'clarity, journal, review and knowledge commits do not change design evidence')
  assert.equal(snapshot.clarity.explanation.assessedCheckpoint, assessedCheckpoint, 'reading never rewrites the assessment pin')

  await (await files()).write('alpha', { summary: 'New product decision.' }, { origin: 'agent', settleEvent: async () => {} })
  assert.equal((await read()).clarity.needsReassessment, true, 'a real saved product fact expires the assessment')
  const reassessed = await report()
  assert.equal((await read()).clarity.needsReassessment, false)
  await writeFile(methodPath, method + '\nChanged project instruction after assessment.\n')
  snapshot = await read()
  assert.equal(snapshot.checkpoint, await (await files()).head())
  assert.equal(await (await files()).sameDesignEvidenceAt(reassessed, snapshot.checkpoint), true)
  assert.equal(snapshot.clarity.needsReassessment, true, 'changed project definitions expire it even without a Design commit')
})

// Real selected project, actual canonical filesystem paths and registered Core guard.
test('ordinary Host edits pass the Service guard while managed data and patch moves remain protected', async t => {
  const f = await fixture(t), active = await f.start()
  const project = await active.create(); await active.accept()
  const routing = JSON.parse(active.context('design:file-routing')
    .match(/<design_file_routing>([\s\S]*?)<\/design_file_routing>/)?.[1] ?? 'null')
  assert.ok(routing, 'a real saved project discloses its binding before a Host mutation is attempted')
  assert.equal(routing.projectRoot, project.root)
  assert.equal(routing.designFilesRoot, project.designFilesRoot)
  assert.deepEqual(routing.executionMode, { main: ['alpha/alpha.json', 'beta/beta.json'], subagent: [] })
  assert.deepEqual(routing.managedUnderProjectRoot.files.map(file => join(routing.projectRoot, file)), [join(project.root, 'project.json')])
  assert.doesNotMatch(active.service.renderDesignState(active.agent), /design_file_routing/, 'Producer business evidence does not acquire parent tool-routing instructions')
  active.agent.ctx = { tools: { get: () => undefined } }
  active.agent.session.header.cwd = project.root
  const file = join(project.root, 'design_kit/bundles/alpha/SKILL.md')
  const before = await readFile(file, 'utf8')
  assert.equal((await active.guard({ name: 'edit', arguments: { file_path: file, old_string: before, new_string: before + '\nUser definition amendment.\n' } })).kind, 'allow')
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: 'design_kit/bundles/alpha/reference/new.md', content: 'Definition resource' } })).kind, 'allow')
  for (const path of ['design_files/alpha/alpha.json', 'design_records/log.json', 'project.json', '.git/config']) {
    assert.equal((await active.guard({ name: 'edit', arguments: { file_path: path, old_string: '', new_string: 'x' } })).kind, 'deny')
  }
  await symlink(join(project.root, 'design_files'), join(project.root, 'design_kit/alias'))
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: 'design_kit/alias/new.json', content: '{}' } })).kind, 'deny')
  await symlink(join(project.root, 'design_files/alpha/alpha.json'), join(project.root, 'notes-alias.md'))
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: 'notes-alias.md', content: '{}' } })).kind, 'deny', 'a plain project filename cannot redirect to managed data')
  await symlink(join(project.root, 'design_files'), join(f.root, 'outside-alias'))
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: join(f.root, 'outside-alias/new.json'), content: '{}' } })).kind, 'deny', 'a new target uses its real existing ancestor')
  await symlink(f.root, join(project.root, 'design_kit/outside'))
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: 'design_kit/outside/new.txt', content: 'x' } })).kind, 'allow', 'ordinary outside targets retain Host authorization')
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: 'notes.md', content: 'Design Files use design_files/.' } })).kind, 'allow')
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: join(project.root, 'ordinary-notes.md'), content: file } })).kind, 'allow')
  assert.equal((await active.guard({ name: 'apply_patch', arguments: { patch: '*** Update File: design_kit/kit/mindset.md\n*** Move to: project.json' } })).kind, 'deny')
  assert.equal(await readFile(file, 'utf8'), before, 'pre-execute admission itself writes no files')
})

test('unrelated Host tools do not depend on selected project metadata', async t => {
  const f = await fixture(t), active = await f.start()
  const project = await active.create(); await active.accept()
  active.agent.ctx = { tools: { get: () => undefined } }
  active.agent.session.header.cwd = project.root
  const metadataPath = join(project.root, 'project.json')
  const metadata = await readFile(metadataPath, 'utf8')
  const outside = join(f.root, 'coding/design_files')
  await mkdir(outside, { recursive: true })
  const managedAlias = join(f.root, 'design-alias')
  await symlink(join(project.root, 'design_files'), managedAlias)
  await writeFile(metadataPath, '{')
  await assert.rejects(active.service.projects.require(project.projectId))

  for (const call of [
    { name: 'read', arguments: { file_path: join(f.root, 'notes.md') } },
    { name: 'glob', arguments: { pattern: '*.md' } },
    { name: 'grep', arguments: { pattern: 'Design Files' } },
    { name: 'bash', arguments: { command: 'pwd' } },
    { name: 'web_search', arguments: { query: 'product documentation' } },
    { name: 'write', arguments: { file_path: join(outside, 'component.ts'), content: 'export {}' } },
    { name: 'edit', arguments: { file_path: 'notes.md', old_string: '', new_string: 'Ordinary Host work' } },
    { name: 'apply_patch', arguments: { patch: `*** Add File: ${join(outside, 'component.test.ts')}\n+export {}` } },
  ]) assert.equal((await active.guard(call)).kind, 'allow', call.name)

  await assert.rejects(active.guard({ name: 'write', arguments: { file_path: 'design_files/alpha/alpha.json', content: '{}' } }),
    'a real managed mutation still needs readable project identity')
  await assert.rejects(active.guard({ name: 'write', arguments: { file_path: join(managedAlias, 'new.json'), content: '{}' } }),
    'aliases still reach the managed-file protection')
  await writeFile(metadataPath, metadata)
  const gitPath = join(project.root, '.git'), brokenGit = join(project.root, 'git-repair')
  await rename(gitPath, brokenGit)
  try {
    await assert.rejects(active.service.projects.require(project.projectId))
    assert.equal((await active.guard({ name: 'write', arguments: { file_path: join(outside, 'component.ts'), content: 'export {}' } })).kind, 'allow')
    await assert.rejects(active.guard({ name: 'write', arguments: { file_path: join(managedAlias, 'new.json'), content: '{}' } }))
  } finally { await rename(brokenGit, gitPath) }
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: 'design_files/alpha/alpha.json', content: '{}' } })).kind, 'deny')
  assert.equal((await active.guard({ name: 'write', arguments: { file_path: 'notes.md', content: 'Ordinary Host work.' } })).kind, 'allow')
})
