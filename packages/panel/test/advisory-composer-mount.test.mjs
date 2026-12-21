import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { AdvisoryComposerMount, revealAdvisoryComposerInbox } from '../src/client/advisory-composer-mount.tsx'
import { AdvisoryReviewCard } from '../src/client/ported/design/AdvisoryReviewCard.tsx'

function environment({ hidden = false, hostSession = 's', contract = true } = {}) {
  const dom = new JSDOM(`<main data-conversation-content data-conversation-session="${hostSession}">
    <div ${contract ? 'data-composer-seat' : ''}>
      <div data-chain-overlay-fallback="conversation.composer" style="display:${hidden ? 'none' : 'contents'}"><div id="root"></div></div>
      <div id="question"><textarea aria-label="Answer"></textarea></div>
    </div></main>`, { pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document,
    MutationObserver: dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'zh-CN' } })
  const root = createRoot(document.getElementById('root'))
  const fallback = document.querySelector('[data-chain-overlay-fallback]')
  const answer = document.querySelector('textarea')
  answer.value = '保留尚未提交的答案'
  answer.focus()
  return { dom, root, fallback, answer, dispose: async () => { await act(async () => root.unmount()); dom.window.close() } }
}
const entry = id => ({ status: 'pending', stale: false, publishedAt: 1700000000000, publishedRevision: Number(id),
  advisory: { id, profile: 'test', attention: 'human-review', kind: 'suggestion', summary: `Suggestion ${id}`,
    items: [{ id: `item-${id}`, title: `Question ${id}`, detail: 'Detail', references: [] }], acceptanceInstruction: 'Review' } })
const click = async selector => { await act(async () => document.querySelector(selector).click()) }

test('composer takeover preserves the same reading card, error, page and native answer', async () => {
  const env = environment()
  try {
    await act(async () => env.root.render(React.createElement(AdvisoryComposerMount, { sessionId: 's' },
      React.createElement(AdvisoryReviewCard, { entries: [entry('1'), entry('2')], readingScope: 'takeover-preserve',
        emptyText: 'Empty', onAccept: async () => {}, onRecordAccepted: async () => ({}),
        onDismiss: async () => { throw new Error('Save unavailable') } }))))
    await click('.dsh-advisory-next')
    await click('.dsh-advisory-reject')
    const card = document.querySelector('.dsh-advisory-card')
    const error = document.querySelector('.dsh-advisory-error')
    assert.match(error.textContent, /未能保存拒绝操作，请重试|Could not save your rejection/)
    const mount = card.closest('[data-advisory-session]')
    assert.ok(env.fallback.contains(mount))
    env.answer.focus()
    for (const display of ['none', 'contents', 'none']) {
      await act(async () => { env.fallback.style.display = display })
      assert.equal(document.querySelector('.dsh-advisory-card'), card, 'same portal target retains the card instance')
      assert.equal(document.querySelector('.dsh-advisory-error'), error, 'failed action remains recoverable')
      assert.equal(document.querySelector('[data-advisory-id]').dataset.advisoryId, '1')
      assert.equal(env.answer.value, '保留尚未提交的答案')
      assert.equal(document.activeElement, env.answer, 'automatic relocation does not focus the advisory')
      assert.equal(env.fallback.contains(mount), display !== 'none')
      if (display === 'none') assert.equal(mount.parentElement.firstElementChild, mount)
    }
    await act(async () => env.root.unmount())
    assert.equal(document.querySelector('[data-advisory-session]'), null, 'portal is removed even outside React host subtree')
    env.fallback.style.display = 'contents'
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(document.querySelector('[data-advisory-session]'), null, 'observer is disposed')
  } finally { env.dom.window.close() }
})

test('opening during an existing takeover works; absent or foreign host contracts stay local', async () => {
  for (const options of [{ hidden: true }, { hidden: true, hostSession: 'other' }, { hidden: true, contract: false }]) {
    const env = environment(options)
    try {
      await act(async () => env.root.render(React.createElement(React.StrictMode, null,
        React.createElement(AdvisoryComposerMount, { sessionId: 's' }, React.createElement('button', null, 'Review')))))
      const mount = document.querySelector('[data-advisory-session]')
      const canRelocate = options.hostSession !== 'other' && options.contract !== false
      assert.equal(env.fallback.contains(mount), !canRelocate)
      assert.equal(document.activeElement, env.answer)
      assert.equal(document.querySelectorAll('[data-advisory-session]').length, 1)
    } finally { await env.dispose() }
  }
})

test('explicit reveal targets the matching session only', async () => {
  const env = environment({ hidden: true })
  try {
    const other = document.createElement('div')
    other.dataset.advisorySession = 'other'
    other.innerHTML = '<section id="dsh-advisory-composer-inbox" tabindex="-1"></section>'
    document.body.prepend(other)
    await act(async () => env.root.render(React.createElement(AdvisoryComposerMount, { sessionId: 's' },
      React.createElement('section', { id: 'dsh-advisory-composer-inbox', tabIndex: -1 }, 'Current'))))
    const own = document.querySelector('[data-advisory-session="s"] section')
    let scrolled = false
    own.scrollIntoView = () => { scrolled = true }
    window.requestAnimationFrame = callback => callback()
    revealAdvisoryComposerInbox('s')
    assert.equal(document.activeElement, own)
    assert.equal(scrolled, true)
  } finally { await env.dispose() }
})
