import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { register } = await import('tsx/esm/api'); register()
const { DesignJournalStorage } = await import('../src/design-journal-storage.ts')
const { DesignAdvisoryJournal, manualReviewPlan } = await import('../src/design-advisory-journal.ts')
const { officialAdvisoryAttemptIds, parseDesignAdvisoryReview } = await import('../src/design-advisory.ts')
const { officialAdvisoryProfile, OFFICIAL_ALIGNMENT_PROFILE: A, OFFICIAL_GROUNDING_PROFILE: G,
  OFFICIAL_REFLECTION_PROFILE: R } = await import('../src/official-advisory-profiles.ts')
const { currentAdvisoryEntries } = await import('../src/advisory-inbox-policy.ts')
const { computeAdvisoryReviewFeedback } = await import('../src/advisory-review-feedback.ts')
const pins = [{ source: 'design-revision', revision: '1' }, { source: 'design-commit', revision: 'checkpoint' },
  { source: 'design-project', revision: 'project' }, { source: 'kit:sample', revision: '1.0' },
  { source: 'knowledge-fallback', revision: 'unavailable' }]
const input = attempt => ({ schemaVersion: 1, ...officialAdvisoryAttemptIds(A, 1, attempt),
  pins, facetRefs: ['rules', 'flow'] })
function review(attempt, count = 7, idPrefix = 'q') {
  const { advisoryId: _, ...value } = input(attempt)
  const profile = officialAdvisoryProfile(A)
  return profile.project(value, { schemaVersion: 1, questions: Array.from({ length: count }, (_, i) => ({
    id: `${idPrefix}${i}`, title: `Decision ${i}`, facets: [`rules/state.json#/rule/${i}`],
    question: `Which condition applies to rule ${i}?`, rationale: `Determines behavior ${i}.`,
  })) })
}
async function fixture(t, limits) {
  const root = await mkdtemp(join(tmpdir(), 'advice-independent-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = new DesignJournalStorage(root, limits), journal = new DesignAdvisoryJournal(storage)
  return { root, storage, journal, file: join(root, Buffer.from('conv').toString('base64url') + '.jsonl') }
}

test('one analysis yields independently addressable matters, keeping one matter’s multiple owners together', () => {
  const a = review('split')
  assert.equal(a.advisories.length, 7)
  assert.equal(new Set(a.advisories.map(x => x.id)).size, 7)
  for (const [i, child] of a.advisories.entries()) {
    assert.equal(child.items.length, 1)
    assert.equal(child.items[0].title, `Decision ${i}`)
    assert.deepEqual(child.actionSpec.entityRefs, [`question-q${i}`])
    assert.ok(child.acceptanceInstruction.includes(child.id))
  }
  const g = officialAdvisoryProfile(G).project({ ...input('owners'), runId: 'owners', resultId: 'result' }, {
    schemaVersion: 1, inconsistencies: [{ id: 'g1', title: 'Keep the same condition', facets: ['rules', 'flow'],
      summary: 'The flow omits the saved condition.', authoritativeReference: 'rules/state.json#/condition',
      correction: 'Apply the condition to both responsible paths.', affectedFacets: ['rules', 'flow'] }],
  })
  assert.equal(g.advisories.length, 1)
  assert.deepEqual(g.advisories[0].actionSpec.targets.map(x => x.skillName), ['flow', 'rules'])
  const r = officialAdvisoryProfile(R).project({ ...input('research'), runId: 'research', resultId: 'result' }, {
    schemaVersion: 1, researchNeeds: [0, 1].map(i => ({ id: `r${i}`, title: `Research ${i}`, facets: ['rules'],
      whyExternalKnowledge: `Unknown published behavior ${i}`, researchQuestion: `Which external behavior ${i}?`, suggestedSources: [] })),
  })
  assert.equal(r.advisories.length, 2)
  assert.deepEqual(r.advisories.map(x => x.actionSpec.entityRefs), [['research-r0'], ['research-r1']])
  assert.throws(() => parseDesignAdvisoryReview({ ...a, advisories: [a.advisories[0], a.advisories[0]] }), /duplicate/)
})

test('seven matters persist in one fact, remain reachable above five, and preserve independent decisions on retry/restart', async t => {
  const f = await fixture(t), batch = review('seven'), observations = []
  f.storage.subscribe('conv', read => observations.push(read.snapshot.advisories.length))
  await Promise.all([f.journal.publishAnalysis('conv', batch), f.journal.publishAnalysis('conv', batch)])
  assert.deepEqual(observations, [7], 'no partial prefix or duplicate notification')
  let read = await f.storage.read('conv')
  assert.equal(read.records.length, 1)
  assert.equal(read.records[0].type, 'design/advisory-review-published')
  assert.equal(currentAdvisoryEntries(read.snapshot.advisories, 5).length, 7)
  const feedback = (entries, extra = {}) => computeAdvisoryReviewFeedback({ entries, now: Date.now(),
    policy: { mode: 'auto', autoMergeWindowMs: 30000 }, maxSuggestions: 5, ...extra })
  assert.equal(feedback(read.snapshot.advisories).reason, 'backlog')
  assert.equal(feedback(read.snapshot.advisories, { manual: true }).reason, 'manual')
  for (const [i, decision] of ['accepted', 'rejected', 'deferred'].entries()) {
    await f.journal.decide('conv', { advisoryId: batch.advisories[i].id, decision })
  }
  read = await f.storage.read('conv')
  const before = read.snapshot.advisories, revision = read.revision
  const restarted = new DesignAdvisoryJournal(new DesignJournalStorage(f.root))
  const replay = await restarted.publishAnalysis('conv', batch)
  assert.equal(replay.revision, revision)
  assert.deepEqual(replay.snapshot.advisories, before)
  assert.equal(currentAdvisoryEntries(before, 5).length, 5)
  assert.equal(feedback(before).reason, 'backlog', 'deferred still counts as unhandled')
  await restarted.decide('conv', { advisoryId: batch.advisories[3].id, decision: 'rejected' })
  assert.notEqual(feedback(await restarted.list('conv')).reason, 'backlog')
  await assert.rejects(restarted.publishAnalysis('conv', { ...batch, advisories: batch.advisories.slice(1) }), /different content/)
})

test('pending, deferred, rejected and accepted unfinished matters suppress exact repeats, including changed synthetic finding ids', async t => {
  const f = await fixture(t), first = review('original', 4)
  await f.journal.publishAnalysis('conv', first)
  for (const [i, decision] of ['deferred', 'rejected', 'accepted'].entries()) {
    await f.journal.decide('conv', { advisoryId: first.advisories[i].id, decision })
  }
  const repeated = review('repeat', 4, 'changed-id')
  const read = await f.journal.publishAnalysis('conv', repeated)
  assert.equal(read.snapshot.advisories.length, 4)
  assert.equal(read.snapshot.advisoryPublications.at(-1).itemCount, 4)
  assert.deepEqual(read.records.at(-1).data.advisories, [])
  const changed = structuredClone(review('new-basis', 1))
  changed.advisories[0].items[0].detail += ' A newly saved source changes this decision.'
  assert.equal((await f.journal.publishAnalysis('conv', changed)).snapshot.advisories.length, 5)
})

test('empty and fully suppressed reviews recover manual completion without rerunning or fabricating zero findings', async t => {
  const f = await fixture(t)
  await f.journal.publishAnalysis('conv', review('old', 2))
  for (const [attempt, count] of [['empty', 0], ['suppressed', 2]]) {
    const batch = review(attempt, count)
    await f.journal.publishAnalysis('conv', batch)
    const read = await new DesignJournalStorage(f.root).read('conv')
    const plan = manualReviewPlan(read, { revision: 1, checkpoint: 'checkpoint' }, 'project',
      { name: 'sample', version: '1.0' }, attempt, [A])
    assert.deepEqual(plan.pending, [])
    assert.equal(plan.repairs.length, 1)
    assert.equal(plan.repairs[0].itemCount, count)
    await f.journal.recordReviewCompletion('conv', plan.repairs[0])
    assert.deepEqual(manualReviewPlan(await f.storage.read('conv'), { revision: 1, checkpoint: 'checkpoint' },
      'project', { name: 'sample', version: '1.0' }, attempt, [A]), { repairs: [], pending: [] })
    assert.equal(manualReviewPlan(read, { revision: 2, checkpoint: 'next' }, 'project',
      { name: 'sample', version: '1.0' }, attempt, [A]).error, 'request-id-target-mismatch')
  }
})

test('invalid or oversized batches publish nothing; torn final writes restore no partial matters', async t => {
  const f = await fixture(t), batch = review('atomic')
  const invalid = structuredClone(batch); invalid.advisories[6].inputs = []
  await assert.rejects(f.journal.publishAnalysis('conv', invalid), /inputs/)
  assert.equal((await f.storage.read('conv')).revision, 0)
  const limited = await fixture(t, { maxRecordBytes: 1000 })
  await assert.rejects(limited.journal.publishAnalysis('conv', batch), /bytes/)
  assert.equal((await limited.storage.read('conv')).snapshot.advisories.length, 0)
  await f.journal.publishAnalysis('conv', batch)
  const bytes = await readFile(f.file)
  await writeFile(f.file, bytes.subarray(0, Math.floor(bytes.length / 2)))
  const restarted = new DesignJournalStorage(f.root)
  assert.equal((await restarted.read('conv')).snapshot.advisories.length, 0)
  const restored = await new DesignAdvisoryJournal(restarted).publishAnalysis('conv', batch)
  assert.equal(restored.snapshot.advisories.length, 7)
  assert.equal(restored.records.length, 1)
})

test('legacy last-per-profile selection is preserved before status filtering, new rounds retain all independent matters', async t => {
  const f = await fixture(t)
  const older = review('legacy-old', 1).advisories[0], newer = review('legacy-new', 2).advisories[1]
  await f.journal.publish('conv', older)
  await f.journal.publish('conv', newer)
  await f.journal.decide('conv', { advisoryId: newer.id, decision: 'rejected' })
  assert.deepEqual(currentAdvisoryEntries(await f.journal.list('conv')), [])
  const batch = review('fresh-independent', 3)
  const read = await f.journal.publishAnalysis('conv', batch)
  assert.deepEqual(currentAdvisoryEntries(read.snapshot.advisories).map(x => x.advisory.id),
    [batch.advisories[0].id, batch.advisories[2].id])
  assert.equal(read.snapshot.advisories[0].status, 'pending', 'old history is preserved but not revived')
})

function legacyAggregate(batch) {
  const first = batch.advisories[0]
  return { ...first, id: batch.id, summary: 'Several clarification suggestions.',
    items: batch.advisories.flatMap(x => x.items),
    actionSpec: { ...first.actionSpec, entityRefs: batch.advisories.flatMap(x => x.actionSpec.entityRefs) } }
}

test('upgrade retry preserves a legacy aggregate and its disposition; later exact items respect its decision', async t => {
  for (const decision of ['pending', 'accepted', 'rejected', 'deferred']) {
    const f = await fixture(t), batch = review(`upgrade-${decision}`, 2), old = legacyAggregate(batch)
    await f.journal.publish('conv', old)
    if (decision !== 'pending') await f.journal.decide('conv', { advisoryId: old.id, decision })
    const before = await f.storage.read('conv')
    const replay = await new DesignAdvisoryJournal(new DesignJournalStorage(f.root)).publishAnalysis('conv', batch)
    assert.deepEqual(replay, before, 'the exact old batch is not reinterpreted on upgrade')
    const conflict = structuredClone(batch); conflict.advisories[0].items[0].detail += 'Different result'
    await assert.rejects(f.journal.publishAnalysis('conv', conflict), /different content/)
    const another = await f.journal.publishAnalysis('conv', review('later-round', 2, 'other-id'))
    assert.equal(another.snapshot.advisories.length, 1, 'known official item ownership keeps the old disposition fence')
  }
})

test('a large valid analysis stores common input context once without reducing findings or owner receipts', async t => {
  const f = await fixture(t), owners = Array.from({ length: 22 }, (_, i) => `skill${i}`)
  const profile = officialAdvisoryProfile(G)
  const source = profile.parseInput({ schemaVersion: 1, runId: 'large', resultId: 'result', pins,
    facetRefs: owners, userContextSummary: '检查已保存的设计。' })
  const output = profile.parseOutput({ schemaVersion: 1, inconsistencies: Array.from({ length: 128 }, (_, i) => ({
    id: 'a'.repeat(66) + i, facets: owners, summary: '证'.repeat(385) + i,
    authoritativeReference: 'skill0/state.json#/rule', correction: 'Keep all responsible paths consistent.', affectedFacets: owners,
  })) })
  const batch = profile.project(source, output)
  const read = await f.journal.publishAnalysis('conv', batch)
  assert.equal(read.snapshot.advisories.length, 128)
  assert.equal(read.snapshot.advisories[127].advisory.actionSpec.targets.length, 22)
  const wire = JSON.parse(await readFile(f.file, 'utf8'))
  assert.ok(wire.data.inputs.length)
  assert.equal(wire.data.advisories[0].inputs, undefined)
  assert.deepEqual((await new DesignJournalStorage(f.root).read('conv')).snapshot, read.snapshot)
})

test('accepting one independent item cannot authorize a sibling or a different review profile', async t => {
  const f = await fixture(t), batch = review('binding', 2)
  for (const edit of [
    child => { child.actionSpec.entityRefs.push(batch.advisories[1].items[0].id) },
    child => { child.actionSpec.profile = 'reflection' },
    child => { child.id = batch.id },
  ]) {
    const invalid = structuredClone(batch); edit(invalid.advisories[0])
    await assert.rejects(f.journal.publishAnalysis('conv', invalid), /own finding|duplicate/)
    assert.equal((await f.storage.read('conv')).revision, 0)
  }
})

for (const manualCount of [0, 1]) test(`empty completion after an interrupted ${manualCount ? 'suppressed' : 'empty'} batch remains newest`, async t => {
  const f = await fixture(t)
  if (manualCount) await f.journal.publishAnalysis('conv', review('seed', 1))
  const completion = { profile: A, designRevision: 1, commit: 'checkpoint', itemCount: 0,
    reviewIdentity: 'a'.repeat(64), knowledgeUsed: false, fallbackReason: 'unavailable',
    kit: 'sample', kitVersion: '1.0', vocabularyRevision: 'legacy-unavailable' }
  await f.journal.publishAnalysis('conv', review('first', 0))
  await f.journal.recordReviewCompletion('conv', completion)
  await f.journal.publishAnalysis('conv', review('interrupted-manual', manualCount))
  const interrupted = await f.storage.read('conv')
  await f.journal.publishAnalysis('conv', review('last', 0))
  const last = await f.journal.recordReviewCompletion('conv', completion)
  assert.equal(last.recorded, true)
  assert.ok(last.entry.journalRevision > interrupted.revision)
  assert.equal((await f.journal.recordReviewCompletion('conv', completion)).recorded, false)
  const plan = manualReviewPlan(interrupted, { revision: 1, checkpoint: 'checkpoint' }, 'project',
    { name: 'sample', version: '1.0' }, 'interrupted-manual', [A])
  await f.journal.recordReviewCompletion('conv', plan.repairs[0])
  const reopened = await new DesignJournalStorage(f.root).read('conv')
  assert.deepEqual(reopened.snapshot.reviewCompletions, [last.entry], 'late recovery cannot supersede a later completed review')
})

const change = (storage, skill, state, commit) => storage.append('conv', { type: 'design/changed',
  data: { kit: 'sample', version: '1.0', skill, state, origin: 'agent', commit } })

function lateReview(runId, references, revision = '1', commit = 'checkpoint') {
  const source = { ...input(runId), runId, resultId: 'result', pins: [
    {source:'design-revision', revision}, {source:'design-commit', revision:commit}, ...pins.slice(2),
  ] }
  return officialAdvisoryProfile(G).project(source, {schemaVersion:1, inconsistencies: references.map((ref, i) => ({
    id: 'check-' + i, title: 'Check ' + i, facets: [ref, 'rules/rules.json#/condition'],
    authoritativeReference: 'rules/rules.json#/condition', affectedFacets: ['flow'],
    summary: 'One missing binding', correction: 'Restore the missing binding.',
  }))})
}

test('late review keeps changed cited evidence in history, without hiding other matters or blocking a fresh review', async t => {
  const f = await fixture(t)
  const nodes = { a: {task: 'verify'} }
  await change(f.storage, 'flow', {nodes, order:['a']}, 'first')
  await change(f.storage, 'rules', {condition:true}, 'pinned')
  const ref = 'design_files/flow/flow.json#/nodes 与 #/order：待补记录'
  const batch = lateReview('late', [ref, 'flow/flow.json#/nodes/a/task', 'flow/flow.json#/order/0',
    'flow/flow.json', 'flow/flow.json#/unknown', 'flow/flow.json#/bad~3'], '2', 'pinned')
  await change(f.storage, 'flow', {nodes:{...nodes,b:{task:'supplement'}},order:['b','a']}, 'repaired')
  await change(f.storage, 'other', {value:42}, 'latest')
  const read = await f.journal.publishAnalysis('conv', batch)
  const [late, ...live] = batch.advisories
  const receipt = read.snapshot.advisoryPublications.at(-1)
  assert.deepEqual(receipt.historicalOnlyIds, [late.id])
  assert.equal(receipt.itemCount, batch.advisories.length)
  assert.deepEqual(read.records.at(-1).data.advisories, batch.advisories)
  assert.deepEqual(read.snapshot.advisories.map(e => e.advisory.id), live.map(e => e.id))
  assert.deepEqual(currentAdvisoryEntries(read.snapshot.advisories).map(e => e.advisory.id), live.map(e => e.id))
  await assert.rejects(f.journal.decide('conv', {advisoryId:late.id,decision:'accepted'}), /unknown advisory/)
  const restarted = new DesignAdvisoryJournal(new DesignJournalStorage(f.root))
  const replay = await restarted.publishAnalysis('conv', batch)
  assert.deepEqual(replay.snapshot, read.snapshot)
  await assert.rejects(restarted.publish('conv', late), /historical advisory id/)
  await assert.rejects(restarted.publishAnalysis('conv', {...review('other-batch', 1), id:late.id}), /historical advisory id/)
  await assert.rejects(restarted.publishAnalysis('conv', {...batch, id:'different-run'}), /independent advisory id/)
  const conflict = structuredClone(batch)
  conflict.advisories[0].items[0].detail = 'Conflicting historical content'
  await assert.rejects(restarted.publishAnalysis('conv', conflict), /different content/)
  const fresh = lateReview('fresh', [ref], '4', 'latest')
  const verified = await restarted.publishAnalysis('conv', fresh)
  assert.equal(verified.snapshot.advisories.at(-1).advisory.id, fresh.advisories[0].id)
  assert.equal(verified.snapshot.advisoryPublications.at(-1).historicalOnlyIds, undefined)
})

test('a changed exact source also affects a late question, but a restored value or uncertain pin does not', async t => {
  for (const scenario of ['changed','restored','wrong-pin','other-record','uncommitted']) {
    const f = await fixture(t)
    const state = {rule: {0:'original',1:'other'}}
    await change(f.storage, 'rules', state, 'checkpoint')
    const batch = review('alignment-' + scenario, 1)
    await change(f.storage, 'rules', {rule:{0:scenario === 'other-record' ? 'original' : 'different',1:'modified'}},
      scenario === 'uncommitted' ? undefined : 'edited')
    if (scenario === 'restored') await change(f.storage, 'rules', state, 'restored')
    const result = structuredClone(batch)
    result.advisories[0].items[0].references = ['rules/rules.json#/rule/0']
    if (scenario === 'wrong-pin') for (const record of [result,...result.advisories]) {
      record.inputs.find(pin => pin.source === 'design-commit').revision = 'unverified'
    }
    const read = await f.journal.publishAnalysis('conv', result)
    assert.equal(read.snapshot.advisories.length, scenario === 'changed' ? 0 : 1, scenario)
    assert.deepEqual(read.records.at(-1).data.advisories, result.advisories)
    assert.equal((await f.storage.read('conv')).snapshot.advisories.length, read.snapshot.advisories.length)
  }
})

test('historical IDs must belong to the stored child identities, optional on old records', async t => {
  const {parseDesignAdvisoryReviewPublication: parse} = await import('../src/design-advisory.ts')
  const f = await fixture(t)
  const read = await f.journal.publishAnalysis('conv', review('legacy-receipt', 2))
  const old = read.records.at(-1).data
  assert.deepEqual(parse(old), old)
  const id = old.advisories[0].id
  for (const ids of [[], [id,id], ['unknown'], [old.id], [42]]) {
    assert.throws(() => parse({...old, historicalOnlyIds:ids}), /historicalOnlyIds/)
  }
})
