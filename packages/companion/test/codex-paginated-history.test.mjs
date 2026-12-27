import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsPromises, { open as nativeOpen, readFile as nativeReadFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { createNativeBackgroundAdapter } from '../src/native-background-adapter.mjs'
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
    entry('final', 'agentMessage', 3500, 4000, { text: 'Done' }, 'child-turn')] }, calls: [], closeCount: 0 }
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
        throw Error('Unexpected native mutation: ' + method)
      } }
  }
  const reader = createCodexHistoryReader({ sessionId: main, projectRoot: '/native', connect })
  const context = { sessionId: main, projectRoot: '/native', readinessSince: base, codexHistory: reader }
  const adapter = createCodexHistoryBackgroundAdapter(context)
  return { state, reader, adapter, context, input: { runId: child, parentRunId: main, transcriptPath: state.threads[child].path } }
}

test('official fallback only reads the actual launch and first child turn, never hydrates MCP output', async () => {
  for (const mainTranscriptPath of [undefined, '/missing/native.jsonl']) {
    const f = fixture()
    const api = createNativeBackgroundAdapter({ ...f.context, mainTranscriptPath, host: 'codex', codexDesktop: true })
    assert.equal(f.state.calls.length, 0)
    f.state.entries['main-turn'].pop()
    f.state.entries['child-turn'] = []
    f.state.turns[child][0].status = 'inProgress'
    f.state.turns[child][0].completedAt = null
    const bound = await api.resolveReviewer({ runId: child }, base + 1500)
    assert.deepEqual(bound, { nativeRun: f.input, nativeHistory: 'paginated' })
    assert.equal(f.state.calls.filter(c => c.method === 'thread/turns/list' && c.params.threadId === child).length, 1)
    assert.equal(f.state.calls.some(c => c.method === 'thread/items/list' && c.params.threadId === child), false)
    assert.equal(f.state.calls.some(c => c.method === 'thread/items/read'), false)
    assert.equal(f.state.closeCount, 1)
    const observer = api.createObserver({ nativeHistory: bound.nativeHistory, threadId: child, parentRunId: main })
    assert.equal((await observer.read()).recordedStatus, 'running')
  }
})

test('binding rejects stale, missing, conflicting or foreign launch locators', async () => {
  const f = fixture()
  for (const input of [{}, { runId: other }, { runId: child, launchCallId: 'other' }, { runId: child, parentRunId: other }]) {
    await assert.rejects(f.adapter.resolveRun(input, base), /launch-unverified|lineage-mismatch/)
  }
  await assert.rejects(f.adapter.resolveRun(f.input, base + 1501), /launch-unverified/)
  f.state.threads[child].createdAt = base / 1000 - 2
  await assert.rejects(f.adapter.resolveRun(f.input, base), /launch-stale/)
})

test('paginated launch and child share the root of the actual spawning turn', async () => {
  const f = fixture()
  f.state.turns[main][0].rootTurnId = 'shared-root'
  f.state.turns[child][0].rootTurnId = 'shared-root'
  assert.deepEqual(await f.adapter.resolveRun({ launchCallId: 'spawn' }, base), f.input)
  f.state.turns[child][0].rootTurnId = 'main-turn'
  await assert.rejects(f.adapter.resolveRun({ launchCallId: 'spawn' }, base), /native-history-launch-stale/)
})

test('missing or empty root metadata cannot establish a shared root', async () => {
  for (const root of [undefined, '']) {
    const f = fixture()
    f.state.turns[main][0].rootTurnId = root
    f.state.turns[child][0].rootTurnId = root
    await assert.rejects(f.adapter.resolveRun({ launchCallId: 'spawn' }, base), /native-history-launch-stale/)
  }
})

test('origin/cwd/source pins and exact parent lineage fail closed with specific diagnostics', async () => {
  for (const mutate of [s => { s.threads[main].cwd = '/foreign' }, s => { s.threads[child].parentThreadId = other },
    s => { s.threads[child].source.subAgent.thread_spawn.parent_thread_id = other }, s => { s.turns[child][0].rootTurnId = 'other-turn' }]) {
    const f = fixture(); mutate(f.state)
    await assert.rejects(f.adapter.resolveRun(f.input, base), /native-history-/)
  }
  const f = fixture()
  await f.adapter.resolveRun(f.input, base)
  f.state.threads[main].originator = 'other'
  await assert.rejects(f.adapter.resolveRun(f.input, base), /native-history-origin-changed/)
})

test('a conflicting launch clock reports the failed field without exposing native content', async () => {
  const f = fixture()
  const item = f.state.entries['main-turn'][0].item
  item.id = 'private-call-reference'
  item.startedAtMs++
  await assert.rejects(f.adapter.resolveRun(f.input, base), error => {
    assert.equal(error.timeDiagnostic.check, 'item-start-mismatch')
    assert.doesNotMatch(JSON.stringify(error.timeDiagnostic), /private-call-reference|reviewer/)
    return true
  })
})

test('new locator must come from Host, cannot be null/parent/caller-synthesized', async () => {
  for (const path of [null, 'relative', `/unreadable/${main}.jsonl`]) {
    const f = fixture(); f.state.threads[child].path = path
    await assert.rejects(f.adapter.resolveRun({ runId: child }, base), /native-history-locator-unavailable/)
  }
  const f = fixture()
  await assert.rejects(f.adapter.resolveRun({ runId: child, transcriptPath: '/made-up.jsonl' }, base), /native-history-locator-mismatch/)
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
    await assert.rejects(f.adapter.resolveRun(f.input, base), error => error.code === c.code)
  }
})

test('both native spawn representations resolve their actual call ID without duplicating a child', async () => {
  const f = fixture()
  f.state.entries['main-turn'].push(entry('spawn-tool', 'collabAgentToolCall', 1450, 1550,
    { tool: 'spawnAgent', status: 'completed', senderThreadId: main, receiverThreadIds: [child] }))
  assert.equal((await f.adapter.resolveRun({ launchCallId: 'spawn-tool' }, base)).runId, child)
  assert.equal((await f.adapter.resolveRun({ launchCallId: 'spawn' }, base)).runId, child)
})

test('active identity pins keep observers honest and retire when the run ends', async () => {
  const f = fixture()
  await f.adapter.resolveRun(f.input, base)
  f.adapter.retainActiveRuns(new Set([child]))
  f.state.threads[child].cliVersion = 'changed-active-origin'
  const observer = () => f.adapter.createObserver({ threadId: child, parentRunId: main }).read()
  assert.equal((await observer()).error, 'native-history-origin-changed')
  f.adapter.retainActiveRuns(new Set())
  assert.equal((await observer()).available, true)
})

test('paginated resolution and observation perform zero native-file reads', async t => {
  const opened = t.mock.method(fsPromises, 'open', () => { throw Error('Unexpected filesystem open') })
  const read = t.mock.method(fsPromises, 'readFile', () => { throw Error('Unexpected filesystem read') })
  syncBuiltinESMExports()
  assert.equal(nativeOpen, fsPromises.open); assert.equal(nativeReadFile, fsPromises.readFile)
  try {
    const f = fixture(), input = await f.adapter.resolveRun({ runId: child }, base)
    await f.adapter.createObserver({ threadId: child, parentRunId: main, path: input.transcriptPath }).read()
    assert.equal(opened.mock.callCount(), 0); assert.equal(read.mock.callCount(), 0)
  } finally { t.mock.restoreAll(); syncBuiltinESMExports() }
})

test('observer bursts share one read with a one-second presentation cache', async t => {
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
  now += 1001
  assert.equal((await observer.read()).recordedStatus, 'completed'); assert.equal(f.state.closeCount, 2)
})

test('item and turn scan limits are explicit failures rather than silently dropping evidence', async () => {
  const f = fixture()
  f.state.entries['main-turn'] = Array.from({ length: 513 }, (_, n) => entry('bulk-' + n, 'commandExecution', 2000, 2100))
  await assert.rejects(f.adapter.resolveRun(f.input, base), /native-history-item-bound/)
  const g = fixture()
  g.state.intercept = method => method === 'thread/turns/list'
    ? { data: [turn('repeated')], nextCursor: 'same' } : undefined
  await assert.rejects(g.adapter.resolveRun(g.input, base), /native-history-page-gap/)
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
test('only a path-only lookup requires checking the whole bounded parent history', async () => {
  const f = longParentFixture()
  await assert.rejects(f.adapter.resolveRun({ agentPath: '/root/reviewer' }, base), /native-history-item-bound/)
  f.state.calls.length = 0
  for (const input of [{ runId: child }, { launchCallId: 'spawn' }]) {
    assert.deepEqual(await f.adapter.resolveRun(input, base), f.input)
  }
  assert.equal(f.state.calls.filter(c => c.method === 'thread/items/list' && c.params.threadId === main).length, 2)
})

test('native locator priority rejects a shared agent path naming distinct valid children on separate pages', async () => {
  const f = fixture()
  f.state.threads[other] = { ...structuredClone(f.state.threads[child]), id: other, sessionId: other, path: `/unreadable/${other}.jsonl` }
  f.state.turns[other] = [turn('other-turn', 'main-turn')]
  f.state.entries['other-turn'] = f.state.entries['child-turn'].map(e => ({ ...structuredClone(e), turnId: 'other-turn' }))
  f.state.entries['main-turn'].push(...Array.from({ length: 20 }, (_, n) =>
    entry('between-launches-' + n, 'agentMessage', 2000, 2100, { text: 'Current work' })),
  entry('other-spawn', 'subAgentActivity', 1800, 1800, { kind: 'started', agentThreadId: other, agentPath: '/root/reviewer' }))
  await assert.rejects(f.adapter.resolveRun({ agentPath: '/root/reviewer' }, base), /native-history-launch-unverified/)
  const pages = f.state.calls.filter(c => c.method === 'thread/items/list' && c.params.threadId === main)
  assert.equal(pages.length, 2, 'path-only resolution checks beyond the first matching page')
  assert.equal(f.state.calls.some(c => c.method === 'thread/read' && c.params.threadId !== main), false,
    'an ambiguous path does not choose either child')
  for (const runId of [child, other]) {
    assert.equal((await f.adapter.resolveRun({ runId }, base)).runId, runId)
  }
})

test('pre-marker bindings recover failed/interrupted activity only for a missing exact local file', async t => {
  const root = await fsPromises.mkdtemp(join(tmpdir(), 'desktop-observer-'))
  t.after(() => fsPromises.rm(root, { recursive: true, force: true }))
  const path = join(root, 'child.jsonl')
  const pending = fixture()
  const mainTranscriptPath = join(root, 'initializing.jsonl')
  await fsPromises.writeFile(mainTranscriptPath, '')
  const initializing = createNativeBackgroundAdapter({ ...pending.context, host: 'codex', codexDesktop: true, mainTranscriptPath })
  assert.deepEqual((await initializing.resolveReviewer({ runId: child }, base)).nativeRun, pending.input)
  for (const status of ['failed', 'interrupted']) {
    const f = fixture()
    const api = createNativeBackgroundAdapter({ ...f.context, host: 'codex', codexDesktop: true })
    f.state.turns[child][0].status = status
    const observer = api.createObserver({ threadId: child, parentRunId: main, path, projectRoot: root })
    assert.equal((await observer.read()).recordedStatus, status)
    assert.equal(f.state.calls.some(c => c.method === 'thread/items/list' && c.params.threadId === main), false)
    const calls = f.state.calls.length
    await fsPromises.writeFile(path, JSON.stringify({ type: 'session_meta', payload: { id: other, cwd: root } }) + '\n')
    assert.equal((await observer.read()).available, false)
    assert.equal(f.state.calls.length, calls)
    await fsPromises.rm(path)
  }
})
