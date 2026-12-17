import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDshTestRuntime } from '../../core/test/dsh-asar-test-loader.mjs'

const runtime = loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR })
const { registerStudioCustomizationTool } = await import('../src/authoring-tools.ts')
test.after(() => runtime.close())

for (const port of [62604, undefined]) {
  test(`navigation returns the bound Studio link without loading the catalog (port ${port})`, async () => {
    let tool
    const calls = []
    const installed = { kits: [{ name: 'web_app', version: '1.3' }], bundles: [{ name: 'business_rules' }] }
    const ctx = { tools: { register(value) { tool = value } }, systemPrompt: { section() {} },
      get(name) { return name === 'webServer' && port ? { port } : undefined } }
    const agent = { id: 'session-entry/with space' }
    const service = { async catalog(actual, query) { calls.push([actual, query]); return installed } }
    registerStudioCustomizationTool(ctx, service)
    const path = '/design-studio/?agentId=session-entry%2Fwith%20space'
    const studioUrl = port ? new URL(path, 'http://127.0.0.1:' + port).href : path
    const invoke = (action, request, actual = agent) => tool.execute({ action, request }, { agent: actual, signal: new AbortController().signal })
    assert(tool.parameters.properties.action.enum.includes('link'))
    const args = { action: 'link', request: {} }
    const result = await invoke(args.action, args.request)
    assert.deepEqual(JSON.parse(result.content), { studioUrl })
    assert.deepEqual(tool.output.render(args, result), [{ type: 'text', text: result.content }])
    await assert.rejects(invoke('link', { agentId: 'other' }))
    await assert.rejects(invoke('link', {}, null))
    assert.deepEqual(calls, [])
    assert.deepEqual(JSON.parse((await invoke('catalog', { query: 'business' })).content), { result: installed, studioUrl })
    assert.deepEqual(calls, [[agent, { query: 'business' }]])
  })
}
