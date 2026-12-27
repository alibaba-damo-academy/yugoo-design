import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const { register } = await import('tsx/esm/api'); register()
const { apply, producerPrompt } = await import('../src/dsh-design-execution-plugin.ts')
const { apply: registerTool, renderResult } = await import('../src/dsh-run-design-skill-tool.ts')
const { OFFICIAL_ADVISORY_PROFILES } = await import('../src/official-advisory-profiles.ts')
const { recentHumanContext, recentHumanEvidence, activeDesignWork } = await import('../src/dsh-advisory-context.ts')
const { captureDesignClarityScope, designClarityScopeDigest, renderDesignClarityUserContext } = await import('../src/design-clarity-context.ts')
const { default: DesignService } = await import('../src/design-service.ts')
const { DesignJournalStorage } = await import('../src/design-journal-storage.ts')
const { DesignAdvisoryJournal } = await import('../src/design-advisory-journal.ts')

// Real registered tool, controller, DesignService claim/settle and durable
// Journal. Stop at Producer entry, or capture the actual child followup.
// No model or publication is exercised.
const producerEntered = new Error('fixture: reached ordinary Producer')
const invocation = call => `design-${createHash('sha256').update('run_design_skill\0').update(call).digest('hex')}`
async function fixture(t, { handoff = 'none', pending = false, savedPanel = false, capturePrompt = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'advisory-start-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = new DesignJournalStorage(root), journal = new DesignAdvisoryJournal(storage)
  const skill = { name: 'sample', version: '1.0', title: { en: 'Sample', zh: '示例' },
    execution: { mode: 'subagent', handoff, ...(handoff === 'user_continue'
      ? { resumeAction: { routeId: 'continue', label: { en: 'Continue', zh: '继续' } } } : {}) } }
  const kit = { name: 'fixture', version: '1.0', skills: [skill], resources: {} }
  const project = { projectId: '5a6c7c2f-19d8-4329-9ce6-805a4820c7e9', root, designFilesRoot: root, kit: { name: kit.name } }
  const events = [{ type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { turn: 1, source: { kind: 'plugin' }, content: [{ type: 'text', text: 'Accepted advisory notice' }] } }]
  const agent = { options: {}, session: { id: 'conv', header: {}, requestHeader: () => ({}), snapshotEvents: () => [...events] } }
  const tools = new Map(), attempts = [], prompts = [], conclusions = [], hooks = new Map(), sections = []
  let revision = 'revision-1'
  const original = { title: 'Existing design' }, states = new Map([[revision, original]])
  const paths = pending || savedPanel ? ['sample/sample.json'] : []
  const stateAt = commit => states.get(commit) ?? original
  const bytesAt = (commit, path) => paths.includes(path) ? Buffer.from(JSON.stringify(stateAt(commit))) : undefined
  agent.ctx = { get: () => undefined, tools: { get: () => undefined }, agents: { create: async () => ({
    agent: { session: { snapshotEvents: () => [] }, followup(message) {
      prompts.push(message.content[0].text); throw producerEntered
    } }, dispose: async () => {},
  }) } }
  const design = Object.create(DesignService.prototype)
  Object.assign(design, {
    advisoryActionAttempts: new WeakMap(),
    withJournal: async (_agent, operation) => operation(root, 'conv', project),
    journals: {
      read: (_workspace, conversation) => storage.read(conversation),
      claimAdvisoryActionExecution: (_workspace, conversation, request) => journal.claimActionExecution(conversation, request),
      settleAdvisoryActionExecution: (_workspace, conversation, request) => journal.settleActionExecution(conversation, request),
    },
    assertProjectSelection() {}, notifyWorkspaceChange() {}, observeForegroundExecution: () => () => {}, foregroundExecutionStarted() {},
    kitForAgent: () => kit, requireKitForAgent: () => kit,
    projectForAgent: async () => project,
    registerClarityRuntime: () => () => {}, registerWorkspaceChangeListener: () => () => {},
    withProjectMutationFor: async (_agent, _project, operation) => operation(),
    runtimeDriverFor: () => ({ producer: { producerTools: [], ownsPath: () => true } }),
    designFilesForProject: async () => ({ head: async () => revision,
      sameDesignEvidenceAt: async (left, right) => states.has(left) && states.get(left) === states.get(right),
      listPathsAt: async () => paths, listWorktreePaths: async () => paths,
      readCurrentBytes: async (commit, path) => bytesAt(commit, path),
      readWorktreeBytes: async path => bytesAt(revision, path),
      auditInvocation: async () => ({ commit: revision }),
      readTextAt: async commit => JSON.stringify(stateAt(commit)),
      readPublishedSnapshot: async () => ({ checkpoint: revision, state: paths.length ? stateAt(revision) : undefined }),
      readLatestPublishedExecutionForSkillAt: async () => pending ? { execution: {
        invocationId: 'previous-run', bundleVersion: skill.version, stateStatus: 'pending', handoff,
      } } : undefined,
    }),
    executionAttemptsFor: () => attempts,
    renderDesignState: () => 'Existing design context',
    recordExecutionAttempt: (_agent, attempt) => { attempts.push(attempt); if (!capturePrompt) throw producerEntered },
  })
  apply({ design, tools: { register: tool => tools.set(tool.name, tool) },
    inject() {}, effect() {}, on(name, handler) { hooks.set(name, [...(hooks.get(name) ?? []), handler]) },
    systemPrompt: { section(section) { sections.push(section) }, variable() {} } }, {
    maxArtifactInputFiles: 10, maxArtifactInputPathBytes: 1024,
    maxArtifactInputFileBytes: 1024, maxArtifactInputTotalBytes: 10240,
  })
  async function accept(targetOverrides = {}, { id = 'advice-1', items, otherOwner = false } = {}) {
    const targets = [{ skillName: targetOverrides.skillName ?? 'sample', entityRefs: targetOverrides.entityRefs ?? ['finding-1'] }]
    if (otherOwner) targets.push({ skillName: 'other', entityRefs: ['shared', 'other-only'] })
    await journal.publish('conv', { schemaVersion: 2, id, profile: 'design.grounding/v1',
      resultRef: 'result-' + id, inputs: [{ source: 'design', revision: 'revision-1' }], kind: 'suggestion', attention: 'human-review',
      summary: 'Repair an evidenced discrepancy', items: items ?? [{ id: 'finding-1', title: 'Repair', detail: 'Existing facts disagree', references: [] }],
      acceptanceInstruction: 'Revise the owning Bundle', blocksConversation: false, authorizesDesignWrite: false,
      actionSpec: { kind: 'bundle-revisions', targets } })
    const entries = await journal.decide('conv', { advisoryId: id, decision: 'accepted' }, targets.map((target, index) => ({
      actionId: `bundle:${target.skillName}`, target: { kitName: 'fixture', kitVersion: '1.0', bundleVersion: '1.0',
        ...target, ...(index === 0 ? targetOverrides : {}) },
    })))
    return entries.find(entry => entry.advisory.id === id).actionReceipts[0].receiptId
  }
  async function execute(args = {}, call = 'call-1') {
    const turn = events.findLast(event => event.type === 'turn/start')?.data.turn ?? 1
    const payload = JSON.stringify({ name: 'sample', ...args })
    events.push({ type: 'assistant/message', data: { turn, step: 1,
      message: { content: [{ type: 'text', text: 'I will revise Sample and save the corrected design.' }] } } },
    { type: 'tool/call', data: { turn, step: 1, callId: call, name: 'run_design_skill', arguments: payload } })
    return tools.get('run_design_skill').execute(JSON.parse(payload), {
      agent, rootCallId: call, signal: new AbortController().signal, concludeTurn() { conclusions.push(call) },
    })
  }
  // Exercise the canonical tool's real claim and completion settlement, with
  // only the Owner/publication boundary stubbed. Restore the production
  // controller for the subsequent ordinary repair.
  async function completeAccepted(receiptId, call = 'accepted-root') {
    const productionTool = tools.get('run_design_skill')
    registerTool({ on() {}, tools: { register: tool => tools.set(tool.name, tool) } }, {
      async claimAdvisoryActionExecution(request) {
        const result = await design.claimAdvisoryActionExecution(request.agent, {
          receiptId: request.receiptId, proposedInvocationId: request.proposedInvocationId,
          skillName: request.name, bundleVersion: '1.0',
        })
        return { kind: 'action', claimed: result.claimed, attemptId: result.attemptId,
          effectiveInvocationId: result.effectiveInvocationId, state: result.action.state }
      },
      settleAdvisoryActionExecution: request => design.settleAdvisoryActionExecution(request.agent, request),
      run: async () => ({ kind: 'completed', summary: 'First Owner repair saved', projectRoot: root,
        stateRevision: 'revision-1', clarity: { status: 'pending', summary: 'Not assessed in this fixture' } }),
    })
    try {
      assert.equal((await execute({ advisoryReceiptId: receiptId }, call)).kind, 'completed')
      return (await storage.read('conv')).snapshot.advisories.flatMap(entry => entry.actionReceipts ?? [])
        .find(action => action.receiptId === receiptId)
    } finally { tools.set('run_design_skill', productionTool) }
  }
  async function claimContinue() {
    const turn = events.findLast(event => event.type === 'turn/start').data.turn
    const message = { id: 'accepted-continue-' + events.length, source: { kind: 'user' }, content: [{ type: 'text', text: 'Continue' }] }
    for (const handler of hooks.get('agent/inbox/claimed') ?? []) handler({ agent, message, turn })
    const signal = new AbortController().signal
    const assembly = { sections: sections.map(section => ({ name: section.name, text: '' })) }
    for (const handler of hooks.get('system-prompt/assemble') ?? []) await handler(assembly, { agent, signal }, async () => assembly)
    assert.match(assembly.sections.find(section => section.name === 'design:accepted-resume').text, /"routeId":"continue"/)
    events.push({ type: 'user/message', data: message })
  }
  return { journal, storage, kit, agent, events, attempts, prompts, conclusions, accept, execute, completeAccepted, design, claimContinue,
    changeRevision(value, sameEvidence) {
      states.set(value, sameEvidence ? stateAt(revision) : { title: 'Revised design' })
      revision = value
    } }
}

const resume = { action: { routeId: 'continue' } }
for (const currency of ['unchanged', 'records only', 'changed plan']) test(`actual controller revalidates a claimed continuation after a native return (${currency})`, async t => {
  const f = await fixture(t, { handoff: 'user_continue', pending: true })
  await f.claimContinue()
  f.events.push({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'user/message', data: { source: { kind: 'subagent-settled' }, content: [{ type: 'text', text: 'Child result' }] } })
  if (currency !== 'unchanged') f.changeRevision('revision-2', currency === 'records only')
  if (currency === 'changed plan') {
    const result = await f.execute(resume)
    assert.equal(result.kind, 'invalid')
    assert.match(result.summary, /no longer current|不再适用于/)
    assert.equal(f.attempts.length, 0)
  } else {
    await assert.rejects(f.execute(resume), error => error === producerEntered)
    assert.equal(f.attempts[0].invocationId, 'previous-run', 'resume the original accepted pending invocation')
  }
  assert.equal((await f.execute(resume, 'repeat')).kind, 'invalid', 'background return cannot replay the consumed claim')
})

for (const [shape, args] of [
  ['name only', {}],
  ['explicit', resume],
  ['explicit with defaults', { ...resume, revise_pending: false, supplement: {}, reconstruct: false }],
]) test(`a replaced plan cannot inherit the same human choice on first call or retry (${shape})`, async t => {
  const f = await fixture(t, { handoff: 'user_continue', pending: true })
  await f.claimContinue()
  f.changeRevision('revision-2', false)
  assert.equal((await f.execute(args, 'first')).kind, 'invalid')
  assert.equal((await f.execute(resume, 'retry')).kind, 'invalid')
  assert.equal(f.attempts.length, 0)
  await f.claimContinue()
  await assert.rejects(f.execute(resume, 'new-choice'), error => error === producerEntered)
  assert.equal(f.attempts.length, 1)
})

for (const hint of [false, true]) test(`explicit retries stay with the confirmed design after failure ${hint ? 'with' : 'without'} a hint`, async t => {
  const f = await fixture(t, { handoff: 'user_continue', pending: true })
  assert.equal((await f.execute(resume, 'notice-only')).kind, 'invalid')
  if (hint) await f.claimContinue()
  else f.events.push(human('Continue'))
  await assert.rejects(f.execute(resume, 'first'), error => error === producerEntered)
  f.changeRevision('records-only', true)
  await assert.rejects(f.execute(resume, 'repair'), error => error === producerEntered)
  f.changeRevision('revision-2', false)
  assert.equal((await f.execute(resume, 'stale')).kind, 'invalid')
  assert.deepEqual(f.attempts.map(attempt => attempt.invocationId), ['previous-run', 'previous-run'])
  f.events.push({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', data: { turn: 2 } }, human('Continue'))
  await assert.rejects(f.execute(resume, 'new-choice'), error => error === producerEntered)
})

test('accepted notice starts the ordinary Producer and failed receipt retries keep its logical invocation', async t => {
  const f = await fixture(t), receiptId = await f.accept()
  await assert.rejects(f.execute({ advisoryReceiptId: receiptId }), error => error === producerEntered)
  const first = (await f.storage.read('conv')).snapshot.advisories[0].actionReceipts[0]
  assert.equal(first.state, 'failed', 'real tool settles the deliberately stopped Producer')
  assert.equal(f.attempts[0].invocationId, first.logicalInvocationId)
  await assert.rejects(f.execute({ advisoryReceiptId: receiptId }, 'retry-call'), error => error === producerEntered)
  const retry = (await f.storage.read('conv')).snapshot.advisories[0].actionReceipts[0]
  assert.equal(retry.logicalInvocationId, first.logicalInvocationId)
  assert.notEqual(retry.attemptId, first.attemptId)
  assert.equal(f.attempts.length, 2)
  assert.equal(f.events.filter(event => event.type === 'user/message').every(event => event.data.source.kind === 'plugin'), true)
})

test('ordinary notices and accepted-but-unclaimed advice cannot start work', async t => {
  const f = await fixture(t)
  for (const accepted of [false, true]) {
    if (accepted) await f.accept()
    assert.equal((await f.execute()).kind, 'invalid')
    assert.equal(f.attempts.length, 0)
  }
})

test('the same active accepted turn can finish a partial Owner repair after its first completion', async t => {
  const f = await fixture(t), receiptId = await f.accept()
  const first = await f.completeAccepted(receiptId)
  assert.equal(first.state, 'completed')
  await assert.rejects(f.execute({ brief: 'Also correct the omitted source pointer' }, 'repair-root'), error => error === producerEntered)
  assert.equal(f.attempts.length, 1)
  assert.notEqual(f.attempts[0].invocationId, first.logicalInvocationId, 'ordinary repair has its own execution identity')
  assert.deepEqual((await f.storage.read('conv')).snapshot.advisories[0].actionReceipts[0], first,
    'continuation does not reclaim or rewrite the completed action receipt')
  assert.match((await f.execute({ advisoryReceiptId: receiptId }, 'explicit-replay')).summary, /already completed/)
  assert.equal(f.attempts.length, 1)
})

for (const boundary of ['ended-turn', 'new-turn', 'other-project', 'other-bundle', 'other-kit', 'kit-version',
  'bundle-version', 'missing-call', 'different-call-id', 'different-receipt', 'different-name', 'malformed-call', 'replayed-old-receipt']) {
  test(`completed accepted work cannot authorize an ordinary repair across ${boundary}`, async t => {
    const f = await fixture(t), receiptId = await f.accept()
    await f.completeAccepted(receiptId)
    let args = {}
    if (boundary === 'ended-turn') f.events.push({ type: 'turn/end', data: { turn: 1 } })
    if (boundary === 'new-turn') f.events.push({ type: 'turn/start', data: { turn: 2 } },
      { type: 'user/message', data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: 'Old accepted repair notice' }] } })
    if (boundary === 'other-bundle') {
      f.kit.skills.push({ ...f.kit.skills[0], name: 'other' }); args = { name: 'other' }
    }
    if (boundary === 'other-kit') f.kit.name = 'other'
    if (boundary === 'kit-version') f.kit.version = '2.0'
    if (boundary === 'bundle-version') f.kit.skills[0].version = '2.0'
    if (boundary === 'other-project') {
      const other = { ...await f.design.projectForAgent(), projectId: 'a55afbc0-4110-4338-947d-8c7727e05229' }
      f.design.projectForAgent = async () => other
      f.design.withJournal = async (_agent, operation) => operation(other.root, 'other-conversation', other)
    }
    if (boundary === 'missing-call') f.events.splice(2)
    if (boundary === 'different-call-id') f.events.find(event => event.type === 'tool/call').data.callId = 'unclaimed-call'
    if (boundary === 'different-receipt') f.events.find(event => event.type === 'tool/call').data.arguments =
      JSON.stringify({ name: 'sample', advisoryReceiptId: 'unrelated-receipt' })
    if (boundary === 'different-name') f.events.find(event => event.type === 'tool/call').data.arguments =
      JSON.stringify({ name: 'other', advisoryReceiptId: receiptId })
    if (boundary === 'malformed-call') f.events.find(event => event.type === 'tool/call').data.arguments = '{'
    if (boundary === 'replayed-old-receipt') {
      f.events.push({ type: 'turn/start', data: { turn: 2 } })
      assert.match((await f.execute({ advisoryReceiptId: receiptId }, 'explicit-replay')).summary, /already completed/)
    }
    if (boundary === 'other-kit') await assert.rejects(f.execute(args, 'repair-root'), /active Kit pin does not match/)
    else assert.equal((await f.execute(args, 'repair-root')).kind, 'invalid')
    assert.equal(f.attempts.length, 0)
  })
}

test('a running action for a different invocation cannot authorize this notice', async t => {
  const f = await fixture(t), receiptId = await f.accept()
  await f.journal.claimActionExecution('conv', { receiptId, proposedInvocationId: 'another-invocation' })
  assert.equal((await f.execute()).kind, 'invalid')
  assert.equal(f.attempts.length, 0)
})

for (const [field, value] of [['kitName', 'other'], ['kitVersion', '2.0'], ['skillName', 'other'], ['bundleVersion', '2.0']]) {
  test(`a receipt with a different ${field} cannot authorize the selected Bundle`, async t => {
    const f = await fixture(t), receiptId = await f.accept({ [field]: value })
    await assert.rejects(f.execute({ advisoryReceiptId: receiptId }), /does not authorize the requested exact Bundle/)
    await f.journal.claimActionExecution('conv', { receiptId, proposedInvocationId: invocation('call-1') })
    assert.equal((await f.execute()).kind, 'invalid', 'controller also checks the exact target, not just accepted/running')
    assert.equal(f.attempts.length, 0)
  })
}

test('completed and live running replay never reach the controller or start another Producer', async t => {
  const f = await fixture(t), receiptId = await f.accept()
  const claim = await f.design.claimAdvisoryActionExecution(f.agent, {
    receiptId, proposedInvocationId: 'already-running', skillName: 'sample', bundleVersion: '1.0',
  })
  assert.match((await f.execute({ advisoryReceiptId: receiptId })).summary, /currently running/)
  await f.design.settleAdvisoryActionExecution(f.agent, { receiptId, attemptId: claim.attemptId, state: 'completed' })
  assert.match((await f.execute({ advisoryReceiptId: receiptId }, 'replay')).summary, /already completed/)
  assert.equal(f.attempts.length, 0)
})

for (const handoff of ['must_edit', 'user_continue']) {
  test('observing an existing ' + handoff + ' cannot certify a new publication', async t => {
    const f = await fixture(t, { handoff, pending: true })
    f.events.push(human('What is planned?'))
    f.attempts.push({ projectId: '5a6c7c2f-19d8-4329-9ce6-805a4820c7e9',
      invocationId: 'previous-run', rootCallId: 'observe', skill: 'sample', role: 'worker',
      attemptId: 'old-worker', phase: 'completed' })
    const result = await f.execute({ brief: undefined }, 'observe')
    assert.equal(result.existingWait, true)
    assert.deepEqual(result.execution.integratedWorkerReceipts, [])
    assert.ok(result.execution.diagnostics.some(text => text.startsWith('No accepted publication belongs to this terminal result')))
  })

  test(`an accepted revision starts new work over an old ${handoff} gate`, async t => {
    const f = await fixture(t, { handoff, pending: true }), receiptId = await f.accept()
    await assert.rejects(f.execute({ advisoryReceiptId: receiptId, revise_pending: true }), error => error === producerEntered)
    assert.equal(f.attempts.length, 1)
  })
  test(`same-turn accepted repair remains a new revision over an old ${handoff} gate`, async t => {
    const f = await fixture(t, { handoff, pending: true }), receiptId = await f.accept()
    await f.completeAccepted(receiptId)
    await assert.rejects(f.execute({ revise_pending: true }, 'repair-root'), error => error === producerEntered)
    assert.equal(f.attempts.length, 1)
    if (handoff === 'user_continue') {
      assert.equal((await f.execute({ action: { routeId: 'continue' } }, 'independent-continue')).kind, 'invalid')
      assert.equal(f.attempts.length, 1, 'ordinary repair authority is not a human continue command')
    }
  })
}

test('accepted advisory cannot impersonate a separate current human continue action', async t => {
  const f = await fixture(t, { handoff: 'user_continue', pending: true }), receiptId = await f.accept()
  const result = await f.execute({ advisoryReceiptId: receiptId, action: { routeId: 'continue' } })
  assert.equal(result.kind, 'invalid')
  assert.match(result.summary, /requires a current human message/)
  assert.equal(f.attempts.length, 0)
})

for (const state of ['failed', 'completed']) {
  test(`a ${state} receipt with the same invocation is not an active claim`, async t => {
    const f = await fixture(t), receiptId = await f.accept()
    const claim = await f.journal.claimActionExecution('conv', { receiptId, proposedInvocationId: invocation('call-1') })
    await f.journal.settleActionExecution('conv', { receiptId, attemptId: claim.attemptId, state })
    assert.equal((await f.execute()).kind, 'invalid')
    assert.equal(f.attempts.length, 0)
  })
}

test('accepted revision cannot be mistaken for adopting a legacy panel save', async t => {
  const f = await fixture(t, { handoff: 'must_edit', pending: true }), receiptId = await f.accept()
  await f.storage.append('conv', { type: 'design/changed', data: {
    kit: 'fixture', version: '1.0', skill: 'sample', origin: 'panel',
    state: { title: 'Existing design' }, commit: 'revision-1',
  } })
  await assert.rejects(f.execute({ advisoryReceiptId: receiptId, revise_pending: true }), error => error === producerEntered)
  assert.equal(f.attempts.length, 1)
})

test('a newly accepted action cannot complete by acknowledging an older saved panel', async t => {
  const f = await fixture(t, { handoff: 'must_edit', savedPanel: true }), receiptId = await f.accept()
  await f.storage.append('conv', { type: 'design/changed', data: {
    kit: 'fixture', version: '1.0', skill: 'sample', origin: 'panel',
    state: { title: 'Existing design' }, commit: 'revision-1',
  } })
  const before = await f.storage.read('conv')
  await assert.rejects(f.execute({ advisoryReceiptId: receiptId }), error => error === producerEntered)
  assert.deepEqual(JSON.parse(f.events.findLast(event => event.type === 'tool/call').data.arguments),
    { name: 'sample', advisoryReceiptId: receiptId }, 'use the actual receipt-only request, without an implicit brief')
  assert.equal(f.attempts.length, 1)
  const after = await f.storage.read('conv')
  assert.equal(after.snapshot.advisories[0].actionReceipts[0].state, 'failed',
    'the stopped Producer must not settle the new work as completed')
  assert.equal(after.records.filter(event => event.type === 'design/changed').length,
    before.records.filter(event => event.type === 'design/changed').length)
  assert.deepEqual(f.conclusions, [])
})

test('a plain notice still acknowledges a saved panel without starting new work', async t => {
  const f = await fixture(t, { handoff: 'must_edit', savedPanel: true })
  await f.storage.append('conv', { type: 'design/changed', data: {
    kit: 'fixture', version: '1.0', skill: 'sample', origin: 'panel',
    state: { title: 'Existing design' }, commit: 'revision-1',
  } })
  assert.equal((await f.execute()).kind, 'completed')
  assert.equal(f.attempts.length, 0)
})

for (const consumed of [true, false]) {
  test(`accepted work preserves the prior must-edit consumption check (${consumed})`, async t => {
    const f = await fixture(t, { handoff: 'must_edit', savedPanel: true }), receiptId = await f.accept()
    const checks = []
    f.design.isExecutionHandoffConsumed = async (_agent, gate) => { checks.push(gate); return consumed }
    await f.storage.append('conv', { type: 'design/changed', data: {
      kit: 'fixture', version: '1.0', skill: 'sample', origin: 'agent',
      state: { title: 'Existing design' }, commit: 'revision-old',
      execution: { invocationId: 'previous-run', stateStatus: 'pending', handoff: 'must_edit' },
    } })
    await f.storage.append('conv', { type: 'design/changed', data: {
      kit: 'fixture', version: '1.0', skill: 'sample', origin: 'panel',
      state: { title: 'Existing design' }, commit: 'revision-1',
    } })
    await assert.rejects(f.execute({ advisoryReceiptId: receiptId }), error => consumed
      ? error === producerEntered : /panel save did not consume its exact must-edit gate/.test(String(error)))
    assert.equal(checks.length, 1)
    assert.equal(checks[0].invocationId, 'previous-run')
    assert.equal(checks[0].pin.stateRevision, 'revision-old')
    assert.equal(checks[0].panelStateRevision, 'revision-1')
    assert.equal(f.attempts.length, consumed ? 1 : 0)
    assert.equal((await f.storage.read('conv')).snapshot.advisories[0].actionReceipts[0].state, 'failed')
  })
}

function human(text, extraParts = []) {
  return { type: 'user/message', data: { source: { kind: 'user' },
    content: [{ type: 'text', text }, ...extraParts] } }
}

function questionReply(callId, custom, { name = 'ask_user_question', selected = [], isError = false, id = 'next' } = {}) {
  return [
    { type: 'tool/call', data: { turn: 1, step: 1, callId, name,
      arguments: JSON.stringify({ questions: [{ id: 'next', question: 'What would you like to design next?' }] }) } },
    { type: 'tool/result', data: { turn: 1, step: 1, message: { toolCallId: callId, isError,
      content: [{ type: 'text', text: JSON.stringify({ answers: [{ id, selected, ...(custom === undefined ? {} : { custom }) }] }) }] } } },
  ]
}

test('native question replies reach the Producer verbatim with question context and arrival order', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const custom = 'Functions, Agent capabilities and review/revision/handoff flows.\nKeep drafts; no code or unsupported cost assumptions.'
  f.events.push(human('Start Research'), ...questionReply('next-1', custom), human('Retain existing identifiers.'))
  assert.deepEqual((await f.execute({ brief: 'Only map functions' })).diagnostics, ['fixture: reached ordinary Producer'])
  const actual = JSON.parse(f.prompts[0].split('<current_user_request>\n')[1].split('\n</current_user_request>')[0])
  assert.deepEqual(actual, ['Start Research', { kind: 'question-answer', questionId: 'next',
    question: 'What would you like to design next?', selected: [], custom }, 'Retain existing identifiers.'])
  assert.match(f.prompts[0], /question context is Agent-authored/)
})

test('a selected native answer is human input without impersonating a direct continue command', async t => {
  const f = await fixture(t, { capturePrompt: true })
  f.events.push(...questionReply('selection', undefined, { selected: ['Map functions'] }))
  assert.deepEqual((await f.execute()).diagnostics, ['fixture: reached ordinary Producer'])
  assert.match(f.prompts[0], /Map functions/)
  const gated = await fixture(t, { handoff: 'user_continue', pending: true })
  gated.events.push(...questionReply('selection', undefined, { selected: ['Continue'] }))
  assert.equal((await gated.execute({ action: { routeId: 'continue' } })).kind, 'invalid')
})

test('only a matched successful native question answer counts, never generic tool content or old turns', async t => {
  for (const options of [{ name: 'read' }, { isError: true }, { id: 'unasked' }]) {
    const f = await fixture(t)
    f.events.push(...questionReply('not-human', 'Do work', options))
    assert.equal((await f.execute()).kind, 'invalid')
    assert.equal(f.attempts.length, 0)
  }
  const f = await fixture(t)
  f.events.unshift(...questionReply('old', 'Past answer'))
  f.events.push(...questionReply('empty', undefined))
  const orphan = questionReply('orphan', 'Unmatched answer')[1]
  f.events.push(orphan, { type: 'tool/result', data: { content: 'background activity' } })
  assert.equal((await f.execute()).kind, 'invalid')
})

test('native answer surface replacements do not duplicate human context', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const reply = questionReply('question-1', 'Keep the full goal')
  f.events.push(...reply, reply[1])
  assert.deepEqual((await f.execute()).diagnostics, ['fixture: reached ordinary Producer'])
  const actual = JSON.parse(f.prompts[0].split('<current_user_request>\n')[1].split('\n</current_user_request>')[0])
  assert.equal(actual.length, 1)
})

const entry = selection => ({ type: 'user/message', data: {
  source: { kind: 'yugoo-design', form: 'project-entry', selection }, content: [{ type: 'text', text: 'Project loaded' }],
} })

test('the same native answer and later steering reach execution, independent review and the assessment scope once', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const choice = questionReply('receipt', 'Only after approval', { selected: ['Email'] })
  f.events.push(human('Do not change recipients'), choice[0], entry('unchanged'))
  const prior = designClarityScopeDigest(f.events)
  f.events.push(choice[1], choice[1], human('Keep the existing layout'))
  await f.execute({ brief: undefined })
  const expected = JSON.parse(f.prompts[0].split('<current_user_request>\n')[1].split('\n</current_user_request>')[0])
  const scope = JSON.parse(renderDesignClarityUserContext(f.events))
  assert.deepEqual(scope.messages, expected)
  assert.notEqual(designClarityScopeDigest(f.events), prior)
  const actual = recentHumanContext(f.agent)
  assert.match(actual, /Do not change recipients.*Email.*Only after approval.*Keep the existing layout/s)
  assert.equal(actual.split('Only after approval').length, 2)
  f.events.push({ type: 'turn/end' }, { type: 'turn/start' }, human('继续'))
  assert.equal(recentHumanContext(f.agent), actual)
})

test('large native answers stay intact in the assignment and bounded in scope evidence', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const text = 'preserve-in-assignment-' + 'x'.repeat(6400) + '-latest-answer'
  f.events.push(...questionReply('decision', text))
  await f.execute({ brief: undefined })
  assert.ok(f.prompts[0].includes(text))
  const scope = JSON.parse(renderDesignClarityUserContext(f.events))
  assert.equal(scope.messages[0].kind, 'question-answer-excerpt')
  assert.ok(scope.messages[0].answer.endsWith('latest-answer'))
  assert.equal(scope.messages[0].answer.length, 6000)
  const review = recentHumanEvidence(f.agent)
  assert.ok(!review.userContext.includes('preserve-in-assignment'))
  assert.match(review.userContext, /What would you like to design next.*latest-answer/s)
  for (const capture of [review, captureDesignClarityScope(f.events)]) {
    const [answer] = JSON.parse(capture.readEarlierContext())
    assert.equal(answer.custom, text)
    assert.equal(answer.question, 'What would you like to design next?')
  }
})

test('compact review does not split a native answer or lose adjacent short corrections', () => {
  const answer = 'Only a mockup.' + '🌍'.repeat(3200) + '暂不支付！'
  const events = [{ type: 'turn/start' }, human('Buyer only.'), ...questionReply('long', answer), human('Keep English.')]
  const review = recentHumanEvidence({ session: { events } })
  assert.match(review.userContext, /Buyer only.*What would you like.*暂不支付.*Keep English/s)
  assert.ok(review.userContext.length <= 6000)
  const clarity = captureDesignClarityScope(events)
  assert.ok(clarity.userContext.messages[1].answer.isWellFormed() && review.userContext.isWellFormed())
  assert.equal(JSON.parse(review.readEarlierContext())[1].custom, answer)
  assert.equal(JSON.parse(clarity.readEarlierContext())[0].custom, answer)
})

function commandReceipt(action, receipt, name = 'design_command') {
  return [
    { type: 'tool/call', data: { name, callId: 'open', arguments: JSON.stringify({ action }) } },
    { type: 'tool/result', data: { message: { toolCallId: 'open', source: { kind: 'tool', callId: 'open' },
      content: [{ type: 'text', text: JSON.stringify(receipt) }] } } },
  ]
}

const original = '新建「交接复核·送回登记」。归还依据指接收记录编号或位置。取送方式另算，不增加完好检查。只用资料室 Kit。'
const revision = '取消上轮套件限制，按上轮业务要求设计功能模块，完成就停。'

function afterDiscovery(f, { initial = original, subject = '交接复核·送回登记', action = 'new', before = [], middle = [] } = {}) {
  const [call, result] = commandReceipt(action, { kind: 'success', sourceRevision: 4 })
  call.data.arguments = JSON.stringify({ action, argument: subject, kit: 'web_app' })
  f.events.push(...before, human(initial), ...commandReceipt('catalog', { kind: 'success' }, 'studio_customize'),
    { type: 'turn/end' }, ...middle, { type: 'turn/start', data: { turn: 2 } }, human(revision), call, result)
}

test('initial creation after discovery preserves the original limits separately from current authority', async t => {
  for (const supplement of [undefined, { earlier_decisions: original }]) {
    const f = await fixture(t, { capturePrompt: true })
    afterDiscovery(f)
    await f.execute(supplement ? { supplement } : {})
    const prompt = f.prompts[0]
    assert.deepEqual(JSON.parse(prompt.split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), [revision])
    assert.match(prompt, /<earlier_context>.*context only.*Later corrections override/s)
    for (const view of [prompt, recentHumanContext(f.agent)]) {
      assert.equal(view.split(original).length, 2)
      assert.ok(view.indexOf(revision) > view.indexOf(original))
    }
    assert.deepEqual(JSON.parse(renderDesignClarityUserContext(f.events)).messages, [original, revision])
  }
})

test('first creation carries direct prior input with or without discovery tools across the former JSON cutoff', async t => {
  for (const length of [5748, 5749, 6000, 6001, 6004]) {
    const f = await fixture(t, { capturePrompt: true })
    const initial = original.padEnd(length - 4, '界')
    assert.equal(JSON.stringify([initial]).length, length)
    afterDiscovery(f, { initial })
    if (length === 6001 || length === 6004) f.events.splice(f.events.findIndex(e => e.type === 'tool/call'), 2)
    await f.execute()
    for (const view of [f.prompts[0], recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
      assert.ok(view.includes(initial) && view.indexOf(revision) > view.indexOf(initial), String(length))
    }
    assert.deepEqual(JSON.parse(f.prompts[0].split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), [revision])
  }
})

test('oversized earlier input keeps attributed ends and does not swallow an exact caller supplement', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const initial = 'Keep the receipt.' + '😀'.repeat(8000) + 'No inspection.'
  afterDiscovery(f, { initial })
  await f.execute({ supplement: { earlier_decisions: initial } })
  assert.equal(JSON.parse(renderDesignClarityUserContext(f.events)).earlierMessagesOmitted, true)
  const background = f.prompts[0].split('</earlier_context>')[0]
  for (const view of [background, recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
    assert.match(view, /Keep the receipt.*omitted.*No inspection/s)
    assert.ok(view.length < 7000 && view.isWellFormed())
  }
  assert.ok(f.prompts[0].includes('earlier_decisions:\n' + initial))
  assert.equal(f.prompts[0].split(initial).length, 2)
})

test('prior messages displaced by the current turn remain accessible to the evaluator', async t => {
  const f = await fixture(t)
  afterDiscovery(f)
  const extra = Array.from({ length: 7 }, (_, i) => 'Decision ' + i)
  f.events.splice(f.events.findIndex(e => e.type === 'turn/end'), 0, ...extra.map(text => human(text)))
  const scope = captureDesignClarityScope(f.events)
  assert.deepEqual(scope.userContext.messages, [...extra, revision])
  assert.equal(scope.userContext.earlierMessagesOmitted, true)
  assert.deepEqual(JSON.parse(scope.readEarlierContext()), [original, ...extra])
})

test('DSH review and assessment keep whitespace in original human text blocks', () => {
  const first = '    Code from the brief:  ' + 'x'.repeat(6100) + '  '
  const last = '  keep trailing spaces   '
  const events = [{ type: 'turn/start' }, human(first, [{ type: 'text', text: last }]), human('  保存并继续  ')]
  const review = recentHumanEvidence({ session: { events } })
  const assessment = captureDesignClarityScope(events)
  for (const captured of [review, assessment]) {
    const original = JSON.parse(captured.readEarlierContext())
    assert.equal(original.length, 1)
    assert.ok(original[0] === first + '\n' + last)
  }
  assert.equal(assessment.userContext.messages.length, 1)
  events[1].data.content[0].text = first.trimStart()
  assert.notEqual(designClarityScopeDigest(events), assessment.scopeDigest)
})

test('DSH assessment can recover displaced input from the same turn without admitting another turn', () => {
  const previous = [{ type: 'turn/start' }, human('Earlier unconnected task'), { type: 'turn/end' }]
  const visible = Array.from({ length: 7 }, (_, i) => 'Choice ' + i)
  const large = 'y'.repeat(6400)
  const events = [...previous, { type: 'turn/start' }, human('Keep original wording'),
    human('Allow review only'), human(large), ...visible.map(text => human(text))]
  const assessment = captureDesignClarityScope(events)
  assert.equal(assessment.userContext.messages.length, 8)
  assert.deepEqual(assessment.userContext.messages.slice(1), visible)
  assert.deepEqual(JSON.parse(assessment.readEarlierContext()).map(v => v === large ? 'long' : v),
    ['Keep original wording', 'Allow review only', 'long'])
  events[4] = human('Use revised wording')
  assert.notEqual(designClarityScopeDigest(events), assessment.scopeDigest)
  events.splice(6, 1)
  const displaced = captureDesignClarityScope(events)
  assert.deepEqual(JSON.parse(displaced.readEarlierContext()), ['Use revised wording'])
  events.splice(4, 1)
  assert.equal(captureDesignClarityScope(events).readEarlierContext, undefined)
})

test('opening input and displaced steering remain ordered exactly once until cancellation or a new project', async t => {
  const f = await fixture(t)
  const initial = '  First request ' + 'a'.repeat(6100)
  afterDiscovery(f, { initial })
  const edits = Array.from({ length: 9 }, (_, i) => 'Decision ' + i)
  f.events.push(...edits.map(text => human(text)))
  const snapshot = captureDesignClarityScope(f.events)
  assert.deepEqual(snapshot.userContext.messages, edits.slice(1))
  assert.deepEqual(JSON.parse(snapshot.readEarlierContext()), [initial, revision, edits[0]])
  f.events.push({ type: 'turn/end', data: { reason: { kind: 'cancelled' } } }, { type: 'turn/start' }, human('Different task'))
  assert.deepEqual(captureDesignClarityScope(f.events).userContext.messages, ['Different task'])
  assert.equal(captureDesignClarityScope(f.events).readEarlierContext, undefined)
  f.events.push({ type: 'turn/end' }, { type: 'turn/start' }, entry('changed'), human('New scope'))
  assert.deepEqual(captureDesignClarityScope(f.events).userContext.messages, ['New scope'])
  assert.deepEqual(JSON.parse(snapshot.readEarlierContext()), [initial, revision, edits[0]])
})

test('a changed decision before the last 6000 characters changes both assessments and stays readable', () => {
  const tail = 'x'.repeat(6100) + 'Only list buyer functions.'
  const request = 'Expiry is undecided. ' + tail
  const events = [{ type: 'turn/start' }, human(request)]
  const agent = { session: { events } }
  const review = recentHumanEvidence(agent)
  const clarity = captureDesignClarityScope(events)
  events[1] = human('Cancel after expiry. ' + tail)
  assert.notEqual(captureDesignClarityScope(events).scopeDigest, clarity.scopeDigest)
  assert.notEqual(recentHumanEvidence(agent).userContext, review.userContext)
  assert.equal(clarity.userContext.earlierMessagesOmitted, true)
  assert.match(review.userContext, /read_design_context/)
  assert.ok(review.userContext.includes(clarity.userContext.earlierSource))
  for (const value of [review.userContext, clarity.userContext.messages[0]]) {
    assert.ok(value.length <= 6000 && value.includes('Expiry is undecided.') && value.includes('Only list buyer functions.'))
  }
  for (const capture of [review, clarity]) assert.deepEqual(JSON.parse(capture.readEarlierContext()), [request])
})

test('a compact review keeps the complete current turn when several short messages exceed its budget', () => {
  const first = 'Only the buyer. ' + 'a'.repeat(3600)
  const last = 'b'.repeat(3500) + 'No prototype.'
  const events = [{ type: 'turn/start' }, human(first), human('Save & continue'),
    { type: 'user/message', data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: 'Not a decision' }] } },
    human(last)]
  const review = recentHumanEvidence({ session: { events } })
  assert.deepEqual(JSON.parse(review.readEarlierContext()), [first, last])
  assert.deepEqual(captureDesignClarityScope(events).userContext.messages, [first, last])
  const exact = 'c'.repeat(6000)
  const complete = recentHumanEvidence({ session: { events: [human(exact)] } })
  assert.equal(complete.userContext, exact)
  assert.equal(complete.readEarlierContext, undefined)
})

function checkReviewInput(review) {
  for (const profile of Object.values(OFFICIAL_ADVISORY_PROFILES)) {
    const input = { schemaVersion: 1, runId: 'test', resultId: 'test', facetRefs: [],
      pins: [{ source: 'design-project', revision: 'sample' }], userContextSummary: review.userContext }
    assert.equal(profile.parseInput(input).userContextSummary, review.userContext)
  }
}

test('combined review evidence fits all profiles even when short inputs expand in JSON', async t => {
  const resume = recentHumanEvidence({ session: { events: [human(' '.repeat(8200) + '继续')] } })
  assert.equal(resume.userContext, '继续')
  checkReviewInput(resume)
  for (const [first, current] of [
    ['  Start' + 'a'.repeat(4600) + 'End', 'First' + 'b'.repeat(4500) + 'Last'],
    ['  Start' + '\n"'.repeat(2600) + 'End', 'First correction Last'],
  ]) {
    const f = await fixture(t)
    afterDiscovery(f, { initial: first })
    f.events.findLast(e => e.data?.source?.kind === 'user').data.content[0].text = current
    const review = recentHumanEvidence(f.agent)
    checkReviewInput(review)
    assert.match(review.userContext, /Start.*End.*First.*Last/s)
    assert.ok(review.userContext.isWellFormed())
    const recovered = JSON.parse(review.readEarlierContext())
    assert.ok(recovered[0] === first)
    assert.ok(review.userContext.includes(current) || recovered[1] === current)
  }
})

test('earlier and current omissions use one ordered source within the selected project', async t => {
  const f = await fixture(t)
  const first = 'Keep the receipt.' + 'x'.repeat(7000)
  const current = 'Reserve stock only.' + '😀'.repeat(6100) + ' No real payments.'
  afterDiscovery(f, { initial: first })
  f.events.findLast(e => e.data?.source?.kind === 'user').data.content[0].text = current
  const review = recentHumanEvidence(f.agent)
  const assessment = captureDesignClarityScope(f.events)
  checkReviewInput(review)
  assert.equal((review.userContext.match(/read_design_context/g) ?? []).length, 1)
  for (const capture of [review, assessment]) assert.deepEqual(JSON.parse(capture.readEarlierContext()), [first, current])
  assert.ok(review.userContext.isWellFormed() && assessment.userContext.messages.every(item => item.isWellFormed()))
})

test('an omitted middle remains readable without a caller summary and participates in freshness', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const initial = 'x'.repeat(7200) + 'Preserve this exact rule.' + 'z'.repeat(6500)
  afterDiscovery(f, { initial })
  await f.execute()
  const review = recentHumanEvidence(f.agent)
  const assessment = captureDesignClarityScope(f.events)
  const ref = assessment.userContext.earlierSource
  assert.match(ref, /^[a-f0-9]{64}$/)
  for (const prompt of [f.prompts[0], review.userContext]) {
    assert.ok(prompt.includes(ref) && prompt.includes('read_design_context'))
    assert.ok(!prompt.includes('Preserve this exact rule.'))
  }
  f.events.find(e => e.data?.source?.kind === 'user').data.content[0].text = initial.replace('exact', 'other')
  assert.notEqual(designClarityScopeDigest(f.events), assessment.scopeDigest)
  assert.notEqual(recentHumanContext(f.agent), review.userContext)
  for (const captured of [review, assessment]) assert.deepEqual(JSON.parse(captured.readEarlierContext()), [initial])
})

test('prior answers preserve attribution and short corrections around long evidence', async t => {
  const f = await fixture(t, { capturePrompt: true })
  afterDiscovery(f)
  f.events.splice(f.events.findIndex(e => e.type === 'turn/end'), 0,
    ...questionReply('answer', 'Keep date.' + 'x'.repeat(7500) + 'Never refund.'), human('Only the title.'))
  await f.execute()
  for (const view of [f.prompts[0], recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
    assert.ok(view.includes(original))
    assert.match(view, /question-answer-excerpt.*What would you like.*Keep date.*omitted.*Never refund.*Only the title.*取消上轮/s)
  }
})

test('an in-scope repair after assessment uses the current human request and an ordinary owner call', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const scope = 'Only the title and the date.'
  const correction = 'Complete the missing date.'
  f.events.push(human(scope), ...commandReceipt('report', { nextGap: 'Replace the whole design.' }, 'report_design_clarity'))
  await f.execute({ supplement: { coordination: correction } }, 'owner-repair')
  assert.match(f.prompts[0], /<current_user_request>.*Only the title and the date.*<caller_task_plan>.*coordination:.*Complete the missing date/s)
  assert.doesNotMatch(f.prompts[0], /Replace the whole design/)
  f.events.push({ type: 'turn/end' }, { type: 'turn/start', data: { turn: 2 } },
    ...commandReceipt('report', { nextGap: correction }, 'report_design_clarity'))
  assert.equal((await f.execute({ supplement: { coordination: correction } }, 'assessment-only')).kind, 'invalid')
  assert.equal(f.prompts.length, 1)
})

test('the project may be named or renamed after discovery', async t => {
  for (const initial of [original, original.slice(original.indexOf('归还依据'))]) {
    const f = await fixture(t, { capturePrompt: true })
    afterDiscovery(f, { initial, subject: 'New name' })
    await f.execute()
    for (const view of [f.prompts[0], recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
      assert.ok(view.includes(initial) && view.includes(revision))
    }
  }
})

test('an intervening turn exposes at most one preceding unassigned brief on demand, never as current input', async t => {
  for (const interrupted of [false, true]) {
    const f = await fixture(t, { capturePrompt: true })
    afterDiscovery(f, { middle: [{ type: 'turn/start' }, human('请稍等'), { type: 'turn/end' }] })
    if (interrupted) f.events.find(e => e.type === 'turn/end').data = { reason: { kind: 'canceled' } }
    await f.execute()
    assert.ok(!f.prompts[0].includes(original))
    assert.equal(f.prompts[0].includes('read_design_context'), !interrupted)
    for (const captured of [recentHumanEvidence(f.agent), captureDesignClarityScope(f.events)]) {
      if (interrupted) assert.equal(captured.readEarlierContext, undefined)
      else assert.deepEqual(JSON.parse(captured.readEarlierContext()), [original, '请稍等'])
    }
  }
})

test('a same-name switch or an intervening topic does not rebind discovery', async t => {
  for (const options of [{ before: [entry('changed')] }, { action: 'open' },
    { action: 'close' }, { middle: [{ type: 'turn/start' }, human('Leave it. Different task.'), { type: 'turn/end' }] }]) {
    const f = await fixture(t, { capturePrompt: true })
    afterDiscovery(f, options)
    await f.execute()
    if (!options.middle) {
      assert.equal(recentHumanEvidence(f.agent).readEarlierContext, undefined)
      assert.equal(captureDesignClarityScope(f.events).readEarlierContext, undefined)
    }
    for (const view of [f.prompts[0], recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
      assert.ok(!view.includes(original))
    }
  }
})

const originalAnswer = { kind: 'question-answer', questionId: 'next',
  question: 'What would you like to design next?', selected: [], custom: '  Only a lead returns it.\nThe designer resubmits.  ' }
const contextDigest = input => createHash('sha256').update(JSON.stringify(input)).digest('hex')
const publishChange = (f, id, skill = 'sample') => f.storage.append('conv', { type: 'design/changed', data: {
  kit: 'fixture', version: '1.0', skill, origin: 'agent',
  state: { title: 'Existing design' }, commit: id,
  execution: { invocationId: invocation(id), stateStatus: 'complete', handoff: 'none' },
} })

async function publishedDecision(f, { skill = 'sample', interrupted = false } = {}) {
  const call = callId => ({ type: 'tool/call', data: { name: 'run_design_skill', callId, arguments: JSON.stringify({ name: skill }) } })
  const end = { type: 'turn/end' }
  const next = turn => ({ type: 'turn/start', data: { turn } })
  f.events.push(...questionReply('original', originalAnswer.custom), call('published'), end, { type: 'session/end-seed', data: {} },
    next(2), human('Read status only'), call('unpublished'), interrupted ? { type: 'turn/end', data: { reason: { kind: 'canceled' } } } : end,
    next(3), { type: 'user/message', data: { source: { kind: 'plugin' }, content: [] } }, call('repair'), end, next(4))
  for (const id of ['published', 'repair']) await publishChange(f, id, skill)
  return contextDigest([originalAnswer])
}

for (const via of ['accepted finding', 'human correction']) {
  test(via + ' can retrieve the original answer behind the last human-directed publication without replaying the conversation', async t => {
    const f = await fixture(t, { capturePrompt: true })
    const source = await publishedDecision(f)
    const args = via === 'accepted finding' ? { advisoryReceiptId: await f.accept() } : {}
    if (!args.advisoryReceiptId) f.events.push(human('Keep the original division of work.'))
    await f.execute({ ...args, supplement: { coordination: 'Caller proposes changing just the text.' } })
    const prompt = f.prompts[0]
    assert.ok(prompt.includes('read_design_context') && prompt.includes(source))
    assert.doesNotMatch(prompt, /Only a lead|Read status only/)
    assert.match(prompt, /Caller proposes changing just the text/)
    if (args.advisoryReceiptId) {
      assert.match(prompt, /<accepted_evidence>/)
      assert.doesNotMatch(prompt, /<current_user_request>/)
    } else assert.match(prompt, /<current_user_request>.*Keep the original division of work/s)
  })
}

for (const boundary of ['unrelated owner', 'canceled', 'new project', 'new session']) {
  test('prior publication context respects ' + boundary, async t => {
    const f = await fixture(t, { capturePrompt: true })
    const source = await publishedDecision(f, { skill: boundary === 'unrelated owner' ? 'other' : 'sample', interrupted: boundary === 'canceled' })
    if (boundary === 'new project') f.events.push({ type: 'user/message', data: {
      source: { kind: 'yugoo-design', form: 'project-entry', selection: 'changed' }, content: [] } })
    if (boundary === 'new session') f.events.splice(-1, 0, { type: 'session/end-seed', data: { inherited: true } })
    f.events.push(human('Keep the original division of work.'))
    await f.execute()
    assert.ok(!f.prompts[0].includes(source))
    assert.doesNotMatch(f.prompts[0], /read_design_context|Only a lead|Read status only/)
  })
}

for (const reopened of [false, true]) {
  test('a revision still refers to the original publication after another correction, reopened=' + reopened, async t => {
    const f = await fixture(t, { capturePrompt: true })
    await publishedDecision(f)
    const correction = 'Correct the roles according to my original answer.'
    f.events.push(human(correction), { type: 'tool/call', data: {
      name: 'run_design_skill', callId: 'correction', arguments: JSON.stringify({ name: 'sample' }),
    } }, human('Unrelated later steering'), { type: 'turn/end' })
    if (reopened) f.events.push({ type: 'session/end-seed', data: {} })
    f.events.push({ type: 'turn/start', data: { turn: 5 } }, human('Keep all return reasons.'))
    await publishChange(f, 'correction')
    await f.execute()
    const prompt = f.prompts[0]
    const expected = [originalAnswer, correction]
    if (!reopened) expected.push('Unrelated later steering') // Already present in the adjacent turn.
    assert.ok(prompt.includes(contextDigest(expected)))
    assert.doesNotMatch(prompt, /Only a lead|Read status only/)
    assert.match(prompt, /<current_user_request>.*Keep all return reasons/s)
  })
}

test('a same-project correction keeps prior work and native answers as background only', async t => {
  const f = await fixture(t, { capturePrompt: true })
  f.events.push(human('Only adjust the receipt.'), ...questionReply('receipt', 'Keep the number'),
    { type: 'tool/call', data: { name: 'run_design_skill', callId: 'old', arguments: '{}' } },
    { type: 'turn/end' }, { type: 'turn/start', data: { turn: 2 } }, human('Use the revised date.'))
  await f.execute()
  for (const view of [f.prompts[0], recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
    assert.match(view, /Only adjust the receipt.*Keep the number.*Use the revised date/s)
  }
})

test('a canceled discovery turn cannot supply the new project with abandoned requirements', async t => {
  const f = await fixture(t, { capturePrompt: true })
  afterDiscovery(f)
  f.events.find(event => event.type === 'turn/end').data = { reason: { kind: 'canceled' } }
  await f.execute()
  for (const view of [f.prompts[0], recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
    assert.ok(view.includes(revision) && !view.includes(original))
  }
})

test('canceling work after creation or on the same project drops its background in every role', async t => {
  for (const created of [true, false]) {
    const f = await fixture(t, { capturePrompt: true })
    if (created) afterDiscovery(f)
    else f.events.push(human(original))
    f.events.push({ type: 'tool/call', data: { name: 'run_design_skill', callId: 'abandoned', arguments: '{}' } },
      { type: 'turn/end', data: { reason: { kind: 'canceled' } } }, { type: 'turn/start', data: { turn: 3 } }, human('继续'))
    await f.execute()
    assert.equal(recentHumanContext(f.agent), '继续')
    assert.deepEqual(JSON.parse(renderDesignClarityUserContext(f.events)).messages, ['继续'])
    assert.ok(!f.prompts[0].includes(original) && !f.prompts[0].includes(revision))
  }
})

test('new work after a bare continue keeps background without replacing the control text', async t => {
  const f = await fixture(t, { capturePrompt: true })
  afterDiscovery(f)
  f.events.push({ type: 'tool/call', data: { name: 'run_design_skill', callId: 'previous', arguments: '{}' } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } }, { type: 'turn/start', data: { turn: 3 } }, human('继续'))
  await f.execute()
  for (const view of [f.prompts[0], recentHumanContext(f.agent), renderDesignClarityUserContext(f.events)]) {
    assert.ok(view.includes(original) && view.includes(revision))
  }
  assert.deepEqual(JSON.parse(f.prompts[0].split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), ['继续'])
})

test('bound command receipts and slash entries keep the opening request and subsequent corrections only', async t => {
  for (const boundary of [[entry('changed')], commandReceipt('open', { kind: 'success', sourceRevision: 2 }),
    commandReceipt('new', { kind: 'error', createdProjectId: 'allocated', sourceRevision: 3 })]) {
    const f = await fixture(t, { capturePrompt: true })
    const [ask, late] = questionReply('before', 'Do not transfer this answer.')
    const first = 'Open another project and edit only its cover'
    const correction = 'Use blue'
    f.events.push(human('Private details of previous project'), ask, human(first), ...boundary, late, human(correction))
    const expected = [first, correction]
    assert.deepEqual(JSON.parse(renderDesignClarityUserContext(f.events)).messages, expected)
    assert.equal(recentHumanContext(f.agent), expected.join('\n'))
    await f.execute()
    assert.deepEqual(JSON.parse(f.prompts[0].split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), expected)
  }
})

test('the actual reconstruction command authorizes work without forwarding its generated method or a second root', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const sourceRoot = '/archive/旧 业务'
  f.design.inspectReconstructionSource = async () => ({ sourceRoot })
  f.kit.skills[0].metadata = { schemaYaml: 'type: object', validationYaml: 'rules: []' }
  const task = entry('changed')
  task.data.source.command = 'reconstruct ' + sourceRoot
  task.data.content = [{ type: 'text', text: 'Generated task method ' + sourceRoot }]
  f.events.push(human('Do not carry me from the previous project'), task)
  const result = await f.execute({ reconstruct: true, reconstruction_source_root: sourceRoot, supplement: { evidence: 'Inspect navigation' } })
  assert.ok(f.prompts[0], JSON.stringify(result))
  assert.match(f.prompts[0], /<current_user_request>\n\["\/yugoo reconstruct"\]/)
  assert.match(f.prompts[0], /Inspect navigation/)
  assert.doesNotMatch(f.prompts[0], /Generated task method|previous project/)
  assert.equal(f.prompts[0].split(sourceRoot).length, 2)
})

test('selection boundaries follow unconsumed direct input, independent of the number of switches', async t => {
  const close = commandReceipt('close', { kind: 'success', sourceRevision: 11 })
  const open = commandReceipt('open', { kind: 'success', sourceRevision: 12 })
  const first = 'Close the old project, open the new one and edit its cover'
  const f = await fixture(t, { capturePrompt: true })
  f.events.push(human(first), ...close, ...open)
  assert.equal(recentHumanContext(f.agent), first)
  await f.execute()
  assert.ok(f.prompts[0].includes(first))
  f.events.push({ type: 'tool/result', data: { message: { toolCallId: 'call-1' } } })
  f.events.push(...commandReceipt('open', { kind: 'success', sourceRevision: 13 }))
  assert.equal(recentHumanContext(f.agent), undefined)
  assert.equal(renderDesignClarityUserContext(f.events), undefined)
  f.events.push(human('Update the new project'))
  assert.equal(recentHumanContext(f.agent), 'Update the new project')
  await f.execute({}, 'task-2')
  f.events.push(human('Open the archive and revise its title'),
    { type: 'tool/result', data: { message: { toolCallId: 'task-2' } } }, ...close, ...open)
  assert.equal(recentHumanContext(f.agent), 'Open the archive and revise its title')
})

test('a bare continuation preserves review context until the project changes', async () => {
  const call = callId => ({ type: 'tool/call', data: { name: 'run_design_skill', callId, arguments: '{}' } })
  for (const control of ['继续。', 'Ｃｏｎｔｉｎｕｅ！', ' Continue... ']) {
    const events = [{ type: 'turn/start' }, human('Check the original scope'), call('before'),
      { type: 'turn/end' }, { type: 'turn/start' }, human(control), call('after')]
    assert.equal(recentHumanContext({ session: { events } }), 'Check the original scope')
    events.splice(-1, 1, entry('changed'))
    assert.equal(recentHumanContext({ session: { events } }), undefined)
  }
})

test('reopening, failures without a selection and unrelated receipts do not cut off user answers', () => {
  for (const unchanged of [commandReceipt('open', { kind: 'success' }),
    commandReceipt('open', { kind: 'error', sourceRevision: 2 }),
    commandReceipt('kit', { kind: 'success', sourceRevision: 2 }),
    commandReceipt('open', { kind: 'success', sourceRevision: 2 }, 'other')]) {
    const [ask, reply] = questionReply('choice', 'Retain the customer ID.')
    const events = [{ type: 'turn/start' }, ask, ...unchanged, reply]
    assert.match(recentHumanContext({ session: { events } }), /Retain the customer ID/)
  }
})

test('a previous project continuation cannot authorize a pending revision in another project', async t => {
  for (const boundary of [[entry('changed')], commandReceipt('open', { kind: 'success', sourceRevision: 2 })]) {
    const f = await fixture(t, { handoff: 'must_edit', pending: true })
    f.events.push(human('Continue'), ...boundary)
    assert.equal((await f.execute({ revise_pending: true })).kind, 'await_user')
    assert.equal(f.attempts.length, 0)
  }
})

test('an old or late native answer cannot follow a changed project into any role', async t => {
  for (const late of [true, false]) {
    const f = await fixture(t)
    const [ask, response] = questionReply('old', 'Private choice')
    f.events.push(ask, ...(late ? [entry('changed'), response] : [response, entry('changed')]))
    assert.equal(recentHumanContext(f.agent), undefined)
    assert.equal(renderDesignClarityUserContext(f.events), undefined)
    assert.equal((await f.execute()).kind, 'invalid')
    assert.equal(f.attempts.length, 0)
  }
})

test('current work and assessment history stop at a new selection while retaining the opening request', async () => {
  const events = [{ type: 'turn/start' }, human('Other project'), { type: 'turn/end' },
    { type: 'turn/start' }, human('Open the new project and design a library'),
    { type: 'tool/call', data: { name: 'run_design_skill', callId: 'work', arguments: '{"name":"task","missing_context":"Old notes"}' } }]
  const agent = { status: 'running', session: { events } }
  assert.equal(activeDesignWork(agent).brief, 'Old notes')
  for (const event of [{ type: 'turn/end' }, { type: 'turn/start' },
    { type: 'tool/result', data: { message: { toolCallId: 'work' } } },
    { type: 'tool/result', data: { message: { source: { callId: 'work' } } } }]) {
    events.push(event)
    assert.equal(activeDesignWork(agent), undefined)
    events.pop()
  }
  events.push(entry('changed'))
  assert.equal(activeDesignWork(agent), undefined)
  assert.deepEqual(JSON.parse(renderDesignClarityUserContext(events)).messages, ['Open the new project and design a library'])
})

test('a later instruction, answer or project switch supersedes an earlier control', async t => {
  for (const newer of [[human('Stop and wait')], [entry('changed')], questionReply('later', 'Revise first'),
    [{ type: 'turn/end', data: { turn: 1 } }]]) {
    const f = await fixture(t, { handoff: 'user_continue', pending: true })
    f.events.push(human('Continue'), ...newer)
    assert.equal((await f.execute({ action: { routeId: 'continue' } })).kind, 'invalid')
    assert.equal(f.attempts.length, 0)
  }
})

test('a self-contained edit reaches the actual Producer once with exact whitespace and no caller plan', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const user = 'Append “  Δ😀\n第二行。 ” verbatim to the outcome. Keep all other fields.'
  f.events.push(human(user))
  assert.deepEqual((await f.execute({ brief: undefined })).diagnostics, ['fixture: reached ordinary Producer'])
  const [prompt] = f.prompts
  assert.deepEqual(JSON.parse(prompt.split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), [user])
  assert.equal(prompt.split(JSON.stringify(user)).length, 2)
  assert.doesNotMatch(prompt, /<caller_task_plan>/)
})

test('a later owner receives the whole turn and a separate assignment after a targeted correction', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const opening = entry('changed')
  opening.data.source.command = 'migrate /archive'
  const steering = 'Fix the links in the report. Preserve identifiers everywhere. Continue the rest as planned.'
  f.events.push(opening, human(steering),
    { type: 'tool/call', data: { name: 'run_design_skill', callId: 'report', arguments: '{"name":"report"}' } },
    { type: 'tool/result', data: { message: { toolCallId: 'report', content: [{ type: 'text', text: 'Prior save receipt' }] } } })
  const coordination = 'Report links already saved. Validate and publish the staged Sample.'
  await f.execute({ supplement: { coordination } }, 'sample')
  const [prompt] = f.prompts
  assert.match(prompt, /whole parent turn.*\n<current_user_request>/)
  assert.deepEqual(JSON.parse(prompt.split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]),
    ['/yugoo migrate /archive', steering])
  assert.ok(prompt.includes(`<caller_task_plan>\ncoordination:\n${coordination}\n</caller_task_plan>`))
  assert.match(prompt, /shared constraints.*original targets.*Continue.*assignment.*another result/)
  assert.doesNotMatch(prompt, /Prior save receipt/)
})

test('literal values come from human input even if a caller rephrases their boundaries', () => {
  const currentUserInput = ['Append “Δ” verbatim.', 'Correction: append “  Δ\n ” verbatim.']
  const brief = 'Append “ Δ ” for readability.'
  for (const mode of ['main', 'subagent']) {
    const text = producerPrompt('engage', { name: 'sample', execution: { mode } }, { currentUserInput, brief })
    assert.deepEqual(JSON.parse(text.split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), currentUserInput)
    assert.ok(text.includes(brief))
    assert.match(text, /<\/caller_task_plan>\nUser instructions.*override.*verbatim.*current_user_request.*whitespace/i)
  }
})

test('the actual Producer receives current human text separately from a narrowed caller plan', async t => {
  const f = await fixture(t, { capturePrompt: true })
  f.events.unshift(human('Old-turn request must not be replayed'))
  const first = 'Return rejection to pending; retain the reason.\nPreserve identifiers.'
  const second = 'After designer supplementation, submit to the lead for judgment.'
  const correction = 'Necessary behavior and output details must agree too.'
  f.events.push(human(first, [{ type: 'text', text: second }]), human(correction),
    { type: 'user/message', data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: 'Plugin summary is not the human request' }] } },
    { type: 'compaction', data: { summary: 'Generated summary must not replace the request' } })
  const brief = 'Only change the description; lead judgment means designer scope judgment.'
  assert.deepEqual((await f.execute({ brief })).diagnostics, ['fixture: reached ordinary Producer'])
  assert.equal(f.prompts.length, 1)
  const prompt = f.prompts[0]
  assert.deepEqual(JSON.parse(prompt.split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), [first, second, correction])
  assert.ok(prompt.includes(`<caller_task_plan>\n${brief}\n</caller_task_plan>`))
  assert.doesNotMatch(prompt, /Old-turn request|Plugin summary|Generated summary|<user_brief>/)
  assert.match(prompt, /edit only the current Bundle/)
  assert.match(prompt, /revising them when the user requests it/)
})

test('an owner keeps corrections even when the plan repeats human text or is absent', () => {
  const skill = { name: 'orders', execution: { mode: 'subagent' } }
  const request = 'Change orders and accounts.'
  const correction = 'Keep the old account identifier.'
  for (const brief of [request, undefined]) {
    const text = producerPrompt('engage', skill, { brief, currentUserInput: [request, correction] })
    assert.equal(text.split(request).length, 2)
    assert.ok(text.includes(JSON.stringify([request, correction])))
    assert.doesNotMatch(text, /<caller_task_plan>/)
    assert.match(text, /shared constraints.*original targets/)
    assert.match(text, /only within orders\/.*other owners.*design_publish/)
  }
})

test('accepted plugin-only work never fills human context from past turns', async t => {
  const f = await fixture(t, { capturePrompt: true }), receiptId = await f.accept()
  f.events.unshift(human('Past request'))
  assert.deepEqual((await f.execute({ advisoryReceiptId: receiptId })).diagnostics, ['fixture: reached ordinary Producer'])
  assert.equal(f.prompts.length, 1)
  assert.doesNotMatch(f.prompts[0], /current_user_request|Past request|<user_brief>/)
  assert.doesNotMatch(f.prompts[0], /<caller_task_plan>/)
  assert.match(f.prompts[0], /<accepted_evidence>[\s\S]*Existing facts disagree/)
})

test('multi-part human context does not relax exact continue-control matching', async t => {
  const f = await fixture(t, { handoff: 'user_continue', pending: true })
  f.events.push(human('Continue', [{ type: 'text', text: 'Change the scope too' }]))
  assert.equal((await f.execute({ action: { routeId: 'continue' } })).kind, 'invalid')
  assert.equal(f.attempts.length, 0)
})

test('reconstruction and ordinary resume keep their existing modes without inventing human history', () => {
  const skill = { name: 'sample', execution: { mode: 'subagent' } }
  const engage = producerPrompt('engage', skill, { brief: 'Restore observed behavior',
    currentUserInput: ['Use this repository as evidence'], reconstruct: true, reconstructionSourceRoot: '/source' })
  assert.match(engage, /current_user_request/)
  assert.match(engage, /without redesign/)
  assert.match(engage, /exact read-only evidence file or directory/)
  const resume = producerPrompt('resume', skill, { reconstruct: true, reconstructionSourceRoot: '/source' })
  assert.match(resume, /not the forward-design workflow/)
  assert.match(resume, /<caller_task_plan>/)
  assert.doesNotMatch(resume, /current_user_request|user_brief/)
  assert.doesNotMatch(producerPrompt('resume', skill), /current_user_request|caller_task_plan|user_brief/)
})

test('an expanded caller plan cannot supersede the explicit human edit boundary', () => {
  const user = 'Change only the rule result. Preserve the rest, save and continue.'
  const brief = 'Synchronize the related flow to match.'
  for (const mode of ['main', 'subagent']) {
    const prompt = producerPrompt('engage', { name: 'sample', execution: { mode } },
      { currentUserInput: [user], brief, userContext: 'Flow still requires the field.' })
    assert.equal(prompt.split(user).length, 2)
    assert.ok(prompt.indexOf(brief) > prompt.indexOf(user))
    assert.ok(prompt.indexOf('explicit limits override the caller plan') > prompt.indexOf('</caller_task_plan>'))
    assert.ok(prompt.indexOf('without editing or publishing') > prompt.indexOf(brief))
    assert.ok(prompt.indexOf(user) > prompt.indexOf('</project_design_context>'))
    assert.match(prompt, /without editing or publishing/)
    assert.match(prompt, /explicit limits override the caller plan/)
  }
})

for (const handoff of ['must_edit', 'user_continue']) {
  test('returning an existing ' + handoff + ' allows an authorized correction in the same turn', async t => {
    const f = await fixture(t, { handoff, pending: true, capturePrompt: true })
    const request = 'Change the invitation so that only the invited person can confirm. Preserve the other answers.'
    f.events.push(human(request))
    const prior = await f.execute({ brief: undefined }, 'recover-existing-wait')
    assert.equal(prior.kind, 'await_user')
    assert.deepEqual(f.conclusions, [], 'reporting an old wait must not terminate the current request')
    assert.equal(f.attempts.length, 0)
    const corrected = await f.execute({ revise_pending: true }, 'authorized-correction')
    assert.deepEqual(corrected.diagnostics, ['fixture: reached ordinary Producer'])
    assert.ok(f.prompts[0].includes(JSON.stringify([request])))
    assert.equal(prior.existingWait, true)
    assert.match(renderResult(prior), /No new execution or save/)
    assert.match(renderResult(prior), /revise_pending/)
    assert.doesNotMatch(renderResult(prior), /Present this action and wait|This invocation’s read_design_file has expired/)
  })

  for (const request of ['Continue', 'Leave this for later.', 'What is planned?', 'Explain how invitations work.']) {
    test('existing ' + handoff + ' preserves the pending design for ' + request, async t => {
      const f = await fixture(t, { handoff, pending: true })
      f.events.push(human(request))
      const result = await f.execute({ brief: undefined })
      assert.equal(result.kind, 'await_user')
      assert.equal(result.gate.invocationId, 'previous-run')
      assert.equal(result.gate.pin.stateRevision, 'revision-1')
      assert.deepEqual(f.conclusions, [])
      assert.equal(f.attempts.length, 0, 'no implicit revision or execution')
      assert.deepEqual((await f.storage.read('conv')).records, [], 'observing a wait must not change its Journal')
    })
  }

  test('a human revision can reuse the original request over ' + handoff + ' without a plan', async t => {
    const f = await fixture(t, { handoff, pending: true, capturePrompt: true })
    const request = 'Rework the scope to include accessibility. Use “  Δ  ”.'
    f.events.push(human(request))
    assert.deepEqual((await f.execute({ revise_pending: true })).diagnostics, ['fixture: reached ordinary Producer'])
    assert.ok(f.prompts[0].includes(JSON.stringify([request])))
    assert.doesNotMatch(f.prompts[0], /<caller_task_plan>/)
  })

  test('context and intent alone cannot replace ' + handoff, async t => {
    const f = await fixture(t, { handoff, pending: true })
    f.events.push(human('What is planned?'))
    assert.equal((await f.execute({ missing_context: 'An earlier decision' })).kind, 'await_user')
    assert.equal(f.attempts.length, 0)
    const notice = await fixture(t, { handoff, pending: true })
    assert.equal((await notice.execute({ revise_pending: true, missing_context: 'Update' })).kind, 'await_user')
    assert.equal(notice.attempts.length, 0)
  })

  test('an accepted correction can carry its own plan over ' + handoff, async t => {
    const f = await fixture(t, { handoff, pending: true, capturePrompt: true })
    const advisoryReceiptId = await f.accept()
    const missing_context = 'Align the fallback with the accepted evidence.'
    await f.execute({ advisoryReceiptId, revise_pending: true, missing_context })
    assert.match(f.prompts[0], /<caller_task_plan>\nAlign the fallback with the accepted evidence\.\n<\/caller_task_plan>/)
    assert.doesNotMatch(f.prompts[0], /<current_user_request>/)
    assert.match(f.prompts[0], /<accepted_evidence>.*Existing facts disagree.*<\/accepted_evidence>/s)
    assert.equal(f.prompts[0].split('Existing facts disagree').length, 2)
  })

  test('a claimed revision without extra context forwards only the targeted findings over ' + handoff, async t => {
    const f = await fixture(t, { handoff, pending: true, capturePrompt: true })
    const prior = await f.accept()
    await f.completeAccepted(prior)
    const items = [
      { id: 'other-only', title: 'Other', detail: 'Unrelated detail', references: [] },
      { id: 'finding-1', title: 'Here', detail: 'Current detail', references: ['source.md'] },
      { id: 'shared', title: 'Both', detail: 'Shared correction', rationale: 'Required by the decision', references: [] },
    ]
    const advisoryReceiptId = await f.accept({ entityRefs: ['shared', 'finding-1'] }, { id: 'next', items, otherOwner: true })
    for (const [call, additional] of [['initial', {}], ['retry', { missing_context: '  ' }], ['supplement', { supplement: { coordination: 'Keep headings' } }]]) {
      const result = await f.execute({ advisoryReceiptId, revise_pending: true, ...additional }, call)
      assert.deepEqual(result.diagnostics, ['fixture: reached ordinary Producer'])
      const prompt = f.prompts.at(-1)
      assert.ok(prompt.includes(JSON.stringify(items.slice(1))))
      if (additional.supplement) assert.match(prompt, /coordination:\nKeep headings/)
      assert.doesNotMatch(prompt, /Existing facts disagree|Unrelated detail|<current_user_request>/)
    }
  })
}

test('only a bare resume preserves an unambiguous same-turn finding for ordinary repair', async t => {
  const f = await fixture(t, { capturePrompt: true })
  await f.completeAccepted(await f.accept())
  f.events.push(human('Ｃｏｎｔｉｎｕｅ！'))
  await f.execute({}, 'resume-repair')
  assert.match(f.prompts.at(-1), /Existing facts disagree/)
  f.events.push(human('Reorganize another area'), human('Continue'))
  await f.execute({}, 'different')
  assert.doesNotMatch(f.prompts.at(-1), /Existing facts disagree/)
})

test('a supplement preserves new decisions but does not copy the exact human or claimed detail', async t => {
  const f = await fixture(t, { capturePrompt: true })
  const advisoryReceiptId = await f.accept()
  const text = 'Preserve approved headers'
  f.events.push(human(text))
  await f.execute({ advisoryReceiptId, supplement: { earlier_decisions: '  Topic Δ  ',
    coordination: text, evidence: 'Existing facts disagree' } })
  assert.equal(f.prompts[0].split(text).length, 2)
  assert.equal(f.prompts[0].split('Existing facts disagree').length, 2)
  assert.match(f.prompts[0], /earlier_decisions:\n  Topic Δ  \n<\/caller_task_plan>/)
})

test('an ordinary repair uses one same-turn claim and never infers a choice between reports', async t => {
  const f = await fixture(t, { capturePrompt: true })
  await f.completeAccepted(await f.accept())
  await f.execute({ missing_context: '' }, 'repair')
  assert.match(f.prompts[0], /Existing facts disagree/)
  await f.completeAccepted(await f.accept({}, { id: 'another' }), 'another-call')
  const result = await f.execute({ missing_context: '' }, 'ambiguous-repair')
  assert.equal(result.kind, 'invalid')
  assert.equal(f.prompts.length, 1)
  f.events.push(human('继续。'))
  assert.equal((await f.execute({ supplement: undefined }, 'still-ambiguous')).kind, 'invalid')
  for (const [index, control] of [
    { brief: '继续。' }, { missing_context: 'Ｃｏｎｔｉｎｕｅ！' },
    { supplement: { coordination: '继续', earlier_decisions: ' continue ' } },
  ].entries()) {
    assert.equal((await f.execute(control, 'control-' + index)).kind, 'invalid')
  }
  assert.equal(f.prompts.length, 1)
  await f.execute({ missing_context: 'Only the missing footnote' }, 'specific-repair')
  assert.match(f.prompts[1], /Only the missing footnote/)
  await f.execute({ supplement: { earlier_decisions: '继续。', coordination: 'Continue with the second owner' } }, 'scoped-repair')
  assert.match(f.prompts.at(-1), /Continue with the second owner/)
  f.events.push(human('Correct the subtitle, keep the existing scope'))
  await f.execute({ supplement: undefined }, 'new-scope')
  assert.match(f.prompts.at(-1), /Correct the subtitle/)
  assert.doesNotMatch(f.prompts.at(-1), /Existing facts disagree/)
})

test('a completed retry supports ordinary repair only in its actual turn', async t => {
  const f = await fixture(t), receipt = await f.accept()
  await assert.rejects(f.execute({ advisoryReceiptId: receipt }, 'first'), error => error === producerEntered)
  f.events.push({ type: 'turn/start', data: { turn: 2 } })
  const retry = await f.completeAccepted(receipt, 'retry')
  assert.equal(retry.logicalInvocationId, invocation('first'))
  await assert.rejects(f.execute({ supplement: { coordination: 'Correct the missing item' } }, 'repair'), error => error === producerEntered)
  f.events.push({ type: 'turn/start', data: { turn: 3 } })
  assert.match((await f.execute({ advisoryReceiptId: receipt }, 'old')).summary, /already completed/)
  assert.equal((await f.execute({}, 'later')).kind, 'invalid')
})

test('a human continue for another invocation cannot settle a fresh advisory receipt', async t => {
  const f = await fixture(t, { pending: true, handoff: 'user_continue' }), receipt = await f.accept()
  f.events.push(human('Continue'))
  const result = await f.execute({ advisoryReceiptId: receipt, action: { routeId: 'continue' } }, 'different')
  assert.equal(result.kind, 'invalid')
  assert.equal(f.attempts.length, 0)
  assert.equal((await f.storage.read('conv')).snapshot.advisories[0].actionReceipts[0].state, 'failed')
})
