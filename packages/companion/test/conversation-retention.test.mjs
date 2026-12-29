/** React identity regression; browser walkthrough separately verifies layout/scrolling. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'

// Reuse the Panel's existing test DOM dependency; no Companion runtime install.
const requirePanel = createRequire(new URL('../../panel/package.json', import.meta.url))
const { JSDOM } = requirePanel('jsdom')
// Match the normal client build's existing React 18 owner, without installation.
const aliases = registerHooks({resolve(specifier, context, next) {
  return next(/^(react|react-dom)(\/|$)/.test(specifier) ? pathToFileURL(requirePanel.resolve(specifier)).href : specifier, context)
}})
const dom = new JSDOM('<div id="root"></div>', { url:'https://conversation.test/', pretendToBeVisual:true })
for (const key of ['window','document','HTMLElement','Element','Node','MutationObserver']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
HTMLElement.prototype.scrollTo = function () {}
HTMLElement.prototype.scrollIntoView = function () {}
const React = await import('react')
globalThis.React = React
const { createRoot } = await import('react-dom/client')
const { Conversation } = await import('../src/conversation.tsx')

test('retained tool disclosure, output node and composer survive the bounded history window moving', async () => {
  const root = createRoot(document.getElementById('root'))
  const message = i => ({ id:`m-${i}`,role:'assistant',label:'Codex',text:`Message ${i}`,status:'completed' })
  const tool = { id:'retained-call',role:'tool',label:'Run command',text:'',status:'completed',
    toolDetails:{command:'printf STABILITY',stdout:'line one\nline two',exitCode:0} }
  let rows = [...Array.from({length:199},(_,i)=>message(i)),tool]
  const show = async () => { await React.act(async () => root.render(React.createElement(Conversation, {
    locale:'en',hostLabel:'Codex',visible:true,onClose(){},send:async()=>assert.fail('must not send'),
    beforeComposer: React.createElement('aside', { 'aria-label': 'Design suggestions' }, 'Review this change'),
    initialDraft:'Unsent draft stays here',value:{available:true,recordedStatus:'running',rows,omitted:1},
  })))
    await React.act(async()=>{await new Promise(requestAnimationFrame)})
  }
  try {
    await show()
    assert.equal(document.querySelectorAll('aside[aria-label="Design suggestions"]').length, 1)
    const detail = document.querySelector('.companion-tool-detail')
    await React.act(async () => detail.querySelector('summary').click())
    assert.equal(detail.open,true)
    const output = detail.querySelector('pre[aria-label="Output"]')
    output.scrollTop = 72
    rows = [...rows.slice(1),message('new')]
    await show()
    assert.ok(document.body.textContent.includes('Message new'),'newly appended records must appear after the window shifts')
    assert.equal(document.querySelector('.companion-tool-detail'),detail,'same recorded call must retain its DOM across index changes')
    assert.equal(detail.open,true)
    assert.equal(detail.querySelector('pre[aria-label="Output"]'),output)
    assert.equal(output.scrollTop,72)
    assert.equal(document.querySelector('textarea').value,'Unsent draft stays here')
    rows = rows.map(row=>row.id===tool.id?{...row,toolDetails:{...row.toolDetails,stdout:'new native output'}}:row)
    await show()
    assert.equal(detail.querySelector('pre[aria-label="Output"]'),output)
    assert.equal(output.textContent,'new native output')
    assert.equal(detail.open,true)
  } finally { await React.act(async()=>root.unmount());dom.window.close();aliases.deregister() }
})
