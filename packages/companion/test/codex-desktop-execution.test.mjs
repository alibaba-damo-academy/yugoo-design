import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdir, writeFile, readFile, mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { createCodexDesktopExecutionAdapter } from '../src/codex-desktop-execution.mjs'
import { startCompanion } from '../src/server.mjs'

const producer = '00000000-0000-4000-8000-000000000002'
const worker = '00000000-0000-4000-8000-000000000003'
const event = (type, payload = {}, at = Date.now()) => JSON.stringify({ type: 'event_msg', timestamp: new Date(at).toISOString(),
  payload: { type, ...payload } }) + '\n'
const ordinary = { codexDesktop: true, browserAccess: 'local',
  connection: { host: 'codex', inputMode: 'desktop', threadId, send: async () => ({ accepted: true }) } }
const desktop = { ...ordinary, codexDesktopNativeBundles: true }
async function launch(f, id, parent = threadId, parentPath = f.options.transcriptPath) {
  await pause(8)
  const at = Date.now() - 2, path = join(f.root, 'rollout-2026-12-10T05-23-54-' + id + '_' + threadId + '.jsonl'), agentPath = '/root/' + id
  await writeFile(path, JSON.stringify({ type: 'session_meta', payload: { id, cwd: f.options.nativeCwd, timestamp: new Date(at).toISOString(),
    source: { subagent: { thread_spawn: { parent_thread_id: parent } } } } }) + '\n' + event('task_started', { turn_id: 'turn-' + id }, at))
  await appendFile(parentPath, event('item_completed', { started_at_ms: at, completed_at_ms: at,
    item: { type: 'SubAgentActivity', kind: 'started', id: 'call-' + id, agent_path: agentPath, agent_thread_id: id } }, at))
  return { path, agentPath }
}
async function consume(f, path, id, skill, connection = f.server.connectionPath, turn = 'turn-' + id) {
  const prepared = await callCompanion(f.server.connectionPath, { method: 'prepareBundle', params: { skill } })
  const at = Date.now() - 1
  await appendFile(path, event('item_completed', { turn_id: turn, started_at_ms: at, completed_at_ms: at,
    item: { type: 'McpToolCall', id: 'read-' + id, server: 'design-system', tool: 'design_prepare_bundle', status: 'completed',
      arguments: { connection, skill }, result: { content: [{ type: 'text', text: JSON.stringify(prepared) }] } } }, at))
}
const researchState = { rounds: { 'R-001': { round_id: 'R-001', stage: 'identified', topic: 'Synthetic execution evidence',
  directions: { 'D-001': { direction_id: 'D-001', title: 'Literature', research_points: ['Find primary evidence'] } }, direction_order: ['D-001'] } },
round_order: ['R-001'], current_round_id: 'R-001' }

test('desktop native Bundle opt-in rejects missing desktop and exact transcript before startup', async () => {
  await assert.rejects(startCompanion({ codexDesktopNativeBundles: true }), /explicit Codex desktop/)
  await assert.rejects(startCompanion({ ...desktop }), /exact main transcript/)
})

test('ordinary desktop startup prepares isolated Bundles without inventing a launch or allowing main substitution', async t => {
  const f = await fixture({ withTranscript: true, serverOptions: ordinary }); t.after(() => f.close())
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const skill = 'business_rules'
  assert.equal((await call('prepareBundle', { skill })).execution.mode, 'subagent')
  assert.equal(f.server.nativeExecutionProtocol.mode, 'native-attached')
  await assert.rejects(call('beginMainBundle', { skill }), /requires a native Producer/)
  await assert.rejects(call('registerNativeRun', { role: 'producer', skill, artifactId: skill, runId: producer }), /launch is missing/)
  assert.deepEqual((await call('readWorkspace')).executionAttempts, [])
})

test('desktop defers missing or partial headers only and checks identity before enabling bindings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-deferred-')); t.after(() => rm(root, { recursive: true, force: true }))
  const mainTranscriptPath = join(root, 'main.jsonl')
  const context = { sessionId: threadId, projectRoot: root, mainTranscriptPath, startedAt: Date.now(), deferIncomplete: true }
  assert.equal(await createCodexDesktopExecutionAdapter(context), undefined)
  await assert.rejects(createCodexDesktopExecutionAdapter({ ...context, deferIncomplete: false }), { code: 'ENOENT' })
  await writeFile(mainTranscriptPath, '{"type":')
  assert.equal(await createCodexDesktopExecutionAdapter(context), undefined)
  await assert.rejects(createCodexDesktopExecutionAdapter({ ...context, deferIncomplete: false }), { code: 'DESIGN_TRANSCRIPT_PENDING' })
  const writeHeader = props => writeFile(mainTranscriptPath, JSON.stringify({ type: 'session_meta', payload: { id: threadId, cwd: root, ...props } }) + '\n')
  for (const props of [{ id: worker }, { cwd: tmpdir() }, { source: { subagent: 'child' } }]) {
    await writeHeader(props)
    await assert.rejects(createCodexDesktopExecutionAdapter(context), /UUID|cwd mismatch|parent/)
  }
  await writeHeader({})
  assert.equal((await createCodexDesktopExecutionAdapter(context)).protocol.mode, 'native-attached')
})

test('desktop Producer and its nested Worker use real parent logs, receipts and shared publication', async t => {
  const f = await fixture({ withTranscript: true, serverOptions: ordinary }); t.after(() => f.close())
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const initial = await call('readWorkspace')
  assert.equal(initial.hostCapabilities.nativeSubagents, true)
  assert.equal(initial.hostCapabilities.nativeWorkers, true)
  assert.equal(initial.hostCapabilities.backgroundReviewReadiness, undefined, 'attached execution grants no GRA readiness')
  assert.equal(initial.hostCapabilities.nativeExecutionProtocol.mode, 'native-attached')
  const prepared = await call('prepareBundle', { skill: 'research' })
  assert.equal(prepared.execution.mode, 'subagent')
  assert.ok(prepared.workerMethod)
  const p = await launch(f, producer)
  await call('registerNativeRun', { role: 'producer', skill: 'research', artifactId: 'research', agentPath: p.agentPath })
  await consume(f, p.path, producer, 'research')
  const w = await launch(f, worker, producer, p.path)
  await consume(f, w.path, worker, 'research')
  const target = { role: 'worker', skill: 'research', parentRunId: producer, artifactId: 'D-001',
    artifactFile: 'research/R-001/D-001.md', agentPath: w.agentPath }
  await assert.rejects(call('registerNativeRun', { ...target, parentRunId: threadId }), /launch is missing/)
  await assert.rejects(call('registerNativeRun', { ...target, artifactFile: 'research/research.json' }), /not canonical JSON/)
  await call('registerNativeRun', target)
  await assert.rejects(call('registerNativeRun', { ...target, artifactFile: 'research/R-001/D-002.md' }), /rebound/)
  await mkdir(join(f.options.projectRoot, 'design_files/research/R-001'), { recursive: true })
  await writeFile(join(f.options.projectRoot, 'design_files/research/R-001/D-001.md'), '# Synthetic primary evidence\n')
  const receipt = await call('finishNativeRun', { runId: worker })
  assert.equal(receipt.receipt.path, target.artifactFile)
  assert.equal((await call('readWorkspace')).executionAttempts.find(x => x.runId === worker).phase, 'working')
  await appendFile(w.path, event('task_complete', { turn_id: 'turn-' + worker }))
  await writeFile(join(f.options.projectRoot, 'design_files/research/research.json'), JSON.stringify(researchState))
  const published = await call('finishNativeRun', { runId: producer, scope: 'state', outcome: 'pause' })
  assert.equal(published.accepted, true)
  assert.ok(published.settlement.commit)
  await appendFile(p.path, event('task_complete', { turn_id: 'turn-' + producer }))
  const end = await call('readWorkspace')
  assert.equal(end.executionAttempts.find(x => x.runId === producer).phase, 'completed')
  assert.equal(end.executionAttempts.find(x => x.runId === worker).phase, 'completed')
  assert.equal(end.hostCapabilities.backgroundReviewReadiness, undefined)
})

test('desktop main Worker requires its exact invocation and blocks publication while active', async t => {
  const f = await fixture({ withTranscript: true, researchMode: 'main', serverOptions: desktop }); t.after(() => f.close())
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const main = await call('beginMainBundle', { skill: 'research' })
  const w = await launch(f, worker)
  await consume(f, w.path, worker, 'research')
  const target = { role: 'worker', skill: 'research', artifactId: 'D-001', artifactFile: 'research/R-001/D-001.md',
    invocationId: main.invocationId, agentPath: w.agentPath }
  await assert.rejects(call('registerNativeRun', { ...target, invocationId: producer }), /Unknown main/)
  await call('registerNativeRun', target)
  await mkdir(join(f.options.projectRoot, 'design_files/research/R-001'), { recursive: true })
  await writeFile(join(f.options.projectRoot, 'design_files/research/R-001/D-001.md'), '# Main Worker evidence\n')
  await writeFile(join(f.options.projectRoot, 'design_files/research/research.json'), JSON.stringify(researchState))
  await assert.rejects(call('finishMainBundle', { invocationId: main.invocationId, scope: 'state', outcome: 'pause' }), /active or unobservable Worker/)
  await appendFile(w.path, event('task_complete', { turn_id: 'turn-' + worker }))
  const settled = await call('finishMainBundle', { invocationId: main.invocationId, scope: 'state', outcome: 'pause' })
  assert.equal(settled.accepted, true)
  assert.deepEqual((await call('readReviewPolicy')), { mode: 'auto', autoMergeWindowMs: 30000 })
})

test('desktop attached resolver stays bounded on a long parent and rejects foreign/ambiguous launches', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'desktop-native-bounded-'))); t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'main.jsonl'), since = Date.now() - 100
  await writeFile(path, JSON.stringify({ type: 'session_meta', payload: { id: threadId, cwd: root } }) + '\n'
    + JSON.stringify({ type: 'compacted', payload: { summary: 'x'.repeat(33 * 1024 * 1024) } }) + '\n')
  const context = { sessionId: threadId, projectRoot: root, mainTranscriptPath: path, startedAt: since }
  await assert.rejects(createCodexDesktopExecutionAdapter(context), { code: 'NATIVE_TRANSCRIPT_CONTEXT_UNAVAILABLE' })
  await appendFile(path, JSON.stringify({ type: 'turn_context', payload: { cwd: root, turn_id: 'current' } }) + '\n')
  const adapter = await createCodexDesktopExecutionAdapter({ sessionId: threadId, projectRoot: root,
    mainTranscriptPath: path, startedAt: since, getParentBinding: () => undefined })
  const fake = { root, options: { nativeCwd: root, transcriptPath: path } }
  const p = await launch(fake, producer)
  const binding = await adapter.resolveRun({ agentPath: p.agentPath })
  assert.equal(binding.runId, producer)
  assert.equal((await adapter.verifyChild(binding)).available, true)
  await assert.rejects(adapter.resolveRun({}), /Exact native Bundle launch/)
  await assert.rejects(adapter.resolveRun({ agentPath: p.agentPath, parentRunId: worker }), /registered Producer/)
  await assert.rejects(adapter.resolveRun({ agentPath: p.agentPath, runId: worker }), /launch is missing/)
  const child = JSON.parse((await readFile(p.path, 'utf8')).split('\n')[0])
  child.payload.cwd = 'invalid-relative-cwd'
  await writeFile(p.path, JSON.stringify(child) + '\n')
  await assert.rejects(adapter.verifyChild(binding), /Invalid native working directory metadata/)
  const at = Date.now() - 1
  await appendFile(path, event('item_completed', { started_at_ms: at, completed_at_ms: at,
    item: { type: 'SubAgentActivity', kind: 'started', id: 'other-call', agent_path: p.agentPath, agent_thread_id: worker } }, at))
  await assert.rejects(adapter.resolveRun({ agentPath: p.agentPath }), /ambiguous/)
})

test('desktop Bundle registration uses actual ownership across inherited, long and continued context', async t => {
  for (const scenario of ['inherited parent turn', 'long context', 'continued child']) {
    await t.test(scenario, async t => {
      const f = await fixture({ withTranscript: true, serverOptions: desktop }); t.after(() => f.close())
      const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
      const prepared = await call('prepareBundle', { skill: 'research' })
      const method = await readFile(join(f.options.kitRoot, 'skills/research/SKILL.md'), 'utf8')
      assert.ok(prepared.method.trimEnd().endsWith(method.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim()), 'the complete current Bundle method body still reaches the Agent')
      assert.equal(prepared.designFiles, join(f.options.projectRoot, 'design_files'))
      const p = await launch(f, producer)
      let turn = 'turn-' + producer
      if (scenario === 'inherited parent turn') {
        const [header, ...rest] = (await readFile(p.path, 'utf8')).trimEnd().split('\n')
        const inherited = JSON.stringify({ type: 'session_meta', payload: { id: threadId, cwd: f.options.nativeCwd } }) + '\n'
          + event('task_started', { turn_id: 'inherited-parent-turn' }, Date.now() - 60000)
          + event('task_complete', { turn_id: 'inherited-parent-turn' }, Date.now() - 59000)
        await writeFile(p.path, header + '\n' + inherited + rest.join('\n') + '\n')
      } else if (scenario === 'long context') {
        await appendFile(p.path, JSON.stringify({ type: 'compacted', payload: { summary: 'x'.repeat(4 * 1024 * 1024 + 1024) } }) + '\n')
      } else {
        await appendFile(p.path, event('task_complete', { turn_id: turn }))
        turn = 'followup-' + producer
        await appendFile(p.path, event('task_started', { turn_id: turn }))
      }
      await consume(f, p.path, producer, 'research', f.server.connectionPath, turn)
      const target = { role: 'producer', skill: 'research', artifactId: 'research', agentPath: p.agentPath }
      assert.deepEqual(await call('registerNativeRun', target), { registered: true, runId: producer })
      assert.deepEqual(await call('registerNativeRun', target), { registered: true, runId: producer })
      await assert.rejects(call('registerNativeRun', { ...target, artifactId: 'another-target' }), /rebound/)
      await assert.rejects(call('registerNativeRun', { ...target, skill: 'unknown-bundle' }), /Unknown Bundle/)
    })
  }
})
