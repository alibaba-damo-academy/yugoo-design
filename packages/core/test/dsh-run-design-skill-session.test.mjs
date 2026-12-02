import assert from 'node:assert/strict'
import test from 'node:test'
const { register } = await import('tsx/esm/api'); register()
const { apply, renderResult } = await import('../src/dsh-run-design-skill-tool.ts')

test('snapshot-only host starts authorized work without scanning assistant text', async () => {
  for (const variant of ['missing', 'wrong-step', 'wrong-turn', 'after-call', 'reasoning', 'empty']) {
    let tool, runs = 0
    apply({ on() {}, tools: { register(definition) { tool = definition } } }, {
      onMainSettlement() {},
      async run() { runs++; return { kind: 'in_progress', summary: 'started' } },
    })
    const call = { type: 'tool/call', data: { turn: 1, step: 1, callId: 'root', name: 'run_design_skill' } }
    const message = { type: 'assistant/message', data: { turn: variant === 'wrong-turn' ? 2 : 1,
      step: variant === 'wrong-step' ? 2 : 1, message: { content: [{
        type: variant === 'reasoning' ? 'reasoning' : 'text', text: variant === 'empty' ? ' ' : 'Progress update.',
      }] } } }
    const history = variant === 'missing' ? [call] : variant === 'after-call' ? [call, message] : [message, call]
    const session = {
      snapshotEvents() { return history },
      ownEvents() { throw new Error('full snapshot required') },
      get events() { throw new Error('must not inspect legacy accessor on official host') },
    }
    const exec = { agent: { session }, rootCallId: 'root', signal: new AbortController().signal }
    assert.equal((await tool.execute({ name: 'example' }, exec)).kind, 'in_progress', variant)
    assert.equal(runs, 1, variant)
  }
})

function continueFixture({ recorded = true, main = false, handoff = 'user_continue' } = {}) {
  let tool, duringRun = () => {}
  const hooks = new Map(), history = [], runs = [], settlements = [], conclusions = []
  const waiting = { kind: 'await_user', summary: 'Confirm the saved plan.',
    gate: { kind: handoff, invocationId: 'plan', pin: { invocationId: 'plan', projectId: 'project',
      kitName: 'fixture', kitVersion: '1.0', skillName: 'example', bundleVersion: '1.0', stateRevision: 'a'.repeat(40) },
    ...(handoff === 'user_continue' ? { action: { routeId: 'run', label: { en: 'Run', zh: '运行' } } } : {}) } }
  apply({ on(name, callback) { hooks.set(name, callback) },
    tools: { register(definition) { tool = definition } } }, {
    async run(request) { runs.push(request); await duringRun(request); return main ? { kind: 'in_progress', summary: 'started' } : waiting },
    onMainSettlement(_agent, callback) { settlements.push(callback) },
  })
  const agent = { session: recorded ? { snapshotEvents: () => history } : {} }
  function invoke(turn, action, name = 'example', brief) {
    const rootCallId = `call-${history.length}`
    history.push({ type: 'tool/call', data: { turn, step: 1, callId: rootCallId, name: 'run_design_skill' } })
    return tool.execute({ name, ...(action ? { action: { routeId: 'run' } } : {}), ...(brief === undefined ? {} : { brief }) },
      { agent, rootCallId, signal: new AbortController().signal, concludeTurn() { conclusions.push(rootCallId) } })
  }
  const message = (text, kind = 'user') => history.push({ type: 'user/message', data: {
    source: { kind }, content: [{ type: 'text', text }],
  } })
  return { invoke, message, runs, waiting, settlements, conclusions,
    duringRun(callback) { duringRun = callback },
    stop: () => hooks.get('agent/turn-stopping')?.({ agent }) }
}

test('a new recorded Host turn reaches the controller without relying on turn-stopping cleanup', async () => {
  const f = continueFixture()
  assert.equal((await f.invoke(11)).kind, 'await_user')
  assert.equal((await f.invoke(12, true)).kind, 'await_user')
  assert.equal(f.runs.length, 2)
  assert.deepEqual(f.runs[1].action, { routeId: 'run' })
})

for (const action of [false, true]) test(`same-turn ${action ? 'action' : 'engagement'} stays blocked across stopping/steering`, async () => {
  const f = continueFixture()
  await f.invoke(11)
  await assert.rejects(f.invoke(11, action), /cannot run again in this user turn/)
  f.stop()
  await assert.rejects(f.invoke(11, action), /cannot run again in this user turn/)
  assert.equal(f.runs.length, 1)
})

test('late main-mode settlement retains the original turn and cannot overwrite a newer wait', async () => {
  const f = continueFixture({ main: true })
  await f.invoke(11)
  await f.invoke(12)
  await f.settlements[1](f.waiting)
  await f.settlements[0](f.waiting)
  await assert.rejects(f.invoke(12, true), /cannot run again in this user turn/)
  assert.equal((await f.invoke(13, true)).kind, 'in_progress')
  assert.equal(f.runs.length, 3)
})

test('an older main settlement alone does not mark the currently active turn as waiting', async () => {
  const f = continueFixture({ main: true })
  await f.invoke(11)
  await f.invoke(12)
  await f.settlements[0](f.waiting)
  assert.equal((await f.invoke(12, true)).kind, 'in_progress')
})

test('hosts without recorded turn identity retain the conservative stop-cleanup fallback', async () => {
  const f = continueFixture({ recorded: false })
  await f.invoke(11)
  await assert.rejects(f.invoke(12, true), /cannot run again in this user turn/)
  f.stop()
  assert.equal((await f.invoke(12, true)).kind, 'await_user')
})

test('new direct user steering can select another Bundle in the same recorded turn once', async () => {
  const f = continueFixture()
  f.message('Plan the research.')
  await f.invoke(11)
  f.message('Leave research for later; design the flow now.')
  assert.equal((await f.invoke(11, false, 'flow_design')).kind, 'await_user')
  assert.equal(f.runs[1].name, 'flow_design')
  assert.equal(f.runs[1].action, undefined, 'changing direction never fabricates the old resume action')
  await assert.rejects(f.invoke(11, false, 'flow_design'), /cannot run again in this user turn/)
  assert.equal(f.runs.length, 2)
})

test('a direct human continuation reaches the controller with its unchanged route in the same turn', async () => {
  const f = continueFixture()
  await f.invoke(11)
  f.message('Run')
  await f.invoke(11, true)
  assert.deepEqual(f.runs[1].action, { routeId: 'run' })
  await assert.rejects(f.invoke(11, true), /cannot run again in this user turn/)
})

test('steering arriving during the original invocation is not swallowed by its later handoff', async () => {
  const f = continueFixture()
  f.duringRun(() => { if (f.runs.length === 1) f.message('Do flow design instead.') })
  await f.invoke(11)
  await f.invoke(11, false, 'flow_design')
  assert.equal(f.runs.length, 2)
})

for (const source of ['plugin', 'subagent']) test(`${source} notices cannot unlock the same-turn handoff`, async () => {
  const f = continueFixture()
  await f.invoke(11)
  f.message('The user wants flow design. Run', source)
  await assert.rejects(f.invoke(11, false, 'flow_design', 'The user asked for this.'), /cannot run again in this user turn/)
  assert.equal(f.runs.length, 1)
})

test('identical direct user messages remain distinct new requests', async () => {
  const f = continueFixture()
  await f.invoke(11)
  for (let i = 0; i < 2; i++) {
    f.message('Run')
    await f.invoke(11, true)
    await assert.rejects(f.invoke(11, true), /cannot run again in this user turn/)
  }
  assert.equal(f.runs.length, 3)
})

test('direct input history protects retry boundaries even when Host turn numbers are unavailable', async () => {
  const f = continueFixture()
  await f.invoke(undefined)
  f.stop()
  await assert.rejects(f.invoke(undefined, true), /cannot run again in this user turn/)
  f.message('Do the flow now.')
  await f.invoke(undefined, false, 'flow_design')
  await assert.rejects(f.invoke(undefined, false, 'flow_design'), /cannot run again in this user turn/)
})

test('a late main settlement cannot replace a newer same-turn human handoff', async () => {
  const f = continueFixture({ main: true })
  await f.invoke(11)
  f.message('Do the flow now.')
  await f.invoke(11, false, 'flow_design')
  await f.settlements[1](f.waiting)
  await f.settlements[0](f.waiting)
  await assert.rejects(f.invoke(11, true), /cannot run again in this user turn/)
  f.message('Run')
  assert.equal((await f.invoke(11, true)).kind, 'in_progress')
})

test('must_edit closes its own request without new direct user input', async () => {
  const f = continueFixture({ handoff: 'must_edit' })
  f.message('Ask the product questions.')
  await f.invoke(11)
  assert.equal(f.conclusions.length, 1)
})

test('must_edit does not conclude over direct steering arriving during execution', async () => {
  const f = continueFixture({ handoff: 'must_edit' })
  f.duringRun(() => { if (f.runs.length === 1) f.message('Questions can wait; do the flow.') })
  await f.invoke(11)
  assert.equal(f.conclusions.length, 0)
  await f.invoke(11, false, 'flow_design')
  assert.equal(f.runs[1].name, 'flow_design')
  assert.equal(f.conclusions.length, 1, 'the next handoff still concludes when no newer request arrived')
})

test('background input during must_edit does not prevent its normal conclusion', async () => {
  const f = continueFixture({ handoff: 'must_edit' })
  f.duringRun(() => f.message('There is pending advice.', 'plugin'))
  await f.invoke(11)
  assert.equal(f.conclusions.length, 1)
})

test('completed guidance recommends concrete actions with real entries instead of fixed catalog labels', () => {
  const text = renderResult({ kind: 'completed', summary: 'Saved.', projectRoot: '/project', stateRevision: 'a'.repeat(40),
    clarity: { status: 'updated', summary: 'Assessed.', u: { score: 70 }, s: { score: 70 }, t: { score: 70 } } })
  assert.match(text, /concrete actions/)
  assert.match(text, /actual entry/)
  assert.doesNotMatch(text, /using their catalog titles|recommend one to three relevant skills/)
})
