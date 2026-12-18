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

test('initial Design progress assembly omits inherited todo without claiming progress or changing file tools', async t => {
  const f = await fixture(t), agent = await f.makeAgent({ isSelected: true })
  const foreign = [{ content: 'Existing user task', status: 'in_progress' }]
  agent.session.append('todo/write', { todos: foreign })
  const events = agent.session.snapshotEvents(), registry = nativeSchemas(tools, f.ctx.tools, agent)
  const global = f.ctx.tools.get('todo_write')
  const actual = await f.assemble(agent)
  assert.equal(f.names(actual).includes('todo_write'), false)
  for (const name of ['edit', 'write', 'apply_patch', 'read']) {
    assert.deepEqual(actual.tools.find(tool => tool.name === name), registry.find(tool => tool.name === name))
  }
  assert.equal(f.ctx.tools.get('todo_write', agent), undefined, 'public scoped restriction precedes the schema snapshot')
  assert.equal(f.ctx.tools.get('todo_write'), global, 'the original global definition remains intact')
  assert.deepEqual(nativeSchemas(tools, f.ctx.tools, agent), registry.filter(tool => tool.name !== 'todo_write'))
  assert.deepEqual(agent.session.snapshotEvents(), events, 'assembly does not append initial progress')
  assert.deepEqual(f.ctx.sessionProjections.snapshot(agent.session, ['todos']).values.todos, foreign)
})

test('initial Design progress assembly masks standing-ancestor todo while preserving siblings and own overrides', async t => {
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
  assert.equal(f.names(actual).includes('todo_write'), false)
  assert.equal(f.ctx.tools.get('todo_write', agent), undefined)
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
  assert.equal(f.ctx.tools.get('todo_write', agent), native, 'selection exit restores inherited native todo')
})

test('initial Design progress assembly restores on Kit exit and leaves other native scopes unchanged', async t => {
  const f = await fixture(t), selected = await f.makeAgent({ isSelected: true })
  assert.equal(f.names(await f.assemble(selected)).includes('todo_write'), false)
  f.selected.delete(selected)
  f.selectionChanged(selected)
  assert.ok(f.ctx.tools.get('todo_write', selected), 'selection exit restores before the next tool activation')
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

test('initial Design progress masks release before turn close and ignore a prior turn stopping', async t => {
  const f = await fixture(t), agent = await f.makeAgent({ isSelected: true })
  await f.assemble(agent)
  assert.equal(f.ctx.tools.get('todo_write', agent), undefined)
  const signal = new AbortController().signal
  await agent.ctx.serial('agent/turn-stopping', { agent, turn: 1, signal })
  assert.ok(f.ctx.tools.get('todo_write', agent))
  agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  agent.session.append('turn/start', { turn: 2 })
  await f.assemble(agent)
  await agent.ctx.serial('agent/turn-stopping', { agent, turn: 1, signal })
  assert.equal(f.ctx.tools.get('todo_write', agent), undefined, 'late prior-turn stop cannot release current ownership')
  f.selected.delete(agent); f.selectionChanged(agent)
  assert.ok(f.ctx.tools.get('todo_write', agent))
})
