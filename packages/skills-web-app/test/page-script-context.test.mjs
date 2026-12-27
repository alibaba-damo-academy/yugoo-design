/** Actual Page CLI through the shared script tool and native file entry; no models. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDesignSkillScriptTool, registerDshProducerDesignTools } from '../../core/src/dsh-producer-design-tools.ts'

const bundle = new URL('../bundles/page_design/', import.meta.url)
const cli = fileURLToPath(new URL('scripts/page-design.mjs', bundle))
const htmlPath = 'page_design/pages/PG-001.html'
const pagePath = 'page_design/page_design.json', cssPath = 'page_design/tokens.css'
const authorityPaths = [pagePath, cssPath]
const html = '<!doctype html>\n<html><body><main>Saved page evidence.</main></body></html>\n'
const state = {
  schema_version: 7, stage: 'mapped',
  pages: { 'PG-001': { id: 'PG-001', name: 'Workspace', purpose: 'Review saved work', page_type: 'overview',
    audience: ['Operator'], key_content: ['Saved work'], key_actions: [], function_refs: [], evidence_refs: [], artifact_file: htmlPath } },
  page_order: ['PG-001'], entry_page_ids: ['PG-001'], connections: {}, connection_order: [],
  common_spec: { layout: 'Workspace', logo: { description: 'Product' }, navigation: [], shared_components: ['Page title'], source: 'page_design' },
}
const completeCall = {
  path: 'page-design.mjs', args: ['validate-html-file'], input_file: htmlPath,
  input_context: { page_id: 'PG-001' }, input_files: authorityPaths,
}
const exec = () => ({ signal: new AbortController().signal })

function run(args, input) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input })
  assert.equal(result.error, undefined)
  assert.notEqual(result.status, null, 'the real CLI settles')
  return { stdout: result.stdout, stderr: result.stderr, exitCode: result.status }
}

function fixture() {
  const files = new Map([
    [htmlPath, html], [pagePath, JSON.stringify(state)], [cssPath, ':root { --ds-text: #222; }'],
  ])
  const calls = [], writes = [], reads = []
  const workspace = {
    async read(path) { reads.push(path); return files.has(path) ? { encoding: 'utf8', content: files.get(path) } : undefined },
    async write(...args) { writes.push(args) },
  }
  const scripts = { async run(path, args, stdin) {
    assert.equal(path, completeCall.path)
    calls.push({ args, stdin })
    return run(args, stdin)
  } }
  return { files, calls, writes, reads, workspace, tool: createDesignSkillScriptTool(workspace, scripts, () => {}) }
}

test('complete file-backed script call validates the actual HTML and Host-read authority', async () => {
  const f = fixture(), result = await f.tool.execute(completeCall, exec())
  assert.equal(result.exit_code, 0, result.stdout || result.stderr)
  assert.equal(JSON.parse(result.stdout).valid, true)
  const stdin = f.calls[0].stdin, boundary = stdin.indexOf('\n'), context = JSON.parse(stdin.slice(0, boundary))
  assert.equal(context.page_id, 'PG-001')
  assert.deepEqual(context.script_io, { input_file: htmlPath, output_file: null })
  assert.deepEqual(context.input_files, Object.fromEntries(authorityPaths.map(path => [path, f.files.get(path)])))
  assert.equal(stdin.slice(boundary + 1), html, 'HTML stays the exact raw body, outside JSON and model arguments')
  assert.deepEqual(f.writes, [], 'validation never writes the project')
})

test('the method validation step and its reachable contract supply the same complete executable call', async () => {
  const f = fixture(), definitions = new Map()
  registerDshProducerDesignTools({ tools: { register(definition) { definitions.set(definition.name, definition) } } },
    f.workspace, { async read(path) { return readFile(new URL(path, bundle), 'utf8') } }, 'none', {})
  const method = await readFile(new URL('SKILL.md', bundle), 'utf8')
  const contractPath = method.match(/\[[^\]]*\]\((reference\/artifact-contract\.md)\)/)?.[1]
  assert.ok(contractPath, 'the injected method retains its output-contract entry')
  const resource = definitions.get('read_skill_resource')
  const firstPage = await resource.execute({ path: contractPath }, exec())
  assert.match(firstPage.content, /Worker writes only the assigned HTML and checks its behavior and navigation/)
  assert.match(firstPage.content, /The active executor.*owns map and file validation, integration and publication/)
  const firstValidation = firstPage.content.split('## Validate and integrate each file')[1]
  assert.ok(firstValidation, 'the default resource page reaches the integration contract for the Worker and Producer')
  assert.match(firstValidation, /leaves the script to the executor/)
  assert.match(firstValidation, /executor runs this check once on the final inputs/)
  const firstCall = JSON.parse(firstValidation.match(/```json\n([\s\S]*?)\n```/)[1])
  assert.deepEqual(firstCall.args, ['validate-html-file'])
  assert.deepEqual(firstCall.input_context, { page_id: 'PG-001' })
  assert.deepEqual(firstCall.input_files, authorityPaths)
  assert.match(firstValidation, /Keep the HTML in its file/)
  let contract = firstPage.content, page = firstPage
  while (!page.complete) {
    page = await resource.execute({ path: contractPath, offset: page.next_offset }, exec())
    contract += page.content
  }
  const validation = contract.split('## Validate and integrate each file')[1]
  assert.match(validation, /executor arranges repair of the same file and revalidates after repair/)
  const example = JSON.parse(validation.match(/```json\n([\s\S]*?)\n```/)[1])
  assert.ok(example && !Array.isArray(example), 'the public example is the complete tool argument object')
  const methodStep = method.split('## Ownership and tools')[1].split('\n## ')[0]
  assert.match(methodStep, /The executor owns [^\n]*validate-html-file/)
  assert.match(methodStep, /On failure repair every diagnostic in scope and rerun/)
  const methodCall = JSON.parse(methodStep.match(/```json\n([\s\S]*?)\n```/)[1])
  assert.deepEqual(methodCall, example, 'the actual write-to-validation step retains every declared selector and authority file')
  for (const call of [methodCall, example]) {
    const result = await f.tool.execute(call, exec())
    assert.equal(result.exit_code, 0, result.stdout || result.stderr)
    assert.equal(JSON.parse(result.stdout).valid, true)
  }
  assert.deepEqual(f.writes, [])
})

test('the original input_file-only HTML call fails with the exact existing fields needed for correction', async () => {
  const f = fixture()
  const result = await f.tool.execute({ path: 'page-design.mjs', args: ['validate-html-file'], input_file: htmlPath }, exec())
  assert.equal(f.calls[0].stdin, html, 'generic raw-file transport remains unchanged')
  assert.equal(result.exit_code, 2)
  const receipt = JSON.parse(result.stdout)
  assert.equal(receipt.kind, 'input_error')
  assert.equal(receipt.valid, false)
  assert.match(receipt.diagnostics.join('\n'), /input_context/)
  assert.match(receipt.diagnostics.join('\n'), /page_id/)
  assert.match(receipt.diagnostics.join('\n'), /input_files/)
  assert.doesNotMatch(receipt.diagnostics.join('\n'), /Unexpected token/)
  assert.deepEqual(f.writes, [])
})

test('a structured HTML call missing page identity names the actual argument rather than inventing it', async () => {
  const f = fixture(), { input_context, ...withoutPage } = completeCall
  const result = await f.tool.execute(withoutPage, exec())
  assert.equal(result.exit_code, 2)
  assert.match(JSON.parse(result.stdout).diagnostics.join('\n'), /input_context\.page_id/)
  const context = JSON.parse(f.calls[0].stdin.split('\n')[0])
  assert.equal(context.page_id, undefined, 'the Host never infers a Page ID from a file name')
  assert.deepEqual(f.writes, [])
})

test('missing declared authority fails before script execution and never falls back to caller copies', async () => {
  const f = fixture(); f.files.delete(cssPath)
  await assert.rejects(f.tool.execute({ ...completeCall,
    input_context: { page_id: 'PG-001', state, authoritative_tokens: { '--ds-text': true } },
  }, exec()), /artifact not found: page_design\/tokens\.css/)
  assert.equal(f.calls.length, 0)
  assert.deepEqual(f.writes, [])
})

test('an incomplete HTML invocation reports every missing authority before one complete correction', async () => {
  for (const supplied of [[], [pagePath], [cssPath]]) {
    const f = fixture()
    const result = await f.tool.execute({ ...completeCall, input_files: supplied,
      input_context: { page_id: 'PG-001', state, authoritative_tokens: { '--ds-text': true } },
    }, exec())
    assert.equal(result.exit_code, 2)
    const receipt = JSON.parse(result.stdout)
    assert.equal(receipt.kind, 'input_error')
    const message = receipt.diagnostics[0]
    const missing = message.split('. Use run_skill_script')[0]
    for (const path of authorityPaths.filter(path => !supplied.includes(path))) assert.ok(missing.includes(path), missing)
    for (const path of supplied) assert.ok(!missing.includes(path), missing)
    assert.match(message, /input_context.*page_id/)
    assert.match(message, /Native CLI equivalent/)
    assert.deepEqual(f.writes, [], 'copied caller objects cannot replace missing file authority')
    const corrected = await f.tool.execute(completeCall, exec())
    assert.equal(corrected.exit_code, 0, corrected.stdout || corrected.stderr)
    assert.equal(JSON.parse(corrected.stdout).valid, true)
  }
})

const mapRequest = { path: 'page-design.mjs', args: ['validate-map-file'], input_file: pagePath }

test('map transport reads just Page JSON for the shared layout, visual patterns and assets', async () => {
  const f = fixture(), map = structuredClone(state)
  f.files.delete(cssPath)
  map.config = {
    component_patterns: { header: { description: 'Shared header' }, card: { description: 'Work item' } },
    iconography: { library: 'test' }, icons: { home: { label: 'Home', svg: '<svg><path d="M0 0h8"/></svg>' } },
  }
  map.common_spec.navigation.push({ id: 'home', label: 'Home', icon_ref: 'home', target_page_id: 'PG-001' })
  map.common_spec.visual_pattern_refs = ['header']
  map.pages['PG-001'].style_pattern_refs = ['card']
  for (const variant of [state, map]) {
    f.files.set(pagePath, JSON.stringify(variant))
    const result = await f.tool.execute(mapRequest, exec())
    assert.equal(result.exit_code, 0, result.stdout)
    assert.equal(JSON.parse(result.stdout).valid, true)
    assert.equal(f.calls.at(-1).stdin, f.files.get(pagePath), 'the Host sends only the original map bytes')
  }
  delete map.config.icons.home
  f.files.set(pagePath, JSON.stringify(map))
  const invalid = await f.tool.execute(mapRequest, exec())
  assert.equal(invalid.exit_code, 1)
  assert.match(invalid.stdout, /icon_ref.*home.*no SVG/)
  assert.deepEqual(f.reads, [pagePath, pagePath, pagePath])
  assert.deepEqual(f.writes, [])
})

test('raw multiline map and legacy header yield the same result and reject malformed JSON', async () => {
  const f = fixture()
  const legacy = { ...mapRequest, input_context: { operation: 'validate-map-file' } }
  const pretty = JSON.stringify(state, null, 2) + '\n'
  f.files.set(pagePath, pretty)
  const raw = await f.tool.execute(mapRequest, exec())
  const wrapped = await f.tool.execute(legacy, exec())
  assert.equal(raw.exit_code, 0, raw.stdout)
  assert.equal(wrapped.exit_code, 0, wrapped.stdout)
  assert.deepEqual(JSON.parse(wrapped.stdout), JSON.parse(raw.stdout))
  assert.equal(f.calls[0].stdin, pretty)
  assert.equal(f.calls[1].stdin.slice(f.calls[1].stdin.indexOf('\n') + 1), pretty)
  f.files.set(pagePath, '{"pages":')
  for (const request of [mapRequest, legacy]) {
    const result = await f.tool.execute(request, exec())
    assert.equal(result.exit_code, 2)
    assert.equal(JSON.parse(result.stdout).kind, 'input_error')
  }
  assert.deepEqual(f.writes, [])
})

test('missing Page JSON fails before map execution even with a caller copy', async () => {
  const f = fixture()
  f.files.delete(pagePath)
  await assert.rejects(f.tool.execute({ ...mapRequest, input_context: { state } }, exec()),
    /artifact not found: page_design\/page_design\.json/)
  assert.equal(f.calls.length, 0)
  assert.deepEqual(f.reads, [pagePath])
  assert.deepEqual(f.writes, [])
})

test('the native CLI equivalent reads the same real files without the stdin transport', async t => {
  const f = fixture(), root = await mkdtemp(join(tmpdir(), 'page-cli-context-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [path, content] of f.files) {
    const target = join(root, path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, content)
  }
  const result = run(['validate-html-file', '--design-files', root, '--input-file', htmlPath, '--page-id', 'PG-001'])
  assert.equal(result.exitCode, 0, result.stdout || result.stderr)
  assert.equal(JSON.parse(result.stdout).valid, true)
  assert.equal(await readFile(join(root, htmlPath), 'utf8'), html)
})

test('legacy structured stdin remains valid and malformed HTML remains a validation failure', async () => {
  const legacy = run(['validate-html-file'], `${JSON.stringify({ page_id: 'PG-001', state })}\n${html}`)
  assert.equal(legacy.exitCode, 0, legacy.stdout || legacy.stderr)
  const f = fixture(); f.files.set(htmlPath, '<html><body>unfinished')
  const invalid = await f.tool.execute(completeCall, exec())
  assert.equal(invalid.exit_code, 1)
  const receipt = JSON.parse(invalid.stdout)
  assert.equal(receipt.valid, false)
  assert.equal(receipt.kind, undefined, 'real HTML diagnostics are not relabelled as input errors')
  assert.deepEqual(f.writes, [])
})
