import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const { computeAdvisoryReviewFeedback } = await import('../src/advisory-review-feedback.ts')
const { currentAdvisoryEntries } = await import('../src/advisory-inbox-policy.ts')
const now = 1_000_000, auto = { mode: 'auto', autoMergeWindowMs: 30_000 }
const entry = (id, n = 1, status = 'pending', at = now - 1000) => ({
  status, publishedAt: at, advisory: { id, profile: `design.${id}/v1`, attention: 'human-review',
    items: Array.from({ length: n }, (_, i) => ({ id: `item-${i}` })) } })
const feedback = (entries = [], extra = {}) => computeAdvisoryReviewFeedback({ entries, now, policy: auto, ...extra })

test('default count curve is strictly increasing and accelerates towards capacity', () => {
  const intervals = Array.from({ length: 5 }, (_, n) => feedback([entry('one', n)]).intervalMs)
  assert.deepEqual(intervals, [30000, 46875, 83334, 187500, 750000])
  for (let i = 1; i < intervals.length; i++) assert.ok(intervals[i] > intervals[i - 1])
  for (let i = 2; i < intervals.length; i++) assert.ok(intervals[i] - intervals[i - 1] > intervals[i - 1] - intervals[i - 2])
  assert.equal(feedback([entry('full', 5)]).reason, 'backlog')
  assert.equal(feedback([entry('over', 8)]).waitForChange, true)
})

test('all supported capacities normalize and pause at their current limit', () => {
  for (let m = 1; m <= 10; m++) {
    let prior = 0
    for (let n = 0; n < m; n++) {
      const result = feedback([entry('n', n)], { maxSuggestions: m })
      assert.ok(result.intervalMs > prior); prior = result.intervalMs
      assert.equal(result.waitForChange, false)
    }
    const full = feedback([entry('n', m)], { maxSuggestions: m })
    assert.equal(full.reason, 'backlog'); assert.equal(full.notBefore, undefined)
  }
})

test('Later remains unhandled; accepted and all terminal/execution states are excluded', () => {
  const counts = feedback([entry('pending', 2), entry('later', 2, 'deferred')]).counts
  assert.deepEqual(counts, { pendingEntries: 1, pendingItems: 2, deferredEntries: 1, deferredItems: 2 })
  for (const status of ['accepted', 'rejected', 'completed', 'queued', 'running', 'failed', 'needs-user-input', 'invalidated']) {
    assert.equal(feedback([entry('handled', 100, status)]).intervalMs, 30000)
  }
  assert.equal(feedback([entry('later', 5, 'deferred')]).reason, 'backlog')
})

test('full Journal selection is counted before display cap; superseded and nonhuman entries do not count', () => {
  const entries = Array.from({ length: 12 }, (_, i) => entry(`p${i}`))
  assert.equal(currentAdvisoryEntries(entries).length, 5)
  assert.equal(feedback(entries).counts.pendingItems, 12)
  const old = entry('old', 10), latest = entry('latest', 1)
  old.advisory.profile = 'design.same/v1'; latest.advisory.profile = 'design.same/v2'
  const machine = entry('machine', 100); machine.advisory.attention = 'agent'
  assert.equal(feedback([old, latest, machine]).counts.pendingItems, 1)
})

test('recent publication rate, accepted work and source changes do not replace the count dimension', () => {
  const pending = entry('one', 2)
  const before = feedback([pending])
  const accepted = entry('accepted', 50, 'accepted', now - 2000)
  accepted.executionStatus = 'running'
  const after = feedback([pending, accepted], { changedItemIds: new Set(['one/item-0']) })
  assert.equal(after.intervalMs, before.intervalMs)
  assert.equal(after.notBefore, before.notBefore)
})

test('count and capacity changes immediately recompute against the same stable anchor', () => {
  const entries = [entry('one', 4, 'pending', 1000)]
  assert.equal(feedback(entries, { maxSuggestions: 4 }).waitForChange, true)
  const expanded = feedback(entries, { maxSuggestions: 8, lastReviewAt: now - 10 })
  assert.equal(expanded.intervalMs, 120000)
  assert.equal(expanded.notBefore, now - 10 + 120000)
  entries[0].advisory.items.pop()
  const reduced = feedback(entries, { maxSuggestions: 8, lastReviewAt: now - 10 })
  assert.ok(reduced.notBefore < expanded.notBefore)
  assert.equal(feedback(entries, { maxSuggestions: 3 }).reason, 'backlog')
})

test('repeated reads do not slide the deadline; an actual empty review establishes a new stable anchor', () => {
  const entries = [entry('pending', 3, 'pending', 1000)]
  const first = feedback(entries, { lastReviewAt: now - 100 })
  const later = feedback(entries, { now: now + 20000, lastReviewAt: now - 100 })
  assert.equal(first.notBefore, later.notBefore)
  assert.equal(feedback(entries, { now: first.notBefore, lastReviewAt: now - 100 }).reason, 'ready')
  const emptyReview = feedback(entries, { now: first.notBefore + 1, lastReviewAt: first.notBefore })
  assert.equal(emptyReview.reason, 'cooldown')
  assert.equal(emptyReview.notBefore, first.notBefore + first.intervalMs)
})

test('all automatic modes including zero base back off and respect capacity; manual stays available', () => {
  for (const policy of [auto, { mode: 'continuous', autoMergeWindowMs: 0, continuousIntervalMs: 60000 },
    { mode: 'auto', autoMergeWindowMs: 0 }, { mode: 'every-publication', autoMergeWindowMs: 0 }]) {
    assert.ok(feedback([entry('one')], { policy }).intervalMs > 30000)
    assert.equal(feedback([entry('full', 5)], { policy }).reason, 'backlog')
    assert.equal(feedback([entry('full', 5)], { policy, manual: true }).reason, 'manual')
  }
  for (const mode of ['auto', 'every-publication']) {
    assert.equal(feedback([], { policy: { mode, autoMergeWindowMs: 0 } }).intervalMs, 0)
  }
  assert.equal(feedback([entry('full', 10)], { policy: { ...auto, mode: 'off' } }).reason, 'policy-off')
  assert.equal(feedback([entry('full', 10)], { policy: { ...auto, mode: 'off' }, manual: true }).reason, 'manual')
})

test('foreground wait is independent and does not mutate the saved policy or advice', () => {
  const input = { entries: [entry('one')], now, policy: auto, foregroundWaiting: true }
  const before = structuredClone(input)
  assert.equal(computeAdvisoryReviewFeedback(input).reason, 'foreground-waiting')
  assert.deepEqual(input, before)
  assert.equal(feedback(input.entries).reason, 'cooldown')
})

test('legacy/future invalid times remain unknown; a real queue anchor supplies timing without inventing history', () => {
  for (const publishedAt of [undefined, NaN, Infinity, -1, now + 1]) {
    const entries = [entry('legacy', 2)]; entries[0].publishedAt = publishedAt
    assert.equal(feedback(entries).unknown, true)
    assert.equal(feedback(entries).notBefore, undefined)
    assert.equal(feedback(entries, { lastReviewAt: now - 1 }).reason, 'cooldown')
    assert.equal(entries[0].publishedAt, publishedAt)
  }
})
