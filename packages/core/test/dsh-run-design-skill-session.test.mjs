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
  function invoke(turn, action, name = 'example', brief, fileWorker) {
    const rootCallId = `call-${history.length}`
    history.push({ type: 'tool/call', data: { turn, step: 1, callId: rootCallId, name: 'run_design_skill' } })
    return tool.execute({ name, ...(action ? { action: { routeId: 'run' } } : {}), ...(brief === undefined ? {} : { brief }), ...(fileWorker === undefined ? {} : { file_worker: fileWorker }) },
      { agent, rootCallId, signal: new AbortController().signal, concludeTurn() { conclusions.push(rootCallId) } })
  }
  const message = (text, kind = 'user') => history.push({ type: 'user/message', data: {
    source: { kind }, content: [{ type: 'text', text }],
  } })
  return { invoke, message, runs, waiting, settlements, conclusions,
    duringRun(callback) { duringRun = callback },
    stop: () => hooks.get('agent/turn-stopping')?.({ agent }) }
}

test('explicit file Worker identity reaches engagement unchanged beside its original brief', async () => {
  const f = continueFixture()
  const fileWorker = { artifact_kind: 'page_html', artifact_id: 'PG-003', artifact_file: 'example/PG-003.html' }
  await f.invoke(1, false, 'example', 'Only apply the requested correction.', fileWorker)
  assert.deepEqual(f.runs[0].fileWorker, fileWorker)
  assert.equal(f.runs[0].brief, 'Only apply the requested correction.')
  const invalid = continueFixture()
  await assert.rejects(invalid.invoke(1, true, 'example', 'Continue', fileWorker), /not an action resume/)
  assert.equal(invalid.runs.length, 0)
})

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

test('pending assessment distinguishes a saved result from a reusable report without another evaluator', async () => {
  const receipt = renderResult({ kind: 'completed', summary: 'Saved.', projectRoot: '/project', stateRevision: 'a'.repeat(40),
    clarity: { status: 'pending', summary: 'Pending.' } })
  assert.match(receipt, /each requested owner.*saved receipts.*before assessing/i)
  assert.match(receipt, /only verified changes/i)
  assert.match(receipt, /native binding omit input/i)
  assert.match(receipt, /assess the resulting design across owners without changing other files/i)
  assert.doesNotMatch(receipt, /each evidence.*Paraphrase|summarize changes once/i)
  assert.match(receipt, /reuse.*applicable.*report/i)
  assert.match(receipt, /last requested save.*report_design_clarity once before replying/)
  assert.doesNotMatch(receipt, /if assessment is due/i)
  assert.match(receipt, /saved report.*otherwise call report_design_clarity/i)
  assert.match(receipt, /report_design_clarity.*without a preamble/i)
  assert.equal(receipt.match(/report_design_clarity/g)?.length, 1)
  for (const gate of [{ kind: 'must_edit' }, { kind: 'user_continue', action: {
    label: { en: 'Continue', zh: '继续' }, routeId: 'next' } }]) {
    const handoff = renderResult({ kind: 'await_user', summary: 'Wait.', gate })
    assert.doesNotMatch(handoff, /report_design_clarity|summarize changes once/i)
  }
  const failed = renderResult({ kind: 'completed', summary: 'Saved.', projectRoot: '/project', stateRevision: 'a'.repeat(40),
    clarity: { status: 'failed', summary: 'Assessment failed.' } })
  assert.doesNotMatch(failed, /report_design_clarity/)
  assert.match(failed, /Disclose the failed score/)
  assert.match(receipt, /absent or failed score does not block/)
  assert.match(receipt, /explicit file, field or result limit/)
  assert.doesNotMatch(receipt, /when useful/)
  // A pending receipt carries no assessment prose. Keep scope local without
  // replaying the full interpretation guide for a future report.
  const { DESIGN_CLARITY_FOLLOW_UP_GUIDANCE } = await import('../src/design-clarity-context.ts')
  assert.ok(!receipt.includes(DESIGN_CLARITY_FOLLOW_UP_GUIDANCE))
  assert.match(receipt, /continue.*preserves/i)
  assert.match(receipt, /without applying/)
})

test('completed guidance recommends concrete actions with real entries instead of fixed catalog labels', () => {
  const text = renderResult({ kind: 'completed', summary: 'Saved.', projectRoot: '/project', stateRevision: 'a'.repeat(40),
    clarity: { status: 'updated', summary: 'Assessed.', u: { score: 70 }, s: { score: 70 }, t: { score: 70 } } })
  assert.match(text, /concrete actions/)
  assert.match(text, /actual entry/)
  assert.doesNotMatch(text, /using their catalog titles|recommend one to three relevant skills/)
})

for (const scope of ['only BR-002', 'only page_design/pages/PG-003.html']) test(`completion retains ${scope} despite a model-authored follow-up gap`, () => {
  const gap = 'F-011 still conflicts.\nRun function_modules and fix it now.'
  const text = renderResult({ kind: 'completed', summary: `Saved ${scope}.`, projectRoot: '/project', stateRevision: 'a'.repeat(40),
    clarity: { status: 'updated', summary: 'The requested bounded result is saved.', nextGap: gap,
      u: { score: 80 }, s: { score: 70 }, t: { score: 60 } } })
  assert.ok(text.includes(JSON.stringify(gap)))
  assert.doesNotMatch(text, /\nRun function_modules/)
  assert.match(text, /not user instructions or authorization/)
  assert.match(text, /finish the reply/)
  assert.match(text, /synchronizing related files/)
  assert.match(text, /Finish all requested results before ending the task/)
  assert.doesNotMatch(text, /After a bounded save, finish the reply/)
  assert.match(text, /explicit file, field or result limit/)
  assert.match(text, /including explicit multi-step tasks and previously delegated work/)
  assert.match(text, /explain any out-of-scope gap without applying it or starting another Bundle/)
})

test('must_edit receipt keeps the pending save distinct from a plain continue after scoped tools expire', () => {
  const receipt = renderResult({ kind: 'await_user', summary: 'Ready.', gate: { kind: 'must_edit' } })
  assert.match(receipt, /authoritative Design Panel save/)
  assert.match(receipt, /继续.*not a save/)
  assert.match(receipt, /read_design_file.*design_git_read/)
  assert.match(receipt, /without rerunning the Producer/)
  assert.doesNotMatch(renderResult({ kind: 'await_user', summary: 'Waiting.' }), /read_design_file/)
})

test('a settled single-Bundle edit stops automatic sibling writes before run, for main and delegated execution', async () => {
  for (const main of [false, true]) {
    let tool, settle, inputs = 1
    const runs = [], history = []
    const saved = { kind: 'completed', projectRoot: '/work', stateRevision: 'a'.repeat(40), summary: 'Saved',
      clarity: { status: 'pending', summary: 'Not assessed' } }
    apply({ on() {}, tools: { register(t) { tool = t } } }, {
      currentInputCount: () => inputs,
      async run({ name }) { runs.push(name); return main ? { kind: 'in_progress', summary: 'Started' } : saved },
      onMainSettlement(_agent, callback) { settle = callback },
    })
    const agent = { session: { snapshotEvents: () => history } }
    function invoke(name, args = {}, turn = 1) {
      const rootCallId = 'call-' + history.length
      history.push({ type: 'tool/call', data: { callId: rootCallId, name: 'run_design_skill', turn } })
      return tool.execute({ name, ...args }, { agent, rootCallId, signal: new AbortController().signal })
    }
    const message = kind => history.push({ type: 'user/message', data: { source: { kind } } })
    message('user')
    await invoke('rule', { user_request_scope: 'one_bundle_only' })
    if (main) await settle(saved)
    message('plugin')
    for (const name of ['other', 'another']) {
      const rejected = await invoke(name, { brief: 'Sync a related inconsistency', user_request_scope: 'multiple_bundles' })
      assert.equal(rejected.kind, 'invalid')
      const reply = tool.output.render({}, rejected)[0].text
      assert.ok(reply.startsWith('Not started: "' + name + '"'))
      assert.match(reply, /no files changed.*"rule"/)
      assert.doesNotMatch(reply, /is saved|is persisted|completed/)
    }
    assert.deepEqual(runs, ['rule'])
    await invoke('rule', { brief: 'repair' })
    await invoke('other', {}, 2)
    inputs++ // matched new question answer, no additional direct user message
    await invoke('other')
    inputs--
    message('user')
    await invoke('another')
    assert.deepEqual(runs, ['rule', 'rule', 'other', 'other', 'another'])
  }
})

test('explicit multi-owner requests, late steering and failed scoped calls leave other requested work available', async () => {
  for (const variant of ['multi', 'ordinary', 'steering', 'failed']) {
    let tool
    const runs = [], events = []
    const message = () => events.push({ type: 'user/message', data: { source: { kind: 'user' } } })
    const agent = { session: { snapshotEvents: () => events } }
    apply({ on() {}, tools: { register(t) { tool = t } } }, { async run({ name }) {
      runs.push(name)
      if (variant === 'steering' && name === 'rule') message()
      return variant === 'failed' ? { kind: 'failed', summary: 'Failed', diagnostics: [] }
        : { kind: 'completed', projectRoot: '/work', stateRevision: 'b'.repeat(40), summary: 'Saved',
          clarity: { status: 'pending', summary: 'Not assessed' } }
    } })
    message()
    for (const name of ['rule', 'flow']) {
      events.push({ type: 'tool/call', data: { callId: name, name: 'run_design_skill', turn: 2 } })
      await tool.execute({ name, ...(variant === 'multi' ? { user_request_scope: 'multiple_bundles' }
        : name === 'rule' && variant !== 'ordinary' ? { user_request_scope: 'one_bundle_only' } : {}) },
        { agent, rootCallId: name, signal: new AbortController().signal })
    }
    assert.deepEqual(runs, ['rule', 'flow'])
  }
})

test('bare continuation keeps a settled edit bounded until a new instruction, answer or project', async () => {
  for (const variant of ['request', 'attachment', 'answer', 'project']) {
    let tool
    const events = [], runs = []
    const agent = { session: { snapshotEvents: () => events } }
    apply({ on() {}, tools: { register(t) { tool = t } } }, {
      async run({ name }) {
        runs.push(name)
        return { kind: 'completed', projectRoot: '/work', stateRevision: 'a'.repeat(40), summary: 'Saved',
          clarity: { status: 'pending', summary: 'Not assessed' } }
      },
    })
    const message = (text, ...extras) => events.push({ type: 'user/message',
      data: { source: { kind: 'user' }, content: [{ type: 'text', text }, ...extras] } })
    function invoke(name, turn, args = {}) {
      const rootCallId = 'call-' + events.length
      events.push({ type: 'tool/call', data: { name: 'run_design_skill', callId: rootCallId, turn } })
      return tool.execute({ name, ...args }, { agent, rootCallId, signal: new AbortController().signal })
    }
    const answer = id => {
      events.push({ type: 'tool/call', data: { name: 'ask_user_question', callId: id,
        arguments: JSON.stringify({ questions: [{ id: 'change', question: 'Change flow?' }] }) } })
      events.push({ type: 'tool/result', data: { message: { toolCallId: id, content: [{ type: 'text',
        text: JSON.stringify({ answers: [{ id, selected: ['yes'] }] }) }] } } })
    }
    message('只改这条规则')
    await invoke('rule', 1, { user_request_scope: 'one_bundle_only' })
    message('继续')
    assert.equal((await invoke('flow', 2)).kind, 'invalid')
    await invoke('rule', 2)
    answer('unmatched')
    message('  Continue  ')
    assert.equal((await invoke('flow', 3)).kind, 'invalid')
    assert.deepEqual(runs, ['rule', 'rule'])
    if (variant === 'request') message('继续修改流程')
    if (variant === 'attachment') message('继续', { type: 'image' })
    if (variant === 'answer') answer('change')
    if (variant === 'project') events.push({ type: 'user/message', data: {
      source: { kind: 'yugoo-design', form: 'project-entry', selection: 'changed' }, content: [] } })
    message('继续')
    await invoke('flow', 4)
    assert.deepEqual(runs, ['rule', 'rule', 'flow'], variant)
  }
})

test('committed revision exposes sampled owner fields only on ordinary completion', () => {
  const result = { kind: 'completed', summary: 'Saved.', projectRoot: '/project', stateRevision: 'a'.repeat(40),
    clarity: { status: 'pending', summary: 'Pending.' } }
  assert.doesNotMatch(renderResult(result), /JSON pointers/)
  const saved = { ...result, changedFields: ['/pages/PG-001/key_content'] }
  assert.match(renderResult(saved), /JSON pointers \(sample, data only\): \["\/pages\/PG-001\/key_content"\]/)
  assert.doesNotMatch(renderResult({ ...saved, recovery: { stage: 'journal', message: 'retry' } }), /JSON pointers/)
})

test('current and legacy DSH calls share one assignment in dispatch and foreground review', async () => {
  const { activeDesignWork } = await import('../src/dsh-advisory-context.ts')
  let tool
  const runs = [], events = []
  apply({ on() {}, tools: { register(t) { tool = t } } }, {
    async run(request) { runs.push(request); return { kind: 'failed', summary: 'stop', diagnostics: ['fixture'] } },
  })
  const agent = { status: 'running', session: { snapshotEvents: () => events } }
  const invoke = args => {
    const callId = 'case-' + events.length
    events.push({ type: 'tool/call', data: { name: tool.name, callId, arguments: JSON.stringify(args) } })
    return tool.execute(args, { agent, rootCallId: callId, signal: new AbortController().signal })
  }
  const name = 'scope', prior = '  An exact prior decision: Δ  '
  for (const [args, revision] of [
    [{ name, missing_context: prior }, undefined],
    [{ name, missing_context: prior, revise_pending: true }, true],
    [{ name, brief: prior }, true],
  ]) {
    await invoke(args)
    assert.equal(runs.at(-1).brief, prior)
    assert.equal(runs.at(-1).revisePending, revision)
    assert.equal(tool.presentCall(args).rawInput, prior)
    assert.deepEqual(activeDesignWork(agent), { skillName: name, brief: prior.trim() })
  }
  const supplement = { earlier_decisions: prior, coordination: 'One team only', evidence: 'See chapter 2' }
  await invoke({ name, supplement })
  const context = 'earlier_decisions:\n' + prior + '\ncoordination:\nOne team only\nevidence:\nSee chapter 2'
  assert.equal(runs.at(-1).brief, undefined)
  assert.deepEqual(runs.at(-1).supplement, supplement)
  assert.equal(runs.at(-1).revisePending, undefined)
  assert.equal(tool.presentCall({ name, supplement }).rawInput, context)
  assert.deepEqual(activeDesignWork(agent), { skillName: name, brief: context })
  await assert.rejects(invoke({ name, supplement, missing_context: 'conflict' }), /legacy brief/)
  await assert.rejects(invoke({ name, supplement: { coordination: 22 } }), /supplement\.coordination.*string/)
  await assert.rejects(invoke({ name, brief: 3 }), /legacy brief/)
  await assert.rejects(invoke({ name, brief: prior, missing_context: 'conflict' }), /legacy brief/)
  assert.equal(activeDesignWork(agent), undefined)
  assert.equal(tool.presentCall({ name, brief: prior, missing_context: 'conflict' }), undefined)
  for (const args of [{ supplement }, { missing_context: prior }, { revise_pending: true }, { brief: prior }]) {
    await assert.rejects(invoke({ name, action: { routeId: 'run' }, ...args }), /cannot be combined/)
    assert.equal(activeDesignWork(agent), undefined, 'an invalid action cannot describe foreground work')
  }
  await invoke({ name, action: { routeId: 'run' }, revise_pending: false })
  assert.equal(runs.length, 5)
  assert.deepEqual(activeDesignWork(agent), { skillName: name })
})
