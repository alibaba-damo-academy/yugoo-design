import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { register } = await import('tsx/esm/api'); register()
const { DesignJournalStorage } = await import('../src/design-journal-storage.ts')
const { DesignAdvisoryJournal } = await import('../src/design-advisory-journal.ts')
const { DesignJournalRegistry } = await import('../src/design-journal-registry.ts')
const { foldDesignJournal, parseDesignJournalFact, DESIGN_JOURNAL_SCHEMA_VERSION } = await import('../src/design-journal.ts')

const batch = (overrides = {}) => ({ projectId: 'project-1', sourceCheckpoint: 'a'.repeat(40),
  profile: 'design.grounding', depth: 'standard', runId: 'native-review-1', reads: [{
    path: 'design_files/functions/functions.json', oid: 'b'.repeat(40), offset: 3, length: 4,
    offsetUnit: 'unicode-code-points', totalCharacters: 7,
  }], ...overrides })
const fact = (data = batch()) => ({ type: 'design/advisory-evidence-observed', data })

test('evidence folds advance only journal revision and cannot complete a profile or replace Design', () => {
  const record = (revision, type, data) => ({ schemaVersion: DESIGN_JOURNAL_SCHEMA_VERSION, revision, type, data })
  const initial = [record(1, 'design/kit-selected', { kit: 'fixture', version: '1.0', operation: 'activate' }),
    record(2, 'design/changed', { kit: 'fixture', version: '1.0', skill: 'functions', state: { title: 'saved' },
      origin: 'agent', commit: 'source' })]
  const prior = foldDesignJournal(initial), after = foldDesignJournal([...initial, { ...record(3, fact().type, batch()) }])
  assert.deepEqual(after, { ...prior, revision: 3 })
  assert.equal(after.reviewCompletions.length, 0)
  assert.equal(after.latestDesignChange.journalRevision, 2)
  assert.throws(() => parseDesignJournalFact(fact({ ...batch(), covered: true })), /invalid fields/)
})

test('evidence append is atomic and idempotent, restores after restart and rejects conflicting run reuse', async t => {
  const root = await mkdtemp(join(tmpdir(), 'advisory-evidence-journal-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = new DesignJournalStorage(root), journal = new DesignAdvisoryJournal(storage), conversation = 'project-1'
  assert.deepEqual(await journal.readEvidence(conversation), [])
  const results = await Promise.all([journal.recordEvidence(conversation, batch()), journal.recordEvidence(conversation, batch())])
  assert.equal(results.filter(result => result.recorded).length, 1)
  assert.deepEqual(results[0].batch, batch())
  assert.equal((await storage.read(conversation)).revision, 1)
  const restarted = new DesignAdvisoryJournal(new DesignJournalStorage(root))
  assert.deepEqual(await restarted.readEvidence(conversation), [batch()])
  assert.equal((await restarted.recordEvidence(conversation, batch())).recorded, false)
  for (const change of [{ sourceCheckpoint: 'c'.repeat(40) }, { depth: 'thorough' }, { reads: [] }]) {
    await assert.rejects(restarted.recordEvidence(conversation, batch(change)), /cannot change its observed input/)
  }
  assert.equal((await storage.read(conversation)).revision, 1, 'conflicting provenance never appends a second receipt')
  assert.equal((await restarted.recordEvidence(conversation, batch({ runId: 'native-review-2', reads: [] }))).recorded, true)
  assert.deepEqual((await restarted.readEvidence(conversation)).map(b => b.runId), ['native-review-1', 'native-review-2'])
})

test('registry forwards evidence into existing roots while keeping Host journal namespaces distinct', async t => {
  const root = await mkdtemp(join(tmpdir(), 'advisory-evidence-registry-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const registry = new DesignJournalRegistry(scope => join(root, scope))
  t.after(() => registry.dispose())
  assert.equal((await registry.recordEvidence('dsh', 'project-1', batch())).recorded, true)
  assert.deepEqual(await registry.readEvidence('dsh', 'project-1'), [batch()])
  assert.deepEqual(await registry.readEvidence('companion', 'project:project-1'), [])
  assert.equal((await registry.recordEvidence('companion', 'project:project-1', batch({ runId: 'companion-1' }))).recorded, true)
  assert.deepEqual((await registry.readEvidence('companion', 'project:project-1')).map(b => b.runId), ['companion-1'])
  assert.deepEqual((await registry.read('dsh', 'project-1')).snapshot.reviewCompletions, [])
})
