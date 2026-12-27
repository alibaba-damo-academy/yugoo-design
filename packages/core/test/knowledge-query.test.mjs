import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { register } = await import('tsx/esm/api'); register()
const { default: DesignService } = await import('../src/design-service.ts')
const { cancellableKnowledgeQuery, registerKnowledgeQueryTool } = await import('../src/dsh-knowledge-query-tool.ts')
const { knowledgeReadResult, queryKnowledgeSnapshot } = await import('../src/design-knowledge-query.ts')
const { GitVersioning } = await import('../src/git.ts')
const { DesignFilesStore } = await import('../src/design-files.ts')
const { nodeDesignProjectSpawn } = await import('../src/design-project.ts')
const { nodeFs } = await import('../src/service-tools.ts')
const projectId = '11111111-1111-4111-8111-111111111111'

function fixture() {
  const parent = { session: { header: {} }, ctx: { agents: { get: () => undefined } } }
  const child = { session: { header: { parentSession: 'parent' } }, ctx: { agents: { get: id => id === 'parent' ? parent : undefined } } }
  const reads = []
  const service = { revision: async () => 'rev:8', query: async request => {
    reads.push(request)
    return { revision: request.revision, entities: [], relations: [], page: { offset: request.offset, nextOffset: null, totalEntities: 0, totalRelations: 0 } }
  } }
  const receiver = { advisoryKnowledgeLimit: 20,
    requireKnowledgeRuntime: () => ({ semantic: undefined }),
    projects: { status: async () => ({ lastCheckpoint: 'c' }) },
    selectedProjectForAgent: async owner => owner === parent ? { projectId } : undefined,
    withSelectedKnowledge: async (owner, fn) => { assert.equal(owner, parent); return fn(service, { projectId }, 'c') },
    assertProjectSelection: (owner, project) => { assert.equal(owner, parent); assert.equal(project, projectId) },
  }
  const run = (caller, args, signal) => DesignService.prototype.queryStoredKnowledge.call(receiver, caller, args, signal)
  return { parent, child, receiver, service, reads, run }
}
test('native child reads only its real ancestor project and exact graph revision', async () => {
  const { child, reads, run } = fixture()
  const result = await run(child, { project: projectId, checkpoint: 'c', revision: 'rev:7', offset: 20, entityIds: ['a'], relationIds: [] })
  assert.equal(result.project, projectId); assert.equal(result.revision, 'rev:7')
  assert.deepEqual(reads[0], { offset: 20, entityIds: ['a'], relationIds: [], projectId, revision: 'rev:7', limit: 30 })
  assert.equal(result.page.nextOffset, null)
  assert.equal(result.coverage.basis, 'historical-snapshot', 'without a publication pointer, snapshot currency is not verified')
  assert.equal(result.sourceCheckpoint, undefined)
})
test('DSH pages the final JSON with one cursor for both lists, even across skewed Unicode rows', async () => {
  const pins = { project: projectId, checkpoint: 'c', revision: 'rev:7', sourceCheckpoint: 's', sourceEquivalence: 'unchanged' }
  const rows = (count, text) => Array.from({ length: count }, (_, id) => ({ id: String(id), text }))
  const entities = rows(22, '短文🌱"\n'.repeat(560)), relations = rows(6, 'linked'.repeat(900))
  const snapshot = { revision: pins.revision, entities, relations }
  let tool
  const calls = []
  registerKnowledgeQueryTool({ tools: { register: definition => { tool = definition } } }, {
    queryStoredKnowledge: async (_, args) => {
      calls.push(args.offset)
      return { ...pins, ...queryKnowledgeSnapshot(snapshot, args) }
    },
  })
  const received = { entities: [], relations: [] }
  let offset = 0
  while (offset !== null) {
    const args = { ...pins, limit: 12, offset }
    const { content } = await tool.execute(args, { agent: {} })
    assert.ok(Math.ceil(content.length / 4) + 4 <= 12500, 'fits the default DSH single-text budget')
    const result = JSON.parse(content)
    for (const [key, value] of Object.entries(pins)) assert.equal(result[key], value)
    assert.equal(result.page.offset, offset)
    assert.equal(result.page.totalEntities, entities.length)
    assert.equal(result.page.totalRelations, relations.length)
    const end = offset + Math.max(result.entities.length, result.relations.length)
    assert.ok(end > offset)
    assert.equal(result.page.nextOffset, end < entities.length ? end : null)
    for (const key of Object.keys(received)) received[key].push(...result[key])
    offset = result.page.nextOffset
  }
  assert.deepEqual(received, { entities, relations })
  assert.ok(calls[1] < relations.length, 'the first continuation still has both lists')
  assert.ok(calls.some(offset => offset > relations.length), 'the last continuation only has entities')
})

test('DSH retains a single oversized position for native spill and advances on a relation-only page', async () => {
  const relations = [{ id: 'a', text: '界'.repeat(60_000) }, { id: 'b' }]
  const result = { entities: [], relations, page: { offset: 8, nextOffset: null, totalEntities: 0, totalRelations: 10 } }
  let tool
  registerKnowledgeQueryTool({ tools: { register: definition => { tool = definition } } }, {
    queryStoredKnowledge: async () => result,
  })
  const read = async () => JSON.parse((await tool.execute({}, { agent: {} })).content)
  const first = await read()
  assert.equal(first.page.nextOffset, 9)
  assert.deepEqual(first.relations, [relations[0]])
  assert.equal(result.page.nextOffset, null)
  result.relations = [relations[1]]
  result.page.offset = 9
  assert.deepEqual(await read(), result)
})

test('ordinary query defaults page independently of review capture and preserve every record through continuation', async () => {
  const f = fixture()
  f.receiver.advisoryKnowledgeLimit = 256
  const entities = Array.from({ length: 47 }, (_, index) => ({ id: `fact-${index}`,
    properties: { description: `Complete source detail ${index}` },
    provenance: { evidence: [{ source: 'facts.json', pointer: `/${index}` }] } }))
  const snapshot = { revision: 'rev:7', entities, relations: [] }
  f.service.query = async request => { f.reads.push(request); return queryKnowledgeSnapshot(snapshot, request) }
  const pins = { project: projectId, checkpoint: 'c', revision: 'rev:7' }
  const first = await f.run(f.child, pins)
  assert.equal(first.entities.length, 30)
  assert.equal(first.page.nextOffset, 30)
  assert.equal(first.page.totalEntities, 47)
  const next = await f.run(f.child, { ...pins, offset: first.page.nextOffset })
  assert.equal(next.page.nextOffset, null)
  assert.deepEqual([...first.entities, ...next.entities], entities, 'paging preserves full fields and original evidence')
  assert.equal((await f.run(f.child, { ...pins, limit: 47 })).entities.length, 47, 'an explicit larger page remains available')
  await assert.rejects(f.run(f.child, { ...pins, limit: 101 }), /limit/)
  assert.ok(f.reads.every(request => request.projectId === projectId && request.revision === pins.revision))
})
test('registered read tool executes through a child native binding without exposing mutation methods', async () => {
  const { child, run, reads } = fixture()
  let tool
  registerKnowledgeQueryTool({ tools: { register: definition => { tool = definition } } }, { queryStoredKnowledge: run })
  assert.equal(tool.name, 'design_query_knowledge')
  assert.match(tool.parameters.properties.text.description, /case-insensitive literal substring/)
  assert.match(tool.parameters.properties.text.description, /Spaces are literal/)
  assert.match(tool.parameters.properties.text.description, /not tokenized or vector search/)
  assert.match(tool.parameters.properties.sourceFiles.description, /exact provenance\.evidence\[\]\.source/)
  assert.match(tool.parameters.properties.sourceFiles.description, /do not add.*design_files\//)
  assert.match(tool.description, /Zero matches.*do not prove.*index.*embedding/)
  assert.match(tool.description, /sourceReadRequired.*source verification/)
  assert.match(tool.description, /design_knowledge_status/)
  assert.equal(tool.parameters.source_root, undefined)
  assert.equal(tool.parameters.entities, undefined)
  assert.equal(tool.parameters.properties.designRoles, undefined)
  for (const name of ['relationMeanings', 'relationOrigins']) assert.ok(tool.parameters.properties[name])
  const result = await tool.execute({ text: 'scope' }, { agent: child, signal: new AbortController().signal })
  assert.equal(JSON.parse(result.content).revision, 'rev:8')
  assert.equal(reads[0].projectId, projectId)
  assert.equal(reads[0].text, 'scope')
  await tool.execute({project:projectId,checkpoint:'c',revision:'rev:7',relationMeanings:['references'],relationOrigins:['file']}, {agent:child})
  assert.deepEqual(reads[1].relationMeanings,['references'])
  assert.deepEqual(reads[1].relationOrigins,['file'])
  await assert.rejects(tool.execute({}, { signal: new AbortController().signal }), /calling Agent/)
})
test('ordinary native Knowledge queries have no plugin deadline and follow the caller cancellation signal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const parent = new AbortController()
  let tool, observedSignal, release, settled = false
  registerKnowledgeQueryTool({ tools: { register: definition => { tool = definition } } }, {
    queryStoredKnowledge: async (_agent, _args, signal) => { observedSignal = signal; return new Promise(resolve => { release = resolve }) },
  })
  const outcome = tool.execute({ text: 'source keyword' }, { agent: {}, signal: parent.signal }).then(
    value => { settled = true; return value },
    error => { settled = true; return error },
  )
  t.mock.timers.tick(300_001)
  await new Promise(setImmediate)
  assert.equal(settled, false, 'the query must not impose a fixed wall-clock deadline')
  assert.equal(observedSignal, parent.signal, 'the native caller owns cancellation')
  release({ entities: [], relations: [] })
  assert.deepEqual(JSON.parse((await outcome).content), { entities: [], relations: [] }, 'a read can still complete after five minutes')
  assert.equal(getEventListeners(parent.signal, 'abort').length, 0, 'a completed read removes its cancellation listener')
})

test('native Knowledge reads preserve cancellation and real read failures', async () => {
  const parent = new AbortController()
  const cancelled = cancellableKnowledgeQuery(async () => new Promise(() => {}), parent.signal)
  const rejected = assert.rejects(cancelled, /parent stopped/)
  assert.equal(getEventListeners(parent.signal, 'abort').length, 1)
  parent.abort(new Error('parent stopped'))
  await rejected
  assert.equal(getEventListeners(parent.signal, 'abort').length, 0, 'cancelled waits release their listener even when the read never settles')
  let started = false
  await assert.rejects(cancellableKnowledgeQuery(async () => { started = true }, parent.signal), /parent stopped/)
  assert.equal(started, false, 'an already cancelled caller does not start another read')
  const failure = new Error('storage read failed')
  await assert.rejects(cancellableKnowledgeQuery(async () => { throw failure }, new AbortController().signal), error => error === failure)
  await assert.rejects(cancellableKnowledgeQuery(async () => { throw failure }), error => error === failure)
})
test('first child and Worker queries use their actual native ancestor without model-copied pins', async () => {
  const { parent, child, reads, run } = fixture()
  const worker = { session: { header: { parentSession: 'producer' } },
    ctx: { agents: { get: id => id === 'producer' ? child : undefined } } }
  for (const caller of [parent, child, worker]) {
    const result = await run(caller, { text: 'scope' })
    assert.equal(result.project, projectId)
    assert.equal(result.checkpoint, 'c')
    assert.equal(result.revision, 'rev:8')
  }
  assert.ok(reads.every(read => read.projectId === projectId && read.revision === 'rev:8' && read.text === 'scope'))
})
test('foreign project, stale checkpoint and unpinned continuation fail before reading', async () => {
  const { parent, child, reads, run } = fixture()
  for (const args of [{ project: 'other', checkpoint: 'c', revision: 'rev:7' }, { project: projectId, checkpoint: 'old', revision: 'rev:7' }]) {
    await assert.rejects(run(child, args), /pins|binding/)
  }
  await assert.rejects(run(parent, { offset: 20 }), /pinned revision/)
  await assert.rejects(run(child, { offset: 20 }), /pinned revision/)
  assert.equal(reads.length, 0)
  assert.equal((await run(parent, {})).revision, 'rev:8')
})
test('unbound or cyclic native ancestry cannot fall back to an arbitrary project', async () => {
  const { child, receiver, run } = fixture()
  receiver.selectedProjectForAgent = async () => undefined
  child.ctx.agents.get = () => child
  await assert.rejects(run(child, { project: 'p', checkpoint: 'c', revision: 'rev:7' }), /Cyclic/)
  child.ctx.agents.get = () => undefined
  await assert.rejects(run(child, { project: 'p', checkpoint: 'c', revision: 'rev:7' }), /No selected/)
})
test('late query result is rejected after project switch, checkpoint change or cancellation', async () => {
  for (const variant of ['selection', 'checkpoint', 'cancel']) {
    const { parent, receiver, service, run } = fixture()
    let release, entered
    const gate = new Promise(resolve => { release = resolve })
    const reading = new Promise(resolve => { entered = resolve })
    const query = service.query
    service.query = async args => { entered(); await gate; return query(args) }
    const abort = new AbortController()
    const pending = run(parent, {}, abort.signal)
    await reading
    if (variant === 'selection') receiver.assertProjectSelection = () => { throw new Error('selection changed') }
    if (variant === 'checkpoint') receiver.projects.status = async () => ({ lastCheckpoint: 'new' })
    if (variant === 'cancel') abort.abort()
    const rejected = assert.rejects(pending, /changed|abort/i)
    release()
    await rejected
  }
})

test('three distinct review/publication/current commits query one exact graph only after real Design evidence proof', async t => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-review-pins-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = async (...args) => {
    const result = await nodeDesignProjectSpawn({ argv: ['git', ...args], cwd: root })
    assert.equal(result.exitCode, 0, result.stderr)
    return result.stdout.trim()
  }
  await git('init', '--quiet')
  await git('config', '--local', 'user.name', 'Knowledge fixture')
  await git('config', '--local', 'user.email', 'knowledge@invalid')
  await mkdir(join(root, 'design_files', 'flow_design'), { recursive: true })
  await writeFile(join(root, 'project.json'), JSON.stringify({ kit: { name: 'fixture', version: '1.0' } }))
  const factPath = join(root, 'design_files', 'flow_design.json')
  const artifactPath = join(root, 'design_files', 'flow_design', 'flow.bpmn')
  await writeFile(factPath, JSON.stringify({ description: 'Canonical fact', artifact: 'flow_design/flow.bpmn' }))
  await writeFile(artifactPath, '<flow id="original"/>')
  const commit = async label => { await git('add', '.'); await git('commit', '--quiet', '--allow-empty', '-m', label); return git('rev-parse', 'HEAD') }
  const reviewCommit = await commit('review f5e7 shape')
  const publicationCommit = await commit('publication 6f920 shape')
  let head = await commit('current 1882 shape')
  assert.equal(new Set([reviewCommit, publicationCommit, head]).size, 3)
  // Source-level real Git proof; the integrated built native worker has its
  // own boundary. No worker build or Host profile is needed for this fixture.
  const store = new DesignFilesStore(nodeFs, new GitVersioning(nodeDesignProjectSpawn, root, 'design_files', false, 'cli'), join(root, 'design_files'))
  assert.equal(await store.designEvidenceRevisionAt(reviewCommit), await store.designEvidenceRevisionAt(publicationCommit))
  const f = fixture()
  const publication = { schemaVersion: 1, key: 'k', edges: 'e', checkpoint: publicationCommit, revision: 'rev:7', warnings: [] }
  f.receiver.requireKnowledgeRuntime = () => ({ semantic: { publicationCache: () => ({ readSemanticCache: async () => JSON.stringify(publication) }) } })
  f.receiver.withSelectedKnowledge = async (_owner, fn) => fn(f.service, { projectId }, head)
  f.receiver.projects.status = async () => ({ lastCheckpoint: head })
  f.receiver.designFilesForProject = async () => store
  f.receiver.knowledgeSourceMatches = DesignService.prototype.knowledgeSourceMatches
  const entity = { id: 'fact', entityType: 'design-record', label: 'Fact', lifecycle: 'accepted',
    properties: { description: 'Canonical fact' }, provenance: { producer: 'design-file-projection', checkpoint: publicationCommit, evidence: [{ source: 'flow_design.json' }] } }
  f.service.query = async request => { f.reads.push(request); return { revision: request.revision, entities: [entity], relations: [] } }
  const args = { project: projectId, checkpoint: reviewCommit, revision: publication.revision, offset: 0, limit: 1 }
  const result = await f.run(f.child, args)
  assert.equal(result.checkpoint, reviewCommit, 'the request never changes to the publication pin')
  assert.equal(result.sourceCheckpoint, publicationCommit)
  assert.match(result.sourceEquivalence, /same verified Design evidence/)
  assert.equal(result.revision, publication.revision)
  assert.deepEqual(result.entities, [entity], 'complete properties and provenance survive the query')
  assert.equal(f.reads[0].revision, publication.revision)
  assert.equal((await f.run(f.child, { ...args, checkpoint: publicationCommit })).checkpoint, publicationCommit)
  const equivalentDefault = await f.run(f.parent, { text: 'Canonical', sourceFiles: ['flow_design.json'] })
  assert.equal(equivalentDefault.checkpoint, head)
  assert.equal(equivalentDefault.sourceCheckpoint, publicationCommit)
  assert.match(equivalentDefault.sourceEquivalence, /same verified Design evidence/)
  assert.equal(equivalentDefault.coverage, undefined)
  await assert.rejects(f.run(f.child, { ...args, revision: 'rev:wrong' }), /pins|publication/)
  await assert.rejects(f.run(f.child, { ...args, checkpoint: '0'.repeat(40), sourceEquivalent: true }), /pins|publication/)
  await writeFile(factPath, JSON.stringify({ description: 'Changed business fact', artifact: 'flow_design/flow.bpmn' }))
  head = await commit('changed source fact')
  assert.match(await git('show', `${head}:design_files/flow_design.json`), /Changed business fact/)
  // The actual Git source changed; the complete indexed publication did not.
  // Returning its old record is useful for discovery only, not a current fact.
  for (const pins of [{}, { project: projectId, checkpoint: head, revision: publication.revision, offset: 0 }]) {
    const historical = await f.run(f.parent, { ...pins, text: 'Canonical', sourceFiles: ['flow_design.json'] })
    assert.equal(historical.checkpoint, head)
    assert.equal(historical.sourceCheckpoint, publicationCommit)
    assert.equal(historical.sourceEquivalence, undefined)
    assert.equal(historical.coverage.basis, 'historical-snapshot')
    assert.equal(historical.coverage.semantic, 'not-asserted')
    assert.match(historical.coverage.note, /current original Design Files/)
    assert.equal(historical.revision, publication.revision)
    assert.deepEqual(historical.entities, [entity])
    assert.equal(f.reads.at(-1).revision, publication.revision, 'query reads the actual publication revision')
  }
  const reads = f.reads.length
  const changedFact = head
  head = await commit('head after changed fact')
  await assert.rejects(f.run(f.child, { ...args, checkpoint: changedFact }), /pins|publication/)
  await writeFile(factPath, JSON.stringify({ description: 'Canonical fact', artifact: 'flow_design/flow.bpmn' }))
  await writeFile(artifactPath, '<flow id="changed"/>')
  const changedArtifact = await commit('changed referenced artifact')
  head = await commit('head after changed artifact')
  await assert.rejects(f.run(f.child, { ...args, checkpoint: changedArtifact }), /pins|publication/)
  assert.equal(f.reads.length, reads, 'unproven historical queries never reach the provider')

  // A later complete refresh binds a new revision to the actual current source.
  publication.checkpoint = head
  publication.revision = 'rev:9'
  const refreshedEntity = { ...entity, properties: { description: 'Canonical fact', artifact: 'changed' },
    provenance: { ...entity.provenance, checkpoint: head } }
  f.service.query = async request => { f.reads.push(request); return { revision: request.revision, entities: [refreshedEntity], relations: [] } }
  const refreshed = await f.run(f.parent, { sourceFiles: ['flow_design.json'] })
  assert.equal(refreshed.checkpoint, head)
  assert.equal(refreshed.revision, 'rev:9')
  assert.equal(refreshed.coverage, undefined)
  assert.deepEqual(refreshed.entities, [refreshedEntity])
})

test('Knowledge final response budget includes source metadata and never returns a partial record', () => {
  const graph = { revision: 'rev:7', entities: [], relations: [] }
  const full = { ...graph, entities: [{ id: 'fact', properties: { text: '' } }] }
  const overhead = Buffer.byteLength(JSON.stringify(knowledgeReadResult(projectId, 'c', full)))
  full.entities[0].properties.text = 'x'.repeat(2 * 1024 * 1024 - overhead)
  assert.equal(Buffer.byteLength(JSON.stringify(knowledgeReadResult(projectId, 'c', full))), 2 * 1024 * 1024)
  assert.throws(() => knowledgeReadResult(projectId, 'c', full, { sourceCheckpoint: 's'.repeat(200) }), /response budget/)
  assert.throws(() => knowledgeReadResult(projectId, 'c', { ...graph, entities: [{ properties: { text: '中'.repeat(1024 * 1024) } }] }), /No partial result/)
})
