/** Real Core/S2 filesystem integration; no native model, browser or installed-package claim. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { DesignProjectManager, DesignProjectRegistry, DesignJournalStorage, contentNodeFs } from '../../core/lib/index.js'
import { writeContentCatalog } from '../../core/test/fixtures/content-catalog.mjs'
import { createCompanionContentLibrary } from '../src/content-library.mjs'
import { companionFs, openCompanionProject } from '../src/project.mjs'
import { runCompanionCommand } from '../src/project-commands.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'companion-project-current-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = await writeContentCatalog(join(root, 'library'), { bundles: [{ name: 'alpha', files: {
    'assets/opaque.bin': Buffer.from([0, 255, 128, 7]),
  } }] })
  const stateRoot = join(root, 'state')
  const library = createCompanionContentLibrary({ fs: companionFs, kitRoot: source.root, stateRoot })
  const original = await library.loadInstalled()
  const pin = { name: original.name, version: String(original.version) }
  const projectRoot = join(root, 'project')
  await new DesignProjectManager().create({ root: projectRoot, name: 'Owned project', kit: pin, knowledge: { provider: 'ladybug-wasm' } })
  const options = { projectRoot, stateRoot, kitRoot: source.root,
    connection: { host: 'codex', threadId: '11111111-1111-4111-8111-111111111111' }, statusEntryPath: '/fixture/installed-cli.mjs' }
  return { root, source, stateRoot, library, original, pin, projectRoot, options }
}

test('unchanged workspace refreshes reuse the parsed Kit and still observe method and declaration edits', async t => {
  const f = await fixture(t), api = await openCompanionProject(f.options)
  const statePath = join(f.projectRoot, 'design_files/alpha/alpha.json')
  const facts = '{"summary":"Keep these design facts unchanged"}\n'
  await api.store.writeWorktreeText('alpha/alpha.json', facts)
  const originalKit = api.installedKit, revision = api.definitionRevision
  let definitionReads = 0
  const readText = contentNodeFs.readText
  t.mock.method(contentNodeFs, 'readText', (...args) => {
    if (args[0].startsWith(join(f.projectRoot, 'design_kit') + sep)) definitionReads++
    return readText(...args)
  })
  await api.readWorkspace({ displayOnly: true })
  await api.readWorkspace({ displayOnly: true })
  assert.equal(definitionReads, 0, 'unchanged workspace reads must not reload and parse the project Kit')
  assert.equal(api.installedKit, originalKit)
  assert.equal(api.definitionRevision, revision)
  const prepared = await api.prepareBundle({ skill: 'alpha' })
  assert.equal(definitionReads, 0)
  assert.equal(api.installedKit, originalKit)

  const methodPath = join(prepared.resources, 'SKILL.md')
  const method = await readFile(methodPath, 'utf8'), timestamp = new Date('2020-01-01T00:00:00Z')
  await utimes(methodPath, timestamp, timestamp)
  await api.prepareBundle({ skill: 'alpha' })
  const edited = method.replace('supplied summary', 'supplied details')
  assert.notEqual(edited, method)
  assert.equal(Buffer.byteLength(edited), Buffer.byteLength(method))
  await writeFile(methodPath, edited)
  await utimes(methodPath, timestamp, timestamp)
  assert.equal((await stat(methodPath)).mtimeMs, timestamp.getTime())
  const changed = await api.prepareBundle({ skill: 'alpha' })
  assert.notEqual(api.installedKit, originalKit)
  assert.notEqual(changed.definitionRevision, revision)
  assert.match(changed.method, /supplied details/)
  assert.ok(definitionReads > 0)
  const afterMethod = api.installedKit
  const afterMethodReads = definitionReads

  const manifestPath = join(prepared.resources, 'skill.yaml')
  await writeFile(manifestPath, (await readFile(manifestPath, 'utf8')).replace('handoff: none', 'handoff: must_edit'))
  const declared = await api.prepareBundle({ skill: 'alpha' })
  assert.notEqual(api.installedKit, afterMethod)
  assert.notEqual(declared.definitionRevision, changed.definitionRevision)
  assert.equal(declared.execution.handoff, 'must_edit')
  assert.ok(definitionReads > afterMethodReads)
  const currentKit = api.installedKit
  const afterDeclarationReads = definitionReads
  await api.readWorkspace({ displayOnly: true })
  assert.equal(api.installedKit, currentKit)
  assert.equal(definitionReads, afterDeclarationReads)
  assert.equal(await readFile(statePath, 'utf8'), facts)
})

test('methods, Panel and CLI use current project files; library changes and removal preserve the project', async t => {
  const f = await fixture(t)
  const api = await openCompanionProject(f.options)
  const prepared = await api.prepareBundle({ skill: 'alpha' })
  assert.ok(prepared.resources.startsWith(join(f.projectRoot, 'design_kit', 'bundles')))
  assert.ok(prepared.mindset.startsWith(join(f.projectRoot, 'design_kit', 'kit')))
  const argv = prepared.executionContract.validation.argv
  assert.equal(argv[argv.indexOf('--kit') + 1], api.kit.sourceRoot)
  assert.deepEqual(await readFile(join(prepared.resources, 'assets/opaque.bin')), Buffer.from([0, 255, 128, 7]))
  await api.store.writeWorktreeText('alpha/alpha.json', JSON.stringify({ summary: 'Preserve original project facts' }))
  const method = await readFile(join(prepared.resources, 'SKILL.md'), 'utf8')
  await writeFile(join(f.source.bundlesRoot, 'alpha', 'SKILL.md'), method + '\nLibrary-only changed method.\n')
  assert.equal((await api.prepareBundle({ skill: 'alpha' })).definitionRevision, prepared.definitionRevision)
  assert.doesNotMatch((await api.prepareBundle({ skill: 'alpha' })).method, /Library-only changed/)
  await writeFile(join(prepared.resources, 'SKILL.md'), method + '\nProject-local changed method.\n')
  const panel = await readFile(join(prepared.resources, 'panel.yaml'), 'utf8')
  await writeFile(join(prepared.resources, 'panel.yaml'), panel.replace('Synthetic catalog evidence', 'Project-local Panel'))
  const changed = await api.prepareBundle({ skill: 'alpha' })
  assert.notEqual(changed.definitionRevision, prepared.definitionRevision)
  assert.match(changed.method, /Project-local changed/)
  const workspace = await api.readWorkspace()
  assert.match(workspace.design.alpha.panelYaml, /Project-local Panel/)
  assert.equal(workspace.design.alpha.state.summary, 'Preserve original project facts')
  await rm(f.source.root, { recursive: true })
  const reopened = await openCompanionProject({ ...f.options, stateRoot: join(f.root, 'fresh-state') })
  assert.match((await reopened.prepareBundle({ skill: 'alpha' })).method, /Project-local changed/)
  assert.deepEqual(await readFile(join(reopened.kit.skills[0].resourceRoot, 'assets/opaque.bin')), Buffer.from([0, 255, 128, 7]))
  // An existing malformed project source is a real error, never a library fallback.
  const schema = await readFile(join(prepared.resources, 'schema.yaml'), 'utf8')
  await writeFile(join(prepared.resources, 'schema.yaml'), 'type: [broken')
  await assert.rejects(reopened.prepareBundle({ skill: 'alpha' }), /type: \[broken/)
  const recovery = await reopened.readWorkspace({ displayOnly: true })
  assert.equal(recovery.access.mode, 'recovery')
  assert.equal(recovery.access.writable, false)
  assert.equal(recovery.kitReload.status, 'rejected')
  assert.match(recovery.kitReload.error, /type: \[broken/)
  assert.equal(reopened.installedKit, undefined)
  const catalog = await reopened.listProjects()
  assert.equal(catalog.currentProjectId, reopened.project.metadata.id)
  assert.equal(catalog.projects[0].projectId, catalog.currentProjectId)
  assert.deepEqual(catalog.mindsets, [])
  const checkpoint = await reopened.store.head()
  await assert.rejects(reopened.savePanel({ skill: 'alpha', eventId: 'invalid-current-kit', state: { summary: 'Do not publish through a broken current Kit' } }))
  assert.equal(await reopened.store.head(), checkpoint)
  await writeFile(join(prepared.resources, 'schema.yaml'), schema)
  await rm(join(prepared.resources, 'SKILL.md'))
  await assert.rejects(reopened.prepareBundle({ skill: 'alpha' }), /SKILL\.md/)
  assert.match((await reopened.readWorkspace({ displayOnly: true })).kitReload.error, /SKILL\.md/)
  assert.equal((await reopened.store.read('alpha')).summary, 'Preserve original project facts')
})

test('broken project Kit at open preserves the bound conversation and Studio, then recovers in place', async t => {
  const f = await fixture(t)
  const first = await openCompanionProject(f.options)
  const prepared = await first.prepareBundle({ skill: 'alpha' })
  const saved = await first.savePanel({ skill: 'alpha', eventId: 'before-repair', state: { summary: 'Keep my work' } })
  const path = join(prepared.resources, 'SKILL.md'), method = await readFile(path, 'utf8')
  await rm(path)
  const messages = []
  const api = await openCompanionProject({ ...f.options, connection: { ...f.options.connection,
    async send(text) { messages.push(text); return { accepted: true, status: 'queued' } } } })
  const unavailable = await api.readWorkspace({ displayOnly: true })
  assert.equal(unavailable.projectId, first.project.metadata.id)
  assert.equal(unavailable.access.mode, 'recovery')
  assert.match(unavailable.kitReload.error, /SKILL\.md/)
  assert.equal((await api.reloadKit()).status, 'rejected')
  await assert.rejects(api.listSkills(), /SKILL\.md/)
  assert.equal((await api.sendPrompt({ text: 'Help me restore the method' })).accepted, true)
  assert.equal(messages.length, 1)
  assert.match(messages[0], /recovery/)
  const studio = await api.contentLibrary.studio()
  const instance = await studio.editCurrentInstance({ kind: 'bundle', bundle: { name: 'alpha', version: String(prepared.version) } })
  assert.equal((await studio.readInstanceFile({ id: instance.id, path: 'SKILL.md' })).content, method)
  await assert.rejects(api.prepareBundle({ skill: 'alpha' }), /SKILL\.md/)
  await assert.rejects(api.settleBundle({ skill: 'alpha', invocationId: 'blocked' }), /SKILL\.md/)
  assert.equal(await api.store.head(), saved.commit)
  await writeFile(path, method)
  const restored = await api.readWorkspace({ displayOnly: true })
  assert.equal(restored.access.mode, 'writable')
  assert.equal(restored.kitReload.status, 'ready')
  assert.equal(restored.design.alpha.state.summary, 'Keep my work')
  assert.equal((await api.prepareBundle({ skill: 'alpha' })).definitionRevision, prepared.definitionRevision)
  assert.equal(await api.store.head(), saved.commit)
})

test('settlement detects real project-definition changes without blocking on library changes', async t => {
  const f = await fixture(t), api = await openCompanionProject(f.options)
  await api.store.writeWorktreeText('alpha/alpha.json', '{"summary":"Existing facts"}')
  const initial = await api.prepareBundle({ skill: 'alpha' })
  assert.equal(initial.execution.handoff, 'none')
  const originalHead = await api.store.head()
  await assert.rejects(api.settleBundle({ skill: 'alpha', invocationId: 'same-project-source', scope: 'state' }), /cannot pause/)
  assert.equal(await api.store.head(), originalHead)
  await writeFile(join(f.source.bundlesRoot, 'alpha', 'SKILL.md'), 'Library changed independently.')
  const saved = await api.settleBundle({ skill: 'alpha', invocationId: 'same-project-source', definitionRevision: initial.definitionRevision })
  assert.ok(saved.commit)
  const before = await api.store.head()
  await writeFile(join(initial.resources, 'SKILL.md'), (await readFile(join(initial.resources, 'SKILL.md'), 'utf8')) + '\nConcurrent project edit.\n')
  await assert.rejects(api.settleBundle({ skill: 'alpha', invocationId: 'concurrent-project-source', definitionRevision: initial.definitionRevision }), /definitions changed/)
  assert.equal(await api.store.head(), before)
  assert.equal((await api.store.read('alpha')).summary, 'Existing facts')
  const next = await api.prepareBundle({ skill: 'alpha' })
  assert.match(next.method, /Concurrent project edit/)
  assert.notEqual(next.definitionRevision, initial.definitionRevision)
})

test('settlement verifies source pins through the project store without blocking a draft', async t => {
  const f = await fixture(t)
  const api = await openCompanionProject(f.options)
  const prepared = await api.prepareBundle({ skill: 'alpha' })
  const manifest = join(prepared.resources, 'skill.yaml')
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('handoff: none', 'handoff: must_edit'))
  await writeFile(join(prepared.resources, 'validation.yaml'),
    'skill: alpha\nrules:\n  - id: sources\n    scope: [state, completion]\n    code: alpha.source\n    check: { source_reference_map: references }\n')
  const first = await api.store.write('alpha', { summary: 'Existing facts' }, { origin: 'agent', settleEvent: async () => {} })
  const source = await api.store.write('other', { evidence: 'Verified later fact' }, { origin: 'agent', settleEvent: async () => {} })
  const state = revision => ({ summary: 'Unfinished reference', references: { one: { file: 'other/other.json', revision, pointer: '/evidence' } } })
  await api.store.writeWorktreeText('alpha/alpha.json', JSON.stringify(state(first.commit)))
  await assert.rejects(api.settleBundle({ skill: 'alpha', invocationId: 'invalid-source-pin' }), /pinned version/)
  await api.settleBundle({ skill: 'alpha', invocationId: 'unfinished-source-draft', scope: 'state' })
  assert.deepEqual(await api.store.readPublished('alpha'), state(first.commit))
  await api.store.writeWorktreeText('alpha/alpha.json', JSON.stringify(state(source.commit)))
  const completed = await api.settleBundle({ skill: 'alpha', invocationId: 'valid-source-pin' })
  assert.ok(completed.commit)
})

test('Panel save consumes the original pending edit after a records-only Git advance', async t => {
  const f = await fixture(t), api = await openCompanionProject(f.options)
  const prepared = await api.prepareBundle({ skill: 'alpha' })
  const manifest = join(prepared.resources, 'skill.yaml')
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('handoff: none', 'handoff: must_edit'))
  await api.store.writeWorktreeText('alpha/alpha.json', '{"summary":"Original question"}')
  const pending = await api.settleBundle({ skill: 'alpha', invocationId: 'pending-edit', scope: 'state' })
  assert.equal((await api.prepareBundle({ skill: 'alpha' })).execution.handoff, 'must_edit')
  await mkdir(join(f.projectRoot, 'design_records', 'reviews'), { recursive: true })
  await writeFile(join(f.projectRoot, 'design_records', 'reviews', 'background.json'), '{"items":[]}\n')
  const exec = promisify(execFile)
  await exec('git', ['add', '--', 'design_records/reviews/background.json'], { cwd: f.projectRoot })
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'System review'], { cwd: f.projectRoot })
  assert.notEqual(await api.store.head(), pending.commit)
  assert.equal(await api.store.isCurrentPublicationAt(pending.commit, await api.store.head(), 'alpha'), true)
  const saved = await api.savePanel({ skill: 'alpha', eventId: 'human-answer', state: { summary: 'Saved human answer' } })
  const projectId = JSON.parse(await readFile(join(f.projectRoot, 'project.json'), 'utf8')).id
  const journal = new DesignJournalStorage(join(f.stateRoot, projectId))
  const consumed = (await journal.read(`codex:${f.options.connection.threadId}`)).snapshot.consumedExecutionHandoffs
  assert.equal(consumed.length, 1)
  assert.equal(consumed[0].invocationId, 'pending-edit')
  assert.equal(consumed[0].pin.stateRevision, pending.commit)
  assert.equal(consumed[0].panelStateRevision, saved.commit)
})

test('new projects use a saved mounted Bundle without creating a Kit editor or changing existing projects', async t => {
  const f = await fixture(t), studio = await f.library.studio()
  const earlier = await openCompanionProject(f.options)
  const original = (await earlier.prepareBundle({ skill: 'alpha' })).method
  const bundlePin = { name: 'alpha', version: String(f.original.skills[0].version) }
  const current = await studio.editCurrentInstance({ kind: 'bundle', bundle: bundlePin })
  const file = await studio.readInstanceFile({ id: current.id, path: 'SKILL.md' })
  const saved = await studio.saveInstanceFile({ id: current.id, expectedRevision: current.revision, path: file.path, content: file.content + '\nCurrent library method.\n' })
  assert.equal((await studio.editCurrentInstance({ kind: 'bundle', bundle: bundlePin })).id, current.id)
  const copy = await studio.copyInstance({ kind: 'bundle', sourceId: current.id, expectedRevision: saved.revision })
  assert.notEqual(copy.id, current.id)
  const options = { host: 'codex', threadId: '11111111-1111-4111-8111-111111111111',
    projectsRoot: join(f.root, 'new-projects'), stateRoot: f.stateRoot, kitRoot: f.source.root }
  await runCompanionCommand({ ...options, input: 'new From current library' })
  const selected = await runCompanionCommand({ ...options, input: `kit ${f.pin.name}` })
  const api = await openCompanionProject({ ...f.options, projectRoot: selected.selected.root })
  assert.deepEqual(await studio.listInstances({ kind: 'kit' }), [])
  assert.equal(await readFile(join(selected.selected.root, 'design_kit', 'bundles', 'alpha', 'SKILL.md'), 'utf8'),
    file.content + '\nCurrent library method.\n')
  assert.match((await api.prepareBundle({ skill: 'alpha' })).method, /Current library method/)
  assert.equal((await earlier.prepareBundle({ skill: 'alpha' })).method, original)
  await studio.saveInstanceFile({ id: current.id, expectedRevision: saved.revision, path: file.path, content: file.content + '\nLater library method.\n' })
  assert.doesNotMatch((await api.prepareBundle({ skill: 'alpha' })).method, /Later library method/)
  assert.match((await api.prepareBundle({ skill: 'alpha' })).method, /Current library method/)
  assert.match((await studio.readInstanceFile({ id: copy.id, path: 'SKILL.md' })).content, /Current library method/)
  assert.doesNotMatch((await studio.readInstanceFile({ id: copy.id, path: 'SKILL.md' })).content, /Later library method/)
})

test('migration prepares the source project method ahead of same-version current and installed drafts', async t => {
  const f = await fixture(t)
  await openCompanionProject(f.options)
  const command = input => runCompanionCommand({ input, threadId: 'source-draft',
    projectsRoot: join(f.root, 'projects'), stateRoot: f.stateRoot, kitRoot: f.source.root })
  await command('new Basis')
  const current = (await command(`kit ${f.pin.name}`)).selected
  const method = 'design_kit/bundles/alpha/SKILL.md'
  const original = await readFile(join(f.projectRoot, method), 'utf8')
  const first = original + '\nSource draft one.\n', second = original + '\nSelected draft two.\n'
  await writeFile(join(f.projectRoot, method), first)
  await writeFile(join(current.root, method), second)
  await mkdir(join(f.projectRoot, 'design_files/alpha'), { recursive: true })
  await writeFile(join(f.projectRoot, 'design_files/alpha/alpha.json'), '{"summary":"legacy"}')
  const target = (await command(`migrate ${f.projectRoot}`)).selected
  const api = await openCompanionProject({ ...f.options, projectRoot: target.root })
  assert.match((await api.prepareBundle({ skill: 'alpha' })).method, /Source draft one/)
  assert.equal(await readFile(join(target.root, method), 'utf8'), first)
  assert.equal(await readFile(join(f.projectRoot, method), 'utf8'), first)
  assert.equal(await readFile(join(current.root, method), 'utf8'), second)
})

test('migration from the selected pin-only project never initializes the source directory', async t => {
  const f = await fixture(t)
  const command = input => runCompanionCommand({ input, threadId: 'migration-pin',
    projectsRoot: join(f.root, 'projects'), stateRoot: f.stateRoot, kitRoot: f.source.root })
  await command('new Basis')
  const current = (await command(`kit ${f.pin.name}`)).selected
  await rm(join(current.root, 'design_kit'), { recursive: true })
  await mkdir(join(current.root, 'design_files/alpha'), { recursive: true })
  await writeFile(join(current.root, 'design_files/alpha/alpha.json'), '{"summary":"legacy"}')
  const target = (await command(`migrate ${current.root}`)).selected
  await assert.rejects(stat(join(current.root, 'design_kit')), { code: 'ENOENT' })
  assert.match(await readFile(join(target.root, 'design_kit/bundles/alpha/SKILL.md'), 'utf8'), /record the supplied summary/)
})

test('migration registers its target only after copying the current project Kit', async t => {
  const f = await fixture(t)
  const projectsRoot = join(f.root, 'projects')
  const command = input => runCompanionCommand({ input, threadId: 'migration',
    projectsRoot, stateRoot: f.stateRoot, kitRoot: f.source.root })
  await command('new Basis')
  const basis = (await command(`kit ${f.pin.name}`)).selected
  const method = 'design_kit/bundles/alpha/SKILL.md'
  const local = join(basis.root, method)
  const saved = (await readFile(local, 'utf8')) + '\nNew project-only method.\n'
  const legacy = join(f.root, 'legacy')
  await mkdir(join(legacy, 'design_files/alpha'), { recursive: true })
  await writeFile(join(legacy, 'design_files/alpha/alpha.json'), '{"summary":"legacy"}')
  const before = await readdir(projectsRoot)
  const migrate = DesignProjectRegistry.prototype.migrate
  t.mock.method(DesignProjectRegistry.prototype, 'migrate', async function (...args) {
    await writeFile(local, saved) // Edit after the command resolves the source and before the copy.
    return migrate.apply(this, args)
  }, { times: 1 })
  await assert.rejects(command(`migrate ${legacy}`), /source changed while copying/)
  assert.deepEqual(await readdir(projectsRoot), before)
  assert.equal((await command('status')).selected.projectId, basis.projectId)
  const target = (await command(`migrate ${legacy}`)).selected
  assert.equal(target.name, 'legacy-migrated')
  assert.equal(await readFile(join(target.root, method), 'utf8'), saved)
})

test('exact project commands work while another registered project is offline', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-selected-project-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const command = input => runCompanionCommand({ input, threadId: 'offline-neighbor',
    projectsRoot: join(root, 'projects'), stateRoot: join(root, 'state'), kitRoot: join(root, 'library') })
  const other = (await command('new Other')).selected
  const current = (await command('new Current')).selected
  const offline = join(root, 'offline')
  await rename(other.root, offline)
  assert.equal((await command('status')).selected.projectId, current.projectId)
  assert.equal((await command(`open ${current.projectId}`)).selected.projectId, current.projectId)
  assert.equal((await command('close')).selected, undefined)
  assert.equal((await command('status')).selected, undefined)
  assert.equal((await command(`open ${current.projectId}`)).selected.projectId, current.projectId)
  assert.equal((await command('status')).selected.projectId, current.projectId)
  await rename(offline, other.root)
  assert.equal((await command(`open ${other.projectId}`)).selected.projectId, other.projectId)
})

test('a saved Kit remains selectable across an installation update, without changing existing project copies', async t => {
  const f = await fixture(t), studio = await f.library.studio()
  const current = await studio.editCurrentInstance({ kind: 'kit', kit: f.pin })
  const path = 'mindset.md', id = current.id
  const { content } = await studio.readInstanceFile({ id, path })
  const installedPath = join(f.source.kitRoot, path)
  const updated = content.replace(f.pin.version, '2.0') + '\nUpdated installation.\n'
  await writeFile(installedPath, updated)
  const installed = await f.library.reloadInstalled()
  assert.equal(String(installed.version), '2.0')
  assert.equal(await f.library.selectKit({ name: f.pin.name, version: '2.0' }), installed)
  const saved = await studio.saveInstanceFile({ id, expectedRevision: current.revision, path, content: content + '\nMy saved guidance.\n' })
  const options = { host: 'codex', threadId: f.options.connection.threadId, projectsRoot: join(f.root, 'projects'),
    stateRoot: f.stateRoot, kitRoot: f.source.root }
  const command = input => runCompanionCommand({ ...options, input })
  await command('new Customized')
  const result = await command('kit ' + f.pin.name)
  assert.equal(result.kind, 'success', result.text)
  assert.equal(result.selected.kit.version, f.pin.version)
  const projectFile = join(result.selected.root, 'design_kit', 'kit', path)
  assert.equal(await readFile(projectFile, 'utf8'), content + '\nMy saved guidance.\n')
  await studio.saveInstanceFile({ id, expectedRevision: saved.revision, path, content: content + '\nLater guidance.\n' })
  assert.equal((await command('kit ' + f.pin.name)).kind, 'success')
  assert.equal(await readFile(projectFile, 'utf8'), content + '\nMy saved guidance.\n')
  assert.equal(await readFile(installedPath, 'utf8'), updated)
})

test('project status reports installed content availability without rewriting the copy', async t => {
  const f = await fixture(t)
  const options = { host: 'codex', threadId: '22222222-2222-4222-8222-222222222222',
    projectsRoot: join(f.root, 'status-projects'), stateRoot: f.stateRoot, kitRoot: f.source.root }
  await runCompanionCommand({ ...options, input: 'new Status project' })
  const selected = await runCompanionCommand({ ...options, input: `kit ${f.pin.name}` })
  const current = await runCompanionCommand({ ...options, input: 'status' })
  assert.equal(current.projectContentStatus.state, 'current')
  assert.match(current.text, /项目 Kit 内容: current/)
  const bundleFile = join(f.source.bundlesRoot, 'alpha', 'SKILL.md')
  await writeFile(bundleFile, (await readFile(bundleFile, 'utf8')) + '\nUpdated installed method.\n')
  const projectFile = join(selected.selected.root, 'design_kit', 'bundles', 'alpha', 'SKILL.md')
  const copy = await readFile(projectFile, 'utf8')
  const sameVersion = await runCompanionCommand({ ...options, input: 'status' })
  assert.equal(sameVersion.projectContentStatus.state, 'content-conflict')
  assert.equal(await readFile(projectFile, 'utf8'), copy)
  const mindsetFile = join(f.source.kitRoot, 'mindset.md')
  await writeFile(mindsetFile, (await readFile(mindsetFile, 'utf8')).replace(/^version: .*$/mu, 'version: "99.0"'))
  const updated = await runCompanionCommand({ ...options, input: 'status' })
  assert.equal(updated.projectContentStatus.state, 'update-available', updated.projectContentStatus.error)
  assert.equal(updated.projectContentStatus.available.version, '99.0')
  assert.match(updated.text, /项目 Kit 内容: update-available/)
  assert.equal(await readFile(projectFile, 'utf8'), copy)
})

test('a saved library object remains editable after its installed sources disappear', async t => {
  const f = await fixture(t), studio = await f.library.studio()
  const current = await studio.editCurrentInstance({ kind: 'bundle', bundle: { name: 'alpha', version: String(f.original.skills[0].version) } })
  await rm(f.source.root, { recursive: true })
  await rm(join(f.stateRoot, 'content'), { recursive: true, force: true })
  const fresh = createCompanionContentLibrary({ fs: companionFs, kitRoot: f.source.root, stateRoot: f.stateRoot })
  const reopened = await fresh.studio()
  const file = await reopened.readInstanceFile({ id: current.id, path: 'SKILL.md' })
  const saved = await reopened.saveInstanceFile({ id: current.id, expectedRevision: current.revision, path: file.path, content: file.content + '\nStill editable.\n' })
  assert.match((await reopened.readInstanceFile({ id: saved.id, path: file.path })).content, /Still editable/)
  await assert.rejects(reopened.workspace({}))
})
