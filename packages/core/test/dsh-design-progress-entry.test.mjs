/** Native function-tool request assembly only; no model, invocation or PTC claim. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { loadDshTestRuntime, createTestSession, nativeSchemas, sessionPlugin, installNativeTools } from './dsh-asar-test-loader.mjs'

const runtime = loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
test.after(() => runtime.close())
const [{ Context }, sessions, prompt, tools, projections, todo, scope, execution] = await Promise.all([
  import('@deepseek-ai/cordis'), import('@deepseek-ai/dsh-session'), import('@deepseek-ai/dsh-system-prompt'),
  import('@deepseek-ai/dsh-tools'), import('@deepseek-ai/dsh-session-projection'), import('@deepseek-ai/dsh-tool-todo'),
  import('@deepseek-ai/dsh-scope'), import(process.env.DSH_TEST_EXECUTION_ENTRY ?? '../src/dsh-design-execution-plugin.ts'),
])

async function fixture(t, { nativeTodo = true, ancestorTodo = false } = {}) {
  const ctx = new Context(), selected = new WeakSet(), liveScopes = [], workspaceListeners = []
  t.after(async () => { for (const live of liveScopes.reverse()) await live.dispose(); await ctx.fiber.dispose() })
  for (const plugin of [await sessionPlugin(ctx, sessions), projections.default, prompt.default, tools.default]) await ctx.plugin(plugin)
  await installNativeTools(ctx)
  const standing = ancestorTodo ? {} : undefined
  const standingScope = standing ? scope.createScope(ctx, standing) : undefined
  if (standingScope) liveScopes.push(standingScope)
  if (nativeTodo) await (standingScope?.ctx ?? ctx).plugin(todo, { allowParallelInProgress: false })
  const definition = name => tools.defineTool({ name, description: `Original ${name}.`,
    parameters: { path: { type: 'string', required: true } },
    output: { schema: { type: 'null' }, render: () => [] }, execute() { throw Error('assembly must not execute tools') } })
  if (!nativeTodo) ctx.tools.register(definition('todo_write'))
  for (const name of ['edit', 'write', 'apply_patch', 'read']) ctx.tools.register(definition(name))
  // Selection/registration are public Design-service seams. No design task,
  // project mutation or private helper is needed to inspect an initial request.
  ctx.provide('design', {
    kitForAgent: agent => selected.has(agent) ? { name: 'selected-kit', version: '1' } : undefined,
    registerClarityRuntime: () => () => {},
    registerWorkspaceChangeListener: listener => { workspaceListeners.push(listener); return () => {} },
  })
  ctx.provide('subprocess', {})
  await ctx.plugin(execution, { maxArtifactInputFiles: 10, maxArtifactInputPathBytes: 1024,
    maxArtifactInputFileBytes: 1024, maxArtifactInputTotalBytes: 10240 })
  let carrier
  await ctx.plugin({ inject: ['tools', 'systemPrompt', 'sessionProjections'], apply(inner) { carrier = inner } })
  const makeAgent = async ({ isSelected = false, origin, open = true } = {}) => {
    const session = await createTestSession(ctx, sessions.SessionId(randomUUID()), origin ? { origin } : {})
    const agent = { id: session.id, session, status: 'running',
      inject() { assert.fail('no model inbox update') }, steer() { assert.fail('no steering') }, followup() { assert.fail('no model turn') } }
    const live = scope.createScope(carrier, agent, { parent: standing }); liveScopes.push(live); agent.ctx = live.ctx
    if (isSelected) selected.add(agent)
    if (open) session.append('turn/start', { turn: 1 })
    return agent
  }
  const assemble = agent => agent.ctx.systemPrompt.assemble({ scope: agent, agent })
  const names = assembly => assembly.tools.map(tool => tool.name)
  return { ctx, standing, selected, makeAgent, assemble, names, definition,
    selectionChanged(agent) { for (const listener of workspaceListeners) listener({ kind: 'selection-changed', agent }) } }
}

test('selected Kit preserves inherited todo without claiming progress or changing file tools', async t => {
  const f = await fixture(t), agent = await f.makeAgent({ isSelected: true })
  const foreign = [{ content: 'Existing user task', status: 'in_progress' }]
  agent.session.append('todo/write', { todos: foreign })
  const events = agent.session.snapshotEvents(), registry = nativeSchemas(tools, f.ctx.tools, agent)
  const global = f.ctx.tools.get('todo_write')
  const actual = await f.assemble(agent)
  assert.equal(f.names(actual).includes('todo_write'), true)
  for (const name of ['edit', 'write', 'apply_patch', 'read']) {
    assert.deepEqual(actual.tools.find(tool => tool.name === name), registry.find(tool => tool.name === name))
  }
  assert.equal(f.ctx.tools.get('todo_write', agent), global, 'selection keeps the live native tool available')
  assert.equal(f.ctx.tools.get('todo_write'), global, 'the original global definition remains intact')
  assert.deepEqual(nativeSchemas(tools, f.ctx.tools, agent), registry)
  assert.deepEqual(agent.session.snapshotEvents(), events, 'assembly does not append initial progress')
  assert.deepEqual(f.ctx.sessionProjections.snapshot(agent.session, ['todos']).values.todos, foreign)
})

test('selected Kit preserves standing-ancestor todo, siblings and own overrides', async t => {
  const f = await fixture(t, { ancestorTodo: true }), agent = await f.makeAgent({ isSelected: true })
  const sibling = await f.makeAgent(), ownedAgent = await f.makeAgent({ isSelected: true })
  const native = f.ctx.tools.get('todo_write', f.standing), owned = f.definition('todo_write')
  t.after(ownedAgent.ctx.tools.register(owned))
  assert.equal(scope.scopeParentOf(agent), f.standing)
  assert.equal(f.ctx.tools.get('todo_write'), undefined, 'the Host preset contributes no global todo definition')
  assert.ok(native)
  assert.match(native.description, /exactly one todo/)
  assert.equal(f.ctx.tools.get('todo_write', agent), native, 'the root Agent inherits the actual native tool')
  assert.equal(f.ctx.tools.get('todo_write', ownedAgent), owned)
  const foreign = [{ content: 'Keep the existing user task', status: 'in_progress' }]
  agent.session.append('todo/write', { todos: foreign })
  const before = agent.session.snapshotEvents(), registry = nativeSchemas(tools, f.ctx.tools, agent)
  const actual = await f.assemble(agent)
  assert.equal(f.names(actual).includes('todo_write'), true)
  assert.equal(f.ctx.tools.get('todo_write', agent), native)
  for (const name of ['edit', 'write', 'apply_patch', 'read']) {
    assert.deepEqual(actual.tools.find(tool => tool.name === name), registry.find(tool => tool.name === name))
  }
  assert.deepEqual(agent.session.snapshotEvents(), before, 'initial assembly does not claim native progress')
  assert.deepEqual(f.ctx.sessionProjections.snapshot(agent.session, ['todos']).values.todos, foreign)
  assert.equal(f.ctx.tools.get('todo_write', f.standing), native)
  assert.equal(f.ctx.tools.get('todo_write', sibling), native)
  assert.equal(f.names(await f.assemble(sibling)).includes('todo_write'), true)
  const overridden = await f.assemble(ownedAgent)
  assert.equal(f.ctx.tools.get('todo_write', ownedAgent), owned, 'the SDK keeps exact-scope registrations visible')
  assert.equal(overridden.tools.find(tool => tool.name === 'todo_write').description, owned.description)
  f.selected.delete(agent); f.selectionChanged(agent)
  assert.equal(f.ctx.tools.get('todo_write', agent), native, 'selection exit keeps inherited native todo')
})

test('Kit selection and exit leave all native tool scopes unchanged', async t => {
  const f = await fixture(t), selected = await f.makeAgent({ isSelected: true })
  assert.equal(f.names(await f.assemble(selected)).includes('todo_write'), true)
  f.selected.delete(selected)
  f.selectionChanged(selected)
  assert.ok(f.ctx.tools.get('todo_write', selected), 'selection exit retains the native tool')
  assert.equal(f.names(await f.assemble(selected)).includes('todo_write'), true)
  const other = await f.makeAgent(), child = await f.makeAgent({ isSelected: true, origin: 'subagent' })
  assert.equal(child.session.header.origin, 'subagent')
  const closed = await f.makeAgent({ isSelected: true, open: false })
  for (const agent of [other, child, closed]) assert.equal(f.names(await f.assemble(agent)).includes('todo_write'), true)
  assert.equal(f.names(await f.ctx.systemPrompt.assemble({})).includes('todo_write'), true)
})

test('initial Design progress assembly preserves todo when its native projection is absent', async t => {
  const f = await fixture(t, { nativeTodo: false }), agent = await f.makeAgent({ isSelected: true })
  assert.equal(f.ctx.sessionProjections.snapshot(agent.session, ['todos']).values.todos, undefined)
  const before = agent.session.snapshotEvents()
  assert.equal(f.names(await f.assemble(agent)).includes('todo_write'), true)
  assert.deepEqual(agent.session.snapshotEvents(), before)
})

test('initial Design progress assembly preserves an Agent-owned todo override', async t => {
  const f = await fixture(t), agent = await f.makeAgent({ isSelected: true }), owned = f.definition('todo_write')
  const remove = agent.ctx.tools.register(owned); t.after(remove)
  assert.notEqual(f.ctx.tools.get('todo_write'), owned)
  assert.equal(f.ctx.tools.get('todo_write', agent), owned)
  const actual = await f.assemble(agent)
  assert.equal(f.names(actual).includes('todo_write'), true)
  assert.equal(actual.tools.find(tool => tool.name === 'todo_write').description, owned.description)
})

test('Kit selection retains the native tool across turn closure and late stopping events', async t => {
  const f = await fixture(t), agent = await f.makeAgent({ isSelected: true })
  const native = f.ctx.tools.get('todo_write', agent)
  await f.assemble(agent)
  const signal = new AbortController().signal
  await agent.ctx.serial('agent/turn-stopping', { agent, turn: 1, signal })
  assert.equal(f.ctx.tools.get('todo_write', agent), native)
  agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  agent.session.append('turn/start', { turn: 2 })
  await f.assemble(agent)
  await agent.ctx.serial('agent/turn-stopping', { agent, turn: 1, signal })
  assert.equal(f.ctx.tools.get('todo_write', agent), native)
  f.selected.delete(agent); f.selectionChanged(agent)
  assert.equal(f.ctx.tools.get('todo_write', agent), native)
})

// rc.4 captures tool schemas before prompt variables run. Exercise the public
// capture -> assemble -> execute order, rather than only inspecting assembly.
const supportsToolStep = Object.hasOwn(JSON.parse(runtime.readPackageFile('@deepseek-ai/dsh-tools', 'package.json')).exports, './pipeline')
for (const state of ['ordinary', 'selected-kit', 'progress-projection']) {
  test(`native todo executes after schema capture and prompt assembly: ${state}`, { skip: !supportsToolStep }, async t => {
    const { ToolStep } = await import('@deepseek-ai/dsh-tools/pipeline')
    const { beginDshDesignProgress } = await import(process.env.DSH_TEST_PROGRESS_ENTRY ?? '../src/dsh-design-progress.ts')
    const f = await fixture(t), agent = await f.makeAgent({ isSelected: state !== 'ordinary' })
    const step = ToolStep.capture(agent.ctx.tools, agent)
    const actual = await agent.ctx.systemPrompt.assemble({ scope: agent, agent, session: agent.session, toolStep: step })
    assert.equal(f.names(actual).includes('todo_write'), true)
    // Bundle admission can also happen after a tool step was captured.
    const handle = state === 'progress-projection' ? beginDshDesignProgress(agent, {
      invocationId: randomUUID(), projectId: 'project-one', content: 'Actual Bundle work',
    }) : undefined
    if (handle) assert.equal(handle.active, true)
    const todos = [{ content: 'Implement the saved design', status: 'in_progress' }]
    const result = await agent.ctx.tools.execute({ agent, toolStep: step, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: 'native-plan', name: 'todo_write', arguments: JSON.stringify({ todos }) }] })
    assert.equal(result.results[0].result.isError, false, JSON.stringify(result))
    assert.deepEqual(f.ctx.sessionProjections.snapshot(agent.session, ['todos']).values.todos, todos)
    handle?.settle({ kind: 'completed' })
    assert.deepEqual(f.ctx.sessionProjections.snapshot(agent.session, ['todos']).values.todos, todos,
      'late Design settlement cannot replace the native Agent plan')
    const nextStep = ToolStep.capture(agent.ctx.tools, agent)
    const next = await agent.ctx.systemPrompt.assemble({ scope: agent, agent, session: agent.session, toolStep: nextStep })
    assert.equal(f.names(next).includes('todo_write'), true)
    handle?.dispose()
  })
}

for (const outcome of ['complete', 'failed', 'cancelled']) {
  test(`main Bundle scope releases native planning after ${outcome}`, { skip: !supportsToolStep }, async t => {
    const { ToolStep } = await import('@deepseek-ai/dsh-tools/pipeline')
    const { beginDshDesignProgress } = await import(process.env.DSH_TEST_PROGRESS_ENTRY ?? '../src/dsh-design-progress.ts')
    const { createMainBundleBridge, activeMainBundleWork } = await import(process.env.DSH_TEST_MAIN_BUNDLE_ENTRY ?? '../src/dsh-main-bundle.ts')
    const f = await fixture(t), agent = await f.makeAgent({ isSelected: true })
    const original = f.ctx.tools.get('todo_write', agent)
    const initial = [{ content: 'Keep the development plan', status: 'pending' }]
    agent.session.append('todo/write', { todos: initial })
    const handle = beginDshDesignProgress(agent, { invocationId: randomUUID(), projectId: 'project-one', content: 'Scoped Bundle' })
    const bridge = createMainBundleBridge({ async run() { assert.fail('main execution cannot start a child') } })
    let terminal, settle
    const settled = new Promise(resolve => { settle = resolve })
    const port = bridge.wrap({ async run(request) {
      try {
        const receipt = await bridge.runtime.run({ parent: agent, signal: request.signal,
          workspace: { async publish() { return { kind: 'published', stateRevision: 'fixture-revision', diff: '' } } },
          resources: {}, activity: { async observeTool() {} }, allowedInheritedTools: ['read'], handoff: 'must_edit',
          systemPrompt: 'Scoped test method', prompt: 'Scoped test task',
        })
        return receipt.kind === 'failed' ? { kind: 'failed', summary: 'Fixture failure', diagnostics: receipt.diagnostics }
          : { kind: 'completed', summary: 'Fixture settlement', projectRoot: '/fixture', stateRevision: receipt.stateRevision,
            clarity: { status: 'pending', summary: 'Native assessment remains separate.' } }
      } catch (error) { return { kind: 'cancelled', summary: String(error), diagnostics: [] } }
    } }, () => true)
    const request = { agent, name: 'fixture-bundle', rootCallId: 'fixture-main', signal: new AbortController().signal }
    assert.equal((await port.run(request)).kind, 'in_progress')
    port.onMainSettlement(agent, async result => { terminal = result; handle.settle(result); settle() })
    const during = ToolStep.capture(agent.ctx.tools, agent)
    const active = await agent.ctx.systemPrompt.assemble({ scope: agent, agent, session: agent.session, toolStep: during })
    assert.equal(f.names(active).includes('todo_write'), false, 'the Bundle retains its own declared execution tools')
    assert.equal(f.names(active).includes('design_publish'), true)
    if (outcome === 'cancelled') {
      await agent.ctx.serial('agent/turn-stopping', { agent, turn: 1, signal: new AbortController().signal })
      await settled
      await new Promise(resolve => setImmediate(resolve))
    } else {
      const result = await agent.ctx.tools.execute({ agent, toolStep: during, signal: new AbortController().signal,
        calls: [{ type: 'tool-call', id: 'finish-main', name: 'design_publish', arguments: JSON.stringify({ action: outcome,
          ...(outcome === 'failed' ? { diagnostics: ['Explicit fixture failure'] } : {}) }) }] })
      assert.equal(result.results[0].result.isError, false, JSON.stringify(result))
      await settled
    }
    assert.equal(terminal.kind, outcome === 'complete' ? 'completed' : outcome)
    assert.equal(activeMainBundleWork(agent), undefined)
    assert.equal(f.ctx.tools.get('todo_write', agent), original)
    const step = ToolStep.capture(agent.ctx.tools, agent)
    const after = await agent.ctx.systemPrompt.assemble({ scope: agent, agent, session: agent.session, toolStep: step })
    assert.equal(f.names(after).includes('todo_write'), true)
    const replacement = [{ content: 'Continue normal development', status: 'in_progress' }]
    const result = await agent.ctx.tools.execute({ agent, toolStep: step, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: 'restored-plan', name: 'todo_write', arguments: JSON.stringify({ todos: replacement }) }] })
    assert.equal(result.results[0].result.isError, false, JSON.stringify(result))
    handle.settle({ kind: 'completed' })
    assert.deepEqual(f.ctx.sessionProjections.snapshot(agent.session, ['todos']).values.todos, replacement)
    handle.dispose()
  })
}
