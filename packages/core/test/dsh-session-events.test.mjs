import assert from 'node:assert/strict'
import test from 'node:test'
const { register } = await import('tsx/esm/api'); register()
const { designSessionEvents, designInvocationInput, hasNewDesignDirectUserInput } = await import('../src/dsh-session-events.ts')

test('official snapshot accessor keeps inherited history and receiver binding', () => {
  const inherited = { type: 'user/message', seq: 0 }, own = { type: 'turn/start', seq: 1 }
  const session = {
    log: [inherited, own],
    snapshotEvents() { return Object.freeze([...this.log]) },
    ownEvents() { throw new Error('must not replace full history with child-only events') },
    get events() { throw new Error('legacy getter must not run on official host') },
  }
  assert.deepEqual(designSessionEvents(session), [inherited, own])
  const snapshot = designSessionEvents(session)
  session.log.push({ type: 'turn/end', seq: 2 })
  assert.equal(snapshot.length, 2)
  assert.equal(designSessionEvents(session).length, 3)
})

test('legacy events accessor remains supported without an ownEvents fallback', () => {
  const events = [{ type: 'turn/start' }]
  assert.equal(designSessionEvents({ events }), events)
  assert.throws(() => designSessionEvents({ ownEvents: () => [] }), /neither snapshotEvents\(\) nor events/)
})

test('the original call fixes the turn and input count together, without hiding later steering', () => {
  const user = { type: 'user/message', data: { source: { kind: 'user' } } }
  const events = [
    user, { type: 'user/message', data: { source: { kind: 'runtime-context' } } },
    { type: 'tool/call', data: { name: 'run_design_skill', callId: 'first', turn: 7 } },
    user, { type: 'tool/call', data: { name: 'run_design_skill', callId: 'next', turn: 8 } },
  ]
  let reads = 0
  const session = { snapshotEvents() { reads++; return events } }
  const original = designInvocationInput(session, 'first')
  assert.deepEqual(original, { turn: 7, directUserInputs: 1 })
  assert.equal(reads, 1)
  assert.equal(hasNewDesignDirectUserInput(session, original.directUserInputs), true)
  assert.deepEqual(designInvocationInput({ events }, 'next'), { turn: 8, directUserInputs: 2 })
  assert.deepEqual(designInvocationInput(session, 'unknown'), {})
  assert.deepEqual(designInvocationInput({}, 'first'), {})
})
