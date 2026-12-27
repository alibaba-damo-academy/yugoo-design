import assert from 'node:assert/strict'
import test from 'node:test'
const { register } = await import('tsx/esm/api'); register()
const { apply, renderResult } = await import('../src/dsh-run-design-skill-tool.ts')

test('snapshot-only host starts authorized work without scanning assistant text', async () => {
  for (const variant of ['missing', 'wrong-step', 'wrong-turn', 'after-call', 'reasoning', 'empty']) {
    let tool, runs = 0, reads = 0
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
      snapshotEvents() { reads++; return history },
      ownEvents() { throw new Error('full snapshot required') },
      get events() { throw new Error('must not inspect legacy accessor on official host') },
    }
    const exec = { agent: { session }, rootCallId: 'root', signal: new AbortController().signal }
    assert.equal((await tool.execute({ name: 'example' }, exec)).kind, 'in_progress', variant)
    assert.equal(runs, 1, variant)
    assert.equal(reads, 1, 'turn and prior input count come from the same call snapshot')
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
    async run(request) {
      runs.push(request); await duringRun(request)
      return main ? { kind: 'in_progress', summary: 'started' } : {
        ...waiting, gate: { ...waiting.gate, invocationId: request.invocationId,
          pin: { ...waiting.gate.pin, invocationId: request.invocationId, skillName: request.name } },
      }
    },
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

test('a new continuation receipt and rejected retry direct the Agent to the existing Host action', async () => {
  const f = continueFixture()
  const result = await f.invoke(11)
  const receipt = renderResult(result)
  assert.match(receipt, /Run \/ 运行/, 'show the declared user action in both languages')
  assert.doesNotMatch(receipt, /Continue with|\brun\b/, 'the new handoff is not a tool invocation')
  assert.match(renderResult({ ...result, existingWait: true }), /matching current user instruction.*exact action route "run"/)
  for (const text of [receipt, await f.invoke(11, true).then(
    () => assert.fail('a same-turn retry must remain blocked'), error => error.message)]) {
    assert.match(text, /finish this turn.*Host.*existing continuation action/)
    assert.match(text, /Do not recreate this confirmation with ask_user_question or retry run_design_skill/)
  }
  assert.deepEqual(f.conclusions, [], 'the Agent can still summarize; the tool does not force-close the turn')
  assert.equal(f.runs.length, 1, 'recovery guidance does not consume or execute the handoff')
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

test('routing scope cannot turn a completed dependency into authorization for the whole request', async () => {
  for (const main of [false, true]) for (const scope of [undefined, 'one_bundle_only', 'multiple_bundles']) {
    let tool, settle
    const events = [], runs = [], observations = []
    const saved = { kind: 'completed', projectRoot: '/work', stateRevision: 'a'.repeat(40), summary: 'Saved',
      clarity: { status: 'pending', summary: 'Not assessed' } }
    apply({ on() {}, tools: { register(t) { tool = t } } }, {
      async run({ name }) {
        runs.push(name)
        if (runs.length === 1) return { kind: 'failed', summary: 'Required input missing', diagnostics: [] }
        return main ? { kind: 'in_progress', summary: 'Started' } : saved
      },
      onMainSettlement(_agent, callback) { settle = callback },
      observeForegroundExecution(_agent, _input, _invocation, multiple) {
        return result => observations.push([multiple, result.kind])
      },
    })
    const agent = { session: { snapshotEvents: () => events } }
    events.push({ type: 'user/message', data: { source: { kind: 'user' },
      content: [{ type: 'text', text: 'Complete the requested design with its necessary inputs.' }] } })
    function invoke(name, user_request_scope) {
      const rootCallId = 'call-' + events.length
      events.push({ type: 'tool/call', data: { callId: rootCallId, name: 'run_design_skill', turn: 1 } })
      return tool.execute({ name, ...(user_request_scope ? { user_request_scope } : {}) },
        { agent, rootCallId, signal: new AbortController().signal })
    }
    assert.equal((await invoke('target', 'one_bundle_only')).kind, 'failed')
    await invoke('dependency', 'one_bundle_only')
    if (main) await settle(saved)
    assert.equal((await invoke('target', scope)).kind, main ? 'in_progress' : 'completed')
    if (main) await settle(saved)
    assert.deepEqual(runs, ['target', 'dependency', 'target'])
    assert.deepEqual(observations, [[false, 'failed'], [false, 'completed'], [scope === 'multiple_bundles', 'completed']],
      'scope affects review batching only; main and delegated settlements still report their outcomes')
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
test('a plan conflict identifies the first differing file only on that tool result', () => {
  const invalid = { kind: 'invalid', summary: 'Draft preserved.' }
  assert.equal(renderResult(invalid), invalid.summary)
  const conflictingPath = 'design_files/example/local "draft".txt'
  const receipt = renderResult({ ...invalid, conflictingPath })
  assert.ok(receipt.includes(JSON.stringify(conflictingPath)))
  assert.match(receipt, /without rewriting either or retrying the unchanged conflict/)
})
