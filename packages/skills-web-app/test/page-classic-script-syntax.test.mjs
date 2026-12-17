import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('../bundles/page_design/scripts/page-design.mjs', import.meta.url))
const context = { page_id: 'home', state: { pages: { home: { id: 'home' } }, connections: {} } }
function validate(body, executable = script) {
  const result = spawnSync(process.execPath, [executable, 'validate-html-file'], {
    encoding: 'utf8', input: JSON.stringify(context) + '\n<html><body>' + body + '</body></html>',
  })
  return { status: result.status, ...JSON.parse(result.stdout) }
}

test('rejects the actual return-reason quote defect and accepts its correction', () => {
  // Reduced from the real B migration Page revision a0e17b2, feedback-detail:602.
  const broken = 'var data = { returnReason: "请补充与原约定"系统通知集成"模块的关联说明" };'
  const result = validate('<script>' + broken + '</script>')
  assert.equal(result.status, 1)
  assert.equal(result.valid, false)
  assert.match(result.diagnostics.join('\n'), /classic inline script 1.*invalid JavaScript syntax/)
  assert.equal(validate('<script>var data = { returnReason: \'请补充与原约定"系统通知集成"模块的关联说明\' };</script>').status, 0)
  assert.equal(validate('<script>var ok = true;</script><SCRIPT TYPE=text/javascript>let = ;</SCRIPT>').status, 1)
})

test('preserves data, modules, external scripts and inert HTML content', () => {
  for (const html of [
    '<script type="application/json">{"not": "JavaScript"}</script>',
    '<script type="importmap">{"imports":{}}</script>',
    '<script type="module">export const ready = await Promise.resolve(true);</script>',
    '<script src="local.js">not valid javascript !!!</script>',
    '<script language="vbscript">not javascript !!!</script>',
    '<!-- <script>not valid javascript !!!</script> -->',
    '<textarea><script>not valid javascript !!!</script></textarea>',
    '<template><template><script>not valid javascript !!!</script></template></template>',
    '<script type="text/plain">not valid javascript !!!</script>',
    '<script data-label="a > b" type=" text/javascript ">const text = "<script>";</script>',
    '<script>/* <button> is source text */ const comparison = 1 < 2;</script>',
  ]) assert.equal(validate(html).status, 0, html)
  assert.equal(validate('<template><script>not javascript !!!</script></template><script>let = ;</script>').status, 1)
})

test('installed standalone validator parses without executing code or mutating drafts', () => {
  const temp = mkdtempSync(join(tmpdir(), 'page-classic-syntax-'))
  try {
    const installed = join(temp, 'page-design.mjs'), root = join(temp, 'design_files')
    const draft = join(root, 'page_design/pages/home.html')
    mkdirSync(join(root, 'page_design/pages'), { recursive: true })
    mkdirSync(join(root, 'design_style'))
    copyFileSync(script, installed)
    writeFileSync(join(root, 'page_design/page_design.json'), JSON.stringify(context.state))
    writeFileSync(join(root, 'design_style/design_style.json'), '{"config":{}}')
    writeFileSync(join(root, 'design_style/tokens.css'), ':root{--ds-text:#111;}')
    const bytes = '<html><body><script>not valid javascript !!!</script></body></html>'
    writeFileSync(draft, bytes)
    const dangerous = '<script>globalThis.unexpected = true; throw new Error("must not run");</script>'
    assert.equal(validate(dangerous, installed).status, 0)
    const native = () => spawnSync(process.execPath, [installed, 'validate-html-file', '--design-files', root,
      '--input-file', 'page_design/pages/home.html', '--page-id', 'home'], { encoding: 'utf8' })
    const rejected = native()
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr)
    assert.match(rejected.stdout, /invalid JavaScript syntax/)
    assert.equal(readFileSync(draft, 'utf8'), bytes)
    writeFileSync(draft, '<html><body>Repair saved<script>const ready = true;</script></body></html>')
    assert.equal(native().status, 0)
  } finally { rmSync(temp, { recursive: true, force: true }) }
})
