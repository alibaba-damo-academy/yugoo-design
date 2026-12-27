import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readCodexDesktopEvents } from '../src/codex-desktop-background.mjs'
import { createNativeBackgroundAdapter } from '../src/native-background-adapter.mjs'

const parent = '10000000-0000-4000-8000-000000000001'
const child = '10000000-0000-4000-8000-000000000002'
const other = '10000000-0000-4000-8000-000000000003'
const base = Date.parse('2026-10-24T00:00:00Z')
const event = (second, payload) => ({ timestamp: new Date(base + second * 1000).toISOString(),
  type: 'event_msg', payload })
const item = (second, value) => event(second, { type: 'item_completed', item: value,
  started_at_ms: base + second * 1000 - 500, completed_at_ms: base + second * 1000 })
const text = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n'

async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'codex-desktop-background-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const mainTranscriptPath = join(root, 'rollout-' + parent + '.jsonl')
  const transcriptPath = join(root, 'rollout-' + child + '.jsonl')
  const header = (id, source) => ({ type: 'session_meta', payload: { id, cwd: root,
    timestamp: new Date(base + (source ? 500 : 0)).toISOString(), ...(source ? { source } : {}) } })
  const main = [header(parent), item(1, { type: 'SubAgentActivity', kind: 'started',
    id: 'call-native', agent_path: '/root/reviewer', agent_thread_id: child })]
  const childRows = [header(child, { subagent: { thread_spawn: { parent_thread_id: options.parent ?? parent } } }),
    event(2, { type: 'task_started', turn_id: 'child-turn' })]
  childRows[0].payload.multi_agent_version = 'v2'
  if (options.cwd) childRows[0].payload.cwd = options.cwd
  await writeFile(mainTranscriptPath, text(main))
  await writeFile(transcriptPath, text(childRows))
  return { context: { sessionId: parent, projectRoot: root, mainTranscriptPath, readinessSince: base },
    input: { runId: child, parentRunId: parent, transcriptPath }, main, root }
}

function adapter(f) {
  return createNativeBackgroundAdapter({ ...f.context, host: 'codex', codexDesktop: true,
    codexHistory: { read() { throw Error('Unexpected paginated history access') } } })
}

test('Desktop resolves one real local reviewer before any child output, consumption or unrelated main work', async t => {
  const f = await fixture(t)
  const api = adapter(f)
  assert.equal(api.readReadiness, undefined)
  for (const input of [{ runId: child }, { agentPath: '/root/reviewer' }, { launchCallId: 'call-native' }]) {
    assert.deepEqual(await api.resolveReviewer(input, base + 500), { nativeRun: f.input })
  }
  const observed = await api.createObserver({ ...f.context, path: f.input.transcriptPath, threadId: child, parentRunId: parent }).read()
  assert.equal(observed.available, true)
  assert.equal(observed.recordedStatus, 'running')
})

test('foreign parent, cwd, time and ambiguity failures cannot change history authority', async t => {
  const f = await fixture(t)
  await assert.rejects(adapter(f).resolveReviewer({ ...f.input, parentRunId: other }, base), /bound main/)
  await assert.rejects(adapter(f).resolveReviewer(f.input, base + 501), /outside this request boundary/)
  const moved = await fixture(t, { cwd: '/other' })
  assert.deepEqual((await adapter(moved).resolveReviewer(moved.input, base)).nativeRun, moved.input)
  moved.main[0].payload.cwd = '/foreign'
  await writeFile(moved.context.mainTranscriptPath, text(moved.main))
  await assert.rejects(adapter(moved).resolveReviewer(moved.input, base), /cwd mismatch/)
  for (const options of [{ parent: other }, { cwd: 'relative' }]) {
    const bad = await fixture(t, options)
    await assert.rejects(adapter(bad).resolveReviewer(bad.input, base), /parent|cwd|directory|identity|project/i)
  }
  const main = f.context.mainTranscriptPath
  const incomplete = structuredClone(f.main[1])
  delete incomplete.payload.started_at_ms
  await writeFile(main, text([...f.main, incomplete]))
  assert.deepEqual((await adapter(f).resolveReviewer({ runId: child }, base)).nativeRun, f.input)
  await writeFile(main, text([...f.main, item(2, { ...f.main[1].payload.item, id: 'call-2', agent_thread_id: other })]))
  await assert.rejects(adapter(f).resolveReviewer({ agentPath: '/root/reviewer' }, base), /ambiguous/)
  assert.deepEqual((await adapter(f).resolveReviewer({ runId: child }, base)).nativeRun, f.input)
  f.main[1].payload.started_at_ms = base + 1001
  await writeFile(main, text(f.main))
  await assert.rejects(adapter(f).resolveReviewer(f.input, base), /foreign or ambiguous/)
  await writeFile(main, text([...f.main, event(3, { thread_id: other })]))
  await assert.rejects(adapter(f).resolveReviewer(f.input, base), /another conversation/)
  const alias = join(f.root, 'alias.jsonl')
  await symlink(main, alias)
  await assert.rejects(readCodexDesktopEvents(alias, f.context), /ELOOP/)
})

const bulkOutput = (type = 'custom_tool_call_output') => ({ type: 'response_item', payload: {
  type, call_id: 'native-bulk-output', output: [{ type: 'image', data: 'x'.repeat(3138000) }],
} })

test('bulk output and compacted summaries never provide launches or obscure a real one', async t => {
  const f = await fixture(t)
  for (const type of ['custom_tool_call_output', 'function_call_output']) {
    await writeFile(f.context.mainTranscriptPath, text([...f.main, bulkOutput(type)]))
    const rows = await readCodexDesktopEvents(f.context.mainTranscriptPath, f.context)
    assert.equal(rows.at(-1).type, 'native_transport_output')
    assert.equal((await adapter(f).resolveReviewer({ runId: child }, base)).nativeRun.runId, child)
  }
  await writeFile(f.context.mainTranscriptPath, text([...f.main, { type: 'compacted', payload: { text: 'x'.repeat(1100000) } }]))
  assert.equal((await readCodexDesktopEvents(f.context.mainTranscriptPath, f.context)).length, 2)
})

test('assignment-bearing, foreign, malformed and unknown large shapes remain refused', async t => {
  for (const change of [
    row => { row.payload.role = 'user' }, row => { row.payload.content = [{ text: 'Bound review: review-exact;' }] },
    row => { row.payload.item = { type: 'McpToolCall', tool: 'design_read_review' } },
    row => { row.payload.thread_id = other }, row => { row.payload.call_id = '' },
    row => { row.payload.call_id = 'x'.repeat(257) }, row => { row.payload.type = 'unknown_output' },
    row => { row.payload.call_id = 'native\toutput' }, row => { row.payload.call_id = 'native\u007foutput' },
    row => { row.payload.result = {} }, row => { row.payload.started_at_ms = base },
    row => { row.payload.unrecognized_metadata = true },
    row => { row.payload.output = { unrecognized: 'x'.repeat(3138000) } },
    row => { row.type = 'event_msg'; row.payload.thread_id = other },
  ]) {
    const f = await fixture(t), row = bulkOutput(); change(row)
    await writeFile(f.context.mainTranscriptPath, text([...f.main, row]))
    await assert.rejects(readCodexDesktopEvents(f.context.mainTranscriptPath, f.context))
  }
  const f = await fixture(t)
  await writeFile(f.context.mainTranscriptPath, text(f.main) + JSON.stringify(bulkOutput()).slice(0, -1) + '\n')
  await assert.rejects(readCodexDesktopEvents(f.context.mainTranscriptPath, f.context))
})

test('one-MiB proof boundary is byte-exact and a huge native cwd context is not exempted', async t => {
  const f = await fixture(t)
  const row = { ...item(3, { type: 'McpToolCall', id: 'large-proof' }), padding: '' }
  row.padding = 'x'.repeat(1048576 - Buffer.byteLength(JSON.stringify(row)))
  assert.equal(Buffer.byteLength(JSON.stringify(row)),1048576)
  await writeFile(f.context.mainTranscriptPath, text([...f.main, row]))
  assert.ok((await readCodexDesktopEvents(f.context.mainTranscriptPath, f.context)).length)
  row.padding += 'x'; await writeFile(f.context.mainTranscriptPath, text([...f.main, row]))
  await assert.rejects(readCodexDesktopEvents(f.context.mainTranscriptPath, f.context))
  await writeFile(f.context.mainTranscriptPath, text([...f.main,
    { type: 'turn_context', payload: { turn_id: 'current-turn', cwd: f.root, padding: 'x'.repeat(1066308) } }]))
  await assert.rejects(readCodexDesktopEvents(f.context.mainTranscriptPath, f.context))
})

test('official lookup cannot substitute a different UUID after local launch resolution', async t => {
  const f = await fixture(t)
  await rm(f.input.transcriptPath)
  const calls = []
  const api = createNativeBackgroundAdapter({ ...f.context, host: 'codex', codexDesktop: true,
    codexHistory: { read: operation => operation({
      main: { id: parent, historyMode: 'paginated' }, now: base + 4000,
      turns: async () => [{ id: 'main', rootTurnId: null, startedAt: base / 1000, status: 'inProgress' }],
      async *itemPages() {
        yield [{ turnId: 'main', startedAtMs: base + 500, completedAtMs: base + 1000,
          item: { id: 'different', type: 'subAgentActivity', kind: 'started', agentPath: '/root/reviewer', agentThreadId: other } }]
      },
      thread: async id => { calls.push(id) },
    }) } })
  await assert.rejects(api.resolveReviewer({ agentPath: '/root/reviewer' }, base), /launch-unverified/)
  assert.deepEqual(calls, [])
})
