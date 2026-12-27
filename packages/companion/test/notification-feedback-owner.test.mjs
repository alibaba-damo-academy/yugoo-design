/** Execute the actual source adapter method with bounded ports; not native Host acceptance. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'
import { requireNotificationAccepted } from '../src/notification-result.mjs'

const source = await readFile(new URL('../src/client.tsx', import.meta.url), 'utf8')
const tree = ts.createSourceFile('client.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
let method, continuation, noticeHandler
const visit = node => {
  if (ts.isBinaryExpression(node) && node.left.getText(tree) === 'onNotice' && ts.isArrowFunction(node.right) && node.right.body.getText(tree).includes('setNotice')) noticeHandler = node.right
  if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'runtime') {
    method = node.initializer.properties.find(property => property.name?.getText(tree) === 'sendPrompt').initializer
  }
  if (ts.isJsxAttribute(node) && node.name.getText(tree) === 'onContinue' && node.initializer?.expression?.getText(tree).includes('runtime.sendPrompt')) continuation = node.initializer.expression
  ts.forEachChild(node, visit)
}
visit(tree)
assert.ok(method, 'the existing runtime adapter owns notification feedback')
const compiled = ts.transpileModule(`(${method.getText(tree)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
function harness(result, failure) {
  const notices = [], notificationErrors = [], saving = [], polls = []
  const context = { Error, rpc: async () => { if (failure) throw failure; return result },
    requireNotificationAccepted, companionChromeMessages: () => undefined,
    companionLocale: { getSnapshot: () => ({ active: 'en' }) },
    currentHostLabel: () => 'Codex', nativeHostLabel: 'Codex', hostInfo: { host: 'codex' },
    currentChrome: key => key, onNotice: (...args) => notices.push(args),
    panelStore: { getSnapshot: () => ({ saving: false, error: 'Earlier save delivery failed' }) },
    lastNotificationFailure: 'Earlier save delivery failed', setSaving: value => saving.push(value),
    onNotificationError: value => notificationErrors.push(value), requestLivePoll: () => polls.push(true),
  }
  return { send: vm.runInNewContext(compiled, context), context, notices, notificationErrors, saving, polls }
}

test('ordinary chat failure stays with its composer and cannot replace saved-notification recovery', async () => {
  const error = new Error('Transport disconnected')
  const h = harness(undefined, error)
  await assert.rejects(h.send('', 'Keep this unsent message'), failure => failure === error)
  assert.deepEqual(h.notices, [])
  assert.deepEqual(h.notificationErrors, [])
  assert.deepEqual(h.saving, [])
  assert.equal(h.context.lastNotificationFailure, 'Earlier save delivery failed')
})

test('ordinary accepted chat shows its receipt while preserving saved-notification recovery', async () => {
  const accepted = harness({ accepted: true, status: 'submitted_unverified' })
  await accepted.send('', 'Continue reviewing')
  assert.deepEqual(accepted.notices, [[requireNotificationAccepted({ accepted: true, status: 'submitted_unverified' }, 'Codex')]])
  assert.deepEqual(accepted.notificationErrors, [])
  assert.deepEqual(accepted.polls, [true])
  assert.equal(accepted.context.lastNotificationFailure, 'Earlier save delivery failed')
  const denied = harness({ accepted: false, status: 'denied' })
  await assert.rejects(denied.send('', 'Review the current design'))
  assert.deepEqual(denied.notices, [])
})

test('saved-event notification keeps failure recovery and clears only its own acknowledged error', async () => {
  const error = new Error('Saved event delivery failed'), saved = [{ eventId: 'saved-event' }]
  const failed = harness(undefined, error)
  await assert.rejects(failed.send('', 'Saved changes', undefined, saved), failure => failure === error)
  assert.equal(failed.notices.length, 2)
  assert.deepEqual(failed.notices.at(-1), [''], 'a failed send clears its progress notice instead of duplicating the error')
  assert.deepEqual(failed.notificationErrors, [error.message], 'the existing error owner displays one message without an Error prefix')
  assert.equal(failed.context.lastNotificationFailure, error.message)
  const accepted = harness({ accepted: true, status: 'user_input_accepted' })
  await accepted.send('', 'Saved changes', undefined, saved)
  assert.equal(accepted.notices.length, 2)
  assert.deepEqual(accepted.notificationErrors, [''])
  assert.deepEqual(accepted.saving, [false])
  assert.equal(accepted.context.lastNotificationFailure, undefined)
})

test('all accepted save notifications use the same ordinary notice, independent of host processing status', async () => {
  for (const status of ['user_input_accepted', 'queued', 'submitted_unverified', 'hook_received', 'queued_for_resume']) {
    const h = harness({ accepted: true, status })
    await h.send('', 'Saved changes', undefined, [{ eventId: 'saved-event' }])
    assert.deepEqual(h.notices.at(-1), [requireNotificationAccepted({ accepted: true, status }, 'Codex')])
    assert.deepEqual(h.notificationErrors, [''])
  }
})

test('ordinary notices expire five seconds after the latest notice and manual dismissal cancels the timer', () => {
  assert.ok(noticeHandler)
  let time = 0, nextId = 0, visible = ''
  const pending = new Map()
  const context = {
    noticeTimer: undefined,
    setNotice: value => { visible = value },
    setTimeout: (callback, duration) => { const id = ++nextId; pending.set(id, { callback, due: time + duration }); return id },
    clearTimeout: id => pending.delete(id),
  }
  const show = vm.runInNewContext(ts.transpileModule(`(${noticeHandler.getText(tree)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
  const advance = elapsed => {
    time += elapsed
    for (const [id, timer] of pending) if (timer.due <= time) { pending.delete(id); timer.callback() }
  }
  show('First notice'); advance(3000); show('Later notice'); advance(2000)
  assert.equal(visible, 'Later notice', 'an earlier timer must not close a later notice')
  advance(2999); assert.equal(visible, 'Later notice')
  advance(1); assert.equal(visible, '')
  show('Dismiss manually'); show(''); assert.equal(pending.size, 0)
  show('After dismissal'); advance(4999); assert.equal(visible, 'After dismissal')
  advance(1); assert.equal(visible, '')
})

test('the continuation action owns its failed-send notice and keeps its one-shot admission', async () => {
  assert.ok(continuation)
  const notices = [], submitted = [], attempts = { current: new Map() }
  const context = { Error, thread: 'thread', continuationStatus: undefined, continuationKey: 'gate',
    trialControls: { current: { dirty: false, saving: false } }, panelStore: { getSnapshot: () => ({ saving: false }) },
    attempts, refreshAttempts() {}, currentContinuation: { current: 'gate' },
    lastContinuationError: { current: undefined }, browserRandomUuid: () => 'request',
    setError: text => notices.push(text),
    runtime: { sendPrompt: async (...args) => { submitted.push(args); throw new Error('Continuation transport disconnected') } },
  }
  const callback = vm.runInNewContext(ts.transpileModule(`(${continuation.getText(tree)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  callback('Continue design')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(notices, ['Continuation transport disconnected'])
  assert.equal(attempts.current.get('gate'), 'unknown')
  callback('Continue design')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(submitted.length, 1, 'a failure never silently retries the continuation')
  assert.equal(submitted[0][3]?.length, 0, 'continuing a different action must not deliver a failed save')

  context.continuationKey = context.currentContinuation.current = 'next'
  context.runtime.sendPrompt = async (...args) => {
    submitted.push(args)
    if (submitted.length === 2) requireNotificationAccepted({ accepted: false, status:'busy' }, 'Codex')
  }
  callback('Next')
  callback('Next')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(submitted.length, 2, 'double click submits only once')
  assert.equal(attempts.current.has('next'), false, 'explicit refusal releases the same action')
  callback('Next')
  await new Promise(resolve => setImmediate(resolve))
  callback('Next')
  assert.equal(submitted.length, 3, 'each deliberate retry submits once and acceptance locks the action')
  assert.equal(attempts.current.get('next'), 'accepted')
  assert.equal(attempts.current.get('gate'), 'unknown')
})
