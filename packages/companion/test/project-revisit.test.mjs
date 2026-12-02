/** Real MCP/HTTP -> project Journal/Git; no native Host, model or UI claim. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { DesignProjectManager, DesignJournalStorage, DesignRevisitJournal, DESIGN_REVISIT_JOURNAL,
  GitVersioning, nodeDesignProjectSpawn, designProjectRecordsRoot, DESIGN_INTERACTIVE_GUIDANCE } from '../../core/lib/index.js'
import { writeContentCatalog } from '../../core/test/fixtures/content-catalog.mjs'
import { createCompanionContentLibrary } from '../src/content-library.mjs'
import { companionFs, openCompanionProject } from '../src/project.mjs'
import { createDesignMcp } from '../src/mcp.mjs'
import { startCompanion } from '../src/server.mjs'
import { staticFixture } from './static-fixture.mjs'

test('revisit agreement survives a new Host and project copy without model execution or changed Bundle facts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'companion-revisit-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = await writeContentCatalog(join(root, 'catalog'), { bundles: [{ name: 'alpha' }] })
  const stateRoot = join(root, 'runtime'), projectRoot = join(root, 'project')
  const library = createCompanionContentLibrary({ fs: companionFs, kitRoot: source.root, stateRoot })
  const kit = await library.loadInstalled()
  await new DesignProjectManager().create({ root: projectRoot, name: 'Revisit fixture',
    kit: { name: kit.name, version: String(kit.version) }, knowledge: { provider: 'ladybug-wasm' } })
  let modelCalls = 0
  const server = await startCompanion({ ...await staticFixture(root), projectRoot, kitRoot: source.root, stateRoot,
    nativeCwd: projectRoot, threadId: randomUUID(), knowledgeAutoRefresh: false, embedding: { provider: 'disabled' },
    knowledgeRuntime: async () => { throw new Error('No KAG runtime needed for revisit records') },
    connection: { host: 'codex', threadId: randomUUID(), send() { modelCalls++; throw new Error('No native execution authorized in this fixture') } } })
  t.after(() => server.close())
  const mcp = createDesignMcp(), client = new Client({ name: 'revisit-fixture', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([client.connect(clientTransport), mcp.connect(serverTransport)])
  t.after(async () => { await client.close(); await mcp.close() })
  const call = async params => {
    const result = await client.callTool({ name: 'design_revisit', arguments: { connection: server.connectionPath, ...params } })
    assert.notEqual(result.isError, true, result.content[0]?.text)
    return JSON.parse(result.content[0].text)
  }
  const listed = await client.callTool({ name: 'design_list_bundles', arguments: { connection: server.connectionPath } })
  assert.notEqual(listed.isError, true, listed.content[0]?.text)
  const catalog = JSON.parse(listed.content[0].text)
  assert.equal(catalog.runMode, 'interactive')
  assert.equal(catalog.interactionGuidance, DESIGN_INTERACTIVE_GUIDANCE, 'the real main-Agent discovery entry returns the same shared policy as DSH')
  assert.equal(catalog.interactionGuidance.split('<design_interactive_guidance>').length - 1, 1)
  assert.doesNotMatch(catalog.interactionGuidance, /ask_user_question|dsh-design-next-step|design:accepted-resume|run_design_skill|design_publish/)
  assert.deepEqual(await call({ action: 'read' }), { revision: 0, agreements: [] })
  const git = new GitVersioning(nodeDesignProjectSpawn, projectRoot)
  const before = await git.head(), evidence = await git.designEvidenceRevisionAt(before)
  const agreement = { id: 'large-amount-owner', subject: 'Large-amount approval owner',
    userIntent: '先画报销流程，大额审批人看过原型再定', source: 'Current user request in the original Codex conversation',
    revisitWhen: 'Only after reviewing the prototype', references: ['smart_questions/Q004', 'flow_design/large-amount'] }
  const saved = await call({ action: 'remember', agreement })
  assert.deepEqual(saved.agreements[0], { ...agreement, journalRevision: 1 })
  const head = await git.head()
  assert.notEqual(head, before, 'the existing project record publication actually committed')
  assert.equal(await git.designEvidenceRevisionAt(head), evidence, 'no Bundle content was invented or answered')
  const path = `design_records/journal/${Buffer.from(DESIGN_REVISIT_JOURNAL).toString('base64url')}.jsonl`
  assert.match(await git.readTextAt(head, path), /Only after reviewing the prototype/)
  assert.deepEqual(await call({ action: 'remember', agreement }), saved)
  assert.equal(await git.head(), head, 'duplicate input does not create another commit')
  const rejected = await client.callTool({ name: 'design_revisit', arguments: { connection: server.connectionPath,
    action: 'resolve', id: agreement.id, expectedRevision: 2, resolution: 'A stale result must not clear the current agreement' } })
  assert.equal(rejected.isError, true)
  assert.match(rejected.content[0].text, /agreement changed/)
  assert.equal(await git.head(), head, 'the HTTP error does not commit a resolution')
  assert.deepEqual(await call({ action: 'read' }), saved)
  const kernelView = new DesignRevisitJournal(new DesignJournalStorage(join(designProjectRecordsRoot(projectRoot), 'journal')))
  assert.deepEqual(await kernelView.read(), saved, 'another Host can use the same project-owned authority')

  const copiedRoot = join(root, 'copied-project')
  await cp(projectRoot, copiedRoot, { recursive: true })
  const reopened = await openCompanionProject({ projectRoot: copiedRoot, kitRoot: source.root,
    stateRoot: join(root, 'different-host-state'), connection: { host: 'qoder', threadId: randomUUID() } })
  t.after(() => reopened.closeReads())
  assert.deepEqual(await reopened.projectRevisit({ action: 'read' }), saved, 'the new Host has no original runtime directory or conversation key')
  const deferred = await reopened.projectRevisit({ action: 'remember', agreement: { ...agreement, revisitWhen: 'Only if the user explicitly asks again' } })
  assert.deepEqual(await kernelView.read(), saved, 'changing the copied project does not change the original')
  await assert.rejects(reopened.projectRevisit({ action: 'resolve', id: agreement.id,
    expectedRevision: 1, resolution: 'Old delayed result' }), /agreement changed/)
  const resolved = await reopened.projectRevisit({ action: 'resolve', id: agreement.id,
    expectedRevision: deferred.agreements[0].journalRevision, resolution: 'The user selected the finance lead for this branch' })
  assert.deepEqual(resolved.agreements, [])
  assert.deepEqual(await call({ action: 'read' }), saved)
  assert.equal((await readdir(join(designProjectRecordsRoot(copiedRoot), 'journal'))).length, 1)
  assert.equal(modelCalls, 0)
})
