/** Real installed DSH loop/executors, scripted responses; no external model or UI. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadDshTestRuntime } from './dsh-asar-test-loader.mjs'

assert.ok(Boolean(process.env.DSH_TEST_WEB_ANCHOR) !== Boolean(process.env.DSH_TEST_ASAR), 'supply one exact official SDK graph')
const runtime = loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
const { Context, Service } = await import('@deepseek-ai/cordis')
const { registerDshClarityInputBinding } = await import('../src/dsh-clarity-input-binding.ts')
const [llm, sessions, prompt, tools, agents, loop, projections] = await Promise.all(
  ['dsh-llm', 'dsh-session', 'dsh-system-prompt', 'dsh-tools', 'dsh-agent', 'dsh-agent-loop', 'dsh-session-projection']
    .map(name => import('@deepseek-ai/' + name)))
test.after(() => runtime.close())
const pin = n => ({ projectId: 'project', selectionRevision: n, assessedCheckpoint: String(n).repeat(40), kitContentHash: String(n).repeat(64) })
const stop = () => [{ type: 'finish', reason: { kind: 'stop' } }]
const call = name => [{ type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'block-end', index: 0, block: { type: 'tool-call', id: llm.ToolCallId(randomUUID()), name,
    arguments: JSON.stringify(name === 'run_code' ? { code: 'scripted inspection', description: 'Inspect bound evidence' } : {}) } },
  { type: 'finish', reason: { kind: 'tool-calls' } }]

for (const ptc of [false, true]) for (const refreshBack of [false, true]) test(`native ${ptc ? 'PTC transport' : 'direct'} binds ${refreshBack ? 'unchanged admitted context' : 'refreshed context'} and preserves old execution`, async t => {
  const root = await mkdtemp(join(tmpdir(), 'clarity-request-sdk-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context(); t.after(() => ctx.fiber.dispose())
  for (const [plugin, config] of [[llm.default], [sessions.default], [prompt.default], [tools.default],
    [projections.default], [agents.default], [loop.default, { agents: [] }]]) await ctx.plugin(plugin, config)
  if (ptc) {
    const [fs, directory] = await Promise.all(['dsh-fs-local', 'dsh-working-directory'].map(name => import('@deepseek-ai/' + name)))
    await ctx.plugin(fs.default, { cwd: root })
    await ctx.plugin(directory.default, { defaultDirectory: root })
    // Only the interpreter is scripted: the real PTC executor creates the SDK
    // bindings, dispatches the inner tool, propagates parent/token and settles.
    class ScriptedProgramRuntime extends Service {
      language = 'typescript'
      constructor(ctx) { super(ctx, 'ptcRuntime') }
      resolve(spec) { return { ...spec, timeoutMs: null } }
      async run(spec) { return { logs: [], result: await spec.bindings[0].functions.inspect_pin({}) } }
      async release() {}
    }
    await ctx.plugin(ScriptedProgramRuntime)
    await ctx.plugin(await import('@deepseek-ai/dsh-tool-executor-ptc'))
  } else if (typeof ctx.tools.setExecutor === 'function') await ctx.plugin(await import('@deepseek-ai/dsh-tool-executor-native'))
  const binding = registerDshClarityInputBinding(ctx)
  let current = pin(1), requests = 0
  let contextCommits = 0
  const observed = [], executions = [], errors = [], requestTexts = []
  ctx.on('agent/error', info => errors.push(String(info.error)))
  ctx.on('session/event', (_session, event) => {
    if (event.type === 'user/message' && event.data.source.kind === 'runtime-context') contextCommits++
  })
  ctx.systemPrompt.context({ name: 'design:clarity-input', order: 590, text(context) {
    return `<design_clarity_input>${JSON.stringify(current)}</design_clarity_input>`
  } })
  ctx.on('agent/request', async (_request, next) => {
    const config = await next()
    // RC3 refreshes context after this native hook. Old snapshots must not win.
    if (requests === 0) current = pin(2)
    if (refreshBack && requests === 1) current = pin(2)
    return config
  })
  ctx.tools.register(tools.defineTool({ name: 'inspect_pin', description: 'Inspect request binding', parameters: {},
    output: { schema: { type: 'object', additionalProperties: false, properties: { bound: { type: 'boolean', required: true } } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(_args, exec) { executions.push(exec); const value = binding.input(exec); observed.push(value); return { bound: value !== undefined } },
  }))
  class Scripted extends llm.LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) {
      requestTexts.push(request.messages.flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text)).join('\n'))
      const index = requests++
      if (index === 0) current = pin(3) // saved while the answer is being generated
      yield* index < 2 ? call(ptc ? 'run_code' : 'inspect_pin') : stop()
    }
  }
  ctx.llm.registerAdapter(['clarity-binding-fixture'], new Scripted())
  const parent = await ctx.agents.create({ sessionId: sessions.SessionId(randomUUID()), meta: { cwd: root },
    agentOptions: { provider: 'clarity-binding-fixture', model: 'scripted' } })
  t.after(() => parent.dispose())
  parent.agent.followup(llm.createUserMessage({ content: [{ type: 'text', text: 'Inspect the request evidence.' }], source: { kind: 'user' } }))
  await parent.agent.whenIdle()
  assert.deepEqual(errors, [])
  assert.equal(requests, 3)
  assert.equal(contextCommits, refreshBack ? 1 : 2, 'unchanged refresh must emit no extra context snapshot')
  assert.ok(requestTexts[0].includes(JSON.stringify(pin(2))), 'first actual model request includes refreshed pin2')
  if (refreshBack) assert.ok(!requestTexts[1].includes(JSON.stringify(pin(3))), 'dedup kept pin2; pin3 never reached the model')
  assert.deepEqual(observed, [pin(2), pin(refreshBack ? 2 : 3)], 'each executor receives exactly the input its model request saw: ' + JSON.stringify(
    parent.agent.session.snapshotEvents().filter(e => e.type === 'tool/result').map(e => e.data.message)))
  assert.deepEqual(binding.input(executions[0]), pin(2), 'old execution cannot borrow a later step')
  if (ptc) assert.ok(executions.every(exec => exec.parent), 'actual PTC subcalls retain their native parent token')
})
