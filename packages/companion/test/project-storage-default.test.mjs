/** Normal compiled CLI/MCP entry points, with a completely isolated Linux home. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const exec = promisify(execFile)
const entry = fileURLToPath(new URL('../dist-server/design.mjs', import.meta.url))
const kit = fileURLToPath(new URL('../../skills-web-app/', import.meta.url))

test('relocated Desktop launcher binds stdio commands per call, independently of the startup thread', async t => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-launcher-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const plugin = join(root, 'cache', 'plugin')
  const launcher = join(plugin, 'scripts', 'design.mjs')
  await mkdir(dirname(launcher), { recursive: true })
  await writeFile(launcher, `import ${JSON.stringify(pathToFileURL(entry).href)}\n`)
  await writeFile(join(plugin, 'codex-desktop.json'), JSON.stringify({ schemaVersion: 1, host: 'codex-desktop' }))
  const sender = '00000000-0000-4000-8000-000000000001'
  const current = '00000000-0000-4000-8000-000000000002'
  await assert.rejects(exec(process.execPath, [launcher, 'command', '--host', 'codex', '--thread', sender,
    '--input', 'status', '--state-root', join(root, 'state'), '--kit', kit, '--projects-root', join(root, 'projects')],
  { cwd: root, env: { HOME: root, PATH: process.env.PATH } }), /CODEX_EXECUTOR_THREAD_REQUIRED/)
  const client = new Client({ name: 'relocated-desktop-test', version: '1' })
  const transport = new StdioClientTransport({ command: process.execPath, cwd: root,
    args: [launcher, 'mcp', '--state-root', join(root, 'state'), '--kit', kit, '--projects-root', join(root, 'projects')],
    env: { ...process.env, HOME: root, CODEX_THREAD_ID: sender }, stderr: 'pipe' })
  await client.connect(transport)
  t.after(() => client.close())
  const call = (threadId, action, argument) => client.callTool({
    name: 'design_command', arguments: { action, argument }, _meta: { threadId },
  })
  const command = (await client.listTools()).tools.find(tool => tool.name === 'design_command')
  assert.equal(command.inputSchema.properties.threadId, undefined)
  const created = await call(current, 'new', 'Intended')
  assert.ok(!created.isError, created.content[0].text)
  assert.equal((await call(undefined, 'close')).isError, true)
  assert.equal(JSON.parse((await call(sender, 'status')).content[0].text).selected, undefined)
  assert.equal(JSON.parse((await call(current, 'status')).content[0].text).selected.projectId,
    JSON.parse(created.content[0].text).selected.projectId)
})

test('compiled CLI and MCP share Documents defaults, overrides and original selections', { skip: process.platform !== 'linux' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-documents-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const config = join(root, 'config')
  await mkdir(config)
  const documents = join(root, '文档 My Documents')
  await writeFile(join(config, 'user-dirs.dirs'), `XDG_DOCUMENTS_DIR="${documents}"\n`)
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: config }
  delete env.CODEX_THREAD_ID
  delete env.CODEX_APP_TOOLS_PIPE_PATH
  const args = ['--state-root', join(root, 'state'), '--kit', kit]
  const thread = '00000000-0000-4000-8000-000000000001'
  const cli = async (host, input, more = []) => JSON.parse((await exec(process.execPath, [entry, 'command', ...args, '--host', host, '--thread', thread, '--input', input, ...more], { env, timeout: 30000 })).stdout)
  const client = new Client({ name: 'documents-default-test', version: '1' })
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', ...args], env, stderr: 'pipe' })
  await client.connect(transport)
  try {
    const mcp = async (host, action, argument) => client.callTool({ name: 'design_command', arguments: { host, threadId: thread, action, ...(argument ? { argument } : {}) } })
    const projects = []
    for (const host of ['codex', 'claude-code', 'qoder', 'qwenwork', 'workbuddy']) {
      const result = await mcp(host, 'new', `Documents ${host}`)
      assert.ok(!result.isError, JSON.stringify(result))
      const created = JSON.parse(result.content[0].text).selected
      assert.equal(dirname(created.root), join(documents, 'YuGoo', 'Projects'))
      assert.equal((await cli(host, 'status')).selected.projectId, created.projectId)
      projects.push(created)
    }
    // Make Documents resolution fail on purpose; status/open still read exact
    // registered paths, and explicit roots bypass the failed default entirely.
    await rm(join(config, 'user-dirs.dirs'))
    await mkdir(join(config, 'user-dirs.dirs'))
    const before = await cli('qwenwork', 'status')
    assert.equal(before.selected.projectId, projects[3].projectId)
    assert.equal((await mcp('qwenwork', 'new', 'Must fail')).isError, true)
    const custom = await cli('qwenwork', 'new Explicit override', ['--projects-root', join(root, 'custom')])
    assert.equal(dirname(custom.selected.root), join(root, 'custom'))
    const reopened = await mcp('qwenwork', 'open', projects[3].projectId)
    assert.ok(!reopened.isError)
    assert.equal(JSON.parse(reopened.content[0].text).selected.root, projects[3].root)
  } finally { await client.close() }
})
