import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdir, open, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, threadId } from './fixture.mjs'
import { startCompanion } from '../src/server.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { createNativeRuns } from '../src/native-runs.mjs'
import { nativeScope } from '../src/native-identity.mjs'
import { createCodexTranscript } from '../src/codex-transcript.mjs'
import { transcriptAnchor } from '../src/conversation-start.mjs'
import { createClaudeStyleTranscript, createQoderTranscript, verifyQoderChild } from '../src/qoder-transcript.mjs'
import { createDesignMcp } from '../src/mcp.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
const producer = '00000000-0000-4000-8000-000000000002'
let clock = 0
const event = (type, item) => JSON.stringify({ type: 'event_msg', timestamp: new Date(1700000000000 + ++clock).toISOString(), payload: { type, ...(item ? { item } : {}) } }) + '\n'
const message = text => event('item_completed', { type: 'AgentMessage', id: text, content: [{ type: 'text', text }] })
const focus = id => ({ artifactKind: 'direction', artifactId: `R-001/${id}`, artifactFile: `research/R-001/${id}.md` })

test('main focus maps MCP snake fields, shows only target segments and ends association at settlement', async () => {
  const f = await fixture({ withTranscript: true, researchMode: 'main' })
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const server = createDesignMcp(), client = new Client({ name: 'focus-test', version: '1' })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(st); await client.connect(ct)
    await appendFile(f.options.transcriptPath, event('task_started') + message('before-focus'))
    const main = await call('beginMainBundle', { skill: 'research' })
    const args = { connection: f.server.connectionPath, invocationId: main.invocationId,
      artifact_kind: 'direction', artifact_id: 'R-001/A', artifact_file: 'research/R-001/A.md' }
    const absolute = join(f.options.projectRoot, 'design_files', args.artifact_file)
    const rejected = await client.callTool({ name: 'design_focus_artifact', arguments: { ...args, artifact_file: absolute } })
    assert.equal(rejected.isError, true)
    assert.match(rejected.content[0].text, /relative to design_files\/.*research\//)
    const response = await client.callTool({ name: 'design_focus_artifact', arguments: args })
    assert.ok(!response.isError, JSON.stringify(response))
    assert.equal(JSON.parse(response.content[0].text).artifact_id, args.artifact_id)
    await appendFile(f.options.transcriptPath, message('A-one'))
    await call('focusArtifact', { invocationId: main.invocationId, ...focus('B') })
    await appendFile(f.options.transcriptPath, message('B-only'))
    await call('focusArtifact', { invocationId: main.invocationId, ...focus('A') })
    await call('focusArtifact', { invocationId: main.invocationId, ...focus('A') })
    await appendFile(f.options.transcriptPath, message('A-two'))
    const read = id => call('readExecutionLog', { runId: threadId, invocationId: main.invocationId, artifactId: `R-001/${id}` })
    assert.deepEqual((await read('A')).entries.map(row => row.message), ['A-one', 'A-two'])
    assert.equal((await read('A')).association.segments.length, 2, 'idempotent focus does not split a segment')
    assert.deepEqual((await read('B')).entries.map(row => row.message), ['B-only'])
    let workspace = await call('readWorkspace')
    assert.equal(workspace.executionAttempts.length, 0, 'main is never forged into a Producer attempt')
    assert.equal(workspace.artifactActivities.find(item => item.active).artifactId, 'R-001/A')
    assert.equal(workspace.artifactActivities.find(item => item.active).runId, threadId)
    assert.equal(workspace.artifactActivities.find(item => item.active).nativeStatus, 'running')
    for (const params of [{ runId: threadId, invocationId: main.invocationId, ...focus('C') },
      { invocationId: main.invocationId, ...focus('C'), artifactFile: 'research/../other.md' },
      { invocationId: main.invocationId, ...focus('C'), artifactFile: 'research/research.json' },
      { invocationId: main.invocationId, ...focus('A'), artifactFile: 'research/other.md' },
      { invocationId: main.invocationId, ...focus('C'), artifactFile: focus('A').artifactFile }]) await assert.rejects(call('focusArtifact', params))
    await appendFile(f.options.transcriptPath, event('error'))
    assert.equal((await call('readWorkspace')).artifactActivities.find(item => item.active).nativeStatus, 'unknown')
    await call('finishMainBundle', { invocationId: main.invocationId, outcome: 'cancelled' })
    await appendFile(f.options.transcriptPath, message('later-unrelated'))
    assert.deepEqual((await read('A')).entries.map(row => row.message), ['A-one', 'A-two'])
    workspace = await call('readWorkspace')
    assert.ok(workspace.artifactActivities.every(item => !item.active))
    await assert.rejects(call('focusArtifact', { invocationId: main.invocationId, ...focus('C') }), /settled/)
    const observer = createCodexTranscript({ path: f.options.transcriptPath, threadId, projectRoot: f.options.projectRoot })
    const reloaded = await createNativeRuns({ project: f.server.project, stateRoot: f.options.stateRoot, threadId, readMainTranscript: () => observer.read() })
    assert.deepEqual((await reloaded.readExecutionLog({ invocationId: main.invocationId, artifactId: 'R-001/A' })).entries.map(row => row.message), ['A-one', 'A-two'])
    await writeFile(f.options.transcriptPath, '{invalid\n')
    assert.equal((await read('A')).found, false)
    assert.equal((await call('readWorkspace')).artifactActivities[0].nativeStatus, 'unknown')
    assert.equal(f.messages.length, 0)
  } finally { await client.close(); await server.close(); await f.close() }
})

test('verified Producer retains immutable root identity; focus never fabricates an attempt or a file', async () => {
  const f = await fixture()
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  try {
    const path = join(f.root, 'producer.jsonl')
    const meta = JSON.stringify({ type: 'session_meta', payload: { id: producer, cwd: f.options.projectRoot,
      source: { subagent: { thread_spawn: { parent_thread_id: threadId } } } } }) + '\n'
    await writeFile(path, meta + event('task_started') + message('root-history'))
    const registration = { runId: producer, parentRunId: threadId, transcriptPath: path, role: 'producer', skill: 'research', artifactId: 'research' }
    await call('registerNativeRun', registration)
    await call('focusArtifact', { runId: producer, ...focus('A') })
    await appendFile(path, message('target-only'))
    await call('registerNativeRun', registration)
    let workspace = await call('readWorkspace')
    assert.equal(workspace.executionAttempts.length, 1)
    assert.equal(workspace.executionAttempts[0].artifactId, 'research')
    assert.equal(workspace.executionAttempts[0].runId, producer)
    assert.equal(workspace.artifactFiles[focus('A').artifactFile], undefined)
    assert.equal(workspace.artifactActivities[0].executor, 'producer')
    assert.deepEqual((await call('readExecutionLog', { runId: producer, artifactId: 'R-001/A' })).entries.map(row => row.message), ['target-only'])
    assert.deepEqual((await call('readExecutionLog', { runId: producer })).entries.map(row => row.message), ['root-history', 'target-only'], 'existing root log remains unfiltered')
    await assert.rejects(call('focusArtifact', { runId: threadId, ...focus('B') }), /Unknown native run/)
    await assert.rejects(call('focusArtifact', { runId: producer, ...focus('B'), artifactFile: 'role_permissions/B.md' }), /Bundle/)
    await appendFile(path, event('task_complete'))
    await assert.rejects(call('focusArtifact', { runId: producer, ...focus('B') }), /ended/)
    const readOnly = { ...f.server.project, requireWritable: async () => { throw Error('read-only fixture') } }
    const runs = await createNativeRuns({ project: readOnly, stateRoot: f.options.stateRoot, threadId })
    await assert.rejects(runs.focusArtifact({ runId: producer, ...focus('B') }), /read-only/)
    workspace = await call('readWorkspace')
    assert.equal(workspace.artifactActivities.length, 1)
    assert.equal(f.messages.length, 0)
  } finally { await f.close() }
})

test('bounded transcript eviction keeps absolute target sequences; a replaced log cannot reuse the old boundary', async () => {
  const f = await fixture({ withTranscript: true, researchMode: 'main' })
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  try {
    await appendFile(f.options.transcriptPath, event('task_started') + message('unrelated-before'))
    const main = await call('beginMainBundle', { skill: 'research' })
    await call('focusArtifact', { invocationId: main.invocationId, ...focus('A') })
    await appendFile(f.options.transcriptPath, Array.from({ length: 220 }, (_, index) => message(`A-${index}`)).join(''))
    let result = await call('readExecutionLog', { invocationId: main.invocationId, artifactId: 'R-001/A' })
    assert.equal(result.found, true)
    assert.equal(result.association.truncated, true)
    assert.equal(result.entries[0].seq, 22)
    assert.equal(result.entries[0].message, 'A-20')
    await call('focusArtifact', { invocationId: main.invocationId, ...focus('B') })
    await appendFile(f.options.transcriptPath, message('B-after-eviction'))
    result = await call('readExecutionLog', { invocationId: main.invocationId, artifactId: 'R-001/B' })
    assert.deepEqual(result.entries.map(row => row.message), ['B-after-eviction'])
    assert.equal(result.entries[0].seq, 222)
    const meta = JSON.stringify({ type: 'session_meta', payload: { id: threadId, cwd: f.options.projectRoot } }) + '\n'
    await writeFile(f.options.transcriptPath, meta + event('task_started') + message('replacement'))
    result = await call('readExecutionLog', { invocationId: main.invocationId, artifactId: 'R-001/B' })
    assert.equal(result.found, false)
    assert.deepEqual(result.entries, [])
    assert.equal((await call('readWorkspace')).artifactActivities.find(item => item.active).nativeStatus, 'unknown')
    await assert.rejects(call('focusArtifact', { invocationId: main.invocationId, ...focus('C') }), /cursor changed|transcript is unavailable/)
  } finally { await f.close() }
})

test('same-length and longer native replacement cannot establish a new target from an old focus boundary', async () => {
  const f = await fixture({ researchMode: 'main' })
  const transcript = { available: true, threadId, recordedStatus: 'running', omitted: 0,
    rows: [{ id: 'original', timestamp: '2026-10-05T10:00:00Z', role: 'assistant', text: 'original' }] }
  try {
    const runs = await createNativeRuns({ project: f.server.project, stateRoot: f.options.stateRoot, threadId,
      readMainTranscript: async () => structuredClone(transcript) })
    const main = await runs.beginMainBundle({ skill: 'research' })
    await runs.focusArtifact({ invocationId: main.invocationId, ...focus('A') })
    for (const count of [1, 3]) {
      transcript.rows = Array.from({ length: count }, (_, index) => ({ id: `replacement-${index}`,
        timestamp: '2026-10-05T11:00:00Z', role: 'assistant', text: 'unrelated' }))
      await assert.rejects(runs.focusArtifact({ invocationId: main.invocationId, ...focus('B') }), /cursor changed/)
      assert.equal((await runs.readExecutionLog({ invocationId: main.invocationId, artifactId: 'R-001/A' })).found, false)
      await assert.rejects(runs.readExecutionLog({ invocationId: main.invocationId, artifactId: 'R-001/B' }), /no focus association/)
      assert.equal(runs.getMainInvocation(main.invocationId).artifactFocusSegments.length, 1)
    }
  } finally { await f.close() }
})

test('Qoder compact_boundary lets the same invocation focus the next artifact without reusing its old log', async () => {
  const f = await fixture({ bundleNames: ['research'], researchMode: 'main', withTranscript: true, serverOptions: { host: 'qoder' } })
  try {
    const { transcriptPath: path, projectRoot, stateRoot } = f.options
    const reopen = () => {
      const reader = createQoderTranscript({ path, sessionId: threadId, projectRoot })
      return createNativeRuns({ host: 'qoder', project: f.server.project, stateRoot, threadId, readMainTranscript: reader.read })
    }
    let runs
    const call = (method, params = {}) => runs ? runs[method](params) : callCompanion(f.server.connectionPath, { method, params })
    const { invocationId } = await call('beginMainBundle', { skill: 'research' })
    const select = id => call('focusArtifact', { invocationId, ...focus(id) })
    const read = id => call('readExecutionLog', { invocationId, artifactId: focus(id).artifactId })
    const line = event => JSON.stringify({ sessionId: threadId, cwd: projectRoot, timestamp: new Date(1700000000000 + ++clock).toISOString(), ...event }) + '\n'
    const messages = (parentUuid, prefix, count) => Array.from({ length: count }, (_, i) => line({
      type: 'assistant', uuid: prefix + i, parentUuid: i ? prefix + (i - 1) : parentUuid, message: { content: prefix + i },
    })).join('')
    const boundary = (uuid, logicalParentUuid) => line({ type: 'system', subtype: 'compact_boundary', uuid, parentUuid: null, logicalParentUuid })
      + line({ type: 'user', uuid: uuid + '-summary', parentUuid: uuid, isCompactSummary: true, message: { content: 'Context summary' } })
    await appendFile(path, messages(null, 'before-', 54))
    await select('A')
    await appendFile(path, messages('before-53', 'A-', 2))
    assert.deepEqual((await read('A')).entries.map(row => row.seq), [55, 56])
    // A real boundary on another branch cannot validate the stored anchor.
    await appendFile(path, messages(null, 'other-', 56) + boundary('other-cut', 'other-55') + messages('other-cut-summary', 'other-summary-', 6))
    await assert.rejects(select('B'), /cursor changed/)
    await appendFile(path, line({ type: 'active-leaf', leafUuid: 'A-1' }) + boundary('unverified-cut'))
    await assert.rejects(select('B'), /cursor changed/)
    // The verified parent may differ from the latest physical record.
    await appendFile(path, boundary('compact-1', 'A-1') + messages('compact-1-summary', 'summary-', 6))
    assert.equal((await read('A')).found, false)
    await select('B')
    await appendFile(path, messages('summary-5', 'B-', 7))
    await select('B')
    const result = await read('B')
    assert.deepEqual(result.entries.map(row => row.message), Array.from({ length: 7 }, (_, i) => 'B-' + i))
    assert.deepEqual(result.association.segments, [{ startSeq: 64 }])
    assert.deepEqual((await read('A')).association.segments, [{ startSeq: 55, endSeq: 56 }])
    const activities = (await call('readWorkspace', { includeConversation: false })).artifactActivities
    assert.deepEqual(activities.map(row => [row.artifactId, row.active, row.available, row.nativeStatus]), [
      [focus('A').artifactId, false, false, 'unknown'], [focus('B').artifactId, true, true, 'running'],
    ])
    runs = await reopen()
    assert.deepEqual(await read('B'), result)
    assert.equal((await read('A')).found, false)
    await assert.rejects(runs.focusArtifact({ invocationId, ...focus('A'), artifactFile: 'research/other.md' }), /cannot be rebound/)
    await assert.rejects(runs.focusArtifact({ invocationId, ...focus('C'), artifactFile: focus('A').artifactFile }), /cannot be rebound/)
    await appendFile(path, messages('compact-1', 'changed-', 14))
    assert.equal((await read('B')).found, false)
    await assert.rejects(select('C'), /cursor changed/)
    await appendFile(path, boundary('compact-2', 'B-6') + messages('compact-2-summary', 'summary2-', 2))
    await select('B')
    await appendFile(path, messages('summary2-1', 'new-B-', 1))
    runs = await reopen()
    const resumed = await read('B')
    assert.deepEqual(resumed.association.segments, [{ startSeq: 64, endSeq: 70 }, { startSeq: 74 }])
    assert.equal(resumed.association.truncated, true)
    assert.deepEqual(resumed.entries.map(row => row.message), ['new-B-0'])
    await appendFile(path, boundary('compact-3', 'new-B-0'))
    await runs.finishMainBundle({ invocationId, outcome: 'cancelled' })
    assert.equal((await read('B')).association.segments.at(-1).endSeq, 74)
    await assert.rejects(select('C'), /settled/)
  } finally { await f.close() }
})

async function qoderFocus(t, { child = false, marker, legacy = false } = {}) {
  const f = await fixture({ bundleNames: ['research'], researchMode: child ? 'subagent' : 'main' })
  t.after(() => f.close())
  const { projectRoot, stateRoot } = f.options
  const folder = join(f.root, threadId, 'subagents'), main = join(f.root, threadId + '.jsonl')
  const runId = 'aProducer', taskPath = join(folder, 'task.json')
  const path = child ? join(folder, 'agent-' + runId + '.jsonl') : main
  const line = (uuid, parentUuid, content, extra = {}) => JSON.stringify({
    sessionId: threadId, cwd: projectRoot, timestamp: '2026-12-24T11:14:27Z', agentId: child ? runId : undefined,
    type: 'assistant', uuid, parentUuid, message: { content }, ...extra,
  }) + '\n'
  const tail = (parent, prefix, count) => Array.from({ length: count }, (_, i) =>
    line(prefix + i, i ? prefix + (i - 1) : parent, prefix + i)).join('')
  const task = parentToolUseId => writeFile(taskPath, JSON.stringify({
    sessionId: threadId, agentId: runId, transcriptPath: path, parentToolUseId, status: 'running', updatedAt: Date.now(),
  }))
  if (child) {
    await mkdir(folder, { recursive: true })
    await writeFile(main, line('dispatch', null, ['first', 'second'].map(id => ({ type: 'tool_use', id, name: 'Agent' })), { agentId: undefined }))
    await task('first')
  }
  let runs, owner
  const reopen = async (readMainTranscript = createQoderTranscript({ path, sessionId: threadId, projectRoot }).read) => {
    runs = await createNativeRuns({ host: 'qoder', project: f.server.project, stateRoot, threadId, readMainTranscript,
      createObserver: input => createQoderTranscript({ ...input, sessionId: threadId, agentId: input.threadId }),
      verifyChild: input => verifyQoderChild({ ...input, sessionId: threadId }) })
  }
  const register = () => runs.registerNativeRun({ runId, parentRunId: threadId, transcriptPath: path, taskPath,
    role: 'producer', skill: 'research', artifactId: 'research' })
  await writeFile(path, marker ? tail(null, 'old-', 53) + line('old-53', 'old-52', marker) : tail(null, 'old-', 54))
  await reopen()
  if (child) { await register(); owner = { runId } }
  else owner = { invocationId: (await runs.beginMainBundle({ skill: 'research' })).invocationId }
  const select = id => runs.focusArtifact({ ...owner, ...focus(id) })
  const read = id => runs.readExecutionLog({ ...owner, artifactId: focus(id).artifactId })
  await select('A')
  if (legacy) {
    const file = join(stateRoot, f.server.project.project.metadata.id, 'native-bindings', nativeScope('qoder', threadId), 'main-invocations.json')
    const [saved] = JSON.parse(await readFile(file, 'utf8'))
    delete saved.transcriptIdentity
    const { id, timestamp, seq } = saved.artifactFocusSegments[0].anchor
    saved.artifactFocusSegments[0].anchor = { id, timestamp, seq }
    await writeFile(file, JSON.stringify([saved]))
    await reopen()
  }
  const unavailable = async id => {
    const log = await read(id)
    assert.deepEqual([log.found, log.entries.length], [false, 0])
    assert.equal((await runs.read()).artifactActivities.find(row => row.artifactId === focus(id).artifactId).available, false)
    await assert.rejects(select('C'), /cursor changed|transcript is unavailable/)
  }
  const fail = () => runs.finishMainBundle({ ...owner, outcome: 'failed' })
  return { path, projectRoot, line, tail, task, register, reopen, read, select, unavailable, fail }
}

for (const source of ['compacted', 'unlinked', 'missing']) test(`Qoder failed focus closes without reversing its span when the source is ${source}`, async t => {
  const { path, line, tail, read, fail, reopen } = await qoderFocus(t)
  await appendFile(path, tail('old-53', 'progress-', 2))
  if (source === 'missing') await rename(path, path + '.missing')
  else await appendFile(path, line('cut', null, '', {
    type: 'system', subtype: 'compact_boundary', logicalParentUuid: source === 'compacted' ? 'progress-1' : 'absent',
  }) + tail('cut', 'summary-', 30))
  await fail()
  await reopen()
  const result = await read('A')
  assert.equal(result.found, false)
  assert.deepEqual(result.association.segments, [{ startSeq: 55, endSeq: source === 'compacted' ? 56 : 54 }])
})

test('Qoder omitted anchor requires the actual selected chain, even after a missing compact parent reaches 254 rows', async t => {
  const { path, line, tail, read, select, reopen, unavailable } = await qoderFocus(t)
  await appendFile(path, tail('old-53', 'progress-', 2) +
    line('cut', null, '', { type: 'system', subtype: 'compact_boundary', logicalParentUuid: 'missing' }) +
    tail('cut', 'unrelated-', 254))
  await unavailable('A')
  await reopen()
  await unavailable('A')
  await appendFile(path, tail('progress-1', 'continued-', 254))
  const recovered = await read('A')
  assert.equal(recovered.association.truncated, true)
  assert.equal(recovered.entries.length, 200)
  assert.equal(recovered.entries[0].message, 'continued-54')
  await appendFile(path, line('real-cut', null, '', { type: 'system', subtype: 'compact_boundary', logicalParentUuid: 'continued-253' }) +
    line('summary', 'real-cut', 'Summary', { type: 'user', isCompactSummary: true }))
  await select('B')
  await appendFile(path, line('fresh', 'summary', 'B after long compaction'))
  await reopen()
  assert.deepEqual((await read('B')).entries.map(row => row.message), ['B after long compaction'])
})

test('Qoder second matching anchor cannot hide a changed first anchor on a parallel branch', async t => {
  const { path, line, tail, select, unavailable } = await qoderFocus(t)
  const marker = [{ type: 'tool_use', name: 'Read', id: 'same-tool-id', input: {} }]
  await appendFile(path, line('marker', 'old-53', marker))
  await select('B')
  await appendFile(path, tail(null, 'other-', 54) + line('copy', 'other-53', marker) + tail('copy', 'not-B-', 1))
  await unavailable('B')
})

test('Qoder artifact focus stays bound to the original inode across reopen', async t => {
  const { path, tail, read, reopen, unavailable } = await qoderFocus(t)
  await rename(path, path + '.original')
  await writeFile(path, tail(null, 'old-', 54) + tail('old-53', 'replacement-', 1))
  await unavailable('A')
  await reopen()
  await unavailable('A')
  await rename(path + '.original', path)
  await appendFile(path, tail('old-53', 'original-', 1))
  assert.deepEqual((await read('A')).entries.map(row => row.message), ['original-0'])
})

test('Qoder Producer cannot migrate to another valid parent dispatch in the same session', async t => {
  const { path, tail, read, task, register, reopen, unavailable } = await qoderFocus(t, { child: true })
  await appendFile(path, tail('old-53', 'original-', 1))
  await task('second')
  await unavailable('A')
  await reopen()
  await unavailable('A')
  await assert.rejects(register(), /identity|rebound/)
  await task('first')
  assert.deepEqual((await read('A')).entries.map(row => row.message), ['original-0'])
  await register()
})

for (const mode of ['append', 'compact', 'reselect']) test(`Qoder retains focused ancestry beyond 2600 records after ${mode}`, async t => {
  const { path, line, tail, read, select, reopen, unavailable } = await qoderFocus(t)
  let parent = 'old-53', current = 'A'
  if (mode === 'compact') {
    await appendFile(path, line('cut', null, '', { type: 'system', subtype: 'compact_boundary', logicalParentUuid: parent }) +
      line('summary', 'cut', 'Summary'))
    await select('B')
    current = 'B'
    parent = 'summary'
  } else if (mode === 'reselect') {
    await appendFile(path, tail(null, 'other-', 2600))
    await unavailable('A')
    await appendFile(path, line('select', null, '', { type: 'active-leaf', leafUuid: parent }))
  }
  await appendFile(path, tail(parent, 'continued-', 2600))
  const result = await read(current)
  assert.equal(result.found, true)
  assert.equal(result.entries.length, 200)
  assert.equal(result.entries[0].message, 'continued-2400')
  assert.equal(result.entries.at(-1).seq, (mode === 'compact' ? 55 : 54) + 2600)
  await reopen()
  assert.deepEqual(await read(current), result)
  await select('C')
})

test('Qoder switching artifacts after an append cannot reuse an earlier workspace snapshot', async t => {
  const { path, projectRoot, line, reopen, select, read } = await qoderFocus(t)
  const file = await open(path, 'r')
  const { dev, ino } = await file.stat()
  const startBoundary = { identity: `${dev}:${ino}`, startOffset: 0, anchor: await transcriptAnchor(file, 0) }
  await file.close()
  // Pause after the workspace read saw the old size, without relying on I/O timing.
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  let reads = 0
  const reader = createClaudeStyleTranscript({ path, sessionId: threadId, projectRoot, startBoundary,
    async readHeader() {
      reads++
      started.resolve()
      await release.promise
    },
  })
  await reopen(options => {
    const result = reader.read(options)
    release.resolve()
    return result
  })
  const previous = reader.read()
  await started.promise
  const shared = reader.read()
  await appendFile(path, line('last-a', 'old-53', 'last A'))
  await select('C')
  assert.strictEqual(await shared, await previous, 'ordinary reads share one snapshot')
  const switchReads = reads
  const current = await read('C')
  assert.deepEqual(current.entries.map(row => row.message), [])
  assert.deepEqual(current.association.segments, [{ startSeq: 56 }])
  assert.equal(switchReads, 2)
  await appendFile(path, line('first-c', 'last-a', 'first C'))
  await reopen()
  assert.deepEqual((await read('C')).entries.map(row => row.message), ['first C'])
  assert.deepEqual((await read('A')).entries.map(row => row.message), ['last A'])
})

test('Qoder HTTP artifact switch includes the tail past the workspace read limit', async t => {
  const f = await fixture({ bundleNames: ['research'], researchMode: 'main' })
  t.after(() => f.close())
  const path = join(f.root, threadId + '.jsonl')
  const line = (uuid, parentUuid) => JSON.stringify({
    sessionId: threadId, cwd: f.options.projectRoot, timestamp: '2026-12-24T11:14:27Z',
    type: 'assistant', uuid, parentUuid, message: { content: uuid },
  }) + '\n'
  await writeFile(path, line('start', null))
  const server = await startCompanion({ ...f.options, host: 'qoder', transcriptPath: path,
    connection: { host: 'qoder', threadId, send: async () => ({ accepted: false, status: 'held' }) } })
  t.after(() => server.close())
  const call = (method, params = {}) => callCompanion(server.connectionPath, { method, params })
  const { invocationId } = await call('beginMainBundle', { skill: 'research' })
  const select = id => call('focusArtifact', { invocationId, ...focus(id) })
  const messages = async id => (await call('readExecutionLog', { runId: threadId, invocationId,
    artifactId: focus(id).artifactId })).entries.map(row => row.message)
  await select('A')
  await appendFile(path, line('A1', 'start').trimEnd().padEnd(2 * 1024 * 1024 - 1) + '\n' + line('A2', 'A1'))
  await select('B')
  await appendFile(path, line('B1', 'A2'))
  assert.deepEqual(await messages('B'), ['B1'])
  assert.deepEqual(await messages('A'), ['A1', 'A2'])
})

test('Qoder reopening and immediately switching artifacts drains the last six rows past 2 MiB', async t => {
  const { path, line, read, select, reopen } = await qoderFocus(t)
  const split = 2 * 1024 * 1024
  const rows = Array.from({ length: 2600 }, (_, i) => {
    const id = 'continued-' + i
    const record = line(id, i ? 'continued-' + (i - 1) : 'old-53', id, i === 2593 ? {} : { cwd: undefined })
    return i < 2594 ? record : record.trimEnd().padEnd(399) + '\n'
  })
  // Keep the split independent of the temporary project path.
  const prefix = rows.slice(0, 2594).join('')
  const padding = split - (await readFile(path)).length - Buffer.byteLength(prefix)
  await appendFile(path, ' '.repeat(padding) + prefix + rows.slice(2594).join(''))
  assert.equal((await readFile(path)).length, split + 2400)
  await reopen()
  await select('C')
  const empty = await read('C')
  assert.deepEqual(empty.entries.map(row => row.message), [])
  assert.deepEqual(empty.association.segments, [{ startSeq: 2655 }])
  await appendFile(path, line('C-only', 'continued-2599', 'C only'))
  await reopen()
  assert.deepEqual((await read('C')).entries.map(row => row.message), ['C only'])
  await reopen()
  assert.equal((await read('A')).entries.at(-1).message, 'continued-2599')
})

test('Qoder closing after reopen includes a record spanning multiple read chunks', async t => {
  const { path, line, fail, read, reopen } = await qoderFocus(t)
  await appendFile(path, ' '.repeat(4 * 1024 * 1024) + line('A-last', 'old-53', 'last'))
  await reopen()
  await fail()
  await reopen()
  const result = await read('A')
  assert.deepEqual(result.association.segments, [{ startSeq: 55, endSeq: 55 }])
  assert.deepEqual(result.entries.map(row => row.message), ['last'])
})

test('Qoder does not freeze a focus cursor in an unfinished record', async t => {
  const { path, line, select, read } = await qoderFocus(t)
  await appendFile(path, line('A-last', 'old-53', 'last').trimEnd())
  await assert.rejects(select('C'), /transcript is unavailable/)
  await appendFile(path, '\n')
  await select('C')
  assert.deepEqual((await read('A')).entries.map(row => row.message), ['last'])
  assert.deepEqual((await read('C')).entries, [])
})

for (const mode of ['other event', 'reused event UUID', 'legacy']) test(`Qoder rejects recycled tool IDs, timestamps and sequence on another branch (${mode})`, async t => {
  const marker = [{ type: 'tool_use', id: 'reused-tool', name: 'Read', input: {} }]
  const { path, line, tail, read, reopen, unavailable } = await qoderFocus(t, { marker, legacy: mode === 'legacy' })
  await appendFile(path, line('before', 'old-53', 'original'))
  assert.deepEqual((await read('A')).entries.map(row => row.message), ['original'])
  const event = mode === 'reused event UUID' ? 'old-53' : 'another-event'
  await appendFile(path, tail(null, 'branch-', 53) + line(event, 'branch-52', marker) + tail(event, 'wrong-', 341))
  await unavailable('A')
  await reopen()
  await unavailable('A')
  if (mode === 'other event') {
    await appendFile(path, line('recovered', 'old-53', 'correct'))
    assert.deepEqual((await read('A')).entries.map(entry => entry.message), ['correct'])
  }
})
