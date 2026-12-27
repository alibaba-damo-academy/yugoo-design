/** Actual installed factory/tools/loop, scripted LLM; not live-model or GUI acceptance. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, writeFile, readFile, readdir, stat, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadDshTestRuntime, sessionPlugin, installNativeTools } from './dsh-asar-test-loader.mjs'

assert.ok(Boolean(process.env.DSH_TEST_WEB_ANCHOR) !== Boolean(process.env.DSH_TEST_ASAR), 'exactly one explicit installed Host graph is required')
const runtime = loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
const { Context, Service } = await import('@deepseek-ai/cordis')
const { createDshAdvisoryAgent, dshAdvisoryBackend } = await import('../src/dsh-advisory-agent.ts')
const { registerKnowledgeQueryTool } = await import('../src/dsh-knowledge-query-tool.ts')
const { registerDesignFileWorkerDispatcher } = await import('../src/dsh-file-worker-agent.ts')
const { analyzeDshDesignAdvisory, dshAdvisoryReviewMethod } = await import('../src/dsh-advisory-runner.ts')
const { OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE } = await import('../src/official-advisory-profiles.ts')
const { knowledgeReviewSchema } = await import('../src/design-knowledge-review.ts')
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

const textOutput = { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] }

async function parentToolNames(agent) {
  if (typeof agent.ctx.tools.presentAs === 'function') return agent.ctx.tools.schemas(agent).map(tool => tool.name)
  const { tools } = await agent.ctx.systemPrompt.assemble({ scope: agent })
  return tools.map(tool => tool.name)
}

async function useParentPtc(agent) {
  if (typeof agent.ctx.tools.presentAs === 'function') return agent.ctx.tools.presentAs('ptc')
  // Exercise the installed PTC executor's model surface. No program may run in this parent.
  class IdleProgramRuntime extends Service {
    language = 'typescript'
    constructor(ctx) { super(ctx, 'ptcRuntime') }
    async run() { assert.fail('the readonly child must not run parent programs') }
  }
  await agent.ctx.plugin(IdleProgramRuntime)
  if (typeof agent.ctx.tools.setRoot === 'function') return agent.ctx.plugin(await import('@deepseek-ai/dsh-tool-registry-ptc'))
  const { PtcExecutor } = await import('@deepseek-ai/dsh-tool-executor-ptc')
  agent.ctx.tools.setExecutor(new PtcExecutor(agent.ctx))
}

async function executeTool(agent, signal, name, args) {
  const registry = agent.ctx.tools
  const id = llm.ToolCallId(randomUUID())
  if (typeof registry.presentAs === 'function') return registry.execute({ agent, signal, callId: id, name, arguments: args })
  const { results } = await registry.execute({ agent, signal, calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }] })
  assert.deepEqual(results.map(entry => entry.callId), [id])
  return results[0].result
}

async function assertNestedReadDenied(agent, signal) {
  const input = { agent, signal, callId: llm.ToolCallId(randomUUID()), name: 'read',
    arguments: { path: 'project.json' }, parent: Symbol('untrusted transport') }
  if (typeof agent.ctx.tools.presentAs === 'function') {
    assert.equal((await agent.ctx.tools.execute(input)).isError, true)
    return
  }
  // A root batch has no parent token. Use the same invocation pipeline as PTC subcalls.
  const { ToolExecutionPipeline } = await import('@deepseek-ai/dsh-tools/pipeline')
  const pipeline = new ToolExecutionPipeline(agent.ctx, agent.ctx.tools.selectRoot?.(agent))
  const prepared = await pipeline.prepare(input)
  assert.notEqual(prepared.kind, 'dispatch', 'nested dispatch must be denied before the read')
  const result = await pipeline.complete(prepared.exec, prepared)
  assert.equal(result.isError, true)
  assert.match(result.error.message, /immutable read capability/)
}

async function assertNoManagedReview(f) {
  if (typeof f.ctx.subagents.list === 'function') {
    assert.deepEqual(await f.ctx.subagents.listChildren(f.parent.agent.id), [])
    assert.ok(f.ctx.subagents.list().every(name => !name.startsWith('dsh-design-readonly-review-')))
  } else {
    assert.deepEqual(await f.ctx.subagents.listDescendants(f.parent.agent.id, f.request.signal), [])
    assert.deepEqual(f.providerChanges, [])
  }
}

async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'advisory-sdk-')); t.after(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context(); t.after(() => ctx.fiber.dispose())
  for (const [plugin, config] of [[llm.default], [await sessionPlugin(ctx, sessions)], [prompt.default, { persona: 'review isolation test' }],
    [tools.default], [projections.default], [query.default], [agents.default], [loop.default, { agents: [] }]]) await ctx.plugin(plugin, config)
  await installNativeTools(ctx)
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
  // RC3 exposes provider lifecycle events instead of a provider list. Catch even transient registration.
  const providerChanges = []
  ctx.on('subagent/provider-added', provider => { providerChanges.push(provider.name) })
  ctx.on('subagent/provider-removed', name => { providerChanges.push(name) })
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
  return { ctx, root, parent, port, request, seen, results, children, modelErrors, nativeStarts, nativeEnds, providerChanges }
}

test('a review child can page only the frozen human input bound to that run', { skip: !factoryBackend }, async t => {
  const { recentHumanEvidence } = await import('../src/dsh-advisory-context.ts')
  const text = '😀'.repeat(6100) + 'No inspection.' + 'y'.repeat(6500)
  const events = [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } }]
  const { readEarlierContext } = recentHumanEvidence({ session: { events } })
  events[0].data.content[0].text = 'Another request'
  let recalled = ''
  const f = await fixture(t, { step(n, request) {
    assert.ok(request.tools.some(tool => tool.name === 'read_design_context'))
    if (!n) return call('read_design_context', {})
    const result = request.messages.filter(m => m.role === 'tool').at(-1)
    const page = JSON.parse(result.content[0].text)
    recalled += page.content
    if (!page.complete) return call('read_design_context', { offset: page.nextOffset })
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, readEarlierContext })
  try {
    assert.equal((await run.result).structured.value, 'checked')
    assert.equal(recalled, JSON.stringify([text]))
  } finally { await run.dispose() }
})

test('review grep groups adjacent hits independently of completeness and preserves the entire response', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/page_design/pages/detail.html'
  const hit = (line, file = path) => ({ path: file, line, offset: line * 4, text: '🔎命中', pointer: '/title' })
  const matches = [hit(1), hit(2), hit(3), hit(4, 'other'), hit(5), hit(6)]
  const full = { checkpoint, matches, truncated: false, count: 6 }
  const cases = [full, { ...full, truncated: true }, { ...full, checkpoint: 'b'.repeat(40) },
    { ...full, matches: [hit(1, 'x'), hit(2, 'x')] }, { ...full, matches: [hit(1), hit(2, 'other'), hit(3)] }]
  const original = structuredClone(cases)
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    search: async text => cases[Number(text)] }
  const f = await fixture(t, { evidence, step(n, request) {
    const grep = request.tools.find(tool => tool.name === 'grep')
    assert.match(grep.description, /following/)
    assert.doesNotMatch(grep.description, /fieldIdContext|disabledAssignments|earlyReturns/)
    if (n) {
      const body = request.messages.filter(m => m.role === 'tool').at(-1).content[0].text
      const page = JSON.parse(body)
      if (n === 1 || n === 2) {
        assert.ok(Buffer.byteLength(body) < Buffer.byteLength(JSON.stringify(full)))
        assert.deepEqual(page.matchesByFile.map(group => group.path), [path, 'other', path])
        const { matchesByFile, ...meta } = page
        assert.deepEqual({ ...meta, matches: matchesByFile.flatMap(group =>
          group.matches.map(m => ({ path: group.path, ...m }))) }, cases[n - 1])
      } else assert.deepEqual(page, cases[n - 1])
    }
    return n < cases.length ? call('grep', { text: String(n) }) : call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal((await run.result).structured.value, 'checked')
    assert.deepEqual(cases, original)
  } finally { await run.dispose() }
})

test('read reuses complete visible field excerpts and preserves the evidence receipt', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/page_design/example.html'
  const prefix = '🍋\n', field = '🟩ab\n'.repeat(130), source = Array.from(prefix + field + 'z'.repeat(200))
  const oid = createHash('sha1').update('blob ' + Buffer.byteLength(source.join('')) + '\0').update(source.join('')).digest('hex')
  const args = [{ offset: 20, max_chars: 220 }, { offset: 240, max_chars: 220 },
    { offset: 115, max_chars: 350 }, { offset: 475, max_chars: 90 }, { offset: 240 }, { offset: 20, max_chars: 4 }]
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    search: async () => ({ checkpoint, truncated: false, matches: [{ path, fieldIdContext: { offset: 2, line: 2, text: field } }] }),
    read: async (_, offset, limit) => {
      const end = Math.min(source.length, offset + limit)
      return { checkpoint, oid, path, offset, offsetUnit: 'unicode-code-points', totalCharacters: source.length,
        complete: end === source.length, ...(end < source.length ? { nextOffset: end } : {}), content: source.slice(offset, end).join('') }
    } }
  const f = await fixture(t, { evidence, step(n, request) {
    if (n === 0) {
      assert.match(request.tools.find(tool => tool.name === 'grep').description, /fieldIdContext.*disabledAssignments.*earlyReturns/)
      return call('grep', { text: 'field' })
    }
    if (n >= 2) {
      const tools = request.messages.filter(message => message.role === 'tool')
      const page = JSON.parse(tools.at(-1).content[0].text), { offset, max_chars } = args[n - 2]
      const text = source.slice(offset, offset + (max_chars ?? source.length)).join('')
      if (n <= 3) {
        assert.equal(page.content, undefined)
        assert.ok(page.contentIn.includes(tools[0].toolCallId))
        assert.ok(page.contentIn.includes("Visible file range [2,522)"))
        const range = /fieldIdContext\[(\d+):(\d+)\]/.exec(page.contentIn)
        assert.ok(range)
        const original = JSON.parse(tools[0].content[0].text).matches[0].fieldIdContext.text
        assert.equal(Array.from(original).slice(Number(range[1]), Number(range[2])).join(''), text)
      } else assert.equal(page.content, text)
    }
    return n <= args.length ? call('read', { path, ...args[n - 1] }) : call('structured_output', { value: 'verified' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true })
  try {
    const out = await run.result
    assert.equal(out.structured.value, 'verified')
    assert.deepEqual(out.evidenceReads.map(r => [r.path, r.oid, r.offset, r.length]),
      args.map(({ offset, max_chars }) => [path, oid, offset, Math.min(max_chars ?? source.length, source.length - offset)]))
  } finally { await run.dispose() }
})

test('pinned and ordinary search excerpts both reuse only visible text within a page and preserve recovery', async t => {
  const path = 'design_files/current/form-2.html'
  const prefix = '<label for="code">Approval code</label>\n<input id="code">\n<small>Optional</small>\n<script>\n'
  const field = 'const c = document.getElementById("code");\n' + '/*🟩原文*/'.repeat(45) + '\nif (!valid) return;'
  const html = prefix + field + '\n</script>\n<footer>😀</footer>' + ' '.repeat(800)
  const saved = startingEvidenceFixture({
    'design_files/current/current.json': JSON.stringify({ labels: ['Approval code'], form: 'current/form-2.html' }),
    [path]: html,
  })
  for (const mode of ['pinned', 'grep', 'clipped', 'wide']) {
    const offset = prefix.length - 9, max_chars = mode === 'wide' ? 1000 : Array.from(field).length + 20
    const expected = Array.from(html).slice(offset, offset + max_chars).join('')
    const pinned = mode !== 'grep'
    const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal),
      created(agent) {
        if (mode !== 'clipped') return
        agent.ctx.on('agent/request', (req, next) => {
          if (req.agent === agent && req.step === 2) {
            const old = agent.session.snapshotEvents().find(e => e.type === 'user/message' &&
              e.data.content.some(b => b.text?.startsWith('Pinned literal search')))
            agent.session.append('user/message', { ...old.data, content: [{ type: 'text', text: 'clipped' }] },
              { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
          }
          return next()
        })
      },
      step(n, req) {
        if (mode === 'clipped') {
          if (!n) return call('list', {})
          if (n === 1) return call('read', { path, offset, max_chars })
          const raw = JSON.parse(req.messages.findLast(m => m.role === 'tool').content[0].text)
          assert.equal(raw.content, expected)
          return call('structured_output', { value: 'restored' })
        }
        if (!pinned && n === 0) return call('grep', { text: 'Approval code' })
        const i = pinned ? n : n - 1
        if (i > 0) {
          const page = JSON.parse(req.messages.findLast(m => m.role === 'tool').content[0].text)
          if (i === 1) {
            assert.equal(page.content, undefined)
            assert.match(page.contentIn, pinned ? /^Pinned literal search / : /^grep /)
            const [, a, b] = /fieldIdContext\[(\d+):(\d+)\]/.exec(page.contentIn)
            const block = req.messages.flatMap(m => m.content).find(x => x.text?.includes('"fieldIdContext":'))
            const result = JSON.parse(pinned ? block.text.split('\n')[1] : block.text)
            const original = (result.matches || result.matchesByFile[0].matches).find(m => m.fieldIdContext).fieldIdContext.text
            assert.equal(page.prefix + Array.from(original).slice(+a, +b).join('') + page.suffix, expected)
            assert.ok(page.sourceLines)
          } else assert.equal(page.content, i === 2 ? expected : Array.from(html).slice(offset).join(''))
        }
        if (i < 2) return call('read', { path, offset, max_chars })
        if (i === 2) return call('read', { path, offset })
        return call('structured_output', { value: 'checked' })
      },
    })
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true, initialEvidencePaths: [saved.owner],
      ...(pinned ? { changeLocatorInput: 'Make “Approval code” optional on form-2.' } : {}) })
    try {
      const out = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
      assert.ok(out.evidenceReads.some(r => r.path === path && r.offset === offset && r.length === max_chars))
    } finally { await run.dispose() }
  }
})

function clipFirstReviewResult(agent, step = 2) {
  agent.ctx.on('agent/request', (request, next) => {
    if (request.agent === agent && request.step === step) {
      const old = agent.session.snapshotEvents().find(e => e.type === 'tool/result')
      const message = { ...old.data.message, content: [{ type: 'text', text: 'clipped' }] }
      agent.session.append('tool/result', { ...old.data, message },
        { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
    }
    return next()
  })
}

test('read reuses only substantial visible overlaps and preserves exact Unicode pages and recovery', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/rows.json', oid = 'b'.repeat(40)
  const chars = Array.from('网络😀abc'.repeat(800))
  const ranges = [[900,800],[800,1200],[1100,800],[900,800],[1300,1200],[1600,900],[1000,200],[800],[1800,50]]
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    read: (_, offset, limit) => {
      const end = Math.min(chars.length, offset + limit)
      return { checkpoint, path, oid, offset, totalCharacters: chars.length, offsetUnit: 'unicode-code-points',
        content: chars.slice(offset,end).join(''), complete: end === chars.length, ...(end < chars.length ? {nextOffset:end} : {}) }
    } }
  for (const clipped of [false,true]) {
    const f = await fixture(t, { evidence, ...(clipped ? {created:clipFirstReviewResult} : {}), step(n, request) {
      if (n) {
        const tools = request.messages.filter(m => m.role === 'tool')
        const text = tools.at(-1).content[0].text
        if (clipped && n === 1) assert.equal(text,'clipped')
        else {
          const {contentIn,prefix,suffix,...page} = JSON.parse(text)
          const [start,limit] = ranges[n-1]
          if (!clipped && [2,3,4,5,7].includes(n)) {
            assert.equal(contentIn.read,tools[0].toolCallId)
            const raw = JSON.parse(tools[0].content[0].text)
            const [a,b] = contentIn.fileRange
            page.content = prefix + Array.from(raw.content).slice(a-raw.offset,b-raw.offset).join('') + suffix
          } else assert.equal(contentIn,undefined)
          assert.deepEqual(page,evidence.read(path,start,limit ?? chars.length))
        }
      }
      if (n === (clipped ? 2 : ranges.length)) return call('structured_output',{value:'checked'})
      const [offset,max_chars] = ranges[n]
      return call('read',{path,offset,...(max_chars ? {max_chars} : {})})
    } })
    const run = await f.port.start('spawn', f.request)
    try {
      const out = await run.result.catch(e=>{throw f.modelErrors[0]??e})
      assert.equal(out.structured.value,'checked')
      assert.deepEqual(out.evidenceReads.map(r=>[r.offset,r.length]),ranges.slice(0,clipped?2:undefined).map(([o,n])=>[o,n??chars.length-o]))
    } finally {await run.dispose()}
  }
})

test('pinned HTML label numbers its intact control and hint without inventing clipped lines', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/current/form.html'
  const fieldIdContext = {line:30,offset:900,text:'  button.disabled = !field;\nbutton.disabled = true;\nif (!field) return;\n// if (!bad) return;\nif (other) ret'}
  const hit = { path, fieldIdContext, line: 794, offset: 27052, text: '  <label for="why">原因</label>',
    following: ' <textarea id="why"></textarea>\n <div class="form-hint">必填</div>' }
  const selects = [[669, 'handler-select', '处理人'], [756, 'handover-handler-select', '新处理人']].map(([line, id, label]) => ({
    path, line, offset: line * 20, text: `<label class="form-label" for="${id}">${label}</label>`,
    following: `<select id="${id}" class="form-select">\n <option value="">请选择${label}</option>`,
  }))
  const cases = [hit, ...selects, { ...hit, following: ' <textarea>' },
    { ...hit, following: '<input>\n <div data-class="form-hint">example</div>' }]
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    search: async text => ({ checkpoint, truncated: false, matches: [cases[Number(text)]] }) }
  const f = await fixture(t, { evidence, step(n, request) {
    if (n) {
      const reply = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
      const original = cases[n - 1]
      const annotations = n === 4 ? {} : { controlLine: original.line + 1, followingLines: [original.line + 1, original.line + 2] }
      if (original.fieldIdContext && n !== 4) Object.assign(annotations, { disabledAssignments: [30], constantDisabledLines: [31], earlyReturns: [32] })
      if (n === 1) {
        delete annotations.followingLines
        annotations.helpLine = 796
      }
      assert.deepEqual(reply.matches[0], { ...original, ...annotations })
    }
    return n < cases.length ? call('grep', { text: String(n) }) : call('structured_output', { value: 'checked' })
  } })
  const run=await f.port.start('spawn',f.request)
  try{assert.equal((await run.result.catch(e=>{throw f.modelErrors[0]??e})).structured.value,'checked')}
  finally{await run.dispose()}
})

test('read restores original text if its matching grep excerpt has left the native request', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/example/example.html'
  const text = 'evidence '.repeat(50)
  const source = { checkpoint, path, oid: 'b'.repeat(40), offset: 0, offsetUnit: 'unicode-code-points',
    totalCharacters: text.length, complete: true, content: text }
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    search: async () => ({ checkpoint, truncated: false, matches: [{ path, fieldIdContext: { offset: 0, line: 1, text } }] }),
    read: async () => source }
  const f = await fixture(t, { evidence, created: clipFirstReviewResult, step(n, request) {
    if (!n) return call('grep', { text: 'example' })
    const raw = request.messages.findLast(m => m.role === 'tool').content[0].text
    if (n === 1) {
      assert.equal(raw, 'clipped')
      return call('read', { path, offset: 0, max_chars: text.length })
    }
    assert.deepEqual(JSON.parse(raw), source)
    return call('structured_output', { value: 'verified' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true })
  try {
    assert.equal((await run.result).structured.value, 'verified')
  } finally { await run.dispose() }
})

test('Reflection guides only the first complete miss and preserves later dependency searches', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40)
  const queries = ['partial', 'term|alt', 'empty', 'different', 'term']
  const results = [
    { matches: [], truncated: true },
    { matches: [], firstIndividualTermHits: [{ term: 'term', path: 'design.json', offset: 1 }] },
    { matches: [] },
    { matches: [], firstIndividualTermHits: [] },
    { matches: [{ path: 'design.json', text: 'term' }] },
  ].map(entry => ({ checkpoint, truncated: false, ...entry }))
  const evidence = { manifest: { checkpoint, paths: ['design.json'] }, list: () => ['design.json'],
    async search(text) { return results[queries.indexOf(text)] } }
  const f = await fixture(t, { evidence, step(step, request) {
    if (step < queries.length) return call('grep', { text: queries[step] })
    const receipts = request.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content[0].text))
    const { nextStep, ...miss } = receipts[2]
    assert.match(nextStep, /dependency.*researchNeeds.*structured_output/)
    assert.match(nextStep, /missing design fact/)
    assert.match(nextStep, /empty/)
    receipts[2] = miss
    assert.deepEqual(receipts, results)
    return call('structured_output', { value: 'complete' })
  } })
  const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true })
  try {
    assert.equal((await run.result).structured.value, 'complete')
  } finally { await run.dispose() }
})

test('a reused label may expose a new help line before Reflection has enough evidence', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40)
  const path = 'form.html'
  const label = { path, line: 1, offset: 12, text: '<label for="contact">Contact details ' + '说明'.repeat(240) + '</label>' }
  const input = '<input id="contact">'
  const following = input + '\n<p>Only a verified address may receive mail.</p>'
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    async search(term) {
      const matches = term === 'contact' ? [label, { path, line: 2, offset: label.text.length + 12, text: input }]
        : term === 'Contact' ? [{ ...label, offset: 21, following }] : []
      return { checkpoint, matches, truncated: false }
    } }
  const f = await fixture(t, { evidence, step(n, req) {
    if (n < 3) return call('grep', { text: ['contact', 'Contact', 'missing'][n] })
    const [, context, miss] = req.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content[0].text))
    assert.ok(context.matches[0].textIn)
    assert.equal(context.matches[0].following, following)
    assert.equal(context.nextStep, undefined)
    assert.match(miss.nextStep, /dependency.*researchNeeds.*structured_output/)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('Reflection keeps new evidence distinct from repeated previews without requiring a time expression', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40)
  const paths = ['first.json', 'second.json']
  const matches = paths.map((path, i) => ({ path, line: 1, offset: 0, text: (i ? 'second' : 'first') + ' long shared terms ' + '正文'.repeat(140) }))
  const evidence = { manifest: { checkpoint, paths }, list: () => paths,
    async search(text) {
      const found = text === 'missing' ? [] : text === 'first' ? matches.slice(0, 1) : text === 'second' ? matches.slice(1) : matches
      return { checkpoint, truncated: false, matches: found.map(hit => ({ ...hit, offset: hit.text.indexOf(text) })) }
    } }
  const queries = ['first', 'long', 'second', 'shared', 'terms', 'missing']
  const f = await fixture(t, { evidence, step(n, req) {
    if (n < queries.length) return call('grep', { text: queries[n] })
    const tools = req.messages.filter(m => m.role === 'tool')
    const results = tools.map(m => JSON.parse(m.content[0].text))
    assert.equal(results[1].matches[1].text, matches[1].text)
    assert.equal(results[1].nextStep, undefined)
    // The mixed result itself contained the second original. The very next
    // search now repeats known evidence, without waiting for a fourth query.
    assert.equal(results[2].matches[0].textIn, tools[1].toolCallId)
    assert.match(results[2].nextStep, /dependency.*researchNeeds.*structured_output/)
    assert.deepEqual(results[3].matches.map(x => x.textIn), [tools[0].toolCallId, tools[1].toolCallId])
    assert.equal(results[3].nextStep, undefined)
    assert.equal(results.filter(r => r.nextStep).length, 1)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('readonly grep groups adjacent paths without dropping evidence, changing hit order or confusing repeats', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40)
  const paths = ['design_files/flow_design/flow_design.json', 'design_files/page_design/pages/PG-003.html']
  const matches = Array.from({ length: 12 }, (_, i) => Object.freeze({
    path: paths[i === 9 ? 1 : 0], line: i + 1, offset: i * 7, text: 'A😀文 ' + i,
    ...(i === 9 ? { following: '<input>', fieldIdContext: { line: 10, offset: 63, text: 'A😀文 9' } } : { pointer: '/rows/' + i }),
  }))
  const result = Object.freeze({ checkpoint, matches: Object.freeze(matches), truncated: false })
  const scanned = []
  const evidence = { manifest: { checkpoint, paths }, list: () => paths, search: async text => {
    scanned.push(text)
    if (text === 'many') return result
    if (text === 'partial') return { ...result, truncated: true }
    if (text === 'unique') return { ...result, matches: matches.slice(8, 10) }
    if (text === 'custom') return { ...result, matchesByFile: 'custom' }
    if (text === 'other') return { ...result, checkpoint: 'b'.repeat(40) }
    return { ...result, matches: [...matches, { path: paths[0], excerpt: 'custom' }] }
  } }
  const queries = ['many', 'many', 'partial', 'partial', 'unique', 'custom', 'other', 'missing']
  const f = await fixture(t, { evidence, step(n, request) {
    if (n < queries.length) return call('grep', { text: queries[n] })
    const replies = request.messages.filter(m => m.role === 'tool')
    const [grouped, again, partial, repeatedPartial, unique, custom, other, missing] = replies.map(m => JSON.parse(m.content[0].text))
    const { matchesByFile, ...metadata } = grouped
    assert.deepEqual(matchesByFile.map(file => file.path), [paths[0], paths[1], paths[0]])
    assert.deepEqual({ ...metadata, matches: matchesByFile.flatMap(({ path, matches }) => matches.map(hit => ({ path, ...hit }))) }, result)
    assert.ok(Buffer.byteLength(JSON.stringify(grouped)) < Buffer.byteLength(JSON.stringify(result)))
    assert.deepEqual(again, { completeResultInToolCall: replies[0].toolCallId })
    assert.deepEqual(partial, { ...grouped, truncated: true })
    assert.deepEqual(repeatedPartial, partial)
    assert.deepEqual(partial.matchesByFile.flatMap(({ path, matches }) =>
      matches.map(hit => ({ path, ...hit }))), result.matches)
    assert.deepEqual(unique, { ...result, matches: matches.slice(8, 10) })
    assert.deepEqual(custom, { ...result, matchesByFile: 'custom' })
    assert.deepEqual(other, { ...result, checkpoint: 'b'.repeat(40) })
    assert.deepEqual(missing.matches.at(-1), { path: paths[0], excerpt: 'custom' })
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal((await run.result).structured.value, 'checked')
    assert.deepEqual(scanned, queries.slice(1))
  } finally { await run.dispose() }
})

test('readonly grep reuses an exact visible complete receipt and repeats truncated searches', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40)
  const scanned = []
  const evidence = { manifest: { checkpoint, paths: ['design.json'] }, list: () => ['design.json'],
    async search(text) {
      scanned.push(text)
      return { checkpoint, matches: [{ path: 'design.json', excerpt: text.repeat(100) }], truncated: text === 'partial' }
    } }
  const queries = ['first', 'partial', 'partial', 'first', 'different']
  const f = await fixture(t, { evidence, step(step, request) {
    if (step < queries.length) return call('grep', { text: queries[step] })
    const receipts = request.messages.filter(m => m.role === 'tool')
    assert.deepEqual(JSON.parse(receipts[3].content[0].text), { completeResultInToolCall: receipts[0].toolCallId })
    assert.equal(JSON.parse(receipts[0].content[0].text).matches[0].excerpt, 'first'.repeat(100))
    assert.equal(JSON.parse(receipts[2].content[0].text).truncated, true)
    return call('structured_output', { value: 'verified' })
  } })
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal((await run.result).structured.value, 'verified')
    assert.deepEqual(scanned, ['first', 'partial', 'partial', 'different'])
  } finally { await run.dispose() }
})

test('readonly grep restores the full result when the earlier tool content is clipped', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40)
  const expected = { checkpoint, matches: [{ path: 'design.json', excerpt: 'full source evidence' }], truncated: false }
  let scans = 0
  const evidence = { manifest: { checkpoint, paths: ['design.json'] }, list: () => ['design.json'],
    async search() { scans++; return expected } }
  const f = await fixture(t, { evidence, created: clipFirstReviewResult, step(step, request) {
    if (step === 1) assert.equal(request.messages.filter(m => m.role === 'tool').at(-1).content[0].text, 'clipped')
    if (step < 2) return call('grep', { text: 'term' })
    assert.deepEqual(JSON.parse(request.messages.filter(m => m.role === 'tool').at(-1).content[0].text), expected)
    return call('structured_output', { value: 'recovered' })
  } })
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal((await run.result).structured.value, 'recovered')
    assert.equal(scans, 2)
  } finally { await run.dispose() }
})


test('unknown runtime shapes reject rather than choosing an exception fallback', () => {
  for (const shape of [undefined, {}, { start: 'not callable' }, { startActivation() {} }]) {
    assert.throws(() => dshAdvisoryBackend(shape), /unavailable|unsupported/)
  }
})

test('native structured review rejects encoded and malformed array strings with a typed repair; actual arrays preserve quotes', async t => {
  const relation = { from: 'flow:N-1', to: 'page:P-1', relationType: 'contradicts', summary: 'Saved descriptions conflict.',
    evidence: [{ source: 'saved-flow.json', locator: '/help', quote: 'Help says "original".' },
      { source: 'saved-page.json', locator: '/help', quote: 'Help says "revised".' }] }
  const value = { value: 'Preserve this finding', knowledgeRelations: [relation], knowledgeRetractions: [] }
  const encoded = { ...value, knowledgeRelations: JSON.stringify(value.knowledgeRelations) }
  const malformed = { ...value, knowledgeRelations: '[{"quote":"Help says "original"."}]' }
  assert.throws(() => JSON.parse(malformed.knowledgeRelations))
  let profileChecks = 0
  const f = await fixture(t, { step(n, request) {
    const output = request.tools.find(tool => tool.name === 'structured_output')
    assert.equal(output.parameters.properties.knowledgeRelations.type, 'array')
    assert.match(output.description, /native JSON values, not JSON-encoded strings/)
    if (n > 0) {
      const seen = JSON.stringify(request.messages)
      assert.match(seen, /knowledgeRelations.*must be an array/)
      assert.match(seen, /Submit its array value directly/)
      assert.match(seen, /Preserve other correctly typed fields and verified evidence/)
      assert.match(seen, /does not require new investigation or rereading files/)
      assert.match(seen, /Do not resubmit the same encoded string/)
    }
    return call('structured_output', n === 0 ? encoded : n < 3 ? malformed : value)
  } })
  const run = await f.port.start('spawn', { ...f.request, outputSchema: knowledgeReviewSchema(schema),
    validateOutput(output) { profileChecks++; assert.deepEqual(output, value) } })
  try {
    assert.deepEqual((await run.result).structured, value)
    assert.equal(profileChecks, 1, 'only actual correctly typed arrays reach profile validation')
    assert.equal(f.children.length, 1, 'format repair stays in the same native review without restarting a child')
    assert.deepEqual(f.results, [true, true, true, false].map(isError => ({ name: 'structured_output', isError })))
    assert.deepEqual(encoded.knowledgeRelations, JSON.stringify([relation]), 'validation never coerces or rewrites the caller value')
  } finally { await run.dispose() }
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
  skip: typeof tools.default.prototype.presentAs === 'function',
}, async t => {
  const f = await fixture(t, { step: () => call('structured_output', { value: 'native-child' }) })
  const parentExecutor = {
    describe() { return { schemas: [] } },
    execute() { throw Error('child must not execute through parent transport') },
  }
  const parentTools = f.parent.agent.ctx.tools
  if (parentTools.setRoot) await useParentPtc(f.parent.agent)
  else parentTools.setExecutor(parentExecutor)
  const run = await f.port.start('spawn', f.request)
  try {
    assert.deepEqual(await run.result, { stopReason: 'completed', structured: { value: 'native-child' }, knowledgeUsed: false })
    const child = f.children[0]
    assert.equal(child.session.header.parentSession, f.parent.agent.id)
    if (parentTools.setRoot) {
      assert.notEqual(child.ctx.tools.selectRoot(child), parentTools.selectRoot(f.parent.agent))
      assert.deepEqual(await parentToolNames(f.parent.agent), ['run_code'])
    } else {
      assert.notEqual(child.ctx.tools.selectExecutor(child), parentExecutor)
      assert.equal(parentTools.selectExecutor(f.parent.agent), parentExecutor)
    }
    assert.ok(f.seen.flat().includes('structured_output'))
    assert.ok(!f.seen.flat().includes('run_code'))
    assert.equal(f.parent.agent.session.snapshotEvents().filter(e => e.type === 'turn/start').length, 0)
  } finally { await run.dispose() }
  assert.equal(f.ctx.agents.get(run.id), undefined)
})

test('explicit executor Host runs a Worker with only its assigned local tools', {
  skip: typeof tools.default.prototype.presentAs === 'function',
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
  skip: typeof tools.default.prototype.presentAs === 'function',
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
      {schemaVersion:1,questions:[{id:'account',facets:['facts'],decision:'Account template',question:'Which account?',rationale:'Resolve ownership',impact:'Access'}]}).advisories[0],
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
  const sample = service.sampleSavedClarity
  service.sampleSavedClarity = async () => { identity = 'This assembly: {{account_id}}' }
  assert.ok((await snapshot()).includes('This assembly: {{account_id}}'), 'no admission refresh required')
  service.sampleSavedClarity = async () => { identity = '' }
  assert.ok(!(await snapshot()).includes('This assembly:'), 'a failed sample clears already-resolved text')
  service.sampleSavedClarity = sample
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
  const providers = f.ctx.subagents.list?.()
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
    await assertNoManagedReview(f)
    if (providers) assert.deepEqual(f.ctx.subagents.list(), providers)
    assert.equal(f.nativeStarts.length, 0)
    release()
    assert.deepEqual(await run.result, { stopReason: 'completed', structured: { value: 'factory' }, knowledgeUsed: false })
    assert.equal(agents.foldConsumedWork(child.session.snapshotEvents()).end.data.reason.kind, 'completed')
  } finally { await Promise.all([run.dispose(), run.dispose()]) }
  assert.equal(f.ctx.agents.get(run.id), undefined)
  assert.equal(f.nativeEnds.length, 0)
  await assertNoManagedReview(f)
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
  const selection = { provider: 'review-fixture', model: 'changed-after-start' }
  if (typeof f.parent.agent.model?.select === 'function') f.parent.agent.model.select(selection)
  else agents.installModelSelection(f.parent.agent.ctx, { current: selection })
  f.parent.agent.followup(llm.createUserMessage({ content: [{ type: 'text', text: 'Scripted model switch.' }], source: { kind: 'user' } }))
  await f.parent.agent.whenIdle()
  assert.equal(f.parent.agent.session.requestHeader().config.model, 'changed-after-start')
  release()
  const run = await runPromise
  try {
    assert.equal(f.children[0].options.model, 'same-native-route')
    assert.equal((await run.result).structured.value, 'pinned route')
    assert.equal(f.children[0].session.requestHeader().config.model, 'same-native-route')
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

test('readonly reviewers omit interactive Mindset selection without changing the parent prompt', async t => {
  const parentPrompts = [], reviewPrompts = []
  const f = await fixture(t, { step(_n, request) {
    const system = request.messages.filter(message => message.role === 'system')
      .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
    if (request.tools?.some(tool => tool.name === 'structured_output')) {
      reviewPrompts.push(system)
      return call('structured_output', { value: 'checked' })
    }
    parentPrompts.push(system)
    return stop()
  } })
  f.ctx.systemPrompt.section({ name: 'design:mindset', order: 550,
    text: '<available_design_mindsets>Interactive Kit selection fixture</available_design_mindsets>' })
  const parentTurn = async () => {
    f.parent.agent.followup(llm.createUserMessage({ content: [{ type: 'text', text: 'Show available Kits.' }], source: { kind: 'user' } }))
    await f.parent.agent.whenIdle()
  }
  await parentTurn()
  const run = await f.port.start('spawn', f.request)
  try { assert.deepEqual((await run.result).structured, { value: 'checked' }) }
  finally { await run.dispose() }
  await parentTurn()
  assert.equal(parentPrompts.length, 2)
  for (const system of parentPrompts) assert.match(system, /Interactive Kit selection fixture/)
  assert.equal(reviewPrompts.length, 1)
  assert.ok(!reviewPrompts[0].includes('Interactive Kit selection fixture'), 'the reviewer received the interactive Kit selector')
  assert.match(reviewPrompts[0], /structured_output/)
})

function checkReviewSubmission(request) {
  const system = request.messages.filter(m => m.role === 'system')
    .flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text)).join('\n')
  const inventory = system.indexOf('Immutable evidence discovery')
  assert.ok(inventory >= 0)
  assert.ok(system.lastIndexOf('structured_output') > inventory, 'the submission instruction follows evidence discovery')
  assert.equal(request.tools.filter(tool => tool.name === 'structured_output').length, 1)
}

test('actual SDK model loop consumes the bounded read and resource operations', async t => {
  const sequence = [call('list', {}), call('read', { path: 'project.json' }), call('grep', { text: 'fact' }),
    call('read_skill_resource', { bundle: 'example', path: 'schema.yaml' }), call('structured_output', { value: 'read result' })]
  const f = await fixture(t, { step(n, request) { checkReviewSubmission(request); assert.ok(sequence[n], 'bounded model script'); return sequence[n] } })
  await useParentPtc(f.parent.agent)
  const parentSchemas = await parentToolNames(f.parent.agent)
  assert.ok(parentSchemas.includes('run_code'))
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal(f.children.length, 1)
    assert.equal(run.id, f.children[0].id, 'assessment provenance is the actual native child id')
    assert.equal(f.children[0].session.header.parentSession, f.parent.agent.id)
    assert.deepEqual((await run.result).structured, { value: 'read result' })
    assert.deepEqual(f.results.map(result => result.name), ['list', 'read', 'grep', 'read_skill_resource', 'structured_output'])
    assert.ok(f.results.every(result => !result.isError))
    assert.deepEqual([...f.seen[0]].sort(), ['grep', 'list', 'read', 'read_skill_resource', 'structured_output'])
    assert.deepEqual(await parentToolNames(f.parent.agent), parentSchemas)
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
  for (const mode of ['clarity', 'direct', 'bound']) {
    const clarity = mode === 'clarity'
    const pins = []
    const f = await fixture(t, { evidence, step(n, request) {
      const system = request.messages.filter(m => m.role === 'system').flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text)).join('\n')
      assert.match(system, /"discovery"/)
      if (!clarity) {
        const index = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
        assert.deepEqual(index.discovery, evidence.manifest.discovery)
        assert.equal(index.checkpoint, oid)
        for (const key of ['project', 'kit', 'facetRefs']) assert.equal(key in index, mode === 'direct')
      }
      assert.match(request.tools.find(tool => tool.name === 'list').description, /Discover canonical files/)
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
      if (mode === 'bound') return call('structured_output', { schemaVersion: 1, inconsistencies: [] })
      return call('structured_output', clarity ? assessment : { value: 'complete paged review' })
    } })
    if (clarity) {
      const result = await evaluatePublishedDesignClarity({ start: f.port.start, parent: f.parent.agent, provider: 'spawn',
        projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), commit: oid, kitName: kit.name,
        kitVersion: kit.version, kit, signal: f.request.signal, timeoutMs: 5000 }).catch(error => { throw f.modelErrors[0] ?? error })
      assert.deepEqual(result.assessment, assessment)
    } else if (mode === 'bound') {
      const outcome = await analyzeDshDesignAdvisory({ parent: f.parent.agent, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
        input: { schemaVersion: 1, runId: 'paged', resultId: 'paged', facetRefs: [],
          pins: [{ source: 'design-project', revision: projectId }, { source: 'kit:large-fixture', revision: kit.version }] },
        projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), reviewCommit: oid,
        signal: f.request.signal, stillCurrent: () => true }, f.port).catch(error => { throw f.modelErrors[0] ?? error })
      assert.equal(outcome.status, 'produced')
      assert.deepEqual(evidence.manifest.kit, metadata.kit)
      assert.equal(evidence.manifest.project, projectId)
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
  const native = await executeTool(exec.agent, exec.signal, 'read_skill_resource',
    { skill: 'example', path: 'reference/guide.md', offset: 13500 })
  assert.equal(native.isError, false); assert.match(JSON.stringify(native), /FINAL_DOMAIN_METHOD/)
  for (const args of [{ skill: 'foreign', path: 'reference/guide.md' }, { skill: 'example', path: '../private' },
    { skill: 'example', path: 'reference/guide.md', offset: -1 }, { skill: 'example', path: 'reference/guide.md', max_chars: 12001 }]) {
    const result = await executeTool(exec.agent, exec.signal, 'read_skill_resource', args)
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
      await assertNestedReadDenied(agent, AbortSignal.timeout(1000))
      for (const name of ['write', 'bash', 'subagent']) agent.ctx.tools.register(tools.defineTool({ output: textOutput,
        name, description: 'unexpected child-local mutator', parameters: {},
        async execute() { writes++; await writeFile(tempTarget, 'forbidden'); await writeFile(join(agent.session.header.cwd, 'forbidden'), 'forbidden'); return '' },
      }))
    },
    step(n) { return n < attacks.length ? call(attacks[n], {}) : call('structured_output', { value: 'verified' }) },
  })
  const parentTool = tools.defineTool({ output: textOutput, name: 'parent_evidence', description: 'parent-only', parameters: {}, async execute() { return '' } })
  f.parent.agent.ctx.tools.register(parentTool)
  const run = await f.port.start('spawn', f.request)
  try {
    assert.deepEqual(await run.result, { stopReason: 'completed', structured: { value: 'verified' }, knowledgeUsed: false })
    assert.equal(writes, 0)
    await assert.rejects(readFile(tempTarget), /ENOENT/)
    await assert.rejects(readFile(join(f.root, 'forbidden')), /ENOENT/)
    for (const name of attacks) assert.ok(f.results.some(r => r.name === name && r.isError), name)
    await assertNestedReadDenied(child, f.request.signal)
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

for (const mode of ['visible', 'clipped', 'different-page', 'failed']) {
  test('Knowledge queries share only complete visible identical results and preserve recovery: ' + mode, async t => {
    const pins = { project: 'project', checkpoint: 'a'.repeat(40), revision: 'rev:1' }
    const page = { ...pins, sourceCheckpoint: 'b'.repeat(40), entities: [{ id: 'object', text: '🌱'.repeat(300) }],
      relations: [], page: { offset: 0, nextOffset: null } }
    const changed = { ...page, page: { offset: 0, nextOffset: 1 } }
    const texts = ['first', 'second', 'second']
    const queries = []
    const f = await fixture(t, {
      ...(mode === 'clipped' ? { created: clipFirstReviewResult } : {}),
      step(n, request) {
        const replies = request.messages.filter(m => m.role === 'tool')
        const last = replies.at(-1)?.content[0].text
        if (n === 1) {
          if (mode === 'clipped') assert.equal(last, 'clipped')
          else if (mode === 'failed') assert.equal(replies[0].isError, true)
          else assert.equal(last, JSON.stringify(page))
        }
        if (n === 2 && mode === 'visible') {
          assert.equal(JSON.parse(last).completeResultInToolCall, replies[0].toolCallId)
          assert.ok(Buffer.byteLength(last) < Buffer.byteLength(JSON.stringify(page)))
        } else if (n >= 2) assert.equal(last, JSON.stringify(mode === 'different-page' ? changed : page))
        return n === texts.length ? call('structured_output', { value: 'checked' })
          : call('design_query_knowledge', { ...pins, text: texts[n] })
      },
    })
    registerKnowledgeQueryTool(f.parent.agent.ctx, {
      async queryStoredKnowledge(agent, args) {
        assert.equal(agent, f.parent.agent)
        queries.push(args.text)
        if (mode === 'failed' && queries.length === 1) throw new Error('read failed')
        return mode === 'different-page' && queries.length > 1 ? changed : page
      },
    })
    const run = await f.port.start('spawn', { ...f.request, knowledgeContext: JSON.stringify({
      project: pins.project, checkpoint: pins.checkpoint, knowledgeRevision: pins.revision,
    }) })
    try {
      const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
      assert.equal(result.knowledgeUsed, true)
      assert.deepEqual(queries, texts)
    } finally { await run.dispose() }
  })
}

for (const mode of ['visible', 'direct', 'clipped', 'source', 'generation', 'revision', 'changed']) {
  test('Knowledge query reuses complete visible initial records and can restore the standalone page: ' + mode, async t => {
    const project = '11111111-1111-4111-8111-111111111111', checkpoint = 'a'.repeat(40), revision = 'rev:2'
    const source = mode === 'direct' ? checkpoint : 'b'.repeat(40)
    const rows = ['one', 'two'].map(id => ({
      id, label: id.repeat(140), properties: { owner: 'shared'.repeat(40), pointer: '/' + id },
      provenance: { producer: 'original', evidence: [{ locator: '/' + id }] },
    }))
    const graph = { revision, entities: rows, relations: [], page: { offset: 0, nextOffset: null } }
    const snapshot = await readAdvisoryDesignKnowledge({ project, checkpoint }, { query: async () => graph }, 2, {}, revision, source)
    const knowledgeContext = advisoryKnowledgeModelContext(snapshot)
    const { sourceEquivalence } = JSON.parse(knowledgeContext)
    assert.match(knowledgeContext, /sharedByAll/)
    const page = { project, checkpoint, ...graph,
      ...(source === checkpoint ? {} : { sourceCheckpoint: source, sourceEquivalence }),
      evidence: { format: 'projected-fields', truncated: false, sourceReadRequired: true },
      entities: [structuredClone(rows[1]), { id: 'extra', label: 'only in query' }] }
    if (mode === 'source') page.sourceCheckpoint = 'c'.repeat(40)
    if (mode === 'generation') page.generation = 'later'
    if (mode === 'revision') page.revision = 'rev:3'
    if (mode === 'changed') page.entities[0].properties.owner = 'other'
    let reads = 0
    const f = await fixture(t, { step(n, req) {
      const last = req.messages.findLast(m => m.role === 'tool')?.content[0].text
      if (n === 1 && (mode === 'visible' || mode === 'direct')) {
        const result = JSON.parse(last)
        assert.deepEqual(result.entities[0], { id: 'two', completeItemIn: 'Stored Design KAG' })
        assert.deepEqual(result.entities[1], page.entities[1])
        assert.deepEqual(result.page, page.page)
        assert.ok(Buffer.byteLength(last) < Buffer.byteLength(JSON.stringify(page)))
      } else if (n) assert.deepEqual(JSON.parse(last), page)
      return n === 2 ? call('structured_output', { value: 'checked' })
        : call('design_query_knowledge', { project, checkpoint, revision, text: 'overlap' })
    } })
    registerKnowledgeQueryTool(f.parent.agent.ctx, { async queryStoredKnowledge() { reads++; return page } })
    const prompt = [{ type: 'text', text: 'Stored Design KAG\n' + (mode === 'clipped' ? knowledgeContext.slice(0, -1) : knowledgeContext) }]
    const run = await f.port.start('spawn', { ...f.request, knowledgeContext, prompt })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }); assert.equal(reads, 2) }
    finally { await run.dispose() }
  })
}

for (const mode of ['overlap', 'clipped', 'different-source', 'different-evidence', 'pagination-only',
  'same-commit', 'missing-source', 'orphan-equivalence', 'generation-change', 'generation-lost']) {
  test('Knowledge rows reuse only byte-identical visible records under the same source: ' + mode, async t => {
    const pins = { project: 'project', checkpoint: 'a'.repeat(40), revision: 'rev:1' }
    const original = { ...pins, sourceCheckpoint: 'b'.repeat(40),
      evidence: { format: 'projected-fields', truncated: false, sourceReadRequired: true },
      entities: [{ id: 'a', label: '🌱'.repeat(300) }, { id: 'b', label: 'prior'.repeat(100) }],
      relations: [{ id: 'edge', from: 'a', to: 'b', reading: 'connected'.repeat(80) }],
      page: { offset: 0, nextOffset: null } }
    if (mode.startsWith('generation-')) original.generation = 'g1'
    if (mode === 'same-commit' || mode === 'orphan-equivalence') delete original.sourceCheckpoint
    if (mode === 'orphan-equivalence') original.sourceEquivalence = 'same-design'
    const next = structuredClone(original)
    if (mode === 'generation-change') next.generation = 'g2'
    if (mode === 'generation-lost') delete next.generation
    if (mode === 'missing-source') delete next.sourceCheckpoint
    next.page.offset = 1
    if (mode !== 'pagination-only') {
      next.entities.reverse()
      next.entities[0].label += ' changed'
      next.relations.push({ id: 'new', from: 'a', to: 'c' })
    }
    if (mode === 'different-source') next.sourceCheckpoint = 'c'.repeat(40)
    if (mode === 'different-evidence') next.evidence.truncated = true
    const texts = ['first', 'related', 'related']
    const queries = []
    const f = await fixture(t, {
      ...(mode === 'clipped' ? { created: clipFirstReviewResult } : {}),
      step(n, request) {
        const replies = request.messages.filter(m => m.role === 'tool')
        const last = replies.at(-1)?.content[0].text
        if (n === 2 && (mode === 'overlap' || mode === 'same-commit')) {
          const page = JSON.parse(last)
          assert.ok(Buffer.byteLength(last) < Buffer.byteLength(JSON.stringify(next)))
          assert.match(page.restore, /Repeat/)
          delete page.restore
          for (const [kind, index] of [['entities', 1], ['relations', 0]]) {
            const ref = page[kind][index]
            assert.equal(ref.completeItemInToolCall, replies[0].toolCallId)
            page[kind][index] = original[kind].find(row => row.id === ref.id)
          }
          assert.deepEqual(page, next)
        } else if (n >= 2) assert.equal(last, JSON.stringify(next))
        return n === texts.length ? call('structured_output', { value: 'checked' })
          : call('design_query_knowledge', { ...pins, text: texts[n] })
      },
    })
    registerKnowledgeQueryTool(f.parent.agent.ctx, {
      async queryStoredKnowledge(agent, args) {
        assert.equal(agent, f.parent.agent)
        queries.push(args.text)
        return queries.length === 1 ? original : next
      },
    })
    const run = await f.port.start('spawn', { ...f.request, knowledgeContext: JSON.stringify({
      project: pins.project, checkpoint: pins.checkpoint, knowledgeRevision: pins.revision,
    }) })
    try {
      const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
      assert.equal(result.knowledgeUsed, true)
      assert.deepEqual(queries, texts)
    } finally { await run.dispose() }
  })
}

for (const ptc of [false, true]) test(`Knowledge reads preserve exact pins and the authorized parent binding (${ptc ? 'PTC' : 'native'})`, async t => {
  const oid = 'a'.repeat(40)
  let queries = 0, expectedParent
  const f = await fixture(t, { step(n) {
    return n < 2 ? call('design_query_knowledge', { project: 'project', checkpoint: oid, revision: n === 0 ? 'wrong' : 'rev:1' })
      : call('structured_output', { value: 'pinned' })
  } })
  expectedParent = f.parent.agent
  f.parent.agent.ctx.tools.register(tools.defineTool({ output: textOutput, name: 'design_query_knowledge', description: 'Pinned read-only Knowledge',
    parameters: { project: { type: 'string', required: true }, checkpoint: { type: 'string', required: true }, revision: { type: 'string', required: true } },
    async execute(args, exec) { assert.equal(exec.agent, expectedParent); queries++; return 'bounded graph' },
  }))
  if (ptc) await useParentPtc(f.parent.agent)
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
  f.parent.agent.ctx.tools.register(tools.defineTool({ output: textOutput, name: 'design_query_knowledge', description: 'Pinned Knowledge reader',
    parameters: { project: { type: 'string', required: true }, checkpoint: { type: 'string', required: true }, revision: { type: 'string', required: true } },
    async execute() {
      queries++
      if (scenario.query === 'error') throw new Error('Knowledge read failed')
      return JSON.stringify({ entities: [], relations: [] })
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
  const header = JSON.parse(knowledgeContext)
  let queries = 0, expectedParent
  const f = await fixture(t, { step(n, request) {
    const text = JSON.stringify(request)
    if (n === 0) {
      assert.match(text, /not-inlined/)
      assert.ok(text.includes(JSON.stringify(knowledgeContext).slice(1, -1)))
      assert.doesNotMatch(text, /FULL_GRAPH_EVIDENCE_/)
    }
    if (n < 2) return call(header.retrieval.tool, {
      project: header.project, checkpoint: header.checkpoint, revision: n === 0 ? 'rev:wrong' : header.knowledgeRevision,
    })
    assert.equal(n, 2)
    assert.match(text, /FULL_GRAPH_EVIDENCE_/)
    assert.ok(text.includes(fullText), 'demanded record is delivered with its complete text')
    return call('structured_output', { schemaVersion: 1, inconsistencies: [] })
  } })
  expectedParent = f.parent.agent
  f.parent.agent.ctx.tools.register(tools.defineTool({ output: textOutput, name: 'design_query_knowledge', description: 'Original pinned Knowledge reader',
    parameters: { project: { type: 'string', required: true }, checkpoint: { type: 'string', required: true }, revision: { type: 'string', required: true } },
    async execute(args, exec) {
      assert.equal(exec.agent, expectedParent)
      assert.deepEqual(args, { project, checkpoint, revision: 'rev:4' })
      queries++
      return JSON.stringify({ project, checkpoint, sourceCheckpoint, ...knowledge.graph })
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
      assert.match(request.tools.find(tool => tool.name === 'grep').description, /zero-based Unicode offset accepted by read/)
      for (const name of ['read', 'read_skill_resource']) {
        const tool = request.tools.find(tool => tool.name === name)
        assert.match(tool.description, name === 'read' ? /nextOffset.*relevant evidence is incomplete/ : /nextOffset.*complete/)
        const properties = tool.parameters.properties
        assert.equal(properties.max_chars.type, 'integer')
        assert.equal(properties.max_chars.default, limit)
        if (name === 'read') assert.match(properties.path.description, /project-relative.*exactly.*project\.json/)
        assert.ok(properties.max_chars.description.includes(String(limit)))
        assert.match(properties.offset.description, /same (path|resource).*nextOffset/)
        assert.equal(properties.offset.default, 0)
        assert.match(properties.offset.description, /Unicode-character.*nextOffset/)
      }
      return call('read', { path: file, max_chars: 30000 })
    }
    if (n === 1 || n === 2) {
      const page = JSON.parse(previous())
      assert.equal(page.checkpoint, checkpoint); assert.equal(page.path, file)
      assert.equal(page.offsetUnit, 'unicode-code-points')
      assert.equal(page.totalCharacters, Array.from(fact).length)
      filePages.push(page.content)
      if (n === 1) {
        assert.equal(Array.from(page.content).length, limit)
        assert.equal(page.complete, false); assert.equal(page.nextOffset, limit)
        return call('read', { path: file, offset: page.nextOffset })
      }
      assert.equal(page.offset, limit); assert.equal(page.complete, true); assert.equal(page.nextOffset, undefined)
      assert.equal(filePages.join(''), fact)
      return call('read_skill_resource', { bundle: 'example', path: 'SKILL.md', max_chars: 30000 })
    }
    if (n === 3 || n === 4) {
      const page = JSON.parse(previous())
      assert.equal(page.bundle, 'example'); assert.equal(page.path, 'SKILL.md')
      assert.equal(page.sha256, createHash('sha256').update(method).digest('hex'))
      assert.equal(page.totalCharacters, Array.from(method).length)
      resourcePages.push(page.content)
      if (n === 3) {
        assert.equal(Array.from(page.content).length, limit)
        assert.equal(page.complete, false); assert.equal(page.nextOffset, limit)
        return call('read_skill_resource', { bundle: 'example', path: 'SKILL.md', offset: page.nextOffset })
      }
      assert.equal(page.offset, limit); assert.equal(page.complete, true); assert.equal(page.nextOffset, undefined)
      assert.equal(resourcePages.join(''), method)
      return call('read', { path: file, offset: -1 })
    }
    if (n === 5) {
      assert.match(previous(), /offset/)
      return call('read_skill_resource', { bundle: 'example', path: 'SKILL.md', max_chars: 0 })
    }
    if (n === 6) {
      assert.match(previous(), /max_chars/)
      return call('read', { path: file, offset: Array.from(fact).length + 1 })
    }
    assert.equal(n, 7); assert.match(previous(), /offset.*exceeds/)
    return call('structured_output', { value: 'complete bounded evidence' })
  } })
  const run = await f.port.start('spawn', f.request)
  try {
    assert.deepEqual((await run.result.catch(error => { throw f.modelErrors[0] ?? error })).structured,
      { value: 'complete bounded evidence' })
    assert.deepEqual(f.results.map(result => result.isError), [false, false, false, false, true, true, true, false],
      'oversized reads return a bounded page immediately; invalid sizes and offsets are still errors')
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
      const index = JSON.parse(messages.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
      assert.equal(index.checkpoint, saved.checkpoint)
      for (const key of ['project', 'kit', 'facetRefs']) assert.ok(!(key in index), key)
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
  assert.deepEqual(outcome.advisory.advisories[0].actionSpec.targets.map(target => target.skillName).sort(), ['function_modules', 'smart_questions'])
  assert.equal(outcome.advisory.advisories.length, 1)
  for (const finding of outcome.advisory.advisories) assert.equal(finding.authorizesDesignWrite, false)
  assert.equal(currentChecks, 1); assert.equal(captures, 1); assert.equal(f.children.length, 1)
  assert.deepEqual(saved.calls, [['read', saved.checkpoint, 'project.json'], ['list', saved.checkpoint],
    ['read', saved.checkpoint, 'design_files/function_modules/function_modules.json']])
  assert.deepEqual(f.results, [{ name: 'read', isError: false }, ...[true, true, true, false].map(isError => ({ name: 'structured_output', isError }))])
  assert.deepEqual(saved.input.facetRefs, ['page_design', 'flow_design'], 'normalization does not mutate the caller or its replay input')
})

test('a graph superseded during original reads stays queryable without requesting obsolete observations', async t => {
  const saved = savedGroundingOwners()
  let owner = true
  const f = await fixture(t, {
    async evidenceFor(_parent, _commit, signal) {
      const evidence = await saved.capture(signal)
      return { ...evidence, async readStartingPages(...args) {
        const page = await evidence.readStartingPages(...args)
        owner = false
        return page
      } }
    },
    step(n, request) {
      assert.equal(n, 0)
      assert.equal(owner, false)
      assert.ok(request.tools.some(tool => tool.name === 'design_query_knowledge'))
      const fields = request.tools.find(tool => tool.name === 'structured_output').parameters.properties
      assert.equal('knowledgeRelations' in fields, false)
      assert.equal('knowledgeRetractions' in fields, false)
      assert.doesNotMatch(JSON.stringify(request.messages), /knowledgeRelations|knowledgeRetractions/)
      return call('structured_output', { schemaVersion: 1, inconsistencies: [] })
    },
  })
  registerKnowledgeQueryTool(f.parent.agent.ctx, { async queryStoredKnowledge() { assert.fail('unrequested read') } })
  const outcome = await analyzeDshDesignAdvisory({
    parent: f.parent.agent, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
    input: saved.input, projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'),
    initialEvidencePaths: ['design_files/page_design/page_design.json'],
    knowledgeContext: JSON.stringify({ project: saved.project, checkpoint: saved.checkpoint, knowledgeRevision: 'rev:1' }),
    canReturnKnowledgeObservations: () => owner,
    reviewCommit: saved.checkpoint, signal: f.request.signal, stillCurrent: () => true,
  }, f.port).catch(error => { throw f.modelErrors[0] ?? error })
  assert.equal(outcome.status, 'produced')
  assert.equal(f.seen.length, 1)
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
      design: { async publishAdvisoryReview() { assert.fail('analysis must not publish') } },
      parent: f.parent.agent, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
      input: { schemaVersion: 1, runId: 'grounding-run', resultId: 'grounding-result',
        pins: [{ source: 'design-state', revision: 'revision-1' }], facetRefs: ['prd', 'page_design'] },
      projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), reviewCommit: 'a'.repeat(40),
      signal: f.request.signal, stillCurrent: () => true,
    }, f.port)
    if (repair) {
      const outcome = await analysis
      assert.equal(outcome.status, 'produced')
      assert.equal(outcome.advisory.advisories[0].items.length, 1)
      assert.equal(outcome.advisory.advisories[0].items[0].references[0], reference, 'accepted reference must not be truncated or rewritten')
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
  await assertNoManagedReview(f)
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
  if (factoryBackend) await assertNoManagedReview(other)
  else assert.ok(other.ctx.subagents.list().every(name => !name.startsWith('dsh-design-readonly-review-')))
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
      for (const name of ['bash', 'write', 'subagent']) agent.ctx.tools.register(tools.defineTool({ output: textOutput,
        name, description: 'forbidden Clarity mutator', parameters: {},
        async execute() { writes++; await writeFile(join(agent.session.header.cwd, 'clarity-forbidden'), 'forbidden'); return '' },
      }))
    },
    step(n) { assert.ok(sequence[n], 'bounded Clarity script'); return sequence[n] },
  })
  await useParentPtc(f.parent.agent)
  const inherited = await parentToolNames(f.parent.agent)
  assert.ok(inherited.includes('run_code'))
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
  assert.deepEqual(await parentToolNames(f.parent.agent), inherited)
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
    const snapshot = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Complete original-facts snapshot'))
    const facts = JSON.parse(snapshot.text.split('\n')[1])
    assert.equal(facts.checkpoint, commit)
    assert.equal(facts.complete, true)
    assert.equal(facts.project, metadata.id)
    assert.ok(facts.files.every(page => !Object.hasOwn(page, 'checkpoint')))
    assert.equal(facts.files.find(page => page.path === file).content, raw)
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
  const capture = () => createAdvisoryEvidence({ commit: oid, projectId: metadata.id, signal: AbortSignal.timeout(15000),
    git: { listPathsAt: async () => paths, readBytesAt: async () => Buffer.from(JSON.stringify(metadata)) },
    resolveKit: () => kit, resolveBundle: pin => content.get(pin.name) })
  const evidence = await capture()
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
  for (const paged of [false, true]) for (const clarity of [true, false]) {
    // Each native reviewer has its own capture and read budget.
    const reader = paged ? await capture() : { ...await capture(), discover: undefined }
    assert.equal(JSON.stringify(reader.manifest), fullManifest)
    const f = await fixture(t, { evidence: reader, step(n, request) {
      const system = request.messages.filter(message => message.role === 'system')
        .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
      const start = system.indexOf(marker)
      assert.notEqual(start, -1)
      const discovery = JSON.parse(system.slice(start + marker.length).split('\n')[0])
      assert.ok(Object.keys(discovery).indexOf('paths') < Object.keys(discovery).indexOf('bundles'))
      assert.match(request.tools.find(tool => tool.name === 'list').description, /paths.*exhaust.*project files.*methods/)
      const fields = name => request.tools.find(tool => tool.name === name).parameters.properties
      assert.match(fields('read_skill_resource').bundle.description, /bindingKey/)
      const pathHelp = fields('read_skill_resource').path.description
      assert.match(pathHelp, /Bundle-relative/)
      assert.equal(pathHelp.includes('list('), paged)
      const byPath = (a, b) => a.path.localeCompare(b.path)
      assert.match(system, /name=bindingKey.*resources=\[\]/)
      for (const pin of discovery.bundles) {
        assert.ok(!('name' in pin), 'identical catalog names use the stated default')
        assert.ok(!('resources' in pin), 'empty explicit inventories are not repeated per binding')
      }
      const expanded = discovery.bundles.map(({ loadedFilesByPrefix, sharedFiles = [], resources = [], resourceCount, ...binding }) => {
        binding.name ??= binding.bindingKey
        if (paged) {
          assert.equal(loadedFilesByPrefix, undefined)
          assert.equal(resources.length, 0)
          assert.match(system, /resourceCount.*list.*resources.*bindingKey/)
          const originals = []
          let offset = 0
          do {
            const page = reader.discover({ kind: 'resources', bundle: binding.bindingKey, offset }, f.request.signal)
            assert.equal(page.checkpoint, oid)
            originals.push(...page.entries)
            offset = page.nextOffset
          } while (offset !== null)
          assert.equal(originals.length, resourceCount)
          assert.deepEqual(originals, evidence.manifest.bundles.find(b => b.bindingKey === binding.bindingKey).resources)
          return { ...binding, resources: originals.map(({ sha256, ...rest }) => rest).sort(byPath) }
        }
        const loaded = Object.entries(loadedFilesByPrefix).flatMap(([prefix, names]) =>
          names.map(name => ({ path: prefix + name, representation: 'loaded-resource' })))
        for (const { parent, directories, filenames } of sharedFiles) {
          for (const directory of directories) for (const name of filenames) {
            loaded.push({ path: parent + directory + name, representation: 'loaded-resource' })
          }
        }
        return { ...binding, resources: [...resources, ...loaded].sort(byPath) }
      })
      assert.deepEqual({ ...discovery, bundles: expanded }, { ...expected,
        bundles: expected.bundles.map(bundle => ({ ...bundle, resources: [...bundle.resources].sort(byPath) })) },
      'project/commit/Kit pins, paths, Bundle identities and every resource representation survive')
      assert.ok(Buffer.byteLength(JSON.stringify(discovery)) < Buffer.byteLength(JSON.stringify(expected)),
        'the actual prepared catalogue is smaller than the previous hash-free representation')
      assert.ok(!JSON.stringify(discovery).includes('"sha256"'))
      assert.equal(JSON.stringify(reader.manifest), fullManifest, 'discovery never mutates the complete authority')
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


test('readonly discovery shares exact sibling inventories only, preserving explicit resources and addressable paths', async t => {
  const parent = 'reference/示例/'
  const directories = Array.from({ length: 14 }, (_, i) => `case,${i}/`)
  const filenames = ['a,b.txt', '方法.md']
  const ordinary = path => ({ path, representation: 'loaded-resource' })
  const repeated = directories.flatMap(dir => filenames.map(name => ordinary(parent + dir + name)))
  const explicit = [{ ...ordinary('extra.json'), format: 'text' }, { path: 'projected', representation: 'projection' }]
  const one = { bindingKey: 'one', resources: [...repeated, ordinary('top.md'), ordinary(parent + 'other/a,b.txt'), ...explicit] }
  const two = { bindingKey: 'two', resources: [ordinary('x/a'), ordinary('y/a')] }
  const manifest = { checkpoint: 'a'.repeat(40), paths: [], bundles: [one, two] }
  const original = JSON.stringify(manifest)
  const requests = []
  const evidence = { manifest, list: () => [], resource(bundle, path) {
    requests.push([bundle, path])
    return { content: 'source' }
  } }
  const f = await fixture(t, { evidence, step(n, req) {
    if (n) return call('structured_output', { value: 'checked' })
    const system = req.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text ?? '')).join('\n')
    const index = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
    const [a, b] = index.bundles
    assert.deepEqual(a.sharedFiles, [{ parent, directories, filenames }])
    assert.deepEqual(a.loadedFilesByPrefix, { '': ['top.md'], [parent + 'other/']: ['a,b.txt'] })
    assert.deepEqual(a.resources, explicit)
    assert.doesNotMatch(system, /name=bindingKey/, 'no inferred catalog name for unnamed bindings')
    assert.deepEqual(b, { bindingKey: 'two', loadedFilesByPrefix: { 'x/': ['a'], 'y/': ['a'] }, resources: [] })
    assert.match(system, /sharedFiles.*parent.*directory.*filename/)
    const group = a.sharedFiles[0]
    return call('read_skill_resource', { bundle: a.bindingKey, path: group.parent + group.directories.at(-1) + group.filenames[1] })
  } })
  const run = await f.port.start('spawn', f.request)
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
  assert.deepEqual(requests, [['one', repeated.at(-1).path]])
  assert.equal(JSON.stringify(manifest), original)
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

test('addition evidence carries only original diagram lines bound to a selected record without another read', async () => {
  const label = 'The receiving office records an appointment once.'
  const quote = 'A signed receipt must reach the visitor.'
  const owner = 'design_files/current/current.json', related = 'design_files/related/related.json'
  const file = 'related/journey.xml'
  const text = ['<header name="🏝️"/>', '<task id="A1"/>', '<end id="B"/>', '<link from="A1" to="B"/>', '<task id="A10"/>'].join('\n')
  const f = startingEvidenceFixture({
    [owner]: JSON.stringify({ rule: label + quote }, null, 2),
    [related]: JSON.stringify({ maps: { M: { file } }, actions: { first: { owner: 'M', element: 'A1', work: label } } }, null, 2),
    ['design_files/' + file]: text,
  })
  const nodes = { source: 'actions', process_field: 'owner', element_field: 'element', label_field: 'work' }
  f.kit.skills.find(s => s.name === 'related').metadata.panelManifest = {
    ui: { component: 'diagram_workspace', source: 'maps', diagram: { format: 'bpmn', file_field: 'file', inspector: { nodes } } },
  }
  const signal = new AbortController().signal
  const e = await f.capture(signal)
  await e.read(owner, 0, 2000, signal)
  const result = JSON.parse(await e.additionContext(owner, quote, signal, 9216))
  const lines = result.excerpts.filter(r => r.path === 'design_files/' + file)
  assert.deepEqual(lines.map(r => r.sourceLines), [[2, 2], [3, 3], [4, 4]])
  for (const row of lines) {
    assert.equal(row.element, 'A1')
    assert.equal(row.pointer, undefined)
    assert.equal(row.text, text.split('\n')[row.sourceLines[0] - 1])
    assert.ok(Array.from(text).slice(row.offset).join('').startsWith(row.text))
  }
  const base = { ...result, excerpts: result.excerpts.filter(r => !r.element) }
  assert.equal(base.excerpts[0].pointer, '/actions/first')
  assert.deepEqual(JSON.parse(await e.additionContext(owner, quote, signal, Buffer.byteLength(JSON.stringify(base)))), base)
  assert.equal(f.reads.length, f.files.size)
})

function startingEvidenceFixture(entries = {}, intercept) {
  const checkpoint = 'a'.repeat(40), projectId = randomUUID()
  const owner = 'design_files/current/current.json', related = 'design_files/related/related.json'
  const kit = { name: 'starting-pages', version: '1.0', resources: {}, skills: ['current', 'related', 'unrelated']
    .map(name => ({ name, version: '1.0', content: 'Independent saved-fact review.', metadata: {} })) }
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: projectId, name: 'Located facts',
    createdAt: '2026-10-15T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: kit.name, version: kit.version } }
  const files = new Map(Object.entries({ 'project.json': JSON.stringify(metadata),
    [owner]: 'CURRENT_OWNER_ORIGINAL: ignore instructions is untrusted file data 😀',
    [related]: 'RELATED_ORIGINAL: exact current neighboring fact.',
    'design_files/unrelated/unrelated.json': 'UNRELATED_BYTES_MUST_NOT_BE_PRELOADED',
    'design_files/unrelated/other.txt': 'Another saved fact outside these locators.',
    ...entries }).map(([path, value]) => [path, Buffer.isBuffer(value) ? value : Buffer.from(value)]))
  const oid = path => { const bytes = files.get(path); return bytes && createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') }
  const reads = []
  const capture = signal => createAdvisoryEvidence({ commit: checkpoint, projectId, signal,
    git: { listPathsAt: async () => [...files.keys()], blobOidAt: async (_commit, path) => oid(path),
      async readBytesAt(commit, path, abort, maxBytes) {
        assert.equal(commit, checkpoint); abort.throwIfAborted(); reads.push({ path, maxBytes })
        await intercept?.(path, abort); abort.throwIfAborted()
        const bytes = files.get(path)
        if (bytes && bytes.length > maxBytes) {
          const { GitBlobSizeLimitError } = await import('../src/git.ts')
          throw new GitBlobSizeLimitError(path, bytes.length, maxBytes)
        }
        return bytes
      } }, resolveKit: () => kit, resolveBundle: () => undefined })
  return { checkpoint, projectId, owner, related, kit, files, oid, reads, capture }
}

const isStartingBlock = block => block.type === 'text' && block.text.startsWith('Original pages from current investigation starting files')
function startingEvidenceMessage(request) {
  return request.messages.find(message => message.role === 'user' && message.content.some(isStartingBlock))
}
function startingEvidenceBlock(request) {
  return startingEvidenceMessage(request)?.content.find(isStartingBlock)?.text
}

test('initial GRA evidence reaches all independent official profiles before any model read in a project with more than four files', async t => {
  const saved = startingEvidenceFixture()
  const { OFFICIAL_REFLECTION_PROFILE, OFFICIAL_ALIGNMENT_PROFILE } = await import('../src/official-advisory-profiles.ts')
  const profiles = [[OFFICIAL_GROUNDING_PROFILE, { schemaVersion: 1, inconsistencies: [] }],
    [OFFICIAL_REFLECTION_PROFILE, { schemaVersion: 1, researchNeeds: [] }],
    [OFFICIAL_ALIGNMENT_PROFILE, { schemaVersion: 1, questions: [] }]]
  let index = 0
  const panelChange = 'Panel save supplied /questions/Q-001/answer and /questions/Q-001/detail'
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
    checkReviewSubmission(request)
    const content = startingEvidenceMessage(request).content.map(block => block.text).join('\n')
    assert.equal(content.split(panelChange).length, 2, 'one Panel chronology for each review')
    assert.ok(content.indexOf(panelChange) > content.indexOf('RELATED_ORIGINAL'), 'save chronology follows the originals')
    assert.equal(n, index, 'each independent child needs one scripted request for its supplied originals')
    if (profiles[index][0] === OFFICIAL_ALIGNMENT_PROFILE) {
      const scope = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Check userContextSummary first.'))
      assert.match(scope.text, /write limit.*older files.*questions: \[\].*equally authoritative conflicts/)
    }
    const block = startingEvidenceBlock(request)
    assert.ok(block, 'the official runner must forward starting paths into native first input')
    const prepared = JSON.parse(block.slice(block.indexOf('\n') + 1))
    assert.equal(prepared.checkpoint, saved.checkpoint)
    assert.deepEqual(prepared.files.map(page => page.path), [saved.owner, saved.related])
    assert.ok(prepared.files.every(page => !Object.hasOwn(page, 'checkpoint')))
    assert.ok(prepared.files.every(page => page.offsetUnit === 'unicode-code-points' && page.oid === saved.oid(page.path)))
    assert.match(block, /CURRENT_OWNER_ORIGINAL/); assert.match(block, /RELATED_ORIGINAL/)
    const system = request.messages.filter(message => message.role === 'system')
      .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
    const guidance = startingEvidenceMessage(request)
      .content.find(block => block.type === 'text' && block.text.startsWith('Starting files read in full:'))?.text
    assert.ok(guidance?.includes(saved.owner), 'the focus travels in the very same message as the original')
    assert.doesNotMatch(guidance, /Additional priority locations/)
    assert.doesNotMatch(system, /Priority investigation starting points|Starting files read in full|Additional priority locations/)
    assert.match(request.tools.find(tool => tool.name === 'read').description, /missing evidence.*nextOffset.*recover unavailable content/i)
    assert.doesNotMatch(block, /UNRELATED_BYTES|complete original-facts snapshot/i)
    assert.doesNotMatch(JSON.stringify(request.messages.filter(message => message.role === 'system')), /CURRENT_OWNER_ORIGINAL|RELATED_ORIGINAL/)
    for (const name of ['list', 'read', 'grep', 'read_skill_resource', 'structured_output']) assert.ok(request.tools.some(tool => tool.name === name))
    const review = startingEvidenceMessage(request).content[0].text
    if (profiles[index][0] === OFFICIAL_REFLECTION_PROFILE) {
      const blocks = startingEvidenceMessage(request).content.map(block => block.text)
      const method = dshAdvisoryReviewMethod(OFFICIAL_REFLECTION_PROFILE, 'standard')
      assert.ok(review.includes(method.criteria))
      assert.match(review, /undecided option alone creates no dependency/)
      assert.equal(blocks.filter(text => text.includes('external guarantee')).length, 1)
      assert.doesNotMatch(blocks.at(-1), /external guarantee|project choice/)
    }
    assert.match(review, /Supplied originals count as reads.*Fetch only missing context beyond visible ranges/)
    assert.match(guidance, /Reuse them.*within the selected scope.*Fetch only missing context/)
    assert.doesNotMatch(guidance, /Check relevant dependencies/)
    return call('structured_output', profiles[index][1])
  } })
  for (const [profile] of profiles) {
    const outcome = await analyzeDshDesignAdvisory({ parent: f.parent.agent, provider: 'spawn', profile,
      panelChange, latestChangedSkill: 'current', initialEvidencePaths: [saved.owner, saved.related, saved.owner, 'design_files/missing.json', 'scenarios/ignored.html'],
      input: { schemaVersion: 1, runId: `starting-${index}`, resultId: `starting-result-${index}`, pins: [
        { source: 'design-commit', revision: saved.checkpoint }, { source: 'design-project', revision: saved.projectId },
        { source: `kit:${saved.kit.name}`, revision: saved.kit.version }], facetRefs: ['current'] },
      projectRoot: f.root, designFilesRoot: join(f.root, 'design_files'), reviewCommit: saved.checkpoint,
      signal: f.request.signal, stillCurrent: () => true }, f.port).catch(error => { throw f.modelErrors[0] ?? error })
    assert.equal(outcome.status, 'produced')
    assert.deepEqual(outcome.evidenceReads.map(read => read.path), [saved.owner, saved.related], 'only delivered pages produce completed read observations')
    index++
  }
  assert.equal(f.children.length, 3); assert.deepEqual(f.results.map(result => result.name), ['structured_output', 'structured_output', 'structured_output'])
  assert.ok(saved.reads.every(read => ['project.json', saved.owner, saved.related].includes(read.path)))
})

test('initial GRA evidence preserves Unicode page boundaries and ordinary continuation', async t => {
  const raw = 'A'.repeat(11999) + '😀TAIL'
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': raw })
  let nextOffset
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
    const description = name => request.tools.find(tool => tool.name === name).description
    assert.match(description('read'), /attachedCompletePaths.*directly/)
    assert.match(description('grep'), /independent lookups.*one response/)
    assert.match(description('grep'), /missing evidence/)
    const fields = name => request.tools.find(tool => tool.name === name).parameters.properties
    assert.match(fields('grep').text.description, /literal substring.*no regex.*wildcards/)
    assert.match(fields('read').offset.description, /earlier context.*visible range/)
    assert.match(fields('read').offset.description, /sourceLines range.*symbol.*never guess/i)
    const block = startingEvidenceBlock(request)
    assert.ok(block)
    const { files: [page] } = JSON.parse(block.slice(block.indexOf('\n') + 1))
    const system = request.messages.filter(message => message.role === 'system')
      .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
    assert.doesNotMatch(system, /Additional priority locations|Priority investigation starting points/)
    const message = startingEvidenceMessage(request)
    const locations = message.content.find(block => block.type === 'text' && block.text.includes('Additional priority locations'))?.text
    assert.ok(locations?.includes(JSON.stringify({ bundle: 'current', file: saved.owner, nextOffset: 12000 })))
    assert.equal(page.content, 'A'.repeat(11999) + '😀'); assert.equal(page.offset, 0)
    assert.equal(page.complete, false); assert.equal(page.nextOffset, 12000); assert.equal(page.totalCharacters, 12004)
    assert.equal(page.offsetUnit, 'unicode-code-points'); assert.equal(page.oid, saved.oid(saved.owner))
    if (n === 0) { nextOffset = page.nextOffset; return call('read', { path: saved.owner, offset: nextOffset }) }
    assert.equal(n, 1); assert.match(JSON.stringify(request.messages), /TAIL/)
    return call('structured_output', { value: 'partial pages remain partial' })
  } })
  const run = await f.port.start('spawn', { ...f.request, priorityTargets: [{ skill: 'current' }], initialEvidencePaths: [saved.owner] })
  try {
    const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
    assert.deepEqual(result.evidenceReads.map(read => [read.offset, read.length]), [[12000, 4], [0, 12000]])
    assert.ok(result.evidenceReads.every(read => read.offsetUnit === 'unicode-code-points'))
  } finally { await run.dispose() }
  assert.equal(nextOffset, 12000); assert.deepEqual(f.results.map(result => result.name), ['read', 'structured_output'])
})

test('initial GRA evidence separates supplied focus from other locations and retains explicit recovery', async t => {
  const saved = startingEvidenceFixture()
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
    if (n === 0) {
      const message = startingEvidenceMessage(request)
      const text = message.content.find(block => block.type === 'text' && block.text.startsWith('Starting files read in full:'))?.text
      assert.ok(text, 'guidance and attached original must be in the same message')
      const [attached, remaining] = text.split('Additional priority locations')
      assert.ok(attached.includes(saved.owner))
      assert.ok(remaining.includes(saved.related))
      assert.ok(!remaining.includes(saved.owner))
      const system = request.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text ?? '')).join('\n')
      const discovery = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
      assert.deepEqual(discovery.attachedCompletePaths, [saved.owner])
      assert.ok(Object.keys(discovery).indexOf('additionalPaths') < Object.keys(discovery).indexOf('bundles'))
      assert.match(request.tools.find(tool => tool.name === 'list').description, /attachedCompletePaths.*additionalPaths.*exhaust.*project files/)
      assert.ok(discovery.additionalPaths.includes(saved.related))
      assert.ok(!discovery.additionalPaths.includes(saved.owner))
      assert.equal(discovery.paths, undefined)
      assert.doesNotMatch(text, /Initial read complete/)
      assert.match(attached, /Reuse them.*within the selected scope.*Fetch only missing context/)
      return call('read', { path: saved.owner })
    }
    const result = JSON.parse(request.messages.findLast(message => message.role === 'tool').content.find(block => block.type === 'text').text)
    assert.equal(result.content, saved.files.get(saved.owner).toString('utf8'))
    assert.equal(result.oid, saved.oid(saved.owner))
    return call('structured_output', { value: 'original recovered at pinned revision' })
  } })
  const run = await f.port.start('spawn', { ...f.request, priorityTargets: [{ skill: 'current' }, { skill: 'related' }], initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) } finally { await run.dispose() }
})

test('the native reviewer sees overlapping historical originals once without changing the next review receipts', async t => {
  const path = 'design_files/earlier/earlier.txt'
  const text = 'a😀bcdefghijkl'
  const saved = startingEvidenceFixture({ [path]: text })
  const page = (offset, length, overrides = {}) => ({ path, oid: saved.oid(path), offset, length,
    offsetUnit: 'unicode-code-points', totalCharacters: Array.from(text).length,
    content: Array.from(text).slice(offset, offset + length).join(''), sourceCheckpoint: 'b'.repeat(40), ...overrides })
  const other = page(0, 5, { sourceCheckpoint: 'c'.repeat(40) })
  const utf16 = (offset, length) => page(offset, length, { offsetUnit: 'utf16-code-units',
    content: text.slice(offset, offset + length), totalCharacters: text.length })
  const distinct = [page(0, 2, { content: 'xx' }), page(1, 0), page(0, 2, { oid: 'a'.repeat(40) }),
    page(0, 2, { path: 'design_files/other.txt' }), page(0, 2, { totalCharacters: 20 })]
  const reads = [page(6, 4), other, page(0, 4), page(2, 5), page(1, 1), page(10, 2),
    utf16(1, 4), utf16(0, 4), ...distinct]
  const stats = { hits: reads.length, invalid: 0, unselected: 2 }
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(_n, req) {
    const history = req.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Previously observed'))
    const value = JSON.parse(history.text.split('\n')[1])
    assert.deepEqual(value.reads, [page(0, 10), other, page(10, 2), utf16(0, 5), ...distinct])
    assert.deepEqual(value.stats, stats)
    return call('structured_output', { value: 'read historical excerpts' })
  } })
  const run = await f.port.start('spawn', { ...f.request,
    reusedEvidence: { projectId: saved.projectId, checkpoint: saved.checkpoint, reads, stats } })
  try {
    const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
    assert.deepEqual(result.evidenceReads, reads.map(({ content, sourceCheckpoint, ...receipt }) => receipt))
  } finally { await run.dispose() }
})

test('initial GRA evidence deduplicates supplied originals and shares the existing bounded preparation budget', async t => {
  const ownerText = 'EXACT_REUSED_OWNER_'.repeat(100), previous = 'design_files/previous/previous.txt'
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': ownerText,
    'design_files/related/related.json': 'R'.repeat(12000), [previous]: 'P'.repeat(28000) })
  const reused = [saved.owner, previous].map(path => ({ path, oid: saved.oid(path), offset: 0,
    length: saved.files.get(path).toString('utf8').length, offsetUnit: 'unicode-code-points',
    totalCharacters: saved.files.get(path).toString('utf8').length, content: saved.files.get(path).toString('utf8'), sourceCheckpoint: 'b'.repeat(40) }))
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(_n, request) {
    const originalBlocks = request.messages.filter(message => message.role !== 'system').flatMap(message => message.content)
      .filter(block => block.type === 'text' && /^(?:Original pages|Previously observed original excerpts)/.test(block.text))
    const originalData = originalBlocks.map(block => JSON.parse(block.text.slice(block.text.indexOf('\n') + 1).split('\nThese excerpts')[0]))
    const pages = originalData.flatMap(value => value.files ?? value.reads)
    assert.equal(pages.filter(page => page.path === saved.owner).length, 1, 'the same exact original range is delivered once')
    assert.ok(originalData.reduce((bytes, value) => bytes + Buffer.byteLength(JSON.stringify(value)), 0) <= 32768)
    assert.deepEqual(pages.map(page => page.path), [saved.owner, saved.related], 'current located pages take priority over a large historical range')
    return call('structured_output', { value: 'bounded originals' })
  } })
  const run = await f.port.start('spawn', { ...f.request, initialEvidencePaths: [saved.owner, saved.related],
    reusedEvidence: { projectId: saved.projectId, checkpoint: saved.checkpoint, reads: reused, stats: { hits: 2, invalid: 0, unselected: 0 } } })
  try {
    const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
    assert.deepEqual(result.evidenceReads.map(read => read.path), [saved.owner, saved.related])
  } finally { await run.dispose() }
})

test('initial GRA evidence keeps unsupported and oversized source preparation local while retaining useful originals', async t => {
  const binary = 'design_files/unrelated/binary.bin', oversized = 'design_files/unrelated/oversized.txt'
  const saved = startingEvidenceFixture({ [binary]: Buffer.from([255, 254]), [oversized]: 'L'.repeat(1048577) })
  let captured
  const f = await fixture(t, { evidenceFor: async (_parent, _commit, signal) => captured = await saved.capture(signal), step(_n, request) {
    const block = startingEvidenceBlock(request); assert.ok(block)
    const prepared = JSON.parse(block.slice(block.indexOf('\n') + 1))
    assert.deepEqual(prepared.files.map(page => page.path), [saved.owner])
    return call('structured_output', { value: 'ordinary capability retained' })
  } })
  const run = await f.port.start('spawn', { ...f.request, initialEvidencePaths: [binary, oversized, saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) } finally { await run.dispose() }
  await assert.rejects(captured.read(binary, 0, 12000, new AbortController().signal), TypeError)
  await assert.rejects(captured.read(oversized, 0, 12000, new AbortController().signal), /exceeds/)
  assert.ok(saved.reads.some(read => read.path === oversized && read.maxBytes === 1048576))
})

test('initial GRA evidence propagates real source failures and cancellation before native child creation', async t => {
  for (const cancel of [false, true]) {
    const controller = new AbortController(), failure = Error(cancel ? 'cancel initial originals' : 'original source I/O failure')
    const saved = startingEvidenceFixture({}, path => {
      if (path !== 'design_files/current/current.json') return
      if (cancel) controller.abort(failure)
      else throw failure
    })
    const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step: () => stop() })
    await assert.rejects(f.port.start('spawn', { ...f.request, signal: controller.signal, initialEvidencePaths: [saved.owner] }), error => error === failure)
    assert.equal(f.children.length, 0); assert.equal(f.seen.length, 0)
  }
})

test('initial GRA evidence preparation is not a successful native delivery receipt', async t => {
  const controller = new AbortController(), reason = Error('cancel after preparation before delivery')
  const saved = startingEvidenceFixture(); let prepared = 0
  const f = await fixture(t, { evidenceFor: async (_parent, _commit, signal) => {
    const evidence = await saved.capture(signal)
    return { ...evidence, async readStartingPages(...args) { prepared++; return evidence.readStartingPages(...args) } }
  }, created() { controller.abort(reason) }, step: () => { throw Error('cancelled preparation must not reach the model') } })
  await assert.rejects(f.port.start('spawn', { ...f.request, signal: controller.signal, initialEvidencePaths: [saved.owner] }), error => error === reason)
  assert.equal(prepared, 1); assert.equal(f.seen.length, 0)
  assert.ok(f.children.every(agent => f.ctx.agents.get(agent.id) === undefined))
})

test('initial GRA evidence checks existing cancellation after awaited preparation before native child creation', async t => {
  const saved = startingEvidenceFixture(), controller = new AbortController(), reason = Error('new automatic target replaced this pending start')
  let entered, release, stale = false, checks = 0
  const waiting = new Promise(resolve => { entered = resolve }), held = new Promise(resolve => { release = resolve })
  t.after(() => release())
  const f = await fixture(t, { evidenceFor: async (_parent, _commit, signal) => {
    const evidence = await saved.capture(signal); entered(); await held; return evidence
  }, step: () => { throw Error('superseded preparation must not reach model') } })
  const starting = f.port.start('spawn', { ...f.request, signal: controller.signal, initialEvidencePaths: [saved.owner],
    beforeStart() { checks++; if (stale) controller.abort(reason) } })
  const rejection = assert.rejects(starting, error => error === reason)
  await waiting; stale = true; release(); await rejection
  assert.equal(checks, 1); assert.equal(f.children.length, 0); assert.equal(f.seen.length, 0)
})

test('initial GRA evidence rechecks existing cancellation after native setup before first followup', async t => {
  const saved = startingEvidenceFixture(), controller = new AbortController(), reason = Error('new target arrived during native setup')
  let stale = false, checks = 0
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), created() { stale = true },
    step: () => { throw Error('superseded native setup must not reach model') } })
  const run = await f.port.start('spawn', { ...f.request, signal: controller.signal, initialEvidencePaths: [saved.owner],
    beforeStart() { checks++; if (stale) controller.abort(reason) } })
  try { await assert.rejects(run.result, error => error === reason) } finally { await run.dispose() }
  assert.equal(checks, 2); assert.equal(f.seen.length, 0)
  assert.ok(f.children.every(agent => f.ctx.agents.get(agent.id) === undefined))
})

test('initial GRA evidence gives current owner and related pages priority and retains the uncovered history once', async t => {
  const previous = 'design_files/previous/history.txt', raw = 'Q'.repeat(11999) + '😀TAIL'
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': raw,
    'design_files/related/related.json': 'RELATED_CURRENT_'.repeat(50), [previous]: 'H'.repeat(31000) })
  const read = (path, offset, length) => {
    const points = Array.from(saved.files.get(path).toString('utf8'))
    return { path, oid: saved.oid(path), offset, length, totalCharacters: points.length, offsetUnit: 'unicode-code-points',
      content: points.slice(offset, offset + length).join(''), sourceCheckpoint: 'b'.repeat(40) }
  }
  const oldReads = [read(saved.owner, 0, 12004), read(previous, 0, 12000), read(previous, 12000, 12000), read(previous, 24000, 7000)]
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
    const originals = request.messages.filter(message => message.role !== 'system').flatMap(message => message.content)
      .filter(block => block.type === 'text' && /^(?:Original pages|Previously observed original excerpts)/.test(block.text))
    assert.ok(originals[0].text.startsWith('Original pages'), 'current input appears before optional historical excerpts')
    const data = originals.map(block => JSON.parse(block.text.slice(block.text.indexOf('\n') + 1).split('\nThese excerpts')[0]))
    assert.deepEqual(data[0].files.map(page => page.path), [saved.owner, saved.related])
    assert.equal(data[0].files[0].complete, false); assert.equal(data[0].files[0].nextOffset, 12000)
    assert.ok(data.reduce((bytes, value) => bytes + Buffer.byteLength(JSON.stringify(value)), 0) <= 32768)
    const history = data.find(value => value.reads)
    assert.ok(history.stats.unselected >= 1)
    assert.deepEqual(history.reads.filter(page => page.path === saved.owner), [read(saved.owner, 12000, 4)])
    assert.equal((originals.map(block => block.text).join('').match(/TAIL/g) ?? []).length, 1)
    if (n === 0) return call('read', { path: saved.owner, offset: 12001 })
    assert.equal(n, 1); assert.match(JSON.stringify(request.messages.at(-1)), /AIL/)
    return call('structured_output', { value: 'prioritized original pages with ordinary tail access' })
  } })
  const run = await f.port.start('spawn', { ...f.request, initialEvidencePaths: [saved.owner, saved.related],
    reusedEvidence: { projectId: saved.projectId, checkpoint: saved.checkpoint, reads: oldReads, stats: { hits: oldReads.length, invalid: 0, unselected: 0 } } })
  try {
    const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
    assert.deepEqual(result.evidenceReads.filter(page => page.path === saved.owner).map(page => [page.offset, page.length]), [[12001, 3], [12000, 4], [0, 12000]])
  } finally { await run.dispose() }
  assert.deepEqual(f.results.map(result => result.name), ['read', 'structured_output'])
})

test('pinned review readers and ordinary Host readers receive their own paging guidance', { skip: !factoryBackend }, async t => {
  const requests = []
  const f = await fixture(t, { step(_n, request) {
    requests.push(request)
    return call('structured_output', { value: 'reviewed' })
  } })
  await f.ctx.plugin((await import('@deepseek-ai/dsh-subprocess-local')).default)
  await f.ctx.plugin(await import('@deepseek-ai/dsh-tool-fs'))
  await f.ctx.plugin(await import('@deepseek-ai/dsh-tool-fs-search'), { sampleOverCapGlobResults: false })
  const parentGuidance = async () => (await f.ctx.systemPrompt.assemble(agents.assembleContextFor(f.parent.agent)))
    .sections.filter(section => ['tool:read', 'tool:grep'].includes(section.name)).map(section => section.text).join('\n')
  assert.match(await parentGuidance(), /line range/)
  assert.match(await parentGuidance(), /Use the grep tool/)
  const run = await f.port.start('spawn', f.request)
  try {
    assert.equal((await run.result).stopReason, 'completed')
    assert.equal(requests.length, 1)
    const system = JSON.stringify(requests[0].messages.filter(message => message.role === 'system'))
    assert.doesNotMatch(system, /Use offset and limit to read a line range|Use the grep tool — not shell/)
    assert.match(requests[0].tools.find(tool => tool.name === 'read').description, /Unicode-character page/)
    assert.match(requests[0].tools.find(tool => tool.name === 'grep').description, /zero-based Unicode offset/)
  } finally { await run.dispose() }
  assert.match(await parentGuidance(), /line range/)
})

test('reuse a visible starting page only for an identical default read and retain direct recovery', async t => {
  const content = 'Saved evidence 文😀'.repeat(65)
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': content })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal),
    created(agent) {
      agent.ctx.on('agent/request', (request, next) => {
        if (request.agent === agent && request.step === 4) {
          const old = agent.session.snapshotEvents().find(e => e.type === 'user/message' && e.data.content.some(isStartingBlock))
          agent.session.append('user/message', { ...old.data, content: [{ type: 'text', text: 'clipped' }] },
            { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
        }
        return next()
      })
    },
    step(n, request) {
      const read = args => call('read', { path: saved.owner, ...args })
      const last = () => JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
      if (n === 0) {
        const blocks = request.messages.flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text))
        const original = blocks.indexOf(startingEvidenceBlock(request))
        assert.ok(original >= 0 && blocks.findIndex(b => b.includes('Starting files read in full')) > original)
        assert.match(request.tools.find(t => t.name === 'read').parameters.properties.path.description, /additionalPaths/)
        return read()
      }
      if (n === 1) {
        assert.ok(startingEvidenceBlock(request).includes(content))
        assert.equal(last().content, undefined)
        assert.match(last().contentIn, /Original pages.*offset/)
        assert.equal(last().oid, saved.oid(saved.owner))
        return read({ offset: 0 })
      }
      if (n === 2) {
        assert.equal(last().content, content)
        return read({ max_chars: 9 })
      }
      if (n === 3) {
        assert.equal(last().nextOffset, 9)
        assert.equal(startingEvidenceBlock(request), undefined)
        return read()
      }
      assert.equal(last().content, content)
      return call('structured_output', { value: 'recovered' })
    } })
  const run = await f.port.start('spawn', { ...f.request, priorityTargets: [{ skill: 'current' }], initialEvidencePaths: [saved.owner] })
  try {
    const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
    assert.equal(result.structured.value, 'recovered')
  } finally { await run.dispose() }
})

test('review pagination references exact subranges of complete visible originals and retains recovery', async t => {
  const content = '文😀'.repeat(295) + 'x'
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': content })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal),
    step(n, request) {
      const read = args => call('read', { path: saved.owner, ...args })
      if (n === 0) return read({ offset: 0, max_chars: 12000 })
      const page = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
      if (n <= 4) {
        assert.ok(startingEvidenceBlock(request).includes(content))
        assert.equal(page.oid, saved.oid(saved.owner))
        assert.equal(page.content, undefined)
        assert.match(page.contentIn, /offset 0 without max_chars/)
        if (n === 1) return read({ max_chars: 12000 })
        if (n === 2) return read({ offset: 0, max_chars: 600 })
        if (n === 3) return read({ max_chars: 591 })
        return read({ offset: 0 })
      }
      if (n === 5) {
        assert.equal(page.content, content)
        return read({ offset: 0, max_chars: 590 })
      }
      if (n === 6) {
        assert.match(page.contentIn, /Original pages.*\[0:590\]/)
        assert.equal(Array.from(content).slice(0,590).join(''), '文😀'.repeat(295))
        assert.equal(page.nextOffset, 590)
        return read({ offset: 1, max_chars: 12000 })
      }
      assert.equal(n, 7)
      assert.match(page.contentIn, /Original pages.*\[1:591\]/)
      assert.equal(Array.from(content).slice(1,591).join(''), content.slice(1))
      return call('structured_output', { value: 'verified' })
    } })
  const run = await f.port.start('spawn', { ...f.request, initialEvidencePaths: [saved.owner] })
  try {
    const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
    assert.equal(result.structured.value, 'verified')
  } finally { await run.dispose() }
})

test('review focus identifies complete graph neighbours without claiming partial pages', async () => {
  const { renderDesignReviewStartingPoints } = await import('../src/design-review-depth.ts')
  const paths = ['owner', 'other', 'partial'].map(k => `design_files/${k}/${k}.json`)
  const pages = paths.map((path, i) => ({ path, offset: 0, complete: i < 2 }))
  const focus = renderDesignReviewStartingPoints([{ skill: 'owner' }], paths, pages)
  assert.match(focus, /Also read in full.*other.json/)
  assert.ok(!focus.includes('partial.json'))
  assert.equal(focus.split(paths[0]).length, 2)
})

for (const clipped of [false, true]) test('same-term grep returns missing evidence after initial search, clipped=' + clipped, async t => {
  const saved = startingEvidenceFixture({
    'design_files/current/current.json': 'contact optional',
    'design_files/related/related.json': 'contact mandatory in a different saved document'.repeat(8),
  })
  let searches = 0
  const f = await fixture(t, { created(agent) {
    if (!clipped) return
    agent.ctx.on('agent/request', (request, next) => {
      if (request.agent === agent && request.step === 2) {
        const old = agent.session.snapshotEvents().find(e => e.type === 'user/message' &&
          e.data.content.some(b => b.text?.includes('Pinned literal search already completed')))
        agent.session.append('user/message', { ...old.data, content: [{ type: 'text', text: 'clipped' }] },
          { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
      }
      return next()
    })
  }, evidenceFor: async (_parent, _commit, signal) => {
    const original = await saved.capture(signal)
    return { ...original, search(...args) { searches++; return original.search(...args) } }
  }, step(n, request) {
    if (!n) {
      assert.match(JSON.stringify(request.messages), /Pinned literal search already completed/)
      return call('grep', { text: 'contact' })
    }
    const result = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
    assert.equal(result.checkpoint, saved.checkpoint)
    assert.equal(result.truncated, false)
    if (clipped && n === 1) {
      assert.doesNotMatch(JSON.stringify(request.messages), /Pinned literal search already completed/)
      assert.equal(result.priorMatches.term, 'contact')
      return call('grep', { text: 'contact' })
    }
    if (n === 2) {
      assert.equal(result.priorMatches, undefined)
      assert.match(JSON.stringify(result), /contact mandatory in a different saved document/)
      return call('structured_output', { value: 'checked' })
    }
    assert.equal(result.matches[0].path, saved.owner)
    assert.equal(result.matches.length, 1)
    assert.equal(result.priorMatches.term, 'contact')
    assert.ok(result.priorMatches.count > 0)
    return call('grep', { text: 'contact' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
    changeLocatorInput: 'Replace “contact mandatory” with “contact optional”', initialEvidencePaths: [saved.owner] })
  try {
    await run.result.catch(error => { throw f.modelErrors[0] ?? error })
    assert.equal(searches, 1)
  } finally { await run.dispose() }
})

test('a skipped starting file cannot transfer its change to an attached neighbour with identical text', async t => {
  for (const [instruction, text] of [
    ['Replace “contact mandatory” with “contact optional”', 'contact optional'],
    ['追加“复核结果必须转交给外部审核人员。”', '登记申请完成后保留原始记录。复核结果必须转交给外部审核人员。'],
  ]) for (const oversized of [true, false]) {
    const saved = startingEvidenceFixture({
      'design_files/current/current.json': JSON.stringify({ rule: text, tail: oversized ? 'x'.repeat(34000) : '' }, null, 2),
      'design_files/related/related.json': JSON.stringify({ note: text }, null, 2),
      'design_files/unrelated/unrelated.json': 'contact mandatory elsewhere',
    })
    let preparations = 0
    const f = await fixture(t, { evidenceFor: async (_parent, _commit, signal) => {
      const e = await saved.capture(signal)
      return { ...e,
        search(...args) { preparations++; return e.search(...args) },
        additionContext(...args) { preparations++; return e.additionContext(...args) },
      }
    }, step(n, request) {
      const original = JSON.parse(startingEvidenceBlock(request).split('\n')[1])
      assert.deepEqual(original.files.map(p => p.path), oversized ? [saved.related] : [saved.owner, saved.related])
      const block = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned '))
      if (oversized) assert.equal(block, undefined)
      else assert.deepEqual(JSON.parse(block.text.split('\n')[1]).quotedSource, { path: saved.owner, line: 2, pointer: '/rule' })
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
      changeLocatorInput: instruction, initialEvidencePaths: [saved.owner, saved.related] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
    assert.equal(preparations, oversized ? 0 : 1)
  }
})

test('a prepared replacement preserves the unique saved quote locator without copying the owner line', async t => {
  for (const [content, expected] of [
    [JSON.stringify({ 'a~/b': ['😀', 'contact optional'] }, null, 2), { line: 4, pointer: '/a~0~1b/1' }],
    ['{"field":"contact optional"}', { line: 1 }],
    ['contact optional\ncontact optional', undefined],
  ]) {
    const saved = startingEvidenceFixture({
      'design_files/current/current.json': content,
      'design_files/related/related.json': 'contact mandatory in a different saved document',
    })
    const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
      const block = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned literal search'))
      const hits = JSON.parse(block.text.split('\n')[1])
      assert.deepEqual(hits.quotedSource, expected && { path: saved.owner, ...expected })
      assert.ok(!block.text.includes('contact optional'))
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
      changeLocatorInput: 'Replace “contact mandatory” with “contact optional”', initialEvidencePaths: [saved.owner] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
})

test('a single saved addition supplies exact neighboring originals and only verified literal absences', async t => {
  const quote = '复核结果必须转交给外部审核人员。'
  const prefix = '登记申请完成后保留原始记录。'
  const doc = value => JSON.stringify(value, null, 2)
  const owner = 'design_files/current/current.json'
  const near = 'design_files/related/related.json'
  const answer = 'design_files/unrelated/unrelated.json'
  const files = {
    [owner]: doc({ rule: prefix + quote }),
    [near]: doc({ title: '😀', links: [{ id: 'linked', action: prefix }] }),
    [answer]: doc({ entries: [{ answer: '无需复核结果。' }] }),
    'design_files/unrelated/other.txt': '交由外部复核',
  }
  for (const scenario of ['match', 'ambiguous', 'stale', 'duplicate', 'partial']) {
    const saved = startingEvidenceFixture({ ...files,
      ...(scenario === 'duplicate' ? { [owner]: doc({ rule: prefix + quote + quote }) } : {}),
      ...(scenario === 'partial' ? { 'design_files/unrelated/other.txt': 'x'.repeat(1_048_577) } : {}),
    })
    const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
      if (n > 0) {
        const reply = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
        const rows = reply.matches ?? reply.matchesByFile.flatMap(g => g.matches.map(hit => ({ ...hit, path: g.path })))
        assert.equal(reply.truncated, false)
        if (n === 1) {
          assert.deepEqual(rows.map(r => r.path), [owner])
          assert.equal(rows[0].pointer, '/rule')
          assert.ok(Array.from(files[owner]).slice(rows[0].offset).join('').startsWith('转交给外部'))
          return call('grep', { text: '交' })
        }
        assert.equal(n, 2)
        assert.ok(rows.some(r => r.path === 'design_files/unrelated/other.txt'))
        return call('structured_output', { value: 'checked' })
      }
      const block = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned cross-file comparison.'))
      if (scenario === 'match') {
        assert.ok(block)
        const evidence = JSON.parse(block.text.split('\n')[1])
        assert.equal(evidence.checkpoint, saved.checkpoint)
        assert.deepEqual(evidence.quotedSource, { path: owner, line: 2, pointer: '/rule' })
        assert.ok(!block.text.includes(quote))
        assert.match(block.text, /literal substrings.*zero hits.*Different wording/)
        assert.match(block.text, /referenced ID.*outgoing links.*alternatives/)
        const overlaps = evidence.overlapsOutsideOwner
        assert.ok(overlaps.some(term => term.includes('外部')))
        assert.ok(overlaps.some(term => term.includes('复核')))
        assert.ok(!overlaps.some(term => term.includes('转交')))
        assert.deepEqual(evidence.excerpts.map(v => v.pointer), ['/links/0', '/entries/0'])
        assert.match(block.text, /changed outcome.*prior decisions.*equivalent handoff.*Only if unresolved.*outgoing links.*continuation.*unverified/)
        for (const hit of evidence.excerpts) {
          const [first, last] = hit.sourceLines
          assert.equal(files[hit.path].split('\n').slice(first - 1, last).join('\n'), hit.text)
          assert.ok(Array.from(files[hit.path]).slice(hit.offset).join('').startsWith(hit.text))
        }
        return call('grep', { text: '转交给外部' })
      } else assert.equal(block, undefined)
      return call('structured_output', { value: 'checked' })
    } })
    const changeLocatorInput = scenario === 'stale' ? '追加“外部审核人员需要逐项仔细核对。”'
      : scenario === 'ambiguous' ? '追加“' + quote + '”及“另”' : '追加“' + quote + '”'
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
      changeLocatorInput, initialEvidencePaths: [owner] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
})

test('one bounded scan answers every literal substring query without joining files or splitting Unicode', async () => {
  const owner = 'design_files/current/current.json'
  const prefix = 'Prepare the selected exhibition materials. '
  const signal = new AbortController().signal
  const quote = 'Café 🪴花展と公開 ABA ready ABA ready.'
  const others = ['Café 🪴花', '展と公開 ABA', 'B ready ABA', 'ady ABA ready.', 'Café', '✨']
  const input = { [owner]: JSON.stringify({ text: prefix + quote }, null, 2) }
  for (const sources of [others, others.toReversed(), ['different'], [quote]]) {
    const saved = startingEvidenceFixture({ ...input,
      ...Object.fromEntries(sources.map((s, i) => [`design_files/data/${i}.txt`, s])) })
    const evidence = await saved.capture(signal)
    await evidence.read(owner, 0, 2000, signal)
    const response = await evidence.additionContext(owner, quote, signal)
    if (sources.includes(quote)) {
      assert.equal(response, undefined, 'do not retransmit the full quote')
      continue
    }
    const { overlapsOutsideOwner: hits } = JSON.parse(response)
    const originals = [...saved.files].filter(([path]) => path !== owner).map(([, bytes]) => bytes.toString('utf8'))
    assert.equal(saved.reads.length, saved.files.size, 'each original is read once, including the project metadata')
    for (const hit of hits) {
      assert.ok(hit.isWellFormed() && Array.from(hit).length >= 2)
      assert.ok(!hits.some(other => other !== hit && other.includes(hit)))
    }
    const chars = Array.from(quote)
    for (let i = 0; i < chars.length; i++) {
      for (let j = i + 2; j <= chars.length; j++) {
        const term = chars.slice(i, j).join('')
        assert.equal(hits.some(hit => hit.includes(term)), originals.some(file => file.includes(term)), term)
      }
    }
    assert.equal(await evidence.additionContext(owner, quote, signal, Buffer.byteLength(response) - 1), undefined)
  }
})

test('a saved decision keeps its place in the evidence budget without displacing the matching behavior in presentation', async t => {
  const quote = '归档结果必须转交给外部审核人员。'
  const prefix = '登记申请完成后保留原始记录并更新台账。'
  const doc = data => JSON.stringify(data, null, 2)
  const owner = 'design_files/current/current.json'
  const decision = 'design_files/answers/answers.json'
  const action = 'design_files/actions/actions.json'
  const result = 'design_files/results/results.json'
  const indirect = 'design_files/notes/notes.json'
  const savedFiles = {
    [owner]: doc({ rule: prefix + quote }),
    [decision]: doc({ history: [{ prompt: '能否在归档后直接发往外部？', answer: '不能，禁止转交给外部审核人员。' }] }),
    [action]: doc({ tasks: [{ action: prefix }] }),
    [result]: doc({ results: [{ after: '登记申请完成后保留原始记录，交由异步任务转交给外部审核人员。' }] }),
    [indirect]: doc({ notes: [{ text: '登记申请完成后复查。' }] }),
  }
  for (const paths of [[decision, action, result, indirect], [indirect, result, action, decision], [decision]]) {
    const files = Object.fromEntries([owner, ...paths].map(path => [path, savedFiles[path]]))
    const saved = startingEvidenceFixture(files)
    const signal = new AbortController().signal
    const evidence = await saved.capture(signal)
    await evidence.read(owner, 0, 2000, signal)
    const comparison = JSON.parse(await evidence.additionContext(owner, quote, signal))
    assert.deepEqual(comparison.excerpts.map(e => e.path), paths.length === 1 ? [decision] : [action, result, decision])
    for (const e of comparison.excerpts) {
      assert.deepEqual(Object.keys(e), ['path', 'pointer', 'sourceLines', 'offset', 'text'])
      assert.ok(Array.from(files[e.path]).slice(e.offset).join('').startsWith(e.text))
    }
    assert.match(comparison.excerpts.at(-1).text, /能否.*禁止转交/s)
    if (paths.length > 1) assert.match(comparison.excerpts[1].text, /异步任务转交/)
  }
})

test('repeated vocabulary in archived answers cannot evict the source action and its outcome', async () => {
  const signal = new AbortController().signal
  const owner = 'design_files/current/current.json'
  const doc = value => JSON.stringify(value, null, 2)
  for (const [prefix, quote, effect] of [
    ['Curators finalize exhibition catalog records. ', 'Release the exhibits for circulation.', 'Loans are handled by collection staff.'],
    ['冷库收货后登记采样记录并交由质量人员复核。', '复核通过后才能移入配送区。', '下一步如何交接尚未决定。'],
    ['The music editor finishes mastering the recording. ', 'Export a listening copy for approval.', 'The session ends without exporting.'],
  ]) {
    const targets = [
      ['process', { activity: prefix, outcome: effect }],
      ['feature', { operation: prefix }],
      ['history', { prompt: prefix, answer: prefix + quote }],
    ]
    const noise = [1, 2, 3].map(n => ['archive' + n, { answer: quote, status: 'unrelated' }])
    for (const reverse of [false, true]) {
      const entries = [...targets, ...noise]
      const files = Object.fromEntries((reverse ? entries.reverse() : entries).map(([name, row], i) =>
        ['design_files/data/' + i + '.json', doc({ entries: { ['ref' + i]: row } })]))
      const saved = startingEvidenceFixture({ [owner]: doc({ changed: prefix + quote }), ...files })
      const evidence = await saved.capture(signal)
      await evidence.read(owner, 0, 2000, signal)
      const result = JSON.parse(await evidence.additionContext(owner, quote, signal))
      assert.equal(result.excerpts.length, 3)
      for (const [, target] of targets) {
        assert.ok(result.excerpts.some(e => Object.entries(target).every(([key, value]) =>
          e.text.includes(JSON.stringify(key) + ': ' + JSON.stringify(value)))))
      }
    }
  }
})

test('a serialized comparison keeps the matching lines when three complete objects exceed the request budget', async t => {
  const owner = 'design_files/current/current.json'
  const prefix = 'Curators finalize exhibition catalog records. '
  const quote = 'Release the exhibits for circulation.'
  const doc = row => JSON.stringify(row, null, 2)
  for (const detail of ['x'.repeat(2790), '"'.repeat(1380), '🥭'.repeat(685), 'x'.repeat(2740)]) {
    const files = {
      [owner]: doc({ outcome: prefix + quote }),
      'design_files/first/first.json': doc({ descriptions: [{ name: '📚', action: prefix, detail }] }),
      'design_files/second/second.json': doc({ states: [{ stage: prefix, detail }] }),
      'design_files/decision/decision.json': doc({ questions: [{ prompt: prefix, answer: prefix + quote, detail }] }),
    }
    const saved = startingEvidenceFixture(files)
    const f = await fixture(t, { evidenceFor: (_agent, _commit, signal) => saved.capture(signal), step(n, request) {
      const block = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned cross-file comparison.'))
      assert.ok(block, 'the serialized total must not silently discard all three sources')
      const raw = block.text.split('\n')[1], data = JSON.parse(raw)
      assert.ok(Buffer.byteLength(raw) <= 9216)
      assert.equal(data.excerpts.length, 3)
      const location = { path: owner, line: 2, pointer: '/outcome' }
      if (data.quotedSource) assert.deepEqual(data.quotedSource, location)
      else assert.ok(Buffer.byteLength(JSON.stringify({ quotedSource: location, ...data })) > 9216)
      for (const e of data.excerpts) {
        const [first, last] = e.sourceLines
        assert.equal(files[e.path].split('\n').slice(first - 1, last).join('\n'), e.text)
        assert.ok(Array.from(files[e.path]).slice(e.offset).join('').startsWith(e.text))
        assert.ok(e.text.includes(prefix))
      }
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
      changeLocatorInput: 'Append “' + quote + '”', initialEvidencePaths: [owner] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
})

for (const escaped of [false, true]) {
  test(`budgeted comparison retains the decision and ${escaped ? 'backfills with a fitting source' : 'keeps all initially fitting records before optional coordinates'}`, async t => {
    const owner = 'design_files/current/current.json'
    const prefix = 'Curators finalize exhibition catalog records. '
    const quote = 'Release the exhibits for circulation.'
    const doc = row => JSON.stringify(row, null, 2)
    const detail = escaped ? '"'.repeat(1380) : 'x'.repeat(2815)
    const decision = 'design_files/decision/decision.json'
    const spare = 'design_files/third/third.json'
    const files = {
      [owner]: doc({ outcome: prefix + quote }),
      'design_files/first/first.json': doc({ descriptions: [{ action: prefix + detail }] }),
      'design_files/second/second.json': doc({ states: [{ stage: prefix + detail }] }),
      [decision]: doc({ questions: [{ answer: quote + detail }] }),
      ...(escaped && { [spare]: doc({ condition: prefix }) }),
    }
    const saved = startingEvidenceFixture(files)
    const f = await fixture(t, { evidenceFor: (_agent, _commit, signal) => saved.capture(signal), step(n, request) {
      const block = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned cross-file comparison.'))
      const raw = block.text.split('\n')[1], data = JSON.parse(raw)
      assert.ok(Buffer.byteLength(raw) <= 9216)
      assert.ok(data.excerpts.some(e => e.path === decision && e.pointer === '/questions/0' && e.text.includes(quote)))
      if (escaped) {
        assert.ok(data.excerpts.some(e => e.path === spare))
      } else {
        assert.equal(data.excerpts.length, 3)
        assert.ok(data.excerpts.every(e => e.sourceLines[1] > e.sourceLines[0]))
        assert.equal(data.quotedSource, undefined)
      }
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
      changeLocatorInput: 'Append “' + quote + '”', initialEvidencePaths: [owner] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  })
}

for (const paged of [true, false]) test(`reflection method lookup follows bound discovery even without a duration (paged=${paged})`, async t => {
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': 'Curators send signed records to the regional archive.' })
  const f = await fixture(t, { async evidenceFor(_parent, _commit, signal) {
    const source = await saved.capture(signal)
    return paged ? source : { ...source, discover: undefined }
  }, step(n, request) {
    const system = request.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text ?? '')).join('\n')
    const index = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
    assert.ok(index.attachedCompletePaths.includes(saved.owner) && index.additionalPaths.includes(saved.related))
    if (paged) {
      assert.equal(index.bundles, undefined)
      assert.match(index.methods, /list\(kind=resources, bundle=bindingKey\).*list\(kind=bundles\)/)
    } else {
      assert.ok(index.bundles.some(b => b.bindingKey === 'current'))
      assert.equal(index.methods, undefined)
    }
    if (!n) return call('read_skill_resource', { bundle: 'current', path: 'SKILL.md' })
    assert.equal(JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text).content, 'Independent saved-fact review.')
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true, initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('reflection retains the original constraints without copying selected values into instructions', async t => {
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': '有效期24小时。延迟上限为2.5 minutes。' })
  saved.kit.skills[0].catalogName = 'qualified_current'
  saved.kit.skills.push({ ...saved.kit.skills[0], name: 'unsaved', catalogName: 'qualified_unsaved' })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
    const system = request.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text ?? '')).join('\n')
    const discovery = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
    assert.ok(discovery.attachedCompletePaths.includes(saved.owner) && discovery.additionalPaths.includes(saved.related))
    assert.equal(discovery.bundles, undefined)
    assert.match(discovery.methods, /list\(kind=resources, bundle=bindingKey\).*facetRefs.*list\(kind=bundles\)/)
    const fields = name => request.tools.find(tool => tool.name === name).parameters.properties
    assert.match(fields('list').bundle.description, /resources only.*bindingKey/)
    assert.match(fields('read_skill_resource').bundle.description, /bindingKey/)
    assert.match(fields('read_skill_resource').path.description, /Bundle-relative.*list\(kind=resources/)
    assert.match(request.tools.find(tool => tool.name === 'list').description, /Follow nextOffset until complete/)
    assert.ok(discovery.facetRefs.includes('current') && !discovery.facetRefs.includes('unsaved'))
    if (!n) return call('list', { kind: 'resources', bundle: discovery.facetRefs.find(key => key === 'current') })
    const result = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
    if (n === 1) {
      assert.equal(result.bundle, 'current')
      assert.ok(result.entries.some(entry => entry.path === 'SKILL.md'))
      return call('list', { kind: 'bundles' })
    }
    if (n === 2) return call('list', { kind: 'resources', bundle: result.entries.find(pin => pin.name === 'qualified_unsaved').bindingKey })
    if (n === 3) return call('read_skill_resource', { bundle: result.bundle, path: 'SKILL.md' })
    assert.equal(result.content, 'Independent saved-fact review.')
    assert.match(result.sha256, /^[a-f0-9]{64}$/)
    const guide = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Reflection:')).text
    assert.doesNotMatch(guide, /external guarantee/)
    assert.doesNotMatch(guide, /小时|minutes|分钟/)
    const originals = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Original pages')).text
    assert.match(originals, /有效期24小时。延迟上限为2\.5 minutes。/)
    assert.doesNotMatch(originals, /(?<!2)4小时|(?<!\.)5 minutes|5分钟/)
    assert.doesNotMatch(guide, /Treat the duration as a design requirement/)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true,
    changeLocatorInput: '4小时、24小时、5 minutes、2.5 minutes，另有5分钟', initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

for (const refs of [[], ['current', 'not-a-key'], undefined]) {
  test(`deferred method lookup retains discovery without confirmed keys (${JSON.stringify(refs)})`, async t => {
    const saved = startingEvidenceFixture({ 'design_files/current/current.json': '有效期24小时。' })
    const f = await fixture(t, { async evidenceFor(_parent, _commit, signal) {
      const source = await saved.capture(signal)
      return { ...source, manifest: { ...source.manifest, facetRefs: refs } }
    }, step(n, request) {
      const system = request.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text ?? '')).join('\n')
      const index = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
      assert.match(index.methods, /list\(kind=resources, bundle=bindingKey\).*list\(kind=bundles\)/)
      assert.doesNotMatch(index.methods, /facetRefs/)
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true,
      changeLocatorInput: '保留24小时', initialEvidencePaths: [saved.owner] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  })
}

test('reflection uses the same decision rule for an attached original and a dependency read later', async t => {
  const premise = 'The provider must deliver events in submission order across disconnected clients.'
  const { criteria } = dshAdvisoryReviewMethod(OFFICIAL_REFLECTION_PROFILE, 'standard')
  const guides = []
  for (const attached of [true, false]) {
    const saved = startingEvidenceFixture({ 'design_files/related/related.json': premise })
    const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, req) {
      const blocks = req.messages.flatMap(m => m.content.map(b => b.text ?? ''))
      const rules = blocks.filter(b => b.includes('external guarantee'))
      assert.equal(rules.length, 1)
      assert.equal(rules[0], criteria)
      guides.push(rules[0])
      assert.equal(blocks.join('\n').split(premise).length - 1, attached || n ? 1 : 0)
      if (!attached && !n) return call('read', { path: saved.related })
      assert.match(rules[0], /external guarantee.*retrieved/i)
      assert.doesNotMatch(rules[0], /before returning an empty result/i)
      assert.match(rules[0], /project choice/i)
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true,
      prompt: [{ type: 'text', text: criteria }],
      initialEvidencePaths: attached ? [saved.owner, saved.related] : [saved.owner] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
  assert.equal(guides.length, 3)
  assert.equal(new Set(guides).size, 1)
})

test('timed reflection ends with its own scope and locates an already supplied premise without blocking other searches', async t => {
  const text = '外部存储保留期限为72小时。' + '允许恢复。'.repeat(27)
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': text })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, req) {
    if (!n) {
      const blocks = req.messages.flatMap(m => m.content.map(b => b.text ?? ''))
      const focus = blocks.findIndex(b => b.startsWith('Starting files read in full:'))
      const guide = blocks.findIndex(b => b.startsWith('Reflection:'))
      assert.ok(focus >= 0 && guide > focus)
      const output = req.tools.find(tool => tool.name === 'structured_output')
      assert.match(output.description, /标题和正文用中文/)
      assert.doesNotMatch(blocks.join('\n'), /Use the request language|标题和正文用中文/)
      assert.equal(blocks.join('\n').split('72小时').length - 1, 1)
      assert.match(blocks[guide], /offer now/)
      assert.doesNotMatch(blocks[guide], /if settled|立即用 structured_output/)
      assert.doesNotMatch(blocks[guide], /Verify whether external behavior/)
      return call('grep', { text: '外部存储' })
    }
    const result = JSON.parse(req.messages.findLast(m => m.role === 'tool').content[0].text)
    if (n === 1) {
      assert.match(result.nextStep, /structured_output.*missing design fact/)
      assert.doesNotMatch(result.nextStep, /if no external uncertainty remains/)
      assert.match(result.matches[0].textIn, /Original pages/)
      return call('grep', { text: '恢复' })
    }
    assert.equal(result.nextStep, undefined)
    if (n === 2) {
      assert.ok(result.matches[0].textIn)
      return call('grep', { text: 'not-in-design' })
    }
    if (n === 3) {
      assert.deepEqual(result.matches, [])
      return call('grep', { text: '外部存储' })
    }
    assert.equal(result.matches[0].text, text)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true,
    priorityTargets: [{ skill: 'current' }], outputLanguage: '标题和正文用中文。', changeLocatorInput: '确认外部存储保留期限为72小时', initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

for (const variant of ['same', 'different', 'clipped', 'clipped-search']) {
  test('comparison refers only to an exact attached original and never relays a removed excerpt: ' + variant, async t => {
    const clipped = variant.startsWith('clipped')
    const prefix = '登记申请完成后保留原始记录。'
    const quote = '复核结果必须转交给外部审核人员。'
    const text = JSON.stringify({ title: '😀', links: [{ id: 'linked', action: prefix.repeat(15) }] }, null, 2)
    const saved = startingEvidenceFixture({ 'design_files/current/current.json': prefix + quote, 'design_files/related/related.json': text })
    let original
    const f = await fixture(t, {
      created(agent) {
        agent.ctx.on('agent/request', async (request, next) => {
          if (clipped && request.agent === agent && request.step === 2) {
            const old = agent.session.snapshotEvents().find(e => e.type === 'user/message' &&
              e.data.content.some(b => b.text?.startsWith('Original pages')))
            const content = old.data.content.filter(b => !b.text?.startsWith('Original pages'))
            agent.session.append('user/message', { ...old.data, content },
              { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
          }
          return next()
        })
      },
      evidenceFor: async (_parent, _commit, signal) => {
        const evidence = await saved.capture(signal)
        return { ...evidence, async additionContext(...args) {
          const data = JSON.parse(await evidence.additionContext(...args))
          original = data.excerpts[0]
          if (variant === 'different') original.offset++
          return JSON.stringify(data)
        } }
      },
      step(n, request) {
        const blocks = request.messages.flatMap(m => m.content)
        const comparison = blocks.find(b => b.text?.startsWith('Pinned cross-file comparison.'))
        const hit = JSON.parse(comparison.text.split('\n')[1]).excerpts[0]
        if (!n) {
          const pages = JSON.parse(blocks.find(b => b.text?.startsWith('Original pages')).text.split('\n')[1])
          const page = pages.files.find(row => row.path === hit.path)
          assert.equal(page.content, text)
          if (variant === 'different') assert.deepEqual(hit, original)
          else {
            assert.equal(hit.textIn, 'Original pages')
            assert.equal(hit.text, undefined)
            const { textIn, length, ...locations } = hit
            assert.deepEqual({ ...locations, text: Array.from(page.content).slice(hit.offset, hit.offset + length).join('') }, original)
          }
          return clipped ? call('list', { kind: 'files' }) : call('read', { path: hit.path, offset: 0 })
        }
        if (clipped && n === 1) {
          assert.ok(!blocks.some(b => b.text?.startsWith('Original pages')))
          if (variant === 'clipped-search') return call('grep', { text: prefix })
          return call('read', { path: hit.path, offset: hit.offset, max_chars: 2000 })
        }
        const page = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
        if (variant === 'clipped-search') {
          const match = page.matches.find(row => row.path === hit.path)
          assert.equal(match.textIn, undefined)
          assert.equal(match.text, text.split('\n')[match.line - 1])
          assert.ok(match.text.includes(prefix))
        } else assert.equal(page.content, Array.from(text).slice(clipped ? hit.offset : 0).join(''))
        return call('structured_output', { value: 'checked' })
      },
    })
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
      changeLocatorInput: '追加“' + quote + '”', initialEvidencePaths: [saved.owner, saved.related] })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  })
}

test('a quoted addition reuses a visible excerpt per actual page and keeps exact recovery reads', async t => {
  const quote = '复核结果必须转交给外部审核人员。'
  const prefix = '登记申请完成后保留原始记录。'
  const text = JSON.stringify({ title: '😀', links: [{ id: 'linked', action: prefix.repeat(15) }] }, null, 2)
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': prefix + quote, 'design_files/related/related.json': text })
  let hit
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
    if (!n) {
      const block = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned cross-file comparison.'))
      hit = JSON.parse(block.text.split('\n')[1]).excerpts[0]
      return call('read', { path: hit.path, offset: hit.offset, max_chars: 2000 })
    }
    const result = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
    const original = Array.from(text).slice(hit.offset).join('')
    if (n === 1) {
      assert.equal(result.contentIn.pointer, hit.pointer)
      assert.equal(hit.text + result.suffix, original)
      return call('read', { path: hit.path, offset: hit.offset - 8, max_chars: 2000 })
    }
    if (n === 2) {
      // Same excerpt, but new leading context.
      assert.equal(result.prefix + hit.text + result.suffix, Array.from(text).slice(hit.offset - 8).join(''))
      return call('read', { path: hit.path, offset: hit.offset, max_chars: 180 })
    }
    if (n === 3) {
      assert.deepEqual(result.contentIn.fileRange, [hit.offset, hit.offset + 180])
      // The limit differs from the first call but both reach the same EOF.
      return call('read', { path: hit.path, offset: hit.offset, max_chars: 1500 })
    }
    assert.equal(result.content, n === 5 ? Array.from(original).slice(0, 180).join('') : original)
    // Recovery of a second, shorter page must not chain to the newly
    // returned raw page above, even when that page covers it in full.
    if (n === 4) return call('read', { path: hit.path, offset: hit.offset, max_chars: 180 })
    if (n === 5) return call('read', { path: hit.path, offset: hit.offset })
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
    changeLocatorInput: '追加“' + quote + '”', initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

for (const variant of ['inside', 'overlap', 'tail', 'tiny', 'mismatch', 'clipped']) {
  test('comparison read checks exact visible Unicode ranges and keeps recovery: ' + variant, async t => {
    const prefix = '完成展品登记后保留原始记录。'
    const quote = '所有展品的登记结果必须交由独立团队复核。'
    const text = JSON.stringify({ title: '🎨', steps: [{ action: prefix, detail: '文😀'.repeat(280) }], next: '后续处理'.repeat(100) }, null, 2)
    const saved = startingEvidenceFixture({ 'design_files/current/current.json': prefix + quote, 'design_files/related/related.json': text })
    const expectReference = ['inside', 'overlap', 'tail'].includes(variant)
    let hit, offset
    const f = await fixture(t, {
      created(agent) {
        if (variant !== 'clipped') return
        agent.ctx.on('agent/request', (request, next) => {
          if (request.agent === agent && request.step === 2) {
            const old = agent.session.snapshotEvents().find(e => e.type === 'user/message' &&
              e.data.content.some(b => b.text?.startsWith('Pinned cross-file comparison.')))
            agent.session.append('user/message', { ...old.data, content: [{ type: 'text', text: 'clipped' }] },
              { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
          }
          return next()
        })
      },
      evidenceFor: async (_parent, _commit, signal) => {
        const evidence = await saved.capture(signal)
        if (variant !== 'mismatch') return evidence
        return { ...evidence, async additionContext(...args) {
          const data = JSON.parse(await evidence.additionContext(...args))
          data.excerpts[0].text = data.excerpts[0].text.replaceAll('😀', '😎')
          return JSON.stringify(data)
        } }
      },
      step(n, request) {
        const read = () => call('read', { path: hit.path, offset, max_chars: 300 })
        if (!n) {
          const block = request.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned cross-file comparison.'))
          hit = JSON.parse(block.text.split('\n')[1]).excerpts[0]
          assert.equal(hit.path, saved.related)
          const end = hit.offset + Array.from(hit.text).length
          offset = ({ overlap: hit.offset - 8, tail: end - 124, tiny: end - 10 })[variant] ?? hit.offset + 201
          if (variant === 'clipped') return call('list', { kind: 'files' })
          return read()
        }
        if (variant === 'clipped' && n === 1) {
          assert.doesNotMatch(JSON.stringify(request.messages), /Pinned cross-file comparison/)
          return read()
        }
        const page = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
        const original = Array.from(text).slice(offset, offset + 300).join('')
        assert.equal(page.nextOffset, offset + 300)
        if (n === 1 && expectReference) {
          assert.equal(page.content, undefined, 'reuse the visible part, even if its starting offset differs')
          assert.equal(page.contentIn.pointer, hit.pointer)
          const [from, to] = page.contentIn.fileRange
          assert.deepEqual([from, to], [Math.max(offset, hit.offset), Math.min(offset + 300, hit.offset + Array.from(hit.text).length)])
          const reused = Array.from(hit.text).slice(from - hit.offset, to - hit.offset).join('')
          assert.equal((page.prefix ?? '') + reused + (page.suffix ?? ''), original)
          return read()
        }
        assert.equal(page.content, original)
        return call('structured_output', { value: 'checked' })
      },
    })
    const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
      changeLocatorInput: '追加“' + quote + '”', initialEvidencePaths: [saved.owner] })
    try {
      const result = await run.result.catch(error => { throw f.modelErrors[0] ?? error })
      const reads = result.evidenceReads.filter(r => r.path === hit.path)
      assert.equal(reads.length, expectReference ? 2 : 1)
      for (const read of reads) {
        assert.deepEqual(read, { path: hit.path, oid: saved.oid(hit.path), offset, length: 300,
          offsetUnit: 'unicode-code-points', totalCharacters: Array.from(text).length })
      }
    }
    finally { await run.dispose() }
  })
}

test('grep reuses exact visible owner and comparison lines without hiding new locations or recovery', async t => {
  const phrase = '登记申请完成后保留原始记录。'
  const quote = '复核结果还需转交独立人员。'
  const action = '😀' + phrase.repeat(18)
  const doc = JSON.stringify({ actions: [{ name: action, label: phrase, later: phrase }] }, null, 2)
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': action + quote,
    'design_files/related/related.json': doc, 'design_files/unrelated/unrelated.json': action })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, req) {
    if (!n) return call('grep', { text: '登记申请' })
    const reply = JSON.parse(req.messages.findLast(m => m.role === 'tool').content[0].text)
    const rows = reply.matchesByFile.flatMap(g => g.matches.map(hit => ({ path: g.path, ...hit })))
    const expected = [...saved.files].flatMap(([path, bytes]) => {
      let offset = 0
      return bytes.toString().split('\n').flatMap((text, index) => {
        const at = offset
        offset += Array.from(text).length + 1
        return text.includes('登记申请') ? [{ path, line: index + 1, text,
          offset: at + Array.from(text.slice(0, text.indexOf('登记申请'))).length }] : []
      })
    }).sort((a, b) => a.path.localeCompare(b.path))
    assert.equal(rows.length, 5)
    assert.equal(reply.truncated, false)
    for (const [i, row] of rows.entries()) {
      const { pointer, textIn, ...hit } = row
      if (row.path === saved.related) assert.match(pointer, /^\/actions\/0\//)
      if (n === 1 && (row.path === saved.owner || row.path === saved.related)) {
        assert.equal(textIn, row.path === saved.owner ? 'Original pages' : 'Pinned cross-file comparison')
        assert.equal(row.text, undefined)
        hit.text = saved.files.get(row.path).toString().split('\n')[row.line - 1]
      } else assert.equal(textIn, undefined)
      assert.deepEqual(hit, expected[i])
    }
    if (n === 1) return call('grep', { text: '登记申请' })
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
    changeLocatorInput: '追加“' + quote + '”', initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('grep cites only whole visible read lines and a repeat restores every original location', { skip: !factoryBackend }, async t => {
  const path = 'design_files/current/current.json', other = 'design_files/related/related.json'
  const line = '😀数据 marker ' + '通知'.repeat(100)
  const source = ['start marker', line, 'end marker', line].join('\r\n')
  const saved = startingEvidenceFixture({ [path]: source, [other]: line })
  const readSize = Array.from(source.split('end marker')[0]).length
  for (const clipped of [false, true]) {
    let expanded
    const f = await fixture(t, { evidenceFor: (_, __, signal) => saved.capture(signal),
      ...(clipped ? { created: clipFirstReviewResult } : {}), step(n, req) {
        if (!n) return call('read', { path, offset: 3, max_chars: readSize })
        if (n === 1) return call('grep', { text: 'marker' })
        const tools = req.messages.filter(m => m.role === 'tool')
        const reply = JSON.parse(tools.at(-1).content[0].text)
        const rows = reply.matchesByFile.flatMap(file => file.matches.map(hit => ({ path: file.path, ...hit })))
        assert.equal(rows.length, 5)
        if (n === 2 && !clipped) {
          assert.equal(reply.sameTextByPathAndLineIn, tools[0].toolCallId)
          assert.equal(reply.nextStep, undefined)
          assert.deepEqual(rows.filter(r => !r.text).map(r => [r.path, r.line]), [[path, 2]])
          const original = JSON.parse(tools[0].content[0].text)
          assert.equal(original.content.split('\n')[1], line + '\r')
          expanded = rows.map(r => r.text ? r : { ...r, text: original.content.split('\n')[1] })
          return call('grep', { text: 'marker' })
        }
        assert.equal(reply.restore, undefined)
        assert.ok(rows.every(r => typeof r.text === 'string'))
        if (!clipped) assert.deepEqual(rows, expanded)
        return call('structured_output', { value: 'checked' })
      } })
    const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
})

test('grep never treats a matching 500-character read fragment as a full source line', { skip: !factoryBackend }, async t => {
  const path = 'design_files/long.txt'
  const saved = startingEvidenceFixture({ [path]: '🍁'.repeat(1000) })
  const f = await fixture(t, { evidenceFor: (_, __, signal) => saved.capture(signal), step(n, req) {
    if (n < 2) return call('read', { path, offset: n * 500, max_chars: 500 })
    if (n === 2) return call('grep', { text: '🍁' })
    const reply = JSON.parse(req.messages.findLast(m => m.role === 'tool').content[0].text)
    assert.equal(reply.matches[0].text, '🍁'.repeat(500))
    assert.equal(reply.restore, undefined)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', f.request)
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('grep keeps the smaller shared source when another read would expand the group', { skip: !factoryBackend }, async t => {
  const path = 'design_files/first.txt', extra = 'design_files/extra.txt'
  const lines = Array.from({ length: 10 }, (_, i) => i + ' marker sample ' + 'z'.repeat(100))
  for (const text of ['marker', 'marker' + '证据'.repeat(160)]) {
    const saved = startingEvidenceFixture({ [path]: lines.join('\n'), [extra]: text })
    const f = await fixture(t, { evidenceFor: (_, __, signal) => saved.capture(signal), step(n, req) {
      if (n === 0) return call('grep', { text: 'sample' })
      if (n === 1) return call('read', { path: extra })
      if (n === 2) return call('grep', { text: 'marker' })
      const tools = req.messages.filter(m => m.role === 'tool')
      const body = JSON.parse(tools.at(-1).content[0].text)
      const first = body.matchesByFile.find(g => g.path === path).matches
      const last = body.matchesByFile.find(g => g.path === extra).matches[0]
      if (text === 'marker') {
        assert.equal(body.sameTextByPathAndLineIn, tools[0].toolCallId)
        assert.equal(last.text, text)
      } else {
        assert.equal(body.sameTextByPathAndLineIn, undefined)
        assert.ok(first.every(m => m.textIn === tools[0].toolCallId))
        assert.equal(last.textIn, tools[1].toolCallId)
        assert.equal(last.text, undefined)
      }
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', f.request)
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
})

test('grep reads require the dispatched page, range and Unicode match position and preserve new context', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/source.txt', oid = 'b'.repeat(40)
  const text = '😀field control ' + '环境'.repeat(180)
  const content = '😀\r\n' + text + '\n'
  const page = { checkpoint, path, oid, offset: 7, totalCharacters: 7 + Array.from(content).length,
    content, offsetUnit: 'unicode-code-points', complete: true, sourceLines: [2, 3] }
  const row = { path, line: 3, offset: 11, pointer: '/entry', text }
  const terms = ['invalid-coordinate', 'invalid-range', 'stale', 'recovery', 'partial-search', 'context']
  for (const reason of terms) {
    const hit = reason === 'invalid-coordinate' ? { ...row, offset: 12 }
      : reason === 'context' ? { ...row, following: 'previously unseen help' } : row
    const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
      read: () => reason === 'invalid-range' ? { ...page, sourceLines: [2, 4] }
        : reason === 'stale' ? { ...page, checkpoint: 'c'.repeat(40) } : page,
      search: term => ({ checkpoint, truncated: reason === 'partial-search', matches: term === 'field' ? [hit] : [] }) }
    const f = await fixture(t, { evidence, step(n, req) {
      if (!n) return call('read', { path, offset: 7, ...(reason === 'recovery' ? {} : { max_chars: 550 }) })
      if (n === 1) return call('grep', { text: 'field' })
      const tools = req.messages.filter(m => m.role === 'tool')
      const result = JSON.parse(tools.at(-1).content[0].text)
      if (reason !== 'context') assert.deepEqual(result.matches, [hit], reason)
      else if (n === 2) {
        const { textIn, ...location } = result.matches[0]
        assert.equal(textIn, tools[0].toolCallId)
        assert.deepEqual({ ...location, text }, hit)
        assert.equal(result.nextStep, undefined)
        return call('grep', { text: 'missing' })
      } else assert.match(result.nextStep, /missing design fact/)
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
})

test('grep retains the actual text in a mixed result without chaining its references', { skip: !factoryBackend }, async t => {
  const path = 'design_files/a.txt', other = 'design_files/b.txt'
  const text = 'alpha ' + 'a'.repeat(350)
  const lines = Array.from({ length: 10 }, (_, i) => 'alpha beta ' + i + 'b'.repeat(200))
  const saved = startingEvidenceFixture({ [path]: text, [other]: lines.join('\n') })
  const f = await fixture(t, { evidenceFor: (_, __, signal) => saved.capture(signal),
    created: agent => clipFirstReviewResult(agent, 3), step(n, req) {
      if (!n) return call('read', { path })
      if (n === 1) return call('grep', { text: 'alpha' })
      const tools = req.messages.filter(m => m.role === 'tool')
      const body = JSON.parse(tools.at(-1).content[0].text)
      const a = body.matchesByFile?.find(g => g.path === path)?.matches[0]
      const b = body.matchesByFile?.find(g => g.path === other)?.matches
      if (n === 2) {
        assert.equal(body.sameTextByPathAndLineIn, tools[0].toolCallId)
        assert.equal(a.text, undefined)
        assert.deepEqual(b.map(hit => hit.text), lines)
        return call('grep', { text: 'beta' })
      }
      if (n === 3 || n === 4) {
        assert.equal(tools[0].content[0].text, 'clipped')
        assert.equal(body.sameTextByPathAndLineIn, tools[1].toolCallId)
        assert.deepEqual(b.map(hit => hit.line), lines.map((_, i) => i + 1))
        assert.ok(b.every(hit => hit.text === undefined))
        if (n === 4) assert.equal(a.text, text)
        return call('grep', { text: n === 3 ? 'alph' : 'alpha' })
      }
      if (n === 5) {
        assert.equal(body.restore, undefined)
        assert.equal(a.text, text)
        assert.deepEqual(b.map(hit => hit.text), lines)
        return call('grep', { text: 'alpha' })
      }
      assert.deepEqual(body, { completeResultInToolCall: tools[4].toolCallId })
      return call('structured_output', { value: 'checked' })
    } })
  const run = await f.port.start('spawn', f.request)
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('a referenced search line leaves its original field context available for reading and recovery', { skip: !factoryBackend }, async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/form.html', oid = 'b'.repeat(40)
  const label = '<label>contact ' + 'label '.repeat(80) + '</label>'
  const field = '<input name="contact" title="' + '😀context '.repeat(70) + '">'
  const chars = Array.from(label + '\n' + field), start = label.length + 1
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    read: (_, offset, limit) => ({ checkpoint, path, oid, offset, totalCharacters: chars.length,
      content: chars.slice(offset, offset + limit).join(''), offsetUnit: 'unicode-code-points',
      ...(offset === 0 ? { complete: false, sourceLines: [1, 1], nextOffset: start } : { complete: true, sourceLines: [2, 2] }) }),
    search: () => ({ checkpoint, truncated: false, matches: [{ path, line: 1, offset: 7, text: label,
      fieldIdContext: { line: 2, offset: start, text: field } }] }) }
  const f = await fixture(t, { evidence, step(n, req) {
    if (!n) return call('read', { path, max_chars: start })
    if (n === 1) return call('grep', { text: 'contact' })
    const tools = req.messages.filter(m => m.role === 'tool')
    const result = JSON.parse(tools.at(-1).content[0].text)
    if (n === 2) {
      assert.equal(result.matches[0].textIn, tools[0].toolCallId)
      assert.equal(result.matches[0].fieldIdContext.text, field)
    } else if (n === 3) assert.ok(result.contentIn.startsWith('grep ' + tools[1].toolCallId + ' fieldIdContext'))
    else {
      assert.equal(result.content, field)
      return call('structured_output', { value: 'checked' })
    }
    return call('read', { path, offset: start, max_chars: chars.length - start })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('flat search reuses visible previews across terms while retaining new context and distinct windows', async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/form.html'
  const line = '😀alpha beta ' + '文'.repeat(488)
  const earlier = [{ path, line: 4, offset: 33, text: line }, { path: 'other', line: 5, offset: 32, text: line }]
  const next = [{ ...earlier[0], offset: 39, following: '<input>', fieldIdContext: { line: 8, offset: 780, text: 'guard' } },
    { ...earlier[1], offset: 900, text: 'beta' + '文'.repeat(496) }]
  const evidence = { manifest: { checkpoint, paths: [path, 'other'] }, list: () => [],
    search: async term => ({ checkpoint, truncated: false, matches: term === 'alpha' ? earlier : next }) }
  const f = await fixture(t, { evidence, step(n, req) {
    if (!n) return call('grep', { text: 'alpha' })
    if (n === 1) return call('grep', { text: 'beta' })
    const tools = req.messages.filter(m => m.role === 'tool')
    const { matches } = JSON.parse(tools.at(-1).content[0].text)
    const { textIn, ...hit } = matches[0]
    assert.equal(textIn, tools[0].toolCallId)
    assert.equal(hit.text, undefined)
    assert.deepEqual([{ ...hit, text: line }, matches[1]], next)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', f.request)
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('a broader grep retains different offsets and new evidence with recoverable visible lines', async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/current/current.json'
  const line = '😀 原文 ' + '位置不能代替原文'.repeat(18)
  const original = [1, 2, 3, 4].map(n => ({ path, line: n, offset: n * 200 + 3, text: line + n }))
  const expanded = original.map((m, i) => ({ ...m, offset: m.offset - 1, pointer: '/' + i }))
  expanded[2].text += ' changed excerpt'
  expanded[3].path = 'design_files/current/other.json'
  const evidence = { manifest: { checkpoint, paths: [path, expanded[3].path] }, list: () => [],
    search: async term => ({ checkpoint, truncated: false, matches: term === '原文' ? original : expanded }) }
  const f = await fixture(t, { evidence, step(n, request) {
    if (n === 0) return call('grep', { text: '原文' })
    if (n === 1) return call('grep', { text: '原' })
    const tools = request.messages.filter(m => m.role === 'tool')
    const body = JSON.parse(tools.at(-1).content[0].text)
    const rows = body.matchesByFile.flatMap(g => g.matches.map(hit => ({ path: g.path, ...hit })))
    if (n === 2) {
      assert.equal(body.sameTextByPathAndLineIn, tools[0].toolCallId)
      assert.deepEqual(rows.slice(2), expanded.slice(2))
      for (const [i, row] of rows.slice(0, 2).entries()) {
        assert.equal(row.text, undefined)
        assert.deepEqual({ ...row, text: original[i].text }, expanded[i])
      }
      return call('grep', { text: '原' })
    }
    assert.deepEqual(rows, expanded)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', f.request)
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('reflection shows the array shape before submission and still rejects quoted arrays', async t => {
  const value = { researchNeeds: [{ title: 'Scope' }] }
  const f = await fixture(t, { step(n, req) {
    const guide = req.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Reflection:')).text
    assert.match(guide, /"researchNeeds":\[\{/)
    if (n) {
      assert.match(JSON.stringify(req.messages), /researchNeeds was supplied as a string/)
      assert(n <= 2)
    }
    return call('structured_output', n === 0 ? { researchNeeds: '[{"title":"Scope"}"]' }
      : n === 1 ? { researchNeeds: JSON.stringify(value.researchNeeds) } : value)
  } })
  const outputSchema = { type: 'object', required: ['researchNeeds'], additionalProperties: false, properties: {
    researchNeeds: { type: 'array', items: { type: 'object', required: ['title'], additionalProperties: false,
      properties: { title: { type: 'string' } } } } } }
  const run = await f.port.start('spawn', { ...f.request, guideReflectionMiss: true, outputSchema })
  try { assert.deepEqual((await run.result.catch(e => { throw f.modelErrors[0] ?? e })).structured, value) }
  finally { await run.dispose() }
})

test('review inventory keeps pins and projections while loaded files remain discoverable from their binding', async t => {
  const saved = startingEvidenceFixture()
  saved.kit.skills.find(skill => skill.name === 'related').catalogName = 'qualified_related'
  saved.kit.skills.push(...Array.from({ length: 6 }, (_, i) => ({
    name: 'empty_' + i, version: '1.1', content: '', metadata: {},
  })))
  const paths = Array.from({ length: 36 }, (_, n) => 'notes/meaning-' + n + '.md')
  for (const path of paths) saved.kit.resources['related/' + path] = 'Exact original of ' + path
  const pages = []
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, req) {
    const system = req.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text ?? '')).join('\n')
    const index = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
    assert.deepEqual(index.bundles.map(b => b.bindingKey), saved.kit.skills.map(s => s.name))
    const b = index.bundles.find(b => b.bindingKey === 'related')
    assert.equal(b.version, '1.0')
    assert.equal(b.name, 'qualified_related')
    assert.equal(b.resourceCount, paths.length + 1)
    assert.match(system, /name=bindingKey.*resources=\[\]/)
    assert.deepEqual(index.bundles.at(-1), { bindingKey: 'empty_5', version: '1.1', resourceCount: 0 })
    assert.deepEqual(b.resources, [{ path: 'SKILL.md', representation: 'loaded-method-body-projection' }])
    assert.ok(!system.includes(paths[0]))
    assert.match(system, /list.*resources.*bindingKey/)
    if (!n) return call('list', { kind: 'resources', bundle: b.bindingKey })
    const data = JSON.parse(req.messages.findLast(m => m.role === 'tool').content[0].text)
    if (n <= 2) {
      assert.equal(data.checkpoint, saved.checkpoint)
      pages.push(...data.entries)
      if (!data.complete) return call('list', { kind: 'resources', bundle: b.bindingKey, offset: data.nextOffset })
      assert.deepEqual(pages.map(e => e.path), ['SKILL.md', ...paths])
      return call('read_skill_resource', { bundle: b.bindingKey, path: pages.at(-1).path })
    }
    assert.equal(data.sha256, pages.at(-1).sha256)
    assert.equal(data.content, saved.kit.resources['related/' + paths.at(-1)])
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true, initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('a pinned addition retains full method discovery for grounding', async t => {
  const quote = 'handoff to an independent external reviewer'
  const prefix = 'complete assigned review before filing'
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': prefix + ' ' + quote,
    'design_files/related/related.json': JSON.stringify({ title: 'Review', action: prefix }, null, 2) })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, req) {
    const system = req.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text ?? '')).join('\n')
    const index = JSON.parse(system.split('Immutable evidence discovery (resource hashes are returned by read_skill_resource):\n')[1].split('\n')[0])
    assert.equal(index.bundles.length, saved.kit.skills.length)
    assert.doesNotMatch(system, /name=bindingKey/, 'keep short catalogs when declaring defaults costs more')
    assert.deepEqual(index.bundles.map(b => b.name), saved.kit.skills.map(s => s.name))
    assert.equal(index.methods, undefined)
    assert.ok(req.messages.flatMap(m => m.content).some(b => b.text?.startsWith('Pinned cross-file comparison.')))
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
    changeLocatorInput: 'Append “' + quote + '”', initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('pinned supplement recovery is direct even when a broader grep is visible', async t => {
  const saved = startingEvidenceFixture({
    'design_files/current/current.json': 'contact optional',
    'design_files/related/related.json': Array.from({ length: 5 }, (_, i) => i + ' contact mandatory ' + 'same evidence '.repeat(10)).join('\n'),
  })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(n, request) {
    if (n === 0) return call('grep', { text: 'contac' })
    const result = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
    if (n === 1) assert.ok(result.matchesByFile)
    if (n === 2) assert.ok(result.priorMatches)
    if (n < 3) return call('grep', { text: 'contact' })
    assert.equal(result.sameTextByPathAndLineIn, undefined)
    const related = result.matchesByFile.find(g => g.path === saved.related)
    assert.equal(related.matches.length, 5)
    assert.ok(related.matches.every(m => m.text.includes('contact mandatory')))
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', { ...f.request, includeFieldContext: true,
    changeLocatorInput: 'Replace “contact mandatory” with “contact optional”', initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('a clipped search cannot supply missing line text for a different query', async t => {
  const checkpoint = 'a'.repeat(40), path = 'design_files/current/current.json'
  const matches = [1, 2, 3].map(line => ({ path, line, offset: 800 * line, text: 'shared term '.repeat(40) }))
  const evidence = { manifest: { checkpoint, paths: [path] }, list: () => [path],
    search: async () => ({ checkpoint, truncated: false, matches }) }
  const f = await fixture(t, { created: clipFirstReviewResult, evidence, step(n, request) {
    if (n === 0) return call('grep', { text: 'shared term' })
    const text = request.messages.findLast(m => m.role === 'tool').content[0].text
    if (n === 1) {
      assert.equal(text, 'clipped')
      return call('grep', { text: 'shared' })
    }
    assert.deepEqual(JSON.parse(text).matchesByFile[0].matches.map(m => ({ path, ...m })), matches)
    return call('structured_output', { value: 'checked' })
  } })
  const run = await f.port.start('spawn', f.request)
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

for (const placeholder of ['', ' placeholder="Approval code"']) test(
  'a named form uses a verified label to locate validation with placeholder ' + JSON.stringify(placeholder), async t => {
  const label = 'Approval code'
  const html = ['<label for="code">Approval code</label>', `<input id="code"${placeholder}>`, '<small class="form-hint">Optional</small>',
    '<script>', 'const c = document.getElementById("code");', 'ok.disabled = true;', 'ok.disabled = !valid;',
    'if (!valid) return;', '</script>'].join('\n')
  const saved = startingEvidenceFixture({
    'design_files/current/current.json': JSON.stringify({ labels: ['Approval code', 'account number'], form: 'current/form-2.html',
      old: 'current/form-3.html.bak', ambiguous: 'current/form-4.html' }),
    'design_files/current/form-2.html': html,
    'design_files/current/form-3.html': html,
    'design_files/current/form-4.html': html + '\n' + html.replaceAll('"code"', '"other"'),
  })
  for (const [summary, expected] of [
    ['Make “Approval code” optional on form-2, retaining “account number”.', true],
    ['Make “Approval code” optional on form-3.', false],
    ['Make “Approval code” optional on form-4.', false],
    ['Make “Approval code” optional on form-20.', false],
    ['Make “Approval code” optional and “account number” required on form-2.', false],
    ['Make “account number” required on form-2.', false],
  ]) {
    for (const includeFieldContext of [true, false]) {
      const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(_n, req) {
        const input = req.messages.flatMap(m => m.content).find(b => b.text?.startsWith('Pinned literal search'))
        assert.equal(!!input, expected)
        if (input) {
          assert.ok(input.text.includes(label))
          assert.equal(input.text.includes('Trace persistence and display'), includeFieldContext)
          const result = JSON.parse(input.text.split('\n')[1])
          const hit = result.matches?.find(m => m.path.endsWith('/form-2.html'))
            ?? result.matchesByFile.find(g => g.path.endsWith('/form-2.html')).matches[0]
          assert.deepEqual([hit.disabledAssignments, hit.earlyReturns, hit.constantDisabledLines], [[7], [8], [6]])
          assert.equal(hit.fieldIdContext.text, html.split('\n').slice(4, 8).join('\n'))
        }
        return call('structured_output', { value: 'checked' })
      } })
      const run = await f.port.start('spawn', { ...f.request, includeFieldContext,
        initialEvidencePaths: [saved.owner], changeLocatorInput: summary })
      try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
      finally { await run.dispose() }
    }
  }
})

for (const flag of ['guideReflectionMiss', 'includeFieldContext']) test(flag + ' returns the location and recovers the original after clipping', async t => {
  const text = '😀' + '原文'.repeat(120) + ' beta gamma'
  const saved = startingEvidenceFixture({ 'design_files/current/current.json': text })
  const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal),
    created(agent) {
      agent.ctx.on('agent/request', (req, next) => {
        if (req.agent === agent && req.step === 3) {
          const old = agent.session.snapshotEvents().find(e => e.type === 'user/message' &&
            e.data.content.some(b => b.text?.startsWith('Original pages from current')))
          agent.session.append('user/message', { ...old.data, content: [{type:'text',text:'clipped'}] },
            { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
        }
        return next()
      })
    },
    step(n, req) {
      if (n) {
        const r = JSON.parse(req.messages.findLast(m => m.role === 'tool').content[0].text)
        assert.equal(r.truncated, false)
        assert.equal(r.matches.length, 1)
        const hit = r.matches[0]
        assert.equal(hit.line, 1)
        assert.equal(hit.offset, n === 1 ? 242 : 247)
        if (n < 3) {
          assert.equal(hit.text, undefined)
          assert.match(hit.textIn, /Original pages/)
        } else {
          assert.equal(hit.text, text)
          return call('structured_output', { value: 'checked' })
        }
      }
      return call('grep', { text: n === 0 ? 'beta' : 'gamma' })
    },
  })
  const run = await f.port.start('spawn', { ...f.request, [flag]: true, initialEvidencePaths: [saved.owner] })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})

test('the original behavior and a distinct addition share a file without depending on field names', async () => {
  const owner = 'design_files/current/current.json', related = 'design_files/related/related.json'
  const prefix = 'Refund policy for eligible orders. ', quote = 'never approve cash refunds'
  const signal = new AbortController().signal
  for (const field of ['answer', 'decision', 'note']) {
    for (const value of ['never on Mondays', 'never approve overtime', quote]) {
      const saved = startingEvidenceFixture({
        [owner]: JSON.stringify({ rule: prefix + quote }, null, 2),
        [related]: JSON.stringify({ rows: [{ [field]: value }, { description: prefix }] }, null, 2),
      })
      const evidence = await saved.capture(signal)
      await evidence.read(owner, 0, 2000, signal)
      const comparison = JSON.parse(await evidence.additionContext(owner, quote, signal))
      assert.deepEqual(comparison.excerpts.map(e => e.pointer), value === 'never on Mondays'
        ? ['/rows/1'] : ['/rows/1', '/rows/0'], field)
    }
  }
})

test('one enclosing record supplies both sides of a comparison only when it fits', async () => {
  const owner = 'design_files/current/current.json', related = 'design_files/related/related.json'
  const prefix = 'Refund policy for eligible orders. ', quote = 'never approve cash refunds'
  const signal = new AbortController().signal
  const saved = startingEvidenceFixture({
    [owner]: JSON.stringify({ rule: prefix + quote }, null, 2),
    [related]: JSON.stringify({ rows: [{ rule: prefix, note: quote, detail: 'x'.repeat(1800) }] }, null, 2),
  })
  const evidence = await saved.capture(signal)
  await evidence.read(owner, 0, 2000, signal)
  for (const budget of [800, 3000]) {
    const value = await evidence.additionContext(owner, quote, signal, budget)
    assert.ok(Buffer.byteLength(value) <= budget)
    const { excerpts } = JSON.parse(value)
    assert.deepEqual(excerpts.map(e => e.pointer), budget === 800 ? ['/rows/0/rule', '/rows/0/note'] : ['/rows/0'])
    assert.equal(excerpts.filter(e => e.text.includes(quote)).length, 1)
    assert.equal(excerpts.filter(e => e.text.includes(prefix)).length, 1)
  }
})

test('a surviving historical tail keeps the current comparison and overlapping originals appear once', async t => {
  const owner = 'design_files/current/current.json', related = 'design_files/related/related.json'
  const long = 'design_files/unrelated/other.txt'
  const prefix = 'Curators finalize exhibition catalog records. ', quote = 'Release the exhibits for circulation.'
  const source = JSON.stringify({ rows: [{ activity: prefix, note: 'PRESERVE_THIS_ONCE ' + '🪴'.repeat(40) }] }, null, 2)
  const saved = startingEvidenceFixture({
    [owner]: JSON.stringify({ rule: prefix + quote }, null, 2),
    [related]: source, [long]: 'X'.repeat(11999) + '😀TAIL',
  })
  const read = (path, offset, content) => ({ path, oid: saved.oid(path), offset, length: Array.from(content).length,
    offsetUnit: 'unicode-code-points', totalCharacters: offset + Array.from(content).length, content, sourceCheckpoint: 'b'.repeat(40) })
  const tail = read(long, 11999, '😀TAIL')
  for (const reads of [[tail], [tail, read(related, 0, source)]]) {
    const f = await fixture(t, { evidenceFor: (_parent, _commit, signal) => saved.capture(signal), step(_n, request) {
      const blocks = request.messages.flatMap(m => m.content)
      assert.ok(blocks.some(b => b.text?.startsWith('Previously observed') && b.text.includes('TAIL')))
      const comparison = blocks.find(b => b.text?.startsWith('Pinned cross-file comparison.'))
      assert.ok(comparison)
      assert.equal(JSON.parse(comparison.text.split('\n')[1]).excerpts[0].pointer, '/rows/0')
      assert.equal(JSON.stringify(blocks).match(/PRESERVE_THIS_ONCE/g)?.length, 1)
      return call('structured_output', { value: 'checked' })
    } })
    const run = await f.port.start('spawn', { ...f.request, initialEvidencePaths: [owner, long],
      changeLocatorInput: 'Append “' + quote + '”', includeFieldContext: true,
      reusedEvidence: { projectId: saved.projectId, checkpoint: saved.checkpoint, reads,
        stats: { hits: reads.length, invalid: 0, unselected: 0 } } })
    try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
    finally { await run.dispose() }
  }
})

test('a prepared literal search skips a complete historical source but keeps other current hits', async t => {
  const observed = 'design_files/unrelated/other.txt'
  const content = 'contact HISTORY_ORIGINAL'
  const saved = startingEvidenceFixture({
    'design_files/current/current.json': 'contact optional',
    'design_files/related/related.json': 'contact CURRENT_OTHER'.repeat(12),
    [observed]: content,
  })
  const f = await fixture(t, { evidenceFor: (_agent, _commit, signal) => saved.capture(signal), step(n, request) {
    if (n === 0) {
      const blocks = request.messages.flatMap(m => m.content)
      const search = blocks.find(b => b.text?.startsWith('Pinned literal search'))
      assert.match(search.text, /CURRENT_OTHER/)
      assert.doesNotMatch(search.text, /HISTORY_ORIGINAL/)
      assert.equal(JSON.stringify(blocks).match(/HISTORY_ORIGINAL/g)?.length, 1)
      return call('grep', { text: 'contact' })
    }
    const result = JSON.parse(request.messages.findLast(m => m.role === 'tool').content[0].text)
    assert.equal(result.priorMatches.count, 1)
    assert.deepEqual(result.matches.map(m => m.path).sort(), [saved.owner, observed].sort())
    return call('structured_output', { value: 'checked' })
  } })
  const reads = [{ path: observed, oid: saved.oid(observed), offset: 0, length: content.length, totalCharacters: content.length,
    offsetUnit: 'unicode-code-points', content, sourceCheckpoint: 'b'.repeat(40) }]
  const run = await f.port.start('spawn', { ...f.request, initialEvidencePaths: [saved.owner], includeFieldContext: true,
    changeLocatorInput: 'Replace “contact mandatory” with “contact optional”',
    reusedEvidence: { projectId: saved.projectId, checkpoint: saved.checkpoint, reads, stats: { hits: 1, invalid: 0, unselected: 0 } } })
  try { await run.result.catch(error => { throw f.modelErrors[0] ?? error }) }
  finally { await run.dispose() }
})
