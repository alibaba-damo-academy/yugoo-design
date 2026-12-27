import assert from 'node:assert/strict'
import test from 'node:test'
const { register } = await import('tsx/esm/api')
register()
const { Context } = await import('@deepseek-ai/cordis')
const { default: SystemPrompt } = await import('@deepseek-ai/dsh-system-prompt')
const { activeDesignWork } = await import('../src/dsh-advisory-context.ts')
const { installDesignResumeRouting } = await import('../src/dsh-design-resume.ts')
const { createMainBundleBridge, activeMainBundleWork } = await import('../src/dsh-main-bundle.ts')
const { matchesDesignResumeAction } = await import('../src/design-execution-runtime.ts')
const { DESIGN_CORE_PROGRESSION_PROMPT } = await import('../src/design-core-prompt.ts')

const gate = {
  kind: 'user_continue', invocationId: 'plan-1',
  pin: { skillName: 'research', projectId: 'project-1' },
  action: { routeId: 'execute_plan', label: { zh: '开始调研', en: 'Start Research' } },
}
function harness() {
  const hooks = new Map(), sections = new Map(), calls = []
  const assembly = context => ({ sections: [...sections.values()].map(section => ({
    name: section.name, text: typeof section.text === 'function' ? section.text(context) : section.text,
  })) })
  let assembled = 0
  const agent = { session: { header: {}, events: [] }, ctx: { systemPrompt: {
    async assemble(context) {
      assembled++
      assert.equal(context.agent, agent)
      return hooks.get('system-prompt/assemble')(assembly(context), context, async () => ({ tools: ['scoped-design-tools'] }))
    },
  } } }
  const ctx = {
    on(name, callback) { hooks.set(name, callback) },
    systemPrompt: { section(section) { sections.set(section.name, section) } },
  }
  const takeResume = installDesignResumeRouting(ctx, async (_agent, text) => text.trim() === '开始调研' ? gate : undefined)
  return { hooks, calls, agent, sections, takeResume, get assembled() { return assembled },
    hint: () => sections.get('design:accepted-resume').text({ agent }),
    claim(text, source = 'user', turn = 4, id) {
      hooks.get('agent/inbox/claimed')({ agent, turn,
        message: { id, source: typeof source === 'string' ? { kind: source } : source, content: [{ type: 'text', text }] } })
    },
    assemble() {
      const context = { agent, signal: new AbortController().signal }
      return hooks.get('system-prompt/assemble')(assembly(context), context, async () => ({ tools: ['ordinary-tools'] }))
    },
  }
}

// Reduced actual Web DSH trace: the user chose Start Research, the Agent
// started ordinary native children before entering the Bundle, then a child
// relay opened the following turn. No human changed or cancelled the choice.
test('an unconsumed action survives its actual native child return', async () => {
  const { apply } = await import('../src/dsh-run-design-skill-tool.ts')
  const h = harness(), events = h.agent.session.events
  h.claim('开始调研', 'user', 4, 'accepted-control')
  await h.assemble()
  events.push({ type: 'user/message', data: { id: 'accepted-control', source: { kind: 'user' }, content: [{ type: 'text', text: '开始调研' }] } },
    { type: 'tool/call', data: { turn: 4, name: 'subagent', callId: 'native-child' } },
    { type: 'subagent/catalog', data: { version: 3, mode: 'continuable', childId: 'research-child' } })
  h.hooks.get('agent/turn-stopping')({ agent: h.agent, turn: 4, signal: new AbortController().signal })
  events.push({ type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } },
    { type: 'turn/start', data: { turn: 5 } })
  const source = { kind: 'agent-message', form: 'relay', senderSessionId: 'research-child' }
  h.claim('Child evidence', source, 5)
  await h.assemble()
  assert.match(h.hint(), /"routeId":"execute_plan"/)
  events.push({ type: 'user/message', data: { source, content: [{ type: 'text', text: 'Child evidence' }] } },
    { type: 'tool/call', data: { turn: 5, name: 'run_design_skill', callId: 'resume' } })
  let tool, request
  apply({ on() {}, tools: { register(definition) { tool = definition } } }, {
    onMainSettlement() {},
    async run(input) { request = input; return { kind: 'in_progress', summary: 'started' } },
  }, h.takeResume)
  await tool.execute({ name: 'research', action: { routeId: 'execute_plan' } },
    { agent: h.agent, rootCallId: 'resume', signal: new AbortController().signal })
  assert.deepEqual(request.claimedResume, gate)
  assert.equal(h.takeResume(h.agent, 'resume'), undefined, 'one actual action attempt consumes the original choice')
})

test('a normal Host turn boundary neither cancels nor creates an accepted continuation', async () => {
  for (const accepted of [false, true]) {
    const h = harness()
    if (accepted) {
      h.claim('开始调研')
      await h.assemble()
    }
    h.hooks.get('agent/turn-stopping')({ agent: h.agent, signal: new AbortController().signal })
    h.agent.session.events.push({ type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } })
    assert.equal(h.hint().includes('"routeId":"execute_plan"'), accepted, 'the Host boundary preserves only an actual prior human choice')
    h.agent.session.events.push({ type: 'turn/start', data: { turn: 5 } })
    h.claim('Background advisory notice', 'plugin', 5)
    await h.assemble()
    assert.equal(h.hint().includes('"routeId":"execute_plan"'), accepted)
  }
})

test('cancellation, a new human choice and a different recorded direct message revoke the original claim', async () => {
  for (const boundary of ['cancelled', 'aborted', 'new human', 'new logged human', 'project changed']) {
    const h = harness()
    h.claim('开始调研', 'user', 4, 'original-user')
    await h.assemble()
    const signal = new AbortController()
    if (boundary === 'cancelled') signal.abort()
    h.hooks.get('agent/turn-stopping')({ agent: h.agent, signal: signal.signal })
    h.agent.session.events.push({ type: 'turn/end', data: { turn: 4,
      reason: { kind: boundary === 'aborted' ? 'aborted' : 'completed' } } }, { type: 'turn/start', data: { turn: 5 } })
    if (boundary === 'new human') h.claim('Change the scope', 'user', 5, 'new-user')
    if (boundary === 'new logged human') h.agent.session.events.push({ type: 'user/message', data: {
      id: 'new-user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Change scope' }],
    } })
    if (boundary === 'project changed') h.agent.session.events.push(projectEntry('changed'))
    await h.assemble()
    assert.equal(h.hint(), '', boundary)
    h.agent.session.events.push({ type: 'tool/call', data: { turn: 5, name: 'run_design_skill', callId: 'late' } })
    assert.equal(h.takeResume(h.agent, 'late'), undefined, boundary)
  }
})
test('accepted continuation only directs the ordinary visible tool, never starts hidden work', async () => {
  const h = harness()
  h.claim('开始调研')
  assert.deepEqual(await h.assemble(), { tools: ['ordinary-tools'] })
  assert.equal(h.calls.length, 0)
  assert.equal(h.assembled, 0)
  assert.match(h.hint(), /NOT started yet/)
  assert.match(h.hint(), /"name":"research","action":\{"routeId":"execute_plan"\}/)
  assert.match(h.hint(), /Do not add a brief/)
  await h.assemble()
  assert.equal(h.calls.length, 0, 'assembly never executes a Bundle')
})

test('global continuation guidance agrees with the pending visible-tool hint', async () => {
  const h = harness()
  h.claim('开始调研')
  await h.assemble()
  const guidance = DESIGN_CORE_PROGRESSION_PROMPT.split('\n')
    .find(line => line.includes('design:accepted-resume is a DSH hint'))
  assert.ok(guidance)
  assert.match(guidance, /design:accepted-resume.*NOT started yet/)
  assert.match(guidance, /call run_design_skill with.*exact.*arguments/)
  assert.doesNotMatch(guidance, /already been entered|must not be invoked/)
  assert.match(h.hint(), /NOT started yet/)
  assert.match(h.hint(), /authorized action through run_design_skill with exactly/)
  assert.doesNotMatch(h.hint(), /acknowledge.*then call/)
  assert.match(h.hint(), /In Producer mode stay attached.*in main mode follow the returned scoped method/)
  assert.match(h.hint(), /Existing authorization permits diagnosis and repair of known failures without another human message/)
  assert.match(h.hint(), /Respect real permission refusals, cancellation and declared handoffs/)
  assert.match(h.hint(), /reconcile an unknown submission with saved state or receipts before another attempt/)
  assert.doesNotMatch(h.hint(), /do not automatically retry failures/)
})

test('the real SDK includes an accepted continuation in the first assembled request', async t => {
  const ctx = new Context()
  const promptPlugin = ctx.plugin(SystemPrompt, {})
  await promptPlugin
  t.after(() => promptPlugin.dispose())
  const events = []
  const agent = { session: { header: {}, snapshotEvents: () => [...events] } }
  let gateLookups = 0
  installDesignResumeRouting(ctx, async (_agent, text) => {
    gateLookups++
    return text === '开始调研' ? gate : undefined
  })
  ctx.systemPrompt.section({ name: 'test:before-resume', order: 570, text: 'before' })
  ctx.systemPrompt.section({ name: 'test:after-resume', order: 590, text: 'after' })
  ctx.emit('agent/inbox/claimed', { agent, turn: 4,
    message: { source: { kind: 'user' }, content: [{ type: 'text', text: '开始调研' }] } })
  const assemble = () => ctx.systemPrompt.assemble({ agent, signal: new AbortController().signal })
  const first = await assemble()
  const index = first.sections.findIndex(section => section.name === 'design:accepted-resume')
  assert.ok(index >= 0)
  assert.match(first.sections[index].text, /NOT started yet/)
  assert.match(first.sections[index].text, /"name":"research","action":\{"routeId":"execute_plan"\}/)
  assert.match(first.sections[index].text, /Existing authorization permits diagnosis and repair of known failures without another human message/)
  assert.deepEqual(first.sections.slice(index - 1, index + 2).map(section => section.name),
    ['test:before-resume', 'design:accepted-resume', 'test:after-resume'])
  assert.deepEqual(first.tools, [], 'the hint grants no tool capabilities')
  assert.equal(gateLookups, 1)
  assert.deepEqual(events, [], 'assembly does not start an execution')
  events.push({ type: 'tool/call', data: { turn: 4, name: 'run_design_skill' } })
  const afterAttempt = await assemble()
  assert.equal(afterAttempt.sections.find(section => section.name === 'design:accepted-resume').text, '')
  assert.equal(gateLookups, 1, 'tool retirement does not retry gate resolution')
  assert.match(first.sections[index].text, /NOT started yet/, 'later assembly cannot rewrite the earlier request')
})

test('official snapshot-only Session preserves continuation claim and retirement', async () => {
  const h = harness()
  const events = h.agent.session.events
  delete h.agent.session.events
  h.agent.session.snapshotEvents = () => Object.freeze([...events])
  h.claim('开始调研')
  await h.assemble()
  assert.match(h.hint(), /NOT started yet/)
  events.push({ type: 'tool/call', data: { turn: 4, name: 'run_design_skill' } })
  assert.equal(h.hint(), '')
})
const projectEntry = selection => ({
  type: 'user/message', data: { source: { kind: 'yugoo-design', form: 'project-entry', selection } },
})

test('a selection change, a new answer or a finished turn retires the visible-tool hint', async () => {
  for (const newer of [[projectEntry('changed')], [{ type: 'turn/end' }], [
    { type: 'tool/call', data: { name: 'ask_user_question', callId: 'q',
      arguments: JSON.stringify({ questions: [{ id: 'next', question: 'How to proceed?' }] }) } },
    { type: 'tool/result', data: { message: { toolCallId: 'q', content: [{ type: 'text',
      text: JSON.stringify({ answers: [{ id: 'next', selected: ['Revise first'] }] }) }] } } },
  ]]) {
    const h = harness()
    h.claim('开始调研')
    await h.assemble()
    h.agent.session.events.push(projectEntry('unchanged'))
    assert.match(h.hint(), /NOT started yet/)
    h.agent.session.events.push(...newer)
    assert.equal(h.hint(), '')
    await h.assemble()
    assert.equal(h.hint(), '')
  }
})

test('a real native tool attempt retires continuation guidance, regardless of its outcome', async () => {
  const h = harness()
  h.claim('开始调研')
  await h.assemble()
  h.agent.session.events.push({ type: 'tool/call', data: { turn: 4, name: 'run_design_skill', callId: 'native-1' } })
  assert.equal(h.hint(), '')
  await h.assemble()
  assert.equal(h.hint(), '', 'no repeated guidance after failure, cancellation or main in_progress')
})
test('only the first matching name-only or explicit-action native call carries the resolved human choice', async () => {
  const { apply } = await import('../src/dsh-run-design-skill-tool.ts')
  for (const variant of ['bare', 'matching explicit', 'explicit', 'other', 'revision', 'supplement', 'prior', 'changed', 'next turn', 'next turn with defaults']) {
    const h = harness()
    h.claim('开始调研')
    await h.assemble()
    const call = (callId, turn = 4) => ({ type: 'tool/call', data: { turn, name: 'run_design_skill', callId } })
    if (variant === 'prior') h.agent.session.events.push(call('earlier'))
    if (variant === 'changed') h.claim('修改范围')
    const next = variant.startsWith('next turn')
    if (next) h.agent.session.events.push({ type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } },
      { type: 'turn/start', data: { turn: 5 } })
    h.agent.session.events.push(call('root', next ? 5 : 4))
    const args = { name: variant === 'other' ? 'other' : 'research' }
    if (variant === 'explicit') args.action = { routeId: 'different' }
    if (variant === 'matching explicit') args.action = { routeId: 'execute_plan' }
    if (variant === 'next turn with defaults') Object.assign(args, {
      action: { routeId: 'execute_plan' }, revise_pending: false, supplement: {}, reconstruct: false,
    })
    if (variant === 'revision') args.revise_pending = true
    if (variant === 'supplement') args.brief = 'Change the plan'
    let tool, request
    apply({ on() {}, tools: { register(definition) { tool = definition } } }, {
      onMainSettlement() {},
      async run(input) { request = input; return { kind: 'in_progress', summary: 'started' } },
    }, h.takeResume)
    await tool.execute(args, { agent: h.agent, rootCallId: 'root', signal: new AbortController().signal })
    assert.deepEqual(request.claimedResume, next || ['bare', 'matching explicit'].includes(variant) ? gate : undefined, variant)
    assert.deepEqual(request.action, args.action, variant)
    assert.equal(h.takeResume(h.agent, 'root'), undefined, variant)
  }
})

test('background notices, mixed scope changes and child input never authorize resume', async () => {
  for (const kind of ['plugin', 'changed', 'mixed', 'child']) {
    const h = harness()
    if (kind === 'child') h.agent.session.header.origin = 'subagent'
    h.claim(kind === 'changed' ? '开始调研，但是更换调研范围' : '开始调研', kind === 'plugin' ? 'plugin' : 'user')
    if (kind === 'mixed') h.claim('调整范围')
    await h.assemble()
    assert.equal(h.calls.length, 0, kind)
    assert.equal(h.hint(), '', kind)
  }
})
test('ending the turn discards unprocessed controls and the prior result', async () => {
  const h = harness()
  h.claim('开始调研')
  h.hooks.get('agent/turn-stopping')({ agent: h.agent })
  await h.assemble()
  assert.equal(h.calls.length, 0)
  assert.equal(h.hint(), '')
})
test('later human scope changes clear the previous continuation, while old tool calls do not consume new intent', async () => {
  const h = harness()
  h.claim('开始调研')
  await h.assemble()
  h.agent.session.events.push({ type: 'tool/call', data: { turn: 3, name: 'run_design_skill' } })
  assert.match(h.hint(), /run_design_skill/)
  h.claim('修改范围', 'user', 5)
  await h.assemble()
  assert.equal(h.hint(), '')
})

test('cancellation clears intent; an explicit later continuation may retry without inheriting old calls', async () => {
  const h = harness()
  h.claim('开始调研')
  await h.assemble()
  h.agent.session.events.push({ type: 'tool/call', data: { turn: 4, name: 'run_design_skill' } })
  assert.equal(h.hint(), '')
  h.hooks.get('agent/turn-stopping')({ agent: h.agent })
  h.claim('开始调研', 'user', 5)
  await h.assemble()
  assert.match(h.hint(), /"routeId":"execute_plan"/)
})

test('an aborted gate lookup cannot publish continuation guidance', async () => {
  const hooks = new Map(), sections = new Map()
  const abort = new AbortController()
  const agent = { session: { header: {}, events: [] } }
  installDesignResumeRouting({ on: (name, fn) => hooks.set(name, fn),
    systemPrompt: { section: section => sections.set(section.name, section) } }, async () => {
    abort.abort()
    return gate
  })
  hooks.get('agent/inbox/claimed')({ agent, turn: 1,
    message: { source: { kind: 'user' }, content: [{ type: 'text', text: '开始调研' }] } })
  await assert.rejects(hooks.get('system-prompt/assemble')({}, { agent, signal: abort.signal }, async () => ({})),
    { name: 'AbortError' })
  assert.equal(sections.get('design:accepted-resume').text({ agent }), '')
})

test('resume matching preserves aliases and normalization without accepting scope changes', () => {
  const action = { ...gate.action, aliases: { zh: ['执行调研计划'], en: [] } }
  for (const text of ['开始调研！', ' START RESEARCH. ', '执行调研计划']) {
    assert.equal(matchesDesignResumeAction(action, text), true)
  }
  assert.equal(matchesDesignResumeAction(action, '开始调研，但是改变方向'), false)
})

test('main handoff and resume reinstall the same scoped files and Worker delegation without host writes', async () => {
  const definitions = new Map(), listeners = new Map(), restrictions = [], files = new Map()
  let delegationInstalls = 0, published = 0, delegatedPending = false, invalid = false
  const agent = { session: { id: 'main', header: { cwd: '/unrelated/application' } }, ctx: {
    on(name, callback) { listeners.set(name, callback); return () => listeners.delete(name) },
    plugin({ apply }) {
      apply({ tools: {
        restrict(policy) { restrictions.push(policy.allow) },
        register(tool) { definitions.set(tool.name, tool) },
      }, systemPrompt: { section() {} }, on() {} })
      return Object.assign(Promise.resolve(), { async dispose() { definitions.clear() } })
    },
  } }
  const workspace = {
    async read(path) { return files.get(path) },
    async write(path, value) {
      assert.ok(path.startsWith('research/'), 'same Bundle authority in both placements')
      files.set(path, value)
    },
    async publish() {
      if (invalid) return { kind: 'invalid', diagnostics: ['missing findings reference'] }
      return { kind: 'published', stateRevision: `commit-${++published}`, diff: 'canonical and artifacts' }
    },
  }
  const bridge = createMainBundleBridge({ run() { throw new Error('main must not spawn a Producer') } })
  const port = bridge.wrap({ async run(request) {
    const receipt = await bridge.runtime.run({ parent: request.agent, workspace,
      resources: {}, handoff: 'user_continue', allowedInheritedTools: ['read', 'web_search'],
      systemPrompt: 'research method', prompt: 'accepted research plan', signal: request.signal,
      activity: {}, delegation: {
        install(ctx) { delegationInstalls++; ctx.tools.register({ name: 'design_delegate_frontier', execute: async () => 'worker-receipt' }) },
        settlementDiagnostics() { return delegatedPending ? ['Worker still active'] : [] },
      },
    })
    return receipt.kind === 'pause' ? { kind: 'await_user', summary: 'Plan ready' }
      : { kind: 'completed', summary: 'Published', projectRoot: '/design-project', stateRevision: receipt.stateRevision,
        clarity: { status: 'failed', summary: 'test omits evaluator' } }
  } }, () => true, () => ({ projectId: 'project-1', revision: 3 }))
  const signal = new AbortController().signal
  const exec = { agent, signal, concludeTurn() {} }
  for (const action of ['handoff', 'complete']) {
    const ready = await port.run({ agent, name: 'research', signal, invocationId: `main-${action}`, rootCallId: `call-${action}` })
    assert.equal(ready.kind, 'in_progress')
    const events = [{ type: 'turn/start' },
      { type: 'tool/call', data: { name: 'run_design_skill', callId: 'call-' + action } },
      { type: 'tool/result', data: { message: { toolCallId: 'call-' + action } } }]
    const observer = Object.assign(agent, { status: 'running' })
    observer.session.events = events
    assert.equal(activeDesignWork(observer).skillName, 'research', 'main is still working after entry returned')
    events.push(projectEntry('changed'))
    assert.equal(activeDesignWork(observer), undefined, 'review must not inherit another binding’s work')
    assert.equal(activeMainBundleWork(agent).skillName, 'research', 'the writer remains attached until settlement')
    assert.equal(activeMainBundleWork(agent, 'project-1').invocationId, `main-${action}`)
    assert.equal(activeMainBundleWork(agent, 'other-project'), undefined, 'another project cannot inherit the panel lock')
    assert.deepEqual(restrictions.at(-1), ['read', 'web_search'])
    assert.equal(await definitions.get('design_delegate_frontier').execute(), 'worker-receipt')
    await definitions.get('write').execute({ path: 'research/research.json', content: '{"stage":"executing"}' }, exec)
    assert.equal((await definitions.get('read_design_file').execute({ path: 'research/research.json' }, exec)).content,
      '{"stage":"executing"}')
    delegatedPending = true
    assert.equal((await definitions.get('design_publish').execute({ action }, exec)).kind, 'invalid')
    assert.equal(published, action === 'handoff' ? 0 : 1, 'active Worker cannot be claimed completed')
    delegatedPending = false; invalid = true
    assert.equal((await definitions.get('design_publish').execute({ action }, exec)).kind, 'invalid')
    invalid = false
    assert.equal((await definitions.get('design_publish').execute({ action }, exec)).kind, 'published')
    assert.equal(activeMainBundleWork(agent), undefined)
    assert.equal(activeMainBundleWork(agent, 'project-1'), undefined, 'settlement clears the project-bound panel lock')
    assert.equal(definitions.has('design_publish'), false, 'scoped tools revoke after settlement')
  }
  assert.equal(delegationInstalls, 2)
  assert.equal(published, 2)
})

for (const steering of ['none', 'during-prepare', 'before-publish', 'during-publish', 'plugin']) {
  test(`main handoff conclusion preserves ${steering} input against the original invocation`, async () => {
    const definitions = new Map()
    const history = [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Prepare the plan.' }] } },
      { type: 'tool/call', data: { turn: 7, step: 1, callId: 'start', name: 'run_design_skill' } },
    ]
    const message = (kind = 'user') => history.push({ type: 'user/message', data: {
      source: { kind }, content: [{ type: 'text', text: 'Leave this for later; do the flow.' }],
    } })
    const agent = { session: { snapshotEvents: () => history }, ctx: {
      on() { return () => {} },
      plugin({ apply }) {
        apply({ tools: { restrict() {}, register(tool) { definitions.set(tool.name, tool) } },
          systemPrompt: { section() {} }, on() {} })
        return Object.assign(Promise.resolve(), { async dispose() { definitions.clear() } })
      },
    } }
    const workspace = { async publish() {
      if (steering === 'during-publish') message()
      return { kind: 'published', stateRevision: 'published-plan', diff: 'plan' }
    } }
    const bridge = createMainBundleBridge({ run() { throw new Error('No child Producer for main work') } })
    const port = bridge.wrap({ async run(request) {
      await bridge.runtime.run({ parent: agent, workspace, resources: {}, handoff: 'must_edit',
        allowedInheritedTools: [], systemPrompt: 'method', prompt: 'plan', signal: request.signal, activity: {} })
      return { kind: 'await_user', summary: 'Edit the plan.' }
    } }, () => true, async () => {
      if (steering === 'during-prepare') message()
      return 'project'
    })
    const signal = new AbortController().signal
    assert.equal((await port.run({ agent, signal, name: 'research', rootCallId: 'start', invocationId: 'main-plan' })).kind,
      'in_progress')
    if (steering === 'before-publish') message()
    if (steering === 'plugin') message('plugin')
    history.push({ type: 'tool/call', data: { turn: 7, step: 2, callId: 'publish', name: 'design_publish' } })
    let concluded = 0
    const receipt = await definitions.get('design_publish').execute({ action: 'handoff' }, {
      agent, signal, concludeTurn() { concluded++ },
    })
    assert.equal(receipt.kind, 'published')
    assert.equal(concluded, ['none', 'plugin'].includes(steering) ? 1 : 0)
    assert.equal(activeMainBundleWork(agent), undefined, 'a settled handoff does not retain the main writing scope')
  })
}

test('main assembly shares Core evidence rules while preserving methods, fallback and invocation scope', async t => {
  const { default: ToolRuntime } = await import('@deepseek-ai/dsh-tools')
  const { createScope } = await import('@deepseek-ai/dsh-scope')
  const { producerSystemPrompt } = await import('../src/dsh-design-execution-plugin.ts')
  const { DESIGN_SKILL_RESOURCE_GUIDANCE: resource, DESIGN_EXECUTOR_EVIDENCE_GUIDANCE: evidence } = await import('../src/design-generation-guidance.ts')
  const { DSH_KNOWLEDGE_GUIDANCE: knowledge } = await import('../src/design-knowledge-query.ts')
  const shared = [resource, knowledge, evidence]
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime)
  t.after(() => ctx.fiber.dispose())
  const agent = { session: { id: 'main-guidance', header: {}, snapshotEvents: () => [] } }
  const other = { session: { id: 'other-agent', header: {}, snapshotEvents: () => [] } }
  await ctx.plugin({ inject: ['tools', 'systemPrompt'], apply(inner) { agent.ctx = createScope(inner, agent).ctx } })
  const skill = { name: 'example', execution: { mode: 'main', handoff: 'none' },
    content: `Authored method stays exact, including a quotation:\n\n${resource}\n\nEnd of method.`,
    metadata: { schemaYaml: 'type: object', validationYaml: 'skill: example\nrules: []' } }
  let reconstruct = false, currentPrompt, fallbacks = 0
  const bridge = createMainBundleBridge({ async run(request) {
    fallbacks++
    assert.equal(request.systemPrompt, currentPrompt, 'standalone Producer receives the complete original prompt')
    return { kind: 'complete', stateRevision: 'child' }
  } })
  const port = bridge.wrap({ async run(request) {
    currentPrompt = producerSystemPrompt(skill, { allowed: ['design_query_knowledge'], unavailableOptional: [] }, '/application', reconstruct, {}, '/design')
    const receipt = await bridge.runtime.run({ parent: agent, signal: request.signal,
      workspace: { async publish() { return { kind: 'published', stateRevision: 'saved', diff: '' } } },
      resources: {}, activity: { async observeTool() {} }, allowedInheritedTools: [], handoff: 'none',
      systemPrompt: currentPrompt, prompt: 'task' })
    return { kind: 'completed', summary: 'saved', projectRoot: '/design', stateRevision: receipt.stateRevision,
      clarity: { status: 'failed', summary: 'No evaluator in this deterministic SDK assembly check.' } }
  } }, () => true)
  const signal = new AbortController().signal
  const assemble = who => (who.ctx ?? ctx).systemPrompt.assemble({ scope: who, agent: who, signal })
  const mainText = assembly => assembly.sections.find(section => section.name === 'design:main-bundle')?.text
  const count = (text, part) => text.split(part).length - 1
  let coreText = ''
  let registered = false
  for (reconstruct of [false, true]) {
    const marker = reconstruct ? '<reconstruction_task>' : '<design_skill_body>'
    assert.equal((await port.run({ agent, name: skill.name, signal })).kind, 'in_progress')
    const originalTail = currentPrompt.slice(currentPrompt.indexOf(marker))
    // No Core delivery must never strip the executor's only copy.
    coreText = ''
    assert.equal(mainText(await assemble(agent)), currentPrompt)
    if (!registered) {
      ctx.systemPrompt.section({ name: 'design:progression', order: 500, text: () => coreText })
      registered = true
    }
    for (const core of [resource, resource.slice(0, -17), DESIGN_CORE_PROGRESSION_PROMPT]) {
      coreText = core
      for (let round = 0; round < 2; round++) {
        const assembly = await assemble(agent)
        const text = mainText(assembly)
        const prefix = text.slice(0, text.indexOf(marker))
        assert.equal(text.slice(text.indexOf(marker)), originalTail, 'complete authored/reconstruction method bytes survive')
        for (const guidance of shared) {
          assert.equal(count(prefix, guidance), core.includes(guidance) ? 0 : 1)
          assert.equal(count(core + prefix, guidance), 1, 'one effective shared rule in this assembled request')
        }
      }
    }
    assert.equal(mainText(await assemble(other)), undefined, 'another conversation never inherits active main method')
    coreText = ''
    assert.equal(mainText(await assemble(agent)), currentPrompt, 'Core disappearing restores full executor guidance without a cached flag')
    await bridge.runtime.run({ parent: other, systemPrompt: currentPrompt })
    const published = await ctx.tools.execute({ agent, name: 'design_publish', callId: `publish-${reconstruct}`,
      arguments: { action: 'complete' }, signal })
    assert.equal(published.isError, false, JSON.stringify(published))
    assert.equal(activeMainBundleWork(agent), undefined)
    assert.equal(mainText(await assemble(agent)), undefined, 'settlement disposes the method and assembly hook')
    coreText = DESIGN_CORE_PROGRESSION_PROMPT
    const after = await assemble(agent)
    assert.equal(agent.ctx.tools.get('read_design_file', agent), undefined, 'settlement removes scoped file access')
    const guidance = after.sections.find(section => section.name === 'design:progression').text
    assert.match(guidance, /committed Design reads outside.*design_git_read/)
    assert.match(guidance, /not.*merely to read/)
    assert.ok(!guidance.includes(skill.content), 'ordinary read/recovery guidance does not revive the completed method')
  }
  assert.equal(fallbacks, 2)
})
