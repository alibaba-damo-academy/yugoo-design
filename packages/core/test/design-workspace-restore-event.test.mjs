import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AsyncLocalStorage } from 'node:async_hooks'
import { cp, mkdtemp, mkdir, readFile, writeFile, rename, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { register } = await import('tsx/esm/api')
register()
const { default: DesignService } = await import('../src/design-service.ts')
const { DesignProjectKnowledgeLifecycle } = await import('../src/design-project-knowledge-lifecycle.ts')
const { DESIGN_KNOWLEDGE_PUBLICATION_KEY } = await import('../src/design-knowledge-refresh.ts')
const { writeContentCatalog } = await import('./fixtures/content-catalog.mjs')
const { loadDesignKit } = await import('../src/kit-loader.ts')
const { contentNodeFs } = await import('../src/content-store.ts')
const { nodeDesignProjectSpawn } = await import('../src/design-project.ts')

/** Real Core constructor and public Host activation event before any Panel read.
 * Source/CLI and finite provider ports; not a running native Host or model check. */
async function activationFixture(t, { missing = false, runtime = true, acquireError } = {}) {
  const { Context } = await import('@deepseek-ai/cordis')
  const { default: AgentRegistry } = await import('@deepseek-ai/dsh-agent')
  const { default: SystemPrompt } = await import('@deepseek-ai/dsh-system-prompt')
  const root = await mkdtemp(join(tmpdir(), 'design-activation-'))
  const previousBackend = process.env.YUGOO_GIT_BACKEND
  process.env.YUGOO_GIT_BACKEND = 'cli'
  const ctx = new Context()
  let disposeRuntime
  t.after(async () => {
    try { await ctx.fiber.dispose(); await disposeRuntime?.() }
    finally {
      if (previousBackend === undefined) delete process.env.YUGOO_GIT_BACKEND
      else process.env.YUGOO_GIT_BACKEND = previousBackend
      await rm(root, { recursive: true, force: true })
    }
  })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt, { persona: 'Cold Design activation' })
  ctx.provide('tools', { register() {}, get() {} })
  ctx.provide('subprocess', {})
  const service = new DesignService(ctx, { stateRoot: join(root, 'state'), projectsRoot: join(root, 'projects'), hostInstanceId: 'activation-test' })
  service.spawnAdapter = () => nodeDesignProjectSpawn
  const agent = { id: 'original-cold-session', ctx, session: { id: 'original-cold-session', header: {} }, inject() {} }
  const counts = { acquire: [], release: [] }
  if (runtime) disposeRuntime = service.registerDesignKnowledgeRuntime({
    defaultProvider: 'fixture', service: { revision: async () => 'rev:0' },
    administration: {
      async acquireProject(location) { counts.acquire.push(location.projectId); if (acquireError && counts.acquire.length === 1) throw acquireError },
      async releaseProject(projectId) { counts.release.push(projectId) },
    },
  })
  async function project(name) {
    const catalog = await writeContentCatalog(join(root, name), { name, version: '1.0', bundles: [{ name: 'alpha', version: '1.0' }] })
    const kit = await loadDesignKit(contentNodeFs, catalog.root, { sourceId: `trusted:activation-${name}` })
    const created = await service.projects.create(name, { provider: 'fixture' })
    await service.projects.setKitPin(created.projectId, { name: kit.name, version: kit.version })
    const record = await service.projects.require(created.projectId)
    await service.prepareProjectKit(record, kit)
    return record
  }
  const selected = await project('selected')
  const mindsetPath = join(selected.root, 'design_kit/kit/mindset.md')
  await writeFile(mindsetPath, (await readFile(mindsetPath, 'utf8')) + '\nCurrent project-only cold method.\n')
  const file = join(selected.designFilesRoot, 'alpha/alpha.json')
  await mkdir(join(selected.designFilesRoot, 'alpha'), { recursive: true })
  const saved = JSON.stringify({ summary: 'Preserve the original project facts.' })
  await writeFile(file, saved)
  for (const args of [['add', 'design_files'], ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'Saved fixture facts']]) {
    const result = await nodeDesignProjectSpawn({ argv: ['git', ...args], cwd: selected.root })
    assert.equal(result.exitCode, 0, result.stderr)
  }
  const key = service.bindingKey(agent), binding = await service.bindings.read(key)
  await service.bindings.bind(key, selected.projectId, binding.revision)
  if (missing) await rename(join(selected.root, 'design_kit'), join(root, 'unavailable-original-source'))
  service.projectKits.clear() // A cold process has not resolved this project's definitions.
  const activate = () => ctx.agents.register(agent)
  const prompt = async () => (await ctx.systemPrompt.assemble({ agent })).sections.find(section => section.name === 'design:mindset')?.text
  return { root, service, ctx, agent, selected, counts, activate, prompt, project, file, saved }
}

test('migration uses the source project files before same-version installed and selected copies', async t => {
  const f = await activationFixture(t)
  const installed = await loadDesignKit(contentNodeFs, join(f.root, 'selected'), { sourceId: 'trusted:activation-selected' })
  const registration = f.service.registerKitSource(installed)
  t.after(() => registration.dispose())
  await f.activate()
  const source = join(f.root, 'legacy')
  await mkdir(source)
  for (const entry of ['design_kit', 'design_files', 'project.json']) {
    await cp(join(f.selected.root, entry), join(source, entry), { recursive: true })
  }
  const method = 'design_kit/kit/mindset.md'
  const original = await readFile(join(source, method), 'utf8')
  const first = original + '\nSource draft one.\n', second = original + '\nSelected draft two.\n'
  await writeFile(join(f.selected.root, method), second)
  const migrate = () => f.service.executeProjectCommand(f.agent, `migrate ${source}`, new AbortController().signal)
  await rm(join(source, method))
  await symlink(join(f.selected.root, method), join(source, method))
  const blocked = await migrate()
  assert.equal(blocked.kind, 'error', blocked.text)
  assert.match(blocked.text, /symlink/)
  assert.equal((await f.service.currentSelection(f.agent)).projectId, f.selected.projectId)
  await rm(join(source, method))
  await writeFile(join(source, method), first)
  const result = await migrate()
  assert.equal(result.kind, 'success', result.text)
  const target = await f.service.projects.require((await f.service.currentSelection(f.agent)).projectId)
  assert.equal(await readFile(join(target.root, method), 'utf8'), first)
  assert.match(await f.prompt(), /Source draft one/)
  assert.equal(await readFile(join(source, method), 'utf8'), first)
  assert.equal(await readFile(join(f.selected.root, method), 'utf8'), second)
})

test('migration uses the current project copy before a sole installed Kit and honors a resolvable source pin', async t => {
  const f = await activationFixture(t)
  const catalog = await writeContentCatalog(join(f.root, 'installed'), { name: 'installed', bundles: [{ name: 'beta' }] })
  const installed = await loadDesignKit(contentNodeFs, catalog.root, { sourceId: 'trusted:installed' })
  const registration = f.service.registerKitSource(installed)
  t.after(() => registration.dispose())
  await f.activate()
  const legacy = join(f.root, 'legacy')
  for (const name of ['alpha', 'beta']) {
    const dir = join(legacy, 'design_files', name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${name}.json`), f.saved)
  }
  const migrate = async () => {
    const result = await f.service.executeProjectCommand(f.agent, `migrate ${legacy}`, new AbortController().signal)
    assert.equal(result.kind, 'success', result.text)
    return f.service.projects.require((await f.service.currentSelection(f.agent)).projectId)
  }
  const method = 'design_kit/kit/mindset.md'
  const local = join(f.selected.root, method)
  const savedMethod = (await readFile(local, 'utf8')) + '\nEdited after activation.\n'
  await writeFile(local, savedMethod)
  const target = await migrate()
  assert.deepEqual(target.kit, f.selected.kit)
  assert.equal(await readFile(join(target.designFilesRoot, 'alpha/alpha.json'), 'utf8'), f.saved)
  await assert.rejects(readFile(join(target.designFilesRoot, 'beta/beta.json')), { code: 'ENOENT' })
  assert.equal(await readFile(join(legacy, 'design_files/alpha/alpha.json'), 'utf8'), f.saved)
  await writeFile(local, savedMethod + 'Later change.\n')
  assert.equal(await readFile(join(target.root, method), 'utf8'), savedMethod)
  assert.match(await f.prompt(), /Edited after activation/)
  const metadata = JSON.parse(await readFile(join(f.selected.root, 'project.json'), 'utf8'))
  metadata.kit = { name: installed.name, version: installed.version }
  await writeFile(join(legacy, 'project.json'), JSON.stringify(metadata))
  const pinned = await migrate()
  assert.deepEqual(pinned.kit, metadata.kit)
  assert.equal(await readFile(join(pinned.designFilesRoot, 'beta/beta.json'), 'utf8'), f.saved)
  await assert.rejects(readFile(join(pinned.designFilesRoot, 'alpha/alpha.json')), { code: 'ENOENT' })
})

async function assertStableKnowledgeRules(f) {
  const assembled = await f.ctx.systemPrompt.assemble({ agent: f.agent })
  const rules = assembled.sections.find(section => section.name === 'design:knowledge-orchestration')?.text
  assert.match(rules, /auto combines.*publication-triggered/)
  assert.match(rules, /continuous uses the online periodic scheduler even when Design Files are unchanged/)
  assert.match(rules, /off forbids.*not explicit human rechecks or Clarity/)
  assert.match(rules, /Reuse scheduled\/running reviews.*exact phase.*design_knowledge_status/)
  assert.match(rules, /respect recorded suggestion dispositions/i)
  assert.match(rules, /publication handles exact duplicate findings/)
  assert.match(rules, /never invoke this manual path on your own initiative/)
}

test('child sessions omit main Knowledge scheduling instructions without changing the parent', async t => {
  const f = await activationFixture(t)
  await f.activate()
  await assertStableKnowledgeRules(f)
  const child = { ...f.agent, id: 'child', session: { id: 'child', header: { origin: 'subagent' } } }
  const assembled = await f.ctx.systemPrompt.assemble({ agent: child })
  assert.ok(!assembled.sections.some(section => section.name === 'design:knowledge-orchestration' && section.text))
  assert.equal(assembled.variables.design_knowledge_status ?? '', '')
  await assertStableKnowledgeRules(f)
})

test('native activation with a missing Kit preserves the session, Panel recovery and the original lease for switching and closing', async t => {
  const f = await activationFixture(t, { missing: true })
  await f.activate()
  assert.equal(f.ctx.agents.get(f.agent.id), f.agent)
  assert.equal((await f.service.currentSelection(f.agent)).projectId, f.selected.projectId)
  assert.deepEqual(f.counts.acquire, [f.selected.projectId], 'Kit absence cannot prevent the original provider lease restoration')
  assert.match(f.service.knowledgeRestoreFailures.get(f.agent).message, /original Kit source unavailable/)
  assert.match(await f.prompt(), /design_kit_unavailable/)
  await assertStableKnowledgeRules(f)
  const { DesignPanelRemote } = await import('../src/panel-remote.ts')
  const remote = Object.create(DesignPanelRemote.prototype)
  Object.assign(remote, { design: f.service, worktreeProjections: new Map() })
  const signal = new AbortController().signal
  const workspace = await remote.readWorkspace(f.agent, signal)
  assert.equal(workspace.projectId, f.selected.projectId)
  assert.equal(workspace.access.mode, 'recovery')
  assert.equal(workspace.access.writable, false)
  assert.equal(workspace.design.alpha.state.summary, JSON.parse(f.saved).summary)
  await assert.rejects(f.service.projectForAgent(f.agent, signal), /original Kit source unavailable/)
  const { nodeFs } = await import('../src/service-tools.ts')
  await assert.rejects(f.service.designFilesForProject(f.agent, f.selected.projectId, nodeFs, signal),
    e => e.code === 'ENOENT' && e.path === join(f.selected.root, 'design_kit/source.json'))
  assert.equal(await readFile(f.file, 'utf8'), f.saved)
  const healthy = await f.project('healthy')
  const opened = await f.service.executeProjectCommand(f.agent, `open ${healthy.projectId}`, signal)
  assert.equal(opened.kind, 'success', opened.text)
  assert.deepEqual(f.counts.acquire, [f.selected.projectId, healthy.projectId])
  assert.deepEqual(f.counts.release, [f.selected.projectId])
  const closed = await f.service.executeProjectCommand(f.agent, 'close', signal)
  assert.equal(closed.kind, 'success', closed.text)
  assert.deepEqual(f.counts.release, [f.selected.projectId, healthy.projectId])
  assert.equal(await f.service.currentSelection(f.agent), undefined)
  await assertStableKnowledgeRules(f)
})

test('design file access reports the unreadable Kit file and recovers on the next request', async t => {
  const f = await activationFixture(t)
  const { nodeFs } = await import('../src/service-tools.ts')
  const { syncBuiltinESMExports } = await import('node:module')
  const fs = (await import('node:fs/promises')).default
  const dir = join(f.selected.root, 'design_kit/bundles/alpha/scripts/runtime')
  const path = join(dir, 'serverRegistry.js')
  await mkdir(dir, { recursive: true })
  await writeFile(path, 'export {}')
  await f.activate()
  const openFiles = () => f.service.designFilesForProject(f.agent, f.selected.projectId, nodeFs)
  const previous = await openFiles()
  const read = fs.readFile
  const denied = Object.assign(new Error('operation not permitted'), { code: 'EPERM', path })
  const mock = t.mock.method(fs, 'readFile', (file, ...args) =>
    file === path ? Promise.reject(denied) : read(file, ...args))
  syncBuiltinESMExports()
  try {
    await assert.rejects(f.service.projectForAgent(f.agent), e => e === denied)
    await assert.rejects(openFiles(), e => e === denied)
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
  assert.ok(await (await openFiles()).head())
  await assert.rejects(previous.head(), /previous content version/)
  assert.equal((await f.service.currentSelection(f.agent)).projectId, f.selected.projectId)
  assert.equal(await readFile(f.file, 'utf8'), f.saved)
})

for (const runtime of [true, false]) test(`healthy native activation prepares the current project Kit before prompt assembly (knowledge runtime: ${runtime})`, async t => {
  const f = await activationFixture(t, { runtime })
  await f.activate()
  assert.match(await f.prompt(), /Current project-only cold method\./)
  assert.match(await f.prompt(), /active_design_mindset/)
  await assertStableKnowledgeRules(f)
  assert.deepEqual(f.counts.acquire, runtime ? [f.selected.projectId] : [])
  assert.equal(f.service.knowledgeRestoreFailures.get(f.agent), undefined)
})

test('provider restoration failure remains visible without hiding an available project Kit or aborting native activation', async t => {
  // Optional derived status must not be responsible for loading the healthy Kit.
  const f = await activationFixture(t, { acquireError: new Error('provider open failed') })
  await f.activate()
  assert.equal(f.ctx.agents.get(f.agent.id), f.agent)
  assert.match(f.service.knowledgeRestoreFailures.get(f.agent).message, /provider open failed/)
  assert.equal(f.service.projectKits.has(f.selected.root), true)
  assert.match(await f.prompt(), /Current project-only cold method\./)
  assert.equal(f.counts.acquire.length, 1)
  assert.deepEqual(f.counts.release, [], 'an unsuccessful acquire must not invent a held lease')
})

for (const closeFirst of [false, true]) test(`a failed provider restore permits normal navigation without a fabricated lease (close first: ${closeFirst})`, async t => {
  const f = await activationFixture(t, { acquireError: new Error('provider open failed') })
  await f.activate()
  const signal = new AbortController().signal
  if (closeFirst) {
    const closed = await f.service.executeProjectCommand(f.agent, 'close', signal)
    assert.equal(closed.kind, 'success', closed.text)
    assert.equal(await f.service.currentSelection(f.agent), undefined)
    assert.deepEqual(f.counts.release, [], 'there is no failed provider lease to release')
  }
  const healthy = await f.project('healthy')
  const opened = await f.service.executeProjectCommand(f.agent, `open ${healthy.projectId}`, signal)
  assert.equal(opened.kind, 'success', opened.text)
  assert.deepEqual(f.counts.acquire, [f.selected.projectId, healthy.projectId])
  assert.deepEqual(f.counts.release, [], 'switching must not fabricate a release for the failed original acquire')
  assert.equal((await f.service.currentSelection(f.agent)).projectId, healthy.projectId)
  const closed = await f.service.executeProjectCommand(f.agent, 'close', signal)
  assert.equal(closed.kind, 'success', closed.text)
  assert.deepEqual(f.counts.release, [healthy.projectId], 'only the actually acquired healthy lease is released')
})

test('restoring an already-selected project emits a process-local event for derived Panels', async () => {
  const agent = { id: 'restored-agent' }
  const project = { root: '/isolated-nonexistent-restore', projectId: 'restored-project' }
  const events = []
  const service = Object.create(DesignService.prototype)
  service.bindingKey = () => 'binding'
  service.bindings = { read: async () => ({ projectId: project.projectId, revision: 4 }) }
  service.projects = { contentRecoveryLocation: async () => project, require: async () => project, snapshot: async () => ({ checkpoint: 'saved', bundleStates: {} }) }
  service.activeWorkspaces = new Map()
  service.workspaceReadScope = new AsyncLocalStorage()
  service.contentRecoveryLocations = new WeakMap()
  service.workspaceContentEpochs = new WeakMap()
  service.projectContentEpochs = new Map()
  service.selectedAgents = new Set()
  service.selectedAgentRefs = new WeakMap()
  service.workspaceChangeListeners = new Set([event => events.push(event)])

  const {workspace} = await service.restoreWorkspace(agent)
  assert.equal(workspace.project, project)
  assert.deepEqual(events, [{ kind: 'workspace-restored', agent }])
  assert.equal(service.activeWorkspaces.get(agent), workspace)
})

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

for (const kind of ['switch', 'close', 'reopen', 'refresh']) {
  test(`cold history cannot install a superseded project snapshot after ${kind}`, async t => {
    const {service, agent, selected, project} = await activationFixture(t)
    const next = kind === 'switch' ? await project('other') : selected
    const snapshot = service.projects.snapshot.bind(service.projects)
    const entered = deferred(), release = deferred()
    const events = []
    service.workspaceChangeListeners.add(event => events.push(event.kind))
    let pause = true
    service.projects.snapshot = async (...args) => {
      const saved = await snapshot(...args)
      if (pause) {
        pause = false
        entered.resolve()
        await release.promise
      }
      return saved
    }
    const restoring = service.refreshAdvisoryProjection(agent)
    await entered.promise
    const port = service.conversationPort(agent)
    try {
      if (kind === 'close') await port.close(selected.projectId)
      else if (kind === 'refresh') service.invalidateProjectContent(selected.projectId)
      else await port.select(next, await snapshot(next.projectId))
      events.length = 0
    } finally { release.resolve() }
    await assert.rejects(restoring, /changed while restoring/)
    const saved = await service.bindings.read(service.bindingKey(agent))
    assert.equal(saved.projectId, kind === 'close' ? null : next.projectId)
    if (kind === 'close' || kind === 'refresh') assert.equal(service.selectionForAgent(agent), undefined)
    else assert.deepEqual(service.selectionForAgent(agent), {projectId:next.projectId, revision:saved.revision})
    assert.deepEqual(events, [], 'the old selection must not wake reviews or publish stale feedback')
    // An ordinary fresh read is still available after the superseded operation.
    assert.equal((await service.currentSelection(agent))?.projectId, saved.projectId ?? undefined)
  })
}

function existingAgentFixture({ bindingGate, acquireGate, acquireError, selected = true } = {}) {
  const agent = { id: 'original-agent' }
  const project = { root: '/isolated-nonexistent-restore', stateRoot: '/unused', projectId: 'original-project', knowledge: { provider: 'fixture' } }
  const binding = Object.freeze({ projectId: selected ? project.projectId : null, revision: 4 })
  const publication = Object.freeze({ schemaVersion: 1, key: 'key', edges: 'edges', checkpoint: 'published', revision: 'rev:4', warnings: [] })
  const counts = { acquire: 0, release: 0, materialize: 0, selectedReads: 0 }
  const events = [], warnings = []
  let open = false
  const cache = { async readSemanticCache(key) { return key === DESIGN_KNOWLEDGE_PUBLICATION_KEY ? JSON.stringify(publication) : undefined } }
  const runtime = {
    defaultProvider: 'fixture', service: {},
    semantic: { enabled: true, publicationCache: () => open ? cache : undefined },
    administration: {
      async acquireProject(location, lease) {
        assert.equal(location.projectId, project.projectId)
        assert.equal(lease, 'session:original-agent')
        counts.acquire++
        await acquireGate?.promise
        if (acquireError) throw acquireError
        open = true
      },
      async releaseProject() { counts.release++; open = false },
    },
  }
  const service = Object.create(DesignService.prototype)
  Object.assign(service, {
    context: { get: name => name === 'agents' ? { list: () => [agent] } : undefined, logger: { warn: message => warnings.push(message) } },
    bindingKey: () => 'binding',
    bindings: { async read() { counts.selectedReads++; await bindingGate?.promise; return binding } },
    projects: { contentRecoveryLocation: async () => project, require: async () => project, snapshot: async () => ({ checkpoint: 'published', bundleStates: {} }), status: async () => ({ lastCheckpoint: 'published' }) },
    activeWorkspaces: new WeakMap(), workspaceReadScope: new AsyncLocalStorage(), contentRecoveryLocations: new WeakMap(), workspaceContentEpochs: new WeakMap(), projectContentEpochs: new Map(),
    selectedAgents: new Set(), selectedAgentRefs: new WeakMap(), workspaceChangeListeners: new Set([event => events.push(event)]),
    conversationMutations: new WeakMap(), knowledgeLifecycles: new Map(), knowledgeRestorations: new Map(), knowledgeRestorationOwners: new WeakMap(), knowledgeRestoreFailures: new WeakMap(), disposedAgents: new WeakSet(),
    knowledgeIndexStates: new Map(), knowledgeIndexPhases: new Map(), knowledgeIndexAttempts: new Map(), knowledgeMaintenance: new Map(), knowledgeMaintenanceTargets: new Map(), knowledgeMutations: new Map(), knowledgeIndexFailures: new Map(),
    knowledgeMaintenanceTarget: () => undefined, assertProjectSelection() {},
    scheduleKnowledgeMaintenance() { throw new Error('restore must not start maintenance') },
    refreshPublishedKnowledge() { throw new Error('restore must not index') },
    rebuildDerivedKnowledge() { throw new Error('restore must not rebuild') },
    knowledgeLifecycleFor(agent) {
      let lifecycle = service.knowledgeLifecycles.get(agent)
      if (!lifecycle) {
        lifecycle = new DesignProjectKnowledgeLifecycle({ ...runtime, leaseId: 'session:original-agent', materialize: async () => { counts.materialize++ } })
        service.knowledgeLifecycles.set(agent, lifecycle)
      }
      return lifecycle
    },
  })
  return { service, runtime, agent, project, binding, publication, counts, events, warnings, open: () => open }
}

test('runtime replacement restores the same live Agent and durable publication without indexing or a model turn', async () => {
  const f = existingAgentFixture()
  const snapshot = f.service.projects.snapshot
  const snapshots = []
  f.service.projects.snapshot = async (...args) => {
    const saved = await snapshot(...args)
    snapshots.push(saved)
    return saved
  }
  let dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  const pending = f.service.knowledgeRestorations.get(f.agent)
  assert.equal(f.service.restoreAgentKnowledge(f.agent), pending, 'creation and registration share one restore')
  await pending
  assert.equal(f.counts.acquire, 1)
  assert.equal(f.counts.materialize, 1)
  assert.equal((await f.service.knowledgeStatusSnapshot(f.agent)).state, 'current')
  assert.equal((await f.service.currentSelection(f.agent)).revision, f.binding.revision)
  await dispose()
  assert.equal(f.counts.release, 1)
  dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  await f.service.knowledgeRestorations.get(f.agent)
  assert.equal(f.counts.acquire, 2, 'same existing Agent reacquires without agent/created')
  assert.equal(snapshots.length, 2, 'one authoritative project snapshot per restoration, including the provider lease')
  assert.equal((await f.service.knowledgeStatusSnapshot(f.agent)).latestComplete.revision, 'rev:4')
  assert.equal(f.binding.revision, 4)
  assert.equal(f.publication.checkpoint, 'published')
  await dispose()
  assert.equal(f.counts.release, 2)
})

test('runtime disposal fences a restore still reading its binding before acquiring a lease', async () => {
  const bindingGate = deferred(), f = existingAgentFixture({ bindingGate })
  const dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  await Promise.resolve()
  const closing = dispose()
  bindingGate.resolve()
  await closing
  assert.equal(f.counts.acquire, 0)
  assert.equal(f.counts.release, 0)
  assert.equal(f.service.knowledgeRestorations.size, 0)
})

test('registration arriving during Agent activation restores against the new runtime', async () => {
  const bindingGate = deferred(), f = existingAgentFixture({ bindingGate })
  const activation = f.service.restoreAgentKnowledge(f.agent)
  await Promise.resolve()
  const dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  const registered = f.service.knowledgeRestorations.get(f.agent)
  assert.notEqual(registered, activation, 'an activation without a runtime must not consume registration work')
  bindingGate.resolve()
  await Promise.all([activation, registered])
  assert.equal(f.counts.acquire, 1)
  assert.equal((await f.service.knowledgeStatusSnapshot(f.agent)).state, 'current')
  await dispose()
})

test('runtime disposal drains an in-flight acquire and releases its lease exactly once', async () => {
  const acquireGate = deferred(), f = existingAgentFixture({ acquireGate })
  const dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  while (!f.counts.acquire) await new Promise(resolve => setImmediate(resolve))
  const closing = dispose()
  acquireGate.resolve()
  await closing
  assert.equal(f.counts.acquire, 1)
  assert.equal(f.counts.release, 1)
  assert.equal(f.open(), false)
})

test('an Agent disposed while its binding is being restored cannot acquire later', async () => {
  const bindingGate = deferred(), f = existingAgentFixture({ bindingGate })
  const dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  const pending = f.service.knowledgeRestorations.get(f.agent)
  f.service.disposedAgents.add(f.agent)
  bindingGate.resolve()
  await pending
  assert.equal(f.counts.acquire, 0)
  await dispose()
})

test('restore failure remains an honest failed status and reads do not retry it', async () => {
  const f = existingAgentFixture({ acquireError: new Error('provider open failed') })
  const dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  await assert.rejects(f.service.knowledgeRestorations.get(f.agent), /provider open failed/)
  const first = await f.service.knowledgeStatusSnapshot(f.agent)
  const second = await f.service.knowledgeStatusSnapshot(f.agent)
  assert.equal(first.state, 'failed')
  assert.equal(first.semanticLayer, 'enabled')
  assert.match(first.recovery.message, /provider open failed/)
  assert.deepEqual(second, first)
  assert.equal(f.counts.acquire, 1)
  await dispose()
})

test('live Agents without a Design selection do not open any project', async () => {
  const f = existingAgentFixture({ selected: false })
  const dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
  await f.service.knowledgeRestorations.get(f.agent)
  assert.equal(f.counts.acquire, 0)
  assert.equal(await f.service.knowledgeStatusSnapshot(f.agent), undefined)
  await dispose()
})

test('the public Host registry supplies an existing Agent without replaying its creation event', async () => {
  const { Context } = await import('@deepseek-ai/cordis')
  const { default: AgentRegistry } = await import('@deepseek-ai/dsh-agent')
  const ctx = new Context(), f = existingAgentFixture()
  try {
    await ctx.plugin(AgentRegistry)
    f.agent.ctx = ctx
    f.agent.session = { id: f.agent.id }
    await ctx.agents.register(f.agent)
    let creations = 0
    ctx.on('agent/created', () => { creations++ })
    f.service.context = ctx
    const dispose = f.service.registerDesignKnowledgeRuntime(f.runtime)
    await f.service.knowledgeRestorations.get(f.agent)
    assert.equal(f.counts.acquire, 1)
    assert.equal(creations, 0)
    assert.equal(ctx.get('agents').get(f.agent.id), f.agent)
    await dispose()
  } finally { await ctx.fiber.dispose() }
})
