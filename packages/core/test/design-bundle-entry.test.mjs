import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const { registerServiceTools } = await import('../src/service-tools.ts')
const { registerDshProducerDesignTools, createDesignSkillScriptTool } = await import('../src/dsh-producer-design-tools.ts')
const { renderDesignSkillCatalog, DESIGN_CORE_PROGRESSION_PROMPT } = await import('../src/design-core-prompt.ts')
const { DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, DESIGN_SKILL_RESOURCE_GUIDANCE } = await import('../src/design-generation-guidance.ts')
const { producerSystemPrompt, bindProducerWorkspace } = await import('../src/dsh-design-execution-plugin.ts')
const { designFileMutationPaths, designFileToolDenial } = await import('../src/design-file-tool-policy.ts')
const { designSkillResourceEntryPaths } = await import('../src/reconstruction-prompt.ts')

function registry() {
  const definitions = new Map()
  return { definitions, ctx: { tools: { register(tool) { definitions.set(tool.name, tool); return () => {} } } } }
}
const skill = name => ({ name, title: { zh: name, en: name }, label: { zh: name, en: name },
  description: 'A bounded design capability.', content: 'Domain method, injected only into execution.',
  execution: { mode: 'main', handoff: 'none' } })
const exec = { agent: {}, signal: new AbortController().signal }

test('Host mutations use the session directory for relative drive and share paths', () => {
  for (const root of ['C:\\Work\\Project', '\\\\server\\share\\Project']) {
    const base = { projectRoot: root, designFilesRoot: root + '\\design_files', workingDirectory: root + '\\notes', isSubagent: false }
    const target = { ...base, name: 'edit', arguments: { file_path: '..\\project.json' } }
    const absolute = root.replaceAll('\\', '/').toLowerCase()
    assert.deepEqual(designFileMutationPaths(target), [absolute + '/project.json'])
    assert.ok(designFileToolDenial(target))
    const move = { ...base, name: 'apply_patch', arguments: { patch: '*** Update File: note.md\n*** Move to: ../design_files/item.md' } }
    assert.deepEqual(designFileMutationPaths(move), [absolute + '/notes/note.md', absolute + '/design_files/item.md'])
    assert.ok(designFileToolDenial(move))
    assert.equal(designFileToolDenial({ ...base, name: 'write', arguments: { path: '..\\design_kit\\method.md' } }), undefined)
    assert.equal(designFileToolDenial({ ...target, workingDirectory: root + '\\notes\\drafts' }), undefined)
  }
})

test('mutation descriptions expose the captured owner and exact canonical path without changing file operations', async () => {
  for (const bundle of ['warehouse_planning', 'community_events']) {
    const r = registry(), calls = []
    const scope = Object.freeze({ bundle, canonicalFile: `${bundle}/saved-facts.json`, artifactPrefix: `${bundle}/artifacts/` })
    registerDshProducerDesignTools(r.ctx, {
      writeScope: scope,
      async write(...args) { calls.push(['write', ...args]) },
      async edit(...args) { calls.push(['edit', ...args]); return { replacements: 1 } },
      async remove(...args) { calls.push(['delete', ...args]) },
      async move(...args) { calls.push(['move', ...args]) },
    }, {}, 'none', {})
    for (const name of ['write', 'edit', 'delete', 'move', 'copy']) {
      const description = r.definitions.get(name).description
      assert.ok(description.includes(`Bound Bundle ${JSON.stringify(bundle)}`), `${name} names its actual owner`)
      assert.ok(description.includes(JSON.stringify(scope.canonicalFile)), `${name} preserves the supplied canonical path`)
      assert.ok(description.includes(`declared owned artifacts in ${JSON.stringify(scope.artifactPrefix)}`), `${name} discloses the artifact namespace without granting every path`)
      assert.ok(!description.includes(`${bundle}/${bundle}.json`), 'registration does not guess a canonical filename')
    }
    await r.definitions.get('write').execute({ path: scope.canonicalFile, content: '{}' }, exec)
    await r.definitions.get('edit').execute({ path: scope.canonicalFile, old_text: '{}', new_text: '{"changed":true}' }, exec)
    await r.definitions.get('delete').execute({ path: `${scope.artifactPrefix}old.html` }, exec)
    await r.definitions.get('move').execute({ from: `${scope.artifactPrefix}old.html`, to: `${scope.artifactPrefix}new.html` }, exec)
    assert.deepEqual(calls.map(call => call.slice(0, -1)), [
      ['write', scope.canonicalFile, { encoding: 'utf8', content: '{}' }],
      ['edit', scope.canonicalFile, '{}', '{"changed":true}', false],
      ['delete', `${scope.artifactPrefix}old.html`],
      ['move', `${scope.artifactPrefix}old.html`, `${scope.artifactPrefix}new.html`],
    ], 'display metadata never changes the existing operations or their arguments')
    assert.equal(r.definitions.get('read_design_file').description.includes('Bound Bundle'), false, 'project-wide read scope stays unchanged')
  }
  const generic = registry()
  registerDshProducerDesignTools(generic.ctx, {}, {}, 'none', {})
  assert.doesNotMatch(generic.definitions.get('edit').description, /Bound Bundle|undefined/)
  assert.match(generic.definitions.get('edit').description, /current invocation Bundle/)
})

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
      assert.match(prompt, /to preserve working files and the earlier publication/)
      assert.match(prompt, /Prose alone leaves the Host default in effect/)
      assert.equal(prompt.split(DESIGN_SKILL_RESOURCE_GUIDANCE).length, 2)
      assert.match(prompt, /Host-native read\/read_image\/glob\/grep can also inspect current Design Files/)
      assert.match(prompt, /Group independent grep calls in one reply if supported/)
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
    assert.match(denied, /run_design_skill for its owning Bundle.*Host transfers.*only name/)
    assert.match(denied, /Host-native mutation is not an active Bundle-scoped edit/)
    assert.match(denied, /do not retry another Host writer/)
    assert.match(prompt, /registered Design-scoped mutation tools/)
    assert.match(prompt, /Use the file you already read.*unrelated files/)
    assert.match(prompt, /Reuse visible search hits.*changed.*incomplete/)
    assert.match(prompt, /caller checks cross-file coverage/)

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

test('working-copy list lets a recursive path segment span zero or more directories', async () => {
  const owned = ['unit/draft.json', 'unit/a1.txt', 'unit/nest/a2.txt', 'unit/nest/deeper/b.json']
  const bound = await bindProducerWorkspace({
    async list() { return ['top.json', 'unit/removed.json', 'other/file.json'] },
    async openWorkingCopy() { return { async list() { return owned } } },
  }, 'revision', skill('unit'))
  const r = registry()
  registerDshProducerDesignTools(r.ctx, bound.port, {}, 'none', {})
  const list = async pattern => (await r.definitions.get('list').execute(pattern === undefined ? {} : { pattern }, exec)).paths
  assert.deepEqual(await list('**/*'), await list())
  assert.deepEqual(await list('**/*.json'), ['other/file.json', 'top.json', 'unit/draft.json', 'unit/nest/deeper/b.json'])
  assert.deepEqual(await list('unit/**/*'), [...owned].sort())
  assert.deepEqual(await list('unit/**/a?.txt'), ['unit/a1.txt', 'unit/nest/a2.txt'])
  assert.deepEqual(await list('unit/*'), ['unit/a1.txt', 'unit/draft.json'])
  assert.deepEqual(await list('unit/*/*.json'), [])
  assert.deepEqual(await list('unit/a?.txt'), ['unit/a1.txt'])
})

test('inline execution supplies the real initial read including draft bytes without inventing missing files', async () => {
  const draft = '{\r\n  "title": "New working draft"\r\n}\r\n'
  const signal = new AbortController().signal
  const path = 'sample/sample.json', reads = []
  let bytes = Buffer.from(draft)
  const bound = await bindProducerWorkspace({
    async list() { return [path] },
    async openWorkingCopy() {
      return { async readBytes(key) { reads.push(key); return bytes } }
    },
    async readBytes() { throw new Error('do not read the older publication') },
  }, 'revision', { name: 'sample' })
  assert.equal(await bound.initialState(signal), draft)
  assert.deepEqual(reads, [path])
  assert.equal((await bound.port.read(path, signal)).content, draft)
  bytes = undefined
  assert.equal(await bound.initialState(signal), undefined)
  bytes = Buffer.from([255])
  assert.equal(await bound.initialState(signal), undefined)
  await assert.rejects(bound.initialState(AbortSignal.abort()), { name: 'AbortError' })
})

test('bound Producer edits insert literal text once or at all requested locations', async () => {
  const path = 'sample/sample.json'
  const original = '请选择这次报修的日期。'
  const literal = "示例 $$ $& $` $' $1"
  const signal = new AbortController().signal
  let content = `前缀${original}后缀`
  const writes = []
  const bound = await bindProducerWorkspace({
    async list() { return [path] },
    async openWorkingCopy() {
      return {
        async readBytes() { return Buffer.from(content) },
        async writeText(key, value) { writes.push([key, value]); content = value },
      }
    },
  }, 'revision', { name: 'sample' })
  const edit = all => bound.port.edit(path, original, literal, all, signal)
  assert.deepEqual(await edit(false), { replacements: 1, changedLines: [1] })
  assert.deepEqual(writes, [[path, `前缀${literal}后缀`]])
  await assert.rejects(edit(false), /not found/)
  content = original + original
  await assert.rejects(edit(false), /occurs 2 times/)
  assert.equal(writes.length, 1)
  assert.deepEqual(await edit(true), { replacements: 2 })
  assert.deepEqual(writes[1], [path, literal + literal])
  content = '标签“草稿”'
  const wrongQuotes = () => bound.port.edit(path, '标签"草稿"', '标签"提交"', false, signal)
  await assert.rejects(wrongQuotes(), /quotation marks.*标签“草稿”/)
  assert.equal(content, '标签“草稿”')
  content += '标签“草稿”'
  await assert.rejects(wrongQuotes(), e => /not found/.test(e.message) && !/quotation marks/.test(e.message))
  await assert.rejects(bound.port.edit(path, '标签“发布”', '草稿', true, signal), /not found/)
  assert.equal(writes.length, 2, 'hints never change strict matching or write automatically')
})

test('bound exact edits use one original, reject ambiguity and never write a prefix of a batch', async () => {
  const path = 'other/terms.txt'
  const original = '\ufeffnorth\r\naaa 零🧊 文字 “引文”\r\nsouth'
  let bytes = Buffer.from(original)
  const reads = [], writes = []
  const { port } = await bindProducerWorkspace({
    async list() { return [path] },
    async openWorkingCopy() {
      return {
        async readBytes(key) { reads.push(key); return bytes },
        async writeText(key, value) { writes.push([key, value]) },
      }
    },
  }, 'revision', { name: 'other' })
  const ctl = new AbortController()
  const edit = (old_text, new_text = '') => ({ old_text, new_text })
  const swap = [edit('south', 'north'), edit('north', 'south'), edit('零🧊', '$&$1')]
  const run = (edits, check = () => {}) => port.editArtifact(path, edits, ctl.signal, check, false)
  await assert.rejects(run([]), /non-empty/)
  await assert.rejects(run([swap[0], edit('')]), /non-empty/)
  await assert.rejects(run([swap[0], edit('aa')]), /occurs 2 times/)
  await assert.rejects(port.edit(path, 'aa', 'z', false, ctl.signal), /occurs 2 times/)
  await assert.rejects(run([swap[0], edit('out')]), /overlap/)
  await assert.rejects(run([swap[0], swap[0]]), /overlap/)
  await assert.rejects(run([swap[0], edit('"引文"')]), /quotation marks/)
  await assert.rejects(run([edit('north', 'east'), edit('east')]), /not found/)
  const expired = () => { throw new Error('assignment expired') }
  await assert.rejects(run(swap, expired), /expired/)
  for (const all of [false, true]) await assert.rejects(port.editArtifact(path, [swap[0]], ctl.signal, expired, all), /expired/)
  assert.deepEqual(writes, [])
  reads.length = 0
  assert.deepEqual(await run(swap), { replacements: 3, changedLines: [1, 2, 3] })
  assert.deepEqual(reads, [path])
  assert.deepEqual(writes, [[path, '\ufeffsouth\r\naaa $&$1 文字 “引文”\r\nnorth']])
  assert.deepEqual(await port.edit(path, 'aa', 'z', true, ctl.signal), { replacements: 1 })
  assert.equal(writes[1][1], original.replace('aa', 'z'))
  const moved = [edit('south', 'x'), edit('文字', 'text'), edit('north', 'α\r\nβ'), edit('零🧊', '一')]
  assert.deepEqual(await run(moved), { replacements: 4, changedLines: [1, 3, 4] })
  assert.equal(writes[2][1], '\ufeffα\r\nβ\r\naaa 一 text “引文”\r\nx')
  assert.deepEqual(await run([edit('north\r\n'), edit('south', 'x')]), { replacements: 2, changedLines: [1, 2] })
  assert.equal((await port.read(path, ctl.signal)).content, original.slice(1), 'ordinary text consumers decode a BOM')
  bytes = Buffer.concat([Buffer.from('north'), Buffer.from([255])])
  await assert.rejects(port.edit(path, 'north', 'x', false, ctl.signal), /utf-?8/i)
  await assert.rejects(run([edit('north')]), /utf-?8/i)
  bytes = Buffer.from(original)
  const pending = run(swap)
  ctl.abort()
  await assert.rejects(pending, /abort/i)
  assert.equal(writes.length, 4)
})

test('a precise saved edit starts with its owners, including a shared change across Bundles', () => {
  const entry = DESIGN_CORE_PROGRESSION_PROMPT.split('All /yugoo project commands')[0]
  assert.match(entry, /run_design_skill.*each authorized owner/)
  assert.match(entry, /design_files\/.*run_design_skill.*edit\/write calls outside an active Bundle will fail/)
  assert.match(entry, /user_request_scope=multiple_bundles/)
  assert.match(entry, /one owner per call.*without pre-reading/)
  assert.doesNotMatch(entry, /Brief .*exact old and new text/)
  assert.match(entry, /executor verifies.*current file/)
  assert.match(entry, /Read first only to resolve/)
  assert.match(entry, /reuse current hits.*grep.*read.*offset.*limit.*expand/i)
  assert.match(entry, /Group independent grep calls in one reply if supported/)
  assert.match(entry, /owner locates the fields/)
  assert.match(entry, /self-contained.*only name.*routing parameters/)
  assert.match(entry, /steering.*supplement\.coordination.*remaining assignment.*already saved/)
  assert.match(entry, /Summaries may omit nested fields.*cannot rule out matches/)
  assert.match(entry, /Verify counts from saved receipts/)
  assert.match(entry, /focused lookup/)
  assert.match(entry, /remaining targets to one owner per call.*exact user wording, including whitespace/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /verified locations.*file and change.*guessing field names/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Saved JSON pointers.*brief.*keys and IDs.*array indexes/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Worker receipt covers its artifact only.*additional saved changes.*scope deviations/)

  assert.doesNotMatch(DESIGN_CORE_PROGRESSION_PROMPT, /persistent result clearly owned by one active-Kit skill/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Never try a general Host writer first/)
})
