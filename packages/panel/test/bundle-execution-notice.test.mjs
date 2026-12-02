import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { register } from 'tsx/esm/api'
register()

const dom = new JSDOM('<div id="root"></div>')
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
globalThis.React = React
const { act } = await import('react-dom/test-utils')
const { createRoot } = await import('react-dom/client')
const { BundleExecutionNotice } = await import('../src/client/bundle-execution-notice.tsx')
const { PanelLocaleContext } = await import('../src/panel-i18n.tsx')

test('only a matching unsuccessful terminal run produces a localized Bundle notice', async () => {
  const root = createRoot(document.querySelector('#root'))
  const props = { sessionId: 'S', projectId: 'P', skill: 'example', checkpoint: 'before' }
  const text = () => document.querySelector('[role=status]')?.textContent
  const show = (read, extra = {}, locale = 'zh-CN') => act(async () => root.render(
    React.createElement(PanelLocaleContext.Provider, { value: locale },
      React.createElement(BundleExecutionNotice, { ...props, ...extra, read }))))
  const result = (outcome, diagnostics, extra = {}) => ({ ...props, ...extra,
    lastOutcome: { invocationId: 'I', commit: 'run', outcome, diagnostics } })
  try {
    await show(async () => ({ ...props }))
    assert.equal(text(), undefined)
    await show(async () => result('failed', ['来源服务连接中断。']))
    assert.equal(text(), '上次运行失败。 来源服务连接中断。')
    await show(async () => result('cancelled', ['User cancelled the run.']), {}, 'en-US')
    assert.equal(text(), 'The last run was cancelled. User cancelled the run.')
    await show(async () => result('no-progress', []))
    assert.equal(text(), '上次运行未完成。 未能确定原因。')
    for (const mismatch of [{ projectId: 'other' }, { skill: 'other' }, { checkpoint: 'other' }]) {
      await show(async () => result('failed', [], mismatch))
      assert.equal(text(), undefined)
    }
    let finishOldRead
    await show(() => new Promise(resolve => { finishOldRead = resolve }))
    await show(async () => ({ ...props, checkpoint: 'success' }), { checkpoint: 'success' })
    await act(async () => finishOldRead(result('failed', ['stale'])))
    assert.equal(text(), undefined)
  } finally { await act(async () => root.unmount()) }
})
