import assert from 'node:assert/strict'
import test from 'node:test'
import { submitDesignPanelPrompt } from '../src/client/panel-prompt-submission.ts'
import { captureDesignSaveQuestion, DESIGN_NEXT_STEP_QUESTION_ID } from '../src/client/next-step-question.ts'

for (const draft of ['', 'Keep the current approach']) {
  for (const dismissal of ['legacy', 'cancel', 'hide']) test(`saving preserves a ${dismissal} next-step question with ${draft ? 'a draft' : 'no answer'}`, async () => {
    const actions = []
    const question = {
      kind: 'question', questions: [{ id: DESIGN_NEXT_STEP_QUESTION_ID }], draft,
      ...(dismissal === 'legacy'
        ? { async cancel() { actions.push('cancel') } }
        : { dismissal, async dismiss() { actions.push('dismiss') } }),
    }
    const pending = new Map([['a', question]])
    const captured = captureDesignSaveQuestion({ getSnapshot: () => pending }, 'a')
    const context = ['saved diff']
    const steps = []
    const session = { getSnapshot: () => ({ subagent: null }), async prompt(content, mode, _signal, id) {
      assert.equal(mode, 'steer')
      assert.equal(id, 'save')
      context.push(content[0].text)
      return { ok: true }
    } }
    await submitDesignPanelPrompt(session, 'continue', 'save', undefined, captured)
    assert.equal(pending.get('a'), question, 'the same Host question remains available')
    assert.equal(question.draft, draft, 'unsubmitted input remains owned by the Host')
    assert.deepEqual(actions, [])
    assert.deepEqual(steps, [], 'admission does not resolve the pending question')
    // Only the user answering the Host question releases the held step.
    context.push('user answer')
    pending.delete('a')
    steps.push(context.splice(0))
    assert.deepEqual(steps, [['saved diff', 'continue', 'user answer']])
  })
}

test('neither the original question nor a replacement is cancelled during admission', async () => {
  const cancellations = []
  const question = id => ({ kind: 'question', questions: [{ id }], async cancel() { cancellations.push(id) } })
  const pending = new Map([['a', question(DESIGN_NEXT_STEP_QUESTION_ID)]])
  const captured = captureDesignSaveQuestion({ getSnapshot: () => pending }, 'a')
  const replacement = question('grounding')
  const session = { getSnapshot: () => ({ subagent: null }), async prompt(_content, mode) {
    assert.equal(mode, 'steer')
    pending.set('a', replacement)
    return { ok: true }
  } }
  await submitDesignPanelPrompt(session, 'regenerate', 'request', undefined, captured)
  assert.deepEqual(cancellations, [])
  assert.equal(pending.get('a'), replacement)
})

test('a saved diff and its prompt share the held step without answering a clarification', async () => {
  const cancelled = []
  const pending = new Map([['a', { kind: 'question', questions: [{ id: 'choose-owner' }],
    async cancel() { cancelled.push('a') } }]])
  const captured = captureDesignSaveQuestion({ getSnapshot: () => pending }, 'a')
  const deliveries = []
  const session = { getSnapshot: () => ({ subagent: null }),
    async prompt(content, mode, _signal, id) {
      deliveries.push([mode, content[0].text, id])
      return { ok: true }
    } }
  const admitted = []
  for (const id of ['first', 'second']) {
    await submitDesignPanelPrompt(session, 'continue', id, value => admitted.push(value), captured)
  }
  assert.deepEqual(deliveries, [['steer', 'continue', 'first'], ['steer', 'continue', 'second']])
  assert.deepEqual(admitted, ['first', 'second'])
  assert.deepEqual(cancelled, [])
})

test('only a question in the saved root session can join its held step', async () => {
  const pending = new Map([['a', { kind: 'question', questions: [{ id: DESIGN_NEXT_STEP_QUESTION_ID }, { id: 'other' }],
    async cancel() { assert.fail('grouped questions remain open') } }],
    ['b', { kind: 'plan-review' }]])
  const capture = id => captureDesignSaveQuestion({ getSnapshot: () => pending }, id)
  const modes = []
  const session = subagent => ({ getSnapshot: () => ({ subagent }),
    async prompt(_content, mode) { modes.push(mode); return { ok: true } } })
  await submitDesignPanelPrompt(session(null), 'continue', 'a', undefined, capture('a'))
  for (const other of ['b', 'absent']) {
    await submitDesignPanelPrompt(session(null), 'continue', other, undefined, capture(other))
  }
  for (const subagent of [{}, undefined]) {
    await submitDesignPanelPrompt(session(subagent), 'continue', 'a', undefined, capture('a'))
  }
  assert.deepEqual(modes, ['steer', 'queue', 'queue', 'queue', 'queue'])
})

for (const failure of ['refused', 'throws']) test(`${failure} admission keeps the native question and does not resubmit`, async () => {
  let attempts = 0
  const question = { kind: 'question', questions: [{ id: DESIGN_NEXT_STEP_QUESTION_ID }], draft: 'unsent answer',
    async cancel() { assert.fail('save must not cancel the question') } }
  const pending = new Map([['a', question]])
  const captured = captureDesignSaveQuestion({ getSnapshot: () => pending }, 'a')
  const session = { getSnapshot: () => ({ subagent: null }), async prompt() {
    attempts++
    if (failure === 'throws') throw Error('transport failed')
    return { ok: false }
  } }
  if (failure === 'throws') await assert.rejects(submitDesignPanelPrompt(session, 'continue', 'save', undefined, captured), /transport failed/)
  else assert.equal((await submitDesignPanelPrompt(session, 'continue', 'save', undefined, captured)).ok, false)
  assert.equal(attempts, 1)
  assert.equal(pending.get('a'), question)
  assert.equal(question.draft, 'unsent answer')
})

test('Host echo precedes the pending queue RPC and one real request id is preserved', async () => {
  const calls = []
  let settle
  const session = {
    getSnapshot() { return { subagent: null } },
    beginSubmission(input) { calls.push(['echo', input]); return { requestId: 'host-minted', abandon() { calls.push(['abandon']) } } },
    prompt(content, mode, signal, id) { calls.push(['prompt', content, mode, signal, id]); return new Promise(resolve => { settle = resolve }) },
  }
  const sending = submitDesignPanelPrompt(session, '保存并继续设计')
  assert.deepEqual(calls.map(row => row[0]), ['echo', 'prompt'])
  assert.equal(calls[1][4], 'host-minted')
  assert.deepEqual(calls[0][1], { mode: 'queue', text: '保存并继续设计', attachments: [] })
  const accepted = { ok: true, value: { accepted: true } }
  settle(accepted)
  assert.equal(await sending, accepted)
  assert.equal(calls.length, 2, 'no second prompt or fabricated user message')
})

test('advisory or other explicitly supplied receipt ids are not replaced', async () => {
  let seen
  const session = { getSnapshot() { return { subagent: null } }, beginSubmission() { assert.fail('must not replace existing identity') },
    async prompt(_content, mode, _signal, id) { seen = [mode, id]; return { ok: true } } }
  await submitDesignPanelPrompt(session, 'Review this accepted item', 'existing-receipt')
  assert.deepEqual(seen, ['queue', 'existing-receipt'])
})

test('unavailable echo capability retains authenticated queue admission, never fakes an echo', async () => {
  let count = 0
  const session = { async prompt(_content, mode, _signal, id) {
    count++; assert.equal(mode, 'queue'); assert.equal(id, undefined); return { ok: true }
  } }
  await submitDesignPanelPrompt(session, 'Save and continue designing')
  assert.equal(count, 1)
})

for (const failure of ['rejected', 'throws']) test('retires only its owned local echo on '+failure, async () => {
  let abandoned = 0, prompts = 0
  const session = { getSnapshot() { return { subagent: null } }, beginSubmission() { return { requestId: 'own', abandon() { abandoned++ } } },
    async prompt() { prompts++; if (failure === 'throws') throw Error('transport unavailable'); return { ok: false, error: { code: 'refused' } } } }
  if (failure === 'throws') await assert.rejects(submitDesignPanelPrompt(session, 'Continue'), /transport unavailable/)
  else assert.equal((await submitDesignPanelPrompt(session, 'Continue')).ok, false)
  assert.equal(abandoned, 1); assert.equal(prompts, 1)
})

for (const identity of ['child', 'unknown', 'unavailable']) test('does not fabricate a root echo for '+identity+' Session identity', async () => {
  let prompts = 0
  const session = { beginSubmission() { assert.fail('unsupported echo identity') },
    async prompt(_content, mode, _signal, id) { prompts++; assert.equal(mode, 'queue'); assert.equal(id, undefined); return { ok: true } } }
  if (identity === 'child') session.getSnapshot = () => ({ subagent: { address: { childSessionId: 'child' } } })
  if (identity === 'unavailable') session.getSnapshot = () => { throw Error('snapshot unavailable') }
  assert.equal((await submitDesignPanelPrompt(session, 'Continue')).ok, true)
  assert.equal(prompts, 1)
})

test('saved-batch correlation begins only after native admission and never awaits model metadata work', async () => {
  let settle, admitted = 0
  const order = []
  const session = { getSnapshot: () => ({ subagent: null }),
    beginSubmission: () => ({ requestId: 'real-host-rpc', abandon() {} }),
    prompt() { order.push('prompt'); return new Promise(resolve => { settle = resolve }) } }
  const sending = submitDesignPanelPrompt(session, 'Save and continue designing', undefined, id => {
    order.push('metadata'); admitted++; assert.equal(id, 'real-host-rpc')
    // Optional downstream work has no place on the admission Promise chain.
    return new Promise(() => {})
  })
  assert.deepEqual(order, ['prompt']); assert.equal(admitted, 0)
  settle({ ok: true }); assert.equal((await sending).ok, true)
  assert.deepEqual(order, ['prompt', 'metadata']); assert.equal(admitted, 1)
})

for (const refusal of ['host-reject', 'child', 'unknown', 'missing-root-id']) test('no assessment correlation on '+refusal, async () => {
  const session = { getSnapshot: () => ({ subagent: refusal === 'child' ? {} : refusal === 'unknown' ? undefined : null }),
    async prompt() { return { ok: refusal !== 'host-reject' } } }
  if (refusal !== 'missing-root-id') session.beginSubmission = () => ({ requestId: 'host-id', abandon() {} })
  await submitDesignPanelPrompt(session, 'Continue', undefined, () => assert.fail('no trusted successful root correlation'))
})

test('optional metadata failure cannot relabel an admitted user message as failed', async () => {
  const accepted = { ok: true }
  const session = { getSnapshot: () => ({ subagent: null }), async prompt() { return accepted } }
  assert.equal(await submitDesignPanelPrompt(session, 'Continue', 'explicit-real-rpc', () => { throw Error('metadata transport failed') }), accepted)
})
