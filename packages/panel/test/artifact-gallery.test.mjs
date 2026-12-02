import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('<div id="root"></div>', { url: 'http://127.0.0.1:3000/' })
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react'); globalThis.React = React
const { createRoot } = await import('react-dom/client')
const { ArtifactGallery } = await import('../src/artifact-gallery.tsx')
after(() => dom.window.close())

test('media is click-to-load, uses native controls, cancels old selection, and isolates errors', async () => {
  const root = createRoot(document.getElementById('root'))
  const paths = ['shots/one.mp4', 'shots/two.mp4', 'shots/notes.md'], calls = []
  const options = { locale: 'en-US', artifactFiles: Object.fromEntries(paths.map(path => [path, 'metadata:1'])),
    readArtifact: async path => { assert.equal(path, paths[2], 'video must never be read as UTF-8'); return { found: true, content: 'Preserved production notes' } },
    resolveMediaArtifact: async (path, signal) => {
      calls.push({ path, signal })
      if (path === paths[1]) return new Promise(() => {})
      return { found: true, url: '/media/pinned-one', mediaType: 'video/mp4', byteLength: 80 * 1024 * 1024 }
    } }
  const click = index => React.act(async () => document.querySelectorAll('.dsh-design-artifact-list button')[index].click())
  try {
    await React.act(async () => root.render(React.createElement(ArtifactGallery, { paths, options })))
    assert.equal(calls.length, 0)
    assert.equal(document.querySelector('video'), null)
    await click(0)
    assert.equal(calls.length, 1)
    assert.equal(document.querySelector('video').getAttribute('preload'), 'none')
    assert.equal(document.querySelector('video').hasAttribute('controls'), true)
    assert.equal(document.querySelector('video').hasAttribute('autoplay'), false)
    await React.act(async () => document.querySelector('video').dispatchEvent(new dom.window.Event('error')))
    assert.match(document.body.textContent, /original is preserved/)
    await click(2)
    assert.match(document.querySelector('pre').textContent, /Preserved production notes/)
    await click(1)
    assert.equal(calls.at(-1).signal.aborted, false)
    await click(2)
    assert.equal(calls.at(-1).signal.aborted, true)
    assert.match(document.querySelector('pre').textContent, /Preserved production notes/)
  } finally { await React.act(async () => root.unmount()) }
})
