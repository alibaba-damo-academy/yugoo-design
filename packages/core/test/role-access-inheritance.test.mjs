/** Actual content loader and Files/Git; synthetic roles, no native-model or installed UI claim. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat, realpath, mkdir, mkdtemp, writeFile, unlink, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { loadDesignKit, validateSkillDesign, validatorFromSchemaYaml, parseSchemaYaml,
  renderDeclarativeState, DesignFilesStore, GitVersioning, applyPanelEdit } from '../lib/index.js'
const { register } = await import('tsx/esm/api'); register()
// The legacy Design Files projection is distinct from the accepted-assertion
// projector exported by Core's index. Check this source boundary explicitly.
const { projectDesignGraph } = await import('../src/design-graph.ts')
const { applyDesignEditToDraft, recordDeletionUpdates } = await import('../../panel/src/record-state.ts')
const { registerDshProducerDesignTools } = await import('../src/dsh-producer-design-tools.ts')
const { reconstructionContractPrompt } = await import('../src/reconstruction-prompt.ts')
const exec = promisify(execFile)
const fs = { readText: async path => { try { return await readFile(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return undefined; throw e } },
  readBytes: async path => { try { return await readFile(path) } catch (e) { if (e.code === 'ENOENT') return undefined; throw e } },
  writeText: async (path, text) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text) },
  writeBytes: async (path, bytes) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes) },
  ensureDir: path => mkdir(path, { recursive: true }), removeFile: unlink, listDir: readdir,
  isDirectory: async path => (await stat(path)).isDirectory(), realPath: realpath }
const packageRoot = new URL('../../skills-web-app/', import.meta.url).pathname
const kit = await loadDesignKit(fs, { rootDir: packageRoot,
  mindsetPath: join(packageRoot, 'kits/web_app/mindset.md'),
  manifestPath: join(packageRoot, 'kits/web_app/kit.yaml'),
  relationsPath: join(packageRoot, 'kits/web_app/relations.yaml'),
  bundlesDir: join(packageRoot, 'bundles'),
}, { sourceId: 'role-inheritance-test' })
const skill = kit.skills.find(s => s.name === 'role_access'), panel = skill.metadata.panelManifest
const example = JSON.parse(kit.resources['role_access/reference/example.json'])
const flat = JSON.parse(kit.resources['role_access/reference/artifact-contract.md'].match(/```json\n([\s\S]*?)\n```/)[1])
const edge = (id, source, target) => ({ id, title: '继承权限', kind: 'inherits', source, target })

test('actual loader retains version 1.0 and schema 5, accepting old flat state, empty inheritance and multilevel chains', async () => {
  assert.equal(skill.version, '1.0')
  assert.equal(skill.execution.handoff, 'none')
  assert.equal(example.schema_version, 5)
  for (const state of [flat, { ...flat, inheritances: {} }, example]) assert.deepEqual(await validateSkillDesign(skill, state), [])
  assert.match(skill.content, /reference\/artifact-contract.md/)
  assert.match(kit.resources['role_access/reference/artifact-contract.md'], /\[[^\]\n]+\]\(example.json\)/)
  assert.ok(kit.resources['role_access/reference/example.json'])
  const graph = panel.ui.children.find(node => node.component === 'relation_graph').graph
  assert.equal(panel.ui.workspace_view, 'switch')
  assert.equal(graph.nodes, 'roles'); assert.equal(graph.edges, 'inheritances')
  assert.equal(graph.hierarchy.max_parents, 1)
  assert.equal(graph.hierarchy.create.edge_kind, 'inherits')
  assert.equal(panel.ui.children.find(node => node.component === 'record_inspector').children[0].inherit_from_graph, true)
  assert.equal(panel.sections.find(section => section.id === 'policies').navigation, 'contextual')
})

test('state and completion reject self/cycles/dangling/second parents/duplicate edges/identity mismatch', async () => {
  for (const [mutate, code] of [
    [s => { s.inheritances.self = edge('self', 'ROLE-001', 'ROLE-001') }, 'role_access.cyclic_inheritance'],
    [s => { s.inheritances.loop = edge('loop', 'ROLE-001', 'ROLE-003') }, 'role_access.cyclic_inheritance'],
    [s => { s.inheritances['RI-001'].source = 'absent' }, 'role_access.invalid_inheritance_endpoint'],
    [s => { s.inheritances['RI-001'].target = 'absent' }, 'role_access.invalid_inheritance_endpoint'],
    [s => { s.inheritances.second = edge('second', 'ROLE-003', 'ROLE-001') }, 'role_access.multiple_parents'],
    [s => { s.inheritances.duplicate = edge('duplicate', 'ROLE-003', 'ROLE-002') }, 'role_access.multiple_parents'],
    [s => { s.inheritances['RI-001'].id = 'wrong' }, 'role_access.invalid_inheritance_id'],
    [s => { s.policies['AP-001'].role_ref = 'absent' }, 'role_access.invalid_policy_role'],
  ]) for (const scope of ['state', 'completion']) {
    const bad = structuredClone(example); mutate(bad)
    assert.ok((await validateSkillDesign(skill, bad, { scopes: [scope] })).some(issue => issue.code === code), `${code}/${scope}`)
  }
  for (const mutate of [s => { s.inheritances['RI-001'].kind = 'organization-rank' },
    s => { s.roles['ROLE-002'].parent_ref = 'ROLE-001' },
    s => { s.effective_policies = {} }, s => { delete s.inheritances['RI-001'].target }]) {
    const bad = structuredClone(example); mutate(bad)
    assert.ok((await validateSkillDesign(skill, bad)).some(issue => issue.code === 'schema_violation'))
  }
})

test('inheritance references preserve previous KAG source IDs; summaries expose edges without copying policies', () => {
  const file = 'role_access/role_access.json', schema = parseSchemaYaml(skill.metadata.schemaYaml)
  const old = structuredClone(example); delete old.inheritances
  const graph = state => projectDesignGraph({ [file]: state }, 'checkpoint', { [file]: schema }, { purpose: 'storage' })
  const previous = graph(old), current = graph(example)
  for (const node of previous.nodes) assert.equal(current.nodes.find(n => n.pointer === node.pointer)?.id, node.id)
  for (const [id, value] of Object.entries(example.inheritances)) {
    const node = current.nodes.find(n => n.pointer === `/inheritances/${id}`)
    for (const endpoint of ['source', 'target']) {
      const role = current.nodes.find(n => n.pointer === `/roles/${value[endpoint]}`)
      assert.ok(current.edges.some(e => e.kind === 'identifier-match' && e.from === node.id && e.to === role.id))
    }
  }
  const summary = renderDeclarativeState(example, skill).join('\n')
  assert.match(summary, /source=ROLE-002/); assert.match(summary, /target=ROLE-001/)
  assert.match(summary, /核对请求归属后才能修改/)
  assert.deepEqual(Object.keys(example.policies), example.policy_order)
})

test('canonical edit/delete and real Panel Save/reopen preserve original policy conditions, verification and local assignment', async t => {
  const root = await mkdtemp(join(tmpdir(), 'role-inheritance-')); t.after(() => rm(root, { recursive: true, force: true }))
  const spawn = async ({ argv, cwd, signal, env }) => { try { return { exitCode: 0, ...await exec(argv[0], argv.slice(1), { cwd, signal, env: { ...process.env, ...env } }) } } catch (e) { return { exitCode: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' } } }
  const git = new GitVersioning(spawn, root, 'design_files'); await git.ensureRepo()
  const store = new DesignFilesStore(fs, git, join(root, 'design_files'))
  await applyPanelEdit(store, { skill: 'role_access', state: example }, async () => {}, validatorFromSchemaYaml(skill.metadata.schemaYaml))
  const reopened = new DesignFilesStore(fs, new GitVersioning(spawn, root, 'design_files'), join(root, 'design_files'))
  assert.deepEqual(await reopened.read('role_access'), example)
  const edited = applyDesignEditToDraft(example, panel, { section: 'inheritances', record: 'RI-002', field: 'description', value: '用户明确调整的继承依据（合成测试）' })
  assert.deepEqual(await validateSkillDesign(skill, edited), [])
  await applyPanelEdit(reopened, { skill: 'role_access', state: edited }, async () => {}, validatorFromSchemaYaml(skill.metadata.schemaYaml))
  const saved = await store.read('role_access')
  assert.deepEqual(saved.policies, example.policies); assert.deepEqual(saved.roles, example.roles)
  const removed = recordDeletionUpdates(panel, saved, 'roles', 'ROLE-002').updates
  assert.ok(!removed.roles['ROLE-002']); assert.deepEqual(removed.inheritances, {})
  assert.ok(removed.policies['AP-001']); assert.ok(removed.policies['AP-003'])
  assert.ok(!removed.policies['AP-002'])
  const after = { ...saved, ...removed }
  assert.deepEqual(await validateSkillDesign(skill, after), [])
  await applyPanelEdit(reopened, { skill: 'role_access', state: after }, async () => {}, validatorFromSchemaYaml(skill.metadata.schemaYaml))
  assert.deepEqual(await store.read('role_access'), after)
})

test('both execution entries reach saveable same-role overlap examples; finite cases distinguish overlap from disjoint conditions', async () => {
  const tools = new Map()
  registerDshProducerDesignTools({ tools: { register: tool => tools.set(tool.name, tool) } }, {
    read: async () => { throw new Error('resource example must not read a project') },
    write: async () => { throw new Error('resource example must not write a project') },
  }, { read: async path => kit.resources['role_access/' + path] }, 'none', {}, () => [])
  let content = '', offset = 0
  while (true) {
    const page = await tools.get('read_skill_resource').execute({ path: 'reference/artifact-contract.md', offset, max_chars: 2000 }, { signal: new AbortController().signal })
    content += page.content
    if (page.complete) break
    assert.ok(page.next_offset > offset)
    offset = page.next_offset
  }
  assert.equal(content, kit.resources['role_access/reference/artifact-contract.md'])
  assert.match(skill.content, /reference\/artifact-contract\.md#overlapping-allow-and-deny/)
  assert.match(reconstructionContractPrompt(skill, kit.resources), /reference\/artifact-contract\.md/)
  const states = [...content.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]))
  const overlap = states.find(state => state.title === 'Synthetic overlapping decisions')
  assert.ok(overlap)
  const original = structuredClone(overlap)
  for (const state of states) for (const scope of ['state', 'completion']) assert.deepEqual(await validateSkillDesign(skill, state, { scopes: [scope] }), [])
  assert.deepEqual(overlap, original, 'semantic uncertainty is not a new save gate or a normalization request')

  // Explicitly encode this synthetic example's supplied predicates for its
  // finite review cases. This is not a natural-language permission evaluator.
  const sameOperation = c => c.role === 'member' && c.operation === 'edit-task'
  const allow = c => sameOperation(c) && c.owned && c.open
  const broadDeny = c => sameOperation(c)
  const clarifiedDeny = c => sameOperation(c) && (!c.owned || !c.open)
  const cases = [
    { role: 'member', operation: 'edit-task', owned: true, open: true, before: [true, true], after: [true, false] },
    { role: 'member', operation: 'edit-task', owned: true, open: false, before: [false, true], after: [false, true] },
    { role: 'member', operation: 'edit-task', owned: false, open: true, before: [false, true], after: [false, true] },
    { role: 'other-role', operation: 'edit-task', owned: true, open: true, before: [false, false], after: [false, false] },
    { role: 'member', operation: 'view-task', owned: true, open: true, before: [false, false], after: [false, false] },
  ]
  assert.equal(overlap.policies['edit-own-open'].effect, 'allow')
  assert.equal(overlap.policies['edit-wide-deny'].effect, 'deny')
  assert.equal(overlap.policies['edit-wide-deny'].applies_when, '')
  for (const c of cases) {
    assert.deepEqual([allow(c), broadDeny(c)], c.before)
    assert.deepEqual([allow(c), clarifiedDeny(c)], c.after)
  }
  const reordered = { ...overlap, policy_order: [...overlap.policy_order].reverse() }
  assert.deepEqual(await validateSkillDesign(skill, reordered), [])
  assert.deepEqual(reordered.policies, original.policies, 'display order does not rewrite conflicting facts or manufacture priority')
})

test('real save/reopen retains unresolved local decisions; a synthetic authorized clarification edits only its intended condition', async t => {
  const content = kit.resources['role_access/reference/artifact-contract.md']
  const overlap = [...content.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]))
    .find(state => state.title === 'Synthetic overlapping decisions')
  const root = await mkdtemp(join(tmpdir(), 'role-overlap-')); t.after(() => rm(root, { recursive: true, force: true }))
  const spawn = async ({ argv, cwd, signal, env }) => { try { return { exitCode: 0, ...await exec(argv[0], argv.slice(1), { cwd, signal, env: { ...process.env, ...env } }) } } catch (e) { return { exitCode: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' } } }
  const git = new GitVersioning(spawn, root, 'design_files'); await git.ensureRepo()
  const open = () => new DesignFilesStore(fs, new GitVersioning(spawn, root, 'design_files'), join(root, 'design_files'))
  const validate = validatorFromSchemaYaml(skill.metadata.schemaYaml)
  await applyPanelEdit(open(), { skill: 'role_access', state: overlap }, async () => {}, validate)
  assert.deepEqual(await open().read('role_access'), overlap, 'save/reopen preserves both decisions and uncertainty without selecting a winner')
  // The fixture explicitly assumes a later user/source clarification of the
  // exception. It does not authorize an automatic repair of a real project.
  const edited = { ...applyDesignEditToDraft(overlap, panel, { section: 'policies', record: 'edit-wide-deny', field: 'applies_when',
    value: 'The task belongs to another member or is not open' }), summary: 'Synthetic user clarification: allow own open tasks; deny others or closed tasks.' }
  assert.deepEqual(edited.roles, overlap.roles)
  assert.deepEqual(edited.policies['edit-own-open'], overlap.policies['edit-own-open'])
  assert.deepEqual(edited.policy_order, overlap.policy_order)
  assert.deepEqual(edited.policies['edit-wide-deny'].requirements, overlap.policies['edit-wide-deny'].requirements)
  for (const scope of ['state', 'completion']) assert.deepEqual(await validateSkillDesign(skill, edited, { scopes: [scope] }), [])
  await applyPanelEdit(open(), { skill: 'role_access', state: edited, before: overlap }, async () => {}, validate)
  assert.deepEqual(await open().read('role_access'), edited)
})
