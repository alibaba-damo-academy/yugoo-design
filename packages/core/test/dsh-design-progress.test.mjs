/** Real official Session/projection/todo invariants and scoped tools; zero model requests. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { loadDshTestRuntime, createTestSession, nativeSchemas, sessionPlugin, installNativeTools } from './dsh-asar-test-loader.mjs'

assert.ok(Boolean(process.env.DSH_TEST_WEB_ANCHOR) !== Boolean(process.env.DSH_TEST_ASAR),
  'supply one exact official SDK graph, including its native todo package')
const runtime = loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
const { register } = await import('tsx/esm/api'); register()
const [{ Context }, sessions, prompt, tools, projections, todo, scope, llm, progress] = await Promise.all([
  import('@deepseek-ai/cordis'), import('@deepseek-ai/dsh-session'), import('@deepseek-ai/dsh-system-prompt'),
  import('@deepseek-ai/dsh-tools'), import('@deepseek-ai/dsh-session-projection'),
  import('@deepseek-ai/dsh-tool-todo'), import('@deepseek-ai/dsh-scope'),
  import('@deepseek-ai/dsh-llm'), import('../src/dsh-design-progress.ts'),
])
const { beginDshDesignProgress: begin, hasDshDesignProgress: has, supportsDshDesignProgress: supports,
  disposeDshDesignProgress: disposeProgress } = progress
test.after(() => runtime.close())
// Use the official invariant when this Host supplies it as a separate plugin.
const separateInvariant = Object.hasOwn(
  JSON.parse(runtime.readPackageFile('@deepseek-ai/dsh-tool-todo', 'package.json')).exports, './invariant')

async function fixture(t, { open = true, nativeTodo = true, ancestorTodo = false } = {}) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  for (const plugin of [await sessionPlugin(ctx, sessions), projections.default, prompt.default, tools.default]) await ctx.plugin(plugin)
  await installNativeTools(ctx)
  if (separateInvariant) await ctx.plugin(await import('@deepseek-ai/dsh-invariants'), { enabled: true })
  const standing = ancestorTodo ? {} : undefined
  const standingScope = standing ? scope.createScope(ctx, standing) : undefined
  if (standingScope) t.after(() => standingScope.dispose())
  if (nativeTodo) {
    // Retain the Host's single-active MODEL tool policy. The official durable
    // todo invariant intentionally permits native snapshots of concurrent work.
    await (standingScope?.ctx ?? ctx).plugin(todo, { allowParallelInProgress: false })
    if (separateInvariant) await ctx.plugin(await import('@deepseek-ai/dsh-tool-todo/invariant'))
  }
  const session = await createTestSession(ctx, sessions.SessionId(randomUUID()))
  let wakeups = 0
  // The official todo tests use the same Agent wrapper seam. Here its Context
  // is additionally created by the public native scope API, not a tool mock.
  const agent = { id: session.id, session, status: 'running',
    inject() { wakeups++; throw Error('progress must not inject another model step') },
    steer() { wakeups++; throw Error('progress must not steer another model step') },
    followup() { wakeups++; throw Error('progress must not queue a model turn') } }
  const agentScope = scope.createScope(ctx, agent, { parent: standing })
  agent.ctx = agentScope.ctx
  t.after(() => agentScope.dispose())
  const nativeWrites = () => session.snapshotEvents().filter(event => event.type === 'todo/write')
  const current = () => ctx.sessionProjections.snapshot(session, ['todos']).values.todos
  const todoVisible = () => nativeSchemas(tools, ctx.tools, agent).some(tool => tool.name === 'todo_write')
  const write = todos => session.append('todo/write', { todos })
  const user = (source = { kind: 'user' }) => session.append('user/message',
    llm.createUserMessage({ content: [{ type: 'text', text: 'New input in this conversation.' }], source }),
    { surfaceOp: 'append' })
  const start = turn => session.append('turn/start', { turn })
  const end = turn => session.append('turn/end', { turn, reason: { kind: 'completed' } })
  if (open) start(1)
  t.after(() => {
    assert.equal(wakeups, 0)
    assert.equal(session.snapshotEvents().some(event => event.type === 'assistant/message' || event.type === 'system/request'), false,
      'this fixture installs no LLM adapter or loop and must not fabricate a model execution')
  })
  return { ctx, standing, agent, session, nativeWrites, current, todoVisible, write, user, start, end }
}

const options = (overrides = {}) => ({ invocationId: randomUUID(), projectId: 'project-one',
  content: 'Synchronize the authorized date-help text', ...overrides })

test('capability inspection reads the native projection without acquiring ownership, writing, or masking', async t => {
  const f = await fixture(t)
  const foreign = [{ content: 'Keep this user-owned task', status: 'pending' }]
  f.write(foreign)
  const before = f.session.snapshotEvents()
  assert.equal(supports(f.agent), true)
  assert.equal(supports(f.agent), true)
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  assert.deepEqual(f.current(), foreign)
  assert.deepEqual(f.session.snapshotEvents(), before)
})

test('native progress masks standing-ancestor todo and restores the inherited definition on disposal', async t => {
  const f = await fixture(t, { ancestorTodo: true }), sibling = { id: sessions.SessionId(randomUUID()) }
  const siblingScope = scope.createScope(f.ctx, sibling, { parent: f.standing })
  t.after(() => siblingScope.dispose())
  const native = f.ctx.tools.get('todo_write', f.standing)
  assert.equal(scope.scopeParentOf(f.agent), f.standing)
  assert.equal(f.ctx.tools.get('todo_write'), undefined, 'the Host preset contributes no global todo definition')
  assert.ok(native)
  assert.match(native.description, /exactly one todo/)
  assert.equal(f.ctx.tools.get('todo_write', f.agent), native, 'the root Agent inherits the actual native tool')
  const foreign = [{ content: 'Keep this unrelated work', status: 'in_progress' }]
  f.write(foreign)
  const input = options(), handle = begin(f.agent, input)
  assert.equal(handle.active, true)
  assert.deepEqual(f.current(), [...foreign, { content: input.content, status: 'in_progress' }])
  assert.equal(f.todoVisible(), false)
  assert.equal(f.ctx.tools.get('todo_write', f.agent), undefined)
  assert.equal(f.ctx.tools.get('todo_write', sibling), native, 'a sibling keeps the standing Host capability')
  assert.equal(f.ctx.tools.get('todo_write', f.standing), native, 'the parent definition is unchanged')
  handle.settle({ kind: 'completed' })
  assert.deepEqual(f.current(), [...foreign, { content: input.content, status: 'completed' }])
  handle.dispose()
  assert.equal(has(f.agent), false)
  assert.equal(f.ctx.tools.get('todo_write', f.agent), native)
  assert.equal(f.todoVisible(), true)
})

test('native progress updates the existing todo projection, preserves foreign work, and masks only its root scope', async t => {
  const f = await fixture(t)
  const foreign = [{ content: 'Keep the user-owned plan', status: 'pending' },
    { content: 'Watch an unrelated background task', status: 'in_progress' }]
  f.write(foreign)
  const other = { id: sessions.SessionId(randomUUID()) }
  assert.equal(f.todoVisible(), true)
  assert.match(nativeSchemas(tools, f.ctx.tools, f.agent).find(tool => tool.name === 'todo_write').description, /exactly one todo/)
  assert.equal(has(f.agent), false)
  const input = options()
  const handle = begin(f.agent, input)
  assert.equal(handle.active, true)
  assert.equal(has(f.agent), true)
  assert.deepEqual(f.current(), [...foreign, { content: input.content, status: 'in_progress' }])
  assert.equal(f.current().filter(item => item.status === 'in_progress').length, 2,
    'native projection preserves unrelated active work without changing the model-tool configuration')
  assert.deepEqual(foreign, [{ content: 'Keep the user-owned plan', status: 'pending' },
    { content: 'Watch an unrelated background task', status: 'in_progress' }])
  assert.equal(f.todoVisible(), false, 'a managed Design turn must not ask the model to maintain the same list')
  assert.equal(nativeSchemas(tools, f.ctx.tools, other).some(tool => tool.name === 'todo_write'), true,
    'another native root keeps its ordinary Host todo capability')
  handle.settle({ kind: 'completed' })
  assert.deepEqual(f.current(), [...foreign, { content: input.content, status: 'completed' }])
  assert.equal(has(f.agent), true, 'completion retains the current-turn progress marker')
  assert.equal(f.todoVisible(), false)
  const after = f.nativeWrites().length
  handle.settle({ kind: 'completed' }); handle.settle({ kind: 'failed' })
  assert.equal(f.nativeWrites().length, after, 'terminal callbacks cannot duplicate or downgrade the saved completion')
  f.end(1)
  assert.deepEqual(f.current(), [...foreign, { content: input.content, status: 'completed' }],
    'the official projection keeps the final checklist after turn/end')
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  handle.dispose(); handle.dispose()
})

for (const kind of ['failed', 'cancelled', 'await_user']) test(`${kind} preserves pending work while retaining the turn marker`, async t => {
  const f = await fixture(t), input = options()
  const handle = begin(f.agent, input)
  handle.settle({ kind })
  assert.deepEqual(f.current(), [{ content: input.content, status: 'pending' }])
  assert.equal(has(f.agent), true)
  assert.equal(f.todoVisible(), false)
  const after = f.nativeWrites().length
  handle.settle({ kind })
  assert.equal(f.nativeWrites().length, after)
  handle.dispose()
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
})

test('in_progress is not a completed settlement and can subsequently complete normally', async t => {
  const f = await fixture(t), input = options(), handle = begin(f.agent, input)
  const initial = f.nativeWrites().length
  handle.settle({ kind: 'in_progress' })
  assert.deepEqual(f.current(), [{ content: input.content, status: 'in_progress' }])
  assert.equal(f.nativeWrites().length, initial, 'an unchanged progress status emits no duplicate snapshot')
  assert.equal(has(f.agent), true)
  handle.settle({ kind: 'completed' })
  assert.deepEqual(f.current(), [{ content: input.content, status: 'completed' }])
  handle.dispose()
})

test('settlement rereads the current native list instead of overwriting intervening user work', async t => {
  const f = await fixture(t), input = options()
  f.write([{ content: 'Original user task', status: 'pending' }])
  const handle = begin(f.agent, input)
  const edited = [{ content: 'Added by the user', status: 'in_progress' },
    { content: input.content, status: 'in_progress' }, { content: 'Original user task', status: 'completed' }]
  f.write(edited)
  handle.settle({ kind: 'completed' })
  assert.deepEqual(f.current(), edited.map(item => item.content === input.content ? { ...item, status: 'completed' } : item))
  assert.deepEqual(edited[1], { content: input.content, status: 'in_progress' }, 'projection values are not mutated in place')
  handle.dispose()
})

test('an exact-content collision does not acquire ownership, write, or mask the Host todo tool', async t => {
  const f = await fixture(t), input = options(), foreign = [{ content: input.content, status: 'pending' }]
  f.write(foreign)
  const before = f.nativeWrites().length, handle = begin(f.agent, input)
  assert.equal(handle.active, false)
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  handle.settle({ kind: 'completed' }); handle.dispose()
  assert.equal(f.nativeWrites().length, before)
  assert.deepEqual(f.current(), foreign)
})

test('deleting the owned item is respected and a late settlement cannot restore it', async t => {
  const f = await fixture(t), handle = begin(f.agent, options())
  const foreign = [{ content: 'User replacement plan', status: 'in_progress' }]
  f.write(foreign)
  const before = f.nativeWrites().length
  handle.settle({ kind: 'completed' })
  assert.equal(f.nativeWrites().length, before)
  assert.deepEqual(f.current(), foreign)
  handle.dispose()
})

test('an intervening manual status change is preserved rather than overwritten by settlement', async t => {
  const f = await fixture(t), input = options(), handle = begin(f.agent, input)
  const edited = [{ content: input.content, status: 'pending' }, { content: 'User-added task', status: 'completed' }]
  f.write(edited)
  const before = f.nativeWrites().length
  handle.settle({ kind: 'completed' })
  assert.equal(f.nativeWrites().length, before)
  assert.deepEqual(f.current(), edited)
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  handle.dispose()
})

test('new direct input retires the marker; unrelated plugin input does not', async t => {
  const f = await fixture(t), handle = begin(f.agent, options())
  f.user({ kind: 'yugoo-design' })
  assert.equal(has(f.agent), true)
  f.user()
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  const before = f.nativeWrites().length
  handle.settle({ kind: 'completed' })
  assert.equal(f.nativeWrites().length, before)
  handle.dispose()
})

test('queued direct input invalidates progress before user/message admission without waking a loop', async t => {
  const f = await fixture(t), handle = begin(f.agent, options())
  const queue = source => f.session.append('agent/inbox/spliced', {
    target: 'next-step', start: 0, inserted: [llm.createUserMessage({
      content: [{ type: 'text', text: 'A queued message.' }], source,
    })],
  })
  queue({ kind: 'yugoo-design' })
  assert.equal(has(f.agent), true)
  queue({ kind: 'user' })
  assert.equal(f.session.snapshotEvents().some(event => event.type === 'user/message'), false,
    'the invalidation boundary precedes admission into conversation history')
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  const before = f.nativeWrites().length
  handle.settle({ kind: 'completed' })
  assert.equal(f.nativeWrites().length, before)
  handle.dispose()
})

test('a later invocation reuses only its own settled label and fences the old callback', async t => {
  const f = await fixture(t), input = options(), old = begin(f.agent, input)
  old.settle({ kind: 'await_user' })
  assert.deepEqual(f.current(), [{ content: input.content, status: 'pending' }])
  const current = begin(f.agent, { ...input, invocationId: randomUUID() })
  assert.equal(old.active, false)
  assert.equal(current.active, true)
  assert.deepEqual(f.current(), [{ content: input.content, status: 'in_progress' }])
  const before = f.nativeWrites().length
  old.settle({ kind: 'completed' }); old.dispose()
  assert.equal(f.nativeWrites().length, before)
  assert.equal(has(f.agent), true)
  current.settle({ kind: 'completed' })
  assert.deepEqual(f.current(), [{ content: input.content, status: 'completed' }])
  current.dispose()
})

test('a prior turn callback cannot write into the next turn or retire its current progress', async t => {
  const f = await fixture(t), old = begin(f.agent, options())
  f.end(1)
  assert.equal(has(f.agent), false)
  f.start(2)
  assert.equal(f.current(), null, 'the shipping todo projection resets at turn/start')
  const next = options({ content: 'Continue the current authorized design' }), current = begin(f.agent, next)
  const before = f.nativeWrites().length
  old.settle({ kind: 'completed' }); old.dispose()
  assert.equal(f.nativeWrites().length, before)
  assert.deepEqual(f.current(), [{ content: next.content, status: 'in_progress' }])
  assert.equal(has(f.agent), true)
  current.dispose()
})

test('project change and explicit disposal prevent later native writes and release the mask', async t => {
  const f = await fixture(t)
  let selected = true
  const old = begin(f.agent, options({ isCurrentProject: () => selected }))
  selected = false
  const before = f.nativeWrites().length
  assert.equal(has(f.agent), false)
  old.settle({ kind: 'completed' })
  assert.equal(f.nativeWrites().length, before)
  assert.equal(f.todoVisible(), true)
  old.dispose()
  const current = begin(f.agent, options({ content: 'A new current project task' }))
  current.dispose()
  const afterDispose = f.nativeWrites().length
  current.settle({ kind: 'completed' }); current.dispose()
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  assert.equal(f.nativeWrites().length, afterDispose)
})

test('missing native todo capability and a closed turn produce no marker or forged todo event', async t => {
  const missing = await fixture(t, { nativeTodo: false })
  assert.equal(supports(missing.agent), false)
  const handle = begin(missing.agent, options())
  assert.equal(handle.active, false)
  assert.equal(has(missing.agent), false)
  handle.settle({ kind: 'completed' }); handle.dispose()
  assert.equal(missing.nativeWrites().length, 0)
  const closed = await fixture(t, { open: false }), inactive = begin(closed.agent, options())
  assert.equal(supports(closed.agent), false)
  assert.equal(inactive.active, false)
  assert.equal(has(closed.agent), false)
  assert.equal(closed.todoVisible(), true)
  inactive.settle({ kind: 'completed' }); inactive.dispose()
  assert.equal(closed.nativeWrites().length, 0)
})

function replaceMethod(t, target, name, wrap) {
  const descriptor = Object.getOwnPropertyDescriptor(target, name)
  const original = target[name]
  Object.defineProperty(target, name, { configurable: true, writable: true, value: wrap(original) })
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    if (descriptor) Object.defineProperty(target, name, descriptor)
    else delete target[name]
  }
  t.after(restore)
  return restore
}

test('progress failure during begin preserves native state and leaves no ownership or mask', async t => {
  const f = await fixture(t)
  const foreign = [{ content: 'Keep the existing user task', status: 'in_progress' }]
  f.write(foreign)
  const before = f.nativeWrites().length, failure = Error('native begin progress append failed')
  let attempts = 0
  const restore = replaceMethod(t, f.session, 'append', original => function (type, ...args) {
    if (type === 'todo/write') { attempts++; throw failure }
    return original.call(this, type, ...args)
  })
  assert.throws(() => begin(f.agent, options()), error => error === failure)
  assert.equal(attempts, 1)
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  assert.equal(f.nativeWrites().length, before)
  assert.deepEqual(f.current(), foreign)
  restore()
})

test('progress failure after a successful publication fixture preserves that result and releases ownership', async t => {
  const f = await fixture(t)
  const foreign = [{ content: 'Keep the unrelated user task', status: 'pending' }]
  f.write(foreign)
  const handle = begin(f.agent, options())
  const before = f.current()
  let publications = 0
  f.ctx.tools.register(tools.defineTool({ name: 'publish_design_fixture', description: 'Return a successful publication fixture',
    parameters: {}, output: {
      schema: { type: 'object', additionalProperties: false, properties: { published: { type: 'boolean', required: true } } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    execute() { publications++; return { published: true } },
  }))
  const id = llm.ToolCallId(randomUUID()), name = 'publish_design_fixture'
  const context = { signal: new AbortController().signal, agent: f.agent }
  let publication
  if (typeof f.ctx.tools.presentAs !== 'function') {
    const { results } = await f.ctx.tools.execute({ ...context, calls: [{ type: 'tool-call', id, name, arguments: '{}' }] })
    assert.deepEqual(results.map(entry => entry.callId), [id])
    publication = results[0].result
  } else {
    publication = await f.ctx.tools.execute({ ...context, name, arguments: {}, callId: id })
  }
  assert.equal(publication.isError, false)
  assert.deepEqual(publication.value, { published: true })
  const failure = Error('native settlement progress append failed')
  let attempts = 0
  const restore = replaceMethod(t, f.session, 'append', original => function (type, ...args) {
    if (type === 'todo/write') { attempts++; throw failure }
    return original.call(this, type, ...args)
  })
  assert.throws(() => handle.settle({ kind: 'completed' }), error => error === failure)
  assert.equal(publications, 1, 'the completed business fixture is not retried')
  assert.equal(publication.isError, false, 'the existing publication receipt is not rewritten as a progress failure')
  assert.deepEqual(publication.value, { published: true })
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  assert.deepEqual(f.current(), before, 'failed feedback keeps the last native view and foreign tasks intact')
  handle.settle({ kind: 'completed' }); handle.dispose()
  assert.equal(attempts, 1, 'a late callback cannot automatically retry the failed progress append')
  restore()
})

test('progress failure during partial hook setup removes the real installed mask and observer', async t => {
  const f = await fixture(t)
  const foreign = [{ content: 'Preserve this user task', status: 'pending' }]
  f.write(foreign)
  const failure = Error('native progress hook registration failed')
  let installedSessionObserver = 0, removedSessionObserver = 0, maskWasInstalled = false
  const restore = replaceMethod(t, f.agent.ctx, 'on', original => function (name, ...args) {
    if (name === 'agent/turn-stopping') {
      maskWasInstalled = !f.todoVisible()
      throw failure
    }
    const remove = original.call(this, name, ...args)
    if (name !== 'session/event') return remove
    installedSessionObserver++
    return () => { removedSessionObserver++; return remove() }
  })
  const input = options()
  assert.throws(() => begin(f.agent, input), error => error === failure)
  assert.equal(maskWasInstalled, true, 'failure follows installation of the actual scoped SDK restriction')
  assert.equal(installedSessionObserver, 1)
  assert.equal(removedSessionObserver, 1, 'partial initialization disposes the real previously registered observer')
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  assert.deepEqual(f.current(), [...foreign, { content: input.content, status: 'in_progress' }],
    'cleanup releases only ownership; it neither rewrites a native event nor drops user work')
  assert.equal(f.nativeWrites().length, 2, 'one initial user snapshot and one native begin snapshot; no cleanup retry')
  restore()
})

test('progress failure in capability snapshot remains read-only and returns unsupported', async t => {
  const f = await fixture(t)
  const foreign = [{ content: 'Keep the current user plan', status: 'pending' }]
  f.write(foreign)
  assert.equal(supports(f.agent), true)
  const before = f.session.snapshotEvents(), failure = Error('native projection read failed')
  let attempts = 0
  const projection = f.agent.ctx.get('sessionProjections')
  const restore = replaceMethod(t, projection, 'snapshot', () => function () { attempts++; throw failure })
  assert.equal(supports(f.agent), false)
  assert.equal(attempts, 1)
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  assert.deepEqual(f.session.snapshotEvents(), before)
  restore()
  assert.deepEqual(f.current(), foreign)
})

test('progress failure boundary disposal directly releases ownership without writing a list', async t => {
  const f = await fixture(t), handle = begin(f.agent, options())
  assert.equal(f.todoVisible(), false)
  const before = f.session.snapshotEvents(), view = f.current()
  disposeProgress(f.agent)
  assert.equal(f.todoVisible(), true, 'explicit project-change cleanup releases the mask before any lazy marker read')
  assert.equal(has(f.agent), false)
  assert.deepEqual(f.session.snapshotEvents(), before)
  assert.deepEqual(f.current(), view)
  handle.settle({ kind: 'completed' }); disposeProgress(f.agent); handle.dispose()
  assert.deepEqual(f.session.snapshotEvents(), before)
})

test('progress stopping updates owned active work before late cancelled settlement and turn closure', async t => {
  const f = await fixture(t)
  const foreign = [{ content: 'Foreign active work', status: 'in_progress' }, { content: 'Foreign pending work', status: 'pending' }]
  f.write(foreign)
  const activeInput = options({ content: 'Unfinished Design invocation' }), active = begin(f.agent, activeInput)
  const completed = begin(f.agent, options({ content: 'Published Design invocation' }))
  completed.settle({ kind: 'completed' })
  const manual = begin(f.agent, options({ content: 'Manually changed Design item' }))
  f.write(f.current().map(item => item.content === 'Manually changed Design item' ? { ...item, status: 'completed' } : item))
  let lateCancellation = false
  const remove = f.agent.ctx.on('agent/turn-stopping', async ({ agent }) => {
    if (agent !== f.agent) return
    await Promise.resolve()
    active.settle({ kind: 'cancelled' })
    lateCancellation = true
  })
  t.after(remove)
  const before = f.nativeWrites().length
  await f.ctx.serial(f.agent, 'agent/turn-stopping', { agent: f.agent, turn: 1, signal: new AbortController().signal })
  assert.equal(lateCancellation, true, 'the real serial dispatcher awaits the later asynchronous settlement')
  const expected = [...foreign, { content: activeInput.content, status: 'pending' },
    { content: 'Published Design invocation', status: 'completed' }, { content: 'Manually changed Design item', status: 'completed' }]
  assert.deepEqual(f.current(), expected)
  assert.equal(f.nativeWrites().length, before + 1, 'one synchronous pre-close snapshot, no late retry')
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  f.end(1)
  assert.deepEqual(f.current(), expected, 'turn/end retains the truthful unfinished status')
  active.settle({ kind: 'completed' }); completed.dispose(); manual.dispose()
  assert.equal(f.nativeWrites().length, before + 1)
})

test('progress stopping ignores closed and stale-turn notifications without touching the next owner', async t => {
  const f = await fixture(t), old = begin(f.agent, options())
  f.end(1)
  const afterEnd = f.nativeWrites().length
  await f.ctx.serial(f.agent, 'agent/turn-stopping', { agent: f.agent, turn: 1, signal: new AbortController().signal })
  assert.equal(f.nativeWrites().length, afterEnd)
  f.start(2)
  const current = begin(f.agent, options({ content: 'Current turn work' })), before = f.current()
  await f.ctx.serial(f.agent, 'agent/turn-stopping', { agent: f.agent, turn: 1, signal: new AbortController().signal })
  old.settle({ kind: 'cancelled' })
  assert.deepEqual(f.current(), before)
  assert.equal(current.active, true)
  assert.equal(f.todoVisible(), false)
  current.dispose()
})

test('progress stopping reports native append failure and still releases without blocking turn closure', async t => {
  const f = await fixture(t), foreign = [{ content: 'Retain user task', status: 'pending' }]
  f.write(foreign)
  const handle = begin(f.agent, options()), before = f.current(), failure = Error('native stop append failed'), warnings = []
  const restoreLogger = replaceMethod(t, f.agent.ctx, 'logger', () => ({ warn(message) { warnings.push(message) } }))
  let attempts = 0
  const restoreAppend = replaceMethod(t, f.session, 'append', original => function (type, ...args) {
    if (type === 'todo/write') { attempts++; throw failure }
    return original.call(this, type, ...args)
  })
  await assert.doesNotReject(f.ctx.serial(f.agent, 'agent/turn-stopping', {
    agent: f.agent, turn: 1, signal: new AbortController().signal,
  }))
  assert.equal(attempts, 1)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /native stop append failed/)
  assert.equal(has(f.agent), false)
  assert.equal(f.todoVisible(), true)
  assert.deepEqual(f.current(), before)
  handle.settle({ kind: 'cancelled' })
  assert.equal(attempts, 1)
  restoreAppend(); f.end(1); restoreLogger()
  assert.deepEqual(f.current(), before, 'failed optional feedback never clears foreign work or forges completion')
})
