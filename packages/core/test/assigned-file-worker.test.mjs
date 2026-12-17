import assert from 'node:assert/strict'
import test from 'node:test'
import { createDshDesignDelegation } from '../src/dsh-producer-delegation.ts'
import { createDesignArtifactAttemptRegistry } from '../src/artifact-attempt-registry.ts'

const identity = { artifact_kind: 'prototype', artifact_id: 'P1', artifact_file: 'sample/pages/P1.html' }
const task = 'Human: revise only the selected file.\nCaller plan: preserve the existing draft and apply the optional reason rule.'

function fixture(outcome = 'completed', assigned = true, assignment = task, reconstruction = {}) {
  const files = new Map([[identity.artifact_file, { encoding: 'utf8', content: 'User original.' }], ['sample/other.html', { encoding: 'utf8', content: 'Other original.' }]])
  const tools = new Map(), events = [], order = [], attempts = createDesignArtifactAttemptRegistry()
  const controller = new AbortController(), parent = { session: { id: 'producer' } }
  let starts = 0, disposals = 0, actualPrompt
  const delegation = createDshDesignDelegation({
    skillName: 'sample', provider: 'dsh-design-file-worker', maxDepth: 3,
    ...reconstruction,
    ...(assigned ? { initialArtifact: { ...identity, prompt: assignment } } : { singleArtifactAssignment: assignment }),
    workerResourcePaths: ['reference/artifact-contract.md'], attempts,
    workspace: {
      async read(path) { order.push('worker-read'); return files.get(path) },
      async write(path, file) { order.push('worker-write'); files.set(path, file) },
      async edit() { throw new Error('unused') },
    },
    recordAttempt: event => events.push(event),
    startSubagent: async () => { throw new Error('unexpected second execution route') },
    async startFileWorker(request) {
      starts++; order.push('worker-start'); actualPrompt = request.prompt[0].text
      assert.equal(request.parent, parent)
      const child = { session: { id: 'worker' } }, childTools = new Map()
      await request.installWorkerTools({ tools: { register: definition => childTools.set(definition.name, definition) } }, child)
      const assignment_id = actualPrompt.match(/assignment_id "([^"]+)"/)[1]
      return { id: child.session.id, localAgent: child,
        result: (async () => {
          const original = await childTools.get('design_worker_read_artifact').execute({ assignment_id }, { agent: child, signal: request.signal })
          if (outcome === 'cancelled') { controller.abort(); throw new Error('cancelled by parent') }
          if (outcome === 'completed') await childTools.get('design_worker_write_artifact').execute({ assignment_id, content: original.content + ' Targeted repair.' }, { agent: child, signal: request.signal })
          return { stopReason: outcome === 'completed' ? 'completed' : 'error', output: [], diagnostic: 'Source cannot be interpreted.' }
        })(),
        async dispose() { disposals++ },
      }
    },
  })
  delegation.install({ tools: { register: definition => tools.set(definition.name, definition) } })
  return { delegation, tools, files, events, order, attempts, controller, parent,
    setOutcome(value) { outcome = value },
    starts: () => starts, disposals: () => disposals, prompt: () => actualPrompt }
}

test('reconstruction passes the checked source to initial and delegated Workers without changing forward tasks', async () => {
  const reconstructionSourceRoot = '/evidence/流程 v3'
  for (const assigned of [true, false]) {
    const f = fixture('completed', assigned, 'Extract the flow in src/app.ts', { reconstruct: true, reconstructionSourceRoot })
    const signal = f.controller.signal
    if (assigned) await f.delegation.startAssigned(f.parent, signal)
    else await f.tools.get('design_delegate').execute({ ...identity, prompt: 'Read src/app.ts' }, { agent: f.parent, signal })
    assert.match(f.prompt(), /<reconstruction_assignment>/)
    assert.equal(f.prompt().split(JSON.stringify(reconstructionSourceRoot)).length, 2)
  }
  const forward = fixture('completed', true, task, { reconstructionSourceRoot })
  await forward.delegation.startAssigned(forward.parent, forward.controller.signal)
  assert.ok(!forward.prompt().includes(reconstructionSourceRoot))
})

test('an explicit initial assignment runs once; later revisions use fresh receipts rather than a path cache', async () => {
  const f = fixture(), signal = f.controller.signal
  const result = await f.delegation.startAssigned(f.parent, signal)
  assert.equal(result.status, 'completed')
  assert.equal(result.artifact.path, identity.artifact_file)
  assert.equal(result.artifact.bytes, Buffer.byteLength('User original. Targeted repair.'))
  assert.ok(f.prompt().startsWith(task))
  assert.match(f.prompt(), /reference\/artifact-contract\.md/)
  assert.doesNotMatch(f.prompt(), /design_publish|design_skill_body|active_design_mindset/)
  assert.equal(f.files.get('sample/other.html').content, 'Other original.')
  assert.deepEqual(await f.delegation.startAssigned(f.parent, signal), result)
  assert.equal(f.starts(), 1)
  assert.equal(f.disposals(), 1)
  assert.deepEqual(f.events.map(e => e.phase), ['queued', 'working', 'completed'])
  assert.deepEqual(f.delegation.settlementDiagnostics(), [])
  f.files.set(identity.artifact_file, { encoding: 'utf8', content: 'Producer revision requiring repair.' })
  const revised = await f.tools.get('design_delegate').execute({ ...identity, prompt: 'Repair the current revision after validation.' }, { agent: f.parent, signal })
  assert.equal(f.starts(), 2)
  assert.notEqual(revised.artifact.attempt, result.artifact.attempt)
  assert.notEqual(revised.artifact.sha256, result.artifact.sha256)
  assert.equal(f.files.get(identity.artifact_file).content, 'Producer revision requiring repair. Targeted repair.')
  const frontier = f.tools.get('design_delegate_frontier'), request = { batch_id: 'repair-frontier', items: [{ ...identity, prompt: 'Resolve the newly diagnosed defect.' }] }
  const next = await frontier.execute(request, { agent: f.parent, signal })
  assert.equal(next.items[0].status, 'completed')
  assert.notEqual(next.items[0].artifact.attempt, revised.artifact.attempt)
  assert.equal(f.starts(), 3)
  assert.deepEqual(await frontier.execute(request, { agent: f.parent, signal }), next)
  assert.equal(f.starts(), 3, 'existing exact frontier replay remains idempotent')
})

test('an assigned failure retains original bytes, one failure, and ordinary serial recovery', async () => {
  const f = fixture('error'), signal = f.controller.signal
  const result = await f.delegation.startAssigned(f.parent, signal)
  assert.equal(result.status, 'failed')
  assert.match(result.diagnostic, /Source cannot be interpreted/)
  assert.equal(f.files.get(identity.artifact_file).content, 'User original.')
  assert.deepEqual(await f.delegation.startAssigned(f.parent, signal), result)
  assert.equal(f.starts(), 1)
  assert.deepEqual(f.delegation.settlementDiagnostics(), [])
  // The existing ownership registry is free for the executor's scoped repair.
  f.attempts.claimAll([identity.artifact_id, 'path:' + identity.artifact_file], 'serial-repair', { role: 'producer', sessionId: 'producer' })
  f.attempts.retireAll([identity.artifact_id, 'path:' + identity.artifact_file], 'serial-repair')
  assert.equal(f.events.filter(e => e.phase === 'failed').length, 1)
  f.setOutcome('completed')
  const repaired = await f.tools.get('design_delegate').execute({ ...identity, prompt: 'The source issue is repaired; apply the original requested change.' }, { agent: f.parent, signal })
  assert.equal(f.starts(), 2)
  assert.equal(repaired.artifact.path, identity.artifact_file)
  assert.equal(f.files.get(identity.artifact_file).content, 'User original. Targeted repair.')
})

test('parent cancellation disposes the Worker and preserves the file without a completion receipt', async () => {
  const f = fixture('cancelled')
  await assert.rejects(f.delegation.startAssigned(f.parent, f.controller.signal), /abort/i)
  assert.equal(f.files.get(identity.artifact_file).content, 'User original.')
  assert.equal(f.disposals(), 1)
  assert.equal(f.events.filter(e => e.phase === 'completed').length, 0)
  assert.equal(f.events.at(-1).phase, 'cancelled')
  assert.deepEqual(f.delegation.settlementDiagnostics(), [])
})

test('ordinary engagements do not start a Worker or change their existing explicit delegation', async () => {
  const f = fixture('completed', false), signal = f.controller.signal
  assert.equal(await f.delegation.startAssigned(f.parent, signal), undefined)
  assert.equal(f.starts(), 0)
  await f.tools.get('design_delegate').execute(identity, { agent: f.parent, signal })
  assert.equal(f.starts(), 1)
})

test('only the originally bound target can inherit its task, even after a successful receipt', async () => {
  const f = fixture()
  const ctx = { agent: f.parent, signal: f.controller.signal }
  const single = f.tools.get('design_delegate')
  await f.delegation.startAssigned(f.parent, ctx.signal)
  const next = { ...identity, artifact_id: 'P2', artifact_file: 'sample/other.html' }
  for (const target of [next, { ...identity, artifact_kind: 'report' },
    { ...identity, artifact_id: next.artifact_id }, { ...identity, artifact_file: next.artifact_file }]) {
    await assert.rejects(single.execute(target, ctx), /prompt/)
  }
  assert.equal(f.starts(), 1)
  assert.equal(f.files.get(next.artifact_file).content, 'Other original.')
  await single.execute({ ...next, prompt: 'An independent assignment' }, ctx)
  assert.ok(f.prompt().startsWith('An independent assignment\n'))
  assert.ok(!f.prompt().includes(task))
  await single.execute(identity, ctx)
  assert.ok(f.prompt().startsWith(task + '\n'))
})

for (const assigned of [true, false]) {
  for (const batch of [false, true]) {
    test('rebinding the same file supersedes implicit work, pre-bound=' + assigned + ', batch=' + batch, async () => {
      for (const change of [{ artifact_id: 'P3' }, { artifact_kind: 'report' }]) {
        const f = fixture('completed', assigned), single = f.tools.get('design_delegate')
        const ctx = { agent: f.parent, signal: f.controller.signal }
        if (assigned) await f.delegation.startAssigned(f.parent, ctx.signal)
        else await single.execute(identity, ctx)
        const revised = { ...identity, ...change, prompt: 'Revise this same file' }
        if (batch) await f.tools.get('design_delegate_frontier').execute({ batch_id: 'rebind', items: [revised] }, ctx)
        else await single.execute(revised, ctx)
        assert.equal(f.starts(), 2)
        await assert.rejects(single.execute(identity, ctx), /prompt/)
        assert.equal(f.starts(), 2)
      }
    })
  }

  test('only the same unmodified assignment is implicit, pre-bound=' + assigned, async () => {
    const f = fixture('completed', assigned), single = f.tools.get('design_delegate')
    const ctx = { agent: f.parent, signal: f.controller.signal }
    if (assigned) await f.delegation.startAssigned(f.parent, ctx.signal)
    else await single.execute(identity, ctx)
    const other = { ...identity, artifact_id: 'P2', artifact_file: 'sample/other.html' }
    await assert.rejects(single.execute(other, ctx), /prompt/)
    await single.execute({ ...other, prompt: 'An independent assignment' }, ctx)
    await single.execute(identity, ctx)
    assert.ok(f.prompt().startsWith(task + '\n'))
    await single.execute({ ...identity, prompt: 'Follow the new assignment' }, ctx)
    await assert.rejects(single.execute(identity, ctx), /prompt/)
    await single.execute({ ...identity, prompt: 'Fix the new assignment' }, ctx)
    assert.ok(f.prompt().startsWith('Fix the new assignment\n'))
  })
}

test('a frontier revision also supersedes the original task for the bound file', async () => {
  const f = fixture(), ctx = { agent: f.parent, signal: f.controller.signal }
  await f.delegation.startAssigned(f.parent, ctx.signal)
  await f.tools.get('design_delegate_frontier').execute({
    batch_id: 'revision', items: [{ ...identity, prompt: 'Use the revised decision' }],
  }, ctx)
  await assert.rejects(f.tools.get('design_delegate').execute(identity, ctx), /prompt/)
})

test('Worker assignments preserve literal text through initial, implicit, explicit and frontier dispatch', async () => {
  const text = '  Keep this final value exactly:\nΔ  '
  const f = fixture('completed', true, text)
  const ctx = { agent: f.parent, signal: f.controller.signal }
  const single = f.tools.get('design_delegate')
  const frontier = f.tools.get('design_delegate_frontier')
  const batch = { batch_id: 'literal', items: [{ ...identity, prompt: text }] }
  await f.delegation.startAssigned(f.parent, ctx.signal)
  assert.ok(f.prompt().startsWith(text + '\n'))
  await single.execute(identity, ctx)
  assert.ok(f.prompt().startsWith(text + '\n'))
  await single.execute({ ...identity, prompt: text + '\t' }, ctx)
  assert.ok(f.prompt().startsWith(text + '\t\n'))
  const result = await frontier.execute(batch, ctx)
  assert.ok(f.prompt().startsWith(text + '\n'))
  assert.deepEqual(await frontier.execute(batch, ctx), result)
  await assert.rejects(frontier.execute({ ...batch, items: [{ ...identity, prompt: text.trimEnd() }] }, ctx), /different items/)
  await assert.rejects(single.execute({ ...identity, prompt: ' \t ' }, ctx), /non-empty/)
  assert.equal(f.starts(), 4)
})
