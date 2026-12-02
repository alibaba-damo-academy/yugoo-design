import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeToolDetails, codexToolDetails, toolDetailText, toolCommandSummary } from '../src/tool-details.mjs'

test('native details retain empty results, zero exit codes and original structured values', () => {
  const input = { command: 'printf hello\nprintf world', workdir: '/project', flag: false }
  const details = nativeToolDetails({ name: 'shell', input, stdout: '', exitCode: 0, stderr: undefined })
  assert.equal(details.input, input)
  assert.equal(details.command, input.command)
  assert.equal(details.cwd, '/project')
  assert.equal(details.stdout, '')
  assert.equal(details.exitCode, 0)
  assert.equal(Object.hasOwn(details, 'stderr'), false)
  assert.equal(toolCommandSummary(details), 'printf hello')
  assert.equal(toolDetailText(false), 'false')
  assert.equal(toolDetailText(null), 'null')
})

test('serialized and incomplete native arguments stay available without inventing missing values', () => {
  const raw = '{"cmd":"pwd","workdir":"/project"}'
  const details = nativeToolDetails({ name: 'exec_command', input: raw })
  assert.equal(details.command, 'pwd')
  assert.equal(details.cwd, '/project')
  assert.equal(details.input, raw)
  assert.deepEqual(nativeToolDetails({ input: '{"cmd":' }), { input: '{"cmd":' })
  assert.equal(toolCommandSummary(nativeToolDetails({ input: '{"cmd":' })), undefined)
})

test('Codex native tool fields exclude reasoning and provider metadata', () => {
  assert.deepEqual(codexToolDetails({ type: 'CommandExecution', command: 'pwd', cwd: '/project', exit_code: 1,
    aggregated_output: 'cannot read directory', stderr: '', raw_content: 'private reasoning', providerData: { key: 'private' } }), {
    command: 'pwd', cwd: '/project', exitCode: 1, stdout: 'cannot read directory', stderr: '',
  })
  assert.equal(codexToolDetails({ type: 'Reasoning', summary_text: ['public'], raw_content: ['private'] }), undefined)
  const mcp = codexToolDetails({ type: 'McpToolCall', tool: 'read_file', arguments: { path: 'notes.md' }, result: { content: [] } })
  assert.deepEqual(mcp.input, { path: 'notes.md' })
  assert.deepEqual(mcp.output, { content: [] })
})


test('native argv summaries are readable while details retain the exact array or JSON text', () => {
  const argv = ['/usr/bin/zsh', '-lc', 'node scripts/test.mjs --name "two words"']
  const serialized = JSON.stringify(argv, null, 2)
  for (const command of [argv, serialized]) {
    const details = nativeToolDetails({ command, cwd:'file:///workspace/project' })
    assert.equal(toolCommandSummary(details), argv.slice(0,2).join(' ') + ' ' + JSON.stringify(argv[2]))
    assert.equal(details.command, command)
    assert.equal(details.cwd, 'file:///workspace/project')
  }
})
