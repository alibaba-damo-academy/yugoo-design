import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { startCompanion } from '../src/server.mjs'
import { openCompanionProject } from '../src/project.mjs'
import { appendFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

test('desktop startup rejects unset and token browser access before any project or native effects', async () => {
  for (const browser of [{}, { browserAccess: 'token' }]) {
    await assert.rejects(startCompanion({ codexDesktop: true, ...browser }), /Codex desktop requires explicit browserAccess="local"/)
  }
})

test('desktop transport cannot opt into CLI remote or managed reviewer processes', async () => {
  for (const invalid of [{ host: 'workbuddy' }, { codexRemote: 'unix:///private/other.sock' }, { backgroundReviews: true }]) {
    await assert.rejects(startCompanion({ codexDesktop: true, browserAccess: 'local', ...invalid }), /Codex desktop requires the Codex host/)
  }
})

test('private desktop lane preserves real save/reopen and rejects browser admission', async t => {
  const f = await fixture({ smartQuestionsMode: 'main', serverOptions: { codexDesktop: true, browserAccess: 'local', connection: undefined } })
  t.after(() => f.close())
  const instance = '00000000-0000-4000-8000-000000000002'
  let generation
  const call = params => callCompanion(f.server.connectionPath, { method: 'desktopBridge', params: { ...params, instance, generation } })
  const request = JSON.stringify({ method: 'desktopBridge', params: { operation: 'ready', instance, threadId } })
  assert.equal((await fetch(f.server.origin + '/api', { method: 'POST', headers: { Origin: f.server.origin, 'Content-Type': 'application/json' }, body: request })).status, 403)
  assert.equal((await fetch(f.server.url + 'api', { method: 'POST', headers: { Origin: f.server.origin, 'Content-Type': 'application/json', 'X-Design-Browser': '1' }, body: request })).status, 403)
  const admission = await call({ operation: 'ready', threadId })
  generation = admission.generation
  const state = { questions: { desktop: { prompt: 'Save check', kind: 'text', answer: 'canonical saved bytes', detail: '' } } }
  const saved = await f.server.project.savePanel({ skill: 'smart_questions', state, eventId: 'desktop-http-save' })
  const pending = f.server.project.sendPrompt({ text: 'Confirm saved test only' })
  const { message } = await call({ operation: 'next' })
  assert.match(message.text, /canonical saved bytes/)
  assert.ok(!message.text.includes(f.server.token))
  await call({ operation: 'settle', messageId: message.id, receipt: { accepted: true, status: 'submitted_unverified', threadId } })
  assert.equal((await pending).status, 'submitted_unverified')
  const reopened = await openCompanionProject(f.options)
  assert.equal(await reopened.store.head(), saved.commit)
  assert.deepEqual((await reopened.readWorkspace()).design.smart_questions.state, state)
  await call({ operation: 'stop' })
})

test('desktop cooperative reviews are independent from native Bundle execution', async t => {
  const f = await fixture({ smartQuestionsMode: 'main', serverOptions: {
    codexDesktop: true, browserAccess: 'local',
    connection: { host: 'codex', inputMode: 'desktop', threadId, send: async () => ({ accepted: true, status: 'submitted_unverified', threadId }) },
  } })
  t.after(() => f.close())
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const status = await call('readWorkspace')
  const keys = ['mainBundles','foregroundReviews','nativeSubagents','nativeWorkers','backgroundReviews']
  assert.deepEqual(Object.fromEntries(keys.map(key => [key, status.hostCapabilities[key]])),
    { mainBundles: true, foregroundReviews: true, nativeSubagents: false, nativeWorkers: false, backgroundReviews: true })
  assert.equal(status.hostCapabilities.backgroundReviewReadiness, undefined)
  assert.equal(status.hostCapabilities.backgroundReviewProtocol.mode, 'cooperative-background')
  assert.equal(status.hostCapabilities.backgroundReviewProtocol.canAttemptReadiness, undefined)
  assert.equal(status.reviewDispatchOwner, 'main')
  await assert.rejects(call('registerNativeRun', {}), /Codex desktop native agents/)
  assert.ok((await call('prepareReview', { profile: 'reflection' })).reviewId)
  assert.deepEqual(await call('readReviewPolicy'), { mode: 'auto', autoMergeWindowMs: 30000 })
})

test('desktop status can read retained native bindings while observation is unavailable', async t => {
  const f = await fixture()
  let server = f.server
  t.after(async () => {
    await server?.close()
    await rm(f.root, { recursive: true, force: true })
  })
  const runId = '00000000-0000-4000-8000-000000000002'
  const transcriptPath = join(f.root, 'retained-producer.jsonl')
  await writeFile(transcriptPath, [
    { type: 'session_meta', payload: { id: runId, cwd: f.options.nativeCwd,
      source: { subagent: { thread_spawn: { parent_thread_id: threadId } } } } },
    { type: 'event_msg', payload: { type: 'task_started' } },
  ].map(JSON.stringify).join('\n') + '\n')
  const binding = { role: 'producer', runId, parentRunId: threadId, transcriptPath,
    skill: 'research', artifactId: 'research' }
  await callCompanion(server.connectionPath, { method: 'registerNativeRun', params: binding })
  const head = await server.project.store.head()
  const before = await server.project.readWorkspace({ displayOnly: true })
  await server.close()
  server = undefined
  server = await startCompanion({ ...f.options, codexDesktop: true, browserAccess: 'local', connection: undefined })

  for (const params of [{}, { includeConversation: false }, { includeConversation: false, includeServices: true }]) {
    const status = await callCompanion(server.connectionPath, { method: 'readWorkspace', params })
    assert.equal(status.projectId, before.projectId)
    assert.equal(status.projectPath, before.projectPath)
    assert.equal(status.checkpoint, before.checkpoint)
    assert.deepEqual(status.design, before.design)
    assert.deepEqual(status.access, before.access)
    assert.equal(status.hostCapabilities.nativeSubagents, false)
    assert.equal(status.hostCapabilities.nativeWorkers, false)
    assert.equal(status.executionAttempts.length, 1)
    assert.equal(status.executionAttempts[0].runId, runId)
    assert.equal(status.executionAttempts[0].phase, 'queued')
    assert.match(status.executionAttempts[0].diagnostics.join('\n'), /status is unavailable; no completion inferred/)
  }
  await assert.rejects(callCompanion(server.connectionPath, { method: 'readExecutionLog', params: { runId } }),
    /Codex desktop native agents/, 'status observation must not relax native execution access')
  assert.equal(await server.project.store.head(), head, 'status reads must not publish Design changes')
  await assert.rejects(callCompanion(server.connectionPath, { method: 'registerNativeRun', params: binding }),
    /Codex desktop native agents/)
})

test('Desktop binds one real launch without a probe and submits after reopen without history', async t => {
  let attempts = 0
  const options = { codexDesktop: true, browserAccess: 'local',
    connectCodexHistory: async () => { attempts++; throw Error('No history service') },
    connection: { host: 'codex', inputMode: 'desktop', threadId, send: async () => ({ accepted: true, status: 'submitted_unverified', threadId }) } }
  const f = await fixture({ withTranscript: true, serverOptions: options })
  let server = f.server
  t.after(async () => { await server.close(); await rm(f.root, { recursive: true, force: true }) })
  const call = (method, params = {}) => callCompanion(server.connectionPath, { method, params })
  const status = await call('readWorkspace')
  assert.equal(status.hostCapabilities.backgroundReviewExecutionMode, 'cooperative-background')
  assert.match(status.hostCapabilities.backgroundReviewProtocol.proof, /collaboration.followup_task/)
  assert.equal(status.hostCapabilities.nativeExecutionProtocol.mode, 'native-attached')
  assert.equal(status.hostCapabilities.nativeSubagents, true)
  assert.equal(status.hostCapabilities.nativeWorkers, true)
  const previous = '00000000-0000-4000-8000-000000000002'
  const reviewer = '00000000-0000-4000-8000-000000000003'
  const native = async (runId, name) => {
    // All native records are synthetic fixtures, after this service opened and
    // in the past; real-host evidence is verified separately on the Mac.
    await setTimeout(8)
    const at = Date.now() - 3
    const event = (offset, payload) => ({ timestamp: new Date(at + offset).toISOString(), type: 'event_msg',
      payload: { ...payload, started_at_ms: at + offset, completed_at_ms: at + offset } })
    const launch = event(0, { type: 'item_completed', item: { type: 'SubAgentActivity', kind: 'started',
      id: 'call-' + name, agent_path: '/root/' + name, agent_thread_id: runId } })
    await appendFile(f.options.transcriptPath, JSON.stringify(launch) + '\n')
    const path = join(dirname(f.options.transcriptPath), 'rollout-' + runId + '.jsonl')
    const rows = [
      { type: 'session_meta', payload: { id: runId, cwd: f.options.nativeCwd, timestamp: new Date(at - 1).toISOString(),
        source: { subagent: { thread_spawn: { parent_thread_id: threadId } } } } },
      event(0, { type: 'task_started', turn_id: 'child-' + name }),
    ]
    await writeFile(path, rows.map(JSON.stringify).join('\n') + '\n')
    return path
  }
  await call('savePanel', { skill: 'smart_questions', state: { questions: {} }, eventId: 'desktop-source' })
  await native(previous, 'old')
  const { reviewId } = await call('prepareReview', { profile: 'alignment' })
  const second = await call('prepareReview', { profile: 'reflection' })
  const bind = nativeRun => call('bindReviewRun', { reviewId, nativeRun })
  await assert.rejects(bind({ runId: previous }), /outside this request boundary/)
  const path = await native(reviewer, 'reviewer')
  const result = { schemaVersion: 1, questions: [] }
  await assert.rejects(call('submitReview', { reviewId, nativeRun: { runId: reviewer }, result }), /registered native reviewer/)
  const { nativeRun } = await bind({ launchCallId: 'call-reviewer', agentPath: '/root/reviewer' })
  assert.deepEqual(nativeRun, { runId: reviewer, parentRunId: threadId, transcriptPath: path })
  const material = await call('readReview', { reviewId })
  assert.match(material.prompt, /call design_bind_review with this exact reviewId/)
  assert.deepEqual(material.nativeRun, nativeRun)
  await assert.rejects(call('bindReviewRun', { reviewId: second.reviewId, nativeRun }), /already belongs/)
  await server.close()
  await rm(path)
  // Pre-marker registries carry only the exact identity. Even if that locator
  // is no longer readable, an identical binding needs no new launch.
  server = await startCompanion({ ...f.options, ...options, transcriptPath: undefined })
  assert.deepEqual((await bind({ runId: reviewer })).nativeRun, nativeRun)
  await assert.rejects(bind({ ...nativeRun, runId: previous }), /registered native reviewer/)
  await assert.rejects(bind({ ...nativeRun, transcriptPath: path + '.other' }), /registered native reviewer/)
  await assert.rejects(bind({ ...nativeRun, parentRunId: previous }), /bound main/)
  const args = { action: 'read', project: status.projectId, checkpoint: material.revision.checkpoint,
    path: 'design_files/smart_questions/smart_questions.json', offset: 1 }
  const page = await call('readGit', args)
  assert.equal(page.found, true)
  for (const id of ['unknown', reviewId, reviewId]) assert.deepEqual(await call('readGit', { ...args, reviewId: id }), page)
  const submit = () => call('submitReview', { reviewId, nativeRun, result })
  await assert.rejects(call('submitReview', { reviewId, nativeRun, result: {} }))
  assert.equal((await submit()).status, 'completed')
  assert.equal((await submit()).status, 'completed')
  assert.deepEqual((await call('readReview', { reviewId })).evidenceCapture, { status: 'observed', reads: 1 })
  assert.equal(attempts, 0)
  const completed = await call('readWorkspace')
  assert.deepEqual(completed.backgroundReviews.reviews, completed.reviews)
  assert.equal(completed.hostCapabilities.nativeSubagents, false)
  assert.equal(completed.hostCapabilities.nativeWorkers, false)
  const saved = await call('savePanel', { skill: 'smart_questions', eventId: 'desktop-review-status-save',
    state: { questions: { status: { prompt: 'Status visibility', kind: 'text', answer: 'Saved fixture evidence', detail: '' } } } })
  assert.deepEqual({
    completedVisible: completed.reviews.some(row => row.profile === 'alignment' && row.status === 'completed'),
    saveReceiptVisible: saved.reviews.some(row => row.profile === 'alignment' && row.revisionChanged === true),
  }, { completedVisible: true, saveReceiptVisible: true },
  'desktop review state stays visible after completion and after changed Design evidence')
  assert.deepEqual(await call('readReviewPolicy'), { mode: 'auto', autoMergeWindowMs: 30000 })
})
