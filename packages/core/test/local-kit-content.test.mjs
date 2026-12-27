import test from 'node:test'
import assert from 'node:assert/strict'
import { contentCaptureRevision, localKitFreshness } from '../src/local-kit-content.ts'

const bytes = (text) => Buffer.from(text, 'utf8').toString('base64')
const identity = (name, version, revision, definitionHash = `definition-${revision}`) => ({ name, version, revision, definitionHash })
const baseline = (snapshot, extra) => ({ origin: 'installed', capturedAt: '2026-11-25T00:00:00.000Z', snapshot, ...extra })
const kit = identity('web_app', '1.2', 'kit-a')
const alpha = { ...identity('alpha', '1.0', 'alpha-a'), sourceId: 'companion:explicit-kit' }
const beta = { ...identity('beta', '2.0', 'beta-a'), sourceId: 'companion:explicit-kit' }
const available = ({ alphaRevision = 'alpha-a', betaRevision = 'beta-a' } = {}) => ({
  kit, bundles: [{ ...alpha, revision: alphaRevision }, { ...beta, revision: betaRevision }],
})

test('captured source revision is order-independent and covers paths and exact bytes', () => {
  const left = [{ path: 'b/skill.yaml', base64: bytes('b') }, { path: 'a/SKILL.md', base64: bytes('a') }]
  const right = [{ path: 'a/SKILL.md', base64: bytes('a') }, { path: 'b/skill.yaml', base64: bytes('b') }]
  assert.equal(contentCaptureRevision(left), contentCaptureRevision(right))
  assert.notEqual(contentCaptureRevision(left), contentCaptureRevision([left[0], { ...left[1], base64: bytes('A') }]))
  assert.notEqual(contentCaptureRevision(left), contentCaptureRevision([{ ...left[0], path: 'b/renamed.yaml' }, left[1]]))
  assert.throws(() => contentCaptureRevision([left[0], left[0]]), /duplicate/)
})

test('local freshness is unverified without a readable baseline and never invents an update', () => {
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-1' }).state, 'unverified')
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: { origin: 'installed' }, available: available() }).state, 'unverified')
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: baseline('snapshot-1', { kit }), available: undefined }).state, 'unverified')
})

test('local freshness reports local saves before any installed update', () => {
  const status = localKitFreshness({ baseSnapshot: 'snapshot-2', baseline: baseline('snapshot-1', { kit, bundles: [alpha, beta] }), available: available({ betaRevision: 'beta-b' }) })
  assert.deepEqual(status, { state: 'diverged', changedBundles: [] })
})

test('local freshness separates missing installed content from changed content', () => {
  const baselineValue = baseline('snapshot-1', { kit, bundles: [alpha, beta] })
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: baselineValue, available: null }).state, 'orphaned')
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: baselineValue, available: available() }).state, 'fresh')
  const bundleUpdate = localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: baselineValue, available: available({ alphaRevision: 'alpha-b' }) })
  assert.equal(bundleUpdate.state, 'update-available')
  assert.deepEqual(bundleUpdate.changedBundles, ['alpha'])
  const kitUpdate = localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: baselineValue, available: { ...available(), kit: { ...kit, revision: 'kit-b' } } })
  assert.equal(kitUpdate.state, 'update-available')
  assert.deepEqual(kitUpdate.changedBundles, [])
  const added = localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: baselineValue, available: { ...available(), bundles: [alpha, beta, { ...kit, name: 'gamma', revision: 'gamma-a' }] } })
  assert.equal(added.state, 'update-available')
  assert.deepEqual(added.changedBundles, ['gamma'])
})

test('local freshness compares exact Bundle working copies by captured identity', () => {
  const recorded = baseline('snapshot-1', { bundle: alpha })
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: recorded, available: { bundle: alpha } }).state, 'fresh')
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-1', baseline: recorded, available: { bundle: { ...alpha, revision: 'alpha-b' } } }).state, 'update-available')
  assert.equal(localKitFreshness({ baseSnapshot: 'snapshot-2', baseline: recorded, available: { bundle: alpha } }).state, 'diverged')
})
