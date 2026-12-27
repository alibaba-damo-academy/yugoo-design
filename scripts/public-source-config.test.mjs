import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { proposePublicSourceConfig } from './public-source-config.mjs'
import { satisfies, subset } from 'semver'
import YAML from 'yaml'

function fixture() {
  return {
    root: { name: 'source', private: true, scripts: { build: 'pnpm -r build', dogfood: './start.sh' },
      main: 'index.js', repository: { url: 'private' }, devDependencies: { typescript: '^6.0.3' } },
    workspace: { packages: ['packages/*'], allowBuilds: { sharp: false } },
    packages: {
      'packages/core/package.json': { name: 'core', peerDependencies: { '@deepseek-ai/dsh-agent': '>=0.1.0-rc.5 <0.2.0' },
        devDependencies: { '@deepseek-ai/dsh-agent': 'link:../../deepseek-harness/packages/core/agent' } },
      'packages/panel/package.json': { name: 'panel', devDependencies: { core: 'link:../core' } },
      'packages/knowledge-ladybug/package.json': { name: 'knowledge', dependencies: { '@ladybugdb/wasm-core': 'file:../../vendor/ladybug/runtime' } },
    },
    officialVersions: { '@deepseek-ai/dsh-agent': '0.1.2-rc.1' }, ladybugVersion: '0.21.1', rootScripts: ['build'],
  }
}

test('reviewed development-only test exclusions are exact, immutable and recorded in the root change ledger', () => {
  const input = fixture()
  input.root.scripts.contracts = 'node --test scripts/dev-env.test.mjs scripts/core.test.mjs scripts/dev-env.test.mjs-extra.mjs'
  input.rootScripts.push('contracts')
  input.rootScriptFileExclusions = { contracts: ['scripts/dev-env.test.mjs'] }
  const before = structuredClone(input), result = proposePublicSourceConfig(input)
  assert.deepEqual(input, before)
  assert.equal(result.root.scripts.contracts, 'node --test scripts/core.test.mjs scripts/dev-env.test.mjs-extra.mjs')
  const change = result.changes.find(item => item.path === 'package.json' && item.field === 'scripts')
  assert.equal(change.before.contracts, before.root.scripts.contracts)
  assert.equal(change.after.contracts, result.root.scripts.contracts)
  for (const mutate of [
    x => { x.rootScriptFileExclusions.contracts = ['scripts/missing.test.mjs'] },
    x => { x.rootScriptFileExclusions.contracts.push('scripts/dev-env.test.mjs') },
    x => { x.rootScriptFileExclusions.contracts = null },
    x => { x.rootScriptFileExclusions.unselected = [] },
    x => { x.rootScriptFileExclusions.contracts = ['scripts/dev-env.test.mjs', 'scripts/core.test.mjs', 'scripts/dev-env.test.mjs-extra.mjs'] },
    x => { x.root.scripts.contracts += ' && echo bypass' },
    x => { x.root.scripts.contracts = 'node --test scripts/*.mjs' },
    x => { x.root.scripts.contracts = 'vitest run scripts/dev-env.test.mjs scripts/core.test.mjs' },
    x => { x.root.scripts.contracts = 'jest --ci scripts/dev-env.test.mjs scripts/core.test.mjs' },
    x => { x.rootScriptFileExclusions = [] },
  ]) { const bad = structuredClone(before); mutate(bad); assert.throws(() => proposePublicSourceConfig(bad)) }
})

test('source builds can omit an optional Host-only peer without erasing its runtime contract', () => {
  const input = fixture(), peer = '@deepseek-ai/dsh-tool-executor-native'
  const core = input.packages['packages/core/package.json']
  core.version = '0.0.0'
  core.peerDependencies[peer] = '0.2.2-rc.3'
  core.peerDependenciesMeta = { [peer]: { optional: true } }
  input.officialVersions[peer] = '0.2.2-rc.3'
  input.workspace.overrides = input.reviewedWorkspaceOverrides = { [`core@0.0.0>${peer}`]: '-' }
  const before = structuredClone(input), output = proposePublicSourceConfig(input)
  assert.deepEqual(input, before)
  assert.equal(output.packages['packages/core/package.json'].peerDependencies[peer], '0.2.2-rc.3')
  assert.equal(output.packages['packages/core/package.json'].peerDependenciesMeta[peer].optional, true)
  assert.deepEqual(output.workspace.overrides, before.workspace.overrides)
  for (const mutate of [
    x => { x.packages['packages/core/package.json'].peerDependenciesMeta[peer].optional = false },
    x => { x.packages['packages/core/package.json'].version = '0.0.1' },
    x => { delete x.packages['packages/core/package.json'].peerDependencies[peer] },
    x => { x.packages['packages/core/package.json'].devDependencies[peer] = '0.2.2-rc.3' },
    x => { x.packages['packages/core/package.json'].dependencies = { [peer]: '0.2.2-rc.3' } },
    x => { x.packages['packages/core/package.json'].optionalDependencies = { [peer]: '0.2.2-rc.3' } },
  ]) { const bad = structuredClone(before); mutate(bad); assert.throws(() => proposePublicSourceConfig(bad), /optional Host-only peer/) }
})

test('proposal keeps source immutable, internal names/edges and workspace safeguards', () => {
  const input = fixture(), before = structuredClone(input), result = proposePublicSourceConfig(input)
  assert.deepEqual(input, before)
  assert.deepEqual(result.root.scripts, { build: 'pnpm -r build' })
  assert.equal(result.root.private, true)
  assert.equal(Object.hasOwn(result.root, 'repository'), false)
  assert.equal(Object.hasOwn(result.root, 'main'), false)
  assert.deepEqual(result.workspace, input.workspace)
  assert.deepEqual(result.packages['packages/panel/package.json'], input.packages['packages/panel/package.json'])
  const core = result.packages['packages/core/package.json']
  assert.equal(core.devDependencies['@deepseek-ai/dsh-agent'], '0.1.2-rc.1')
  assert.ok(satisfies('0.1.2-rc.1', core.peerDependencies['@deepseek-ai/dsh-agent']))
  assert.ok(satisfies('0.1.0-rc.5', core.peerDependencies['@deepseek-ai/dsh-agent']))
  assert.ok(!satisfies('0.1.2-rc.2', core.peerDependencies['@deepseek-ai/dsh-agent']))
  assert.equal(result.packages['packages/knowledge-ladybug/package.json'].dependencies['@ladybugdb/wasm-core'], '0.21.1')
  assert.equal(result.releaseApproved, false); assert.equal(result.installed, false); assert.equal(result.built, false)
  assert.equal(result.changes.length, 6)
})

test('unknown or wrongly placed local dependencies and missing/unused versions cannot disappear', () => {
  const mutations = [
    input => { input.officialVersions = {} },
    input => { input.officialVersions['@deepseek-ai/dsh-tools'] = '0.1.2-rc.1' },
    input => { input.officialVersions['@deepseek-ai/dsh-agent'] = '^0.1.2' },
    input => { input.officialVersions['@deepseek-ai/dsh-agent'] = null },
    input => { input.ladybugVersion = null },
    input => { input.packages['packages/core/package.json'].dependencies = input.packages['packages/core/package.json'].devDependencies },
    input => { input.packages['packages/panel/package.json'].devDependencies.other = 'link:../other' },
    input => { input.packages['packages/panel/package.json'].devDependencies.core = 'link:../wrong' },
    input => { input.packages['packages/panel/package.json'].devDependencies.core = 'workspace:../../outside' },
    input => { input.packages['packages/panel/package.json'].dependencies = { '@ladybugdb/wasm-core': '0.21.1' } },
    input => { input.packages['packages/core/package.json'].peerDependencies = {} },
  ]
  for (const mutate of mutations) { const input = fixture(); mutate(input); assert.throws(() => proposePublicSourceConfig(input)) }
})

test('already selected exact registry Ladybug and explicitly reviewed registry overrides are preserved', () => {
  const input = fixture()
  input.packages['packages/knowledge-ladybug/package.json'].dependencies['@ladybugdb/wasm-core'] = '0.21.1'
  input.workspace.overrides = { dompurify: '3.4.16' }
  input.reviewedWorkspaceOverrides = { dompurify: '3.4.16' }
  const before = structuredClone(input), result = proposePublicSourceConfig(input)
  assert.deepEqual(input, before)
  assert.deepEqual(result.workspace.overrides, before.workspace.overrides)
  assert.equal(result.packages['packages/knowledge-ladybug/package.json'].dependencies['@ladybugdb/wasm-core'], '0.21.1')
  assert.ok(!result.changes.some(change => change.path === 'packages/knowledge-ladybug/package.json'))
  for (const mutate of [
    x => { x.reviewedWorkspaceOverrides = {} },
    x => { x.reviewedWorkspaceOverrides.dompurify = '3.4.15' },
    x => { x.workspace.overrides = x.reviewedWorkspaceOverrides = { dompurify: '^3.4.16' } },
    x => { x.workspace.overrides = x.reviewedWorkspaceOverrides = { dompurify: 'file:../private' } },
    x => { x.workspace.overrides = x.reviewedWorkspaceOverrides = { '@deepseek-ai/dsh-agent': '0.1.2-rc.1' } },
    x => { x.workspace.overrides = x.reviewedWorkspaceOverrides = { core: '0.1.0' } },
    x => { x.packages['packages/knowledge-ladybug/package.json'].dependencies['@ladybugdb/wasm-core'] = '^0.21.1' },
  ]) { const bad = structuredClone(before); mutate(bad); assert.throws(() => proposePublicSourceConfig(bad)) }
})

test('reviewed bounded overrides preserve compatibility and cannot bypass package ownership', () => {
  const input = fixture()
  input.workspace.overrides = {
    '@radix-ui/react-popover@^1.1.15': '1.1.23',
    'react@^18.2.0': '18.3.1',
    'clsx@~2.1.0': '2.1.1',
  }
  input.reviewedWorkspaceOverrides = structuredClone(input.workspace.overrides)
  assert.deepEqual(proposePublicSourceConfig(input).workspace.overrides, input.workspace.overrides)
  const missingReview = structuredClone(input)
  delete missingReview.reviewedWorkspaceOverrides['react@^18.2.0']
  assert.throws(() => proposePublicSourceConfig(missingReview), /exact explicit review/)
  for (const overrides of [
    { 'react@^18.2.0': '19.0.0' },
    { 'react@*': '18.3.1' },
    { 'parent>react@^18.2.0': '18.3.1' },
    { '@deepseek-ai/dsh-agent@^0.1.2': '0.1.2' },
    { '@ladybugdb/wasm-core@^0.21.1': '0.21.1' },
    { 'core@^0.1.0': '0.1.0' },
    { 'react@^18.2.0': 'file:../private' },
  ]) {
    const bad = fixture()
    bad.workspace.overrides = bad.reviewedWorkspaceOverrides = overrides
    assert.throws(() => proposePublicSourceConfig(bad))
  }
})

test('reviewed exact parent edges preserve scoped names and reject broader or protected selections', () => {
  const input = fixture()
  input.workspace.overrides = {
    'mermaid@11.17.2>cytoscape': '3.34.2',
    '@scope/parent@1.2.3>@other/child': '4.5.6',
  }
  input.reviewedWorkspaceOverrides = structuredClone(input.workspace.overrides)
  const before = structuredClone(input)
  assert.deepEqual(proposePublicSourceConfig(input).workspace.overrides, before.workspace.overrides)
  assert.deepEqual(input, before)
  const unreviewed = structuredClone(input)
  delete unreviewed.reviewedWorkspaceOverrides['mermaid@11.17.2>cytoscape']
  assert.throws(() => proposePublicSourceConfig(unreviewed), /exact explicit review/)
  for (const selector of [
    'mermaid>cytoscape', 'mermaid@^11.17.2>cytoscape', 'mermaid@~11.17.2>cytoscape',
    'mermaid@*>cytoscape', 'mermaid@11>cytoscape', 'mermaid@v11.17.2>cytoscape',
    'mermaid@file:../private>cytoscape', 'mermaid@11.17.2>cytoscape@^3.34.0',
    'mermaid@11.17.2>cytoscape>other', 'mermaid@11.17.2>*',
    'bad/name@1.0.0>child', 'parent@1.0.0>bad/name',
    '@deepseek-ai/dsh-agent@0.1.2>child', 'parent@1.0.0>@deepseek-ai/dsh-agent',
    '@ladybugdb/wasm-core@0.21.1>child', 'parent@1.0.0>@ladybugdb/wasm-core',
    'core@1.0.0>child', 'parent@1.0.0>panel',
  ]) {
    const bad = fixture()
    bad.workspace.overrides = bad.reviewedWorkspaceOverrides = { [selector]: '3.34.2' }
    assert.throws(() => proposePublicSourceConfig(bad), selector)
  }
  for (const version of ['^3.34.2', 'v3.34.2', 'file:../private', null]) {
    const bad = fixture()
    bad.workspace.overrides = bad.reviewedWorkspaceOverrides = { 'mermaid@11.17.2>cytoscape': version }
    assert.throws(() => proposePublicSourceConfig(bad))
  }
})

test('the reviewed Mermaid edge keeps Cytoscape peer consumers on their compatible version', () => {
  const repo = new URL('../', import.meta.url)
  const workspace = YAML.parse(readFileSync(new URL('pnpm-workspace.yaml', repo), 'utf8'))
  const lock = YAML.parse(readFileSync(new URL('pnpm-lock.yaml', repo), 'utf8'))
  assert.equal(workspace.overrides['mermaid@11.17.2>cytoscape'], '3.34.2')
  assert.ok(!Object.keys(workspace.overrides).some(key => /^cytoscape(?:@|$)/u.test(key)))
  assert.equal(lock.packages['cytoscape-fcose@2.2.0'].peerDependencies.cytoscape, '^3.2.0')
  const fcose = lock.snapshots['cytoscape-fcose@2.2.0(cytoscape@3.33.1)']
  const mermaid = lock.snapshots['mermaid@11.17.2']
  assert.equal(fcose.dependencies.cytoscape, '3.33.1')
  assert.equal(mermaid.dependencies.cytoscape, '3.34.2')
})

test('public Markdown autolinks retain the tested build and original-material identity', () => {
  const repo = new URL('../', import.meta.url)
  const workspace = YAML.parse(readFileSync(new URL('pnpm-workspace.yaml', repo), 'utf8'))
  const lock = YAML.parse(readFileSync(new URL('pnpm-lock.yaml', repo), 'utf8'))
  const baseline = JSON.parse(readFileSync(new URL('release/public-source-baseline.json', repo), 'utf8'))
  const selector = 'mdast-util-gfm-autolink-literal@^2.0.0'
  assert.equal(workspace.overrides[selector], '2.0.1')
  assert.equal(baseline.reviewedWorkspaceOverrides[selector], '2.0.1')
  assert.equal(lock.overrides[selector], '2.0.1')
  assert.ok(satisfies('2.0.1', '^2.0.0'))
  assert.equal(lock.snapshots['mdast-util-gfm@3.1.0'].dependencies['mdast-util-gfm-autolink-literal'], '2.0.1')
  // The same fresh public resolution exposed four additional changes in
  // modules actually bound into the tested Panel/provider browser outputs.
  for (const [selector, version] of Object.entries({
    'hast-util-raw@^9.0.0': '9.2.2',
    'mdast-util-gfm-task-list-item@^2.0.0': '2.0.0',
    'vfile-location@^5.0.0': '5.0.3',
    'vfile-message@^4.0.0': '4.0.3',
  })) {
    assert.equal(workspace.overrides[selector], version)
    assert.equal(baseline.reviewedWorkspaceOverrides[selector], version)
    assert.equal(lock.overrides[selector], version)
    assert.ok(satisfies(version, selector.slice(selector.lastIndexOf('@') + 1)))
  }
})

test('the public build and development lock agree on the HTML parser and Mermaid icon dependency', () => {
  const repo = new URL('../', import.meta.url)
  const lock = YAML.parse(readFileSync(new URL('pnpm-lock.yaml', repo), 'utf8'))
  const { reviewedWorkspaceOverrides: pins } = JSON.parse(readFileSync(new URL('release/public-source-baseline.json', repo), 'utf8'))
  const parser = pins['hast-util-raw@9.2.2>parse5']
  assert.ok(satisfies(parser, '>=8.1.1'))
  assert.deepEqual(Object.keys(lock.packages).filter(name => name.startsWith('parse5@')), ['parse5@' + parser])
  for (const dir of ['packages/panel', 'packages/provider-web-app']) {
    const pkg = JSON.parse(readFileSync(new URL(dir + '/package.json', repo), 'utf8'))
    assert.equal(pkg.dependencies.parse5, parser)
    assert.equal(lock.importers[dir].dependencies.parse5.version, parser)
  }
  for (const [parent, dep] of [['hast-util-raw@9.2.2', 'parse5'], ['parse5@' + parser, 'entities'], ['mermaid@11.17.2', '@iconify/utils']]) {
    const pin = parent + '>' + dep
    assert.equal(lock.snapshots[parent].dependencies[dep], pins[pin])
    assert.equal(lock.overrides[pin], pins[pin])
  }
})

test('reviewed public D3 inputs pin moving parents and preserve coexisting majors', () => {
  const repo = new URL('../', import.meta.url)
  const workspace = YAML.parse(readFileSync(new URL('pnpm-workspace.yaml', repo), 'utf8'))
  const lock = YAML.parse(readFileSync(new URL('pnpm-lock.yaml', repo), 'utf8'))
  const baseline = JSON.parse(readFileSync(new URL('release/public-source-baseline.json', repo), 'utf8'))
  // Child edges alone do not match when a newly resolved parent version changes.
  for (const [name, version] of Object.entries({ d3: '7.9.0', 'd3-contour': '4.0.2', 'd3-geo': '3.1.1',
    'd3-scale': '4.0.2', 'd3-time': '3.1.0', 'float-tooltip': '1.7.5',
    'markdown-table': '3.0.4', 'mdast-util-gfm-table': '2.0.0' })) {
    assert.equal(workspace.overrides[name], version, name)
  }
  // Original incoming ranges from these selected upstream package manifests.
  const parents = {
    'd3@7.9.0': '3',
    'd3-contour@4.0.2': '^3.2.0',
    'd3-geo@3.1.1': '2.5.0 - 3',
    'd3-scale@4.0.2': '2.10.0 - 3',
    'd3-time@3.1.0': '2 - 3',
    'force-graph@1.49.4': '1 - 3',
    'three-forcegraph@1.43.4': '1 - 3',
    'victory-vendor@37.3.6': '^3.1.6',
  }
  for (const [parent, range] of Object.entries(parents)) {
    assert.ok(satisfies('3.2.4', range), parent)
    const selector = subset(range, '^3.0.0') ? 'd3-array@^3.0.0' : `${parent}>d3-array`
    assert.equal(workspace.overrides[selector], '3.2.4', parent)
    const snapshot = Object.entries(lock.snapshots).find(([key]) => key === parent || key.startsWith(parent + '('))?.[1]
    assert.equal(snapshot?.dependencies['d3-array'], '3.2.4', parent)
  }
  assert.deepEqual(lock.overrides, workspace.overrides)
  assert.deepEqual(baseline.reviewedWorkspaceOverrides, workspace.overrides)
  const coexisting = {
    'd3-array': ['2.12.1', '3.2.4'], 'd3-path': ['1.0.9', '3.1.0'], 'd3-shape': ['1.3.7', '3.2.0'],
    'd3-dispatch': ['1.0.6', '3.0.1'], 'd3-drag': ['1.2.5', '3.0.0'],
    'd3-selection': ['1.4.2', '3.0.0'], 'd3-timer': ['1.0.10', '3.0.1'],
  }
  for (const [name, [legacy, current]] of Object.entries(coexisting)) {
    assert.equal(workspace.overrides[name], undefined, name)
    assert.equal(workspace.overrides[`${name}@^3.0.0`], current, name)
    assert.ok(!satisfies(legacy, '^3.0.0'), name)
    assert.ok(lock.packages[`${name}@${legacy}`], name)
    assert.ok(lock.packages[`${name}@${current}`], name)
  }
  assert.equal(workspace.overrides['d3-sankey@0.12.3>d3-array'], undefined)
  assert.equal(lock.snapshots['d3-sankey@0.12.3'].dependencies['d3-array'], '2.12.1')
  assert.ok(satisfies('2.12.1', '1 - 2'))
  assert.ok(!satisfies('3.2.4', '1 - 2'))
  const materials = JSON.parse(readFileSync(new URL('release/dsh-distribution-materials.json', repo), 'utf8'))
  for (const name of ['dsh-design-panel', 'dsh-design-provider-web-app']) {
    assert.deepEqual(materials.packages[name].components.filter(component => component.name === 'd3-array')
      .map(component => component.version).sort(), ['2.12.1', '3.2.4'])
  }
})

test('reviewed Flow script dependencies retain their own major beside the BPMN editor', () => {
  const repo = new URL('../', import.meta.url)
  const workspace = YAML.parse(readFileSync(new URL('pnpm-workspace.yaml', repo), 'utf8'))
  const lock = YAML.parse(readFileSync(new URL('pnpm-lock.yaml', repo), 'utf8'))
  const baseline = JSON.parse(readFileSync(new URL('release/public-source-baseline.json', repo), 'utf8'))
  for (const [name, range, version] of [
    ['bpmn-moddle', '^9.0.1', '9.0.4'], ['min-dash', '^4.0.0', '4.2.3'],
    ['moddle-xml', '^11.0.0', '11.0.0'],
    ['saxen', '^10.0.0', '10.0.0'], ['elkjs', '^0.10.0', '0.10.2'],
  ]) {
    assert.equal(workspace.overrides[`${name}@${range}`], version, name)
    assert.equal(workspace.overrides[name], undefined, name)
    assert.ok(satisfies(version, range), name)
    assert.ok(lock.packages[`${name}@${version}`], name)
  }
  // A generic Moddle 7 override intersects both XML majors' broad peer ranges.
  // Pin BPMN 9's ordinary dependency while preserving the upstream XML peers.
  assert.equal(workspace.overrides['moddle'], undefined)
  assert.equal(workspace.overrides['moddle@^7.0.0'], undefined)
  assert.equal(workspace.overrides['bpmn-moddle@9.0.4>moddle'], '7.2.0')
  assert.ok(lock.packages['moddle@7.2.0'])
  assert.equal(lock.snapshots['bpmn-moddle@9.0.4'].dependencies.moddle, '7.2.0')
  assert.equal(workspace.overrides['moddle-xml@11.0.0>moddle'], undefined)
  assert.equal(lock.packages['moddle-xml@11.0.0'].peerDependencies.moddle, '>= 6.2.0')
  assert.equal(lock.packages['moddle-xml@12.1.0'].peerDependencies.moddle, '>= 6.2.0')
  assert.equal(lock.snapshots['moddle-xml@11.0.0(moddle@7.2.0)'].dependencies.moddle, '7.2.0')
  assert.equal(lock.snapshots['bpmn-js@18.24.0'].dependencies['bpmn-moddle'], '10.1.0')
  assert.equal(lock.snapshots['bpmn-moddle@10.1.0'].dependencies.moddle, '8.2.1')
  assert.equal(lock.snapshots['bpmn-moddle@10.1.0'].dependencies['min-dash'], '5.1.0')
  assert.equal(lock.snapshots['moddle-xml@12.1.0(moddle@8.2.1)'].dependencies.moddle, '8.2.1')
  assert.equal(lock.snapshots['moddle-xml@12.1.0(moddle@8.2.1)'].dependencies.saxen, '11.1.1')
  assert.deepEqual(lock.overrides, workspace.overrides)
  assert.deepEqual(baseline.reviewedWorkspaceOverrides, workspace.overrides)
})

test('development scripts, ambiguous root/workspace policies and invalid identities fail explicitly', () => {
  const mutations = [
    input => { input.rootScripts = ['dogfood'] },
    input => { input.rootScripts = ['build', 'build'] },
    input => { input.rootScripts = ['missing'] },
    input => { input.root.scripts.build = 'pnpm --dir deepseek-harness build' },
    input => { input.root.devDependencies.foo = 'link:../foo' },
    input => { input.workspace.autoInstallPeers = false },
    input => { input.workspace.strictPeerDependencies = false },
    input => { input.workspace.overrides = { foo: '1.0.0' } },
    input => { input.root.pnpm = {} },
    input => { input.workspace.packages.push('deepseek-harness/**') },
    input => { input.workspace.peerDependencyRules = { ignoreMissing: ['*'] } },
    input => { input.packages['packages/core/package.json'].pnpm = { overrides: {} } },
    input => { input.packages['packages/panel/package.json'].name = 'core' },
    input => { input.packages['../outside/package.json'] = { name: 'outside' } },
  ]
  for (const mutate of mutations) { const input = fixture(); mutate(input); assert.throws(() => proposePublicSourceConfig(input)) }
})

test('current source inventory proposes official edges, not dogfood or host source distribution', () => {
  const repo = new URL('../', import.meta.url), packages = {}
  for (const name of readdirSync(new URL('packages/', repo))) {
    const path = `packages/${name}/package.json`
    try { packages[path] = JSON.parse(readFileSync(new URL(path, repo), 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  const root = JSON.parse(readFileSync(new URL('package.json', repo), 'utf8'))
  const workspace = YAML.parse(readFileSync(new URL('pnpm-workspace.yaml', repo), 'utf8'))
  const baseline = JSON.parse(readFileSync(new URL('release/public-source-baseline.json', repo), 'utf8'))
  const { officialVersions, ladybugVersion, rootScripts, reviewedWorkspaceOverrides } = baseline
  const result = proposePublicSourceConfig({ root, workspace, packages, officialVersions, ladybugVersion, rootScripts, reviewedWorkspaceOverrides })
  assert.equal(Object.keys(officialVersions).length, 31)
  const projectedCore = result.packages['packages/core/package.json']
  const scopeVersion = officialVersions['@deepseek-ai/dsh-scope']
  assert.ok(satisfies(scopeVersion, projectedCore.peerDependencies['@deepseek-ai/dsh-scope']))
  assert.equal(projectedCore.devDependencies['@deepseek-ai/dsh-scope'], scopeVersion)
  assert.equal(officialVersions['@deepseek-ai/dsh-subprocess-local'], '0.2.0-rc.2')
  assert.equal(projectedCore.devDependencies['@deepseek-ai/dsh-subprocess-local'], '0.2.0-rc.2')
  const projectedStudio = result.packages['packages/studio-dsh/package.json']
  for (const name of ['@deepseek-ai/dsh-home-paths', '@deepseek-ai/dsh-session-query']) {
    assert.equal(officialVersions[name], '0.2.0-rc.2')
    assert.equal(projectedStudio.devDependencies[name], '0.2.0-rc.2')
  }
  assert.ok(!JSON.stringify(result.packages).includes('deepseek-harness'))
  assert.deepEqual(result.workspace.allowBuilds, workspace.allowBuilds)
  assert.equal(result.workspace.overrides.undici,
    packages['packages/knowledge-ladybug/package.json'].dependencies.undici,
    'Public source must retain the reviewed undici security version for transitive consumers')
  const missingSecurityOverride = { ...reviewedWorkspaceOverrides }
  delete missingSecurityOverride.undici
  assert.throws(() => proposePublicSourceConfig({ root, workspace, packages, officialVersions,
    ladybugVersion, rootScripts, reviewedWorkspaceOverrides: missingSecurityOverride }),
  /Workspace overrides require exact explicit review/)
  assert.equal(result.lockAction, 'regenerate-in-isolated-source-candidate')
  assert.equal(projectedCore.devDependencies['@deepseek-ai/dsh-agent'], officialVersions['@deepseek-ai/dsh-agent'])
  const selection = JSON.parse(readFileSync(new URL('release/public-source-test-selection.json', repo), 'utf8'))
  const selected = proposePublicSourceConfig({ root, workspace, packages, officialVersions, ladybugVersion,
    rootScripts, rootScriptFileExclusions: selection.rootScriptFileExclusions, reviewedWorkspaceOverrides })
  const beforeTests = root.scripts['test:public-contracts'].split(/\s+/u).slice(2)
  const afterTests = selected.root.scripts['test:public-contracts'].split(/\s+/u).slice(2)
  assert.deepEqual(afterTests, beforeTests.filter(file => file !== 'scripts/public-env-template.test.mjs'))
  assert.equal(beforeTests.length - afterTests.length, 1)
  assert.equal(selected.root.scripts.build, root.scripts.build)
  assert.equal(selected.root.scripts['test:canvas-worker-adapter'],
    'node --import tsx --test scripts/pica-static-worker-adapter.test.mjs',
    'The TS build adapter has its own explicit gate, preserving the flat public-contract file list')
})
