import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DesignJournalStorage } from '../src/design-journal-storage.ts'
import { DesignRevisitJournal, DESIGN_REVISIT_JOURNAL, projectDesignRevisitAgreements } from '../src/design-revisit.ts'

const agreement = { id: 'approval-owner', subject: 'Who approves the large-amount branch?',
  userIntent: '先画流程，看完原型再定大额审批人', source: 'Original user message: first draw the flow.',
  revisitWhen: 'After the user has seen the prototype', references: ['smart_questions/Q004', 'flow_design/large-amount'] }

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), 'yugoo-revisit-'))
  try { await run({ root, storage: new DesignJournalStorage(root) }) }
  finally { await rm(root, { recursive: true, force: true }) }
}

test('explicit agreement is readable by a new Host/conversation using the same project journal', async () => fixture(async ({ root, storage }) => {
  const first = new DesignRevisitJournal(storage)
  assert.deepEqual(await first.read(), { revision: 0, agreements: [] })
  assert.deepEqual(await readdir(root), [], 'reading does not manufacture an empty list file')
  const saved = await first.remember(agreement)
  assert.equal(saved.agreements[0].journalRevision, 1)
  const anotherHost = new DesignRevisitJournal(new DesignJournalStorage(root))
  assert.deepEqual(await anotherHost.read(), saved)
  assert.deepEqual((await storage.read('unrelated-original-thread')).records, [])
  assert.equal((await readdir(root)).length, 1, 'only the existing Journal owns persistence')
  assert.deepEqual(await first.remember({ ...agreement }), saved, 'exact duplicate does not append')
  const records = await storage.read(DESIGN_REVISIT_JOURNAL)
  assert.equal(records.records.length, 1)
  assert.deepEqual(records.snapshot.design, Object.create(null), 'agreement is not a Bundle answer')
  assert.deepEqual(records.snapshot.advisories, [], 'agreement is not GRA acceptance')
  const file = (await readdir(root))[0]
  assert.match(await readFile(join(root, file), 'utf8'), /After the user has seen the prototype/)
}))

test('optional empty questions and unrelated Journal facts never create revisit agreements', () => {
  assert.deepEqual(projectDesignRevisitAgreements([{ type: 'design/changed', revision: 1,
    data: { state: { questions: { optional: { answer: '', rejected: false } } } } }]), [])
})

test('one actual resolution does not clear other matters; its exact retry is idempotent', async () => fixture(async ({ storage }) => {
  const journal = new DesignRevisitJournal(storage)
  const first = await journal.remember(agreement)
  await journal.remember({ ...agreement, id: 'device-scope', subject: 'Device scope', userIntent: 'Later decide tablet support' })
  const resolution = { id: agreement.id, expectedRevision: first.agreements[0].journalRevision,
    resolution: 'The user selected the finance lead for this approval branch.' }
  const resolved = await journal.resolve(resolution)
  assert.deepEqual(resolved.agreements.map(entry => entry.id), ['device-scope'])
  assert.deepEqual(await journal.resolve(resolution), resolved)
  assert.equal((await storage.read(DESIGN_REVISIT_JOURNAL)).records.length, 3)
}))

test('late resolution cannot erase a changed or reopened user agreement', async () => fixture(async ({ storage }) => {
  const journal = new DesignRevisitJournal(storage)
  const first = await journal.remember(agreement)
  const old = { id: agreement.id, expectedRevision: first.agreements[0].journalRevision, resolution: 'Original matter settled.' }
  const deferred = await journal.remember({ ...agreement, revisitWhen: 'Only when the user explicitly returns to this decision' })
  await assert.rejects(journal.resolve(old), /agreement changed/)
  assert.deepEqual(await journal.read(), deferred)
  await journal.resolve({ ...old, expectedRevision: deferred.agreements[0].journalRevision })
  const reopened = await journal.remember(agreement)
  await assert.rejects(journal.resolve(old), /agreement changed/)
  assert.deepEqual(await journal.read(), reopened)
}))

test('shared Journal mutation lane preserves independent simultaneous agreements', async () => fixture(async ({ storage }) => {
  const journal = new DesignRevisitJournal(storage)
  await Promise.all([journal.remember(agreement), journal.remember({ ...agreement, id: 'separate-matter' })])
  assert.equal((await journal.read()).agreements.length, 2)
}))

test('invalid intent or an unknown resolution leaves saved facts unchanged', async () => fixture(async ({ storage }) => {
  const journal = new DesignRevisitJournal(storage)
  await assert.rejects(journal.remember({ ...agreement, source: '' }), /source/)
  await assert.rejects(journal.remember({ ...agreement, done: true }), /unknown field/)
  await assert.rejects(journal.resolve({ id: agreement.id, expectedRevision: 1, resolution: 'Unknown item' }), /no current agreement/)
  await assert.rejects(journal.resolve({ id: agreement.id, expectedRevision: 1, resolution: '' }), /resolution/)
  assert.deepEqual(await journal.read(), { revision: 0, agreements: [] })
}))

test('failed publication is reported and an explicit identical retry repairs it without another fact', async () => fixture(async ({ root }) => {
  let publications = 0
  const storage = new DesignJournalStorage(root, {}, { projectRoot: root, afterAppend: async () => {
    if (++publications === 1) throw new Error('Record publication failed')
  } })
  const journal = new DesignRevisitJournal(storage)
  await assert.rejects(journal.remember(agreement), /Record publication failed/)
  assert.equal(publications, 1, 'no automatic retry layer')
  const recovered = await journal.remember(agreement)
  assert.equal(recovered.revision, 1)
  assert.equal(publications, 2)
  assert.equal((await storage.read(DESIGN_REVISIT_JOURNAL)).records.length, 1)
}))
