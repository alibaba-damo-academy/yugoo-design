import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
const { register } = await import('tsx/esm/api'); register()
const { computeAdvisoryReviewFeedback, changedAdvisoryItems } = await import('../src/advisory-review-feedback.ts')
const { currentAdvisoryEntries, currentAdvisorySelection } = await import('../src/advisory-inbox-policy.ts')
// The real native Git worker is a built package entry, not a TS source worker.
const { GitVersioning, nodeDesignProjectSpawn } = await import('../lib/index.js')

const now = 1_000_000, auto = { mode: 'auto', autoMergeWindowMs: 30_000 }
function entry(id, { profile = `design.${id}/v1`, status = 'pending', items = 1,
  at = now - 1000, attention = 'human-review' } = {}) {
  return { advisory: { schemaVersion: 1, id, profile, resultRef: `result:${id}`,
    inputs: [], kind: 'reminder', attention, summary: 'Verify saved evidence',
    items: Array.from({ length: items }, (_, index) => ({ id: `item-${index}`, title: 'Finding', detail: 'Source evidence', references: ['design_files/facts.json'] })),
    acceptanceInstruction: 'Review the finding', blocksConversation: false, authorizesDesignWrite: false },
  status, ...(status === 'accepted' ? { executionStatus: 'completed' } : {}), publishedAt: at, publishedRevision: 1 }
}
const feedback = (entries = [], overrides = {}) => computeAdvisoryReviewFeedback({ entries, changedItemIds: new Set(),
  now, policy: auto, ...overrides })

test('uncapped extraction preserves latest-per-profile/version, status, attention, order and original references', () => {
  const old = entry('old', { profile: 'design.grounding/v1' })
  const deferred = entry('later-rejected', { profile: 'design.alignment/v1', status: 'deferred' })
  const latest = entry('latest', { profile: 'design.grounding/v2' })
  const nonHuman = entry('agent-only', { profile: 'design.grounding/v3', attention: 'agent' })
  const rejected = entry('rejected', { profile: 'design.alignment/v2', status: 'rejected' })
  const pending = entry('pending'), last = entry('deferred', { status: 'deferred' })
  const entries = [old, deferred, latest, nonHuman, rejected, pending, last], before = structuredClone(entries)
  const selected = currentAdvisorySelection(entries)
  assert.deepEqual(selected.map(e => e.advisory.id), ['latest', 'pending', 'deferred'])
  assert.strictEqual(selected[0], latest)
  assert.deepEqual(currentAdvisoryEntries(entries, 2), [pending, last])
  assert.deepEqual(currentAdvisoryEntries(entries), selected)
  assert.deepEqual(entries, before)
})

test('original presentation cap/default/errors stay unchanged while feedback sees more than the cap', () => {
  const entries = Array.from({ length: 12 }, (_, index) => entry(`advice-${index}`))
  assert.deepEqual(currentAdvisoryEntries(entries), entries.slice(-5))
  assert.deepEqual(currentAdvisoryEntries(entries, 10), entries.slice(-10))
  for (const limit of [0, 11, NaN, 1.5, '5']) assert.throws(() => currentAdvisoryEntries(entries, limit))
  assert.equal(currentAdvisorySelection(entries).length, 12)
  const result = feedback(entries, { maxSuggestions: 2 })
  assert.equal(result.counts.pendingEntries, 12)
  assert.equal(result.counts.pendingItems, 12)
  assert.equal(result.reason, 'backlog'); assert.equal(result.waitForChange, true)
})

test('pending pressure excludes proven changed items and superseded/handled advice; deferred stays separate', () => {
  const entries = [entry('superseded', { profile: 'design.same/v1', items: 100, at: now - 120_000 }),
    entry('handled', { profile: 'design.same/v2', status: 'accepted', at: now - 120_000 }),
    entry('current', { items: 2, at: now - 120_000 }),
    entry('older-valid', { profile: 'design.related/v1', items: 5, at: now - 120_000 }),
    entry('stale', { profile: 'design.related/v2', items: 50, at: now - 120_000 }),
    entry('deferred', { status: 'deferred', items: 3, at: now - 120_000 })]
  const result = feedback(entries, { changedItemIds: new Set(Array.from({length:50},(_,i)=>`stale/item-${i}`)) })
  assert.deepEqual(result.counts, { pendingEntries: 1, pendingItems: 2, deferredEntries: 1, deferredItems: 3, acceptedEntries: 0, acceptedItems: 0,
    recentPublishedEntries: 0, recentPublishedItems: 0, unknownPublishedEntries: 0 })
  assert.equal(result.reason, 'ready')
})

test('recent output uses actual publication identity/time, including handled history, not current-card count', () => {
  const a = entry('a', { status: 'deferred', items: 3, at: now - 2000 })
  const b = entry('b', { status: 'rejected', items: 2, at: now - 1000 })
  const entries = [a, structuredClone(a), b, entry('expired', { items: 20, at: now - 40_000 }),
    entry('silent', { attention: 'agent', items: 100, at: now })]
  const result = feedback(entries, { changedItemIds: new Set([...Array.from({length:20},(_,i)=>`expired/item-${i}`), 'b/item-0', 'b/item-1']) })
  assert.equal(result.counts.recentPublishedEntries, 2)
  assert.equal(result.counts.recentPublishedItems, 5)
  assert.equal(result.counts.pendingItems, 0)
  assert.equal(result.notBefore, now - 1000 + 30_000)
})

test('full unhandled workload stays held after every deadline and repeated reads', () => {
  const entries = ['grounding', 'reflection', 'alignment'].map(profile => entry(profile, { items: 2, at: 1000 }))
  for (const now of [11000, 121000, 10_000_000]) {
    const result = feedback(entries, { now })
    assert.equal(result.reason, 'backlog'); assert.equal(result.waitForChange, true)
    assert.equal(result.counts.pendingItems, 6); assert.equal(result.notBefore, undefined)
  }
  const handled = entries.map(e => ({ ...e, status: 'accepted', executionStatus: 'completed' }))
  assert.equal(feedback(handled, { now: 121000 }).reason, 'ready')
  assert.equal(feedback(entries, { now: 121000, manual: true }).reason, 'manual')
  const deferred = entries.map(e => ({ ...e, status: 'deferred' }))
  assert.equal(feedback(deferred, { now: 121000 }).reason, 'ready')
  assert.equal(feedback(entries, { now: 121000, changedItemIds: new Set(['grounding/item-0','grounding/item-1']) }).reason, 'ready')
})

test('below-capacity cooldown remains anchored, while a stale global revision is not a disposition', () => {
  const entries = [entry('pending', { items: 2 })]
  const first = feedback(entries), later = feedback(entries, { now: now + 10000 })
  assert.equal(first.reason, 'cooldown'); assert.equal(later.notBefore, first.notBefore)
  assert.equal(feedback(entries, { now: first.notBefore }).reason, 'ready')
  assert.equal(feedback([entry('old', { items: 6 })], { staleIds: new Set(['old']) }).reason, 'backlog')
})

test('acceptance transfers workload instead of releasing a pre-repair target', () => {
  const entries = ['grounding', 'reflection', 'alignment'].map(profile => entry(profile, { items: 2, at: 1000 }))
  const accepted = { ...entries[0], advisory: { ...entries[0].advisory, schemaVersion: 2,
    actionSpec: { kind: 'review-choice', profile: 'grounding', entityRefs: [] } },
    acceptanceReceiptId: 'accept-grounding', status: 'accepted', executionStatus: 'not-applicable' }
  const input = [accepted, ...entries.slice(1)]
  for (const executionStatus of ['ready','running','failed','needs-user-input','not-applicable',undefined]) {
    const result = feedback([{ ...accepted, executionStatus }, ...entries.slice(1)], { now: 121000 })
    assert.equal(result.reason, 'backlog'); assert.equal(result.counts.pendingItems, 4)
    assert.equal(result.counts.acceptedItems, 2); assert.equal(result.waitForChange, true)
  }
  assert.equal(feedback(input, { now: 121000, manual: true }).reason, 'manual')
  for (const done of [{ ...accepted, executionStatus: 'completed' }, { ...accepted, selection: { kind: 'no-action' } }]) {
    assert.equal(feedback([done,...entries.slice(1)], { now: 121000 }).reason, 'ready')
  }
  const revised = feedback(input, { now: 121000, changedItemIds: new Set(['grounding/item-0']) })
  assert.equal(revised.reason, 'backlog'); assert.equal(revised.counts.acceptedItems, 1)
  assert.equal(feedback(input, { now: 121000,
    changedItemIds: new Set(['grounding/item-0','grounding/item-1']) }).reason, 'ready')
  assert.deepEqual(currentAdvisorySelection(input).map(e=>e.advisory.id), ['reflection','alignment'], 'inbox visibility is unchanged')
})

test('opaque historical acceptance and non-executable contracts do not invent an unfinishable gate', () => {
  const pending = ['reflection','alignment'].map(profile => entry(profile, { items: 2, at: 1000 }))
  const old = entry('grounding', { status: 'accepted', items: 2, at: 1000 })
  delete old.executionStatus
  for (const status of ['accepted','queued','running','failed','needs-user-input']) {
    const result = feedback([{ ...old, status }, ...pending], { now: 121000 })
    assert.equal(result.reason, 'ready'); assert.equal(result.counts.acceptedItems, 0)
    assert.equal(result.unknown, true)
  }
  for (const actionSpec of [{kind:'none'}, {kind:'bundle-revisions',targets:[]}]) {
    const result = feedback([{ ...old, advisory:{ ...old.advisory,schemaVersion:2,actionSpec },
      acceptanceReceiptId:'empty-acceptance',actionReceipts:[],executionStatus:'not-applicable' }, ...pending], {now:121000})
    assert.equal(result.reason,'ready'); assert.equal(result.unknown,true)
  }
  const executable = { ...old, advisory:{...old.advisory,schemaVersion:2,actionSpec:{kind:'bundle-revisions'}},
    acceptanceReceiptId:'real-acceptance',actionReceipts:[{receiptId:'real-action',state:'ready'}],executionStatus:'ready' }
  assert.equal(feedback([executable,...pending],{now:121000}).reason,'backlog')
})

test('empty history imposes no invented cooldown', () => {
  const result = feedback()
  assert.equal(result.reason, 'ready'); assert.equal(result.unknown, false)
  assert.equal(result.notBefore, undefined); assert.equal(result.waitForChange, false)
})

test('zero pending and zero recently published items do not impose a minimum cooldown', () => {
  for (const status of ['accepted', 'rejected', 'deferred', 'completed']) {
    const result = feedback([entry(`empty-${status}`, { status, items: 0, at: now })])
    assert.equal(result.counts.pendingItems, 0)
    assert.equal(result.counts.recentPublishedItems, 0)
    assert.equal(result.reason, 'ready')
    assert.equal(result.notBefore, undefined)
  }
  const result = feedback([entry('old-handled', { status: 'accepted', items: 20, at: now - 30_001 }),
    entry('recent-empty', { status: 'deferred', items: 0, at: now })])
  assert.equal(result.reason, 'ready', 'old handled findings are not current pressure')
  assert.equal(result.notBefore, undefined)
})

test('missing, invalid and future publication times are unknown and cannot manufacture a deadline', () => {
  const entries = [undefined, NaN, Infinity, -1, now + 1].map((at, index) => entry(`unknown-${index}`, { items: 20, at }))
  // The fixture's omitted-field default is convenient elsewhere, but this one is truly legacy.
  delete entries[0].publishedAt
  const result = feedback(entries)
  assert.equal(result.counts.pendingItems, 100)
  assert.equal(result.counts.unknownPublishedEntries, 5)
  assert.equal(result.counts.recentPublishedItems, 0)
  assert.equal(result.unknown, true); assert.equal(result.reason, 'backlog')
  assert.equal(result.notBefore, undefined)
})

test('one known timestamp anchors mixed history and a real zero epoch is not treated as missing', () => {
  const missing = entry('missing'); delete missing.publishedAt
  const result = feedback([missing, entry('known', { items: 2 })])
  assert.equal(result.counts.unknownPublishedEntries, 1)
  assert.equal(result.notBefore, now - 1000 + 30_000)
  const zero = feedback([entry('epoch', { at: 0 })])
  assert.equal(zero.unknown, false); assert.equal(zero.notBefore, 30_000)
})

test('zero intervals use the 30s pressure window without turning it into a new mandatory cooldown', () => {
  const entries = [entry('large', { items: 100 }), entry('expired', { at: now - 30_001 })]
  for (const policy of [{ mode: 'every-publication', autoMergeWindowMs: 30_000 }, { mode: 'auto', autoMergeWindowMs: 0 }]) {
    const result = feedback(entries, { policy, maxSuggestions: 1 })
    assert.equal(result.counts.recentPublishedItems, 100)
    assert.equal(result.notBefore, now - 1000)
    assert.equal(result.reason, 'ready')
  }
})

test('continuous mode uses its actual interval and the existing 10 minute absent-field default', () => {
  const entries = [entry('current')]
  for (const [continuousIntervalMs, expected] of [[120_000, 120_000], [undefined, 600_000]]) {
    const policy = { mode: 'continuous', autoMergeWindowMs: 30_000, ...(continuousIntervalMs ? { continuousIntervalMs } : {}) }
    assert.equal(feedback(entries, { policy }).notBefore, now - 1000 + expected)
  }
})

test('manual intent bypasses automatic cooldown/off/waiting while leaving observations available', () => {
  const entries = [entry('current', { items: 20 })]
  for (const policy of [auto, { ...auto, mode: 'off' }]) {
    const result = feedback(entries, { policy, foregroundWaiting: true, manual: true })
    assert.equal(result.reason, 'manual'); assert.equal(result.waitForChange, false)
    assert.equal(result.notBefore, undefined); assert.equal(result.counts.pendingItems, 20)
  }
})

test('only a proven current wait requests event recovery; normal running and unknown are not blockers', () => {
  const result = feedback([], { foregroundWaiting: true })
  assert.equal(result.reason, 'foreground-waiting'); assert.equal(result.waitForChange, true)
  assert.equal(result.notBefore, undefined)
  for (const foregroundWaiting of [false, undefined, 'running', 'unknown']) {
    assert.equal(feedback([], { foregroundWaiting }).waitForChange, false)
  }
  assert.equal(feedback([], { foregroundWaiting: false }).reason, 'ready')
  const off = feedback([], { policy: { ...auto, mode: 'off' } })
  assert.equal(off.reason, 'policy-off'); assert.equal(off.waitForChange, true)
})

test('user capacity scales delay without capping observed pending or recent output', () => {
  const entries = [entry('current', { items: 5 })]
  const small = feedback(entries, { maxSuggestions: 5 }), large = feedback(entries, { maxSuggestions: 10 })
  assert.deepEqual(small.counts, large.counts)
  assert.equal(small.reason, 'backlog'); assert.equal(small.waitForChange, true)
  assert.equal(large.notBefore, now - 1000 + 30_000)
})

test('deferring pressure is a disposition change, not another publication or an instruction to repeat it', () => {
  const pending = entry('current', { items: 15 }), deferred = { ...pending, status: 'deferred' }
  const before = feedback([pending]), after = feedback([deferred])
  assert.equal(before.counts.pendingItems, 15); assert.equal(after.counts.pendingItems, 0)
  assert.equal(after.counts.deferredItems, 15)
  assert.equal(after.counts.recentPublishedItems, before.counts.recentPublishedItems)
  assert.equal(before.reason, 'backlog'); assert.equal(after.reason, 'cooldown'); assert.equal(after.waitForChange, false)
})

test('an actual timestamp in an identical retained ID fills unknown metadata without double-counting output', () => {
  const unknown = entry('same', { items: 2 }); delete unknown.publishedAt
  const result = feedback([unknown, entry('same', { items: 2 })])
  assert.equal(result.counts.recentPublishedEntries, 1)
  assert.equal(result.counts.recentPublishedItems, 2)
  assert.equal(result.counts.unknownPublishedEntries, 0)
})

test('calculation is repeatable and leaves entries, policy, changed-item IDs and timers untouched', t => {
  t.mock.method(globalThis, 'setTimeout', () => assert.fail('feedback must not create a timer'))
  t.mock.method(globalThis, 'clearTimeout', () => assert.fail('feedback must not cancel a timer'))
  const entries = Object.freeze([entry('current')]), policy = Object.freeze({ ...auto }), changedItemIds = new Set(['unrelated'])
  const before = structuredClone({ entries, policy, changedItemIds }), input = { entries, policy, changedItemIds, now }
  const first = computeAdvisoryReviewFeedback(input), second = computeAdvisoryReviewFeedback(input)
  assert.deepEqual(first, second)
  assert.deepEqual({ entries, policy, changedItemIds }, before)
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.counts))
})

test('published source comparison ignores audit/format/unrelated edits and releases only the cited changed item', async t => {
  const root = await mkdtemp(join(tmpdir(), 'gra-pressure-source-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'design_files'))
  const run = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  run('init', '--quiet'); run('config', 'user.email', 'test@local'); run('config', 'user.name', 'Test')
  const save = async (value, empty = false) => {
    await writeFile(join(root, 'design_files/facts.json'), typeof value === 'string' ? value : JSON.stringify(value))
    run('add', 'design_files'); run('commit', '--quiet', ...(empty ? ['--allow-empty'] : []), '-m', 'Published')
    return run('rev-parse', 'HEAD')
  }
  const initial = { rules: { one: { decision: 'needs approval' }, two: { decision: 'other' } }, records: [{ decision: 'original' }] }
  await writeFile(join(root, 'design_files/large.json'), JSON.stringify({text:'x'.repeat(1_048_576)}))
  await writeFile(join(root, 'design_files/source notes.json'), '{"fact":1}')
  await writeFile(join(root, 'design_files/broken.json'), '{"fact":1}')
  const before = await save(initial)
  const advice = entry('mixed', { items: 2 })
  advice.advisory.items[0].references = ['design_files/facts.json#/rules/one']
  advice.advisory.items[1].references = ['design_files/facts.json#/rules/two']
  const wholeFile = entry('file')
  const positional = entry('positional')
  positional.advisory.items[0].references = ['design_files/facts.json#/records/0']
  const git = new GitVersioning(nodeDesignProjectSpawn, root)
  const check = checkpoint => changedAdvisoryItems({ entries: [advice, wholeFile, positional],
    currentCheckpoint: checkpoint, checkpoint: () => before, git })
  assert.deepEqual([...await check(await save(initial, true))], [], 'audit commit is not a source change')
  assert.deepEqual([...await check(await save(JSON.stringify(initial, null, 2)))], [], 'formatting is not a fact change')
  const unrelated = structuredClone(initial); unrelated.extra = 'not cited by either item'
  assert.deepEqual([...await check(await save(unrelated))], ['file/item-0'], 'whole-file references have file-level scope only')
  const changed = structuredClone(unrelated); changed.rules.one.decision = 'self approval'
  changed.records[0].decision = 'changed positional value'
  await writeFile(join(root, 'design_files/large.json'), JSON.stringify({text:'y'.repeat(1_048_576)}))
  await writeFile(join(root, 'design_files/source notes.json'), '{"fact":2}')
  await writeFile(join(root, 'design_files/broken.json'), '{')
  assert.deepEqual([...await check(await save(changed))], ['mixed/item-0', 'file/item-0'])
  assert.deepEqual([...await check('f'.repeat(40))], [], 'an unavailable current commit is not source deletion')
  const oversized = entry('oversized'); oversized.advisory.items[0].references = ['design_files/large.json']
  const broken = entry('broken'); broken.advisory.items[0].references = ['design_files/broken.json']
  const spaced = entry('spaced'); spaced.advisory.items[0].references = ['design_files/source notes.json']
  const malformed = entry('bad-pointer')
  malformed.advisory.items[0].references = ['design_files/facts.json#/rules/~bad']
  assert.deepEqual([...await changedAdvisoryItems({ entries: [malformed, oversized, broken, spaced, advice], currentCheckpoint: run('rev-parse','HEAD'),
    checkpoint: () => before, git })], ['spaced/item-0', 'mixed/item-0'], 'a bad reference does not discard a valid changed item')
  assert.deepEqual([...await changedAdvisoryItems({ entries: [advice], currentCheckpoint: before,
    checkpoint: () => undefined, git })], [], 'unknown provenance is not proof of relevance')
})


test('non-workload legacy, no-action and completed entries cannot consume current-source comparison budget',async()=>{
  const old=entry('old',{status:'accepted',items:4,at:1000})
  for(const item of old.advisory.items)item.references=['design_files/obsolete.json']
  const v2={...old,advisory:{...old.advisory,schemaVersion:2,actionSpec:{kind:'review-choice'}},acceptanceReceiptId:'accepted'}
  const pending=entry('pending',{items:5,at:1000})
  const entries=[old,{...v2,advisory:{...v2.advisory,id:'no-action',profile:'design.no-action/v2'},selection:{kind:'no-action'}},
    {...v2,advisory:{...v2.advisory,id:'completed',profile:'design.completed/v2'},executionStatus:'completed'},pending]
  const touched=[]
  const changed=await changedAdvisoryItems({entries,currentCheckpoint:'b'.repeat(40),checkpoint:()=> 'a'.repeat(40),git:{
    blobOidAt:async(commit,path)=>{touched.push(path);assert.equal(path,'design_files/facts.json');return commit},
    readBytesAt:async(commit,path)=>{assert.equal(path,'design_files/facts.json');return Buffer.from(JSON.stringify({value:commit}))},
    commitMessageAt:async()=> 'Saved source',
  }})
  assert.equal(changed.size,5);assert.equal(touched.length,2,'only the actual workload source is compared')
  assert.equal(feedback(entries,{now:121000,changedItemIds:changed}).reason,'ready')
})
