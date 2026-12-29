import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createDesignMcp } from '../src/mcp.mjs'
import { chatgptPanelConnection, workMessageRuntime, hasWorkSender } from '../src/chatgpt-desktop-mcp.mjs'

const owner = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const chat = '6b31f02a-0000-4000-8000-000000000003'
const chat2 = '6b31f02a-0000-4000-8000-000000000004'

async function connect(t, options) {
  const server = createDesignMcp(options)
  const client = new Client({ name: 'panel-reply-test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(b)
  await client.connect(a)
  return client
}

test('without a desktop sender there is no submission to an arbitrary fallback', async () => {
  assert.equal(hasWorkSender(), false)
  assert.equal(await workMessageRuntime({ CODEX_APP_TOOLS_CALLER_HOST_ID: 'local', CODEX_APP_TOOLS_PIPE_PATH: '/tmp/unused' }), undefined)
  assert.equal(await workMessageRuntime({ CODEX_APP_TOOLS_CALLER_HOST_ID: 'durable' }), undefined)
  assert.equal(await workMessageRuntime({ CODEX_APP_TOOLS_CALLER_HOST_ID: 'durable',
    CODEX_APP_TOOLS_PIPE_PATH: fileURLToPath(import.meta.url) }), undefined)
  const connection = chatgptPanelConnection(owner, chat)
  assert.equal((await connection.probe()).status, 'unavailable')
  assert.equal((await connection.send('design change')).notSubmitted, true)
})

test('non-desktop MCP does not expose the local ChatGPT Panel tool', async t => {
  const client = await connect(t, { codexDesktop: false, openChatgptPanel: () => assert.fail() })
  assert.ok(!(await client.listTools()).tools.some(tool => tool.name === 'design_chatgpt_panel'))
})

test('ChatGPT uses the native conversation for delivery and the local thread for selection', { timeout: 15000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'design-chatgpt-reply-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const opened = [], closed = []
  const client = await connect(t, {
    codexDesktop: true,
    commandOptions: { projectsRoot: join(root, 'projects'), stateRoot: join(root, 'state'),
      kitRoot: fileURLToPath(new URL('../../skills-web-app/', import.meta.url)) },
    async openChatgptPanel({ threadId, projectRoot, chatgptConversationId }) {
      opened.push({ threadId, projectRoot, chatgptConversationId })
      return { url: 'http://127.0.0.1:12345/browser/abc/', connectionPath: '/private/bound.json', close: () => closed.push(threadId) }
    },
  })
  const here = { threadId: owner, 'x-codex-turn-metadata': JSON.stringify({ thread_id: owner, chatgpt_conversation_id: chat }) }
  const elsewhere = { 'x-codex-turn-metadata': { thread_id: other, chatgpt_conversation_id: chat2 } }
  const command = async (_meta, action, argument) => {
    const response = await client.callTool({ name: 'design_command', arguments: { action, argument }, _meta })
    assert.ok(!response.isError, response.content[0].text)
    return JSON.parse(response.content[0].text)
  }
  const panel = (_meta, args = {}) => client.callTool({ name: 'design_chatgpt_panel', arguments: args, _meta })
  const { selected } = await command(here, 'new', '语构活动报名')
  await command(elsewhere, 'open', selected.projectId)
  assert.equal((await panel({ threadId: owner })).isError, true)
  assert.equal((await panel({ ...here, ...elsewhere })).isError, true)
  assert.equal((await panel(here, { threadId: other })).isError, true)
  assert.equal(opened.length, 0)
  for (const meta of [here, here, elsewhere]) {
    const result = await panel(meta)
    assert.ok(!result.isError, result.content[0].text)
    assert.match(JSON.parse(result.content[0].text).url, /view=panel-only/)
  }
  assert.deepEqual(opened, [
    { threadId: owner, projectRoot: selected.root, chatgptConversationId: chat },
    { threadId: other, projectRoot: selected.root, chatgptConversationId: chat2 },
  ])
  await command(here, 'close')
  assert.deepEqual(closed, [owner])
  assert.equal((await panel(here)).isError, true)
})

test('Work publishes main state with the active Bundle and protects later edits', async t => {
  const { fixture, threadId } = await import('./fixture.mjs')
  const f = await fixture({ focusedKit: true, smartQuestionsMode: 'main',
    serverOptions: { connection: chatgptPanelConnection(threadId, chat) } })
  t.after(() => f.close())
  const client = await connect(t, { codexDesktop: true, openChatgptPanel: async () => assert.fail() })
  const tool = async (name, args) => {
    const r = await client.callTool({ name, arguments: { connection: f.server.connectionPath, ...args } })
    if (r.isError) throw Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  const skill = 'smart_questions'
  const path = 'smart_questions/smart_questions.json'
  const designState = { questions: { goal: { prompt: '本次目标？', kind: 'text', answer: '', detail: '' } } }
  const method = await tool('design_prepare_bundle', { skill })
  assert.match(method.method, /designState/)
  const begin = () => tool('design_begin_main_bundle', { skill })
  const publish = (invocationId, options = {}) => tool('design_finish_main_bundle',
    { invocationId, scope: 'state', outcome: 'pause', designState, ...options })
  const { invocationId } = await begin()
  await assert.rejects(publish(other), /Unknown main/)
  await assert.rejects(publish(invocationId, { outcome: 'failed' }), /publication/)
  await assert.rejects(publish(invocationId, { designState: { questions: 5 } }))
  const { store } = f.server.project
  assert.equal(await store.readWorktreeText(path), undefined)
  const result = await publish(invocationId)
  assert.equal(result.accepted, true)
  assert.equal(result.settlement.publication.stateStatus, 'pending')
  assert.deepEqual(JSON.parse(await store.readWorktreeText(path)), designState)
  assert.deepEqual(JSON.parse(await store.readTextAt(result.settlement.commit, path)), designState)
  assert.equal((await publish(invocationId)).settlement.commit, result.settlement.commit)
  await assert.rejects(publish(invocationId, { designState: {} }), /different Design state/)
  const next = await begin()
  const draft = JSON.stringify({ questions: { goal: { ...designState.questions.goal, answer: '保留我的回答' } } })
  await writeFile(join(f.options.projectRoot, 'design_files', path), draft)
  await assert.rejects(publish(next.invocationId), /unpublished edits/)
  assert.equal(await store.readWorktreeText(path), draft)
})
