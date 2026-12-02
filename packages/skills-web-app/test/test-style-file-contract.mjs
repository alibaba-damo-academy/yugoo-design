import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// These are source-contract checks, not an installed DSH/Companion acceptance.
const { register } = await import('tsx/esm/api')
register()
const { registerDshProducerDesignTools } = await import('../../core/src/dsh-producer-design-tools.ts')
const { loadDesignKit } = await import('../../core/src/kit-loader.ts')
const { reconstructionContractPrompt } = await import('../../core/src/reconstruction-prompt.ts')
const { nativeExecutionContract } = await import('../../companion/src/native-execution-contract.mjs')
const temp = mkdtempSync(join(tmpdir(), 'style-file-contract-'))
const root = join(temp, 'design_files'), script = join(temp, 'standalone-style.mjs')
const statePath = 'design_style/design_style.json', cssPath = 'design_style/tokens.css'
const htmlPath = 'design_style/preview_reading_list.html', secondPath = 'design_style/preview_detail.html'
const packageRoot = fileURLToPath(new URL('../', import.meta.url))
const state = JSON.parse(readFileSync(new URL('../bundles/design_style/reference/preview.json', import.meta.url), 'utf8'))
state.config.preview_page.html_file = htmlPath
const html = '<html><head><link rel="stylesheet" href="./tokens.css"><style>body{color:var(--ds-text)}</style></head><body>合成预览</body></html>'
const write = (path, content) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content) }
const run = (operation, context, content = html) => spawnSync(process.execPath, [script, operation], {
  encoding: 'utf8', input: JSON.stringify(context) + '\n' + content,
})
const native = (operation = 'validate-preview-file', path = htmlPath, designRoot = root) => spawnSync(process.execPath,
  [script, operation, '--design-files', designRoot, '--input-file', path], { encoding: 'utf8', cwd: temp })
const context = (current = state, path = htmlPath) => ({
  input_files: { [statePath]: JSON.stringify(current) }, script_io: { input_file: path, output_file: null },
})
let assertions = 0
function expect(result, code, pattern) {
  assert.equal(result.status, code, result.stdout + result.stderr)
  if (pattern) assert.match(result.stdout + result.stderr, pattern)
  assertions++
  return JSON.parse(result.stdout)
}
try {
  copyFileSync(new URL('../bundles/design_style/scripts/design-style.mjs', import.meta.url), script)
  write(statePath, JSON.stringify(state)); write(htmlPath, html)
  const beforeValidation = [readFileSync(join(root, statePath), 'utf8'), readFileSync(join(root, htmlPath), 'utf8')]
  const good = expect(run('validate-preview-file', context()), 0)
  assert.deepEqual(expect(run('validate-preview-file', { state, preview_file: htmlPath }), 0), good,
    'direct legacy stdin without Host metadata retains its documented interface')
  assert.deepEqual(expect(native(), 0), good, 'standalone native CLI reads same canonical bytes outside the project cwd')
  assert.deepEqual([readFileSync(join(root, statePath), 'utf8'), readFileSync(join(root, htmlPath), 'utf8')], beforeValidation,
    'validation leaves canonical state and preview bytes unchanged')
  for (const operation of ['render-design-md', 'render-tokens-css']) {
    const direct = spawnSync(process.execPath, [script, operation], { encoding: 'utf8', input: JSON.stringify(state) })
    const fromFile = native(operation, statePath)
    assert.equal(direct.status, 0); assert.equal(fromFile.status, 0)
    assert.equal(fromFile.stdout, direct.stdout)
  }
  const css = native('render-tokens-css', statePath).stdout
  write(cssPath, css)
  assert.deepEqual(expect(run('validate-tokens-file', context(state, cssPath), css), 0), expect(native('validate-tokens-file', cssPath), 0))

  // New file mode never substitutes a copied state, even when it would pass.
  for (const files of [null, {}, { [statePath]: null }, { [statePath]: '{bad' }, { [statePath]: '[]' }, { [statePath]: '{}' }]) {
    const rejected = expect(run('validate-preview-file', { ...context(), state, input_files: files }), 2)
    assert.equal(rejected.kind, 'input_error')
  }
  // The old false PASS with non-HTML and an empty/minimal state is closed in
  // both interfaces, while ordinary null-ref working state remains unmodified.
  for (const current of [undefined, {}, { config: {} }, { config: { theme: 'Unbound' } },
    { config: { preview_page: { html_file: null } } }]) {
    expect(run('validate-preview-file', { state: current, preview_file: htmlPath }, 'not HTML'), 2)
    expect(run('validate-preview-file', context(current ?? {}), 'not HTML'), 2)
  }
  for (const path of [undefined, '', secondPath, '../outside.html']) {
    expect(run('validate-preview-file', { state, preview_file: path }), 2)
  }
  expect(run('validate-preview-file', { ...context(), preview_file: secondPath }), 2, /match the actual input/)
  expect(run('validate-preview-file', { input_files: context().input_files }), 2, /script_io/)
  expect(run('validate-tokens-file', context(), css), 2, /tokens input/)

  for (const [candidate, pattern] of [
    ['not HTML', /complete HTML document/],
    [html.replace('--ds-text', '--ds-unknown'), /undefined tokens/],
    [html.replace('</head>', '<style>body{padding:12px}</style></head>'), /raw spacing/],
    [html.replace('href="./tokens.css"', 'href="./wrong.css"'), /must link/],
  ]) {
    const result = expect(run('validate-preview-file', context(), candidate), 1, pattern)
    write(htmlPath, candidate)
    assert.deepEqual(expect(native(), 1, pattern), result)
  }
  write(htmlPath, html)
  const multiple = structuredClone(state)
  multiple.config.preview_pages = [{ name: 'detail', html_file: secondPath }]
  write(statePath, JSON.stringify(multiple))
  expect(run('validate-preview-file', { state: multiple, preview_file: htmlPath }), 0)
  assert.deepEqual(expect(run('validate-preview-file', context(multiple)), 0), expect(native(), 0))
  write(secondPath, 'invalid second HTML')
  const badSecond = expect(run('validate-preview-file', context(multiple, secondPath), 'invalid second HTML'), 1, /complete HTML document/)
  assert.deepEqual(expect(native('validate-preview-file', secondPath), 1), badSecond)
  assert.ok(badSecond.diagnostics.every(message => !message.startsWith(htmlPath)), 'checks target the selected page, not other preview bytes')
  write(secondPath, html)
  expect(native('validate-preview-file', secondPath), 0)

  // Actual generic Core tool reads this invocation's current work files on every
  // call and overrides caller metadata. No validation write or publication.
  const tools = new Map(), reads = [], inputs = []
  registerDshProducerDesignTools({ tools: { register(definition) { tools.set(definition.name, definition) } } }, {
    async read(path) { reads.push(path); try { return { encoding: 'utf8', content: readFileSync(join(root, path), 'utf8') } } catch (e) { if (e.code === 'ENOENT') return undefined; throw e } },
    async write() { throw new Error('validation must not write') },
    async publish() { throw new Error('scripts must not publish') },
  }, { async read(path) { return readFileSync(join(packageRoot, 'bundles/design_style', path), 'utf8') } }, 'none', {}, () => [], {
    async run(path, args, input) {
      assert.equal(path, 'design-style.mjs'); inputs.push(input)
      const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', input })
      return { stdout: result.stdout, stderr: result.stderr, exitCode: result.status }
    },
  })
  const execute = (operation, path, extra = {}) => tools.get('run_skill_script').execute({
    path: 'design-style.mjs', args: [operation], input_file: path, input_files: [statePath], ...extra,
  }, { signal: new AbortController().signal })
  write(statePath, JSON.stringify(state))
  let result = await execute('validate-preview-file', htmlPath, { input_context: { state: {}, script_io: { input_file: secondPath } } })
  assert.equal(result.exit_code, 0, result.stdout)
  const envelope = JSON.parse(inputs.at(-1).split('\n')[0])
  assert.deepEqual(envelope.script_io, { input_file: htmlPath, output_file: null })
  assert.equal(envelope.input_files[statePath], readFileSync(join(root, statePath), 'utf8'))
  assert.deepEqual(reads.slice(0, 2), [htmlPath, statePath])
  const revised = structuredClone(state)
  revised.config.colors.primary = '#123456'
  write(statePath, JSON.stringify(revised))
  result = await execute('validate-tokens-file', cssPath, { input_context: { state } })
  assert.equal(result.exit_code, 1, 'old stylesheet must fail against the newly written pending config')
  assert.match(result.stdout, /does not match canonical state/)
  write(cssPath, native('render-tokens-css', statePath).stdout)
  assert.equal((await execute('validate-tokens-file', cssPath)).exit_code, 0)
  const renamed = structuredClone(revised)
  renamed.config.preview_page.html_file = secondPath
  write(statePath, JSON.stringify(renamed))
  assert.equal((await execute('validate-preview-file', htmlPath, { input_context: { state } })).exit_code, 2)
  assert.equal((await execute('validate-preview-file', secondPath)).exit_code, 0)
  write(statePath, '{broken')
  result = await execute('validate-preview-file', secondPath, { input_context: { state } })
  assert.equal(result.exit_code, 2); assert.match(result.stdout, /valid JSON/)
  // A Host call cannot evade the current disk authority by omitting input_files
  // and providing an otherwise valid copied state through the old arguments.
  for (const [operation, path] of [['validate-preview-file', htmlPath], ['validate-tokens-file', cssPath]]) {
    for (const shadow of [undefined, { [statePath]: JSON.stringify(state) }]) {
      result = await tools.get('run_skill_script').execute({
        path: 'design-style.mjs', args: [operation], input_file: path,
        input_context: { state, preview_file: htmlPath, ...(shadow ? { input_files: shadow } : {}) },
      }, { signal: new AbortController().signal })
      assert.equal(result.exit_code, 2)
      assert.match(result.stdout, /missing required input_files/)
    }
  }
  result = await execute('validate-preview-file', secondPath, {
    input_context: { input_files: { [statePath]: JSON.stringify(state) } },
  })
  assert.equal(result.exit_code, 2); assert.match(result.stdout, /valid JSON/)
  rmSync(join(root, statePath))
  const before = inputs.length
  await assert.rejects(execute('validate-preview-file', secondPath), /artifact not found/)
  assert.equal(inputs.length, before, 'missing additional file fails before script execution')

  // Native lexical and resolved-path confinement; no guard bypass or fallback.
  write(statePath, JSON.stringify(state))
  for (const path of ['../preview.html', '/tmp/preview.html', 'design_style/../preview.html', 'C:\\preview.html']) {
    expect(native('validate-preview-file', path), 2)
  }
  const outside = join(temp, 'outside.html'); writeFileSync(outside, html)
  rmSync(join(root, htmlPath)); symlinkSync(outside, join(root, htmlPath))
  expect(native(), 2, /realpath escapes/)
  rmSync(join(root, htmlPath)); write(htmlPath, html)
  rmSync(join(root, statePath)); symlinkSync(outside, join(root, statePath))
  expect(native(), 2, /realpath escapes/)
  rmSync(join(root, statePath)); write(statePath, JSON.stringify(state))

  // Real source loader and forward/reconstruction resource paths, unchanged
  // schema/Panel/summary authority. This does not launch a native Agent.
  const kit = await loadDesignKit({
    async readText(path) { try { return readFileSync(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return undefined; throw e } },
    async listDir(path) { return readdirSync(path) }, async isDirectory(path) { return statSync(path).isDirectory() },
  }, { rootDir: packageRoot, mindsetPath: join(packageRoot, 'kits/web_app/mindset.md'),
    manifestPath: join(packageRoot, 'kits/web_app/kit.yaml'), relationsPath: join(packageRoot, 'kits/web_app/relations.yaml'),
    bundlesDir: join(packageRoot, 'bundles') }, { sourceId: 'fixture:style-file-contract' })
  const skill = kit.skills.find(item => item.name === 'design_style')
  assert.match(skill.content, /reference\/artifact-contract.md/)
  assert.match(reconstructionContractPrompt(skill, kit.resources), /reference\/artifact-contract.md/)
  assert.match(kit.resources['design_style/reference/artifact-contract.md'], /input_files/)
  assert.match(kit.resources['design_style/reference/artifact-contract.md'], /--design-files/)
  const contract = nativeExecutionContract({ host: 'codex-desktop', mode: 'subagent', skill: 'design_style', projectRoot: temp, designFiles: root })
  assert.match(contract.instructions, /shell calls do not supply the DSH tool's script_io envelope/)
  assert.match(contract.instructions, /authoritative validation/)
  console.log(`STYLE FILE CONTRACT OK (${assertions} standalone result checks; generic Core source transport + native CLI parity + source resources)`)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
