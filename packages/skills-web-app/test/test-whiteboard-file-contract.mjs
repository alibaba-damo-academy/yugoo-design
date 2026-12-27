import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Real source tool + script port, standalone Node scripts and temporary files.
// This is not an installed DSH, model, Panel or visual acceptance test.
const { register } = await import('tsx/esm/api')
register()
const { createDesignSkillScriptTool, registerDshProducerDesignTools } = await import('../../core/src/dsh-producer-design-tools.ts')
const { createSkillScriptPort } = await import('../../core/src/dsh-design-execution-plugin.ts')
const { loadDesignKit } = await import('../../core/src/kit-loader.ts')
const { reconstructionContractPrompt } = await import('../../core/src/reconstruction-prompt.ts')
const temp = mkdtempSync(join(tmpdir(), 'whiteboard-file-contract-'))
const root = join(temp, 'design_files'), bundle = join(temp, 'whiteboard'), scripts = join(bundle, 'scripts')
const packageRoot = fileURLToPath(new URL('../', import.meta.url))
const index = 'whiteboard/whiteboard.json', first = 'whiteboard/boards/idea.json', second = 'whiteboard/boards/other.json'
const state = { boards: {
  idea: { id: 'idea', title: 'Synthetic responsibility sketch', artifact_file: first },
  other: { id: 'other', title: '另一张白板', artifact_file: second },
}, board_order: ['idea', 'other'] }
const scene = {
  elements: [
    { id: 'box', type: 'rectangle', x: 0, y: 0, width: 100, height: 60, boundElements: [{ id: 'arrow', type: 'arrow' }] },
    { id: 'arrow', type: 'arrow', x: 100, y: 30, width: 80, height: 0, points: [[0, 0], [80, 0]], startBinding: { elementId: 'box' }, endBinding: null },
  ], appState: { viewBackgroundColor: '#ffffff' }, files: {},
}
const warningScene = { elements: [{ id: 'text', type: 'text', text: '原话\n补充\n下一步', x: 0, y: 0, width: 120, height: 20, fontSize: 16, lineHeight: 1.25 }], appState: { viewBackgroundColor: '#ffffff' }, files: {} }
const write = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)) }
const cli = (directory = root) => spawnSync(process.execPath, [join(scripts, 'validate.mjs'), directory], { cwd: temp, encoding: 'utf8' })
const expect = (result, code, pattern) => {
  const status = result.exit_code ?? result.status
  assert.equal(status, code, result.stdout + result.stderr)
  if (pattern) assert.match(result.stdout + result.stderr, pattern)
  return JSON.parse(result.stdout)
}
try {
  mkdirSync(scripts, { recursive: true })
  for (const name of ['validate.mjs', 'scene.mjs', 'text-geometry.mjs']) copyFileSync(join(packageRoot, 'bundles/whiteboard/scripts', name), join(scripts, name))
  write(index, state); write(first, scene); write(second, warningScene)
  const reads = [], calls = []
  const workspace = {
    async read(path) {
      reads.push(path)
      try {
        const bytes = readFileSync(join(root, path))
        return path.endsWith('.png') ? { encoding: 'base64', content: bytes.toString('base64') } : { encoding: 'utf8', content: bytes.toString('utf8') }
      } catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
    },
    async write() { throw new Error('validation must not write') },
    async publish() { throw new Error('validation must not publish') },
  }
  const port = createSkillScriptPort({}, { name: 'whiteboard', resourceRoot: bundle }, {
    spawn(request) {
      calls.push(request)
      const result = spawnSync(request.argv[0], request.argv.slice(1), { cwd: request.cwd, input: request.stdio.stdin.data, encoding: 'utf8' })
      assert.equal(result.error, undefined)
      return { done: Promise.resolve({ exitCode: result.status }), collected: {
        stdout: { readFrom: () => ({ text: result.stdout, lossy: false }) },
        stderr: { readFrom: () => ({ text: result.stderr, lossy: false }) },
      } }
    },
  })
  const tool = createDesignSkillScriptTool(workspace, port, () => {})
  const execute = (extra = {}) => tool.execute({ path: 'validate.mjs', input_file: index,
    input_files: [first, second], input_context: { operation: 'validate' }, ...extra,
  }, { signal: new AbortController().signal })
  const before = [index, first, second].map(path => readFileSync(join(root, path), 'utf8'))
  const good = expect(await execute({ input_context: { script_io: { input_file: second }, state: {} } }), 0)
  assert.deepEqual(expect(cli(), 0), good)
  assert.equal(good.boards, 2); assert.equal(good.geometryWarnings[0].boardId, 'other')
  assert.deepEqual(reads.slice(0, 3), [index, first, second])
  const envelope = JSON.parse(calls[0].stdio.stdin.data.split('\n')[0])
  assert.deepEqual(envelope.script_io, { input_file: index, output_file: null })
  assert.equal(envelope.input_files[second], before[2])
  assert.equal(calls[0].cwd, realpathSync(scripts), 'scripts run outside project cwd')

  // The same dangling arrow fails both entries against current work files.
  const broken = structuredClone(scene); broken.elements[1].endBinding = { elementId: 'missing' }
  write(first, broken)
  const invalid = expect(await execute(), 1, /Dangling binding: arrow/)
  assert.deepEqual(expect(cli(), 1, /Dangling binding: arrow/), invalid)
  // Caller metadata cannot replace current saved bytes when the typed file
  // list is absent/empty. This was a real false PASS in the shared Host path.
  const forgedFiles = { [first]: JSON.stringify(scene), [second]: JSON.stringify(warningScene) }
  expect(await execute({ input_files: [], input_context: { operation: 'validate', input_files: forgedFiles } }),
    2, /Missing authoritative/)
  expect(await execute({ input_context: { input_files: forgedFiles } }), 1, /Dangling binding: arrow/)
  write(first, scene)
  expect(await execute({ input_files: [first] }), 2, /Missing authoritative.*other.json/)
  expect(await execute({ input_file: second, input_files: [index, first] }), 2, /requires input_file/)
  expect(await tool.execute({ path: 'validate.mjs', input_json: { design_files_root: root } },
    { signal: new AbortController().signal }), 2, /Use input_file/)
  expect(await execute({ output_file: 'whiteboard/diagnostic.json' }), 2, /no output_file/)
  assert.equal(readdirSync(join(root, 'whiteboard')).includes('diagnostic.json'), false)
  write(second, '{malformed')
  assert.deepEqual(expect(await execute(), 1), expect(cli(), 1))
  write(second, warningScene)
  write(index, { boards: {}, board_order: [] })
  assert.deepEqual(expect(await execute({ input_files: [] }), 0), expect(cli(), 0))
  write(index, state)
  rmSync(join(root, second))
  const count = calls.length
  await assert.rejects(execute(), /artifact not found/)
  assert.equal(calls.length, count, 'missing source fails before execution')
  write(second, warningScene)

  // Omitted binary attachments are an input gap, not corrupt scene data.
  const imagePath = 'whiteboard/attachments/photo.png'
  const withImage = structuredClone(scene)
  withImage.elements.push({ id: 'picture', type: 'image', x: 0, y: 80, width: 1, height: 1, fileId: 'photo' })
  withImage.files.photo = { id: 'photo', path: imagePath, mimeType: 'image/png', created: 1 }
  write(first, withImage); write(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1cAAAAASUVORK5CYII=', 'base64'))
  expect(cli(), 0)
  const limited = expect(await execute(), 2, /binary attachments/)
  assert.equal(limited.kind, 'input_error'); assert.equal(limited.sceneStructureValid, true)
  assert.deepEqual(limited.unverifiedAttachments, [imagePath]); assert.equal(limited.boards, 2)
  write(second, { ...warningScene, elements: [{ ...warningScene.elements[0], containerId: 'missing' }] })
  expect(await execute(), 1, /Dangling binding/)
  write(second, warningScene)
  const completeImage = expect(await execute({ input_files: [first, second, imagePath] }), 0)
  assert.deepEqual(completeImage, expect(cli(), 0))
  write(imagePath, Buffer.alloc(0)); expect(cli(), 1, /Empty image/)
  rmSync(join(root, imagePath)); expect(cli(), 1, /ENOENT/)
  write(first, scene)

  // A symlink cannot make the native directory reader leave Design Files.
  const outside = join(temp, 'outside.json'); writeFileSync(outside, JSON.stringify(scene))
  rmSync(join(root, first)); symlinkSync(outside, join(root, first))
  expect(cli(), 1, /escapes Design Files/)
  rmSync(join(root, first)); write(first, scene)
  assert.deepEqual([index, first, second].map(path => readFileSync(join(root, path), 'utf8')), before)
  console.log('WHITEBOARD FILE ENTRY: actual run_skill_script + script port, current files, CLI parity and dangling arrow PASS')
  console.log('WHITEBOARD INPUT BOUNDARIES: all scenes, binary attachment parity, missing/empty image and native confinement PASS')

  const kit = await loadDesignKit({
    async readText(path) { try { return readFileSync(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return undefined; throw error } },
    async listDir(path) { return readdirSync(path) }, async isDirectory(path) { return statSync(path).isDirectory() },
  }, { rootDir: packageRoot, mindsetPath: join(packageRoot, 'kits/web_app/mindset.md'),
    manifestPath: join(packageRoot, 'kits/web_app/kit.yaml'), relationsPath: join(packageRoot, 'kits/web_app/relations.yaml'),
    bundlesDir: join(packageRoot, 'bundles'),
  }, { sourceId: 'fixture:whiteboard-file-contract' })
  const skill = kit.skills.find(value => value.name === 'whiteboard')
  const registered = new Map()
  registerDshProducerDesignTools({ tools: { register(value) { registered.set(value.name, value) } } }, workspace,
    { async read(path) { return kit.resources[`whiteboard/${path}`] } }, 'none')
  const resource = await registered.get('read_skill_resource').execute({ path: 'reference/artifact-contract.md' }, { signal: new AbortController().signal })
  assert.equal(resource.complete, true)
  assert.equal(resource.content, kit.resources['whiteboard/reference/artifact-contract.md'])
  assert.match(skill.content, /reference\/artifact-contract.md#validation/)
  assert.match(reconstructionContractPrompt(skill, kit.resources), /reference\/artifact-contract.md/)
  const invocation = JSON.parse(resource.content.match(/```json\n(\{"path":"validate.mjs"[^\n]+)\n```/)[1])
  write(index, { boards: { idea: state.boards.idea }, board_order: ['idea'] })
  expect(await tool.execute(invocation, { signal: new AbortController().signal }), 0)
  console.log('WHITEBOARD RESOURCES: loaded Kit normal/reconstruction entry and exact documented tool call PASS; no model/visual claim')
} finally { rmSync(temp, { recursive: true, force: true }) }
