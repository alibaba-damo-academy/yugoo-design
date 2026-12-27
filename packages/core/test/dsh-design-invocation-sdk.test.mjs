/** Installed SDK tool scheduler/Agent loop with a scripted adapter; no live model or Host profile. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadDshTestRuntime, sessionPlugin, installNativeTools } from './dsh-asar-test-loader.mjs'

assert.ok(process.env.DSH_TEST_WEB_ANCHOR || process.env.DSH_TEST_ASAR, 'supply an exact installed SDK graph')
const runtime = loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
const { Context } = await import('@deepseek-ai/cordis')
const { apply } = await import('../src/dsh-run-design-skill-tool.ts')
const { installDesignResumeRouting } = await import('../src/dsh-design-resume.ts')
const { resumeDesignExecution } = await import('../src/design-execution-runtime.ts')
const [llm, sessions, prompt, tools, agents, loop, projections] = await Promise.all(
  ['dsh-llm', 'dsh-session', 'dsh-system-prompt', 'dsh-tools', 'dsh-agent', 'dsh-agent-loop', 'dsh-session-projection']
    .map(name => import('@deepseek-ai/' + name)))
test.after(() => runtime.close())

function response(calls, { text, reasoning, name = 'run_design_skill' } = {}) {
  const blocks = [
    ...(reasoning === undefined ? [] : [{ type: 'reasoning', text: reasoning }]),
    ...(text === undefined ? [] : [{ type: 'text', text }]),
    ...calls.map(args => ({ type: 'tool-call', id: llm.ToolCallId(randomUUID()), name, arguments: JSON.stringify(args) })),
  ]
  return blocks.flatMap((block, index) => [
    { type: 'block-start', index, blockType: block.type },
    { type: 'block-end', index, block },
  ]).concat([
    { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } },
    { type: 'finish', reason: { kind: calls.length ? 'tool-calls' : 'stop' } },
  ])
}
const missing = (name = 'example', brief = 'Original bounded task.') => response([{ name, brief }], {
  reasoning: 'I will run the localized skill and persist its result. This is reasoning, not visible text.',
})
const stop = () => response([], { text: 'Reported the result without another Design invocation.' })

function handoff(request, kind = 'must_edit') {
  return { kind: 'await_user', summary: 'Review the saved result.', gate: { kind,
    invocationId: request.invocationId, pin: { invocationId: request.invocationId,
      projectId: '11111111-1111-4111-8111-111111111111', kitName: 'fixture', kitVersion: '1.0',
      skillName: request.name, bundleVersion: '1.0', stateRevision: 'a'.repeat(40) },
    ...(kind === 'user_continue' ? { action: { routeId: 'execute_plan', label: { en: 'Execute plan', zh: '执行计划' } } } : {}),
  } }
}

async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'design-invocation-sdk-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  for (const [plugin, config] of [[llm.default], [await sessionPlugin(ctx, sessions)], [prompt.default, { persona: 'bounded fixture' }],
    [tools.default], [projections.default], [agents.default], [loop.default, { agents: [] }]]) await ctx.plugin(plugin, config)
  await installNativeTools(ctx)
  const requests = [], runs = [], results = []
  class Scripted extends llm.LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) {
      const index = requests.length
      requests.push(request)
      assert.ok(index < 10, 'scripted model requests remain bounded')
      yield* await options.step(index, request)
    }
  }
  ctx.llm.registerAdapter(['design-fixture'], new Scripted())
  const takeResume = options.resolveGate && installDesignResumeRouting(ctx, options.resolveGate)
  apply(ctx, {
    onMainSettlement() {},
    async run(request) {
      runs.push(request)
      if (options.run) return options.run(request)
      return handoff(request)
    },
  }, takeResume)
  ctx.on('tools/result', (exec, result) => {
    if (exec.name === 'run_design_skill') results.push({ callId: exec.callId, ...result })
  })
  const handle = await ctx.agents.create({ sessionId: sessions.SessionId(randomUUID()), meta: { cwd: root },
    agentOptions: { provider: 'design-fixture', model: 'same-native-route' } })
  t.after(() => handle.dispose())
  const agent = handle.agent
  const user = (text = 'Generate the fixture design.') => llm.createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  async function turn(text) { agent.followup(user(text)); await agent.whenIdle() }
  return { ctx, agent, user, turn, requests, runs, results, events: () => agent.session.snapshotEvents() }
}

test('an invocation without visible assistant text starts once and retains must_edit conclusion', { timeout: 15000 }, async t => {
  const f = await fixture(t, { step: () => missing() })
  await f.turn()
  assert.equal(f.requests.length, 1, JSON.stringify(f.events().filter(event => event.type === 'turn/end')))
  assert.equal(f.runs.length, 1)
  assert.equal(f.results.length, 1)
  assert.equal(f.results[0].value.kind, 'await_user')
  assert.equal(f.results[0].value.gate.kind, 'must_edit')
  assert.equal(f.results[0].concludesTurn, true)
  assert.equal(f.events().filter(e => e.type === 'turn/end').length, 1)
})

for (const kind of ['must_edit', 'user_continue']) test(`native existing ${kind} permits same-turn authorized revision`, { timeout: 15000 }, async t => {
  const f = await fixture(t, {
    step: n => n === 0 ? response([{ name: 'example' }]) : n === 1
      ? response([{ name: 'example', revise_pending: true }]) : stop(),
    run: request => request.revisePending
      ? handoff(request, kind)
      : { ...handoff({ ...request, invocationId: 'previous-run' }, kind), existingWait: true },
  })
  await f.turn('Revise the invitation rule and preserve the other answers.')
  assert.equal(f.runs.length, 2)
  assert.equal(f.runs[1].revisePending, true)
  assert.equal(f.results[0].value.existingWait, true)
  assert.notEqual(f.results[0].concludesTurn, true)
  assert.ok(f.results.every(result => !result.isError), 'the native output schema accepts the outcome metadata')
  assert.equal(f.results[1].value.existingWait, undefined)
  assert.equal(f.results[1].concludesTurn === true, kind === 'must_edit')
})

test('a real resume publishing another wait under the old id retains same-turn protection', { timeout: 15000 }, async t => {
  const old = handoff({ name: 'example', invocationId: 'previous-run' }, 'user_continue')
  const skill = { name: 'example', version: '1.0', execution: { mode: 'subagent', handoff: 'user_continue', resumeAction: old.gate.action } }
  const kit = { name: 'fixture', version: '1.0', skills: [skill] }
  let resumed = 0
  const f = await fixture(t, {
    step: n => n === 0 ? response([{ name: 'example' }]) : n < 3
      ? response([{ name: 'example', action: { routeId: 'execute_plan' } }]) : stop(),
    async run(request) {
      if (!request.action) return { ...old, existingWait: true }
      const result = await resumeDesignExecution({ kind: 'resume_execution', invocationId: old.gate.invocationId,
        gate: old.gate, routeId: request.action.routeId }, { ...old.gate.pin, kit }, request.signal, {
        async run(input) {
          resumed++
          assert.equal(input.mode, 'resume')
          return { kind: 'committed', stateRevision: 'b'.repeat(40), stateStatus: 'pending' }
        },
      })
      assert.equal(result.kind, 'await_user')
      return { kind: result.kind, summary: 'A new plan now waits.', gate: result.gate }
    },
  })
  await f.turn('Execute plan')
  assert.equal(resumed, 1)
  assert.equal(f.runs.length, 2)
  assert.equal(f.results[1].value.gate.invocationId, 'previous-run')
  assert.equal(f.results[1].value.gate.pin.stateRevision, 'b'.repeat(40))
  assert.equal(f.results[1].value.existingWait, undefined)
  assert.equal(f.results[2].isError, true)
  assert.match(f.results[2].error.message, /cannot run again in this user turn/)
})

test('normal in_progress work has no communication correction quota or forced end', { timeout: 15000 }, async t => {
  const f = await fixture(t, { step: n => n < 2 ? missing() : stop(),
    run: () => ({ kind: 'in_progress', summary: 'Existing main engagement.' }) })
  await f.turn()
  assert.equal(f.requests.length, 3)
  assert.equal(f.runs.length, 2)
  assert.deepEqual(f.results.map(r => r.value.kind), ['in_progress', 'in_progress'])
  assert.ok(f.results.every(r => !r.concludesTurn && !r.isError))
})

for (const kind of ['invalid', 'failed', 'cancelled']) test(`controller ${kind} remains the actual outcome without protocol substitution`, { timeout: 15000 }, async t => {
  const value = kind === 'invalid'
    ? { kind, summary: 'Unknown Design skill.' }
    : { kind, summary: 'Execution did not complete.', diagnostics: ['explicit fixture failure'] }
  const f = await fixture(t, { step: n => n === 0 ? missing() : stop(), run: () => value })
  await f.turn()
  assert.equal(f.requests.length, 2)
  assert.equal(f.runs.length, 1)
  assert.equal(f.results.length, 1)
  assert.deepEqual(f.results[0].value, value)
  assert.notEqual(f.results[0].concludesTurn, true)
})

test('native tool permission refusal still prevents controller execution', { timeout: 15000 }, async t => {
  const f = await fixture(t, { step: n => n === 0 ? missing() : stop() })
  f.ctx.tools.guard(exec => exec.name === 'run_design_skill' ? 'fixture permission refusal' : undefined)
  await f.turn()
  assert.equal(f.requests.length, 2)
  assert.equal(f.runs.length, 0)
  assert.equal(f.results.length, 1)
  assert.equal(f.results[0].isError, true)
  assert.match(f.results[0].error.message, /fixture permission refusal/)
})

test('native name-only call receives the unique human selection once, before the next turn', { timeout: 15000 }, async t => {
  const { gate } = handoff({ name: 'example', invocationId: 'saved' }, 'user_continue')
  const f = await fixture(t, {
    resolveGate: async (_, text) => text === gate.action.label.en ? gate : undefined,
    step: () => response([{ name: 'example' }]),
  })
  await f.turn(gate.action.label.en)
  assert.equal(f.runs.length, 1)
  assert.equal(f.runs[0].action, undefined)
  assert.deepEqual(f.runs[0].claimedResume, gate)
  await f.turn('Discuss the plan.')
  assert.equal(f.runs.length, 2)
  assert.equal(f.runs[1].claimedResume, undefined)
})

test('a declared user_continue waits for a new human turn and preserves its exact action route', { timeout: 15000 }, async t => {
  const f = await fixture(t, { step: n => n === 0 ? missing() : n === 1 || n === 3
    ? response([{ name: 'example', action: { routeId: 'execute_plan' } }]) : stop(),
    run: request => request.action ? { kind: 'in_progress', summary: 'Accepted plan executing.' } : {
      kind: 'await_user', summary: 'Review the plan.', gate: { kind: 'user_continue',
        invocationId: request.invocationId, pin: { invocationId: request.invocationId,
          projectId: '11111111-1111-4111-8111-111111111111', kitName: 'fixture', kitVersion: '1.0',
          skillName: request.name, bundleVersion: '1.0', stateRevision: 'a'.repeat(40) },
        action: { routeId: 'execute_plan', label: { en: 'Execute plan', zh: '执行计划' } } },
    } })
  await f.turn()
  assert.equal(f.runs.length, 1)
  assert.equal(f.results[0].value.gate.kind, 'user_continue')
  assert.equal(f.results[1].isError, true)
  assert.match(f.results[1].error.message, /cannot run again in this user turn/)
  // Resume in the next actual Host turn, using the user's already selected route.
  await f.turn('Execute plan.')
  assert.equal(f.runs.length, 2)
  assert.deepEqual(f.runs[1].action, { routeId: 'execute_plan' })
  assert.deepEqual(f.events().filter(e => e.type === 'turn/start').map(e => e.data.turn), [1, 2])
})

for (const kind of ['must_edit', 'user_continue']) test(`native ${kind} lets queued direct steering select another Bundle in the same turn`, { timeout: 15000 }, async t => {
  let f
  f = await fixture(t, {
    step: n => n === 0 ? missing() : n === 1 ? missing('flow_design', 'The user explicitly asked for the flow.') : stop(),
    run(request) {
      if (request.name === 'example') {
        // This is the native inbox, not a fabricated Session event or caller brief.
        f.agent.inject(f.user('Leave the questions for later; design the flow now.'))
        return handoff(request, kind)
      }
      return { kind: 'in_progress', summary: 'Flow design started.' }
    },
  })
  await f.turn()
  assert.deepEqual(f.runs.map(request => request.name), ['example', 'flow_design'])
  assert.deepEqual(f.events().filter(e => e.type === 'turn/start').map(e => e.data.turn), [1])
  assert.equal(f.results[0].value.kind, 'await_user', 'the old Bundle remains incomplete')
  assert.equal(f.runs[1].action, undefined, 'a new task never consumes the old continuation route')
  assert.ok(f.results.every(result => !result.isError))
})

test('native same-turn direct acceptance retains the exact user_continue action', { timeout: 15000 }, async t => {
  let f
  f = await fixture(t, {
    step: n => n === 0 ? missing() : n === 1
      ? response([{ name: 'example', action: { routeId: 'execute_plan' } }]) : stop(),
    run(request) {
      if (!request.action) {
        f.agent.inject(f.user('Execute plan'))
        return handoff(request, 'user_continue')
      }
      return { kind: 'in_progress', summary: 'Accepted plan executing.' }
    },
  })
  await f.turn()
  assert.equal(f.runs.length, 2)
  assert.deepEqual(f.runs[1].action, { routeId: 'execute_plan' })
  assert.deepEqual(f.events().filter(e => e.type === 'turn/start').map(e => e.data.turn), [1])
  assert.ok(f.results.every(result => !result.isError))
})

test('a Worker can replace independent literals in one native call with one bound receipt', async t => {
  const { createDshDesignDelegation } = await import('../src/dsh-producer-delegation.ts')
  const { createDesignArtifactAttemptRegistry } = await import('../src/artifact-attempt-registry.ts')
  const { bindProducerWorkspace } = await import('../src/dsh-design-execution-plugin.ts')
  const tools = new Map(), writes = []
  let content = 'alpha kept beta', assignment_id
  const name = 'design_worker_edit_artifact'
  const edits = [{ old_text: 'alpha', new_text: 'first' }, { old_text: 'beta', new_text: 'last' }]
  const f = await fixture(t, { step: n => {
    if (n === 0) return response([
      { assignment_id, edits: [] },
      { assignment_id, edits: [edits[0], { old_text: 'absent', new_text: '' }] },
      { assignment_id, edits, ...edits[0] },
      { assignment_id, edits, replace_all: true },
      { assignment_id, edits: [{ old_text: content, new_text: '' }] },
      { assignment_id, old_text: content, new_text: '' },
      { assignment_id, old_text: content, new_text: '', replace_all: true },
      { assignment_id, old_text: 'kept' },
    ], { name })
    if (n === 1) return response([{ assignment_id, edits }], { name })
    if (n === 2) return response([{ assignment_id, old_text: 'first', new_text: '\ufeffstart' }], { name })
    return stop()
  } })
  const { port } = await bindProducerWorkspace({
    async list() { return ['sample/file.html'] },
    async openWorkingCopy() {
      return {
        async readText() { return content },
        async readBytes() { return Buffer.from(content) },
        async writeText(path, value) { writes.push([path, value]); content = value },
      }
    },
  }, 'revision', { name: 'sample' })
  const delegation = createDshDesignDelegation({
    skillName: 'sample', provider: 'dsh-design-file-worker', maxDepth: 3,
    attempts: createDesignArtifactAttemptRegistry(), recordAttempt() {}, workspace: port,
    startFileWorker: async request => {
      request.installWorkerTools(f.ctx, f.agent)
      assignment_id = request.prompt[0].text.match(/assignment_id "([^"]+)"/)[1]
      const result = f.turn(request.prompt[0].text).then(() => ({ stopReason: 'completed', output: [] }))
      return { id: 'sample-worker', localAgent: f.agent, result, dispose: async () => {} }
    },
  })
  delegation.install({ tools: { register: tool => tools.set(tool.name, tool) } })
  const receipt = await tools.get('design_delegate_frontier').execute({ batch_id: 'one', items: [{
    artifact_kind: 'html', artifact_id: 'file', artifact_file: 'sample/file.html', prompt: 'Update both labels.',
  }] }, { agent: { session: { id: 'producer' } }, signal: new AbortController().signal })
  assert.equal(receipt.items[0].status, 'completed', receipt.items[0].diagnostic)
  assert.deepEqual(writes, [['sample/file.html', 'first kept last'], ['sample/file.html', '\ufeffstart kept last']])
  assert.equal(receipt.items[0].artifact.bytes, Buffer.byteLength(content))
  assert.equal(receipt.items[0].artifact.sha256, createHash('sha256').update(content).digest('hex'))
  assert.equal(f.requests.length, 4)
  const results = n => f.requests[n].messages.filter(m => m.role === 'tool')
  assert.equal(results(1).filter(m => m.isError).length, 8)
  const replies = results(2).filter(m => !m.isError)
  assert.equal(replies.length, 1)
  assert.match(JSON.stringify(replies[0].content), /replacements.{1,5}2/)
})
