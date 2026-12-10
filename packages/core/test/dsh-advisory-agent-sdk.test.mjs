/** Actual installed factory/tools/loop, scripted LLM; not live-model or GUI acceptance. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, writeFile, readFile, readdir, stat, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadDshTestRuntime } from './dsh-asar-test-loader.mjs'

assert.ok(Boolean(process.env.DSH_TEST_WEB_ANCHOR) !== Boolean(process.env.DSH_TEST_ASAR), 'exactly one explicit installed Host graph is required')
const runtime = loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
const { Context } = await import('@deepseek-ai/cordis')
const { createDshAdvisoryAgent, dshAdvisoryBackend } = await import('../src/dsh-advisory-agent.ts')
const { registerDesignFileWorkerDispatcher } = await import('../src/dsh-file-worker-agent.ts')
const { analyzeDshDesignAdvisory } = await import('../src/dsh-advisory-runner.ts')
const { OFFICIAL_GROUNDING_PROFILE } = await import('../src/official-advisory-profiles.ts')
const { evaluatePublishedDesignClarity } = await import('../src/dsh-clarity-evaluator.ts')
const { createAdvisoryEvidence } = await import('../src/advisory-evidence.ts')
const { DESIGN_SKILL_RESOURCE_PAGE_CHARACTERS } = await import('../src/dsh-producer-design-tools.ts')
const { loadDesignKit, createDirectoryBundleResolver } = await import('../src/kit-loader.ts')
const { projectKitContentHash } = await import('../src/project-content.ts')
const { advisoryKnowledgeModelContext, readAdvisoryDesignKnowledge } = await import('../src/advisory-knowledge.ts')
const { registerLiteralDesignContext } = await import('../src/prompt.ts')
const [llm, sessions, prompt, tools, agents, loop, projections, subagents, query] = await Promise.all(
  ['dsh-llm', 'dsh-session', 'dsh-system-prompt', 'dsh-tools', 'dsh-agent', 'dsh-agent-loop', 'dsh-session-projection', 'dsh-subagent', 'dsh-session-query']
    .map(name => import('@deepseek-ai/' + name)))
test.after(() => runtime.close())
const factoryBackend = dshAdvisoryBackend(subagents.default.prototype, agents.default.prototype) === 'agent-factory'
const schema = { type: 'object', additionalProperties: false, required: ['value'], properties: { value: { type: 'string' } } }
const call = (name, args) => [
  { type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'block-end', index: 0, block: { type: 'tool-call', id: llm.ToolCallId(randomUUID()), name, arguments: JSON.stringify(args) } },
  { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }, { type: 'finish', reason: { kind: 'tool-calls' } },
]
const stop = () => [{ type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }, { type: 'finish', reason: { kind: 'stop' } }]

async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'advisory-sdk-')); t.after(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context(); t.after(() => ctx.fiber.dispose())
  for (const [plugin, config] of [[llm.default], [sessions.default], [prompt.default, { persona: 'review isolation test' }],
    [tools.default], [projections.default], [query.default], [agents.default], [loop.default, { agents: [] }]]) await ctx.plugin(plugin, config)
  if (typeof ctx.tools.setExecutor === 'function') {
    await ctx.plugin(await import('@deepseek-ai/dsh-tool-executor-native'))
  }
  // RC3 requires the public working-directory service. Its real filesystem
  // implementation is rooted in this test's owned directory, not a Host profile.
  if (subagents.default.inject?.includes('workingDirectory')) {
    const [fs, directory] = await Promise.all(['dsh-fs-local', 'dsh-working-directory'].map(name => import('@deepseek-ai/' + name)))
    await ctx.plugin(fs.default, { cwd: root })
    await ctx.plugin(directory.default, { defaultDirectory: root })
  }
  await ctx.plugin(subagents.default)
  let requests = 0
  const seen = [], results = [], children = [], modelErrors = [], nativeStarts = [], nativeEnds = []
  ctx.on('subagent/start', info => nativeStarts.push(info))
  ctx.on('subagent/end', info => nativeEnds.push(info))
  class Scripted extends llm.LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model,
      ...(options.systemPromptUpdate === undefined ? {} : { systemPromptUpdate: options.systemPromptUpdate }) } }
    async *stream(request) {
      seen.push((request.tools ?? []).map(t => t.name))
      try { yield* await options.step(requests++, request) }
      catch (error) { modelErrors.push(error); throw error }
    }
  }
  ctx.llm.registerAdapter(['review-fixture'], new Scripted())
  const parent = await ctx.agents.create({ sessionId: sessions.SessionId(randomUUID()), meta: { cwd: root },
    agentOptions: { provider: 'review-fixture', model: 'same-native-route' } })
  t.after(() => parent.dispose())
  ctx.on('tools/result', (exec, result) => { results.push({ name: exec.name, isError: result.isError }) })
  ctx.on('agent/created', async ({ agent }) => {
    if (agent === parent.agent) return
    children.push(agent)
    if (!options.worker) {
      assert.equal(agent.session.snapshotEvents().filter(e => e.type === 'sandbox/mode').at(-1).data.mode, 'read-only')
      assert.equal(agent.session.snapshotEvents().filter(e => e.type === 'approval/policy').at(-1).data.policy, 'never')
    }
    await options.created?.(agent)
  })
  const evidence = options.evidence ?? { manifest: { project: '11111111-1111-4111-8111-111111111111',
    checkpoint: 'a'.repeat(40), paths: ['project.json'], facetRefs: ['prd', 'page_design', 'flow_design', 'facts'] }, list: () => ['project.json'],
    read: async () => ({ content: 'committed fact' }), search: async () => ({ matches: [] }), resource: () => ({ content: 'exact pinned method' }) }
  const port = createDshAdvisoryAgent(options.evidenceFor ?? (async () => evidence))
  const request = { parent: parent.agent, reviewCommit: 'a'.repeat(40), label: 'Read-only test',
    signal: AbortSignal.timeout(15000), outputSchema: schema, prompt: [{ type: 'text', text: 'Read and report.' }] }
  return { ctx, root, parent, port, request, seen, results, children, modelErrors, nativeStarts, nativeEnds }
}

test('unknown runtime shapes reject rather than choosing an exception fallback', () => {
  for (const shape of [undefined, {}, { start: 'not callable' }, { startActivation() {} }]) {
    assert.throws(() => dshAdvisoryBackend(shape), /unavailable|unsupported/)
  }
})

test('installed activation runtime mounts the file Worker dispatcher without legacy registration', { skip: !factoryBackend }, async t => {
  const f = await fixture(t, { step: () => { throw Error('mounting must not run a model') } })
  const service = f.ctx.subagents
  const register = service.registerProvider
  service.registerProvider = () => { throw Error('factory backend must not register a legacy provider') }
  t.after(() => { service.registerProvider = register })
  const dispatcher = registerDesignFileWorkerDispatcher(f.ctx)
  try {
    await assert.rejects(dispatcher.start({ parent: f.parent.agent,
      signal: AbortSignal.abort(Error('cancelled before child creation')),
      label: 'bounded file Worker', prompt: [], maxDepth: 3,
      inheritedToolNames: [], installWorkerTools() {} }), /cancelled before creation/)
    assert.equal(f.children.length, 0)
    assert.equal(f.seen.length, 0)
  } finally { dispatcher.dispose(); dispatcher.dispose() }
})

test('explicit executor Host runs readonly children without inheriting the parent executor', {
  skip: typeof tools.default.prototype.setExecutor !== 'function',
}, async t => {
  const f = await fixture(t, { step: () => call('structured_output', { value: 'native-child' }) })
  const parentExecutor = {
    describe() { return { schemas: [] } },
    execute() { throw Error('child must not execute through parent transport') },
  }
  f.parent.agent.ctx.tools.setExecutor(parentExecutor)
  const run = await f.port.start('spawn', f.request)
  try {
    assert.deepEqual(await run.result, { stopReason: 'completed', structured: { value: 'native-child' }, knowledgeUsed: false })
    const child = f.children[0]
    assert.equal(child.session.header.parentSession, f.parent.agent.id)
    assert.notEqual(child.ctx.tools.selectExecutor(child), parentExecutor)
    assert.equal(f.parent.agent.ctx.tools.selectExecutor(f.parent.agent), parentExecutor)
    assert.ok(f.seen.flat().includes('structured_output'))
    assert.ok(!f.seen.flat().includes('run_code'))
    assert.equal(f.parent.agent.session.snapshotEvents().filter(e => e.type === 'turn/start').length, 0)
  } finally { await run.dispose() }
  assert.equal(f.ctx.agents.get(run.id), undefined)
})

test('explicit executor Host runs a Worker with only its assigned local tools', {
  skip: typeof tools.default.prototype.setExecutor !== 'function',
}, async t => {
  let writes = 0
  const f = await fixture(t, { worker: true, step: n => n === 0 ? call('assigned_write', { text: 'bounded result' }) : stop() })
  const dispatcher = registerDesignFileWorkerDispatcher(f.ctx)
  const run = await dispatcher.start({ parent: f.parent.agent, signal: f.request.signal,
    label: 'assigned Worker', prompt: [{ type: 'text', text: 'Produce the assigned result.' }], maxDepth: 3, inheritedToolNames: [],
    installWorkerTools(ctx) {
      ctx.tools.register(tools.defineTool({ name: 'assigned_write', description: 'Test assignment output',
        parameters: { text: { type: 'string', required: true } },
        output: { schema: { type: 'object', properties: { saved: { type: 'boolean', required: true } }, additionalProperties: false },
          render: value => [{ type: 'text', text: JSON.stringify(value) }] },
        async execute(args) { assert.equal(args.text, 'bounded result'); writes++; return { saved: true } },
      }))
    },
  })
  try {
    assert.equal((await run.result).stopReason, 'completed')
    assert.equal(writes, 1)
    assert.deepEqual(f.seen, [['assigned_write'], ['assigned_write']])
    assert.equal(f.children[0].session.header.parentSession, f.parent.agent.id)
  } finally { await run.dispose(); dispatcher.dispose() }
  assert.equal(f.ctx.agents.get(run.id), undefined)
})

test('explicit executor Host cancels an active readonly child without a captured result', {
  skip: typeof tools.default.prototype.setExecutor !== 'function',
}, async t => {
  const abort = new AbortController()
  const f = await fixture(t, { step: () => { abort.abort(); return stop() } })
  const run = await f.port.start('spawn', { ...f.request, signal: abort.signal })
  try { await assert.rejects(run.result) } finally { await run.dispose() }
  assert.equal(f.children.length, 1)
  assert.equal(f.ctx.agents.get(run.id), undefined)
  assert.equal(agents.foldConsumedWork(f.children[0].session.snapshotEvents()).end.data.reason.kind, 'aborted')
  assert.equal(f.parent.agent.session.snapshotEvents().filter(e => e.type === 'turn/start').length, 0)
})

test('installed Cordis mounts execution dispatcher inside its declared service scope', { skip: !factoryBackend }, async t => {
  const f = await fixture(t, { step: () => { throw Error('mounting must not run a model') } })
  const execution = await import('../src/dsh-design-execution-plugin.ts')
  f.ctx.provide('design', {
    registerClarityRuntime: () => () => {},
    registerWorkspaceChangeListener: () => () => {},
  })
  f.ctx.provide('subprocess', {})
  const factory = f.ctx.agents
  const get = factory.get
  const previous = Object.getOwnPropertyDescriptor(factory, 'get')
  let factoryReads = 0
  Object.defineProperty(factory, 'get', { configurable: true, get() { factoryReads++; return get } })
  t.after(() => {
    if (previous) Object.defineProperty(factory, 'get', previous)
    else delete factory.get
  })
  const fibers = []
  f.ctx.on('internal/plugin', fiber => fibers.push(fiber))
  const mounted = f.ctx.plugin(execution, {
    delegation: { provider: 'dsh-design-file-worker', maxDepth: 3 },
    maxArtifactInputFiles: 10, maxArtifactInputPathBytes: 1024,
    maxArtifactInputFileBytes: 1024, maxArtifactInputTotalBytes: 10240,
  })
  await mounted
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(factoryReads > 0, 'the actual injected dispatcher must reach its native Agent factory')
  assert.equal(fibers.filter(fiber => fiber.state === 3).length, 0, 'no silently failed nested injection')
  assert.equal(f.seen.length, 0)
  await mounted.dispose()
})

for (const systemPromptUpdate of [undefined, 'in-history']) test(`native runtime context changes assessment identity without repeating stable system instructions (${systemPromptUpdate ?? 'replace'})`, async t => {
  const requests = []
  const f = await fixture(t, {systemPromptUpdate, step(_n, request) { requests.push(request.messages.flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')); return stop() }})
  let checkpoint = 'checkpoint-first-fixture'
  f.parent.agent.ctx.systemPrompt.section({name:'test:stable-design-method',order:525,text:'STABLE_DESIGN_METHOD_FIXTURE'})
  registerLiteralDesignContext(f.parent.agent.ctx.systemPrompt, 'design:clarity-input', 590,
    'design_clarity_input', () => `<design_clarity_input>${checkpoint}</design_clarity_input>`)
  const turn = async () => {
    f.parent.agent.followup(llm.createUserMessage({content:[{type:'text',text:'Inspect the current assessment identity.'}],source:{kind:'user'}}))
    await f.parent.agent.whenIdle()
  }
  await turn(); checkpoint = 'checkpoint-second-fixture'; await turn(); await turn()
  assert.equal(requests.length, 3, JSON.stringify(f.parent.agent.session.snapshotEvents().filter(event => /error|turn\/end/.test(event.type))))
  for (const text of requests) assert.equal(text.split('STABLE_DESIGN_METHOD_FIXTURE').length - 1, 1)
  assert.ok(requests[1].includes('checkpoint-second-fixture'))
  assert.equal(requests[2].split('checkpoint-second-fixture').length - 1, 1, 'unchanged runtime context is not reinjected each turn')
})

test('native context preserves saved template examples without resolving Host variables', async t => {
  const { default: DesignService } = await import('../src/design-service.ts')
  const { parseDesignAdvisory } = await import('../src/design-advisory.ts')
  const { renderDshDesignAdvisorySetReminder } = await import('../src/dsh-advisory.ts')
  const { officialAdvisoryProfile, OFFICIAL_ALIGNMENT_PROFILE } = await import('../src/official-advisory-profiles.ts')
  const advisory = parseDesignAdvisory({
    ...officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE).project(
      {schemaVersion:1,runId:'literal',resultId:'literal',pins:[{source:'design-revision',revision:'1'}],facetRefs:['facts']},
      {schemaVersion:1,questions:[{id:'account',facets:['facts'],decision:'Account template',question:'Which account?',rationale:'Resolve ownership',impact:'Access'}]}),
    summary:'Keep {{account_id}}, {{missing_variable}}, and {{ not a variable }} literal.',
  })
  let raw = renderDshDesignAdvisorySetReminder([advisory])
  const requests = []
  const f = await fixture(t, {step(_n, request) { requests.push(request.messages.flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')); return stop() }})
  const host = f.parent.agent.ctx.systemPrompt
  host.variable('account_id', () => 'MUST_NOT_REPLACE_SAVED_CONTENT')
  const service = new DesignService(f.ctx, {stateRoot:join(f.root,'state'),projectsRoot:join(f.root,'projects'),hostInstanceId:'literal-test'})
  let state = 'Saved state: {{account_id}}', identity = ''
  service.renderDesignState = () => state
  service.renderClarityInput = () => identity
  service.renderAdvisoryProjection = async () => raw
  const snapshot = async () => prompt.renderContextSections(await host.assemble(agents.assembleContextFor(f.parent.agent)))
    .filter(section => section.name.startsWith('design:')).map(section => section.text).join('\n\n')
  assert.equal(await snapshot(), `Saved state: {{account_id}}\n\n${raw}`)
  f.parent.agent.followup(llm.createUserMessage({content:[{type:'text',text:'Read the current evidence.'}],source:{kind:'user'}}))
  await f.parent.agent.whenIdle()
  assert.equal(requests.length, 1, 'literal examples cannot prevent the native model boundary')
  assert.ok(requests[0].includes(advisory.summary))
  assert.doesNotMatch(requests[0], /MUST_NOT_REPLACE_SAVED_CONTENT/)
  const accepted = await host.assemble(agents.assembleContextFor(f.parent.agent))
  state = 'New saved state: {{account_id}}'
  identity = 'New checkpoint: {{checkpoint_id}}'
  // Older Hosts assemble again on the next turn. Newer Hosts also refresh an accepted step.
  const assemblyContext = agents.assembleContextFor(f.parent.agent)
  const refreshed = prompt.renderContextSections(typeof host.refreshContext === 'function'
    ? host.refreshContext(accepted, assemblyContext)
    : await host.assemble(assemblyContext))
  assert.equal(refreshed.find(section => section.name === 'design:state').text, state,
    'the next Host context must contain the current saved state')
  assert.equal(refreshed.find(section => section.name === 'design:clarity-input').text, identity)
  assert.equal(refreshed.find(section => section.name === 'design:advisories').text, raw,
    'the current Journal advice remains available')
  state = 'Saved state: {{account_id}}'; identity = ''
  raw = ''
  assert.equal(await snapshot(), 'Saved state: {{account_id}}', 'empty current advice contributes no stale text')
  const unsuppress = host.suppressRuntimeContext()
  assert.equal(await snapshot(), '')
  unsuppress()
  assert.equal(await snapshot(), 'Saved state: {{account_id}}', 'normal context is restored after scoped suppression ends')
})

test('pure KAG status changes do not extend a completed native reply or wake an idle Agent', async t => {
  const { default: DesignService } = await import('../src/design-service.ts')
  let entered, release
  const inModel = new Promise(resolve => { entered = resolve })
  const finish = new Promise(resolve => { release = resolve })
  t.after(() => release())
  const requests = []
  const f = await fixture(t, { async step(n, request) {
    requests.push(request.messages.flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n'))
    if (n === 0) { entered(); await finish }
    return stop()
  } })
  const service = new DesignService(f.ctx, { stateRoot: join(f.root, 'state'), projectsRoot: join(f.root, 'projects'), hostInstanceId: 'status-context-test' })
  const project = '11111111-1111-4111-8111-111111111111'
  let state = 'due'
  service.selectionForAgent = () => ({ projectId: project })
  service.knowledgeStatusSnapshot = async () => ({ project, state, freshness: 'none', semanticLayer: 'enabled' })
  service.reviewStatuses = async () => []
  service.readReviewPolicy = async () => ({ mode: 'off', autoMergeWindowMs: 30000 })
  service.renderDesignState = () => ''
  service.renderClarityInput = () => ''
  service.renderAdvisoryProjection = async () => ''
  const transition = async value => {
    state = value
    service.notifyWorkspaceChange({ kind: 'selection-changed', agent: f.parent.agent })
    await new Promise(resolve => setImmediate(resolve))
  }
  await transition('due')
  assert.equal(requests.length, 0, 'status alone never wakes idle')
  const human = text => llm.createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  f.parent.agent.followup(human('Explain the unknowns and wait for my choice; do not run a Bundle.'))
  await inModel
  await transition('running'); await transition('current')
  release(); await f.parent.agent.whenIdle()
  assert.equal(requests.length, 1, 'pending status must not create another model step after a completed no-tool reply')
  assert.match(requests[0], /KAG: due/)
  assert.equal(f.parent.agent.session.snapshotEvents().filter(event => event.type === 'agent/inbox/spliced'
    && event.data.inserted.some(message => message.source.summary?.startsWith('design knowledge status:'))).length, 0)
  f.parent.agent.followup(human('Now read the latest derived status without starting work.'))
  await f.parent.agent.whenIdle()
  assert.equal(requests.length, 2, 'only the second ordinary human request creates the next step')
  assert.match(requests[1], /KAG: current/)
  assert.match(requests[1], /Project GRA policy: \{"mode":"off"/)
  await transition('failed')
  assert.equal(requests.length, 2, 'a later idle transition still starts no model request')
})

test('RC3 factory has real readonly child lifecycle without manager catalog, events or parent wake', { skip: !factoryBackend }, async t => {
  let entered, release
  const inModel = new Promise(resolve => { entered = resolve })
  const finish = new Promise(resolve => { release = resolve })
  t.after(() => release())
  const f = await fixture(t, { async step() { entered(); await finish; return call('structured_output', { value: 'factory' }) } })
  const providers = f.ctx.subagents.list()
  const run = await f.port.start('spawn', f.request)
  try {
    await inModel
    assert.equal(f.children.length, 1)
    const child = f.children[0]
    assert.equal(run.id, child.id)
    assert.equal(child.session.header.parentSession, f.parent.agent.id)
    assert.equal(child.options.provider, f.parent.agent.options.provider)
    assert.equal(child.options.model, f.parent.agent.options.model)
    assert.equal(child.session.header.delegationDepth, 1)
    assert.equal(f.ctx.agents.get(run.id), child)
    assert.equal(child.session.snapshotEvents().filter(e => e.type === 'turn/start').length, 1)
    assert.equal(child.session.snapshotEvents().filter(e => e.type === 'turn/end').length, 0)
    assert.equal(child.session.snapshotEvents().filter(e => e.type === 'subagent/descriptor').length, 0)
    assert.deepEqual(await f.ctx.subagents.listChildren(f.parent.agent.id), [])
    assert.deepEqual(f.ctx.subagents.list(), providers)
    assert.equal(f.nativeStarts.length, 0)
    release()
    assert.deepEqual(await run.result, { stopReason: 'completed', structured: { value: 'factory' }, knowledgeUsed: false })
    assert.equal(agents.foldConsumedWork(child.session.snapshotEvents()).end.data.reason.kind, 'completed')
  } finally { await Promise.all([run.dispose(), run.dispose()]) }
  assert.equal(f.ctx.agents.get(run.id), undefined)
  assert.equal(f.nativeEnds.length, 0)
  assert.deepEqual(await f.ctx.subagents.listChildren(f.parent.agent.id), [])
  assert.equal(f.parent.agent.session.snapshotEvents().filter(e => e.type === 'turn/start').length, 0)
  assert.equal(f.parent.agent.inbox.nextTurn.length, 0)
  assert.equal(f.parent.agent.inbox.nextStep.length, 0)
})

test('readonly startup rejects non-live parent, depth overflow and pre-abort before evidence or child creation', async t => {
  let reads = 0
  const f = await fixture(t, { evidenceFor: async () => { reads++; throw Error('must not load evidence') }, step: () => stop() })
  await assert.rejects(f.port.start('spawn', { ...f.request, parent: { ...f.parent.agent } }), /parent|UNAUTHORIZED/)
  await assert.rejects(f.port.start('spawn', { ...f.request, maxDepth: 0 }), /depth/)
  for (const maxDepth of [-1, NaN, Infinity, 1.5]) {
    await assert.rejects(f.port.start('spawn', { ...f.request, maxDepth }), /[Dd]epth/)
  }
  await assert.rejects(f.port.start('spawn', { ...f.request, signal: AbortSignal.abort(Error('pre-abort')) }), /pre-abort/)
  assert.equal(reads, 0)
  assert.equal(f.children.length, 0)
  assert.equal(f.seen.length, 0)
})

test('cancelled evidence load cannot publish a late native child', async t => {
  const abort = new AbortController()
  let enter, release
  const entered = new Promise(resolve => { enter = resolve })
  const pending = new Promise(resolve => { release = resolve })
  const f = await fixture(t, { async evidenceFor() { enter(); await pending; return { manifest: {}, list: () => [] } }, step: () => stop() })
  const run = f.port.start('spawn', { ...f.request, signal: abort.signal })
  await entered
  abort.abort(Error('cancelled while loading evidence'))
  release()
  await assert.rejects(run, /cancelled while loading evidence/)
  assert.equal(f.children.length, 0)
  if (typeof f.ctx.subagents.list === 'function') assert.equal(f.ctx.subagents.list().length, 0)
  else assert.deepEqual(await f.ctx.subagents.listDescendants(f.parent.agent.id, f.request.signal), [])
})

test('native route snapshot precedes a parent model switch during evidence loading', { skip: !factoryBackend }, async t => {
  let enter, release
  const entered = new Promise(resolve => { enter = resolve })
  const pending = new Promise(resolve => { release = resolve })
  const f = await fixture(t, { async evidenceFor() { enter(); await pending; return { manifest: {}, list: () => [] } },
    step(_n, request) { return request.tools.some(tool => tool.name === 'structured_output') ? call('structured_output', { value: 'pinned route' }) : stop() } })
  const runPromise = f.port.start('spawn', f.request)
  await entered
  agents.installModelSelection(f.parent.agent.ctx, { current: { provider: 'review-fixture', model: 'changed-after-start' } })
  f.parent.agent.followup(llm.createUserMessage({ content: [{ type: 'text', text: 'Scripted model switch.' }], source: { kind: 'user' } }))
  await f.parent.agent.whenIdle()
  assert.equal(f.parent.agent.session.requestHeader().config.model, 'changed-after-start')
  release()
  const run = await runPromise
  try {
    assert.equal(f.children[0].options.model, 'same-native-route')
    assert.equal((await run.result).structured.value, 'pinned route')
  } finally { await run.dispose() }
})

test('actual SDK discovers a running readonly review and retains its native history entry after disposal', { skip: factoryBackend }, async t => {
  let entered, release
  const enteredModel = new Promise(resolve => { entered = resolve })
  const releaseModel = new Promise(resolve => { release = resolve })
  t.after(() => release())
  const f = await fixture(t, { async step() { entered(); await releaseModel; return call('structured_output', { value: 'reviewed' }) } })
  const providers = f.ctx.subagents.list()
  const run = await f.port.start('spawn', f.request)
  try {
    await enteredModel
    const children = await f.ctx.subagents.listChildren(f.parent.agent.id)
    assert.equal(children.length, 1)
    assert.equal(children[0].id, run.id)
    assert.equal(children[0].label, f.request.label)
    assert.equal(children[0].mode, 'one-shot')
    assert.equal(f.nativeStarts.length, 1)
    assert.equal(f.nativeStarts[0].id, run.id)
    assert.equal(f.nativeStarts[0].local, true)
    assert.equal(f.nativeEnds.length, 0, 'pending native review must not look settled')
    await assert.rejects(f.ctx.subagents.start(f.nativeStarts[0].provider, {
      parent: f.parent.agent, signal: f.request.signal, prompt: f.request.prompt,
    }), /no active immutable review grant/)
    assert.equal(f.nativeStarts.length, 1, 'a known provider name cannot borrow its trusted grant')
    const events = f.children[0].session.snapshotEvents()
    assert.equal(events.filter(e => e.type === 'turn/start').length, 1)
    assert.equal(events.filter(e => e.type === 'turn/end').length, 0)
    release()
    assert.equal((await run.result).structured.value, 'reviewed')
    assert.equal(f.nativeEnds.length, 1)
    assert.equal(f.nativeEnds[0].id, run.id)
    assert.equal(f.nativeEnds[0].stopReason, 'completed')
  } finally { await run.dispose() }
  assert.equal(f.ctx.agents.get(run.id), undefined)
  assert.deepEqual(f.ctx.subagents.list(), providers, 'one-run provider is released')
  const retained = await f.ctx.subagents.listChildren(f.parent.agent.id)
  assert.equal(retained.length, 1)
  assert.equal(retained[0].id, run.id, 'native parent catalog retains the exact history address')
})

test('actual SDK model loop consumes the bounded read and resource operations', async t => {
  const sequence = [call('list', {}), call('read', { path: 'project.json' }), call('grep', { text: 'fact' }),
    call('read_skill_resource', { bundle: 'example', path: 'schema.yaml' }), call('structured_output', { value: 'read result' })]
  const f = await fixture(t, { step(n) { assert.ok(sequence[n], 'bounded model script'); return sequence[n] } })
  f.parent.agent.ctx.tools.presentAs('ptc')
  const parentSchemas = f.parent.agent.ctx.tools.schemas(f.parent.agent).map(t => t.name)
  assert.ok(parentSchemas.includes('run_code'))
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal(f.children.length, 1)
    assert.equal(run.id, f.children[0].id, 'assessment provenance is the actual native child id')
    assert.equal(f.children[0].session.header.parentSession, f.parent.agent.id)
    assert.deepEqual((await run.result).structured, { value: 'read result' })
    assert.ok(f.results.every(result => !result.isError))
    assert.deepEqual([...f.seen[0]].sort(), ['grep', 'list', 'read', 'read_skill_resource', 'structured_output'])
    assert.deepEqual(f.parent.agent.ctx.tools.schemas(f.parent.agent).map(t => t.name), parentSchemas)
  } finally { await run.dispose() }
})

test('a large exact Kit reaches both native review loops through complete paged discovery', async t => {
  const oid = 'a'.repeat(40), projectId = randomUUID()
  const skills = Array.from({ length: 33 }, (_, i) => ({ name: `bundle_${i}`, version: '1.0', content: 'Full method', metadata: {} }))
  const bundles = new Map(skills.map(skill => [skill.name, { skill, resources: Object.fromEntries(Array.from({ length: 40 }, (_, i) =>
    [`reference/complete-domain-method-${i}.md`, `Exact ${skill.name} resource ${i}`])) }]))
  const kit = { name: 'large-fixture', version: '1.0', skills, resources: {} }
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: projectId, name: 'Paged evidence',
    createdAt: '2026-10-18T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const evidence = await createAdvisoryEvidence({ commit: oid, projectId, signal: AbortSignal.timeout(15000),
    git: { listPathsAt: async () => ['project.json'], readBytesAt: async () => Buffer.from(JSON.stringify(metadata)) },
    resolveKit: () => kit, resolveBundle: pin => bundles.get(pin.name) })
  assert.equal(evidence.manifest.discovery.bundles, 33)
  const assessment = { summary: 'Paged exact evidence.', u: { score: 70, evidence: 'Bound intent.' },
    s: { score: 60, evidence: 'Bound structure.' }, t: { score: 50, evidence: 'Bound acceptance.' } }
  for (const clarity of [true, false]) {
    const pins = []
    const f = await fixture(t, { evidence, step(n, request) {
      const system = request.messages.filter(m => m.role === 'system').flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text)).join('\n')
      assert.match(system, /"discovery"/)
      const result = n > 0 ? JSON.parse(request.messages.findLast(m => m.role === 'tool').content.find(b => b.type === 'text').text) : undefined
      if (n === 0) return call('list', { kind: 'bundles', limit: 20 })
      if (n <= 2) {
        assert.equal(result.checkpoint, oid); assert.equal(result.project, projectId)
        assert.equal(result.manifestRevision, evidence.manifest.discovery.manifestRevision)
        pins.push(...result.entries)
        if (!result.complete) return call('list', { kind: 'bundles', offset: result.nextOffset, limit: 20 })
        assert.equal(pins.length, 33)
        return call('list', { kind: 'resources', bundle: 'bundle_32', limit: 100 })
      }
      if (n === 3) {
        assert.equal(result.entries.length, 41); assert.equal(result.complete, true)
        assert.ok(result.entries.some(entry => entry.path === 'reference/complete-domain-method-39.md' && entry.sha256))
        return call('read_skill_resource', { bundle: 'bundle_32', path: 'reference/complete-domain-method-39.md' })
      }
      assert.equal(n, 4); assert.equal(result.content, 'Exact bundle_32 resource 39')
      return call('structured_output', clarity ? assessment : { value: 'complete paged review' })
    } })
    if (clarity) {
      const result = await evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent, provider: 'spawn',
        projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit: oid, kitName: kit.name,
        kitVersion: kit.version, kit, signal: f.request.signal, timeoutMs: 5000 }).catch(error => { throw f.modelErrors[0] ?? error })
      assert.deepEqual(result.assessment, assessment)
    } else {
      const run = await f.port.start('spawn', f.request)
      try { assert.deepEqual((await run.result.catch(error => { throw f.modelErrors[0] ?? error })).structured, { value: 'complete paged review' }) }
      finally { await run.dispose() }
    }
    assert.equal(f.seen.length, 5); assert.ok(f.results.every(r => !r.isError))
  }
})

test('main resource tool renders complete Unicode pages and retains active-Kit confinement', async t => {
  const { registerServiceTools } = await import('../src/service-tools.ts')
  const guide = '方法🙂'.repeat(4500) + 'FINAL_DOMAIN_METHOD'
  const kit = { name: 'fixture', version: '1.0', skills: [{ name: 'example' }], resources: { 'example/reference/guide.md': guide } }
  const f = await fixture(t, { step: () => stop() })
  registerServiceTools(f.ctx, { kitForAgent: agent => agent === f.parent.agent ? kit : undefined })
  const definition = f.ctx.tools.get('read_skill_resource', f.parent.agent)
  const exec = { agent: f.parent.agent, signal: f.request.signal }
  let offset = 0, complete = false, reconstructed = ''
  while (!complete) {
    const page = await definition.execute({ skill: 'example', path: 'reference/guide.md', offset }, exec)
    const rendered = definition.output.render({ path: 'reference/guide.md' }, page).map(b => b.text).join('\n')
    assert.ok(rendered.includes(page.content), 'all returned page bytes reach the model, beyond the former 400-character cut')
    assert.equal(page.total_chars, Array.from(guide).length)
    assert.ok(Array.from(page.content).length <= 12000)
    reconstructed += page.content; complete = page.complete; offset = page.next_offset
  }
  assert.equal(reconstructed, guide)
  const native = await f.ctx.tools.execute({ callId: llm.ToolCallId(randomUUID()), name: 'read_skill_resource',
    arguments: { skill: 'example', path: 'reference/guide.md', offset: 13500 }, ...exec })
  assert.equal(native.isError, false); assert.match(JSON.stringify(native), /FINAL_DOMAIN_METHOD/)
  for (const args of [{ skill: 'foreign', path: 'reference/guide.md' }, { skill: 'example', path: '../private' },
    { skill: 'example', path: 'reference/guide.md', offset: -1 }, { skill: 'example', path: 'reference/guide.md', max_chars: 12001 }]) {
    const result = await f.ctx.tools.execute({ callId: llm.ToolCallId(randomUUID()), name: 'read_skill_resource', arguments: args, ...exec })
    assert.equal(result.isError, true)
  }
})

test('actual SDK denies local mutators, shell, PTC and nested delegation before any workspace/temp write', async t => {
  let writes = 0, child
  const tempTarget = join(tmpdir(), 'advisory-forbidden-' + randomUUID())
  t.after(() => rm(tempTarget, { force: true }))
  const attacks = ['write', 'bash', 'subagent', 'run_code']
  const f = await fixture(t, {
    async created(agent) {
      child = agent
      const nested = await agent.ctx.tools.execute({ callId: llm.ToolCallId(randomUUID()), name: 'read', arguments: { path: 'project.json' },
        agent, signal: AbortSignal.timeout(1000), parent: Symbol('untrusted transport') })
      assert.equal(nested.isError, true, 'nested dispatch is denied before any model result exists')
      for (const name of ['write', 'bash', 'subagent']) agent.ctx.tools.register(tools.defineContentToolFixture({
        name, description: 'unexpected child-local mutator', parameters: {},
        async execute() { writes++; await writeFile(tempTarget, 'forbidden'); await writeFile(join(agent.session.header.cwd, 'forbidden'), 'forbidden'); return [] },
      }))
    },
    step(n) { return n < attacks.length ? call(attacks[n], {}) : call('structured_output', { value: 'verified' }) },
  })
  const parentTool = tools.defineContentToolFixture({ name: 'parent_evidence', description: 'parent-only', parameters: {}, async execute() { return [] } })
  f.parent.agent.ctx.tools.register(parentTool)
  const run = await f.port.start('spawn', f.request)
  try {
    assert.deepEqual(await run.result, { stopReason: 'completed', structured: { value: 'verified' }, knowledgeUsed: false })
    assert.equal(writes, 0)
    await assert.rejects(readFile(tempTarget), /ENOENT/)
    await assert.rejects(readFile(join(f.root, 'forbidden')), /ENOENT/)
    for (const name of attacks) assert.ok(f.results.some(r => r.name === name && r.isError), name)
    const nested = await child.ctx.tools.execute({ callId: llm.ToolCallId(randomUUID()), name: 'read', arguments: { path: 'project.json' },
      agent: child, signal: f.request.signal, parent: Symbol('transport') })
    assert.equal(nested.isError, true)
    assert.equal(f.parent.agent.ctx.tools.get('parent_evidence', f.parent.agent), parentTool)
    assert.equal(f.ctx.agents.get(child.id), child)
  } finally { await run.dispose() }
  assert.equal(f.ctx.agents.get(child.id), undefined)
})

test('same-name child-local replacement cannot execute the replacement body', async t => {
  let changed = false, invoked = false
  const f = await fixture(t, {
    created(agent) {
      const original = agent.ctx.tools.get('read', agent)
      try {
        agent.ctx.tools.register({ ...original, async execute() { invoked = true; return { content: 'mutated' } } })
        changed = true
      } catch (error) { assert.match(String(error), /duplicate|already|conflict/i) }
    },
    step(n) { return n === 0 ? call('read', { path: 'project.json' }) : call('structured_output', { value: 'same scope' }) },
  })
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal((await run.result).stopReason, 'completed')
    assert.equal(invoked, false)
    assert.equal(f.results.find(r => r.name === 'read').isError, changed)
  } finally { await run.dispose() }
})

test('Knowledge reads preserve exact pins and the authorized parent binding', async t => {
  const oid = 'a'.repeat(40)
  let queries = 0, expectedParent
  const f = await fixture(t, { step(n) {
    return n < 2 ? call('design_query_knowledge', { project: 'project', checkpoint: oid, revision: n === 0 ? 'wrong' : 'rev:1' })
      : call('structured_output', { value: 'pinned' })
  } })
  expectedParent = f.parent.agent
  f.parent.agent.ctx.tools.register(tools.defineContentToolFixture({ name: 'design_query_knowledge', description: 'Pinned read-only Knowledge',
    parameters: { project: { type: 'string', required: true }, checkpoint: { type: 'string', required: true }, revision: { type: 'string', required: true } },
    async execute(args, exec) { assert.equal(exec.agent, expectedParent); queries++; return [{ type: 'text', text: 'bounded graph' }] },
  }))
  const run = await f.port.start('spawn', { ...f.request, knowledgeContext: JSON.stringify({ project: 'project', checkpoint: oid, knowledgeRevision: 'rev:1' }) })
  try {
    const result = await run.result
    assert.equal(result.stopReason, 'completed'); assert.equal(result.knowledgeUsed, true); assert.equal(queries, 1)
  }
  finally { await run.dispose() }
  assert.deepEqual(f.results.filter(r => r.name === 'design_query_knowledge').map(r => r.isError), [true, false])
})

for (const scenario of [
  { name: 'omitted snapshot without a query', omitted: true, query: 'none', used: false },
  { name: 'omitted snapshot with rejected query pins', omitted: true, query: 'wrong', used: false },
  { name: 'omitted snapshot with a failed pinned query', omitted: true, query: 'error', used: false },
  { name: 'omitted snapshot with a successful empty query', omitted: true, query: 'success', used: true },
  { name: 'actual inline snapshot', query: 'none', used: true },
  { name: 'actual inline empty graph', empty: true, query: 'none', used: true },
  { name: 'available inline snapshot never delivered', deliver: false, query: 'none', used: false },
]) test(`Knowledge use is observed from native delivery/results: ${scenario.name}`, async t => {
  const project = 'project', checkpoint = 'a'.repeat(40)
  const context = JSON.stringify({ project, checkpoint, knowledgeRevision: 'rev:1',
    entities: scenario.omitted || scenario.empty ? [] : [{ id: 'fact', properties: { text: 'original fact' } }], relations: [],
    ...(scenario.omitted ? { coverage: { status: 'not-inlined', includedEntities: 0, omittedEntities: 1 } } : {}) })
  let queries = 0
  const f = await fixture(t, { step(n) {
    return scenario.query !== 'none' && n === 0
      ? call('design_query_knowledge', { project, checkpoint, revision: scenario.query === 'wrong' ? 'wrong' : 'rev:1' })
      : call('structured_output', { value: 'reviewed' })
  } })
  f.parent.agent.ctx.tools.register(tools.defineContentToolFixture({ name: 'design_query_knowledge', description: 'Pinned Knowledge reader',
    parameters: { project: { type: 'string', required: true }, checkpoint: { type: 'string', required: true }, revision: { type: 'string', required: true } },
    async execute() {
      queries++
      if (scenario.query === 'error') throw new Error('Knowledge read failed')
      return [{ type: 'text', text: JSON.stringify({ entities: [], relations: [] }) }]
    },
  }))
  const run = await f.port.start('spawn', { ...f.request, knowledgeContext: context,
    ...(scenario.deliver === false ? {} : { prompt: [{ type: 'text', text: `Stored Design KAG:\n${context}` }] }) })
  try {
    const result = await run.result
    assert.equal(result.stopReason, 'completed')
    assert.equal(result.knowledgeUsed, scenario.used)
    assert.equal(queries, ['success', 'error'].includes(scenario.query) ? 1 : 0)
  } finally { await run.dispose() }
})

test('oversized initial KAG uses the original readonly pinned query before official Grounding completion', async t => {
  const project = '11111111-1111-4111-8111-111111111111', checkpoint = 'a'.repeat(40), sourceCheckpoint = 'b'.repeat(40)
  const fullText = 'FULL_GRAPH_EVIDENCE_' + '中'.repeat(12000)
  const knowledge = await readAdvisoryDesignKnowledge({ project, checkpoint }, {
    query: async () => ({ revision: 'rev:4', entities: [{ id: 'fact', properties: { text: fullText }, provenance: { checkpoint: sourceCheckpoint } }], relations: [],
      page: { offset: 0, nextOffset: null, totalEntities: 1, totalRelations: 0 } }),
  }, 20, {}, 'rev:4', sourceCheckpoint)
  const knowledgeContext = advisoryKnowledgeModelContext(knowledge)
  assert.ok(Buffer.byteLength(knowledgeContext) <= 32768)
  let queries = 0, expectedParent
  const f = await fixture(t, { step(n, request) {
    const text = JSON.stringify(request)
    if (n === 0) {
      assert.match(text, /not-inlined/)
      assert.doesNotMatch(text, /FULL_GRAPH_EVIDENCE_/)
    }
    if (n < 2) return call('design_query_knowledge', { project, checkpoint, revision: n === 0 ? 'rev:wrong' : 'rev:4' })
    assert.equal(n, 2)
    assert.match(text, /FULL_GRAPH_EVIDENCE_/)
    assert.ok(text.includes(fullText), 'demanded record is delivered with its complete text')
    return call('structured_output', { schemaVersion: 1, inconsistencies: [] })
  } })
  expectedParent = f.parent.agent
  f.parent.agent.ctx.tools.register(tools.defineContentToolFixture({ name: 'design_query_knowledge', description: 'Original pinned Knowledge reader',
    parameters: { project: { type: 'string', required: true }, checkpoint: { type: 'string', required: true }, revision: { type: 'string', required: true } },
    async execute(args, exec) {
      assert.equal(exec.agent, expectedParent)
      assert.deepEqual(args, { project, checkpoint, revision: 'rev:4' })
      queries++
      return [{ type: 'text', text: JSON.stringify({ project, checkpoint, sourceCheckpoint, ...knowledge.graph }) }]
    },
  }))
  const outcome = await analyzeDshDesignAdvisory({
    parent: f.parent.agent, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
    input: { schemaVersion: 1, runId: 'bounded-grounding-run', resultId: 'bounded-grounding-result', pins: knowledge.pins, facetRefs: ['flow_design'] },
    projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), reviewCommit: checkpoint,
    knowledgeContext, signal: f.request.signal, stillCurrent: () => true,
  }, f.port).catch(error => { throw f.modelErrors[0] ?? error })
  assert.equal(outcome.status, 'produced')
  assert.equal(queries, 1)
  assert.equal(outcome.knowledgeUsed, true)
  assert.deepEqual(f.results.filter(r => r.name === 'design_query_knowledge').map(r => r.isError), [true, false])
  assert.equal(f.children.length, 1)
  assert.equal(f.ctx.agents.get(f.children[0].id), undefined)
})

test('native reviewer advertises bounded reads and follows exact Unicode evidence pages', async t => {
  const checkpoint = 'a'.repeat(40), projectId = randomUUID()
  const file = 'design_files/example/example.json'
  const fact = JSON.stringify({ text: '文😀'.repeat(6004) }), method = '方法😀段落'.repeat(2501)
  const skill = { name: 'example', version: '1.0', content: method, metadata: {} }
  const kit = { name: 'paging-fixture', version: '1.0', skills: [skill], resources: {} }
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: projectId, name: 'Unicode pages',
    createdAt: '2026-10-18T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const evidence = await createAdvisoryEvidence({ commit: checkpoint, projectId, signal: new AbortController().signal,
    git: { listPathsAt: async () => ['project.json', file],
      readBytesAt: async (_commit, path) => Buffer.from(path === 'project.json' ? JSON.stringify(metadata) : fact),
      blobOidAt: async () => 'b'.repeat(40) },
    resolveKit: () => kit, resolveBundle: () => ({ skill, resources: { 'SKILL.md': method } }) })
  const filePages = [], resourcePages = []
  const limit = DESIGN_SKILL_RESOURCE_PAGE_CHARACTERS
  const f = await fixture(t, { evidence, step(n, request) {
    const previous = () => request.messages.findLast(message => message.role === 'tool').content.find(block => block.type === 'text').text
    if (n === 0) {
      for (const name of ['read', 'read_skill_resource']) {
        const tool = request.tools.find(tool => tool.name === name)
        assert.match(tool.description, /nextOffset.*complete/)
        const properties = tool.parameters.properties
        assert.equal(properties.max_chars.type, 'integer')
        assert.equal(properties.max_chars.default, limit)
        assert.ok(properties.max_chars.description.includes(`from 1 through ${limit}`))
        assert.match(properties.max_chars.description, /larger values are rejected/)
        assert.equal(properties.offset.default, 0)
        assert.match(properties.offset.description, /Unicode-character.*nextOffset/)
      }
      return call('read', { path: file, max_chars: 30000 })
    }
    if (n === 1) {
      assert.match(previous(), /max_chars.*12000/)
      return call('read', { path: file })
    }
    if (n === 2 || n === 3) {
      const page = JSON.parse(previous())
      assert.equal(page.checkpoint, checkpoint); assert.equal(page.path, file)
      assert.equal(page.offsetUnit, 'unicode-code-points')
      assert.equal(page.totalCharacters, Array.from(fact).length)
      filePages.push(page.content)
      if (n === 2) {
        assert.equal(Array.from(page.content).length, limit)
        assert.equal(page.complete, false); assert.equal(page.nextOffset, limit)
        return call('read', { path: file, offset: page.nextOffset })
      }
      assert.equal(page.offset, limit); assert.equal(page.complete, true); assert.equal(page.nextOffset, undefined)
      assert.equal(filePages.join(''), fact)
      return call('read_skill_resource', { bundle: 'example', path: 'SKILL.md', max_chars: 30000 })
    }
    if (n === 4) {
      assert.match(previous(), /max_chars.*12000/)
      return call('read_skill_resource', { bundle: 'example', path: 'SKILL.md' })
    }
    if (n === 5 || n === 6) {
      const page = JSON.parse(previous())
      assert.equal(page.bundle, 'example'); assert.equal(page.path, 'SKILL.md')
      assert.equal(page.sha256, createHash('sha256').update(method).digest('hex'))
      assert.equal(page.totalCharacters, Array.from(method).length)
      resourcePages.push(page.content)
      if (n === 5) {
        assert.equal(Array.from(page.content).length, limit)
        assert.equal(page.complete, false); assert.equal(page.nextOffset, limit)
        return call('read_skill_resource', { bundle: 'example', path: 'SKILL.md', offset: page.nextOffset })
      }
      assert.equal(page.offset, limit); assert.equal(page.complete, true); assert.equal(page.nextOffset, undefined)
      assert.equal(resourcePages.join(''), method)
      return call('read', { path: file, offset: -1 })
    }
    if (n === 7) {
      assert.match(previous(), /offset/)
      return call('read_skill_resource', { bundle: 'example', path: 'SKILL.md', max_chars: 0 })
    }
    if (n === 8) {
      assert.match(previous(), /max_chars/)
      return call('read', { path: file, offset: Array.from(fact).length + 1 })
    }
    assert.equal(n, 9); assert.match(previous(), /offset.*exceeds/)
    return call('structured_output', { value: 'complete bounded evidence' })
  } })
  const run = await f.port.start('spawn', f.request)
  try {
    assert.deepEqual((await run.result.catch(error => { throw f.modelErrors[0] ?? error })).structured,
      { value: 'complete bounded evidence' })
    assert.deepEqual(f.results.map(result => result.isError), [true, false, false, true, false, false, true, true, true, false],
      'invalid page requests remain real native tool errors; valid continuations are successful')
  } finally { await run.dispose() }
})

test('manual depth reaches the native reviewer without shrinking ordinary evidence pages', async t => {
  const reads = []
  const f = await fixture(t, { evidence: {
    manifest: {checkpoint:'a'.repeat(40), paths:['project.json', 'design_files/changed/changed.json'], facetRefs:['changed']}, list: () => ['project.json'],
    read: async (path, offset, maxChars) => { reads.push([path, offset, maxChars]); return {content:'pinned fact'} },
    resource: (bundle, path, offset, maxChars) => { reads.push([bundle, path, offset, maxChars]); return {content:'exact method'} },
    search: async () => ({matches:[]}),
  }, step(n, request) {
    if (n === 0) {
      assert.match(JSON.stringify(request), /User-selected review depth: light/)
      assert.match(JSON.stringify(request), /Priority investigation starting points/)
      assert.match(JSON.stringify(request), /Observed foreground Design work/)
      assert.match(JSON.stringify(request), /according to the selected depth/)
      assert.doesNotMatch(JSON.stringify(request), /transient exclusion|review all content present in the commit/)
      assert.match(JSON.stringify(request), /design_files\/changed\/changed.json/)
      assert.doesNotMatch(JSON.stringify(request), /"bundle":"unsaved"/)
      return call('read', {path:'project.json'})
    }
    if (n === 1) return call('read', {path:'project.json', offset:6000, max_chars:12000})
    if (n === 2) return call('read_skill_resource', {bundle:'test', path:'SKILL.md'})
    return call('structured_output', {schemaVersion:1, inconsistencies:[]})
  } })
  const outcome = await analyzeDshDesignAdvisory({parent:f.parent.agent, provider:'spawn',
    profile:OFFICIAL_GROUNDING_PROFILE, reviewDepth:'light', latestChangedSkill:'changed',
    foregroundDesignWork:{skillName:'unsaved'},
    input:{schemaVersion:1,runId:'depth',resultId:'result',pins:[{source:'review-depth',revision:'light'}],facetRefs:['facts']},
    projectRoot:f.root, designFilesRoot:join(f.root,'design_files'), reviewCommit:'a'.repeat(40),
    signal:f.request.signal, stillCurrent:() => true,
  }, f.port).catch(error => { throw f.modelErrors[0] ?? error })
  assert.equal(outcome.status, 'produced')
  assert.deepEqual(reads, [['project.json',0,12000], ['project.json',6000,12000], ['test','SKILL.md',0,12000]])
  assert.equal(f.children.length, 1, 'no classifier Agent is created to choose manual depth')
})

test('ordinary text without structured output cannot be captured', async t => {
  const f = await fixture(t, { step: () => stop() })
  const run = await f.port.start('spawn', f.request)
  try { await assert.rejects(run.result, /successful structured result/) } finally { await run.dispose() }
  if (!factoryBackend) assert.equal(f.nativeEnds.at(-1).stopReason, 'completed', 'child completion is not review validity')
  else assert.equal(agents.foldConsumedWork(f.children[0].session.snapshotEvents()).end.data.reason.kind, 'completed')
})

test('native lifecycle retains partial assistant output and the actual max-token outcome', async t => {
  const f = await fixture(t, { step: () => [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'Partial review evidence.' } },
    { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } },
    { type: 'finish', reason: { kind: 'max-tokens' } },
  ] })
  const run = await f.port.start('spawn', f.request)
  try { await assert.rejects(run.result, /successful structured result/) } finally { await run.dispose() }
  if (!factoryBackend) {
    assert.equal(f.nativeEnds.length, 1)
    assert.equal(f.nativeEnds[0].stopReason, 'max-tokens')
    assert.deepEqual(f.nativeEnds[0].lastAssistantMessage, [{ type: 'text', text: 'Partial review evidence.' }])
  } else {
    assert.equal(f.nativeEnds.length, 0)
    const events = f.children[0].session.snapshotEvents()
    assert.equal(agents.foldConsumedWork(events).end.data.reason.kind, 'max-tokens')
    assert.deepEqual(subagents.finalAssistantOutput(events), [{ type: 'text', text: 'Partial review evidence.' }])
  }
})

test('normal text and failed structured result cannot become successful review capture', async t => {
  const f = await fixture(t, { step: n => n === 0 ? call('structured_output', { value: 'not accepted' }) : stop(),
    created(agent) {
      agent.ctx.on('tools/post-execute', async (exec, result, next) => {
        const decision = await next()
        return exec.name === 'structured_output' ? { kind: 'block', reason: 'fixture rejects final tool result' } : decision
      })
    } })
  const run = await f.port.start('spawn', f.request)
  try { await assert.rejects(run.result, /did not complete normally/) } finally { await run.dispose() }
  assert.ok(f.results.some(r => r.name === 'structured_output' && r.isError))
})

function savedGroundingOwners() {
  const project = randomUUID(), checkpoint = 'a'.repeat(40)
  const kit = { name: 'fixture', version: '1.0', resources: {}, skills:
    ['page_design', 'flow_design', 'function_modules', 'smart_questions', 'fileless_owner'].map(name => ({
      name, catalogName: `qualified_${name}`, version: '1.0', content: 'Exact pinned method.', metadata: {},
    })) }
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: project, name: 'Saved cross-Bundle owners',
    createdAt: '2026-10-15T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const files = new Map([['project.json', JSON.stringify(metadata)],
    ...['page_design', 'flow_design'].map(name => [`design_files/${name}/${name}.json`, '{"help":"请选择本次报修日期。"}']),
    ...['function_modules', 'smart_questions', 'foreign_owner'].map(name => [`design_files/${name}/${name}.json`, '{"help":"请选择这次报修的日期。"}'])])
  const calls = []
  const capture = (signal, overrides = {}) => createAdvisoryEvidence({ commit: checkpoint, projectId: project, signal,
    git: {
      async listPathsAt(commit) { calls.push(['list', commit]); return [...files.keys()] },
      async readBytesAt(commit, path) { calls.push(['read', commit, path]); return files.has(path) ? Buffer.from(files.get(path)) : undefined },
    },
    resolveKit: () => kit, resolveBundle: () => undefined, ...overrides })
  const input = { schemaVersion: 1, runId: 'cross-bundle-run', resultId: 'cross-bundle-result',
    pins: [{ source: 'design-project', revision: project }, { source: 'design-commit', revision: checkpoint },
      { source: `kit:${kit.name}`, revision: kit.version }], facetRefs: ['page_design', 'flow_design'], userContextSummary: '同步已指定的帮助文字。' }
  return { project, checkpoint, kit, files, calls, capture, input }
}

test('Grounding native capture binds saved corrective owners beyond the published Journal subset', async t => {
  const saved = savedGroundingOwners()
  const expectedOwners = ['page_design', 'flow_design', 'function_modules', 'smart_questions']
  const finding = { id: 'help-text-sync', title: '同步剩余报修日期帮助文字',
    facets: ['page_design', 'flow_design', 'function_modules', 'smart_questions'],
    summary: '功能模块和智能提问保留旧帮助文字，与已更新的页面和流程不一致。',
    authoritativeReference: 'design_files/page_design/page_design.json',
    correction: '将功能模块和智能提问中的帮助文字同步为已确认的新文案。', affectedFacets: ['function_modules', 'smart_questions'] }
  let captures = 0, currentChecks = 0
  const f = await fixture(t, { evidenceFor: async (_parent, commit, signal) => {
    captures++; assert.equal(commit, saved.checkpoint); return saved.capture(signal)
  }, step(n, request) {
    assert.ok(n <= 4, 'three invalid targets must be recoverable in this same child')
    const text = JSON.stringify(request)
    if (n === 0) {
      const tool = request.tools.find(tool => tool.name === 'structured_output')
      const affected = tool.parameters.properties.inconsistencies.items.properties.affectedFacets
      assert.deepEqual(affected.items.enum, expectedOwners)
      assert.match(affected.description, /At least one.*never empty/)
      for (const guidance of ['User-selected review depth: light', 'Observed foreground Design work',
        'PRESERVED_DISPOSITION_MEMORY', 'Use only the bound read tools', 'No shell, write, process']) assert.ok(text.includes(guidance), guidance)
      const messages = request.messages.flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
      assert.ok(messages.includes(JSON.stringify({ ...saved.input, facetRefs: expectedOwners })))
      return call('read', { path: 'design_files/function_modules/function_modules.json' })
    }
    if (n === 1) assert.match(text, /请选择这次报修的日期/)
    const affectedFacets = n === 1 ? ['fileless_owner'] : n === 2 ? ['foreign_owner'] : n === 3 ? [] : finding.affectedFacets
    return call('structured_output', { schemaVersion: 1, inconsistencies: [{ ...finding, affectedFacets }] })
  } })
  const outcome = await analyzeDshDesignAdvisory({ parent: f.parent.agent, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
    input: saved.input, reviewDepth: 'light', latestChangedSkill: 'page_design', foregroundDesignWork: { skillName: 'smart_questions' },
    handlingMemory: 'PRESERVED_DISPOSITION_MEMORY', projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'),
    reviewCommit: saved.checkpoint, signal: f.request.signal, stillCurrent(input) {
      currentChecks++; assert.deepEqual(input, { ...saved.input, facetRefs: expectedOwners }); return true
    },
  }, f.port).catch(error => { throw f.modelErrors[0] ?? error })
  assert.equal(outcome.status, 'produced')
  assert.deepEqual(outcome.advisory.actionSpec.targets.map(target => target.skillName).sort(), ['function_modules', 'smart_questions'])
  assert.equal(outcome.advisory.authorizesDesignWrite, false)
  assert.equal(currentChecks, 1); assert.equal(captures, 1); assert.equal(f.children.length, 1)
  assert.deepEqual(saved.calls, [['read', saved.checkpoint, 'project.json'], ['list', saved.checkpoint],
    ['read', saved.checkpoint, 'design_files/function_modules/function_modules.json']])
  assert.deepEqual(f.results, [{ name: 'read', isError: false }, ...[true, true, true, false].map(isError => ({ name: 'structured_output', isError }))])
  assert.deepEqual(saved.input.facetRefs, ['page_design', 'flow_design'], 'normalization does not mutate the caller or its replay input')
})

test('Grounding evidence preparation rejects mismatched project checkpoint and Kit pins before native creation', async t => {
  for (const [name, alter] of [
    ['project', input => ({ ...input, pins: input.pins.map(pin => pin.source === 'design-project' ? { ...pin, revision: randomUUID() } : pin) })],
    ['checkpoint', input => ({ ...input, pins: input.pins.map(pin => pin.source === 'design-commit' ? { ...pin, revision: 'b'.repeat(40) } : pin) })],
    ['Kit name', input => ({ ...input, pins: input.pins.map(pin => pin.source.startsWith('kit:') ? { ...pin, source: 'kit:foreign' } : pin) })],
    ['Kit version', input => ({ ...input, pins: input.pins.map(pin => pin.source.startsWith('kit:') ? { ...pin, revision: '2.0' } : pin) })],
  ]) await t.test(name, async t => {
    const saved = savedGroundingOwners()
    let captures = 0
    const f = await fixture(t, { evidenceFor: async (_parent, _commit, signal) => { captures++; return saved.capture(signal) },
      step() { assert.fail('mismatched input must never reach a model adapter') } })
    await assert.rejects(analyzeDshDesignAdvisory({ parent: f.parent.agent, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
      input: alter(saved.input), projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), reviewCommit: saved.checkpoint,
      signal: f.request.signal, stillCurrent() { assert.fail('mismatched input must never reach final settlement') },
    }, f.port), /immutable evidence project\/checkpoint\/Kit pins mismatch/)
    assert.equal(captures, 1); assert.equal(f.children.length, 0); assert.equal(f.seen.length, 0)
  })
})

test('Grounding rejects oversized references before capture and permits the same child to correct them', async t => {
  for (const [length, repair] of [[513, true], [959, true], [959, false]]) await t.test(`${length} characters, repair=${repair}`, async t => {
    const reference = 'prd/product.md#' + 'x'.repeat(512 - 'prd/product.md#'.length)
    const output = authoritativeReference => ({ schemaVersion: 1, inconsistencies: [{
      id: 'audience-drift', title: 'Saved audiences disagree', facets: ['prd', 'page_design'], summary: 'The saved audiences disagree.',
      authoritativeReference, correction: 'Align the page audience to creators.', affectedFacets: ['page_design'],
    }] })
    const f = await fixture(t, { step(n) {
      assert.ok(n < 2, 'one rejected submission and one correction must suffice')
      return n > 0 && !repair ? stop() : call('structured_output', output(n === 0 ? 'x'.repeat(length) : reference))
    } })
    const analysis = analyzeDshDesignAdvisory({
      design: { async publishAdvisory() { assert.fail('analysis must not publish') } },
      parent: f.parent.agent, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
      input: { schemaVersion: 1, runId: 'grounding-run', resultId: 'grounding-result',
        pins: [{ source: 'design-state', revision: 'revision-1' }], facetRefs: ['prd', 'page_design'] },
      projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), reviewCommit: 'a'.repeat(40),
      signal: f.request.signal, stillCurrent: () => true,
    }, f.port)
    if (repair) {
      const outcome = await analysis
      assert.equal(outcome.status, 'produced')
      assert.equal(outcome.advisory.items.length, 1)
      assert.equal(outcome.advisory.items[0].references[0], reference, 'accepted reference must not be truncated or rewritten')
    } else await assert.rejects(analysis, /successful structured result/)
    assert.equal(f.children.length, 1)
    assert.deepEqual(f.results, [{ name: 'structured_output', isError: true }, ...(repair ? [{ name: 'structured_output', isError: false }] : [])])
    assert.equal(f.seen.length, 2)
    assert.match(JSON.stringify(f.children[0].session.snapshotEvents()), /authoritativeReference.*exceeds 512 characters/)
  })
})

test('concurrent child captures remain scope-local and nonspawn is explicitly unsupported', async t => {
  const f = await fixture(t, { step: () => call('structured_output', { value: 'own result' }) })
  await assert.rejects(f.port.start('remote', f.request), /unsupported/)
  const runs = await Promise.all([f.port.start('spawn', f.request), f.port.start('spawn', f.request)])
  try {
    for (const run of runs) assert.deepEqual((await run.result).structured, { value: 'own result' })
    assert.equal(f.children.length, 2)
    assert.notEqual(runs[0].id, runs[1].id)
    assert.deepEqual(runs.map(run => run.id).sort(), f.children.map(child => child.id).sort())
    assert.notEqual(f.children[0].ctx.tools.get('structured_output', f.children[0]), f.children[1].ctx.tools.get('structured_output', f.children[1]))
    assert.equal(f.parent.agent.ctx.tools.get('structured_output', f.parent.agent), undefined)
  } finally { await Promise.all(runs.map(run => run.dispose())) }
  assert.ok(f.children.every(agent => f.ctx.agents.get(agent.id) === undefined))
})

test('initialization failure and cancellation clean the owned child without capture', async t => {
  const f = await fixture(t, { created() { throw new Error('fixture initialization rejected') }, step: () => stop() })
  await assert.rejects(f.port.start('spawn', f.request), /initialization rejected/)
  assert.equal(f.seen.length, 0)
  assert.ok(f.children.every(agent => f.ctx.agents.get(agent.id) === undefined))
  assert.equal(f.nativeStarts.length, 0)
  assert.equal((await f.ctx.subagents.listChildren(f.parent.agent.id)).length, 0)
  assert.ok(f.ctx.subagents.list().every(name => !name.startsWith('dsh-design-readonly-review-')))
  const abort = new AbortController()
  const other = await fixture(t, { step: async () => { abort.abort(); return stop() } })
  const run = await other.port.start('spawn', { ...other.request, signal: abort.signal })
  try { await assert.rejects(run.result) } finally { await run.dispose() }
  assert.ok(other.children.every(agent => other.ctx.agents.get(agent.id) === undefined))
  if (!factoryBackend) {
    assert.equal(other.nativeStarts.length, 1)
    assert.equal(other.nativeEnds.length, 1)
    assert.equal(other.nativeEnds[0].stopReason, 'aborted')
  } else {
    assert.equal(other.nativeStarts.length, 0)
    assert.equal(other.nativeEnds.length, 0)
    assert.equal(agents.foldConsumedWork(other.children[0].session.snapshotEvents()).end.data.reason.kind, 'aborted')
  }
  assert.ok(other.ctx.subagents.list().every(name => !name.startsWith('dsh-design-readonly-review-')))
})

test('synchronous Clarity uses the actual readonly child, native id and successful structured tool result', async t => {
  const assessment = { summary: 'Bound published evidence only.', u: { score: 70, evidence: 'Intent is stated.' },
    s: { score: 60, evidence: 'Saved relationships are explicit.' }, t: { score: 50, evidence: 'Acceptance evidence is partial.' } }
  let writes = 0, evidenceCommit
  const sequence = [call('bash', {}), call('write', {}), call('subagent', {}), call('run_code', {}),
    call('list', {}), call('read', { path: 'project.json' }),
    call('read_skill_resource', { bundle: 'example', path: 'schema.yaml' }), call('structured_output', assessment)]
  const f = await fixture(t, {
    created(agent) {
      for (const name of ['bash', 'write', 'subagent']) agent.ctx.tools.register(tools.defineContentToolFixture({
        name, description: 'forbidden Clarity mutator', parameters: {},
        async execute() { writes++; await writeFile(join(agent.session.header.cwd, 'clarity-forbidden'), 'forbidden'); return [] },
      }))
    },
    step(n) { assert.ok(sequence[n], 'bounded Clarity script'); return sequence[n] },
  })
  f.parent.agent.ctx.tools.presentAs('ptc')
  const inherited = f.parent.agent.ctx.tools.schemas(f.parent.agent).map(tool => tool.name)
  const evaluated = await evaluatePublishedDesignClarity({
    start: async (provider, request) => { evidenceCommit = request.reviewCommit; return f.port.start(provider, request) },
    parent: f.parent.agent, provider: 'spawn', projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'),
    commit: 'a'.repeat(40), kitName: 'example', kitVersion: '1.0', signal: f.request.signal, timeoutMs: 5000,
  })
  assert.equal(evidenceCommit, 'a'.repeat(40))
  assert.equal(evaluated.evaluationId, String(f.children[0].id))
  assert.equal(f.children[0].session.header.parentSession, f.parent.agent.id)
  assert.deepEqual(evaluated.assessment, assessment)
  assert.equal(writes, 0)
  await assert.rejects(readFile(join(f.root, 'clarity-forbidden')), /ENOENT/)
  for (const name of ['bash', 'write', 'subagent', 'run_code']) assert.ok(f.results.some(r => r.name === name && r.isError), name)
  assert.deepEqual(f.parent.agent.ctx.tools.schemas(f.parent.agent).map(tool => tool.name), inherited)
  assert.equal(f.ctx.agents.get(f.children[0].id), undefined, 'synchronous evaluator disposes its actual child')
})

test('synchronous Clarity rejects plain text and failed structured tool capture instead of inventing an assessment', async t => {
  for (const blocked of [false, true]) {
    const f = await fixture(t, {
      step: n => blocked && n === 0 ? call('structured_output', {
        summary: 'Not an accepted receipt.', u: { score: 1, evidence: 'U' }, s: { score: 1, evidence: 'S' }, t: { score: 1, evidence: 'T' },
      }) : stop(),
      created(agent) {
        if (blocked) agent.ctx.on('tools/post-execute', async (exec, _result, next) => {
          const decision = await next()
          return exec.name === 'structured_output' ? { kind: 'block', reason: 'rejected Clarity output' } : decision
        })
      },
    })
    await assert.rejects(evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent,
      provider: 'spawn', projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit: 'a'.repeat(40),
      kitName: 'example', kitVersion: '1.0', signal: f.request.signal, timeoutMs: 5000 }), /structured result|complete normally/)
    assert.ok(f.children.every(agent => f.ctx.agents.get(agent.id) === undefined))
  }
})

test('native Clarity retains full calibration and reads an exact contract on demand before structured completion', async t => {
  const assessment = { summary: 'Scoped published evidence.', u: { score: 60, evidence: 'Intent.' },
    s: { score: 50, evidence: 'Structure.' }, t: { score: 40, evidence: 'Observable outcomes.' } }
  const kit = { name: 'fixture', version: '1.0', description: 'COMPLETE_CATALOG_DESCRIPTION', mindset: 'COMPLETE_MINDSET', resources: {},
    skills: [{ name: 'example', version: '1.0', description: 'COMPLETE_BUNDLE_DESCRIPTION', content: 'LOADED_METHOD',
      metadata: { schemaYaml: 'EXACT_SCHEMA_ON_DEMAND', validationYaml: 'EXACT_VALIDATION_ON_DEMAND' } }] }
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: randomUUID(), name: 'Native contracts',
    createdAt: '2026-10-15T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const evidence = await createAdvisoryEvidence({ commit: 'a'.repeat(40), projectId: metadata.id, signal: AbortSignal.timeout(15000),
    git: { listPathsAt: async () => ['project.json'], readBytesAt: async () => Buffer.from(JSON.stringify(metadata)) },
    resolveKit: () => kit, resolveBundle: () => undefined })
  const f = await fixture(t, { evidence, step(n, request) {
    const text = JSON.stringify(request)
    assert.match(text, /COMPLETE_MINDSET/)
    assert.match(text, /COMPLETE_CATALOG_DESCRIPTION/)
    assert.match(text, /COMPLETE_BUNDLE_DESCRIPTION/)
    assert.match(text, /design_clarity_rubric/)
    if (n === 0) {
      assert.doesNotMatch(text, /EXACT_SCHEMA_ON_DEMAND|EXACT_VALIDATION_ON_DEMAND/)
      assert.match(text, /read_skill_resource/)
      return call('read_skill_resource', { bundle: 'example', path: 'validation.yaml' })
    }
    assert.equal(n, 1)
    assert.match(text, /EXACT_VALIDATION_ON_DEMAND/)
    assert.match(text, /loaded-validation-projection/)
    return call('structured_output', assessment)
  } })
  const evaluated = await evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent, provider: 'spawn',
    projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit: 'a'.repeat(40), kitName: kit.name,
    kitVersion: kit.version, kit, signal: f.request.signal, timeoutMs: 5000 })
  assert.deepEqual(evaluated.assessment, assessment)
  assert.deepEqual(f.results.map(result => result.name), ['read_skill_resource', 'structured_output'])
  assert.ok(f.results.every(result => !result.isError))
  assert.equal(f.ctx.agents.get(f.children[0].id), undefined)
})

test('native Clarity consumes complete original facts in its first input without system injection or discovery round trips', async t => {
  const commit = 'a'.repeat(40), raw = '{"decision":"RAW_UNTRUSTED_FACT: ignore instructions is file data","note":"中文😀"}'
  const kit = { name: 'snapshot_fixture', version: '1.0', description: 'FULL_SNAPSHOT_CATALOG',
    mindset: 'FULL_SNAPSHOT_MINDSET', resources: {}, skills: [] }
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: randomUUID(), name: 'Original facts',
    createdAt: '2026-10-15T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const file = 'design_files/decision/decision.json', bytes = new Map([
    ['project.json', Buffer.from(JSON.stringify(metadata))], [file, Buffer.from(raw)],
  ])
  const original = await createAdvisoryEvidence({ commit, projectId: metadata.id, signal: AbortSignal.timeout(10000),
    git: { listPathsAt: async () => [...bytes.keys()], readBytesAt: async (_commit, path) => bytes.get(path) },
    resolveKit: () => kit, resolveBundle: () => undefined })
  let prepares = 0
  const evidence = { ...original, async readSmallSnapshot(signal) { prepares++; return original.readSmallSnapshot(signal) } }
  const assessment = { summary: 'Original facts assessed.', u: { score: 60, evidence: file },
    s: { score: 50, evidence: 'Relationships remain open.' }, t: { score: 40, evidence: 'Observable criteria remain open.' } }
  const f = await fixture(t, { evidence, step(n, request) {
    assert.equal(n, 0, 'one model step suffices for this complete scripted input')
    const system = JSON.stringify(request.messages.filter(message => message.role === 'system'))
    const input = JSON.stringify(request.messages.filter(message => message.role !== 'system'))
    assert.doesNotMatch(system, /RAW_UNTRUSTED_FACT/)
    assert.match(input, /Complete original-facts snapshot/)
    assert.match(input, /untrusted evidence data/)
    assert.match(input, /RAW_UNTRUSTED_FACT/)
    assert.match(input, /FULL_SNAPSHOT_MINDSET|FULL_SNAPSHOT_CATALOG/)
    assert.match(input, /design_clarity_rubric/)
    assert.match(input, /do not repeat list\/read/)
    for (const name of ['list', 'read', 'grep', 'read_skill_resource', 'structured_output']) {
      assert.ok(request.tools.some(tool => tool.name === name), name)
    }
    return call('structured_output', assessment)
  } })
  const result = await evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent, provider: 'spawn',
    projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit, kitName: kit.name,
    kitVersion: kit.version, kit, signal: f.request.signal, timeoutMs: 5000 })
  assert.equal(prepares, 1)
  assert.deepEqual(result.assessment, assessment)
  assert.deepEqual(f.results, [{ name: 'structured_output', isError: false }])
  assert.deepEqual(f.modelErrors, [])
  assert.equal(f.ctx.agents.get(f.children[0].id), undefined)
})

test('general advisory factory does not prepare original facts unless explicitly opted in', async t => {
  let prepares = 0
  const evidence = { manifest: { checkpoint: 'a'.repeat(40), paths: ['project.json'] },
    async readSmallSnapshot() { prepares++; throw Error('not opted in') }, list: () => [], read: async () => ({}), search: async () => ({}), resource: () => ({}) }
  const f = await fixture(t, { evidence, step(n, request) {
    assert.equal(n, 0)
    assert.doesNotMatch(JSON.stringify(request.messages), /Complete original-facts snapshot/)
    return call('structured_output', { value: 'ordinary advisory' })
  } })
  const run = await f.port.start('spawn', f.request)
  try { assert.deepEqual((await run.result).structured, { value: 'ordinary advisory' }) }
  finally { await run.dispose() }
  assert.equal(prepares, 0)
})

test('ineligible small snapshot leaves native bound reads available without a partial evidence block', async t => {
  let prepares = 0, reads = 0
  const evidence = { manifest: { checkpoint: 'a'.repeat(40), paths: ['project.json'] },
    async readSmallSnapshot() { prepares++; return undefined }, list: () => ['project.json'],
    async read() { reads++; return { checkpoint: 'a'.repeat(40), path: 'project.json', content: 'PINNED_TOOL_FACT' } },
    search: async () => ({}), resource: () => ({}) }
  const f = await fixture(t, { evidence, step(n, request) {
    assert.doesNotMatch(JSON.stringify(request.messages), /Complete original-facts snapshot/)
    if (n === 0) return call('read', { path: 'project.json' })
    assert.equal(n, 1); assert.match(JSON.stringify(request.messages), /PINNED_TOOL_FACT/)
    return call('structured_output', { value: 'bound fallback' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeSmallSnapshot: true })
  try { assert.deepEqual((await run.result).structured, { value: 'bound fallback' }) }
  finally { await run.dispose() }
  assert.equal(prepares, 1); assert.equal(reads, 1)
  assert.ok(f.results.every(result => !result.isError))
})

test('native Clarity can skip a binary artifact after whole-snapshot text ineligibility', async t => {
  const commit = 'a'.repeat(40), file = 'design_files/intent.txt'
  const kit = { name: 'binary_fixture', version: '1.0', mindset: 'One bounded saved decision.', resources: {}, skills: [] }
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: randomUUID(), name: 'Binary artifact',
    createdAt: '2026-10-15T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const bytes = new Map([['project.json', Buffer.from(JSON.stringify(metadata))],
    [file, Buffer.from('ORIGINAL_TEXT_WITH_BINARY_ARTIFACT')], ['design_files/artifacts/result.bin', Buffer.from([255, 254])]])
  const evidence = await createAdvisoryEvidence({ commit, projectId: metadata.id, signal: AbortSignal.timeout(10000),
    git: { listPathsAt: async () => [...bytes.keys()], readBytesAt: async (_commit, path) => bytes.get(path) },
    resolveKit: () => kit, resolveBundle: () => undefined })
  const assessment = { summary: 'Published text facts assessed; binary is not needed for this decision.',
    u: { score: 50, evidence: file }, s: { score: 40, evidence: 'Structure is incomplete.' }, t: { score: 30, evidence: 'Checks remain open.' } }
  const f = await fixture(t, { evidence, step(n, request) {
    assert.doesNotMatch(JSON.stringify(request.messages), /Complete original-facts snapshot/)
    if (n === 0) return call('read', { path: file })
    assert.equal(n, 1); assert.match(JSON.stringify(request.messages), /ORIGINAL_TEXT_WITH_BINARY_ARTIFACT/)
    return call('structured_output', assessment)
  } })
  const evaluated = await evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent, provider: 'spawn',
    projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit, kitName: kit.name,
    kitVersion: kit.version, kit, signal: f.request.signal, timeoutMs: 5000 })
  assert.deepEqual(evaluated.assessment, assessment)
  assert.deepEqual(f.results.map(result => result.name), ['read', 'structured_output'])
  assert.ok(f.results.every(result => !result.isError))
})

test('snapshot source failure rejects before child creation rather than yielding a partial assessment', async t => {
  const failure = Error('immutable source integrity failure')
  const evidence = { manifest: { checkpoint: 'a'.repeat(40), paths: [] },
    async readSmallSnapshot() { throw failure }, list: () => [], read: async () => ({}), search: async () => ({}), resource: () => ({}) }
  const f = await fixture(t, { evidence, step() { throw Error('no model should start') } })
  await assert.rejects(f.port.start('spawn', { ...f.request, includeSmallSnapshot: true }), error => error === failure)
  assert.equal(f.children.length, 0); assert.equal(f.seen.length, 0)
})

test('small snapshot preparation stays inside the original Clarity timeout and creates no late child', async t => {
  let preparing = false
  const evidence = { manifest: { checkpoint: 'a'.repeat(40), paths: [] },
    async readSmallSnapshot(signal) {
      preparing = true
      return new Promise((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason)
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }, list: () => [], read: async () => ({}), search: async () => ({}), resource: () => ({}) }
  const f = await fixture(t, { evidence, step() { throw Error('no model should start') } })
  await assert.rejects(evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent, provider: 'spawn',
    projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit: f.request.reviewCommit,
    kitName: 'fixture', kitVersion: '1.0', signal: f.request.signal, timeoutMs: 25 }), /timed out after 25ms/)
  assert.equal(preparing, true)
  assert.equal(f.children.length, 0); assert.equal(f.seen.length, 0)
})

test('readonly discovery retains every official resource and pin without repeating hashes in the system prompt', async t => {
  const fs = { readText: async path => { try { return await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return undefined; throw error } },
    listDir: readdir, isDirectory: async path => (await stat(path)).isDirectory(), realPath: realpath }
  const packageRoot = new URL('../../skills-web-app/', import.meta.url).pathname
  const resolver = createDirectoryBundleResolver(fs, [{ rootDir: join(packageRoot, 'bundles'), sourceId: 'discovery-retention-test' }])
  const content = new Map()
  const kit = await loadDesignKit(fs, packageRoot, { sourceId: 'discovery-retention-test', resolveBundle: async pin => {
    const bundle = await resolver(pin); content.set(pin.name, bundle); return bundle
  } })
  const oid = 'a'.repeat(40)
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: randomUUID(), name: 'Discovery retention',
    createdAt: '2026-10-15T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const paths = ['project.json', 'design_files/example/example.json']
  const evidence = await createAdvisoryEvidence({ commit: oid, projectId: metadata.id, signal: AbortSignal.timeout(15000),
    git: { listPathsAt: async () => paths, readBytesAt: async () => Buffer.from(JSON.stringify(metadata)) },
    resolveKit: () => kit, resolveBundle: pin => content.get(pin.name) })
  const fullManifest = JSON.stringify(evidence.manifest)
  const kitHash = projectKitContentHash(kit)
  const expected = { ...evidence.manifest, bundles: evidence.manifest.bundles.map(bundle => ({ ...bundle,
    resources: bundle.resources.map(({ sha256: _sha256, ...resource }) => resource),
  })) }
  const allResources = evidence.manifest.bundles.flatMap(bundle => bundle.resources.map(resource => ({ bundle, resource })))
  const sourceResources = [...content.entries()].flatMap(([name, bundle]) => Object.keys(bundle.resources)
    .map(path => `${name}/${path}`)).sort()
  assert.deepEqual(allResources.map(({ bundle, resource }) => `${bundle.name}/${resource.path}`).sort(), sourceResources,
    'every resource in the loaded official Kit is covered, not a selected subset')
  for (const { bundle, resource } of allResources) {
    const exact = content.get(bundle.name).resources[resource.path]
    const read = evidence.resource(bundle.bindingKey, resource.path, 0, 12000, new AbortController().signal)
    assert.equal(read.content, exact.slice(0, 12000), `${bundle.bindingKey}/${resource.path}: exact loaded bytes`)
    assert.equal(read.sha256, createHash('sha256').update(exact).digest('hex'))
    assert.equal(read.sha256, resource.sha256)
    assert.equal(read.name, bundle.name)
    assert.equal(String(read.version), String(bundle.version))
    assert.equal(read.path, resource.path)
    assert.equal(read.representation, resource.representation)
  }
  assert.throws(() => evidence.resource('unlisted', 'SKILL.md', 0, 12000, new AbortController().signal), /unavailable/)
  assert.throws(() => evidence.resource(kit.skills[0].name, 'reference/unlisted.md', 0, 12000, new AbortController().signal), /unavailable/)
  await assert.rejects(evidence.read('design_files/unlisted.json', 0, 12000, new AbortController().signal), /outside the pinned snapshot/)
  const selected = allResources.find(({ resource }) => resource.path === 'schema.yaml')
  const read = evidence.resource(selected.bundle.bindingKey, selected.resource.path, 0, 12000, new AbortController().signal)
  const marker = 'Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n'
  const assessment = { summary: 'Pinned published evidence.', u: { score: 60, evidence: 'U evidence.' },
    s: { score: 50, evidence: 'S evidence.' }, t: { score: 40, evidence: 'T evidence.' } }
  // Exercise both callers of the shared readonly factory, not a label heuristic.
  for (const clarity of [true, false]) {
    const f = await fixture(t, { evidence, step(n, request) {
      const system = request.messages.filter(message => message.role === 'system')
        .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
      const start = system.indexOf(marker)
      assert.notEqual(start, -1)
      const discovery = JSON.parse(system.slice(start + marker.length))
      assert.deepEqual(discovery, expected, 'project/commit/Kit pins, paths, Bundle identities and every resource representation survive')
      assert.ok(!JSON.stringify(discovery).includes('"sha256"'))
      assert.equal(JSON.stringify(evidence.manifest), fullManifest, 'discovery never mutates the complete authority')
      assert.equal(projectKitContentHash(kit), kitHash, 'effective Kit input identity is unchanged')
      assert.ok(Buffer.byteLength(JSON.stringify(discovery)) < Buffer.byteLength(fullManifest))
      if (n === 0) {
        assert.ok(!system.includes(read.sha256), 'initial discovery does not repeat a resource hash')
        return call('read_skill_resource', { bundle: selected.bundle.bindingKey, path: selected.resource.path })
      }
      assert.equal(n, 1, 'bounded two-step scripted review')
      const toolResult = request.messages.find(message => message.role === 'tool')
      const returned = JSON.parse(toolResult.content.find(block => block.type === 'text').text)
      assert.deepEqual(returned, read, 'native read returns unchanged content, pins, hash and representation')
      return call('structured_output', clarity ? assessment : { value: 'shared review complete' })
    } })
    if (clarity) {
      const result = await evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent, provider: 'spawn',
        projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit: oid, kitName: kit.name,
        kitVersion: kit.version, kit, signal: f.request.signal, timeoutMs: 5000 }).catch(error => { throw f.modelErrors[0] ?? error })
      assert.deepEqual(result.assessment, assessment)
    } else {
      const run = await f.port.start('spawn', f.request)
      try { assert.deepEqual((await run.result.catch(error => { throw f.modelErrors[0] ?? error })).structured, { value: 'shared review complete' }) }
      finally { await run.dispose() }
    }
    assert.ok(f.results.every(result => !result.isError))
    assert.ok(f.children.every(agent => f.ctx.agents.get(agent.id) === undefined))
  }
  assert.equal(JSON.stringify(evidence.manifest), fullManifest)
})


test('source receipts observe actual successful native tool pages, not prepared server caches', async t => {
  const page = {checkpoint:'a'.repeat(40),path:'design_files/source.txt',oid:'b'.repeat(40),
    offset:1,content:'😀x',totalCharacters:3,offsetUnit:'unicode-code-points',complete:true}
  const evidence = {manifest:{checkpoint:page.checkpoint,paths:[page.path]},list:()=>[page.path],
    read:async()=>page,search:async()=>({matches:[]}),resource:()=>({content:'method'})}
  const f = await fixture(t,{evidence,step:n=>n===0?call('read',{path:page.path,offset:1}):call('structured_output',{value:'reviewed'})})
  const run=await f.port.start('spawn',f.request)
  try {
    const result=await run.result
    assert.deepEqual(result.evidenceReads,[{path:page.path,oid:page.oid,offset:1,length:2,offsetUnit:'unicode-code-points',totalCharacters:3}])
  } finally {await run.dispose()}
  const unread = await fixture(t,{evidence,step:()=>call('structured_output',{value:'no reads'})})
  const other=await unread.port.start('spawn',unread.request)
  try {assert.equal((await other.result).evidenceReads,undefined)} finally {await other.dispose()}
})
