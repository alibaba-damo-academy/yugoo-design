import assert from 'node:assert/strict'
import test from 'node:test'
import { markAgentLoopRequest, createUserMessage } from '@deepseek-ai/dsh-llm'
import { DshClarityInputBinding } from '../src/dsh-clarity-input-binding.ts'

const input = (revision = 1) => ({ projectId: 'project-a', selectionRevision: revision,
  assessedCheckpoint: String(revision).repeat(40), kitContentHash: String(revision).repeat(64) })
const snapshot = value => createUserMessage({ source: { kind: 'runtime-context', sections: value ? [
  { name: 'design:clarity-input', text: `<design_clarity_input>${JSON.stringify(value)}</design_clarity_input>` },
] : [] }, content: [{ type: 'text', text: 'Synthetic context snapshot' }] })
function fixture() {
  const bindings = new DshClarityInputBinding(), agent = { session: { id: 'session' } }, signal = new AbortController().signal
  const request = (step = 1) => bindings.requested(agent, 1, step, signal)
  const dispatch = (value, overrides = {}, marked = true) => {
    const options = { provider: 'fixture', model: 'scripted', sessionId: agent.session.id, signal,
      messages: [snapshot(value)], ...overrides }
    bindings.dispatched(marked ? markAgentLoopRequest(Object.freeze(options)) : options)
  }
  const call = (id = 'call', step = 1) => {
    bindings.event(agent.session, { type: 'tool/call', data: { turn: 1, step, callId: id } })
    const exec = { agent, callId: id, token: Symbol('execution') }
    bindings.executing(exec)
    return exec
  }
  return { bindings, agent, signal, request, dispatch, call }
}

test('binds the final native request, not a later preview or unmarked nested model call', () => {
  const f = fixture(), before = input()
  f.request(); f.dispatch(before)
  before.kitContentHash = 'changed mutable object'
  f.dispatch(input(2), {}, false)
  assert.deepEqual(f.bindings.input(f.call()), input())
  assert.equal(Object.isFrozen(f.bindings.input(f.call('frozen'))), true)
})

test('PTC and nested dispatch inherit their opaque parent execution, including an older step', () => {
  const f = fixture(); f.request(); f.dispatch(input())
  const root = f.call('run-code')
  f.request(2); f.dispatch(input(2))
  const child = { agent: f.agent, callId: 'unrelated-sub-id', token: {}, parent: root.token }
  f.bindings.executing(child)
  const grandchild = { ...child, token: {}, parent: child.token }
  f.bindings.executing(grandchild)
  assert.deepEqual(f.bindings.input(child), input())
  assert.deepEqual(f.bindings.input(grandchild), input())
  assert.deepEqual(f.bindings.input(f.call('new-code', 2)), input(2))
})

test('a reused callId does not change an older execution token', () => {
  const f = fixture(); f.request(); f.dispatch(input()); const old = f.call()
  f.request(2); f.dispatch(input(2)); const current = f.call('call', 2)
  assert.deepEqual(f.bindings.input(old), input())
  assert.deepEqual(f.bindings.input(current), input(2))
})

test('unknown roots, old steps, other sessions and unrelated signals cannot borrow input', () => {
  const f = fixture(); f.request(); f.dispatch(input())
  const unknown = { agent: f.agent, callId: 'unknown', token: {} }
  f.bindings.executing(unknown); assert.equal(f.bindings.input(unknown), undefined)
  assert.equal(f.bindings.input(f.call('late', 0)), undefined)
  f.request(2)
  f.dispatch(input(3), { signal: new AbortController().signal })
  f.dispatch(input(4), { sessionId: 'another-session' })
  assert.equal(f.bindings.input(f.call('wrong-owner', 2)), undefined)
})

test('only typed context in the actual request applies; cleared or absent snapshots do not inherit it', () => {
  const f = fixture(); f.request()
  const user = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: JSON.stringify(input(9)) }] })
  f.dispatch(undefined, { messages: [snapshot(input(2)), user] })
  assert.deepEqual(f.bindings.input(f.call('typed')), input(2))
  f.request(2); f.dispatch(undefined, { messages: [snapshot(input(2)), snapshot(undefined), user] })
  assert.equal(f.bindings.input(f.call('cleared', 2)), undefined)
  f.request(3); f.dispatch(undefined, { messages: [user] })
  assert.equal(f.bindings.input(f.call('absent', 3)), undefined)
})

test('multiple reports and corrections share a request without consuming its evidence', () => {
  const f = fixture(); f.request(); f.dispatch(input())
  assert.deepEqual(f.bindings.input(f.call('first')), input())
  assert.deepEqual(f.bindings.input(f.call('correction')), input())
})

test('ended steps, disposal and a new Agent do not restore an old binding', () => {
  const f = fixture(); f.request(); f.dispatch(input())
  f.bindings.event(f.agent.session, { type: 'step/end', data: { turn: 1, step: 1 } })
  f.dispatch(input(2)); assert.equal(f.bindings.input(f.call('ended')), undefined)
  f.request(2); f.bindings.disposed(f.agent); f.dispatch(input(3))
  assert.equal(f.bindings.input(f.call('disposed', 2)), undefined)
  const other = { session: f.agent.session }
  const fake = { agent: other, callId: 'other', token: {} }
  f.bindings.executing(fake); assert.equal(f.bindings.input(fake), undefined)
})

test('missing step coordinates, unmarked requests or nonopaque tokens cannot create a binding', () => {
  const f = fixture(); f.bindings.requested(f.agent, undefined, undefined, f.signal); f.dispatch(input())
  assert.equal(f.bindings.input(f.call('missing-step')), undefined)
  f.bindings.requested(f.agent, 1, 1, undefined); f.dispatch(input())
  assert.equal(f.bindings.input(f.call('missing-signal')), undefined)
  f.request(); f.dispatch(input(), {}, false)
  assert.equal(f.bindings.input(f.call('unmarked')), undefined)
  f.dispatch(input())
  f.bindings.event(f.agent.session, { type: 'tool/call', data: { turn: 1, step: 1, callId: 'not-opaque' } })
  const invalid = { agent: f.agent, callId: 'not-opaque', token: 'text' }
  f.bindings.executing(invalid); assert.equal(f.bindings.input(invalid), undefined)
  assert.equal(f.bindings.input({ token: {} }), undefined)
})

test('a new binding uses the actual resumed request snapshot without needing a new context event', () => {
  const f = fixture(); f.request(); f.dispatch(input(4))
  assert.deepEqual(f.bindings.input(f.call()), input(4))
})
