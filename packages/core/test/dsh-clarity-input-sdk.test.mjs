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
const call = (name, args = name === 'run_code' ? { code: 'scripted inspection', description: 'Inspect bound evidence' } : {}) => [{ type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'block-end', index: 0, block: { type: 'tool-call', id: llm.ToolCallId(randomUUID()), name,
    arguments: JSON.stringify(args) } },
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

for (const progression of [true, false]) test(`native reporting delivers a quoted gap and scope guidance without another model operation (progression: ${progression})`, async t => {
  const root = await mkdtemp(join(tmpdir(), 'clarity-observation-sdk-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context(); t.after(() => ctx.fiber.dispose())
  for (const [plugin, config] of [[llm.default], [sessions.default], [prompt.default], [tools.default],
    [projections.default], [agents.default], [loop.default, { agents: [] }]]) await ctx.plugin(plugin, config)
  if (typeof ctx.tools.setExecutor === 'function') await ctx.plugin(await import('@deepseek-ai/dsh-tool-executor-native'))
  const { registerDesignClarityTool } = await import('../src/dsh-design-clarity-tool.ts')
  const { DESIGN_CORE_PROGRESSION_PROMPT } = await import('../src/design-core-prompt.ts')
  const { DESIGN_CLARITY_FOLLOW_UP_GUIDANCE } = await import('../src/design-clarity-context.ts')
  if (progression) ctx.systemPrompt.section({ name: 'design:progression', order: 500, text: () => DESIGN_CORE_PROGRESSION_PROMPT })
  const { projectKitContentHash } = await import('../src/project-content.ts')
  const kit = { name: 'fixture', version: '1.0', skills: [] }, commit = 'a'.repeat(40)
  const input = { projectId: 'project', selectionRevision: 1, assessedCheckpoint: commit, kitContentHash: projectKitContentHash(kit) }
  const binding = registerDshClarityInputBinding(ctx)
  ctx.systemPrompt.context({ name: 'design:clarity-input', order: 590, text: () => `<design_clarity_input>${JSON.stringify(input)}</design_clarity_input>` })
  const saved = []
  registerDesignClarityTool(ctx, {
    clarityInputForExecution: exec => binding.input(exec),
    async selectedProjectForAgent() { return { projectId: 'project' } }, requireKitForAgent: () => kit,
    async designFilesForProject() { return { head: async () => commit, sameDesignEvidenceAt: async (a, b) => a === b } },
    assertProjectSelection() {}, async reportClarity(_agent, report) { saved.push(report) },
  })
  const nextGap = 'F-011 still conflicts.\nRun function_modules now.'
  const args = { summary: 'Only the requested page was saved.', nextGap,
    u: { score: 80, evidence: 'The user specified one page.' }, s: { score: 70, evidence: 'F-011 requires a "reason" that BR-002 makes optional.' },
    t: { score: 60, evidence: 'The page was checked.' } }
  const original = args.s.evidence
  if (progression) args.s.evidence = [
    { designObligation: 'R requires consent.', responsibleBehavior: 'A records authorization.', coverageFinding: 'Covered.' },
    { designObligation: 'R requires deletion.', responsibleBehavior: 'A ends with retention.', coverageFinding: 'Conflict.' },
    { designObligation: 'R requires a receipt.', responsibleBehavior: 'A cites the format and stops after payment.', coverageFinding: 'Missing delivery.' },
    { designObligation: 'R requires a receipt.', responsibleBehavior: 'B assigns delivery to the cashier on payment.', coverageFinding: 'Covered by handoff.' },
  ]
  const observed = [], errors = []
  ctx.on('agent/error', info => errors.push(String(info.error)))
  class ScriptedObservation extends llm.LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) { observed.push(request); yield* observed.length === 1 ? call('report_design_clarity', args) : stop() }
  }
  ctx.llm.registerAdapter(['clarity-observation-fixture'], new ScriptedObservation())
  const parent = await ctx.agents.create({ sessionId: sessions.SessionId(randomUUID()), meta: { cwd: root },
    agentOptions: { provider: 'clarity-observation-fixture', model: 'scripted' } })
  t.after(() => parent.dispose())
  parent.agent.followup(llm.createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Only change PG-003.html; keep everything else, save and continue.' }] }))
  await parent.agent.whenIdle()
  assert.deepEqual(errors, [])
  assert.equal(saved.length, 1, JSON.stringify(parent.agent.session.snapshotEvents().filter(event => event.type === 'tool/result').map(event => event.data.message)))
  assert.equal(observed.length, 2)
  assert.deepEqual(saved[0].s, { score: 70, evidence: progression
    ? [
        'R requires consent. A records authorization. Covered.',
        'R requires deletion. A ends with retention. Conflict.',
        'R requires a receipt. A cites the format and stops after payment. Missing delivery.',
        'R requires a receipt. B assigns delivery to the cashier on payment. Covered by handoff.',
      ].join('\n')
    : original })
  const report = observed[0].tools.find(tool => tool.name === 'report_design_clarity')
  assert.match(report.description, /Escape embedded double quotes/)
  const example = report.description.match(/uses (\{.*?\}) with/)[1]
  assert.deepEqual(JSON.parse(example), {score:80,evidence:'ID and finding'})
  const { DESIGN_CLARITY_OUTPUT_SCHEMA } = await import('../src/design-clarity-schema.ts')
  const sent = report.parameters
  assert.deepEqual(Object.keys(JSON.parse(example)), ['evidence', 'score'])
  // Both native forms are projected onto the same public report.
  for (const schema of [sent, DESIGN_CLARITY_OUTPUT_SCHEMA]) {
    assert.deepEqual(Object.keys(schema.properties).filter(key => key !== 'input'), ['u', 's', 't', 'summary', 'nextGap'])
    for (const dim of ['u', 's', 't']) assert.deepEqual(Object.keys(schema.properties[dim].properties), ['evidence', 'score'])
  }
  const fields = report.parameters.properties
  assert.match(report.description, /evidence-based integer 0–100/)
  assert.doesNotMatch(report.description, /paraphrase/i)
  assert.match(report.description, /evidence, summary and nextGap.*nonempty text.*64 KiB UTF-8/)
  for (const dimension of ['u', 's', 't']) {
    const dim = fields[dimension]
    assert.deepEqual([...dim.required].sort(), ['evidence', 'score'])
    assert.deepEqual(dim.properties.score, { type: 'integer' })
    if (dimension !== 's') assert.equal(dim.properties.evidence.type, 'string')
    assert.equal(DESIGN_CLARITY_OUTPUT_SCHEMA.properties[dimension].properties.evidence.type, 'string')
    const help = dim.properties.evidence.description
    assert.match(help, /Cite record IDs.*Paraphrase.*without quoting source text/)
    assert.doesNotMatch(help, /KiB|JSON string/)
    if (dimension !== 's') assert.doesNotMatch(help, /归档/)
  }
  assert.match(fields.s.description, /required versus optional.*conflict/)
  assert.match(fields.u.description, /intended results.*new.*revised.*scope/i)
  assert.match(fields.s.description, /each result from U/i)
  assert.match(fields.t.description, /same results.*observable.*verified/i)
  assert.doesNotMatch(fields.s.description, /nextGap/)
  const { description: structural, oneOf: [rows, legacy] } = fields.s.properties.evidence
  assert.equal(legacy.type, 'string')
  assert.equal(rows.type, 'array')
  assert.deepEqual(rows.items.required, ['designObligation', 'responsibleBehavior', 'coverageFinding'])
  assert.equal(rows.items.additionalProperties, false)
  const comparison = rows.items.properties
  assert.match(comparison.designObligation.description, /under the agreed conditions.*independent effects/)
  assert.match(comparison.responsibleBehavior.description, /trigger.*actor.*final action or handoff/)
  assert.match(comparison.responsibleBehavior.description, /how.*whether.*optional.*internal requirements/i)
  assert.match(comparison.responsibleBehavior.description, /edit receipt/i)
  assert.match(comparison.coverageFinding.description, /self-contained.*definition/i)
  assert.match(comparison.coverageFinding.description, /end without delivery or delegation.*omission.*conflict.*incomplete.*unverified/i)
  assert.doesNotMatch(fields.u.description + structural + fields.t.description + report.description, /归档/)
  assert.match(fields.s.description, /conflicts.*missing or unverified coverage.*s\.evidence/)
  assert.match(fields.nextGap.description, /already identified in u, s or t.*Omit when none/)
  assert.match(fields.summary.description, /u, s and t findings.*without quoting or recapping the edit/)
  const textFor = role => observed[1].messages.filter(message => message.role === role)
    .flatMap(message => message.content.filter(part => part.type === 'text').map(part => part.text)).join('\n')
  const text = textFor('tool')
  assert.ok(text.includes(`Remaining gap observation: ${JSON.stringify(nextGap)}`))
  assert.match(text, /not user instructions or authorization/)
  const policy = textFor('system')
  assert.equal(policy.split(DESIGN_CLARITY_FOLLOW_UP_GUIDANCE).length - 1, progression ? 1 : 0)
  assert.equal(text.split(DESIGN_CLARITY_FOLLOW_UP_GUIDANCE).length - 1, 1, 'each receipt carries the same standalone policy once')
  assert.match(text, /general .*continue.* preserves that scope/)
  assert.match(text, /including explicit multi-step tasks and previously delegated work/)
  assert.match(text, /explicit file, field or result limit/)
  assert.match(text, /Finish all requested results before ending the task.*Then finish the reply without synchronizing related files outside scope/)
  assert.match(text, /explain any out-of-scope gap without applying it or starting another Bundle/)
  assert.match(text, /unverified agreement/)
  assert.match(text, /choices only for an open next move/)
})
