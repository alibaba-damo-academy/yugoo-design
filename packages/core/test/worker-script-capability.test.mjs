import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDesignSkillScriptTool } from '../src/dsh-producer-design-tools.ts'

function fixture(run = async () => ({ exitCode: 0, stdout: '<html>ok</html>', stderr: '' })) {
  const writes = []
  let active = true
  let calls = 0
  const tool = createDesignSkillScriptTool({
    read: async () => ({ encoding: 'utf8', content: '{}' }),
    write: async (path, file) => { writes.push({ path, file }) },
  }, { run: async (...args) => { calls++; return run(...args) } }, output => {
    if (!active) throw new Error('assignment inactive')
    if (output !== undefined && output !== 'page_design/a.html') throw new Error('outside assignment')
  })
  return { tool, writes, revoke: () => { active = false }, calls: () => calls }
}

const args = { path: 'render.mjs', input_json: {}, output_file: 'page_design/a.html' }
const exec = () => ({ signal: new AbortController().signal })

test('shared script tool writes the assigned artifact without echoing bytes', async () => {
  const f = fixture()
  const result = await f.tool.execute(args, exec())
  assert.equal(result.written_path, args.output_file)
  assert.equal(result.stdout, '')
  assert.equal(f.writes.length, 1)
})

test('wrong artifact and canonical output fail before script execution', async () => {
  const f = fixture()
  for (const output_file of ['page_design/b.html', 'page_design/page_design.json']) {
    await assert.rejects(f.tool.execute({ ...args, output_file }, exec()), /outside assignment/)
  }
  assert.equal(f.calls(), 0)
  assert.equal(f.writes.length, 0)
})

test('assignment revoked during a script cannot publish its late output', async () => {
  const f = fixture(async () => {
    f.revoke()
    return { exitCode: 0, stdout: 'late', stderr: '' }
  })
  await assert.rejects(f.tool.execute(args, exec()), /assignment inactive/)
  assert.equal(f.writes.length, 0)
})

test('aborted execution cannot run a script', async () => {
  const f = fixture()
  await assert.rejects(f.tool.execute(args, { signal: AbortSignal.abort() }))
  assert.equal(f.calls(), 0)
})

test('validation-only scripts remain usable without output_file', async () => {
  const f = fixture(async () => ({ exitCode: 0, stdout: 'valid', stderr: '' }))
  const result = await f.tool.execute({ path: 'validate.mjs', input_file: 'page_design/a.html' }, exec())
  assert.equal(result.stdout, 'valid')
  assert.equal(f.writes.length, 0)
})

test('structured file tables and paths reflect Host reads, never nested caller copies', async () => {
  const inputs = [], reads = []
  const raw = '{\n  "current": true\n}\n'
  const tool = createDesignSkillScriptTool({
    async read(path) { reads.push(path); return { encoding: 'utf8', content: raw } },
    async write() { throw new Error('unexpected write') },
  }, { async run(_path, _args, stdin) { inputs.push(stdin); return { exitCode: 0, stdout: 'checked', stderr: '' } } }, () => {})
  const base = { path: 'validate.mjs', input_file: 'fixture/index.json',
    input_context: { operation: 'validate', input_files: { 'fixture/child.json': 'forged' }, script_io: { input_file: 'other/index.json' } } }
  for (const input_files of [undefined, [], ['fixture/child.json']]) {
    await tool.execute({ ...base, ...(input_files === undefined ? {} : { input_files }) }, exec())
    const [envelope] = inputs.at(-1).split('\n')
    const context = JSON.parse(envelope)
    assert.deepEqual(context.input_files, input_files?.length ? { 'fixture/child.json': raw } : {})
    assert.deepEqual(context.script_io, { input_file: 'fixture/index.json', output_file: null })
    assert.equal(context.operation, 'validate')
    assert.equal(inputs.at(-1).slice(envelope.length + 1), raw)
  }
  assert.deepEqual(reads, ['fixture/index.json', 'fixture/index.json', 'fixture/index.json', 'fixture/child.json'])
  for (const input_context of [undefined, {}]) {
    await tool.execute({ path: 'validate.mjs', input_file: 'fixture/index.json', ...(input_context ? { input_context } : {}) }, exec())
    assert.equal(inputs.at(-1), raw, 'raw file mode retains exact existing bytes')
  }
  const request = { small: 'selector' }
  await tool.execute({ path: 'validate.mjs', input_json: request }, exec())
  assert.equal(inputs.at(-1), JSON.stringify(request), 'input_json retains its existing interface')
})

test('file input carries exact additional binary bytes without changing text inputs', async () => {
  const binary = { encoding: 'base64', content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff]).toString('base64') }
  let input
  const tool = createDesignSkillScriptTool({
    async read(path) { return path.endsWith('.png') ? binary : { encoding: 'utf8', content: '{}\n' } },
    async write() { assert.fail('validation must not write') },
  }, { async run(_path, _args, stdin) { input = stdin; return { exitCode: 0, stdout: '', stderr: '' } } }, () => {})
  await tool.execute({ path: 'validate.mjs', input_file: 'owner/index.json', input_files: ['owner/scene.json', 'owner/image.png'],
    input_context: { input_files: { 'owner/image.png': 'forged' } } }, exec())
  const [header] = input.split('\n')
  assert.deepEqual(JSON.parse(header).input_files, { 'owner/scene.json': '{}\n', 'owner/image.png': binary })
  assert.equal(input.slice(header.length + 1), '{}\n')
})

test('canonical guard rejects output even when the supplied policy permits it', async () => {
  let writes = 0
  const tool = createDesignSkillScriptTool({ read: async () => undefined, write: async () => { writes++ } },
    { run: async () => ({ exitCode: 0, stdout: '{}', stderr: '' }) }, () => {})
  await assert.rejects(tool.execute({ ...args, output_file: 'page_design/page_design.json' }, exec()), /canonical JSON/)
  assert.equal(writes, 0)
})

test('invalid output paths are rejected before policy invocation or execution', async () => {
  let checks = 0
  let runs = 0
  const tool = createDesignSkillScriptTool({ read: async () => undefined, write: async () => {} },
    { run: async () => { runs++; return { exitCode: 0, stdout: 'unused', stderr: '' } } }, () => { checks++ })
  await assert.rejects(tool.execute({ ...args, output_file: '../outside.html' }, exec()), /resource paths/)
  assert.equal(checks, 0)
  assert.equal(runs, 0)
})
