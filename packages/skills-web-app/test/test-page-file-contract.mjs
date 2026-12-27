import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, copyFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const { register } = await import('tsx/esm/api')
register()
const { requireDesignFileRelativePath } = await import('../../core/src/design-file-path.ts')
const { registerDshProducerDesignTools } = await import('../../core/src/dsh-producer-design-tools.ts')
const { loadDesignKit } = await import('../../core/src/kit-loader.ts')
const { compileSchema, parseSchemaYaml } = await import('../../core/src/schema.ts')
const { reconstructionContractPrompt } = await import('../../core/src/reconstruction-prompt.ts')
const { renderActiveDesignMindset } = await import('../../core/src/design-core-prompt.ts')
const { producerPrompt, producerSystemPrompt } = await import('../../core/src/dsh-design-execution-plugin.ts')
const { previewNavigationContextDataMarkup } = await import('../../panel/src/preview-navigation-context.ts')
const { JSDOM } = createRequire(new URL('../../panel/package.json', import.meta.url))('jsdom')
const temp = mkdtempSync(join(tmpdir(), 'page-file-contract-'))
const root = join(temp, 'design_files')
const script = join(temp, 'installed-page-design.mjs')
const source = fileURLToPath(new URL('../bundles/page_design/scripts/page-design.mjs', import.meta.url))
const pagePath = 'page_design/page_design.json', cssPath = 'page_design/tokens.css'
const htmlPath = 'page_design/pages/home.html'
const state = { pages: { home: { id: 'home' }, detail: { id: 'detail' } },
  connections: { open: { id: 'open', source_page_id: 'home', target_page_id: 'detail' } },
  config: { iconography: { library: 'test' }, icons: { search: { label: 'Search', svg: '<svg><circle r="4"/></svg>' } } },
  common_spec: { layout: 'shell', logo: { description: 'wordmark' }, shared_components: ['button'],
    navigation: [{ id: 'home', label: 'Home', target_page_id: 'home', icon_ref: 'search' }] } }
const html = '<html><body><button data-prototype-id="open" data-prototype-label="Open" data-prototype-connection="open" data-prototype-page="detail">Open</button></body></html>'
const files = { [pagePath]: JSON.stringify(state), [cssPath]: ':root{--ds-text:#111;}' }
function stdin(operation, context, content = html) {
  return spawnSync(process.execPath, [script, operation], { encoding: 'utf8', input: JSON.stringify(context) + '\n' + content })
}
function native(operation = 'validate-html-file', path = htmlPath) {
  return spawnSync(process.execPath, [script, operation, '--design-files', root, '--input-file', path, '--page-id', 'home'], { encoding: 'utf8' })
}
function write(path, bytes) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), bytes) }
function expect(result, code, pattern) {
  assert.equal(result.status, code, result.stdout + result.stderr)
  if (pattern) assert.match(result.stdout + result.stderr, pattern)
  return JSON.parse(result.stdout)
}
try {
  mkdirSync(root)
  // Install the Page scripts together outside the repository, before creating any CSS.
  copyFileSync(source, script)
  copyFileSync(new URL('../bundles/page_design/scripts/page-style.mjs', import.meta.url), join(temp, 'page-style.mjs'))
  write(pagePath, files[pagePath])
  const map = expect(spawnSync(process.execPath, [script, 'validate-map-file'], { input: files[pagePath], encoding: 'utf8' }), 0)
  assert.deepEqual(expect(native('validate-map-file', pagePath), 0), map)
  const unlinkedMap = structuredClone(state)
  delete unlinkedMap.config
  delete unlinkedMap.common_spec.navigation[0].icon_ref
  write(pagePath, JSON.stringify(unlinkedMap))
  const independent = expect(native('validate-map-file', pagePath), 0)
  assert.deepEqual(expect(stdin('validate-map-file', { operation: 'validate-map-file' }, JSON.stringify(unlinkedMap)), 0), independent)
  unlinkedMap.common_spec.navigation[0].target_page_id = 'missing'
  expect(stdin('validate-map-file', {}, JSON.stringify(unlinkedMap)), 1, /unknown page/)
  unlinkedMap.common_spec.navigation[0].target_page_id = 'home'
  unlinkedMap.common_spec.logo.mark_ref = 'brand'
  // Missing references are map defects. Copies of valid config in the header cannot repair them.
  for (const [linked, pattern] of [[unlinkedMap, /logo mark_ref.*brand/], [{ ...state, config: {} }, /icon_ref.*search.*no SVG/]]) {
    write(pagePath, JSON.stringify(linked))
    const rejected = expect(native('validate-map-file', pagePath), 1, pattern)
    assert.deepEqual(expect(stdin('validate-map-file', { style_authority: state.config }, JSON.stringify(linked)), 1, pattern), rejected)
  }
  for (const [path, bytes] of Object.entries(files)) write(path, bytes)
  write(htmlPath, html)
  const context = { page_id: 'home', input_files: files }
  const good = expect(stdin('validate-html-file', context), 0)
  assert.deepEqual(expect(native(), 0), good)
  assert.deepEqual(good.bindings, { open: { elementId: 'open', label: 'Open' } })
  // Copied standalone script rejects fake elements and duplicate document wrappers
  // identically through both file interfaces, without mutating the candidate.
  for (const [candidate, pattern] of [
    ['<html><body>Ready<!--' + html.slice(12, -14) + '--></body></html>', /does not bind outgoing/],
    ['<html><body><script/>' + html.slice(12, -14) + '</body></html>', /unsupported self-closing/],
    ['<html><body><xmp>' + html.slice(12, -14) + '</xmp></body></html>', /does not bind outgoing/],
    [html + html, /exactly one <html>/],
    ['<html><body>First</body><body>Second</body></html>', /exactly one <body>/],
  ]) {
    const rejected = expect(stdin('validate-html-file', context, candidate), 1, pattern)
    write(htmlPath, candidate)
    assert.deepEqual(expect(native(), 1, pattern), rejected)
    assert.equal(readFileSync(join(root, htmlPath), 'utf8'), candidate)
  }
  write(htmlPath, html)

  // Source Kit resource loading and actual generic tool transport, not a
  // packaged-Kit acceptance or model-crafted envelope. The copied script above
  // still runs as standalone Node, without the test process's source loader.
  const packageRoot = fileURLToPath(new URL('../', import.meta.url))
  const kit = await loadDesignKit({
    async readText(path) { try { return readFileSync(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return undefined; throw e } },
    async listDir(path) { return readdirSync(path) },
    async isDirectory(path) { return statSync(path).isDirectory() },
  }, { rootDir: packageRoot,
    mindsetPath: join(packageRoot, 'kits/web_app/mindset.md'),
    manifestPath: join(packageRoot, 'kits/web_app/kit.yaml'),
    relationsPath: join(packageRoot, 'kits/web_app/relations.yaml'),
    bundlesDir: join(packageRoot, 'bundles'),
  }, { sourceId: 'fixture:page-file-contract' })
  assert.equal(kit.version, '1.4')
  assert.equal(kit.skills.length, 14)
  assert.ok(!kit.skills.some(skill => skill.name === 'design_style'), 'Page works without a separate Style mount')
  assert.equal(kit.skills.find(skill => skill.name === 'flow_design').version, '1.2')
  assert.equal(kit.skills.find(skill => skill.name === 'research').version, '1.1')
  assert.equal(kit.skills.find(skill => skill.name === 'smart_questions').version, '1.1')
  assert.equal(kit.skills.find(skill => skill.name === 'web_app_prd_assembly').version, '1.1')
  assert.ok(kit.skills.filter(skill => !['flow_design', 'research', 'smart_questions', 'web_app_prd_assembly'].includes(skill.name)).every(skill => skill.version === '1.0'))
  assert.equal(kit.skills.find(skill => skill.name === 'page_design').version, '1.0')
  const contract = kit.resources['page_design/reference/artifact-contract.md']
  assert.match(contract, /input_files/)
  assert.ok(kit.resources['page_design/scripts/page-style.mjs'])
  const tools = new Map(), reads = []
  registerDshProducerDesignTools({ tools: { register(definition) { tools.set(definition.name, definition) } } }, {
    async read(path) { reads.push(path); return { encoding: 'utf8', content: readFileSync(join(root, path), 'utf8') } },
    async write() { throw new Error('validation must not write') },
  }, { async read(path) { return kit.resources['page_design/' + path] } }, 'user_continue', {}, () => [], {
    async run(path, args, input) {
      assert.equal(path, 'page-design.mjs')
      const result = spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8' })
      return { stdout: result.stdout, stderr: result.stderr, exitCode: result.status }
    },
  })
  const transported = await tools.get('run_skill_script').execute({ path: 'page-design.mjs', args: ['validate-html-file'],
    input_file: htmlPath, input_files: Object.keys(files), input_context: { page_id: 'home' } },
  { signal: new AbortController().signal })
  assert.equal(transported.exit_code, 0, transported.stderr)
  assert.deepEqual(JSON.parse(transported.stdout), good)
  assert.deepEqual(reads, [htmlPath, ...Object.keys(files)])

  // Forward and reconstruction entries reach the same general method.
  const pageSkill = kit.skills.find(skill => skill.name === 'page_design')
  // One Kit-owned method reaches the real main/Producer renderers. This does
  // not claim that a model followed it or that a native path was operated.
  const mainMindset = renderActiveDesignMindset(kit)
  const producerInstructions = producerSystemPrompt(pageSkill, { allowed: [], unavailableOptional: [] },
    undefined, false, kit.resources, root, kit)
  assert.ok(mainMindset.includes(kit.mindset))
  assert.equal(producerInstructions.split(mainMindset).length, 2, 'Producer receives the same maintained Mindset exactly once')
  // Retain the already-working original-request transport rather than replace
  // it with a caller's proposed repair list or a second provenance store.
  const userRequest = 'Check the related tasks and their continuation, and repair the problems you find.'
  const callerPlan = 'Only one list has been inspected; proposed edits are two labels.'
  const engagement = producerPrompt('engage', pageSkill, { currentUserInput: [userRequest],
    brief: callerPlan, currentDesignState: '{}', userContext: '' })
  assert.deepEqual(JSON.parse(engagement.match(/<current_user_request>\n([\s\S]*?)\n<\/current_user_request>/)[1]), [userRequest])
  assert.equal(engagement.match(/<caller_task_plan>\n([\s\S]*?)\n<\/caller_task_plan>/)[1], callerPlan)
  assert.ok(engagement.indexOf('<current_user_request>') < engagement.indexOf('<caller_task_plan>'))
  console.log('PAGE INVESTIGATION ENTRY: shared main/Producer Mindset and original-user/plan separation PASS; no model compliance claim')
  assert.match(pageSkill.content, /reference\/task-to-page-method\.md#complete-records-and-action-intent/)
  assert.match(reconstructionContractPrompt(pageSkill, kit.resources), /reference\/artifact-contract\.md/)
  assert.match(contract, /task-to-page-method\.md#complete-records-and-action-intent/)
  const readResource = async path => {
    let content = '', offset = 0
    while (true) {
      const page = await tools.get('read_skill_resource').execute({ path, offset, max_chars: 2000 }, { signal: new AbortController().signal })
      content += page.content
      if (page.complete) return content
      assert.ok(page.next_offset > offset)
      offset = page.next_offset
    }
  }
  const method = await readResource('reference/task-to-page-method.md')
  assert.equal(method, kit.resources['page_design/reference/task-to-page-method.md'])
  assert.equal(await readResource('reference/artifact-contract.md'), contract,
    'the content-selection decision stays readable through the bound shared resource')
  const example = readFileSync(new URL('./fixtures/page-record-workspace.html', import.meta.url), 'utf8')
  assert.ok(!method.includes('repair-41'), 'test scenario stays outside the loaded author guidance')
  const exampleMap = { schema_version: 7, stage: 'completed',
    pages: { detail: { id: 'detail', name: 'Request workspace', purpose: 'Synthetic same-request behavior', uses_shared_layout: false,
      page_type: 'workspace', artifact_file: 'page_design/pages/detail.html' } },
    page_order: ['detail'], entry_page_ids: ['detail'], connections: {}, connection_order: [],
    common_spec: { ...state.common_spec, navigation: [] } }
  const exampleFiles = { ...files, [pagePath]: JSON.stringify(exampleMap) }
  assert.deepEqual(compileSchema(parseSchemaYaml(pageSkill.metadata.schemaYaml))(exampleMap), [])
  expect(stdin('validate-html-file', { page_id: 'detail', input_files: exampleFiles }, example), 0)
  const contexts = [
    { selection: 'repair-41', perspective: 'requester', intent: 'supplement', title: 'Projector repair', number: 'SR-0041', requester: 'Lin', reviewer: 'Yu', total: '92', state: 'needs-material', item: 'Cable: 72', material: 'Existing device photo' },
    { selection: 'supply-72', perspective: 'requester', intent: 'view', title: 'Paper stock', number: 'SR-0072', requester: 'Mina', reviewer: 'Ivo', total: '165', state: 'completed', item: 'Paper: 165', material: 'Delivery receipt' },
    { selection: 'part-85', perspective: 'reviewer', intent: 'view', title: 'Replacement part', number: 'SR-0085', requester: 'Bo', reviewer: 'Zoe', total: '284', state: 'in-progress', item: 'Motor: 284', material: 'Part specification' },
  ]
  const openExample = (context, html = example) => new JSDOM(html.replace('<head>', '<head>' + previewNavigationContextDataMarkup(context)), { runScripts: 'dangerously' })
  // Entry semantics determine whether fixed demonstration content is valid.
  // This is a domain-example check, not another product validator or native run.
  const selectedValues = (preview, expected) => {
    const doc = preview.window.document
    assert.equal(doc.querySelector('[data-field="number"]').textContent, expected.number, 'entry must retain the selected identity')
    assert.equal(doc.querySelector('[data-field="total"]').textContent, expected.total, 'entry must retain the selected amount')
  }
  const illustration = example
    .replace('records.find(item => item.id === context.selection)', 'records[0]')
    .replace('<body>', '<body><p>Standalone illustrative record</p>')
  assert.notEqual(illustration, example)
  // A fixed illustrative record is mechanically valid; the file check cannot
  // decide whether it fulfills a selected-record task.
  expect(stdin('validate-html-file', { page_id: 'detail', input_files: exampleFiles }, illustration), 0)
  const standalone = openExample(undefined, illustration)
  selectedValues(standalone, contexts[0])
  standalone.window.close()
  for (const expected of contexts.slice(0, 2)) {
    const { selection, perspective, intent } = expected
    const selected = openExample({ selection, perspective, intent })
    try { selectedValues(selected, expected) } finally { selected.window.close() }
  }
  const wrongSelection = openExample({ selection: contexts[1].selection, perspective: 'requester', intent: 'view' }, illustration)
  try {
    assert.throws(() => selectedValues(wrongSelection, contexts[1]), /selected identity/,
      'an illustrative label does not make the wrong record satisfy an explicit selection')
    assert.notEqual(wrongSelection.window.document.querySelector('[data-field="total"]').textContent, contexts[1].total)
  } finally { wrongSelection.window.close() }
  const unknownIllustration = openExample({ selection: 'missing' }, illustration)
  try {
    assert.equal(unknownIllustration.window.document.getElementById('selected-request').hidden, false,
      'negative fixture exposes a fixed record even for an unknown selection')
  } finally { unknownIllustration.window.close() }
  console.log('PAGE ENTRY SEMANTICS: selected identities/amounts, standalone illustration and wrong-record negative PASS; mechanical validation unchanged')
  for (const expected of contexts) {
    const { selection, perspective, intent } = expected
    const preview = openExample({ selection, perspective, intent })
    try {
      const doc = preview.window.document
      for (const field of ['title', 'number', 'requester', 'reviewer', 'total', 'state']) {
        const nodes = [...doc.querySelectorAll(`[data-field="${field}"]`)]
        assert.ok(nodes.length > 0)
        assert.ok(nodes.every(node => node.textContent === expected[field]), `${selection}: every ${field} occurrence binds the same record`)
      }
      assert.ok(doc.getElementById('items').textContent.includes(expected.item))
      assert.equal(doc.getElementById('material').value, expected.material)
      assert.equal(doc.getElementById('perspective').textContent, perspective)
      assert.equal(preview.window.getComputedStyle(doc.getElementById('return-note')).display, expected.state === 'needs-material' ? 'flex' : 'none', 'authored flex must not override hidden state')
      assert.equal(doc.getElementById('supplement').hidden, expected.state !== 'needs-material' || perspective !== 'requester')
    } finally { preview.window.close() }
  }
  for (const context of [undefined, { selection: 'missing' }, { selection: 'repair-41', intent: 'create' }]) {
    const preview = openExample(context)
    try {
      assert.equal(preview.window.document.getElementById('selected-request').hidden, true, 'unknown/absent selection or unsupported intent never becomes a different record or blank create form')
      assert.ok(preview.window.document.getElementById('selection-message').textContent.trim())
    } finally { preview.window.close() }
  }
  const reviewer = openExample({ selection: 'repair-41', perspective: 'reviewer', intent: 'supplement' })
  assert.equal(reviewer.window.document.getElementById('editor').hidden, true)
  assert.equal(reviewer.window.document.getElementById('supplement').hidden, true)
  reviewer.window.close()
  const editing = openExample({ selection: 'repair-41', perspective: 'requester', intent: 'supplement' })
  try {
    const doc = editing.window.document, material = doc.getElementById('material')
    const submit = () => doc.getElementById('editor').dispatchEvent(new editing.window.Event('submit', { bubbles: true, cancelable: true }))
    material.value = 'Keep the pending explanation'
    doc.getElementById('cancel').click()
    doc.getElementById('supplement').click()
    assert.equal(material.value, 'Keep the pending explanation', 'cancellation retains the existing local draft')
    material.value = ''
    submit()
    assert.match(doc.getElementById('result').textContent, /Describe the material/)
    assert.equal(doc.querySelector('[data-field="state"]').textContent, 'needs-material')
    material.value = 'Updated device photo'
    submit()
    assert.match(doc.getElementById('result').textContent, /SR-0041: material saved/)
    assert.equal(doc.querySelector('[data-field="state"]').textContent, 'in-progress')
    assert.equal(doc.querySelector('[data-field="total"]').textContent, '92')
    assert.equal(doc.getElementById('return-note').hidden, true)
  } finally { editing.window.close() }
  const revised = example.replace('"amount":72', '"amount":84').replace('"total":92', '"total":104')
  const revisited = openExample({ selection: 'repair-41', perspective: 'requester', intent: 'supplement' }, revised)
  assert.equal(revisited.window.document.querySelector('[data-field="total"]').textContent, '104')
  assert.match(revisited.window.document.getElementById('items').textContent, /Cable: 84/)
  assert.equal(revisited.window.document.getElementById('material').value, 'Existing device photo')
  revisited.window.close()
  const unrelated = openExample({ selection: 'supply-72', perspective: 'requester' }, revised)
  assert.equal(unrelated.window.document.querySelector('[data-field="total"]').textContent, '165')
  unrelated.window.close()
  console.log('PAGE TEST FIXTURE: record, action, state, perspective and local revision checks PASS')

  // Real file wins over spoofed/transcription-damaged context (the live SVG failure).
  expect(stdin('validate-map-file', { style_authority: { icons: {} } }, files[pagePath]), 0)
  const iconHtml = html.replace('<button ', '<button data-design-icon="search" ')
  expect(stdin('validate-html-file', { ...context, state: {}, authoritative_tokens: {}, style_authority: {} }, iconHtml), 0)
  expect(stdin('validate-html-file', { ...context, style_authority: state.config,
    input_files: { ...files, [pagePath]: JSON.stringify({ ...state, config: {} }) } }, iconHtml), 1, /data-design-icon.*search.*config\.icons/)
  for (const path of Object.keys(files)) {
    const missing = { ...files }; delete missing[path]
    const result = expect(stdin('validate-html-file', { ...context, input_files: missing, state, authoritative_tokens: { '--ds-text': true } }), 2, /missing required input_files/)
    assert.equal(result.kind, 'input_error')
  }
  expect(stdin('validate-html-file', { input_files: files }), 2, /page_id/)
  expect(stdin('validate-html-file', { ...context, input_files: { ...files, [pagePath]: '{broken' } }), 2)
  expect(stdin('validate-html-file', { ...context, input_files: { ...files, [cssPath]: '/* --ds-text: red; */' } }), 2, /no --ds/)
  const tokenHtml = html.replace('<body>', '<body style="color:var(--ds-text)">')
  expect(stdin('validate-html-file', context, tokenHtml), 0)
  expect(stdin('validate-html-file', context, tokenHtml.replace('--ds-text', '--ds-unknown')), 1, /missing from the published set/)
  // A partial candidate is repaired in place; source changes invalidate old bindings.
  expect(stdin('validate-html-file', context, '<html><body>Pending</body></html>'), 1, /does not bind outgoing/)
  expect(stdin('validate-html-file', context, html), 0)
  const changed = structuredClone(state)
  changed.connections.next = { id: 'next', source_page_id: 'home', target_page_id: 'detail' }
  expect(stdin('validate-html-file', { ...context, input_files: { ...files, [pagePath]: JSON.stringify(changed) } }), 1, /next/)
  assert.equal(readFileSync(join(root, htmlPath), 'utf8'), html, 'validators never mutate artifacts')

  // Shared path corpus: native guard mirrors the public Core relative-path policy.
  for (const path of ['', '/', '/tmp/file', 'C:/file', 'a/', 'a\\b', 'a//b', './a', 'a/../b', 'a/.git/x', 'a\u0000b', 'a\u007fb', htmlPath, 'page_design/pages/页面.html']) {
    let accepted = true; try { requireDesignFileRelativePath(path) } catch { accepted = false }
    if (accepted) write(path, html)
    let nativeAccepted = false
    try { nativeAccepted = native('validate-html-file', path).status === 0 } catch (error) {
      // Node rejects NUL argv before the Bundle even receives it.
      assert.equal(error.code, 'ERR_INVALID_ARG_VALUE')
    }
    assert.equal(nativeAccepted, accepted, `Core/native path parity: ${JSON.stringify(path)}`)
  }
  const outside = join(temp, 'outside.html'); writeFileSync(outside, html)
  symlinkSync(outside, join(root, 'page_design/pages/escape.html'))
  expect(native('validate-html-file', 'page_design/pages/escape.html'), 2, /realpath escapes/)
  for (const path of [pagePath, cssPath]) {
    rmSync(join(root, path)); symlinkSync(outside, join(root, path))
    expect(native(), 2, /realpath escapes/)
    rmSync(join(root, path)); write(path, files[path])
  }

  // Cross-Kit boundary: no Page semantics were added to transport/delegation.
  for (const name of ['dsh-producer-design-tools.ts', 'dsh-producer-delegation.ts']) {
    const text = readFileSync(new URL('../../core/src/' + name, import.meta.url), 'utf8')
    assert.doesNotMatch(text, /page_design|style_authority|page_id/)
  }
  console.log('PAGE FILE CONTRACT: native/DSH parity, authority, recovery checks and confinement PASS')
} finally { rmSync(temp, { recursive: true, force: true }) }
