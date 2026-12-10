import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const { registerServiceTools } = await import('../src/service-tools.ts')
const { registerDshProducerDesignTools, createDesignSkillScriptTool } = await import('../src/dsh-producer-design-tools.ts')
const { renderDesignSkillCatalog, DESIGN_CORE_PROGRESSION_PROMPT } = await import('../src/design-core-prompt.ts')
const { DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, DESIGN_SKILL_RESOURCE_GUIDANCE } = await import('../src/design-generation-guidance.ts')
const { producerSystemPrompt } = await import('../src/dsh-design-execution-plugin.ts')
const { designFileToolDenial } = await import('../src/design-file-tool-policy.ts')
const { designSkillResourceEntryPaths } = await import('../src/reconstruction-prompt.ts')

function registry() {
  const definitions = new Map()
  return { definitions, ctx: { tools: { register(tool) { definitions.set(tool.name, tool); return () => {} } } } }
}
const skill = name => ({ name, title: { zh: name, en: name }, label: { zh: name, en: name },
  description: 'A bounded design capability.', content: 'Domain method, injected only into execution.',
  execution: { mode: 'main', handoff: 'none' } })
const exec = { agent: {}, signal: new AbortController().signal }

test('ordinary main context explains read-only access after scoped execution without reopening a Bundle', () => {
  assert.ok(DESIGN_CORE_PROGRESSION_PROMPT.includes(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE))
  assert.match(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, /current request's tool schemas/)
  assert.match(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, /committed Design reads outside.*design_git_read/)
  assert.match(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, /recover an interrupted invocation or make authorized new edits/)
  assert.match(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, /not.*merely to read/)
  assert.doesNotMatch(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, /file_path|old_string|old_text/)
  assert.match(DESIGN_SKILL_RESOURCE_GUIDANCE, /Outside an active invocation.*skill.*path/)
})

test('resource discovery selects the bound Bundle entry without injecting content or unrelated assets', () => {
  const contract = 'reference/artifact-contract.md'
  const resources = {
    [`warehouse_planning/${contract}`]: 'Current project-owned contract bytes.',
    'warehouse_planning/reference/guide.md': 'A linked guide.',
    'warehouse_planning/reference/icons.yaml': 'Large icon catalog.',
    'warehouse_planning/scripts/layout.mjs': 'Executable source.',
    [`warehouse_planning_extra/${contract}`]: 'Another Bundle contract.',
    [`community_events/${contract}`]: 'Other project semantics.',
  }
  const entries = designSkillResourceEntryPaths('warehouse_planning', resources)
  assert.deepEqual(entries, [contract])
  assert.ok(Object.isFrozen(entries))
  const selected = { ...skill('warehouse_planning'),
    metadata: { schemaYaml: 'type: object', validationYaml: 'skill: warehouse_planning\nrules: []' } }
  const prompt = producerSystemPrompt(selected, { allowed: [], unavailableOptional: [] },
    '/application', true, resources, '/project/design_files')
  assert.deepEqual(JSON.parse(prompt.match(/<bundle_resources>\s*([^<]+)<\/bundle_resources>/)[1]), entries)
  for (const body of Object.values(resources)) assert.ok(!prompt.includes(body))

  const withoutEntry = { ...resources }
  delete withoutEntry[`warehouse_planning/${contract}`]
  const fallback = designSkillResourceEntryPaths('warehouse_planning', withoutEntry)
  assert.deepEqual(fallback, ['reference/guide.md', 'reference/icons.yaml'])
  assert.deepEqual(entries, [contract], 'later snapshots do not change an existing discovery result')
  assert.deepEqual(designSkillResourceEntryPaths('missing_bundle', resources), [])
  assert.deepEqual(designSkillResourceEntryPaths('warehouse_planning', {}), [])
})

test('mounted entry stays generic, with full methods limited to the selected executor', () => {
  for (const name of ['warehouse_planning', 'community_events']) {
    const selected = skill(name)
    const catalog = renderDesignSkillCatalog({ skills: [selected] })
    assert.match(catalog, /already mounted/)
    assert.match(catalog, /Read-only consultation does not require an invocation/)
    assert.ok(catalog.includes(`id: ${name}`))
    assert.ok(!catalog.includes(selected.content), 'catalog must not preload every professional method')
    for (const mode of ['main', 'subagent']) {
      const prompt = producerSystemPrompt({ ...selected, execution: { ...selected.execution, mode } },
        { allowed: [], unavailableOptional: [] }, '/application', false, {}, '/project/design_files')
      assert.ok(prompt.includes(selected.content))
      assert.match(prompt, /design_publish\(\{action:"failed", diagnostics:/)
      assert.match(prompt, /preserves working files and the earlier publication/)
      assert.match(prompt, /final prose statement.*not a structured terminal action/)
      assert.equal(prompt.split(DESIGN_SKILL_RESOURCE_GUIDANCE).length, 2)
      assert.match(prompt, /Host-native read\/read_image\/glob\/grep can also inspect current Design Files/)
      assert.match(prompt, /For long files, you can use the Host reader's available range or pagination options/)
      assert.doesNotMatch(prompt, /Always use read_design_file|reserved for Host-authorized application\/source evidence|directly only to explore/)
      assert.match(prompt, /only files owned by the current Bundle/)
      if (mode === 'main') assert.match(prompt, /absolute paths under this root for Host-native Design File reads/)
      else assert.match(prompt, /Your session cwd is the Design Files root/)
    }
  }
  assert.equal(DESIGN_CORE_PROGRESSION_PROMPT.split(DESIGN_SKILL_RESOURCE_GUIDANCE).length, 2)
  assert.ok(DESIGN_CORE_PROGRESSION_PROMPT.indexOf('Design skills create or revise persistent Design Files;')
    < DESIGN_CORE_PROGRESSION_PROMPT.indexOf('Only for an explicitly requested reconstruction'))
})

test('reconstruction retains the same resource entry without injecting the forward method', () => {
  const selected = { ...skill('warehouse_planning'),
    metadata: { schemaYaml: 'type: object', validationYaml: 'skill: warehouse_planning\nrules: []' } }
  for (const mode of ['main', 'subagent']) {
    const prompt = producerSystemPrompt({ ...selected, execution: { ...selected.execution, mode } },
      { allowed: [], unavailableOptional: [] }, '/application', true,
      { 'warehouse_planning/reference/artifact-contract.md': 'Synthetic output contract.' }, '/project/design_files')
    assert.equal(prompt.split(DESIGN_SKILL_RESOURCE_GUIDANCE).length, 2)
    assert.ok(!prompt.includes(selected.content), 'reconstruction keeps its own evidence-conversion method')
    assert.match(prompt, /reference\/artifact-contract\.md/)
    assert.match(prompt, /Script execution never publishes Design Files/)
  }
  assert.throws(() => producerSystemPrompt(skill('warehouse_planning'),
    { allowed: [], unavailableOptional: [] }, '/application', true), /missing its loaded schema or validation contract/)
})

test('main discovery uses the current pinned Kit, preserves full pages, and reports missing resources without filesystem fallback', async () => {
  const r = registry(), selected = skill('warehouse_planning')
  const original = '中文🧭方法'.repeat(4000)
  let active = { skills: [selected], resources: { 'warehouse_planning/reference/guide.md': original } }
  registerServiceTools(r.ctx, { kitForAgent: () => active })
  const tool = r.definitions.get('read_skill_resource')
  const args = { skill: selected.name, path: 'reference/guide.md', max_chars: 1000 }
  const first = await tool.execute(args, exec)
  assert.equal(first.complete, false)
  assert.ok(tool.output.render(args, first)[0].text.includes(first.content), 'render must not truncate at 400 characters')
  const second = await tool.execute({ ...args, offset: first.next_offset }, exec)
  assert.equal(second.offset, 1000)
  let content = first.content, page = first
  while (!page.complete) {
    page = await tool.execute({ ...args, offset: page.next_offset }, exec)
    content += page.content
  }
  assert.equal(content, original, 'all Unicode pages retain the exact mounted resource')
  assert.equal(page.next_offset, undefined)
  await assert.rejects(tool.execute({ ...args, max_chars: 0 }, exec), /max_chars/)
  await assert.rejects(tool.execute({ ...args, offset: -1 }, exec), /offset/)
  active = { ...active, resources: { 'warehouse_planning/reference/guide.md': 'new exact pin' } }
  assert.equal((await tool.execute(args, exec)).content, 'new exact pin')
  await assert.rejects(tool.execute({ ...args, path: 'reference/missing.mjs' }, exec), error => {
    assert.match(error.message, /resource not found/)
    assert.match(error.message, /mounted Bundle/)
    assert.match(error.message, /run_design_skill supplies that method/)
    return true
  })
  await assert.rejects(tool.execute({ ...args, path: '../outside' }, exec), /inside the skill package/)
  await assert.rejects(tool.execute({ ...args, skill: 'another_bundle' }, exec), /not in the active kit/)
  active = undefined
  await assert.rejects(tool.execute(args, exec), /not in the active kit/)
})

test('engaged resource reads retain bound authority and the same missing-resource recovery', async () => {
  const r = registry(), reads = []
  registerDshProducerDesignTools(r.ctx, {}, { async read(path) {
    reads.push(path); return path === 'reference/guide.md' ? 'bound method reference' : undefined
  } }, 'none', {})
  const tool = r.definitions.get('read_skill_resource')
  assert.equal((await tool.execute({ path: 'reference/guide.md' }, exec)).content, 'bound method reference')
  await assert.rejects(tool.execute({ path: 'reference/missing.mjs' }, exec), /do not search installation directories/)
  const before = reads.length
  for (const path of ['../outside', '/absolute', 'C:\\outside', '', 'reference/../outside']) {
    await assert.rejects(tool.execute({ path }, exec), /skill package|relative path|relative|resource paths/)
  }
  assert.equal(reads.length, before, 'invalid paths never reach the resource port')
})

test('invocation file tools explain the Design Files root rather than the native project cwd', async () => {
  const script = createDesignSkillScriptTool({}, {}, () => {})
  for (const parameter of ['input_file', 'input_files', 'output_file']) {
    assert.match(script.parameters.properties[parameter].description, /relative to design_files\//, parameter)
  }
  for (const inherited of [[], ['read']]) {
    const r = registry(), edits = []
    registerDshProducerDesignTools(r.ctx, { async edit(...args) {
      edits.push(args); return { replacements: 1 }
    } }, { async read() {} }, 'none', {}, () => [], undefined, inherited)
    const paths = { read_design_file: ['path'], write: ['path'], edit: ['path'], delete: ['path'],
      move: ['from', 'to'], copy: ['from', 'to'], ...inherited.length ? {} : { read: ['path'] } }
    for (const [name, parameters] of Object.entries(paths)) {
      const tool = r.definitions.get(name)
      for (const parameter of parameters) {
        const description = tool.parameters.properties[parameter].description
        assert.match(description, /relative to design_files\//, `${name}.${parameter}`)
        assert.doesNotMatch(description, /project-relative/i)
      }
    }
    assert.match(r.definitions.get('copy').parameters.properties.from.description, /absolute.*authorized reconstruction input/)
    assert.equal(r.definitions.has('read'), inherited.length === 0, 'the native reader is not replaced')
    await r.definitions.get('edit').execute({ path: 'warehouse_planning/state.json', old_text: 'before', new_text: 'after' }, exec)
    assert.equal(edits[0][0], 'warehouse_planning/state.json', 'canonical paths still go unchanged to the workspace')
  }
})

test('executor examples use bound Design tools and preserve the native reader schema in either placement', async t => {
  const { mkdtemp, mkdir, readFile, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join, dirname } = await import('node:path')
  const fixture = await mkdtemp(join(tmpdir(), 'design-tool-roots-'))
  t.after(() => rm(fixture, { recursive: true, force: true }))
  const selected = skill('warehouse_planning')
  const root = join(fixture, 'saved projects/current/design_files')
  const application = join(fixture, 'unrelated/application')
  const path = `${selected.name}/${selected.name}.json`
  const original = '{"note":"<exact existing text>"}'
  const cwd = process.cwd()
  const projectRoot = dirname(root)
  for (const directory of [root, application]) {
    await mkdir(dirname(join(directory, path)), { recursive: true })
  }
  await writeFile(join(application, path), 'Unrelated Host-cwd file must stay unchanged.')
  for (const mode of ['main', 'subagent']) {
    await writeFile(join(root, path), original)
    const prompt = producerSystemPrompt({ ...selected, execution: { ...selected.execution, mode } },
      { allowed: ['read'], unavailableOptional: [] }, application, false, {}, root)
    const example = name => {
      const match = prompt.match(new RegExp(`\\b${name}\\((\\{[^\\n]*?\\})\\)`))
      assert.ok(match, `${mode} supplies a concrete ${name} example`)
      return JSON.parse(match[1])
    }
    const read = example('read_design_file'), edit = example('edit'), nativeRead = example('read')
    assert.deepEqual(read, { path })
    assert.equal(edit.path, path)
    assert.deepEqual(Object.keys(edit), ['path', 'old_text', 'new_text'])
    assert.deepEqual(nativeRead, { file_path: `${root}/${path}` })
    const denied = designFileToolDenial({
      name: 'edit', arguments: { file_path: nativeRead.file_path, old_string: edit.old_text, new_string: edit.new_text },
      projectRoot, designFilesRoot: root, workingDirectory: application, isSubagent: false,
    })
    assert.match(denied, /run_design_skill for its owning Bundle with the bounded change/)
    assert.match(denied, /Host-native mutation is not an active Bundle-scoped edit/)
    assert.match(denied, /do not retry another Host writer/)
    assert.match(prompt, /registered Design-scoped mutation tools/)
    assert.match(prompt, /an inherited Host-native writer is not the same capability/)
    assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /managed-file refusal requires the correct route/)
    assert.equal(designFileToolDenial({
      name: 'edit', arguments: { file_path: `${projectRoot}/notes.md` },
      projectRoot, designFilesRoot: root, workingDirectory: application, isSubagent: false,
    }), undefined, 'ordinary Host notes keep their existing authorization')
    const r = registry(), calls = []
    registerDshProducerDesignTools(r.ctx, {
      async read(...args) {
        calls.push(['read', ...args])
        return { encoding: 'utf8', content: await readFile(join(root, args[0]), 'utf8') }
      },
      async edit(...args) {
        calls.push(['edit', ...args])
        const file = join(root, args[0]), before = await readFile(file, 'utf8')
        assert.ok(before.includes(args[1]), 'the example supplies exact current text')
        await writeFile(file, before.replace(args[1], args[2]))
        return { replacements: 1 }
      },
    }, {}, 'none', {}, () => [], undefined, ['read'])
    assert.equal(r.definitions.has('read'), false, 'the native reader retains its schema')
    assert.equal((await r.definitions.get('read_design_file').execute(read, exec)).content, original)
    assert.equal(await readFile(nativeRead.file_path, 'utf8'), original, 'the native example addresses the same Design file')
    await r.definitions.get('edit').execute(edit, exec)
    assert.equal(calls[0][1], path)
    assert.deepEqual(calls[1].slice(1, 4), [path, edit.old_text, edit.new_text])
    assert.equal(await readFile(join(root, path), 'utf8'), '{"note":"<replacement text>"}')
    assert.equal(await readFile(join(application, path), 'utf8'), 'Unrelated Host-cwd file must stay unchanged.')
    assert.equal(process.cwd(), cwd, 'main/child guidance does not change the real process cwd')
    assert.match(r.definitions.get('read_design_file').description, /method.*project-scoped.*read/)
    assert.match(prompt, /method.*project-scoped list\/read.*read_design_file/)
  }
  const noNative = producerSystemPrompt(selected, { allowed: [], unavailableOptional: [] },
    '/application', false, {}, root)
  assert.doesNotMatch(noNative, /\bread\(\{"file_path":/)
})

test('read_design_file returns only the requested text lines with their original endings', async () => {
  const r = registry()
  const content = 'first\r\n\r\nlast'
  const files = new Map([
    ['text', { encoding: 'utf8', content }],
    ['image', { encoding: 'base64', content: 'AA==' }],
  ])
  registerDshProducerDesignTools(r.ctx, { read: async path => files.get(path) }, {}, 'none', {})
  const tool = r.definitions.get('read_design_file')
  const read = (path, range = {}) => tool.execute({ path, ...range }, exec)
  assert.equal((await read('text', { offset: 2, limit: 1 })).content, '\r\n')
  assert.equal((await read('text', { limit: 1 })).content, 'first\r\n')
  assert.equal((await read('text', { offset: 3 })).content, 'last')
  assert.equal((await read('text', { offset: 4 })).content, '')
  assert.equal((await read('text')).content, content)
  assert.equal((await read('image')).content, 'AA==')
  assert.equal((await read('absent', { limit: 1 })).kind, 'missing')
  await assert.rejects(read('image', { limit: 1 }), /text file/)
  await assert.rejects(read('text', { offset: 0 }), /positive whole|minimum/)
})
