import test from 'node:test'
import assert from 'node:assert/strict'
import { openPanelTarget, panelEntryUrl } from '../src/panel-entry-url.mjs'

const token = 'a'.repeat(64)
const tokenUrl = `http://127.0.0.1:64687/#${token}`
const localUrl = 'http://127.0.0.1:64687/browser/0123456789abcdef0123456789abcdef/'

test('Qoder openPanel keeps the issued token fragment intact and moves view into the query', () => {
  const entry = openPanelTarget({ url: tokenUrl, host: 'qoder', codexDesktop: false })
  assert.equal(entry.placement, 'right')
  assert.equal(entry.target.type, 'browser')
  const url = new URL(entry.target.url)
  assert.equal(url.pathname, '/')
  assert.equal(url.host, '127.0.0.1:64687')
  assert.equal(url.searchParams.get('view'), 'panel-only')
  assert.equal(url.hash, `#${token}`)
  // This is the exact value client.tsx sends as X-Design-Token.
  assert.equal(url.hash.slice(1), token, 'the client must read only the token from the fragment')
})

test('Codex Desktop openPanel keeps the issued token fragment intact and moves view into the query', () => {
  const entry = openPanelTarget({ url: tokenUrl, host: 'codex', codexDesktop: true })
  const url = new URL(entry.target.url)
  assert.equal(url.search, '?view=panel-only')
  assert.equal(url.hash, `#${token}`)
})

test('openPanel preserves an existing query and raw fragment while adding panel-only', () => {
  const entry = openPanelTarget({ url: `http://127.0.0.1:64687/?browserAccess=token&x=1#${token}`, host: 'qoder', codexDesktop: false })
  const url = new URL(entry.target.url)
  assert.deepEqual([...url.searchParams], [['browserAccess', 'token'], ['x', '1'], ['view', 'panel-only']])
  assert.equal(url.hash, `#${token}`)
})

test('openPanel also selects panel-only for local browser access without a token', () => {
  const entry = openPanelTarget({ url: localUrl, host: 'qoder', codexDesktop: false })
  const url = new URL(entry.target.url)
  assert.equal(url.pathname, '/browser/0123456789abcdef0123456789abcdef/')
  assert.equal(url.search, '?view=panel-only')
  assert.equal(url.hash, '')
})

test('panelEntryUrl keeps the fragment after the query for any entry shape', () => {
  for (const entry of [tokenUrl, localUrl, `${tokenUrl}?b?a=1`]) {
    const composed = panelEntryUrl(entry, 'panel-only')
    assert.equal(composed.indexOf('#') === -1 || composed.indexOf('?') < composed.indexOf('#'), true)
  }
})

test('openPanel stays absent for hosts without the panel-only contract', () => {
  assert.equal(openPanelTarget({ url: tokenUrl, host: 'codex', codexDesktop: false }), undefined)
  assert.equal(openPanelTarget({ url: tokenUrl, host: 'claude-code', codexDesktop: false }), undefined)
})