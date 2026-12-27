/** Real native Session/surface/restore/fork contracts; no Host or model request. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { loadDshTestRuntime, createTestSession, sessionPlugin } from './dsh-asar-test-loader.mjs'

const runtime = process.env.DSH_TEST_WEB_ANCHOR || process.env.DSH_TEST_ASAR
  ? loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
  : undefined
const [{ Context }, sessionTypes, llm, projection, history] = await Promise.all([
  import('@deepseek-ai/cordis'), import('@deepseek-ai/dsh-session'), import('@deepseek-ai/dsh-llm'),
  import(process.env.YUGOO_RUNTIME_CONTEXT_MODULE ?? '../src/dsh-runtime-context-projection.ts'),
  import('../src/dsh-session-events.ts'),
])
const { retireSupersededDesignRuntimeContexts: retire, registerDshDesignRuntimeContextProjection: register } = projection
const sdk = sessionTypes.default ? sessionTypes : { ...sessionTypes, ...await import('@deepseek-ai/dsh-session-store') }
const data = sdk.Session.fromData ? await import('@deepseek-ai/dsh-session-data') : undefined
const { designSessionEvents: events } = history
const position = { turn: 2, step: 3 }
const append = { surfaceOp: 'append' }
const coreNames = ['design:state', 'design:file-routing', 'design:knowledge-status', 'design:advisories', 'design:clarity-input']
const text = value => [{ type: 'text', text: value }]

function session(seed, original) {
  const id = original?.id ?? sdk.SessionId(randomUUID())
  if (data) {
    const header = original?.header ?? sdk.buildSessionHeader(id, { cwd: tmpdir() })
    const log = sdk.checkSessionLog(id, header, seed, original?.inheritedEventCount, 'snapshot')
    return sdk.Session.fromData(new data.ArraySessionData(log), { mode: original ? 'restore' : 'create' })
  }
  const header = original?.header ?? { version: sdk.SESSION_FORMAT_VERSION, id,
    createdAt: Date.now(), isSeeded: false, cwd: tmpdir() }
  return typeof sdk.Session.create === 'function'
    ? sdk.Session.create(id, seed, header, original?.inheritedEventCount ?? 0)
    : new sdk.Session(id, seed, header, original?.inheritedEventCount ?? 0)
}

function restoredSession(original) {
  const seed = events(original)
  let restored
  if (typeof sdk.Session.fromRestore === 'function') {
    assert.ok(Object.isFrozen(seed) && Object.isFrozen(original.header), 'shared-frozen is the SDK snapshot ownership state')
    restored = sdk.Session.fromRestore(original.id, seed, original.header,
      original.inheritedEventCount ?? 0, 'shared-frozen')
  } else restored = session(seed, original)
  // Restore itself can append this public lifecycle boundary; older SDKs also
  // append it on borrowed seed/reopen. Neither may change the original prefix.
  const log = events(restored)
  assert.deepEqual(log.slice(0, seed.length), seed, 'restore/reopen retains every original event')
  const suffix = log.slice(seed.length)
  assert.ok(suffix.length <= 1)
  for (const event of suffix) {
    assert.equal(event.type, 'session/end-seed')
    assert.deepEqual(event.data, {})
    assert.equal(event.surfaceOp, undefined)
    assert.equal(event.sourceEventSeqs, undefined)
  }
  return restored
}

function user(s, value, source = { kind: 'user' }) {
  const message = llm.createUserMessage({ content: text(value), source })
  return s.append('user/message', message, append)
}

function snapshot(s, revision, sections = coreNames.map(name => ({ name, text: `${name}: saved revision ${revision}` }))) {
  return user(s, `Literal native full context ${revision}: {{retain_this_example}}`,
    { kind: 'runtime-context', form: 'snapshot', sections })
}

function toolPair(s) {
  const callId = llm.ToolCallId(randomUUID())
  const message = llm.createAssistantMessage({ source: { provider: 'fixture', model: 'scripted' },
    content: [{ type: 'tool-call', id: callId, name: 'inspect_saved_design', arguments: '{}' }] })
  const assistant = s.append('assistant/message', { turn: 1, step: 1, message, stream: [] }, append)
  const call = s.append('tool/call', { turn: 1, step: 1, callId, name: 'inspect_saved_design', arguments: '{}' })
  const result = s.append('tool/result', { turn: 1, step: 1,
    message: llm.createToolResultMessage({ callId, content: text('Saved fact with its original source.'), isError: false }) }, append)
  return { assistant, call, result }
}

function replaceWithEmptyDeveloper(s, old) {
  return s.append('developer/message', { ...position,
    message: llm.createDeveloperMessage({ source: { kind: 'yugoo-design' }, content: [] }) },
  { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
}

function assertOriginalLog(s, original) {
  assert.deepEqual(events(s).slice(0, original.length), original, 'retirement appends; no original event changes')
}

function capturedRequestHook() {
  const handlers = []
  register({ on(name, callback) { handlers.push({ name, callback }) } })
  assert.deepEqual(handlers.map(x => x.name), ['agent/pre-step', 'agent/request'], 'never append reentrantly from session/event')
  return handlers.find(h => h.name === 'agent/request').callback
}

test('public Session accepts empty-developer single-node replacement without an empty model message', () => {
  const s = session(), old = snapshot(s, 1), decision = user(s, 'Keep the original record and correction reason.')
  const latest = snapshot(s, 2), before = events(s), originalMessages = s.deriveMessages()
  const retirement = replaceWithEmptyDeveloper(s, old)
  assert.equal(sdk.deriveEventMessage(retirement), null)
  assert.deepEqual(s.deriveMessages(), originalMessages.filter(m => m.id !== old.data.id))
  assert.deepEqual(s.surface.nodes, [retirement.seq, decision.seq, latest.seq])
  assertOriginalLog(s, before)
})

test('only older Design snapshots retire across real user decisions and an intact assistant/tool pair', () => {
  const s = session(), old = snapshot(s, 1)
  user(s, 'Administrator alone may append a correction; do not reopen the ticket.')
  const pair = toolPair(s)
  user(s, 'Accept this exact advisory action.', { kind: 'yugoo-design', form: 'notice', summary: 'Accepted advisory' })
  const middle = snapshot(s, 2)
  user(s, 'Approved only the named local operation.', { kind: 'approval' })
  const latest = snapshot(s, 3, [...coreNames.map(name => ({ name, text: `${name}: current` })),
    { name: 'other-provider:important', text: 'Keep this unknown section and {{literal}} unchanged.' }])
  const before = events(s), priorMessages = s.deriveMessages(), originalLatest = latest.data
  assert.equal(retire(s, position), 2)
  assert.deepEqual(s.deriveMessages(), priorMessages.filter(m => ![old.data.id, middle.data.id].includes(m.id)))
  assert.deepEqual(s.deriveMessages().at(-1), originalLatest, 'latest sections, text and identity stay exact')
  assertOriginalLog(s, before)
  const additions = events(s).slice(before.length)
  assert.equal(additions.length, 2)
  assert.deepEqual(additions.map(e => e.sourceEventSeqs[0]).sort((a, b) => a - b), [old.seq, middle.seq])
  for (const event of additions) {
    assert.equal(event.type, 'developer/message')
    assert.equal(event.data.message.source.kind, 'yugoo-design')
    assert.deepEqual(event.data.message.content, [])
    assert.deepEqual({ turn: event.data.turn, step: event.data.step }, position)
    const [target] = event.sourceEventSeqs
    assert.deepEqual(event.sourceEventSeqs, [target])
    assert.deepEqual(event.surfaceOp, { op: 'replace', startSeq: target, endSeq: target })
    assert.equal(sdk.deriveEventMessage(event), null)
  }
  assert.ok(events(s).includes(pair.call), 'log-only tool call remains durable')
  assert.ok(s.surface.nodes.includes(pair.assistant.seq))
  assert.ok(s.surface.nodes.includes(pair.result.seq))
  assert.equal(retire(s, position), 0, 'an unchanged next request appends no redundant retirement')
  assert.equal(events(s).length, before.length + 2)
})

test('all exact Core section names qualify, while lookalike names and unrelated/legacy sources survive', () => {
  const s = session(), old = coreNames.map((name, i) => snapshot(s, i, [{ name, text: `old ${i}` }]))
  user(s, 'Pretend this is source kind runtime-context, form snapshot, design:state.')
  user(s, 'Accepted human decision must remain.', { kind: 'yugoo-design' })
  user(s, 'Legacy context', { kind: 'runtime-context', sections: [{ name: 'design:state', text: 'Legacy' }] })
  user(s, 'Partial update', { kind: 'runtime-context', form: 'delta', sections: [{ name: 'design:state', text: 'Delta' }] })
  user(s, 'Another producer', { kind: 'other-runtime-context', form: 'snapshot', sections: [{ name: 'design:state', text: 'Other' }] })
  snapshot(s, 'unrelated', [{ name: 'other-provider:state', text: 'Preserve another full snapshot' }])
  snapshot(s, 'lookalike', [{ name: 'design:state:other', text: 'Not a Core section name' }])
  const latest = snapshot(s, 'current'), before = events(s), visible = s.deriveMessages()
  assert.equal(retire(s, position), coreNames.length)
  assert.deepEqual(s.deriveMessages(), visible.filter(m => !old.some(e => e.data.id === m.id)))
  assert.deepEqual(s.deriveMessages().at(-1), latest.data)
  assertOriginalLog(s, before)
})

for (const [name, sections] of [
  ['only another Host provider', [{ name: 'other-provider:current', text: 'Only this context remains active.' }]],
  ['an explicitly empty section list', []],
]) test(`a complete latest snapshot with ${name} supersedes older Design context`, () => {
  const s = session(), old = snapshot(s, 'old-project'), decision = user(s, 'Keep the actual human decision.')
  const latest = snapshot(s, 'cleared-design', sections), before = events(s)
  assert.equal(retire(s, position), 1)
  assert.deepEqual(s.deriveMessages(), [decision.data, latest.data], 'full absence of Design sections clears stale projected context')
  assert.deepEqual(events(s).at(-1).sourceEventSeqs, [old.seq])
  assertOriginalLog(s, before)
})

for (const [name, source] of [
  ['legacy missing form', { kind: 'runtime-context', sections: [{ name: 'design:state', text: 'legacy' }] }],
  ['delta', { kind: 'runtime-context', form: 'delta', sections: [{ name: 'design:state', text: 'partial' }] }],
  ['unknown form', { kind: 'runtime-context', form: 'future-form', sections: [{ name: 'design:state', text: 'unknown' }] }],
  ['snapshot missing sections', { kind: 'runtime-context', form: 'snapshot' }],
  ['snapshot malformed section', { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'design:state', text: 7 }] }],
]) test(`latest ${name} conservatively blocks retirement`, () => {
  const s = session(); snapshot(s, 1); snapshot(s, 2)
  user(s, 'The latest runtime record is not a complete understood snapshot.', source)
  const before = events(s), visible = s.deriveMessages()
  assert.equal(retire(s, position), 0)
  assert.deepEqual(events(s), before)
  assert.deepEqual(s.deriveMessages(), visible)
})

test('a currently shadowed snapshot is not targeted again and its replacement summary survives', () => {
  const s = session(), shadowed = snapshot(s, 1)
  const summary = s.append('developer/message', { ...position,
    message: llm.createDeveloperMessage({ source: { kind: 'test-summary' }, content: text('Host-owned retained summary') }) },
  { surfaceOp: { op: 'replace', startSeq: shadowed.seq, endSeq: shadowed.seq }, sourceEventSeqs: [shadowed.seq] })
  const old = snapshot(s, 2), latest = snapshot(s, 3), before = events(s)
  assert.equal(retire(s, position), 1)
  const [retirement] = events(s).slice(before.length)
  assert.deepEqual(retirement.sourceEventSeqs, [old.seq])
  assert.ok(s.deriveMessages().some(m => m.id === summary.data.message.id))
  assert.ok(s.deriveMessages().some(m => m.id === latest.data.id))
  assertOriginalLog(s, before)
})

test('restoring the real append-only log keeps retirement effective and idempotent', () => {
  const s = session(); snapshot(s, 1); user(s, 'A durable human decision.'); snapshot(s, 2)
  const original = events(s)
  assert.equal(retire(s, position), 1)
  const saved = events(s), expected = s.deriveMessages()
  const restored = restoredSession(s)
  assert.deepEqual(restored.deriveMessages(), expected)
  const restoreBoundary = events(restored)
  assert.equal(retire(restored, { turn: 3, step: 1 }), 0)
  assert.deepEqual(events(restored), restoreBoundary, 'idempotence adds nothing, even after legal seed/reopen boundaries')
  assertOriginalLog(restored, saved)
  assertOriginalLog(restored, original)
})

test('fork retirement changes the child surface only, never the parent source events or messages', async t => {
  const ctx = new Context(); t.after(() => ctx.fiber.dispose())
  await ctx.plugin(await sessionPlugin(ctx, sessionTypes))
  const parent = await createTestSession(ctx, sdk.SessionId(randomUUID()), { cwd: tmpdir() })
  snapshot(parent, 1); user(parent, 'Keep accepted scope in both conversations.'); snapshot(parent, 2)
  const parentLog = events(parent), parentMessages = parent.deriveMessages()
  const child = await createTestSession(ctx, sdk.SessionId(randomUUID()), {}, parent)
  assert.equal(retire(child, position), 1)
  assert.deepEqual(events(parent), parentLog)
  assert.deepEqual(parent.deriveMessages(), parentMessages)
  assertOriginalLog(child, parentLog)
  assert.equal(child.deriveMessages().length, parentMessages.length - 1)
  const restored = restoredSession(child)
  const childLog = events(child)
  assert.equal(retire(restored, { turn: 3, step: 1 }), 0)
  assert.deepEqual(restored.deriveMessages(), child.deriveMessages())
  assertOriginalLog(restored, childLog)
  assert.deepEqual(events(parent), parentLog, 'restore/reprojection also cannot mutate the fork parent')
})

test('request registration preserves next result/config and does nothing on an already cancelled request', async () => {
  const hook = capturedRequestHook(), s = session(); snapshot(s, 1); snapshot(s, 2)
  const before = events(s), controller = new AbortController(); controller.abort()
  const config = Object.freeze({ model: 'fixture/no-model', reasoningEffort: 'off' })
  let nextCalls = 0
  const request = { agent: { session: s }, ...position, signal: controller.signal, config }
  const outcome = await hook(request, () => { nextCalls++; return config })
  assert.equal(outcome, config)
  assert.equal(request.config, config)
  assert.equal(nextCalls, 1)
  assert.deepEqual(events(s), before)
})

test('a later context-prepare failure retains the latest admitted snapshot verbatim', async () => {
  const hook = capturedRequestHook(), s = session(); const old = snapshot(s, 1), latest = snapshot(s, 2)
  const before = events(s), prepareError = new Error('fixture: next context preparation failed')
  await assert.rejects(async () => hook({ agent: { session: s }, ...position,
    signal: new AbortController().signal }, () => { throw prepareError }), error => error === prepareError)
  assert.ok(!s.deriveMessages().some(m => m.id === old.data.id))
  assert.deepEqual(s.deriveMessages(), [latest.data], 'latest remains when no new snapshot can be admitted')
  assertOriginalLog(s, before)
})

test.after(() => {
  console.log('Runtime-context Session boundary:', runtime ? 'explicit official runtime' : 'workspace SDK',
    `format=${sdk.SESSION_FORMAT_VERSION}`, `constructor=${typeof sdk.Session.create === 'function' ? 'Session.create' : 'Session constructor'}`,
    `restore=${typeof sdk.Session.fromRestore === 'function' ? 'Session.fromRestore(shared-frozen), checked end-seed boundary' : 'seed/reopen with explicit boundary check'}`)
  runtime?.close()
})

for (const mode of ['next-user', 'next-catalog', 'steer-late', 'substitute', 'multi', 'retry-refresh', 'notices', 'reordered', 'foreign']) {
  test(`first step snapshot with ${mode} preserves user input and limits retirement`, async () => {
    const handlers = new Map()
    register({ on(name, callback) { handlers.set(name, callback) }, systemPrompt: { context(value) { handlers.set('refresh', value.text) } } })
    const s = session(), old = snapshot(s, 1)
    const pair = toolPair(s)
    const existing = user(session(), 'Please revise the rule.').data
    const other = user(session(), 'Please wait.').data
    const proposal = snapshot(session(), 2).data
    const notice = label => user(session(), label, { kind: 'yugoo-design', form: 'notice', summary: label }).data
    const claimed = mode === 'multi' ? [existing, other]
      : mode === 'foreign' ? [user(session(), 'Other producer', { kind: 'other' }).data, existing]
      : mode === 'notices' || mode === 'reordered' ? [notice('first'), notice('second'), existing] : [existing]
    const step = { turn: 2, step: 1, agent: { session: s }, signal: new AbortController().signal, messages: claimed }
    const decision = { kind: 'enter', messages: [...(mode === 'substitute' ? [other] : claimed), proposal] }
    if (mode === 'reordered') [decision.messages[0], decision.messages[1]] = [decision.messages[1], decision.messages[0]]
    const catalog = user(session(), 'Updated catalog', { kind: 'skill-catalog', form: 'catalog', entries: [], update: true }).data
    if (mode === 'next-catalog') decision.messages.push(catalog)
    const start = async () => {
      assert.equal(await handlers.get('agent/pre-step')(step, async () => decision), decision)
      await handlers.get('agent/request')(step, async () => ({}))
      if (mode === 'steer-late') user(s, 'Newer instruction')
    }
    if (mode === 'retry-refresh') {
      await start()
      assert.equal(handlers.get('refresh')(step), '')
      assert.ok(!s.deriveMessages().some(m => m.id === old.data.id))
      await Promise.resolve()
      assert.ok(s.deriveMessages().some(m => m.id === old.data.id))
    }
    await start()
    assert.equal(handlers.get('refresh')(step), '')
    const admitted = mode === 'next-user' || mode === 'next-catalog' || mode === 'retry-refresh' || mode === 'notices'
    assert.equal(s.deriveMessages().some(m => m.id === old.data.id), !admitted)
    if (admitted) for (const message of decision.messages) s.append('user/message', message, append)
    await Promise.resolve()
    const visible = s.deriveMessages()
    if (admitted) {
      assert.equal(visible.filter(m => m.id === existing.id).length, 1)
      assert.deepEqual(visible.filter(m => claimed.some(c => c.id === m.id)), claimed)
      assert.deepEqual(visible.filter(m => m.source?.kind === 'runtime-context'), [proposal])
    }
    assert.ok(visible.some(m => m.id === pair.result.data.message.id))
    if (mode === 'next-catalog') assert.deepEqual(visible.at(-1), catalog)
    if (mode === 'steer-late') assert.equal(visible.at(-1).content[0].text, 'Newer instruction')
  })
}

for (const mode of ['admit', 'new-catalog', 'extra-user', 'extra-snapshot', 'unknown-catalog', 'prior-request', 'prior-catalog', 'refresh-failure', 'refresh-aborted', 'failed', 'cancelled', 'steer', 'steer-during-step', 'retry', 'different-step', 'legacy', 'other-session']) {
  test(`native continuation proposal ${mode} preserves decision, session history and tool pairs`, async () => {
    const handlers = new Map()
    register({ on(name, callback) { handlers.set(name, callback) }, systemPrompt: { context(value) { handlers.set('refresh', value.text) } } })
    const s = session(), original = snapshot(s, 1)
    const existing = mode === 'prior-request' ? user(s, 'Preserve the instruction that started this turn.')
      : mode === 'prior-catalog' ? user(s, 'Original catalog', { kind: 'skill-catalog', form: 'catalog' }) : undefined
    const admit = mode === 'admit' || mode === 'new-catalog' || !!existing
    const pair = toolPair(s), log = events(s)
    const proposed = mode === 'legacy' ? user(session(), 'unknown', { kind: 'runtime-context' }).data : snapshot(session(), 2).data
    const controller = new AbortController()
    const step = { ...position, agent: { session: s }, signal: controller.signal, messages: [] }
    const catalog = user(session(), 'Updated catalog', { kind: 'skill-catalog', form: 'catalog', update: true, entries: [] }).data
    const decision = { kind: 'enter', messages: [proposed] }
    if (mode === 'new-catalog') decision.messages.push(catalog)
    if (mode === 'extra-user') decision.messages.push(user(session(), 'New instruction').data)
    if (mode === 'extra-snapshot') decision.messages.push(snapshot(session(), 3).data)
    if (mode === 'unknown-catalog') decision.messages.push(user(session(), 'Unknown', { kind: 'skill-catalog', form: 'other' }).data)
    assert.equal(await handlers.get('agent/pre-step')(step, async () => {
      if (mode === 'steer-during-step') user(s, 'Keep my new request.')
      return decision
    }), decision)
    assertOriginalLog(s, log)
    if (mode === 'steer') user(s, 'Keep my new request.')
    if (mode === 'cancelled') controller.abort()
    const prepare = handlers.get('agent/request')
    if (mode === 'failed') await assert.rejects(prepare(step, async () => { throw Error('failed') }), /failed/)
    else if (mode === 'retry') {
      await assert.rejects(prepare(step, async () => { throw Error('failed') }), /failed/)
      await prepare(step, async () => ({}))
    } else {
      const req = mode === 'different-step' ? { ...step, step: 4 }
        : mode === 'other-session' ? { ...step, agent: { session: session() } } : step
      await prepare(req, async () => ({}))
    }
    assert.ok(s.deriveMessages().some(m => m.id === original.data.id), 'preparation must not admit tentative state')
    assert.equal(handlers.get('refresh')(step), '')
    if (admit) {
      assert.ok(!s.deriveMessages().some(m => m.id === original.data.id))
      for (const message of decision.messages) s.append('user/message', message, append)
    }
    if (mode === 'new-catalog') assert.deepEqual(s.deriveMessages().at(-1), catalog)
    if (mode === 'refresh-aborted') controller.abort()
    await Promise.resolve()
    if (mode.startsWith('refresh-')) {
      assert.deepEqual(restoredSession(s).deriveMessages(), log.filter(e => e.surfaceOp === 'append').map(e => e.data.message ?? e.data))
    }
    assertOriginalLog(s, log)
    const received = s.deriveMessages()
    assert.deepEqual(received.filter(m => m.source?.kind === 'runtime-context'), [admit ? proposed : original.data])
    assert.ok(received.some(m => m.id === pair.result.data.message.id))
    if (existing) assert.deepEqual(received[0], existing.data)
    if (mode.startsWith('steer')) assert.equal(received.at(-1).content[0].text, 'Keep my new request.')
    if (mode.startsWith('refresh-')) {
      const retry = { ...step, signal: new AbortController().signal }
      await handlers.get('agent/pre-step')(retry, async () => decision)
      await prepare(retry, async () => ({}))
      handlers.get('refresh')(retry)
      s.append('user/message', proposed, append)
      await Promise.resolve()
      assert.deepEqual(s.deriveMessages().filter(m => m.source?.kind === 'runtime-context'), [proposed])
    }
  })
}
