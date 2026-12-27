import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDshTestRuntime } from '../../core/test/dsh-asar-test-loader.mjs'

const runtime = loadDshTestRuntime({ asar: process.env.DSH_TEST_ASAR, webAnchor: process.env.DSH_TEST_WEB_ANCHOR })
const { registerStudioCustomizationTool } = await import('../src/authoring-tools.ts')
test.after(() => runtime.close())

test('filtered catalog distinguishes project Kit names from Studio working-copy ids', async () => {
  const agent = { id: 'selection-session' }
  const query = { query: '工单规则工作台' }
  const rows = { kits: [], bundles: [], currentKits: [
    { name: 'local_kit_d32411fc_7daf_4a9e_9aa7_30bba26640ef', description: '工单规则工作台' },
    { name: 'local_kit_735ab015_63ea_4619_b51c_7abf97d92cec', description: '工单规则工作台 15134807' },
  ] }
  let tool
  registerStudioCustomizationTool({ tools: { register(value) { tool = value } }, systemPrompt: { section() {} }, get() {} }, {
    async catalog(caller, input) { assert.equal(caller, agent); assert.deepEqual(input, query); return rows },
  })
  const args = { action: 'catalog', request: query }
  const reply = await tool.execute(args, { agent, signal: new AbortController().signal })
  const [data, usage] = tool.output.render(args, reply)
  assert.deepEqual(JSON.parse(data.text).result, rows)
  assert.match(usage.text, /select_design_mindset.*currentKits\[\]\.name/)
  assert.match(usage.text, /working-copy id.*list/)
})

test('an empty filtered catalog preserves the requested Kit and the source receipt', () => {
  let tool
  registerStudioCustomizationTool({ tools: { register(value) { tool = value } }, systemPrompt: { section() {} } }, {})
  const args = { action: 'catalog', request: { query: 'requested Kit' } }
  const content = JSON.stringify({ result: { kits: [], bundles: [], currentKits: [] }, studioUrl: '/design-studio/' })
  const [data, guidance] = tool.output.render(args, { content })
  assert.equal(data.text, content)
  assert.match(guidance.text, /no selectable Kits/i)
  assert.match(guidance.text, /preserve the current selection/i)
  assert.doesNotMatch(guidance.text, /call select_design_mindset/i)
})

test('new project guidance respects a named Kit and allows automatic selection for an open choice', async () => {
  const { runDesignProjectCommand } = await import('../../core/src/design-project-adapter.ts')
  const record = { projectId: 'example', name: 'Example', root: '/example' }
  const result = await runDesignProjectCommand({ verb: 'new', argument: record.name }, {
    projects: { async create() { return record }, async snapshot() { return { checkpoint: 'saved', bundleStates: {} } } },
    conversation: { async select() { return { revision: 1 } } },
  })
  assert.match(result.conversationPrompt, /精确匹配/)
  assert.match(result.conversationPrompt, /保持当前选择/)
  assert.match(result.conversationPrompt, /未指定 Kit.*自动匹配/)
})

test('model catalog avoids repeating identical descriptions; the receipt and other locales remain intact', () => {
  let tool
  registerStudioCustomizationTool({ tools: {register(t) {tool=t}}, systemPrompt: {section(){}} }, {})
  const description='A long exact English description. '.repeat(5)
  const shared={name:'source',version:'1',description,displayDescription:{en:description,zh:'中文'},usedBy:['kit']}
  const distinct={...shared,name:'different',description:description+'extra'}
  const raw={result:{kits:[],bundles:[shared,distinct],currentKits:[{name:'kit'}]}}
  const reply={content:JSON.stringify(raw)}
  const [data,explanation]=tool.output.render({action:'catalog',request:{}},reply)
  const view=JSON.parse(data.text)
  const row=view.result.bundles[0]
  assert.equal(row.descriptionLocale,'en')
  assert.equal(row.description,undefined)
  row.description=row.displayDescription[row.descriptionLocale]
  delete row.descriptionLocale
  assert.deepEqual(view,raw)
  assert.deepEqual(JSON.parse(reply.content),raw)
  assert.match(explanation.text,/descriptionLocale/)
})
