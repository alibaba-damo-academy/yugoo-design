import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import { createScope } from '@deepseek-ai/dsh-scope'
import { createMainBundleBridge, interruptedMainBundleWork } from '../src/dsh-main-bundle.ts'

const selection = { projectId: 'project', revision: 7 }

async function fixture(t, startAssigned) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  let scopeContext
  await ctx.plugin({ inject: ['tools', 'systemPrompt'], apply(inner) { scopeContext = inner } })
  const agent = { id: 'main', session: { id: 'main', header: {}, snapshotEvents: () => [] } }
  const scope = createScope(scopeContext, agent)
  agent.ctx = scope.ctx
  t.after(async () => { await scope.dispose(); await ctx.fiber.dispose() })
  const bridge = createMainBundleBridge({ async run() { throw new Error('must keep main placement') } })
  let completion
  const port = bridge.wrap({
    run(request) {
      return completion = (async () => {
        if (request.name !== 'sample') return { kind: request.name, summary: 'No executor installed' }
        const receipt = await bridge.runtime.run({ mode: 'engage', parent: agent,
          workspace: {}, resources: {}, activity: { async observeTool() {} }, allowedInheritedTools: [],
          systemPrompt: 'Current complete Bundle method.', prompt: 'Original human request and caller plan.',
          handoff: 'none', signal: request.signal,
          delegation: { install() {}, settlementDiagnostics: () => [], startAssigned },
        })
        return { kind: 'completed', summary: 'Published ' + receipt.stateRevision }
      })()
    },
  }, () => true, () => selection)
  const controller = new AbortController()
  return { ctx, agent, controller,
    invoke: options => port.run({ agent, name: 'sample', invocationId: 'invocation', rootCallId: 'call', signal: controller.signal, ...options }),
    completion: () => completion,
  }
}

test('an interrupted revision preserves its intent only in the original project binding', async t => {
  const f = await fixture(t, async () => undefined)
  for (const options of [{ revisePending: true }, { revisePending: true, brief: 'Earlier choice' },
    { action: { routeId: 'continue' } }, { brief: 'Additional facts' },
    { reconstruct: true, reconstructionSourceRoot: '/read only/source', brief: 'Document observed navigation' }]) {
    assert.equal((await f.invoke(options)).kind, 'in_progress')
    assert.equal(interruptedMainBundleWork(f.agent, selection), undefined)
    f.agent.ctx.emit('agent/turn-stopping', { agent: f.agent })
    await assert.rejects(f.completion(), /ended before publication/)
    // The fixture sees the inner receipt before the bridge disposes its native scope.
    await new Promise(resolve => setImmediate(resolve))
    const recovery = interruptedMainBundleWork(f.agent, { ...selection })
    assert.equal(recovery.skillName, 'sample')
    assert.equal(recovery.brief, options.brief)
    assert.equal(recovery.revisePending, options.revisePending === true)
    assert.equal(recovery.reconstructionSourceRoot, options.reconstructionSourceRoot)
    assert.equal(recovery.action, undefined)
    assert.equal(interruptedMainBundleWork(f.agent), undefined)
    assert.equal(interruptedMainBundleWork(f.agent, { ...selection, projectId: 'another' }), undefined)
    assert.equal(interruptedMainBundleWork(f.agent, { ...selection, revision: 9 }), undefined)
    for (const kind of ['invalid', 'await_user']) {
      assert.equal((await f.invoke({ name: kind })).kind, kind)
      assert.deepEqual(interruptedMainBundleWork(f.agent, selection), recovery)
    }
  }
})

test('main placement starts its explicit Worker before returning instructions and preserves failure recovery', async t => {
  const order = []
  const f = await fixture(t, async agent => {
    assert.equal(agent, f.agent)
    assert.ok(agent.ctx.tools.get('design_publish', agent), 'existing publication tools are installed')
    order.push('worker-failed')
    return { status: 'failed', artifact_kind: 'prototype', artifact_id: 'P1', artifact_file: 'sample/P1.html', diagnostic: 'Required source is unavailable; original file retained.' }
  })
  const result = await f.invoke()
  order.push('main-model-can-continue')
  assert.equal(result.kind, 'in_progress', 'a failed child does not certify publication or block ordinary repair')
  assert.match(result.summary, /Original human request and caller plan/)
  assert.match(result.summary, /Required source is unavailable; original file retained/)
  assert.deepEqual(order, ['worker-failed', 'main-model-can-continue'])
  f.agent.ctx.emit('agent/turn-stopping', { agent: f.agent })
  await assert.rejects(f.completion(), /ended before publication/)
})

test('cancellation while the main engagement prepares a Worker never returns a ready executor', async t => {
  let entered
  const started = new Promise(resolve => { entered = resolve })
  const f = await fixture(t, async (_agent, signal) => {
    entered()
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Assigned Worker cancelled.')), { once: true }))
  })
  const invocation = f.invoke()
  await started
  f.controller.abort()
  await assert.rejects(invocation, /cancelled|ended before publication/)
})
