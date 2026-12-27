/** Real loader and shared rendering boundary, no model/installed-host claims. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { basename, dirname, resolve } from 'node:path'
import { stringify } from 'yaml'
import { loadDesignKit } from '../src/kit-loader.ts'
import { diagramSources, diagramLines } from '../src/design-record-evidence.ts'
import { assembleDesignState, renderDeclarativeState, parseDeclarativeSummary } from '../src/renderer.ts'

const root = resolve('/optional-summary-fixture-not-written')

test('a declared node resolves its own diagram and exact neighbouring lines, without guessing a file', () => {
  const nodes = { source: 'stages', process_field: 'owner', element_field: 'handle', label_field: 'action' }
  const ui = { component: 'diagram_workspace', source: 'journeys', diagram: { format: 'bpmn', file_field: 'asset', inspector: { nodes } } }
  const skill = { name: 'campus', metadata: { panelManifest: { ui: { children: [{ slots: { main: ui } }] } } } }
  const state = { journeys: { museum: { asset: 'campus/map.xml' }, park: { asset: 'other/file' }, bad: { asset: 'campus/../x' } },
    stages: { 'R~/': { owner: 'museum', handle: 'Visit_1', action: 'Register visit' },
      wrong: { owner: 'park', handle: 'Visit_2' }, unsafe: { owner: 'bad', handle: 'Visit_3' } } }
  assert.deepEqual([...diagramSources({ name: 'campus' }, state)], [])
  const sources = [...diagramSources(skill, state)]
  assert.equal(sources.length, 1)
  const [link] = sources
  assert.equal(link.pointer, '/stages/R~0~1')
  assert.equal(link.path, 'campus/map.xml')
  const rows = ['<root name="🚲">', '<task id="Visit_10"/>', '<task id="Visit_1"/>', "<edge from='Visit_1' to='Close'/>",
    '<terminal id="Close" />', '<edge from="Close" to="Away"/>', '<task id="Away"/>', '</root>']
  const text = rows.join('\n')
  const evidence = diagramLines(link, text)
  assert.deepEqual(evidence.lines, [3, 4, 5].map(line => ({ line, text: rows[line - 1] })))
  assert.equal(diagramLines(link, '<task id="Visit_10"/>'), undefined)
  assert.equal(diagramLines(link, rows[2] + 'x'.repeat(4096)), undefined, 'do not truncate a source line')
})
const base = resolve(root, 'skills/sample')
const summary = { fields: [{ source: 'title', title: 'Title' }], collections: [{ source: 'records', title: 'Records', fields: ['title'] }] }
const state = { title: 'Saved facts', records: { A: { title: 'First' } } }
const schema = { type: 'object', required: ['title'], properties: { title: { type: 'string' }, records: { type: 'map', value: { type: 'object', properties: { title: { type: 'string' } } } } } }
const panel = { version: 1, panel_kind: 'evidence_workbook', sections: [{ id: 'records', title: 'Records', item_name: 'Record' }], fields: [{ key: 'title', label: 'Title', control: 'text', applies_to: ['records'] }], ui: { component: 'stack', id: 'root' } }

export async function loadFixture(options = {}) {
  const manifest = { name: 'sample', version: '1.0', title: { zh: '样例', en: 'Sample' }, label: { zh: '编辑', en: 'Edit' }, presentation: { mode: 'declarative' }, execution: { mode: options.mode ?? 'main', handoff: 'must_edit' }, ...options.manifest }
  const files = new Map([
    [resolve(root, 'mindset.md'), '---\nname: sample_kit\nversion: "1.0"\n---\n<design_skills>\n## sample\n</design_skills>\n'],
    [resolve(base, 'SKILL.md'), '---\nname: sample\ndescription: Test owned facts.\n---\nPersist the complete canonical state.\n'],
    [resolve(base, 'skill.yaml'), stringify(manifest)],
    [resolve(base, 'schema.yaml'), stringify(schema)],
    [resolve(base, 'validation.yaml'), 'skill: sample\nrules:\n  - id: title\n    scope: [completion]\n    code: sample.title\n    check: {non_empty_string: title}\n'],
    ...(options.panel === false ? [] : [[resolve(base, 'panel.yaml'), stringify(options.panel ?? panel)]]),
    ...(options.legacy === undefined ? [] : [[resolve(base, 'renderer.md'), options.legacy]]),
  ])
  return loadDesignKit({ readText: async path => files.get(path),
    listDir: async path => [...new Set([...files.keys()].filter(file => dirname(file) === path).map(file => basename(file)).concat(path === resolve(root, 'skills') ? ['sample'] : []))],
    isDirectory: async path => [...files.keys()].some(file => file.startsWith(path + '/')),
  }, root, { sourceId: 'optional-summary-fixture' })
}

test('summaries emit each declared cell once even when it supplies the title, without merging equal values', () => {
  const collection = { title: 'Bookings', source: 'bookings', title_fields: ['label', 'agent.name'],
    fields: ['room', 'agent.name', 'room', 'guest'], order: 'order' }
  const skill = { name: 'sample', metadata: { skillManifest: { presentation: { mode: 'declarative' } },
    rendererManifest: { collections: [collection] } } }
  const state = { order: ['b', 'a'], bookings: {
    a: { label: 'Morning', room: 0, guest: 'Morning' },
    b: { label: ' ', room: 4, agent: { name: 'Sam' }, guest: 'Sam' },
    c: { room: 4, guest: false },
    d: {},
  } }
  const expected = ['- Bookings: 4', '  - b: room=4 | agent.name=Sam | guest=Sam',
    '  - a: Morning | room=0 | guest=Morning', '  - c: room=4 | guest=false', '  - d']
  assert.deepEqual(renderDeclarativeState(state, skill), expected)
  for (const focus of [undefined, { skill: 'sample', paths: ['/bookings/b/guest'] }]) {
    const text = assembleDesignState([skill], [{ skill: skill.name, state }], undefined, focus)
    assert.equal(text, ['### sample', ...expected].join('\n'))
  }
  assert.deepEqual(collection.fields, ['room', 'agent.name', 'room', 'guest'])
})

test('main assessment sees nested originals for changed and related rows once by owner and full pointer', () => {
  const skills = ['agenda', 'workflow', 'ledger'].map(name => ({ name, metadata: {
    skillManifest: { presentation: { mode: 'declarative' } },
    rendererManifest: { collections: [{ title: 'Entries', source: 'items', fields: ['condition', 'description', 'visible.label'] }] },
  } }))
  const condition = 'Reserved seats return to inventory after cancellation.'
  const nested = text => ({ operations: { repeat: { detail: text } } })
  const states = [
    { skill: 'agenda', state: { items: { 'one/~': { condition, description: 'Reserved seats return to inventory and notify subscribers.',
      ...nested('Direct action'), visible: { label: 'Already summarized' } } } } },
    { skill: 'workflow', state: { items: {
      'one/~': { condition, ...nested('Another action {{literal}}') },
      extra: { condition: 'Cancellation.', ...nested('Unrelated') },
    } } },
    { skill: 'ledger', state: { items: { other: { condition: 'Independent', ...nested('Hidden') } } } },
  ]
  const render = paths => assembleDesignState(skills, states, undefined, paths && { skill: 'agenda', paths })
  const normal = render()
  assert.doesNotMatch(normal, /Direct action|Another action/)
  const focused = render(['/items/one~1~0/description', '/items/one~1~0/condition'])
  assert.ok(focused.startsWith(normal))
  assert.match(focused, /agenda#\/items\/one~1~0[^\n]+Direct action/)
  assert.match(focused, /workflow#\/items\/one~1~0[^\n]+Another action \{\{literal\}\}/)
  assert.doesNotMatch(focused, /Unrelated|Hidden/)
  for (const token of ['Direct action', 'Another action', 'Already summarized']) assert.equal(focused.split(token).length, 2)
  assert.equal(render(['/items/absent/change']), normal)
  assert.equal(render([]), normal)
  assert.equal(render(), normal, 'rendering the main context never mutates the Producer summary')
})

test('the last panel edit can identify an exact answer past the summary limit without widening the ordinary summary', () => {
  const skill = { name: 'survey', metadata: { skillManifest: { presentation: { mode: 'declarative' } },
    rendererManifest: { collections: [{ title: 'Responses', source: 'questions', title_fields: ['prompt'], fields: ['answer'] }] } } }
  const questions = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, { prompt: 'Item ' + (i + 1) }]))
  const last = { prompt: 'Contact channel?', answer: 'A,B', hidden: 'private scalar',
    choices: [{ value: 'A', label: 'Store' }, { value: 'B', label: 'Online' }, { value: 'C', label: 'Phone' }] }
  questions['last/~'] = last
  questions.extra = { prompt: 'An unrelated hidden row', answer: 'not changed' }
  const render = focus => assembleDesignState([skill], [{ skill: skill.name, state: { questions } }], undefined, focus)
  const focus = { skill: skill.name, paths: ['/questions/last~1~0/answer', '/questions/last~1~0/choices'] }
  const normal = render()
  assert.match(normal, /Item 20/)
  assert.doesNotMatch(normal, /Contact channel/)
  const selected = render(focus)
  assert.ok(selected.startsWith(normal))
  assert.match(selected, /survey#\/questions\/last~1~0.*Contact channel.*A,B.*Store.*Online/)
  assert.doesNotMatch(selected, /private scalar|unrelated hidden/)
  assert.equal(selected.split('Contact channel').length, 2)
  assert.equal(render({ ...focus, skill: 'elsewhere' }), normal)
  assert.equal(render({ ...focus, paths: ['/questions/last/answer'] }), normal)
  last.choices[0].label = 'Branch'
  assert.match(render(focus), /Branch/)
  assert.doesNotMatch(render(focus), /Store/)
  last.choices[0].label = '大'.repeat(3001)
  assert.equal(render(focus), normal, 'oversized evidence is omitted as a unit')
})

test('comparison context omits oversized originals intact and never guesses hidden records or expands undeclared summaries', () => {
  const skill = { name: 'menu', metadata: { skillManifest: { presentation: { mode: 'declarative' } },
    rendererManifest: { collections: [{ title: 'Meals', source: 'meals', fields: ['note'], limit: 1 }] } } }
  const state = { meals: {
    a: { note: '次日预定的餐食在闭店前领取', large: { copy: '点'.repeat(4096) } },
    b: { note: '次日预定的餐食在闭店前领取', nested: { action: 'Do not leak' } },
  } }
  const render = () => assembleDesignState([skill], [{ skill: 'menu', state }], undefined, { skill: 'menu', paths: ['/meals/a/note'] })
  assert.doesNotMatch(render(), /点|Do not leak/)
  delete skill.metadata.rendererManifest
  assert.equal(render(), '')
})

test('missing summary loads both execution placements with a real Panel and emits no guessed facts', async () => {
  for (const mode of ['main', 'subagent']) {
    const kit = await loadFixture({ mode })
    const skill = kit.skills[0]
    assert.equal(skill.execution.mode, mode)
    assert.equal(skill.execution.handoff, 'must_edit')
    assert.ok(skill.metadata.panelManifest)
    assert.equal(skill.metadata.rendererManifest, undefined)
    assert.deepEqual(renderDeclarativeState(state, skill), [])
    assert.equal(assembleDesignState(kit.skills, [{ skill: 'sample', state }]), '')
    assert.match(skill.content, /Persist the complete canonical state/)
  }
})

test('summary preserves legacy projection and render output without adding constants to authored manifest', async () => {
  const legacy = `---\n${stringify({ version: 1, renderer: 'pilot-design/v2', ...summary })}---\nLegacy explanation only.`
  const current = (await loadFixture({ manifest: { summary } })).skills[0]
  const old = (await loadFixture({ legacy })).skills[0]
  assert.deepEqual(current.metadata.rendererManifest, old.metadata.rendererManifest)
  assert.deepEqual(renderDeclarativeState(state, current), renderDeclarativeState(state, old))
  assert.deepEqual(current.metadata.skillManifest.summary, summary)
  assert.equal(current.metadata.rendererMd, undefined)
  await assert.rejects(loadFixture({ manifest: { summary }, legacy }), /both skill.yaml summary and legacy renderer.md/)
})

test('explicit malformed summaries and unsafe/schema-incompatible paths still fail', async () => {
  for (const value of [null, '', [], {}, { fields: [] }, { version: 1, ...summary }, { renderer: 'pilot-design/v2', ...summary }, { fields: 'title' },
    { fields: [{ source: '__proto__.title', title: 'Bad' }] }, { collections: [{ source: 'records', title: 'Records', limit: 101 }] }]) {
    assert.throws(() => parseDeclarativeSummary(value), /skill.yaml summary/)
    await assert.rejects(loadFixture({ manifest: { summary: value } }), /skill.yaml summary/)
  }
  for (const source of ['missing', 'records']) await assert.rejects(loadFixture({ manifest: { summary: { fields: [{ source, title: 'Bad' }] } } }), /skill.yaml summary field source/)
  await assert.rejects(loadFixture({ legacy: '' }), /renderer.md/)
})

test('summary omission does not bypass mandatory Panel or schema binding checks', async () => {
  await assert.rejects(loadFixture({ panel: false }), /missing required declarative slot.*panel.yaml/)
  await assert.rejects(loadFixture({ panel: { ...panel, fields: [{ key: 'missing', label: 'Bad', control: 'text', applies_to: ['records'] }] } }), /field.*missing.*absent from schema/)
  await assert.rejects(loadFixture({ manifest: { summary, presentation: { mode: 'none' } }, panel: false }), /summary requires declarative presentation/)
})

test('no-summary service/Producer context and execution settlement survive real Git Panel save/reopen', async () => {
  const { default: DesignService } = await import('../src/design-service.ts')
  const { registerDesignStateContext } = await import('../src/prompt.ts')
  const { producerPrompt } = await import('../src/dsh-design-execution-plugin.ts')
  const { engageDesignExecution } = await import('../src/design-execution-runtime.ts')
  const { DesignFilesStore } = await import('../src/design-files.ts')
  // Native Git loads its package-owned worker; source TS has no sibling JS worker.
  const { GitVersioning } = await import('../lib/index.js')
  const { DesignPanelRemote } = await import('../src/panel-remote.ts')
  const { nodeFs } = await import('../src/service-tools.ts')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { promisify } = await import('node:util')
  const { execFile } = await import('node:child_process')
  const exec = promisify(execFile)
  const kit = await loadFixture(), skill = kit.skills[0], agent = {}
  const service = { contentRecoveryLocation: () => undefined, kitForAgent: () => kit, activeWorkspaces: new Map([[agent, { values: { sample: { state } } }]]) }
  const render = () => DesignService.prototype.renderDesignState.call(service, agent)
  assert.equal(render(), '')
  let context, valueProvider
  registerDesignStateContext({ variable: (_name, provider) => { valueProvider = provider; return () => {} },
    context: value => { context = value; return () => {} } }, render)
  assert.equal(context.text({ agent }), '')
  assert.equal(valueProvider({ agent }), '{{')
  const input = { brief: 'Edit owned facts', currentDesignState: JSON.stringify(state), userContext: render() }
  assert.match(producerPrompt('engage', skill, input), /Saved facts/)
  const directory = await mkdtemp(join(tmpdir(), 'optional-summary-save-'))
  try {
    const git = new GitVersioning(async ({ argv, cwd, env, signal }) => {
      try { return { exitCode: 0, ...await exec(argv[0], argv.slice(1), { cwd, signal, env: { ...process.env, ...env,
        GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@localhost', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@localhost' } }) } }
      catch (error) { return { exitCode: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '' } }
    }, directory)
    await git.ensureRepo()
    const store = new DesignFilesStore(nodeFs, git, directory)
    await store.write('sample', { ...state, title: 'Baseline' }, { origin: 'agent', settleEvent: async () => {} })
    const transition = await engageDesignExecution({ invocationId: 'no-summary-run', projectId: '11111111-1111-4111-8111-111111111111',
      kit, kitVersion: kit.version, skillName: skill.name, bundleVersion: skill.version, stateRevision: await store.head() }, input,
    new AbortController().signal, { producer: { async run(request) {
      assert.equal(request.input.userContext, '')
      const publication = await store.write('sample', state, { origin: 'agent', settleEvent: async () => {} })
      return { kind: 'committed', stateRevision: publication.commit, stateStatus: 'pending' }
    } } })
    assert.equal(transition.kind, 'await_user')
    const remote = Object.create(DesignPanelRemote.prototype)
    const project = { projectId: '11111111-1111-4111-8111-111111111111' }
    remote.design = { projectForAgent: async () => project, withProjectMutationFor: async (_agent, _project, operation) => operation(),
      withSelectedDesignFilesMutation: async (_agent, _fs, _signal, operation, entered) => { entered?.(); return operation(project, store) },
      requireKitForAgent: () => kit, designFilesForProject: async () => store, readDesignJournal: async () => ({ records: [] }),
      assertProjectSelection() {}, recordDesignChange: async () => 1 }
    const edited = { ...state, title: 'User saved without summary' }
    const saved = await remote.savePanel(agent, 'sample', edited, [], 'summary-save', new AbortController().signal)
    assert.ok(saved.commit)
    assert.deepEqual(await new DesignFilesStore(nodeFs, git, directory).read('sample'), edited)
    assert.equal(assembleDesignState(kit.skills, [{ skill: 'sample', state: edited }]), '')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
