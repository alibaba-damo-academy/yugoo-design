/** Shared HTTP/MCP contract over isolated Files/Git and synthetic native logs.
 * No installed Host, browser, model, background probe or index maintenance.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import fs from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createDesignMcp } from '../src/mcp.mjs'
import { startCompanion } from '../src/server.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { fixture, threadId } from './fixture.mjs'

for (const host of ['codex', 'workbuddy', 'qwenwork', 'qoder', 'claude-code']) {
  test(`${host}: one explicit status exposes separate shared services without launching work`, async () => {
    let runtimeReads = 0
    const f = await fixture({ withTranscript: true, serverOptions: { host,
      ...(host === 'workbuddy' ? { workbuddyProducer: true } : {}),
      knowledgeRuntime: async () => { runtimeReads++; throw new Error('Controlled runtime unavailable; no maintenance started') },
    } })
    const server = createDesignMcp(), client = new Client({ name: 'shared-service-contract', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    try {
      await callCompanion(f.server.connectionPath, { method: 'updateReviewPolicy', params: { policy: { mode: 'off', autoMergeWindowMs: 1000 } } })
      const initial = await callCompanion(f.server.connectionPath, { method: 'readWorkspace', params: { includeConversation: false } })
      assert.equal(initial.services, undefined, 'normal UI polling does not acquire the extra provider')
      assert.equal(runtimeReads, 0)
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
      const result = await client.callTool({ name: 'design_status', arguments: { connection: f.server.connectionPath } })
      assert.ok(!result.isError, JSON.stringify(result))
      const status = JSON.parse(result.content[0].text)
      assert.equal(status.services.schemaVersion, 1)
      assert.equal(status.services.projectId, f.server.project.project.metadata.id)
      assert.equal(status.services.ust.assessment, null)
      assert.equal(status.services.ust.needsReassessment, true)
      if (status.services.ust.reporting.available) {
        assert.equal(status.services.ust.reporting.input.projectId, f.server.project.project.metadata.id)
        assert.equal(status.services.ust.reporting.input.assessedCheckpoint, status.services.checkpoint)
      }
      assert.equal(status.services.kag.state, 'unavailable')
      assert.equal(status.services.kag.reasonCode, 'knowledge-store-not-open')
      assert.equal(status.services.gra.policy.mode, 'off')
      assert.equal(status.services.gra.dispatchAllowed, false)
      assert.ok(status.reviews.every(review => review.status !== 'running'))
      assert.equal(status.services.gra.reviews, undefined, 'the same review list is not retransmitted inside services')
      assert.equal(runtimeReads, 0, 'even a healthy or recoverable cold store is not opened by status')
      assert.equal(f.messages.length, 0, 'status sends no user input, READY probe or reviewer prompt')
      const repeated = await client.callTool({ name: 'design_status', arguments: { connection: f.server.connectionPath } })
      assert.ok(!repeated.isError)
      assert.equal(runtimeReads, 0, 'repeated reads do not initialize a provider')
      assert.equal(f.messages.length, 0)
    } finally { await client.close(); await server.close(); await f.close() }
  })
}

test('WorkBuddy ordinary report reaches project authority through MCP without native call proof', async () => {
  const f = await fixture({ withTranscript: true, serverOptions: { host: 'workbuddy', workbuddyProducer: true } })
  const server = createDesignMcp(), client = new Client({ name: 'native-main-wiring', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const argsFor = params => ({ connection: f.server.connectionPath, ...params })
  const call = async (name, params = {}) => {
    const result = await client.callTool({ name, arguments: argsFor(params) })
    assert.ok(!result.isError, JSON.stringify(result))
    return JSON.parse(result.content[0].text)
  }
  let reopened
  try {
    await callCompanion(f.server.connectionPath, { method: 'updateReviewPolicy', params: { policy: { mode: 'off', autoMergeWindowMs: 1000 } } })
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
    const context = await call('design_main_context')
    assert.ok(context.input.projectId, 'project context is available without native transcript proof')
    const params = { input: context.input, summary: 'Assessment of the opening request against saved evidence.',
      u: { score: 62, evidence: 'The user intent is explicit.' }, s: { score: 68, evidence: 'Saved scope has an agreed structure.' },
      t: { score: 45, evidence: 'Observable acceptance gaps remain.' } }
    const report = await call('report_design_clarity', params)
    assert.equal('callId' in report.report, false)
    assert.equal(report.report.origin, 'main-agent')
    const status = await call('design_status')
    assert.equal(status.services.ust.state, 'current')
    assert.equal(status.services.ust.needsReassessment, false)
    assert.equal(status.services.ust.assessment.u.score, 62)
    const authority = JSON.parse(await readFile(join(f.options.projectRoot, 'design_records/clarity.json'), 'utf8'))
    assert.equal('callId' in authority.report, false)
    assert.deepEqual(authority.report, report.report)
    reopened = await startCompanion({ ...f.options, host: 'workbuddy', workbuddyProducer: true })
    const after = await callCompanion(reopened.connectionPath, { method: 'mainContext' })
    assert.equal(after.input.projectId, context.input.projectId)
    assert.equal(after.input.kitContentHash, context.input.kitContentHash)
    assert.equal(after.clarity.state, 'current', 'reopening reuses the same shared score and main observation boundary')
    assert.equal(f.messages.length, 0, 'scoring never sends another user turn, model request or background probe')
  } finally { await reopened?.close(); await client.close(); await server.close(); await f.close() }
})

test('WorkBuddy readiness enables manual review without enabling automatic conversation notices', async () => {
  const sent = []
  const f = await fixture({ withTranscript: true, serverOptions: { host: 'workbuddy', workbuddyProducer: true,
    connection: { host: 'workbuddy', threadId, async send(text) { sent.push(text); return { accepted: true, threadId } } },
  } })
  const call = (method, params = {}) => callCompanion(f.server.connectionPath, { method, params })
  const event = (type, extra) => ({ type, id: crypto.randomUUID(), timestamp: Date.now(),
    sessionId: threadId, cwd: f.options.projectRoot, ...extra })
  const append = (...records) => appendFile(f.options.transcriptPath, records.map(JSON.stringify).join('\n') + '\n')
  try {
    await call('updateReviewPolicy', { policy: { mode: 'auto', autoMergeWindowMs: 0 } })
    await append(event('message', { role: 'user', content: [{ type: 'input_text', text: 'Design my private notebook.' }] }))
    await call('savePanel', { skill: 'smart_questions', eventId: 'status-no-review-launch', includeDerivedStatus: false,
      state: { questions: { goal: { prompt: 'Goal?', kind: 'text', answer: 'Private notebook', detail: '' } } } })
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(sent.length, 0, 'publication never uses the conversation as its executor')
    const now = Date.now(), callId = 'native-spawn', runId = 'agent-native-ready'
    await append(event('function_call', { name: 'Agent', callId, arguments: JSON.stringify({ run_in_background: true }) }),
      event('function_call_result', { name: 'Agent', callId, status: 'completed', providerData: { toolResult: { subAgent: { sessionId: runId,
        descriptor: { version: 1, sessionId: runId, rootSessionId: threadId, parentSessionId: threadId,
          parentToolCallId: callId, conversationRequestId: 'request', rootRequestId: 'root', role: 'general-purpose',
          description: 'Synthetic receipt only', mode: 'background', status: 'running', createdAt: now, updatedAt: now } } } } }))
    const observed = await call('readWorkspace', { includeServices: true, includeConversation: false })
    assert.equal(observed.services.gra.execution.available, true)
    assert.equal(observed.services.gra.execution.mode, 'cooperative-background')
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(sent.length, 0, 'status changes no scheduler configuration and sends no review notice')
    assert.ok(observed.services.gra.reviews.every(review => review.status !== 'running'))
    assert.equal(observed.hostCapabilities.automaticReviews, false)
    assert.equal(observed.services.gra.dispatchAllowed, false)
    await call('updateReviewPolicy', { policy: { mode: 'auto', autoMergeWindowMs: 0 } })
    const manual = await call('recheckReviews', { requestId: 'human-ready', profiles: ['alignment'] })
    assert.equal(manual.requests[0].dispatch, true)
    assert.deepEqual(sent, [])
  } finally { await f.close() }
})

for (const scenario of ['idle', 'Bundle fallback', 'policy off']) test(`Qoder resumes a waiting publication only while enabled, without conversation polling (${scenario})`, async t => {
  const idle = scenario !== 'Bundle fallback'
  const watch = fs.watch
  let watching = false
  t.mock.method(fs, 'watch', (path, options, callback) => {
    if (!idle) throw Error('native watch unavailable')
    const watcher = watch(path, options, callback)
    watching = true
    watcher.once('close', () => { watching = false })
    return watcher
  })
  const host = 'qoder'
  const notices = [], executed = []
  let observations = 0
  const f = await fixture({ withTranscript: true, bundleNames: ['smart_questions', 'page_design'], serverOptions: {
    host,
    async reviewExecutor({ outputSchema }) {
      const field = ['inconsistencies', 'researchNeeds', 'questions'].find(key => Object.hasOwn(outputSchema.properties, key))
      executed.push(field)
      return { result: { schemaVersion: 1, [field]: [] } }
    },
    connection: {
      host, threadId,
      async readMessageDeliveries() { observations++; return [] },
      async send(text) { notices.push(text); return { accepted: true, threadId } },
    },
  } })
  const connection = f.server.connectionPath
  const call = (method, params = {}) => callCompanion(connection, { method, params })
  const log = event => appendFile(f.options.transcriptPath, JSON.stringify({
    sessionId: threadId, cwd: f.options.projectRoot, timestamp: new Date().toISOString(), ...event,
  }) + '\n')
  // Read the registry directly. A conversation read could itself wake the scheduler.
  const file = join(f.options.stateRoot, f.server.project.project.metadata.id, 'reviews-managed.json')
  const state = async () => JSON.parse(await readFile(file, 'utf8'))
  const waitFor = async (predicate, reason) => {
    const end = Date.now() + 30000
    do {
      const current = await state()
      if (predicate(current)) return current
      await new Promise(resolve => setTimeout(resolve, 20))
    } while (Date.now() < end)
    assert.fail(reason)
  }
  const server = createDesignMcp(), client = new Client({ name: 'answer-continuation', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const prepare = async () => {
    const result = await client.callTool({ name: 'design_prepare_bundle', arguments: { connection, skill: 'page_design' } })
    assert.ok(!result.isError, result.content[0]?.text)
    const { method, executionContract } = JSON.parse(result.content[0].text)
    assert.equal(method.match(/Never navigate the live Panel/g)?.length, 1)
    assert.equal(executionContract.instructions, undefined)
    assert.match(method, /I have read/)
  }
  try {
    await Promise.all([client.connect(a), server.connect(b)])
    await call('updateReviewPolicy', { policy: { mode: 'auto', autoMergeWindowMs: 1000 } })
    const saved = await call('savePanel', { skill: 'smart_questions', state: { questions: {} },
      eventId: 'qoder-wait', includeDerivedStatus: false })
    // The initial scheduling pass has read the original transcript. Open
    // a question before the merge timer fires, as in a normal design turn.
    await waitFor(s => observations === 1 && s.publicationQueue?.pending?.length, 'publication was not scheduled')
    await log({ type: 'assistant', uuid: 'q', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', id: 'ask',
      input: { questions: [{ question: 'Next?', options: [{ label: 'Prototype' }] }] } }] } })
    await waitFor(() => observations >= 2, 'the merge deadline did not check the question')
    if (idle) await waitFor(() => watching, 'no observation of the bound Ask')
    if (scenario === 'policy off') {
      await call('updateReviewPolicy', { policy: { mode: 'off', autoMergeWindowMs: 1000 } })
      await waitFor(() => !watching, 'policy off leaves a live watcher')
      assert.equal(notices.length, 0)
      return
    }
    const before = observations
    await call('readWorkspace', { includeConversation: false, panelOnly: true, presentationOnly: true })
    await assert.rejects(call('prepareBundle', { skill: 'missing' }))
    assert.equal(observations, before, 'panel polling and failed tools do not read the conversation')
    await prepare()
    await waitFor(() => observations > before, 'the Bundle action did not observe the open question')
    assert.equal((await state()).publicationQueue.pending[0]?.target.checkpoint, saved.commit)
    assert.equal(notices.length, 0)

    // Losing sight of the question is not an answer. Also cover a result for
    // another tool and a split JSONL append, without asking for conversation UI.
    const beforeBranch = observations
    await log({ type: 'user', uuid: 'branch', message: { content: [{ type: 'tool_result', tool_use_id: 'other' }] } })
    await prepare()
    await waitFor(() => observations > beforeBranch, 'the other branch was not observed')
    const beforePartial = observations
    await appendFile(f.options.transcriptPath, JSON.stringify({
      type: 'user', uuid: 'answer', parentUuid: 'q', sessionId: threadId, cwd: f.options.projectRoot,
      timestamp: new Date().toISOString(), message: { content: [
        { type: 'tool_result', tool_use_id: 'ask', content: 'Prototype' },
      ] },
    }))
    await prepare()
    await waitFor(() => observations > beforePartial, 'the incomplete log was not checked')
    assert.equal((await state()).publicationQueue.pending.length, 1)
    assert.equal(notices.length, 0)
    await appendFile(f.options.transcriptPath, '\n')
    if (!idle) await Promise.all([prepare(), prepare()])
    const delivered = await waitFor(s => Object.values(s.requests ?? {}).filter(r => r.status === 'completed').length === 3,
      'the answered publication remained pending')
    assert.equal(watching, false, 'a resolved Ask leaves no file watcher')
    assert.ok(Object.values(delivered.requests).every(r => r.revision.checkpoint === saved.commit))
    assert.equal(delivered.publicationQueue.pending.length, 0)
    assert.deepEqual(executed, ['inconsistencies', 'researchNeeds', 'questions'])
    const afterDelivery = observations
    await prepare()
    assert.equal(observations, afterDelivery, 'normal work does not re-read the conversation')
    assert.equal(Object.keys((await state()).requests).length, 3)
    assert.equal(notices.length, 0, 'automatic GRA never sends the main Agent a dispatch notice')
  } finally { await client.close(); await server.close(); await f.close() }
})
