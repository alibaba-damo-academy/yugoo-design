import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsPromises, { open as nativeOpen, readFile as nativeReadFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { createCodexHistoryReader } from '../src/codex-paginated-history.mjs'
import { createCodexHistoryBackgroundAdapter } from '../src/codex-paginated-background.mjs'

const main = '10000000-0000-4000-8000-000000000001'
const child = '10000000-0000-4000-8000-000000000002'
const other = '10000000-0000-4000-8000-000000000003'
const base = Date.parse('2026-11-23T00:00:00Z')
const connection = '/private/connection.json'
const entry = (id, type, start, end, fields = {}, turnId = 'main-turn') => ({ turnId,
  item: { id, type, startedAtMs: base + start, completedAtMs: base + end, ...fields },
  startedAtMs: base + start, completedAtMs: base + end })
const turn = (id, rootTurnId = null) => ({ id, rootTurnId, items: [], itemsView: 'notLoaded', status: 'completed',
  startedAt: base / 1000 + 1, completedAt: base / 1000 + 4 })

function fixture() {
  const thread = (id, parentThreadId = null) => ({ id, sessionId: id, parentThreadId, historyMode: 'paginated',
    createdAt: base / 1000 + (parentThreadId ? 1 : 0), cwd: '/native',
    source: parentThreadId ? { subAgent: { thread_spawn: { parent_thread_id: parentThreadId } } } : 'vscode',
    originator: 'Codex Desktop', cliVersion: parentThreadId ? '0.169.1' : '0.169.0', path: `/unreadable/${id}.jsonl` })
  const state = { threads: { [main]: thread(main), [child]: thread(child, main) },
    turns: { [main]: [turn('main-turn')], [child]: [turn('child-turn', 'main-turn')] },
    entries: { 'main-turn': [entry('spawn', 'subAgentActivity', 1500, 1500, { kind: 'started', agentThreadId: child, agentPath: '/root/reviewer' }),
      entry('work', 'commandExecution', 2000, 2500, { status: 'completed' })],
    'child-turn': [entry('read', 'mcpToolCall', 2000, 2100, { server: 'design-system', tool: 'design_read_review', status: 'completed',
      arguments: { connection, reviewId: 'review-1' }, result: { content: [{ type: 'text', text: JSON.stringify({reviewId:'review-1',prompt:'Review pinned design sources.',schema:{type:'object'},input:{pins:[{source:'design-worktree',revision:'fixture'}]}}) }] }, error: null }, 'child-turn'),
    entry('final', 'agentMessage', 3500, 4000, { text: 'Done' }, 'child-turn')] }, calls: [], closeCount: 0, legacyReads: 0 }
  const connect = async (args, options) => {
    assert.deepEqual(args, ['app-server', 'proxy'])
    assert.equal(options.forceProxyTermination, false)
    return { notify: (method) => assert.equal(method, 'initialized'), close() { state.closeCount++ },
      async request(method, p) {
        state.calls.push({ method, params: p })
        const injected = state.intercept?.(method, p)
        if (injected !== undefined) return structuredClone(injected)
        if (method === 'initialize') return {}
        if (method === 'thread/read') return { thread: structuredClone(state.threads[p.threadId]) }
        if (method === 'thread/turns/list') {
          assert.equal(p.itemsView, 'notLoaded')
          const stored = state.turns[p.threadId], all = p.sortDirection === 'asc' ? [...stored].reverse() : stored
          const start = p.cursor ? Number(p.cursor.slice(5)) : 0
          return { data: structuredClone(all.slice(start, start + p.limit)), nextCursor: start + p.limit < all.length ? `page:${start + p.limit}` : null }
        }
        if (method === 'thread/items/list') {
          assert.deepEqual(p.deferOutput, { commandExecution: true, mcpToolCall: true })
          const stored = state.entries[p.turnId], all = p.sortDirection === 'desc' ? [...stored].reverse() : stored
          const start = p.cursor ? Number(p.cursor.slice(5)) : 0
          const data = structuredClone(all.slice(start, start + p.limit))
          if (state.defer) for (const e of data) if (e.item.type === 'mcpToolCall') { e.outputDeferred = true; e.item.result = null }
          return { data, nextCursor: start + p.limit < all.length ? `page:${start + p.limit}` : null }
        }
        if (method === 'thread/items/read') return { data: structuredClone(state.entries[p.turnId].filter(e => p.itemIds.includes(e.item.id))) }
        throw Error('Unexpected native mutation: ' + method)
      } }
  }
  const reader = createCodexHistoryReader({ sessionId: main, projectRoot: '/native', connect })
  const legacy = { readReadiness: async () => { state.legacyReads++; return { state: 'ready' } },
    protocol: () => ({}), resolveRun() { throw Error('Legacy filesystem path was used') },
    verifyChild() { throw Error('Legacy filesystem path was used') }, verifyNewChild() { throw Error('Legacy filesystem path was used') },
    createObserver() { throw Error('Legacy filesystem path was used') } }
  const context = { sessionId: main, projectRoot: '/native', mainTranscriptPath: state.threads[main].path,
    readinessSince: base, getConnectionPath: () => connection, codexHistory: reader }
  const adapter = createCodexHistoryBackgroundAdapter(context, legacy)
  return { state, reader, adapter, context, input: { runId: child, parentRunId: main, transcriptPath: state.threads[child].path } }
}

test('paginated full-read proof requires supplied structured originals and recovers on complete read', async()=>{
  const f=fixture(),evidenceReuse={projectId:'p',checkpoint:'current',reads:[{path:'design_files/a/a.json',content:'Exact original',oid:'blob'}],stats:{hits:1}}
  const request={reviewId:'review-1',notBefore:base+500,evidenceReuse}
  await assert.rejects(f.adapter.verifyNewChild(f.input,request),/review-read-unverified/)
  const item=f.state.entries['child-turn'][0].item,read=JSON.parse(item.result.content[0].text)
  read.evidenceReuse=structuredClone(evidenceReuse);read.evidenceReuse.reads[0].content='Truncated'
  item.result.content[0].text=JSON.stringify(read)
  await assert.rejects(f.adapter.verifyNewChild(f.input,request),/review-read-unverified/)
  read.evidenceReuse=evidenceReuse;item.result.content[0].text=JSON.stringify(read)
  assert.equal((await f.adapter.verifyNewChild(f.input,request)).available,true)
})

test('official paginated source proves exact lineage and overlapping native work without file fallback', async () => {
  const f = fixture(), ready = await f.adapter.readReadiness()
  assert.equal(ready.state, 'ready')
  assert.equal(ready.diagnostics.historyMode, 'paginated')
  assert.equal(f.state.legacyReads, 0)
  assert.equal(f.state.closeCount, 1)
  assert.ok(f.state.calls.every(c => ['initialize', 'thread/read', 'thread/turns/list', 'thread/items/list'].includes(c.method)))
  const input = await f.adapter.resolveRun({ runId: child })
  assert.deepEqual(input, f.input)
  assert.equal((await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })).available, true)
  assert.equal((await f.adapter.createObserver({ threadId: child, parentRunId: main, path: input.transcriptPath }).read()).recordedStatus, 'completed')
})

test('paginated launch and child share the root of the actual spawning turn', async () => {
  const f = fixture()
  f.state.turns[main][0].rootTurnId = 'shared-root'
  f.state.turns[child][0].rootTurnId = 'shared-root'
  assert.equal((await f.adapter.readReadiness()).state, 'ready')
  const binding = await f.adapter.resolveRun({ launchCallId: 'spawn' })
  const request = { reviewId: 'review-1', notBefore: base + 500 }
  assert.equal((await f.adapter.verifyNewChild(binding, request)).available, true)

  // Matching the immediate turn ID must not override an explicit different root.
  f.state.turns[child][0].rootTurnId = 'main-turn'
  assert.equal((await f.adapter.readReadiness()).state, 'unverified')
  await assert.rejects(f.adapter.resolveRun({ launchCallId: 'spawn' }), /native-history-launch-stale/)
  await assert.rejects(f.adapter.verifyNewChild(binding, request), /native-history-launch-stale/)
})

test('missing or empty root metadata cannot establish a shared root', async () => {
  for (const root of [undefined, '']) {
    const f = fixture()
    f.state.turns[main][0].rootTurnId = root
    f.state.turns[child][0].rootTurnId = root
    assert.equal((await f.adapter.readReadiness()).state, 'unverified')
    await assert.rejects(f.adapter.resolveRun({ launchCallId: 'spawn' }), /native-history-launch-stale/)
  }
})

test('late subagent lifecycle notifications do not invalidate original launch and review evidence', async () => {
  const f = fixture()
  for (const kind of ['interacted', 'interrupted', 'completed']) {
    f.state.entries['main-turn'].push(entry(kind, 'subAgentActivity', 6000, 6000, { kind, agentThreadId: child }))
  }
  const binding = await f.adapter.resolveRun({ launchCallId: 'spawn' })
  assert.equal((await f.adapter.readReadiness()).state, 'ready')
  assert.equal((await f.adapter.verifyNewChild(binding, { reviewId: 'review-1', notBefore: base })).available, true)
  f.state.entries['main-turn'].splice(1, 1)
  assert.equal((await f.adapter.readReadiness()).state, 'unverified')
  f.state.entries['main-turn'].shift()
  await assert.rejects(f.adapter.resolveRun({ launchCallId: 'completed' }), /native-history-launch-unverified/)
})

test('a late descendant notification cannot establish a terminal time for its parent', async () => {
  const f = fixture()
  f.state.turns[child][0].completedAt = null
  f.state.entries['child-turn'] = [entry('nested-done', 'subAgentActivity', 7000, 7000,
    { kind: 'completed', agentThreadId: other }, 'child-turn')]
  await assert.rejects(f.adapter.verifyChild(f.input), /native-history-time-unverified/)
})

test('a launch is locatable before an exact read is visible in a null-ended child turn', async () => {
  const f = fixture()
  f.state.turns[child][0].completedAt = null
  const read = f.state.entries['child-turn'][0]
  f.state.entries['child-turn'] = []
  const binding = await f.adapter.resolveRun({ agentPath: '/root/reviewer' })
  assert.deepEqual(binding, f.input)
  const request = { reviewId: 'review-1', notBefore: base }
  await assert.rejects(f.adapter.verifyNewChild(binding, request), /native-history-review-read-unverified/)
  f.state.entries['child-turn'].push(read)
  assert.equal((await f.adapter.verifyNewChild(binding, request)).recordedStatus, 'unknown')
})

test('an empty last turn cannot invalidate an earlier verified read or establish completion', async () => {
  const f = fixture()
  f.state.turns[child].unshift({ ...turn('new-turn', 'main-turn'), startedAt: base / 1000 + 5, completedAt: null })
  f.state.entries['new-turn'] = []
  const binding = await f.adapter.resolveRun({ agentPath: '/root/reviewer' })
  const request = { reviewId: 'review-1', notBefore: base }
  assert.equal((await f.adapter.verifyNewChild(binding, request)).recordedStatus, 'unknown')
  assert.equal((await f.adapter.verifyChild(binding)).recordedStatus, 'unknown')
  assert.equal((await f.adapter.readReadiness()).state, 'unverified')
  await assert.rejects(f.adapter.verifyNewChild(binding, { ...request, reviewId: 'other' }), /native-history-review-conflict/)
})

test('missing independent overlap and old launches never establish readiness', async () => {
  for (const mutate of [s => s.entries['main-turn'].pop(), s => { s.entries['main-turn'][1].startedAtMs = base + 1500; s.entries['main-turn'][1].item.startedAtMs = base + 1500 },
    s => { s.threads[child].createdAt = base / 1000 - 1 }, s => { s.turns[child][0].status = 'inProgress'; s.turns[child][0].completedAt = null }]) {
    const f = fixture(); mutate(f.state)
    assert.equal((await f.adapter.readReadiness()).state, 'unverified')
  }
})

test('conservative second lower bounds do not broaden same-second freshness or terminal overlap', async () => {
  const f = fixture(); f.context.readinessSince = base + 1001
  assert.equal((await f.adapter.readReadiness()).state, 'unverified')
  const g = fixture(); g.state.turns[child][0].completedAt = base / 1000 + 2
  g.state.entries['child-turn'] = [entry('final', 'agentMessage', 2050, 2200, {}, 'child-turn')]
  assert.equal((await g.adapter.readReadiness()).state, 'unverified')
})

test('origin/cwd/source pins and exact parent lineage fail closed with specific diagnostics', async () => {
  for (const mutate of [s => { s.threads[main].cwd = '/foreign' }, s => { s.threads[child].parentThreadId = other },
    s => { s.threads[child].source.subAgent.thread_spawn.parent_thread_id = other }, s => { s.turns[child][0].rootTurnId = 'other-turn' }]) {
    const f = fixture(); mutate(f.state)
    assert.equal((await f.adapter.readReadiness()).state, 'unverified')
    assert.equal(f.state.legacyReads, 0)
  }
  const f = fixture(); await f.adapter.readReadiness(); f.state.threads[main].originator = 'other'
  assert.equal((await f.adapter.readReadiness()).reasonCode, 'native-history-origin-changed')
})

test('binding time rejection identifies the failed field without exposing native item content', async () => {
  const f = fixture()
  const pending = entry('sensitive-id', 'subAgentActivity', 1600, 1700,
    { kind: 'started', agentThreadId: other, agentPath: '/private/path' })
  pending.completedAtMs = pending.item.completedAtMs = null
  f.state.entries['main-turn'].push(pending)
  await assert.rejects(f.adapter.resolveRun({ agentPath: '/root/reviewer' }), error => {
    assert.equal(error.code, 'native-history-time-unverified')
    const detail = error.timeDiagnostic
    assert.equal(detail.check, 'entry-end-invalid')
    assert.equal(detail.clocks.completed, null)
    assert.equal(detail.clocks.itemEnd, null)
    assert.equal(detail.clocks.start, base + 1600)
    assert.equal(detail.itemType, 'subAgentActivity')
    assert.match(detail.itemRef, /^[0-9a-f]{16}$/)
    assert.ok(Number.isFinite(detail.observedAtMs))
    assert.doesNotMatch(JSON.stringify(detail), /sensitive-id|private.path|main-turn/)
    return true
  })
})

test('entry/item timestamp conflict cannot qualify launch or overlap', async () => {
  const f = fixture(); f.state.entries['main-turn'][0].item.completedAtMs++
  assert.equal((await f.adapter.readReadiness()).reasonCode, 'native-history-time-unverified')
})

test('legal nullable ends across terminal statuses admit main facts without inventing a terminal clock', async () => {
  for (const status of ['interrupted', 'completed', 'failed']) {
    const f = fixture()
    f.state.turns[main][0].status = status; f.state.turns[main][0].completedAt = null
    assert.equal((await f.adapter.readReadiness()).state, 'ready')
  }
  const g = fixture()
  g.state.turns[main][0].status = 'interrupted'; g.state.turns[main][0].completedAt = null
  g.state.entries['main-turn'][1].startedAtMs = base + 500
  g.state.entries['main-turn'][1].item.startedAtMs = base + 500
  assert.equal((await g.adapter.readReadiness()).reasonCode, 'native-history-time-unverified')
  const h = fixture()
  h.state.turns[main][0].status = 'interrupted'; h.state.turns[main][0].completedAt = base / 1000 + 1
  assert.equal((await h.adapter.readReadiness()).reasonCode, 'native-history-time-unverified')
})

test('null-ended child permits only recorded read facts, not terminal/concurrency or liveness claims', async () => {
  for (const status of ['interrupted', 'completed', 'failed']) {
    const f = fixture()
    f.state.turns[child][0].status = status; f.state.turns[child][0].completedAt = null
    const input = await f.adapter.resolveRun({ runId: child })
    const observed = await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })
    assert.equal(observed.available, true)
    assert.equal(observed.recordedStatus, 'unknown')
    assert.equal((await f.adapter.verifyChild(input)).recordedStatus, 'unknown')
    const ready = await f.adapter.readReadiness()
    assert.equal(ready.state, 'unverified')
    assert.equal(ready.reasonCode, 'native-history-candidates-unverified')
    f.state.entries['child-turn'] = []
    await assert.rejects(f.adapter.verifyChild(input), /native-history-time-unverified/)
  }
})

test('pages are complete, output deferred, and only exact requested read output is hydrated', async () => {
  const f = fixture(); f.state.defer = true
  for (let n = 0; n < 24; n++) f.state.entries['main-turn'].push(entry('extra-' + n, 'commandExecution', 2700, 2800, { status: 'completed' }))
  const input = await f.adapter.resolveRun({ launchCallId: 'spawn' })
  await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })
  assert.ok(f.state.calls.some(c => c.method === 'thread/items/list' && c.params.cursor !== null))
  const reads = f.state.calls.filter(c => c.method === 'thread/items/read')
  assert.equal(reads.length, 1)
  assert.deepEqual(reads[0].params, { threadId: child, turnId: 'child-turn', itemIds: ['read'] })
})

test('READY probe, foreign connection, conflicting request, failed read never authenticate a review', async () => {
  for (const mutate of [s => { s.entries['child-turn'].shift() }, s => { s.entries['child-turn'][0].item.arguments.connection = '/foreign.json' },
    s => { s.entries['child-turn'][0].item.arguments.reviewId = 'other-review' }, s => { s.entries['child-turn'][0].item.error = { message: 'failure' } }]) {
    const f = fixture(); mutate(f.state)
    const input = await f.adapter.resolveRun({ runId: child })
    await assert.rejects(f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 }), /native-history-review-/)
  }
})

test('new locator must come from Host, cannot be null/parent/caller-synthesized', async () => {
  for (const path of [null, 'relative', `/unreadable/${main}.jsonl`]) {
    const f = fixture(); f.state.threads[child].path = path
    await assert.rejects(f.adapter.resolveRun({ runId: child }), /native-history-locator-unavailable/)
  }
  const f = fixture()
  await assert.rejects(f.adapter.resolveRun({ runId: child, transcriptPath: '/made-up.jsonl' }), /native-history-locator-mismatch/)
})

test('stored exact locator survives Host path changes and service reopen without becoming file authority', async () => {
  const f = fixture(), binding = await f.adapter.resolveRun({ runId: child })
  f.state.threads[child].path = '/changed/new.jsonl'
  assert.equal((await f.adapter.verifyChild(binding)).available, true)
  const g = fixture(); g.state.threads[child].path = null; g.context.readinessSince = base + 10000
  const resolved = await g.adapter.resolveRun(binding, binding)
  assert.deepEqual(resolved, binding)
  assert.equal((await g.adapter.verifyChild(resolved)).available, true)
  await assert.rejects(g.adapter.resolveRun({ ...binding, transcriptPath: '/attacker.jsonl' }, binding), /locator-mismatch/)
})

test('truncated, cyclic and oversized responses are unavailable rather than absence', async () => {
  const cases = [
    { result: { data: [], nextCursor: 'loop' }, code: 'native-history-page-gap' },
    { result: { data: [], nextCursor: 7 }, code: 'native-history-page-invalid' },
    { error: { rpcCode: -32601 }, code: 'native-history-interface-unsupported' },
    { error: { transportCategory: 'message-too-large' }, code: 'native-history-item-too-large' },
    { result: { data: [], nextCursor: null, opaque: 'x'.repeat(4 * 1024 * 1024) }, code: 'native-history-byte-bound' },
  ]
  for (const c of cases) {
    const f = fixture(); f.state.intercept = (m) => { if (m === 'thread/items/list') { if (c.error) throw c.error; return c.result } }
    const ready = await f.adapter.readReadiness()
    assert.equal(ready.state, 'unverified'); assert.equal(ready.reasonCode, c.code); assert.equal(ready.canAttemptReadiness, false)
  }
})

test('explicit verified legacy source uses existing parser; unknown mode never falls back', async () => {
  const f = fixture(); f.state.threads[main].historyMode = 'legacy'
  assert.equal((await f.adapter.readReadiness()).state, 'ready'); assert.equal(f.state.legacyReads, 1)
  const g = fixture(); delete g.state.threads[main].historyMode
  assert.equal((await g.adapter.readReadiness()).reasonCode, 'native-history-origin-unverified'); assert.equal(g.state.legacyReads, 0)
})

test('both native spawn representations resolve their actual call ID without duplicating a child', async () => {
  const f = fixture()
  f.state.entries['main-turn'].push(entry('spawn-tool', 'collabAgentToolCall', 1450, 1550,
    { tool: 'spawnAgent', status: 'completed', senderThreadId: main, receiverThreadIds: [child] }))
  assert.equal((await f.adapter.resolveRun({ launchCallId: 'spawn-tool' })).runId, child)
  assert.equal((await f.adapter.resolveRun({ launchCallId: 'spawn' })).runId, child)
  assert.equal((await f.adapter.readReadiness()).state, 'ready')
})

test('an incomplete/deferred exact receipt and changed hydrated identity fail closed', async () => {
  for (const change of [e => { e.outputDeferred = true }, e => { e.item.id = 'foreign' }, e => { e.item.arguments.reviewId = 'other' }, e => { e.item.status = 'failed' }]) {
    const f = fixture(); f.state.defer = true
    f.state.intercept = (method) => {
      if (method !== 'thread/items/read') return
      const e = structuredClone(f.state.entries['child-turn'][0]); change(e)
      return { data: [e] }
    }
    const input = await f.adapter.resolveRun({ runId: child })
    await assert.rejects(f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 }), /native-history-item-/)
  }
})

test('nine other launches do not disable readiness or the newest exact Reviewer binding', async () => {
  const f = fixture()
  for (let n = 0; n < 9; n++) {
    const id = `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    f.state.entries['main-turn'].push(entry('ordinary-' + n, 'subAgentActivity', 1200 + n * 10, 1200 + n * 10,
      { kind: 'started', agentThreadId: id, agentPath: '/root/ordinary-' + n }))
  }
  const ready = await f.adapter.readReadiness()
  assert.equal(ready.state, 'ready')
  assert.equal(ready.diagnostics.omittedLaunches, 2)
  const input = await f.adapter.resolveRun({ launchCallId: 'spawn' })
  assert.equal((await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })).available, true)
})

test('exact Reviewer lookup precedes the newest-eight readiness work window', async () => {
  const f = fixture()
  for (let n = 0; n < 9; n++) {
    const id = `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    f.state.entries['main-turn'].push(entry('later-ordinary-' + n, 'subAgentActivity', 1600 + n * 10, 1600 + n * 10,
      { kind: 'started', agentThreadId: id }))
  }
  const input = await f.adapter.resolveRun({ launchCallId: 'spawn' })
  assert.equal(input.runId, child)
  assert.equal((await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })).available, true)
  const readiness = await f.adapter.readReadiness()
  assert.equal(readiness.reasonCode, 'native-history-launch-window-incomplete')
  assert.equal(readiness.canAttemptReadiness, true)
})

test('newer unreadable, legacy and nonterminal children do not mask independent ready proof', async () => {
  const f = fixture()
  for (let n = 0; n < 3; n++) {
    const id = `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    f.state.entries['main-turn'].push(entry('mixed-' + n, 'subAgentActivity', 1600 + n * 100, 1600 + n * 100, { kind: 'started', agentThreadId: id }))
    if (n === 0) continue
    f.state.threads[id] = { ...structuredClone(f.state.threads[child]), id, sessionId: id, path: `/unreadable/${id}.jsonl`, historyMode: n === 1 ? 'legacy' : 'paginated' }
    f.state.turns[id] = [{ ...turn('mixed-turn-' + n, 'main-turn'), status: 'inProgress', completedAt: null }]
  }
  const ready = await f.adapter.readReadiness()
  assert.equal(ready.state, 'ready')
  assert.equal(ready.diagnostics.callId, 'spawn')
  assert.ok(ready.diagnostics.issues.some(i => i.field.includes('origin-unverified')))
  assert.ok(ready.diagnostics.issues.some(i => i.field.includes('format-unsupported')))
  assert.equal(f.state.calls.filter(c => c.method === 'thread/items/list' && c.params.threadId !== main).length, 0)
})

test('readiness inspects eight child lifetimes without consuming their large item histories', async () => {
  const f = fixture()
  for (let n = 0; n < 7; n++) {
    const id = `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    f.state.entries['main-turn'].push(entry('busy-' + n, 'subAgentActivity', 1600 + n * 10, 1600 + n * 10, { kind: 'started', agentThreadId: id }))
    f.state.threads[id] = { ...structuredClone(f.state.threads[child]), id, sessionId: id, path: `/unreadable/${id}.jsonl` }
    f.state.turns[id] = [{ ...turn('busy-turn-' + n, 'main-turn'), status: 'inProgress', completedAt: null }]
    f.state.entries['busy-turn-' + n] = Array.from({ length: 600 }, (_, i) => entry('busy-' + n + '-' + i, 'agentMessage', 2000, 2100, { text: 'x'.repeat(8192) }, 'busy-turn-' + n))
  }
  assert.equal((await f.adapter.readReadiness()).state, 'ready')
  assert.equal(f.state.calls.filter(c => c.method === 'thread/items/list' && c.params.threadId !== main).length, 0)
  assert.equal(f.state.calls.filter(c => c.method === 'thread/turns/list' && c.params.threadId !== main).length, 16)
})

test('child request rejection is isolated; transport and total budgets remain fatal', async () => {
  for (const kind of ['rejected', 'transport', 'bytes']) {
    const f = fixture(), id = other
    f.state.entries['main-turn'].push(entry('bad-newer', 'subAgentActivity', 1600, 1600, { kind: 'started', agentThreadId: id }))
    f.state.intercept = (m, p) => {
      if (m !== 'thread/read' || p.threadId !== id) return
      if (kind === 'rejected') throw { transportCategory: 'rpc-rejected', rpcCode: -32600 }
      if (kind === 'transport') throw { transportCategory: 'disconnected' }
      return { thread: null, bulk: 'x'.repeat(4 * 1024 * 1024) }
    }
    const ready = await f.adapter.readReadiness()
    assert.equal(ready.state, kind === 'rejected' ? 'ready' : 'unverified')
    if (kind !== 'rejected') assert.equal(ready.canAttemptReadiness, false)
  }
})

test('ordinary readiness observations do not fill a connection-lifetime identity cache', async () => {
  const f = fixture()
  for (let n = 0; n < 80; n++) {
    const id = `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    f.state.threads[id] = { ...structuredClone(f.state.threads[child]), id, sessionId: id, path: `/unreadable/${id}.jsonl` }
    f.state.turns[id] = [turn('observed-' + n, 'main-turn')]
    f.state.entries['main-turn'][0] = entry('observed-spawn-' + n, 'subAgentActivity', 1500, 1500, { kind: 'started', agentThreadId: id })
    assert.equal((await f.adapter.readReadiness()).state, 'ready')
  }
})

test('authoritative active-run retirement keeps real review pins bounded and protects active identities', async () => {
  const f = fixture()
  for (let n = 0; n < 80; n++) {
    const id = `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    f.state.threads[id] = { ...structuredClone(f.state.threads[child]), id, sessionId: id, path: `/unreadable/${id}.jsonl` }
    await f.adapter.resolveRun({ runId: id })
    f.adapter.retainActiveRuns(new Set())
  }
  const binding = await f.adapter.resolveRun({ runId: child })
  f.adapter.retainActiveRuns(new Set([child]))
  f.state.threads[child].cliVersion = 'changed-active-origin'
  await assert.rejects(f.adapter.verifyChild(binding), /native-history-origin-changed/)
})

test('a genuine exact read in a later child turn is accepted within bounded complete history', async () => {
  const f = fixture(), read = structuredClone(f.state.entries['child-turn'].shift())
  for (let n = 0; n < 9; n++) {
    const id = 'later-turn-' + n, time = 5000 + n * 1000
    f.state.turns[child].unshift({ ...turn(id, 'main-turn'), startedAt: (base + time) / 1000, completedAt: (base + time) / 1000 })
    f.state.entries[id] = [entry('later-item-' + n, 'agentMessage', time, time + 100, { text: 'Continue' }, id)]
  }
  const last = f.state.turns[child][0], start = (last.startedAt * 1000) - base
  f.state.entries[last.id] = [entry(read.item.id, read.item.type, start, start + 100, read.item, last.id)]
  // Do not retain the old clock copied in item fields.
  f.state.entries[last.id][0].item.startedAtMs = base + start
  f.state.entries[last.id][0].item.completedAtMs = base + start + 100
  const input = await f.adapter.resolveRun({ runId: child })
  assert.equal((await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })).available, true)
})

test('last-item equality and same-second read are consumed without broadening strict concurrent overlap', async () => {
  for (const completed of [2000, 2100]) {
    const f = fixture(); f.state.entries['child-turn'].pop(); f.state.turns[child][0].completedAt = base / 1000 + 2
    f.state.entries['child-turn'][0].completedAtMs = base + completed
    f.state.entries['child-turn'][0].item.completedAtMs = base + completed
    const input = await f.adapter.resolveRun({ runId: child })
    assert.equal((await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })).available, true)
    assert.equal((await f.adapter.readReadiness()).state, 'unverified')
  }
})

test('hydrated arguments compare by value rather than property insertion order', async () => {
  const f = fixture(); f.state.defer = true
  f.state.intercept = method => {
    if (method !== 'thread/items/read') return
    const e = structuredClone(f.state.entries['child-turn'][0]); e.item.arguments = { reviewId: 'review-1', connection }
    return { data: [e] }
  }
  const input = await f.adapter.resolveRun({ runId: child })
  assert.equal((await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })).available, true)
})

test('paginated resolve, review proof and observation perform zero native-file reads', async t => {
  const opened = t.mock.method(fsPromises, 'open', () => { throw Error('Unexpected filesystem open') })
  const read = t.mock.method(fsPromises, 'readFile', () => { throw Error('Unexpected filesystem read') })
  syncBuiltinESMExports()
  assert.equal(nativeOpen, fsPromises.open); assert.equal(nativeReadFile, fsPromises.readFile)
  try {
    const f = fixture(), input = await f.adapter.resolveRun({ runId: child })
    await f.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 })
    f.state.threads[child].path = '/changed/stored-locator.jsonl'
    await f.adapter.resolveRun(input, input)
    await f.adapter.verifyChild(input)
    await f.adapter.createObserver({ threadId: child, parentRunId: main, path: input.transcriptPath }).read()
    assert.equal(opened.mock.callCount(), 0); assert.equal(read.mock.callCount(), 0)
  } finally { t.mock.restoreAll(); syncBuiltinESMExports() }
})

test('truncated child history and future completed read never authenticate consumption', async t => {
  const f = fixture()
  f.state.turns[child] = Array.from({ length: 65 }, (_, n) => turn('child-' + n, 'main-turn'))
  await assert.rejects(f.adapter.verifyChild(f.input), /native-history-turn-bound/)
  let now = base + 2050
  t.mock.method(Date, 'now', () => now)
  const g = fixture(); g.state.entries['child-turn'].pop(); g.state.turns[child][0].completedAt = base / 1000 + 2
  const input = await g.adapter.resolveRun({ runId: child })
  await assert.rejects(g.adapter.verifyNewChild(input, { reviewId: 'review-1', notBefore: base + 500 }), /native-history-time-unverified/)
})

test('observer bursts share one read with a one-second presentation cache; verification stays fresh', async t => {
  let now = base + 10000
  t.mock.method(Date, 'now', () => now)
  const f = fixture(), observer = f.adapter.createObserver({ threadId: child, parentRunId: main, path: f.input.transcriptPath })
  f.state.turns[child][0].status = 'inProgress'; f.state.turns[child][0].completedAt = null
  const values = await Promise.all(Array.from({ length: 20 }, () => observer.read()))
  assert.ok(values.every(v => v.available && v.recordedStatus === 'running')); assert.equal(f.state.closeCount, 1)
  values[0].rows[0].text = 'Caller changed its copy'
  assert.notEqual((await observer.read()).rows[0].text, 'Caller changed its copy')
  f.state.turns[child][0].status = 'completed'; f.state.turns[child][0].completedAt = base / 1000 + 4
  assert.equal((await observer.read()).recordedStatus, 'running'); assert.equal(f.state.closeCount, 1)
  assert.equal((await f.adapter.verifyChild(f.input)).recordedStatus, 'completed'); assert.equal(f.state.closeCount, 2)
  now += 1001
  assert.equal((await observer.read()).recordedStatus, 'completed'); assert.equal(f.state.closeCount, 3)
})

test('item and turn scan limits are explicit failures rather than silently dropping evidence', async () => {
  const f = fixture()
  f.state.entries['main-turn'] = Array.from({ length: 513 }, (_, n) => entry('bulk-' + n, 'commandExecution', 2000, 2100))
  assert.equal((await f.adapter.readReadiness()).reasonCode, 'native-history-item-bound')
  const g = fixture()
  g.state.intercept = method => method === 'thread/turns/list'
    ? { data: [turn('repeated')], nextCursor: 'same' } : undefined
  assert.equal((await g.adapter.readReadiness()).reasonCode, 'native-history-page-gap')
})

test('paginated reviewer source receipts use full deferred native results and exact child/pins', async () => {
  const f = fixture(), checkpoint = 'a'.repeat(40), oid = 'b'.repeat(40)
  f.state.defer = true
  const source = entry('source','mcpToolCall',2200,2300,{server:'design-system',tool:'design_git_read',status:'completed',
    arguments:{connection,project:'project',checkpoint,path:'design_files/source.txt',action:'read'},
    result:{content:[{type:'text',text:JSON.stringify({project:'project',checkpoint,path:'design_files/source.txt',action:'read',found:true,
      kind:'text',oid,text:'😀x',page:{offset:0,totalCharacters:3,offsetUnit:'utf16-code-units'}})}]},error:null},'child-turn')
  const foreign=structuredClone(source);foreign.item.id='foreign-source';foreign.item.arguments.connection='/foreign'
  f.state.entries['child-turn'].splice(1,0,source,foreign)
  const request={projectId:'project',checkpoint,notBefore:base}
  const result=await f.adapter.readEvidence(f.input,request)
  assert.equal(result.status,'observed');assert.equal(result.reads.length,1)
  assert.equal(result.reads[0].length,3);assert.equal(result.reads[0].oid,oid)
  assert.ok(f.state.calls.some(call=>call.method==='thread/items/read'&&call.params.itemIds.includes('source')))
  await assert.rejects(f.adapter.readEvidence({...f.input,parentRunId:other},request),/lineage|locator/)
  assert.equal((await f.adapter.readEvidence(f.input,{...request,checkpoint:'c'.repeat(40)})).reads.length,0)
})


function longParentFixture() {
  const f = fixture()
  f.context.readinessSince = base + 1000
  // One still-open Host turn can contain hundreds of records predating the
  // service. New positive native proof must not require replaying that prefix.
  f.state.turns[main][0].status = 'inProgress'
  f.state.turns[main][0].completedAt = null
  f.state.turns[main][0].startedAt = (base - 1000) / 1000
  f.state.entries['main-turn'].unshift(...Array.from({length:600},(_,n)=>
    entry('old-'+n,'agentMessage',-900,-800,{text:'Earlier conversation'})))
  return f
}

test('native locator priority keeps exact run and call proof bounded after a path-only long-parent failure', async () => {
  const f = longParentFixture()
  await assert.rejects(f.adapter.resolveRun({ agentPath: '/root/reviewer' }), /native-history-item-bound/)
  const parentPages = () => f.state.calls.filter(c => c.method === 'thread/items/list' && c.params.threadId === main).length
  const before = parentPages(), exact = await f.adapter.resolveRun({ runId: child })
  assert.deepEqual(exact, f.input)
  assert.equal(parentPages(), before, 'exact run resolution uses Host metadata without a parent uniqueness scan')
  const evidenceReuse = { projectId: 'fixture', checkpoint: 'pinned',
    reads: [{ path: 'design_files/access/access.json', oid: 'blob', content: 'Full retained original' }], stats: { hits: 1 } }
  const item = f.state.entries['child-turn'][0].item, full = JSON.parse(item.result.content[0].text)
  full.evidenceReuse = structuredClone(evidenceReuse)
  item.result.content[0].text = JSON.stringify(full)
  const request = { reviewId: 'review-1', notBefore: base + 1000, evidenceReuse }
  assert.equal((await f.adapter.verifyNewChild(exact, request)).available, true)
  assert.equal(parentPages(), before + 1, 'exact review proof still inspects the actual recent launch')
  const call = await f.adapter.resolveRun({ launchCallId: 'spawn' })
  assert.deepEqual(call, exact)
  assert.equal((await f.adapter.verifyNewChild(call, request)).available, true)
  assert.equal(parentPages(), before + 3, 'call resolution and review verification each stop at their exact launch proof')
  assert.equal(f.state.legacyReads, 0)
})

test('native locator priority rejects a shared agent path naming distinct valid children on separate pages', async () => {
  const f = fixture()
  f.state.threads[other] = { ...structuredClone(f.state.threads[child]), id: other, sessionId: other, path: `/unreadable/${other}.jsonl` }
  f.state.turns[other] = [turn('other-turn', 'main-turn')]
  f.state.entries['other-turn'] = f.state.entries['child-turn'].map(e => ({ ...structuredClone(e), turnId: 'other-turn' }))
  f.state.entries['main-turn'].push(...Array.from({ length: 20 }, (_, n) =>
    entry('between-launches-' + n, 'agentMessage', 2000, 2100, { text: 'Current work' })),
  entry('other-spawn', 'subAgentActivity', 1800, 1800, { kind: 'started', agentThreadId: other, agentPath: '/root/reviewer' }))
  await assert.rejects(f.adapter.resolveRun({ agentPath: '/root/reviewer' }), /native-history-launch-unverified/)
  const pages = f.state.calls.filter(c => c.method === 'thread/items/list' && c.params.threadId === main)
  assert.equal(pages.length, 2, 'path-only resolution checks beyond the first matching page')
  assert.equal(f.state.calls.some(c => c.method === 'thread/read' && c.params.threadId !== main), false,
    'an ambiguous path does not choose either child')
  for (const runId of [child, other]) {
    const exact = await f.adapter.resolveRun({ runId })
    assert.equal((await f.adapter.verifyNewChild(exact, { reviewId: 'review-1', notBefore: base + 500 })).available, true)
  }
})

test('native locator priority preserves lineage freshness and structured-original rejection for exact run IDs', async () => {
  const foreign = longParentFixture()
  foreign.state.threads[child].parentThreadId = other
  await assert.rejects(foreign.adapter.resolveRun({ runId: child }), /native-history-lineage-mismatch/)
  const stale = fixture(), old = await stale.adapter.resolveRun({ runId: child })
  await assert.rejects(stale.adapter.verifyNewChild(old, { reviewId: 'review-1', notBefore: base + 2000 }), /native-history-launch-stale/)
  const f = longParentFixture(), exact = await f.adapter.resolveRun({ runId: child })
  const evidenceReuse = { projectId: 'fixture', checkpoint: 'pinned',
    reads: [{ path: 'design_files/access/access.json', oid: 'blob', content: 'Full retained original' }], stats: { hits: 1 } }
  await assert.rejects(f.adapter.verifyNewChild(exact, { reviewId: 'review-1', notBefore: base + 1000, evidenceReuse }), /native-history-review-read-unverified/)
})

test('current native proof in a long open parent turn is found before unrelated historical prefix', async () => {
  const f=longParentFixture()
  const ready=await f.adapter.readReadiness()
  assert.equal(ready.state,'ready')
  let pages=f.state.calls.filter(c=>c.method==='thread/items/list'&&c.params.threadId===main)
  assert.equal(pages.length,1)
  assert.equal(pages[0].params.sortDirection,'desc')
  const input=await f.adapter.resolveRun({launchCallId:'spawn',runId:child})
  assert.equal((await f.adapter.verifyNewChild(input,{reviewId:'review-1',notBefore:base+1000})).available,true)
  pages=f.state.calls.filter(c=>c.method==='thread/items/list'&&c.params.threadId===main)
  assert.equal(pages.length,3,'each fresh proof read visits only the actual recent native page')
  assert.equal(f.state.legacyReads,0)
})

test('recent native proof can cross pages without accepting stale, malformed or foreign proof', async () => {
  const f=longParentFixture()
  f.state.entries['main-turn'].push(...Array.from({length:24},(_,n)=>entry('new-'+n,'agentMessage',3000,3100,{text:'Current work'})))
  assert.equal((await f.adapter.readReadiness()).state,'ready')
  assert.equal(f.state.calls.filter(c=>c.method==='thread/items/list'&&c.params.threadId===main).length,2)
  for(const change of [g=>{g.context.readinessSince=base+2000},
    g=>{g.state.threads[child].parentThreadId=other},
    g=>{g.state.entries['main-turn'].at(-1).item.startedAtMs=base+9999}]) {
    const g=longParentFixture();change(g)
    assert.equal((await g.adapter.readReadiness()).state,'unverified')
  }
  const g=longParentFixture();g.state.entries['child-turn'].shift()
  await assert.rejects(g.adapter.verifyNewChild(g.input,{reviewId:'review-1',notBefore:base+1000}),/review-read-unverified/)
})


test('recent proof never bypasses a cyclic page or incomplete child history', async () => {
  const f=longParentFixture()
  f.state.entries['main-turn'].push(...Array.from({length:20},(_,n)=>entry('later-'+n,'agentMessage',3000,3100)))
  f.state.intercept=(method,p)=>method==='thread/items/list'&&p.threadId===main&&p.cursor==='page:20'
    ? {data:f.state.entries['main-turn'].slice(600,602).reverse(),nextCursor:'page:20'}:undefined
  assert.equal((await f.adapter.readReadiness()).reasonCode,'native-history-page-gap')
  const g=longParentFixture()
  g.state.entries['child-turn'].unshift(...Array.from({length:513},(_,n)=>entry('child-bulk-'+n,'agentMessage',2000,2100,{},'child-turn')))
  await assert.rejects(g.adapter.verifyNewChild(g.input,{reviewId:'review-1',notBefore:base+1000}),/native-history-item-bound/)
})

test('older timestamps in newer appended pages do not hide current positive proof', async () => {
  const f=longParentFixture()
  f.state.entries['main-turn'].push(...Array.from({length:24},(_,n)=>entry('late-old-'+n,'agentMessage',-500,-400)))
  assert.equal((await f.adapter.readReadiness()).state,'ready')
  assert.equal(f.state.calls.filter(c=>c.method==='thread/items/list'&&c.params.threadId===main).length,2)
})


test('cold-start parent item bound permits only the existing fresh bootstrap, never review dispatch', async () => {
  const {codexDesktopBackgroundProtocol}=await import('../src/codex-desktop-background.mjs')
  const f=longParentFixture();f.context.readinessSince=base+10000
  const before=await f.adapter.readReadiness()
  assert.equal(before.state,'unverified')
  assert.equal(before.reasonCode,'native-history-item-bound')
  assert.equal(before.canAttemptReadiness,true)
  const protocol=codexDesktopBackgroundProtocol(before)
  assert.equal(protocol.state,'unverified')
  assert.ok(protocol.bootstrap)
  assert.match(protocol.bootstrap.parentInstructions,/Do not.*repeat.*automatically/)
  assert.match(protocol.bootstrap.prompt,/not a Design review/)
  assert.equal(f.state.calls.some(c=>!['initialize','thread/read','thread/turns/list','thread/items/list'].includes(c.method)),false)
  // A newly observed native witness, rather than an old READY text, can then
  // establish this new service's capability from its recent descending page.
  f.state.threads[child].createdAt=base/1000+11
  f.state.turns[child][0].startedAt=base/1000+11
  f.state.turns[child][0].completedAt=base/1000+14
  f.state.entries['main-turn'].push(entry('fresh-probe','subAgentActivity',11500,11500,{kind:'started',agentThreadId:child}),
    entry('fresh-parent-work','commandExecution',12000,12500,{status:'completed'}))
  const after=await f.adapter.readReadiness()
  assert.equal(after.state,'ready')
  assert.equal(codexDesktopBackgroundProtocol(after).bootstrap,undefined)
  assert.equal(f.state.legacyReads,0)
})

test('paginated status and incomplete full reads cannot establish complete request consumption', async () => {
  for(const mutate of [
    item=>{item.arguments.view='status'},
    item=>{item.arguments.view='unknown'},
    item=>{item.result.content[0].text=JSON.stringify({reviewId:'review-1',view:'status'})},
    ...['prompt','schema','input'].map(field=>item=>{const read=JSON.parse(item.result.content[0].text);delete read[field];item.result.content[0].text=JSON.stringify(read)}),
  ]) {
    const f=fixture();mutate(f.state.entries['child-turn'][0].item)
    await assert.rejects(f.adapter.verifyNewChild(f.input,{reviewId:'review-1',notBefore:base+500}),/review-read-unverified/)
  }
  for(const explicit of [false,true]) {
    const f=fixture(),full=f.state.entries['child-turn'][0]
    if(explicit)full.item.arguments.view='full'
    const status=structuredClone(full);status.item.id='status-read';status.item.arguments.view='status'
    status.item.result.content[0].text=JSON.stringify({reviewId:'review-1',view:'status'})
    f.state.entries['child-turn'].splice(1,0,status)
    assert.equal((await f.adapter.verifyNewChild(f.input,{reviewId:'review-1',notBefore:base+500})).available,true)
  }
})

test('unreadable review receipts are unverified and do not poison a later complete read',async()=>{
  const badPayloads=[JSON.stringify({content:[{type:'text',text:'{"prompt":"...24263 chars truncated..."}'}]}),JSON.stringify({content:[{type:'text',text:fixture().state.entries['child-turn'][0].item.result.content[0].text}]}),'{"reviewId":',JSON.stringify({note:'tool result unavailable'}),JSON.stringify({prompt:'incomplete identity',schema:{type:'object'},input:{pins:[{source:'design-worktree',revision:'fixture'}]}})]
  for(const payload of badPayloads){
    const f=fixture();f.state.entries['child-turn'][0].item.result.content[0].text=payload
    await assert.rejects(f.adapter.verifyNewChild(f.input,{reviewId:'review-1',notBefore:base+500}),/native-history-review-read-unverified/)
    const valid=fixture().state.entries['child-turn'][0]
    valid.item.id='later-complete-read'
    f.state.entries['child-turn'].splice(1,0,valid)
    assert.equal((await f.adapter.verifyNewChild(f.input,{reviewId:'review-1',notBefore:base+500})).available,true)
  }
  const missing=fixture();delete missing.state.entries['child-turn'][0].item.arguments.reviewId
  await assert.rejects(missing.adapter.verifyNewChild(missing.input,{reviewId:'review-1',notBefore:base+500}),/native-history-review-read-unverified/)
})

test('incomplete receipts cannot hide a genuinely different review assignment or response',async()=>{
  for(const where of ['arguments','response']){
    const f=fixture(),valid=structuredClone(f.state.entries['child-turn'][0])
    f.state.entries['child-turn'][0].item.result.content[0].text=JSON.stringify({content:[{type:'text',text:'truncated'}]})
    valid.item.id='actual-conflict'
    if(where==='arguments')valid.item.arguments.reviewId='different-review'
    else valid.item.result.content[0].text=JSON.stringify({...JSON.parse(valid.item.result.content[0].text),reviewId:'different-review'})
    f.state.entries['child-turn'].splice(1,0,valid)
    await assert.rejects(f.adapter.verifyNewChild(f.input,{reviewId:'review-1',notBefore:base+500}),/native-history-review-conflict/)
  }
})
