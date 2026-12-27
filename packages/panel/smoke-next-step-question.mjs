import assert from 'node:assert/strict'
import {
  captureDesignSaveQuestion,
  createPendingDesignInteractionSource,
  DESIGN_NEXT_STEP_QUESTION_ID,
} from './src/client/next-step-question.ts'

function source(candidate) {
  return { getSnapshot: () => candidate === undefined ? new Map() : new Map([['session-a', candidate]]) }
}

const nextStep = {
  kind: 'question',
  questions: [{ id: DESIGN_NEXT_STEP_QUESTION_ID, question: '下一步？' }],
  async cancel() { assert.fail('observing a question must not cancel it') },
}
for (const questions of [nextStep.questions, [{ id: 'grounding-question' }], [...nextStep.questions, { id: 'another' }]]) {
  assert.deepEqual(captureDesignSaveQuestion(source({ ...nextStep, questions }), 'session-a'), { kind: 'question' })
}
for (const absent of [undefined, { ...nextStep, kind: 'plan-review' }, { ...nextStep, questions: [] }, { ...nextStep, questions: [null] }]) {
  assert.equal(captureDesignSaveQuestion(source(absent), 'session-a'), undefined)
}
assert.equal(captureDesignSaveQuestion(source(nextStep), 'another-session'), undefined)
assert.equal(createPendingDesignInteractionSource({ pendingInteractions: source(nextStep) }).getSnapshot().get('session-a'), nextStep)

for (const dismissal of ['cancel', 'hide']) {
  const currentQuestion = { ...nextStep, sessionId: 'session-a', cancel: undefined, dismissal,
    async dismiss() { assert.fail('observing a question must not dismiss it') } }
  const currentStatus = { getSnapshot() {
    assert.equal(this, currentStatus, 'the current Host snapshot retains its receiver')
    return new Map([
      ['session-a', { running: false, pendingInteraction: currentQuestion, completionUnread: false }],
      ['session-b', { running: false, pendingInteraction: undefined, completionUnread: false }],
    ])
  } }
  const currentSource = createPendingDesignInteractionSource({ sessionStatus: currentStatus })
  assert.deepEqual(captureDesignSaveQuestion(currentSource, 'session-a'), { kind: 'question' })
  assert.equal(currentSource.getSnapshot().get('session-a'), currentQuestion)
  assert.equal(captureDesignSaveQuestion(currentSource, 'session-b'), undefined)
  assert.equal(captureDesignSaveQuestion(currentSource, 'absent-session'), undefined)
}
assert.throws(() => createPendingDesignInteractionSource({}), /unsupported pending-interaction source/)
for (const snapshot of [null, {}, new Map([['session-a', null]]), new Map([['session-a', {}]]), new Map([['session-a', { pendingInteraction: { ...nextStep, sessionId: 'session-b' } }]])]) {
  assert.throws(() => createPendingDesignInteractionSource({ sessionStatus: { getSnapshot: () => snapshot } }).getSnapshot(), /invalid session-status|identity mismatch/)
}
for (const unavailable of [
  { getSnapshot() { throw new Error('snapshot unavailable') } },
  { getSnapshot() { return { get() { throw new Error('session lookup unavailable') } } } },
]) {
  assert.equal(captureDesignSaveQuestion(unavailable, 'session-a'), undefined,
    'an unavailable optional interaction lookup cannot block saved user intent')
}
console.log('PANEL SAVE OBSERVES HOST QUESTIONS WITHOUT CHANGING THEM OK')
