import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, access } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'
import { validateCanonicalDocumentLinks } from './public-document-projection.mjs'
import { stagePublicSnapshot, inspectPublicSync } from './public-snapshot-stage.mjs'
import { inspectPublicSnapshot } from './public-snapshot-preflight.mjs'
import { runPublicExport } from './public-export.mjs'

const roots = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md']
const roadmapDocs = ['ROADMAP.md', 'ROADMAP.zh-CN.md', 'docs/README.md']
const digest = value => createHash('sha256').update(value).digest('hex')
async function fixture(t, extra = {}) {
  const root = await mkdtemp(join(tmpdir(), 'canonical-public-docs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'source'); await mkdir(source)
  const files = {
    'README.md': '# Shared product\r\n[![Host](https://example.org/badge.svg)](docs/wiki/guide.md#安装)\r\n[Contribute](CONTRIBUTING.md)\r\n',
    'CONTRIBUTING.md': '# Contributing\n[Home](README.md)\n',
    'SECURITY.md': '# Security\n[Home](README.md)\n',
    'docs/wiki/guide.md': '# 使用指南\n## 安装\n[Home](../../README.md)\n',
    'release/README.public.md': 'Superseded draft\n',
    'docs/internal/history.md': 'Internal original\n',
    ...extra,
  }
  for (const [path, value] of Object.entries(files)) {
    await mkdir(dirname(join(source, path)), { recursive: true })
    await writeFile(join(source, path), value)
  }
  const git = args => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim()
  git(['init', '-q']); git(['add', '.'])
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'canonical source'])
  const policy = { version: 1, rules: Object.keys(files).map(path => ({ kind: 'file', path,
    action: path.startsWith('release/') || path.startsWith('docs/internal/') ? 'exclude' : 'include', reason: 'synthetic explicit classification' })) }
  return { root, source, files, policy, revision: git(['rev-parse', 'HEAD']), git }
}

test('canonical roots, Wiki and example docs export exact committed bytes, preserving dirty inputs and excluding historical sources', async t => {
  const f = await fixture(t, {
    'README.zh-CN.md': '# 共享设计\r\n[English](README.md)\r\n',
    'ROADMAP.md': '# Roadmap\n[简体中文](ROADMAP.zh-CN.md#当前重点)\n',
    'ROADMAP.zh-CN.md': '# 产品路线图\n## 当前重点\n[English](ROADMAP.md#roadmap)\n',
    'docs/README.md': '# Docs\n[Roadmap](../ROADMAP.md)\n',
    'CHANGELOG.md': '# 更新日志\n[English](CHANGELOG.en.md)\n[Guide](docs/wiki/guide.md#安装)\n',
    'CHANGELOG.en.md': '# Changelog\n[简体中文](CHANGELOG.md)\n',
    'examples/demo/README.md': '# Example\n[Install](../../docs/wiki/guide.md#安装)\n[Project](project.json)\n',
    'examples/demo/project.json': '{"name":"Synthetic example"}\n',
  })
  for (const path of ['README.md', 'README.zh-CN.md', 'docs/wiki/guide.md', 'examples/demo/README.md']) await writeFile(join(f.source, path), 'Uncommitted user edits\n')
  const result = await stagePublicSnapshot({ ...f, publicDocuments: true, destination: join(f.root, 'stage') })
  for (const path of [...roots, ...roadmapDocs, 'README.zh-CN.md', 'CHANGELOG.md', 'CHANGELOG.en.md', 'docs/wiki/guide.md', 'examples/demo/README.md', 'examples/demo/project.json']) {
    assert.equal(await readFile(join(result.target, path), 'utf8'), f.files[path])
    assert.equal(result.manifest.files[path].sha256, digest(f.files[path]))
  }
  assert.equal(await readFile(join(f.source, 'README.md'), 'utf8'), 'Uncommitted user edits\n')
  assert.equal(await readFile(join(f.source, 'README.zh-CN.md'), 'utf8'), 'Uncommitted user edits\n')
  assert.equal(await readFile(join(f.source, 'examples/demo/README.md'), 'utf8'), 'Uncommitted user edits\n')
  for (const path of ['release/README.public.md', 'docs/internal/history.md']) await assert.rejects(access(join(result.target, path)))
  assert.deepEqual(result.manifest.transforms, [])
  assert.equal(result.manifest.releaseApproved, false)
  assert.equal(result.targetCheckoutUpdated, false)
})

for (const [path, href, reason] of [
  ['ROADMAP.md', 'docs/wiki/guide.md#missing', 'anchor_not_found'],
  ['ROADMAP.zh-CN.md', 'docs/internal/history.md', 'file_not_selected'],
  ['docs/README.md', '../ROADMAP.md', 'file_not_selected'],
]) {
  test(`full export checks outgoing links in ${path} before staging`, async t => {
    const f = await fixture(t, { [path]: `[Missing](${href})\n` })
    const destination = join(f.root, 'blocked')
    await assert.rejects(stagePublicSnapshot({ ...f, publicDocuments: true, destination }), {
      message: `Canonical public document links are not closed: ${path} -> ${href} (${reason})`,
    })
    await assert.rejects(access(destination), { code: 'ENOENT' })
  })
}

test('missing canonical roots, outer badge anchors and unselected Wiki references refuse staging before directory creation', async t => {
  const cases = [
    { extra: { 'README.md': '[![Host](https://example.org/badge.svg)](docs/wiki/guide.md#missing)\n' }, reason: /links are not closed.*anchor_not_found/ },
    { extra: { 'docs/wiki/guide.md': '# 使用指南\n## 安装\n[Internal](../internal/history.md)\n' }, reason: /links are not closed.*file_not_selected/ },
    { extra: { 'README.zh-CN.md': '# 中文\n[Internal](docs/internal/history.md)\n' }, reason: /links are not closed.*file_not_selected/ },
    { extra: { 'README.zh-CN.md': '# 中文\n[English](README.md#missing)\n' }, reason: /links are not closed.*anchor_not_found/ },
    { extra: { 'CHANGELOG.md': '# 更新日志\n[Internal](docs/internal/history.md)\n' }, reason: /links are not closed.*file_not_selected/ },
    { extra: { 'CHANGELOG.en.md': '# Changelog\n[Guide](docs/wiki/guide.md#missing)\n' }, reason: /links are not closed.*anchor_not_found/ },
    { extra: { 'examples/demo/README.md': '# Example\n[Internal](../../docs/internal/history.md)\n' }, reason: /links are not closed.*file_not_selected/ },
    { extra: { 'examples/demo/README.md': '# Example\n[Install](../../docs/wiki/guide.md#missing)\n' }, reason: /links are not closed.*anchor_not_found/ },
    { exclude: 'SECURITY.md', reason: /canonical root documents/ },
    { exclude: 'docs/wiki/guide.md', reason: /links are not closed/ },
    { extra: { 'README.md': Buffer.from([0xff, 0xfe]) }, reason: /source review is incomplete/ },
  ]
  for (const item of cases) {
    const f = await fixture(t, item.extra)
    if (item.exclude) f.policy.rules.find(rule => rule.path === item.exclude).action = 'exclude'
    const destination = join(f.root, 'blocked')
    await assert.rejects(stagePublicSnapshot({ ...f, publicDocuments: true, destination }), item.reason)
    await assert.rejects(access(destination))
  }
})

test('canonical links resolve directories to selected READMEs, Unicode/duplicate heading anchors and skip fenced examples', () => {
  const documents = { 'README.md': '[目录](docs/) [第二标题](docs/README.md#使用-1)\n```md\n[x](private.md)\n```\n',
    'docs/README.md': '# 使用\n# 使用\n' }
  const result = validateCanonicalDocumentLinks({ documents, includedPaths: Object.keys(documents) })
  assert.equal(result.localFileLinksClosed, true)
  assert.equal(result.anchorsValidated, true)
  assert.equal(result.links.length, 2)
  assert.equal(validateCanonicalDocumentLinks({ documents: { 'README.md': '[Source](src/)' },
    includedPaths: ['README.md', 'src/index.ts'] }).localFileLinksClosed, true)
  assert.equal(validateCanonicalDocumentLinks({ documents: { 'README.md': '[Source](private/)' },
    includedPaths: ['README.md', 'src/index.ts'] }).localFileLinksClosed, false)
  for (const href of ['../escape.md', '/absolute.md', 'javascript:alert', 'file:///secret', '//remote/x', 'docs/%2e%2e/private.md']) {
    assert.throws(() => validateCanonicalDocumentLinks({ documents: { 'README.md': `[x](${href})` }, includedPaths: ['README.md'] }))
  }
  for (const source of ['<img src="private.png">', '[x]: private.md']) {
    assert.throws(() => validateCanonicalDocumentLinks({ documents: { 'README.md': source }, includedPaths: ['README.md'] }), /separate review/)
  }
})

test('renamed installation headings retain explicit legacy anchors without accepting fenced aliases', () => {
  const guide = '<a id="old-install-entry"></a>\n### New installation entry\n```html\n<a id="not-an-anchor"></a>\n```\n'
  const documents = { 'README.md': '[Old](guide.md#old-install-entry) [New](guide.md#new-installation-entry)', 'guide.md': guide }
  assert.equal(validateCanonicalDocumentLinks({ documents, includedPaths: Object.keys(documents) }).localFileLinksClosed, true)
  documents['README.md'] = '[Missing](guide.md#not-an-anchor)'
  assert.equal(validateCanonicalDocumentLinks({ documents, includedPaths: Object.keys(documents) }).localFileLinksClosed, false)
})

test('complete historical draft selection remains readable while partial draft selection cannot change document authority', async t => {
  const f = await fixture(t, {
    'release/README.public.md': '# Previous public\n[Contribute](CONTRIBUTING.public.md)\n',
    'release/CONTRIBUTING.public.md': '[Home](README.public.md)\n',
    'release/SECURITY.public.md': '[Home](README.public.md)\n',
  })
  for (const rule of f.policy.rules) if (rule.path.startsWith('release/')) rule.action = 'include'
  const old = await stagePublicSnapshot({ ...f, publicDocuments: true, destination: join(f.root, 'legacy') })
  assert.equal(old.manifest.transforms.length, 3)
  assert.equal(await readFile(join(old.target, 'README.md'), 'utf8'), '# Previous public\n[Contribute](CONTRIBUTING.md)\n')
  const plan = await inspectPublicSync({ stageRoot: old.target, targetRoot: join(f.root, 'untouched') })
  assert.equal(plan.applicable, true)
  const policy = structuredClone(f.policy)
  policy.rules.find(rule => rule.path === 'release/SECURITY.public.md').action = 'exclude'
  await assert.rejects(stagePublicSnapshot({ ...f, policy, publicDocuments: true, destination: join(f.root, 'partial') }), /drafts must be reviewed/)
  await assert.rejects(access(join(f.root, 'partial')))
})

test('the existing export CLI applies canonical docs to an isolated target and then protects local edits', async t => {
  const f = await fixture(t)
  const policy = join(f.root, 'policy.json'); await writeFile(policy, JSON.stringify(f.policy))
  const stage = join(f.root, 'stage'), target = join(f.root, 'target'), preparation = join(f.root, 'prepare')
  await mkdir(target); await mkdir(join(target, '.git'))
  await writeFile(join(target, '.git/config'), 'Owned fixture Git metadata\n')
  await writeFile(join(target, 'user-note.txt'), 'Unmanaged user content\n')
  await runPublicExport(['stage', '--source', f.source, '--revision', f.revision, '--policy', policy,
    '--destination', stage, '--public-documents', 'true'])
  const plan = await runPublicExport(['inspect', '--stage', stage, '--target', target])
  assert.equal(plan.applicable, true)
  const prepared = await runPublicExport(['prepare', '--stage', stage, '--target', target, '--preparation', preparation,
    '--stage-sha256', plan.stageManifestSha256, '--target-sha256', plan.targetStateSha256])
  await runPublicExport(['verify', '--preparation', preparation, '--receipt-sha256', prepared.preparedSha256])
  const applied = await runPublicExport(['apply', '--preparation', preparation, '--receipt-sha256', prepared.preparedSha256,
    '--stage-sha256', plan.stageManifestSha256, '--target-sha256', plan.targetStateSha256])
  assert.equal(applied.publicationReady, false)
  assert.equal(await readFile(join(target, 'README.md'), 'utf8'), f.files['README.md'])
  assert.equal(await readFile(join(target, '.git/config'), 'utf8'), 'Owned fixture Git metadata\n')
  assert.equal(await readFile(join(target, 'user-note.txt'), 'utf8'), 'Unmanaged user content\n')
  assert.deepEqual((await runPublicExport(['inspect', '--stage', stage, '--target', target])).writes, [])
  await writeFile(join(target, 'README.md'), 'Local human edit\n')
  assert.equal((await runPublicExport(['inspect', '--stage', stage, '--target', target])).applicable, false)
  assert.equal(await readFile(join(target, 'README.md'), 'utf8'), 'Local human edit\n')
})

const repo = fileURLToPath(new URL('../', import.meta.url))
const actualPolicy = () => JSON.parse(readFileSync(join(repo, 'release/public-source-policy.json'), 'utf8'))
const classify = (policy, path) => policy.rules.find(rule => rule.kind === 'file' ? rule.path === path : path.startsWith(rule.path))?.action ?? 'review'
const isPublicDocument = path => path.endsWith('.md') && (
  path.startsWith('docs/') || path.startsWith('examples/') || roadmapDocs.includes(path) ||
  /^(README[^/]*|CHANGELOG(?:\.[A-Za-z0-9-]+)?|CONTRIBUTING|SECURITY|AGENTS)\.md$/.test(path) ||
  /^packages\/[^/]+\/(?:hosts\/[^/]+\/)?(README[^/]*|HOSTS)\.md$/.test(path)
)
test('public documentation emphasis renders under CommonMark/GFM, including CJK punctuation', async () => {
  // Reuse the Panel's declared Markdown dependencies; no separate documentation renderer.
  const require = createRequire(join(repo, 'packages/panel/package.json'))
  const { createElement } = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { default: Markdown } = await import(require.resolve('react-markdown'))
  const { default: gfm } = await import(require.resolve('remark-gfm'))
  const render = source => {
    const unresolved = []
    const inspect = () => tree => {
      const visit = node => {
        // Code/inlineCode are deliberately excluded: literal Markdown examples are valid.
        if (node.type === 'text' && node.value.includes('**')) {
          unresolved.push({ line: node.position?.start.line, text: node.value })
        }
        for (const child of node.children ?? []) visit(child)
      }
      visit(tree)
    }
    const html = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [gfm, inspect] }, source))
    return { html, unresolved }
  }
  assert.equal(render('**设计套件（Kit）**将方法组织在一起。').unresolved.length, 1)
  assert.match(render('**设计套件（Kit）** 将方法组织在一起。').html, /<strong>设计套件（Kit）<\/strong>/)
  assert.deepEqual(render('`**literal**`\n\n```md\n**literal**\n```').unresolved, [])
  const policy = actualPolicy()
  const tracked = execFileSync('git', ['-C', repo, 'ls-files'], { encoding: 'utf8' }).trim().split('\n')
  const documents = tracked.filter(path => isPublicDocument(path) && classify(policy, path) === 'include')
  for (const path of documents) {
    assert.deepEqual(render(readFileSync(join(repo, path), 'utf8')).unresolved, [], `${path}: emphasis markers leaked into rendered text`)
  }
})
test('command reference covers the shared parser and promotes migrate without a recovery alias', () => {
  const source = readFileSync(join(repo, 'packages/core/src/design-project-adapter.ts'), 'utf8')
  const declaration = source.match(/const VERBS:[^\n]*= \[([^\]]+)\]/)?.[1]
  assert.ok(declaration, 'shared command list must be discoverable')
  const commands = [...declaration.matchAll(/'([^']+)'/g)].map(match => match[1]).filter(name => name !== 'mindset')
  commands.push('help')
  const guide = readFileSync(join(repo, 'docs/wiki/commands.md'), 'utf8')
  for (const name of commands) assert.ok(guide.includes(`/yugoo ${name}`), `missing documented command: ${name}`)
  assert.ok(commands.includes('migrate'))
  assert.ok(!commands.includes('recover'))
  for (const path of ['docs/wiki/commands.md', 'docs/wiki/usage.md', 'docs/design-command-agent-entry.md']) {
    assert.doesNotMatch(readFileSync(join(repo, path), 'utf8'), /\/yugoo recover\b/, path)
  }
})
test('actual classification keeps canonical docs public, excludes retained originals and limits companion-dev to its directory', async t => {
  const p = actualPolicy()
  for (const path of [...roots, ...roadmapDocs, 'README.zh-CN.md', 'CHANGELOG.md', 'CHANGELOG.en.md', 'docs/wiki/README.md', 'docs/wiki/hosts.md',
    'docs/wiki/commands.md', 'docs/wiki/architecture.md', 'docs/wiki/project-files.md',
    'docs/public-document-sync.md']) assert.equal(classify(p, path), 'include', path)
  for (const path of ['docs/documentation-todo.md', 'release/README.public.md', 'docs/internal/documentation-first-pass/README.md']) assert.equal(classify(p, path), 'exclude', path)
  const f = await fixture(t, { 'packages/companion-dev/example.mjs': '// synthetic developer helper\n',
    'packages/companion-dev-tools/example.mjs': '// unknown neighboring directory\n' })
  const result = inspectPublicSnapshot({ source: f.source, revision: f.revision, policy: { version: p.version, rules: p.rules } })
  assert.equal(result.entries.find(entry => entry.path === 'packages/companion-dev/example.mjs').action, 'include')
  // The existing packages/ fallback remains authoritative; the corrected narrow
  // prefix must not claim this sibling even if that later rule includes it.
  assert.equal(p.rules.find(rule => rule.kind === 'file' ? rule.path === 'packages/companion-dev-tools/example.mjs' : 'packages/companion-dev-tools/example.mjs'.startsWith(rule.path)).path, 'packages/')
  assert.equal(result.releaseApproved, false)
})

test('actual public documentation links close against the reviewed file selection', async () => {
  const p = actualPolicy()
  const wiki = (await readdir(join(repo, 'docs/wiki'))).filter(path => path.endsWith('.md')).map(path => `docs/wiki/${path}`)
  const publicRoots = [...roots, ...roadmapDocs, 'README.zh-CN.md', 'CHANGELOG.md', 'CHANGELOG.en.md', 'AGENTS.md', 'docs/public-document-sync.md']
  const tracked = execFileSync('git', ['-C', repo, 'ls-files'], { encoding: 'utf8' }).trim().split('\n')
  const selected = [...new Set([...tracked, ...publicRoots, ...wiki])].filter(path => classify(p, path) === 'include')
  const documents = Object.fromEntries(selected.filter(isPublicDocument).map(path => [path, readFileSync(join(repo, path), 'utf8')]))
  const result = validateCanonicalDocumentLinks({ documents, includedPaths: selected,
    readTarget: path => readFileSync(join(repo, path), 'utf8') })
  assert.deepEqual(result.missing, [])
  assert.equal(result.localFileLinksClosed, true)
  for (const [origin, target] of [
    ['README.md', 'ROADMAP.md'], ['README.zh-CN.md', 'ROADMAP.zh-CN.md'],
    ['ROADMAP.md', 'ROADMAP.zh-CN.md'], ['ROADMAP.zh-CN.md', 'ROADMAP.md'],
  ]) {
    assert.ok(result.links.some(link => link.origin === origin && link.target === target), `${origin} should link to ${target}`)
  }
})
