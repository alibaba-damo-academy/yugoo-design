import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

test('distributed Page owns its visual projections and validates the real sample without a Style Bundle', () => {
  const temp = mkdtempSync(join(tmpdir(), 'page-unified-'))
  try {
    const root = join(temp, 'design_files'), owner = join(root, 'page_design')
    mkdirSync(join(owner, 'pages'), { recursive: true })
    for (const name of ['page-design.mjs', 'page-style.mjs']) {
      copyFileSync(new URL(`../bundles/page_design/scripts/${name}`, import.meta.url), join(temp, name))
    }
    const state = JSON.parse(readFileSync(new URL('../bundles/page_design/reference/preview.json', import.meta.url), 'utf8'))
    const html = readFileSync(new URL('../bundles/page_design/reference/preview-artifacts/reading-list.html', import.meta.url), 'utf8')
    const statePath = 'page_design/page_design.json', htmlPath = state.pages[state.sample_page_id].artifact_file
    const save = () => writeFileSync(join(root, statePath), JSON.stringify(state))
    const run = (script, action, file, extra = []) => spawnSync(process.execPath,
      [join(temp, script), action, '--design-files', root, '--input-file', file, ...extra], { encoding: 'utf8' })
    const check = (result, code = 0, pattern) => {
      assert.equal(result.status, code, result.stdout + result.stderr)
      if (pattern) assert.match(result.stdout + result.stderr, pattern)
      return result.stdout
    }
    save(); writeFileSync(join(root, htmlPath), html)
    const css = check(run('page-style.mjs', 'render-tokens-css', statePath))
    writeFileSync(join(owner, 'tokens.css'), css)
    writeFileSync(join(owner, 'DESIGN.md'), check(run('page-style.mjs', 'render-design-md', statePath)))
    check(run('page-design.mjs', 'validate-map-file', statePath))
    check(run('page-style.mjs', 'validate-tokens-file', 'page_design/tokens.css'))
    check(run('page-design.mjs', 'validate-html-file', htmlPath, ['--page-id', state.sample_page_id]))
    assert.match(readFileSync(join(owner, 'DESIGN.md'), 'utf8'), /page_design\/pages\/PG-001.html/)

    // A palette edit changes only the projection; the same Page and user-authored HTML survive.
    state.config.colors.primary = '#125678'; save()
    check(run('page-style.mjs', 'validate-tokens-file', 'page_design/tokens.css'), 1, /does not match canonical/)
    writeFileSync(join(owner, 'tokens.css'), check(run('page-style.mjs', 'render-tokens-css', statePath)))
    check(run('page-style.mjs', 'validate-tokens-file', 'page_design/tokens.css'))
    assert.equal(readFileSync(join(root, htmlPath), 'utf8'), html)
    check(run('page-design.mjs', 'validate-html-file', htmlPath, ['--page-id', state.sample_page_id]))

    // Missing sample identity and invalid shared assets remain actionable failures.
    state.sample_page_id = 'missing'; save()
    check(run('page-design.mjs', 'validate-map-file', statePath), 1, /unknown page/)
    state.sample_page_id = 'PG-001'; state.common_spec.navigation[0].icon_ref = 'missing'; save()
    check(run('page-design.mjs', 'validate-map-file', statePath), 1, /no SVG/)
    delete state.common_spec.navigation[0].icon_ref
    state.config.icons = { unsafe: { label: 'Unsafe', svg: '<svg><script>alert(1)</script></svg>' } }; save()
    check(run('page-design.mjs', 'validate-map-file', statePath), 1, /safe complete SVG/)
  } finally { rmSync(temp, { recursive: true, force: true }) }
})
