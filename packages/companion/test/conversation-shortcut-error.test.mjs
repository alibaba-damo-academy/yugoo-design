/** Actual source component interaction; no browser or native Host acceptance. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { register } from 'tsx/esm/api'
const panelRequire = createRequire(new URL('../../panel/package.json', import.meta.url))
const { JSDOM } = panelRequire('jsdom')
const reactUrls = new Map(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client']
  .map(name => [name, pathToFileURL(panelRequire.resolve(name)).href]))
const hooks = registerHooks({ resolve(name, context, next) {
  return reactUrls.has(name) ? { url: reactUrls.get(name), shortCircuit: true } : next(name, context)
} })
test.after(() => hooks.deregister())
const dom = new JSDOM('<div id="root"></div>', { url: 'https://conversation.test/', pretendToBeVisual: true })
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Event', 'MouseEvent', 'MutationObserver', 'requestAnimationFrame', 'MessageChannel']) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.HTMLElement.prototype.scrollTo = function ({ top }) { this.scrollTop = top }
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
const React = await import('react')
// Compatible with the original pre-localization component and the automatic JSX source check.
globalThis.React = React
const { createRoot } = await import('react-dom/client')
const loader = register({ namespace: 'conversation-shortcut', tsconfig: new URL('../../panel/tsconfig.json', import.meta.url).pathname })
const { Conversation } = await loader.import('../src/conversation.tsx', import.meta.url)
test.after(() => { dom.window.close(); loader.unregister() })

test('failed design shortcut shows a composer error, retains the unsent draft and never retries itself', async () => {
  const root = createRoot(document.getElementById('root')), sent = []
  try {
    await React.act(async () => root.render(React.createElement(Conversation, {
      locale: 'en', hostLabel: 'Codex', thread: 'test-thread', visible: true, onClose() {},
      value: { available: true, rows: [], omitted: 0 }, initialDraft: 'Keep my separate unsent request.',
      send: async text => { sent.push(text); throw new Error('Fixture transport disconnected. Reconnect before trying again.') },
    })))
    await React.act(async () => { document.querySelector('.companion-notify').click(); await new Promise(resolve => setImmediate(resolve)) })
    assert.equal(sent.length, 1)
    assert.match(document.querySelector('[role="alert"]').textContent, /Fixture transport disconnected/)
    assert.equal(document.querySelector('textarea').value, 'Keep my separate unsent request.')
    assert.equal(document.querySelector('.companion-notify').disabled, false)
    await React.act(async () => { await new Promise(resolve => setImmediate(resolve)) })
    assert.equal(sent.length, 1, 'recovery requires another explicit user action')
  } finally {
    await React.act(async () => root.unmount())
  }
})

test('confirmed native reception removes the message from the queue while preserving history and the next draft', async () => {
  const root = createRoot(document.getElementById('root'))
  const message = 'My received design feedback', draft = 'Keep the next unsent feedback.'
  const record = { id: 'sent', text: message, submission: 'sending', consumption: 'pending' }
  const props = { locale: 'en', thread: 'test-thread', visible: true, onClose() {}, send: async () => assert.fail('readback must not resend'), initialDraft: draft }
  try {
    for (const hostLabel of ['Codex', 'Claude Code', 'Qoder CLI', 'Qwen Work', 'WorkBuddy']) {
      const render = async value => React.act(async () => root.render(React.createElement(Conversation, { ...props, hostLabel, value })))
      await render({ available: true, rows: [], omitted: 0, messageDeliveries: [record] })
      assert.match(document.querySelector('.companion-message-deliveries').textContent, /My received design feedback/)
      const queued = { ...record, submission: 'queued' }
      await render({ available: true, rows: [], omitted: 0, messageDeliveries: [queued] })
      assert.equal(document.querySelectorAll('.companion-message-deliveries li').length, 1)
      const consumed = { ...queued, consumption: 'consumed' }
      await render({ available: true, rows: [{ id: 'native-user', role: 'user', label: 'You', text: message, status: 'completed' }],
        omitted: 0, messageDeliveries: [consumed] })
      assert.equal(document.querySelector('.companion-message-deliveries') === null, true, hostLabel)
      const history = document.querySelector('.companion-conversation-history')
      // The thread store publishes new native messages on its next scheduler tick.
      await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
      assert.match(history.textContent, /My received design feedback/)
      assert.equal(document.querySelector('textarea').value, draft)
      assert.equal(consumed.consumption, 'consumed', 'presentation does not delete or alter delivery evidence')
    }
  } finally { await React.act(async () => root.unmount()) }
})

test('pending, failed and unconfirmed deliveries remain visible alongside consumed conversation history', async () => {
  const root = createRoot(document.getElementById('root'))
  const deliveries = [
    { id: 'pending', text: 'Waiting input', submission: 'queued', consumption: 'pending' },
    { id: 'unknown', text: 'Hook handoff only', submission: 'hook_received', consumption: 'unconfirmed' },
    { id: 'failed', text: 'Failed input', submission: 'not_submitted', consumption: 'unconfirmed' },
    { id: 'received', text: 'Already received', submission: 'queued', consumption: 'consumed' },
  ]
  try {
    await React.act(async () => root.render(React.createElement(Conversation, {
      locale: 'en', hostLabel: 'Codex', thread: 'test-thread', visible: true, onClose() {}, send: async () => {},
      value: { available: true, rows: [], omitted: 0, messageDeliveries: deliveries },
    })))
    const queue = document.querySelector('.companion-message-deliveries')
    assert.equal(queue.querySelectorAll('li').length, 3)
    for (const text of ['Waiting input', 'Hook handoff only', 'Failed input']) assert.ok(queue.textContent.includes(text))
    assert.equal(queue.textContent.includes('Already received'), false)
    assert.equal(deliveries.length, 4, 'backend read receipts stay intact')
  } finally { await React.act(async () => root.unmount()) }
})
