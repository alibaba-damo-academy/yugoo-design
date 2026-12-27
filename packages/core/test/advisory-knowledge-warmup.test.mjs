import test from 'node:test'
import assert from 'node:assert/strict'
import { loadDshTestRuntime } from './dsh-asar-test-loader.mjs'

const installedRuntime = process.env.DSH_TEST_WEB_ANCHOR || process.env.DSH_TEST_ASAR
  ? loadDshTestRuntime({ webAnchor: process.env.DSH_TEST_WEB_ANCHOR, asar: process.env.DSH_TEST_ASAR }) : undefined
test.after(() => installedRuntime?.close())

// Empty results still pass through the publication port before completion.
async function publishAdvisoryReview(_agent, review) {
  assert.deepEqual(review.advisories, [])
  return []
}

const { register } = await import('tsx/esm/api')
register()
const { DshAdvisoryScheduler } = await import('../src/dsh-advisory-plugin.ts')
const { default: DesignService } = await import('../src/design-service.ts')
const { OFFICIAL_GROUNDING_PROFILE, OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_REFLECTION_PROFILE } = await import('../src/official-advisory-profiles.ts')
const { readAdvisoryDesignKnowledge, advisoryKnowledgeModelContext } = await import('../src/advisory-knowledge.ts')

test('initial review carries shared graph metadata once without losing individual records or pins', async () => {
  const checkpoint = 'a'.repeat(40)
  const source = 'b'.repeat(40)
  const revision = 'rev:7'
  const common = 'ontology-v1:' + 'd'.repeat(64)
  const entities = ['one', 'two', 'three'].map((id, i) => ({
    id, entityType: 'record', label: id, lifecycle: 'observed',
    properties: { ontologyRevision: common, owner: 'forms', pointer: '/' + id,
      ...(i ? { optional: null } : {}), fields: [{ text: i === 2 ? 'changed' : 'same' }] },
    provenance: { producer: 'design-file-projection', checkpoint: source,
      evidence: [{ source: 'forms/forms.json', revision: source, locator: '/' + id }] },
  }))
  const relations = entities.map(({ id, provenance }, i) => ({
    id: 'rel-' + id, from: id, to: entities[(i + 1) % entities.length].id,
    relationType: 'contains', properties: {}, lifecycle: 'observed', provenance,
  }))
  const read = (entities, relations) => readAdvisoryDesignKnowledge({ project: '11111111-1111-4111-8111-111111111111', checkpoint }, {
    query: async () => ({ revision, entities, relations, page: { offset: 0, nextOffset: 3 } }),
  }, 3, {}, revision, source)
  const snapshot = await read(entities, relations)
  const original = snapshot.context
  const text = advisoryKnowledgeModelContext(snapshot)
  assert.ok(Buffer.byteLength(text) < Buffer.byteLength(original))
  assert.equal(text.split(common).length - 1, 1)
  const restored = JSON.parse(text)
  for (const kind of ['entities', 'relations']) {
    const shared = restored.sharedByAll[kind]
    for (const row of restored[kind]) {
      for (const [key, fields] of Object.entries(shared)) {
        assert.ok(Object.keys(fields).every(field => !Object.hasOwn(row[key], field)))
        Object.assign(row[key], fields)
      }
    }
  }
  delete restored.sharedByAll
  assert.deepEqual(restored, JSON.parse(original))
  assert.equal(snapshot.context, original)
  assert.equal(snapshot.graph.entities[0].properties.ontologyRevision, common)
  const single = await read(entities.slice(0, 1), [])
  assert.equal(advisoryKnowledgeModelContext(single), single.context)
})
const { DesignReviewPublicationQueue } = await import('../src/design-review-policy.ts')

function controlledReviewPreparation({ mode = 'auto', autoMergeWindowMs = 5, blockPreparation = true, blockStartedReview = false, withGraph = false } = {}) {
  const deferred = () => {
    let resolve
    const promise = new Promise(done => { resolve = done })
    return { promise, resolve }
  }
  const checkpoint = revision => String(revision).repeat(40)
  const fold = revision => ({ revision, records: [], snapshot: {
    latestDesignChange: { journalRevision: revision, commit: checkpoint(revision), skill: 'facts', kit: 'fixture', version: '1.0' },
    design: { facts: {} }, advisories: [], reviewCompletions: [],
  } })
  const preparationEntered = deferred(), preparationRelease = deferred(), firstStarted = deferred(), firstResultRelease = deferred(), latestCompleted = deferred()
  let policy = { mode, autoMergeWindowMs }, journal = fold(1)
  const queue = new DesignReviewPublicationQueue(policy)
  const agent = { id: `pre-child-${mode}-${blockStartedReview}`, status: 'idle', session: { events: [] } }
  const starts = [], completions = [], warnings = [], admissions = []
  const scheduler = new DshAdvisoryScheduler({ design: {
    kitForAgent: () => ({ name: 'fixture', version: '1.0' }),
    readReviewPolicy: async () => policy,
    readDesignJournal: async () => journal,
    projectForAgent: async () => ({ projectId: '11111111-1111-4111-8111-111111111111', root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
    ...(withGraph ? {
      advisoryDesignKnowledge: async (_agent, target) => readAdvisoryDesignKnowledge(target, {
        query: async () => ({ revision: 'rev:ready', entities: [], relations: [] }),
      }, 20, {}, 'rev:ready'),
      publishReviewKnowledge: async () => {},
    } : {}),
    reviewPublicationQueue: async (_agent, _profile, operation) => operation(queue),
    reusableAdvisoryEvidence: async (_agent, commit) => {
      if (commit === checkpoint(1) && blockPreparation) {
        preparationEntered.resolve()
        await preparationRelease.promise
      }
      return undefined
    },
    publishAdvisoryReview, refreshAdvisoryProjection: async () => {},
    recordAdvisoryReviewCompletion: async (_agent, completion) => {
      completions.push(completion)
      if (completion.commit === checkpoint(2)) latestCompleted.resolve()
    },
  }, subagents: {
    async start(_provider, request) {
      starts.push({ commit: request.reviewCommit, signal: request.signal, request })
      if (request.reviewCommit === checkpoint(1)) firstStarted.resolve()
      const result = (async () => {
        if (request.reviewCommit === checkpoint(1) && blockStartedReview) await firstResultRelease.promise
        return { stopReason: 'completed', structured: { schemaVersion: 1, inconsistencies: [] } }
      })()
      return { result, dispose: async () => {} }
    },
  }, warn: message => warnings.push(message) }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
  return { scheduler, agent, queue, starts, completions, warnings, admissions, checkpoint,
    preparationEntered, preparationRelease, firstStarted, firstResultRelease, latestCompleted,
    async publish(revision, nextMode = policy.mode) {
      policy = { ...policy, mode: nextMode }
      journal = fold(revision)
      await scheduler.notifyPublication(agent, journal, policy)
      admissions.push(queue.snapshot())
    },
    async due() {
      await scheduler.configureReviews(agent, policy)
      scheduler.requestReviews(agent, 1, [OFFICIAL_GROUNDING_PROFILE], policy)
    },
    async manual() {
      await scheduler.configureReviews(agent, policy)
      scheduler.requestManualReviews(agent, 1, [OFFICIAL_GROUNDING_PROFILE], 'human-pinned-review')
    },
    close() { preparationRelease.resolve(); firstResultRelease.resolve(); scheduler.dispose() },
  }
}

for (const source of ['subscription', 'due', 'due with zero window']) test(`new publication replaces an unstarted auto review from ${source}`, { timeout: 5_000 }, async () => {
  const f = controlledReviewPreparation({ autoMergeWindowMs: source === 'due with zero window' ? 0 : 5 })
  try {
    if (source === 'subscription') await f.publish(1)
    else await f.due()
    await f.preparationEntered.promise
    assert.equal(f.queue.size, 0, 'the old target was consumed before preparation yielded')
    assert.equal(f.starts.length, 0, 'no reviewer had started before the newer publication')
    await f.publish(2)
    assert.equal(f.queue.latest().checkpoint, f.checkpoint(2), 'the newest immutable target remains queued')
    assert.equal(f.admissions.at(-1).pending[0].mergeable, true)
    f.preparationRelease.resolve()
    await f.latestCompleted.promise
    assert.equal(f.starts.filter(start => start.commit === f.checkpoint(1)).length, 0,
      'obsolete auto publication must not start its reviewer after preparation yields to a newer auto target')
    assert.deepEqual(f.starts.map(start => start.commit), [f.checkpoint(2)])
    assert.deepEqual(f.completions.map(completion => completion.commit), [f.checkpoint(2)], 'skipping must not fabricate an old completion')
    assert.deepEqual(f.warnings, [])
  } finally { f.close() }
})

for (const nextMode of ['every-publication', 'auto']) test(`pre-child automatic publication preserves an originally FIFO target when current mode is ${nextMode}`, { timeout: 5_000 }, async () => {
  const f = controlledReviewPreparation({ mode: 'every-publication' })
  try {
    await f.publish(1)
    assert.equal(f.admissions[0].pending[0].mergeable, false, 'original admission is FIFO, regardless of later policy')
    await f.preparationEntered.promise
    await f.publish(2, nextMode)
    f.preparationRelease.resolve()
    await f.latestCompleted.promise
    assert.deepEqual(f.starts.map(start => start.commit), [f.checkpoint(1), f.checkpoint(2)])
    assert.ok(f.starts.every(start => !start.signal.aborted))
    assert.deepEqual(f.warnings, [])
  } finally { f.close() }
})

test('a superseded graph remains readable for FIFO advice but can no longer take observations', { timeout: 5_000 }, async () => {
  const f = controlledReviewPreparation({ mode: 'every-publication', withGraph: true })
  try {
    await f.publish(1)
    await f.preparationEntered.promise
    await f.publish(2)
    f.preparationRelease.resolve()
    await f.latestCompleted.promise
    assert.deepEqual(f.completions.map(c => c.commit), [f.checkpoint(1), f.checkpoint(2)])
    for (const { commit, request } of f.starts) {
      assert.match(request.prompt[0].text, /design_query_knowledge/)
      assert.equal('knowledgeRelations' in request.outputSchema.properties, commit === f.checkpoint(2))
    }
    assert.deepEqual(f.warnings, [])
  } finally { f.close() }
})

test('pre-child automatic publication does not supersede an explicit manual request', { timeout: 5_000 }, async () => {
  const f = controlledReviewPreparation()
  try {
    await f.manual()
    await f.preparationEntered.promise
    assert.equal(f.queue.size, 0, 'manual work has no automatic publication admission')
    await f.publish(2)
    f.preparationRelease.resolve()
    await f.latestCompleted.promise
    assert.deepEqual(f.starts.map(start => start.commit), [f.checkpoint(1), f.checkpoint(2)])
    assert.ok(f.starts.every(start => !start.signal.aborted))
    assert.deepEqual(f.warnings, [])
  } finally { f.close() }
})

test('pre-child automatic publication leaves an already-started healthy reviewer finite', { timeout: 5_000 }, async () => {
  const f = controlledReviewPreparation({ blockPreparation: false, blockStartedReview: true })
  try {
    await f.publish(1)
    await f.firstStarted.promise
    await f.publish(2)
    assert.equal(f.starts.length, 1, 'a newer target does not create a concurrent same-profile reviewer')
    assert.equal(f.starts[0].signal.aborted, false, 'a healthy started reviewer must not be cancelled')
    f.firstResultRelease.resolve()
    await f.latestCompleted.promise
    assert.deepEqual(f.starts.map(start => start.commit), [f.checkpoint(1), f.checkpoint(2)])
    assert.ok(f.starts.every(start => !start.signal.aborted))
    assert.deepEqual(f.warnings, [])
  } finally { f.close() }
})

test('oversized KAG pin metadata falls back explicitly without counting the captured graph as used', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111'
  const change = { journalRevision: 5, commit: 'a'.repeat(40), kit: 'fixture', version: '1.0' }
  const revision = 'rev:' + 'x'.repeat(32768)
  const knowledge = await readAdvisoryDesignKnowledge({ project: projectId, checkpoint: change.commit }, {
    revision: async () => revision, query: async () => ({ revision, entities: [], relations: [] }),
  }, 20)
  const completions = []
  let prompt
  const scheduler = new DshAdvisoryScheduler({
    design: {
      advisoryDesignKnowledge: async () => knowledge,
      kitForAgent: () => ({ name: 'fixture', version: '1.0' }),
      readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
      projectForAgent: async () => ({ projectId, root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
      publishAdvisoryReview, refreshAdvisoryProjection: async () => {},
      recordAdvisoryReviewCompletion: async (_agent, completion) => { completions.push(completion) },
    },
    subagents: { start: async (_provider, request) => {
      prompt = request.prompt[0].text
      assert.equal(request.knowledgeContext, undefined)
      return { result: Promise.resolve({ stopReason: 'completed', structured: { schemaVersion: 1, inconsistencies: [] } }), dispose: async () => {} }
    } },
    warn: message => assert.fail(message),
  }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    await scheduler.runProfile({ id: 'oversized-pins', status: 'idle', session: { events: [] } }, OFFICIAL_GROUNDING_PROFILE, 5, new AbortController().signal, () => {})
    assert.doesNotMatch(prompt, /Stored Design KAG|knowledgeDocumentRef/)
    assert.match(prompt, /knowledge-fallback.*read-error/)
    assert.equal(completions.length, 1)
    assert.equal(completions[0].knowledgeUsed, false)
    assert.equal(completions[0].fallbackReason, 'read-error')
    assert.equal(completions[0].knowledgeSourceCheckpoint, undefined)
  } finally { scheduler.dispose() }
})

for (const observed of [false, true, undefined]) test(`KAG completion follows the native read observation, not snapshot availability (${observed})`, async () => {
  const projectId = '11111111-1111-4111-8111-111111111111'
  const change = { journalRevision: 5, commit: 'a'.repeat(40), kit: 'fixture', version: '1.0' }
  const knowledge = await readAdvisoryDesignKnowledge({ project: projectId, checkpoint: change.commit }, {
    query: async () => ({ revision: 'rev:1', entities: [{ id: 'large', properties: { text: 'evidence '.repeat(5000) },
      provenance: { producer: 'design-file-projection', checkpoint: change.commit } }], relations: [] }),
  }, 20, {}, 'rev:1')
  const completions = []
  const scheduler = new DshAdvisoryScheduler({
    design: {
      advisoryDesignKnowledge: async () => knowledge,
      kitForAgent: () => ({ name: 'fixture', version: '1.0' }),
      readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
      projectForAgent: async () => ({ projectId, root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
      publishAdvisoryReview, refreshAdvisoryProjection: async () => {},
      recordAdvisoryReviewCompletion: async (_agent, completion) => { completions.push(completion) },
    },
    subagents: { start: async (_provider, request) => {
      assert.equal(JSON.parse(request.knowledgeContext).coverage.status, 'not-inlined')
      const prompt = request.prompt[0].text
      const input = JSON.parse(prompt.split('Pinned input:\n')[1].split('\n')[0])
      assert.equal(input.knowledgeDocumentRef, knowledge.documentRef)
      assert.equal(prompt.split(knowledge.documentRef).length, 2, 'only the review input carries the document locator')
      assert.match(prompt, /pass knowledgeRevision as revision/)
      return { result: Promise.resolve({ stopReason: 'completed', structured: { schemaVersion: 1, inconsistencies: [] },
        ...(observed === undefined ? {} : { knowledgeUsed: observed }) }), dispose: async () => {} }
    } },
    warn: message => assert.fail(message),
  }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    await scheduler.runProfile({ id: 'knowledge-observation', status: 'idle', session: { events: [] } },
      OFFICIAL_GROUNDING_PROFILE, 5, new AbortController().signal, () => {})
    assert.equal(completions.length, 1)
    assert.equal(completions[0].knowledgeUsed, observed === true)
    assert.equal(completions[0].knowledgeSourceCheckpoint, observed === true ? change.commit : undefined)
    assert.equal(completions[0].fallbackReason, observed === true ? undefined : 'read-not-observed')
  } finally { scheduler.dispose() }
})

test('warmup validates the current selection and the change from one Journal read', async () => {
  const agent = { id: 'warming' }
  const change = { journalRevision: 6, commit: 'a'.repeat(40), kit: 'fixture', version: '1.0' }
  for (const scenario of ['ready', 'reset', 'changed Kit', 'different source Kit', 'changed on refresh']) {
    let kit = { name: 'fixture', version: '1.0' }, reads = 0, projects = 0, queries = 0
    const scheduler = new DshAdvisoryScheduler({ design: {
      kitForAgent: () => kit,
      readDesignJournal: async () => {
        reads++
        if (scenario === 'reset') scheduler.reset(agent)
        if (scenario === 'changed Kit') kit = { ...kit, version: '2.0' }
        return { snapshot: { latestDesignChange: scenario === 'different source Kit' ? { ...change, kit: 'other' } : change } }
      },
      projectForAgent: async () => {
        projects++
        if (scenario === 'changed on refresh') kit = { ...kit, version: '2.0' }
        return { projectId: 'project' }
      },
      advisoryDesignKnowledge: async () => { queries++ },
    }, warn: assert.fail }, {})
    try {
      await scheduler.startKnowledgeWarmup(agent, 6)
      const expected = scenario === 'ready' ? [1, 1, 1] : scenario === 'changed on refresh' ? [1, 1, 0] : [1, 0, 0]
      assert.deepEqual([reads, projects, queries], expected, scenario)
    } finally { scheduler.dispose() }
  }
})

for (const scenario of ['none', 'add', 'retract', 'stale', 'reset', 'read error', 'no publisher', 'no warmup', 'equivalent source']) {
  test(`optional knowledge writeback cannot fail a completed review: ${scenario}`, async () => {
    const agent = { id: 'writeback', status: 'idle', session: { events: [] } }
    const projectId = '11111111-1111-4111-8111-111111111111'
    const change = { journalRevision: 6, commit: 'a'.repeat(40), kit: 'fixture', version: '1.0' }
    const journal = { snapshot: { latestDesignChange: change, design: {}, advisories: [] } }
    const knowledge = await readAdvisoryDesignKnowledge({ project: projectId, checkpoint: change.commit }, {
      query: async () => ({ revision: 'rev:ready', entities: [], relations: [] }),
    }, 20, {}, 'rev:ready')
    const evidence = [0, 1].map(i => ({ source: 'saved.json', locator: `/fields/${i}`, quote: 'saved evidence' }))
    const structured = { schemaVersion: 1, inconsistencies: [] }
    if (scenario === 'retract') structured.knowledgeRetractions = [{ relationId: 'r', reason: 'saved correction', evidence }]
    else if (scenario !== 'none') structured.knowledgeRelations = [
      { from: 'a', to: 'b', relationType: 'supports', summary: 'Both saved fields support the relation.', evidence },
    ]
    const manifest = { project: projectId, checkpoint: change.commit, kit: { name: change.kit, version: change.version }, facetRefs: [] }
    let completions = 0, checks = 0, submitted, prepared
    const writes = [], warnings = []
    const scheduler = new DshAdvisoryScheduler({ design: {
      kitForAgent: () => ({ name: change.kit, version: change.version }),
      readDesignJournal: async () => {
        if (!completions) return journal
        checks++
        if (scenario === 'read error') throw new Error('writeback journal unavailable')
        if (scenario === 'reset') scheduler.reset(agent)
        if (scenario === 'stale') return { snapshot: { latestDesignChange: { ...change, journalRevision: 7 } } }
        return journal
      },
      projectForAgent: async () => ({ projectId, root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
      advisoryDesignKnowledge: async () => scenario === 'equivalent source' ? { ...knowledge, sourceCheckpoint: 'b'.repeat(40) } : knowledge,
      publishReviewKnowledge: scenario === 'no publisher' ? undefined : async (_agent, _graph, _role, added, _signal, removed) => {
        writes.push([added.length, removed?.length ?? 0])
      },
      publishAdvisoryReview, refreshAdvisoryProjection: async () => {},
      recordAdvisoryReviewCompletion: async () => { completions++ },
    }, subagents: { start: async (_provider, request) => {
      submitted = request
      prepared = { ...request.prepareEvidence({ manifest }) }
      return { result: Promise.resolve({ stopReason: 'completed', structured }), dispose: async () => {} }
    } }, warn: message => warnings.push(message) }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
    try {
      if (scenario !== 'no warmup') await scheduler.startKnowledgeWarmup(agent, 6)
      await scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, 6, new AbortController().signal,
        () => {}, undefined, undefined, { target: { journal }, mergeable: true, reuseUnchanged: true })
      await new Promise(resolve => setImmediate(resolve))
      const writable = !['no publisher', 'no warmup', 'equivalent source'].includes(scenario)
      assert.ok(submitted.knowledgeContext)
      if (scenario === 'reset') {
        const afterReset = submitted.prepareEvidence({ manifest })
        assert.doesNotMatch(afterReset.prompt[0].text, /knowledgeRelations|knowledgeRetractions/)
        assert.equal('knowledgeRelations' in afterReset.outputSchema.properties, false)
      }
      for (const request of [submitted, prepared]) {
        const body = request.prompt[0].text
        assert.match(body, /design_query_knowledge/)
        assert.match(body, /Similarity is only a candidate/)
        assert.equal((JSON.stringify([body, request.outputSchema]).match(/Core vocabulary:/g) ?? []).length, 1)
        assert.equal(body.includes('emit a bounded raw type'), writable)
        assert.match(body, /Isolated nodes are not by themselves design defects/)
        for (const field of ['knowledgeRelations', 'knowledgeRetractions']) {
          assert.equal(field in request.outputSchema.properties, writable)
          assert.equal(body.includes(field), writable)
        }
      }
      assert.equal(completions, 1)
      assert.equal(checks, ['none', 'no publisher', 'no warmup', 'equivalent source'].includes(scenario) ? 0 : 1)
      assert.deepEqual(writes, scenario === 'add' ? [[1, 0]] : scenario === 'retract' ? [[0, 1]] : [])
      if (scenario === 'read error') assert.match(warnings.join(' '), /writeback journal unavailable/)
      else assert.deepEqual(warnings, [])
    } finally { scheduler.dispose() }
  })
}

test('review dispatch reuses one revision warmup instead of queueing a second KAG read', async () => {
  const history = [{ type: 'tool/call', data: { callId: 'foreground', name: 'run_design_skill', arguments: JSON.stringify({ name: 'research', brief: 'Current research intent' }) } }]
  const agent = { id: 'agent-1', status: 'running', session: { snapshotEvents() { return history } } }
  const change = { journalRevision: 3, commit: 'checkpoint-3', kit: 'web_app', version: '1.0' }
  let reads = 0, starts = 0
  const knowledge = { project: 'project-1', checkpoint: change.commit, graph: { entities: [] }, context: '{}' }
  const scheduler = new DshAdvisoryScheduler({
    design: {
      advisoryDesignKnowledge: async (_agent, target) => { assert.deepEqual(target, { project: 'project-1', checkpoint: change.commit }); reads += 1; return knowledge },
      kitForAgent: () => ({ name: 'web_app', version: '1.0' }),
      readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
      projectForAgent: async () => ({ projectId: 'project-1', root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
    },
    subagents: { start: async (_provider, request) => {
      starts += 1
      assert.match(JSON.stringify(request.prompt), /Current research intent/)
      throw new Error('stop before reviewer execution')
    } },
    warn: () => {},
  }, { debounceMs: 0, profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    scheduler.startKnowledgeWarmup(agent, change.journalRevision)
    await assert.rejects(scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, change.journalRevision,
      new AbortController().signal, () => {}), /stop before reviewer execution/)
    assert.equal(reads, 1, 'the bounded dispatch must await the existing KAG promise')
    assert.equal(starts, 1)
  } finally { scheduler.dispose() }
})

for (const initial of ['unavailable', 'error', 'ready']) test(`later same-revision review uses available Knowledge after a settled ${initial} warmup`, async () => {
  const agent = { id: `agent-settled-${initial}`, status: 'idle', session: { events: [] } }
  const projectId = '11111111-1111-4111-8111-111111111111'
  const change = { journalRevision: 6, commit: 'a'.repeat(40), kit: 'fixture', version: '1.0' }
  const target = { project: projectId, checkpoint: change.commit }
  const knowledge = await readAdvisoryDesignKnowledge(target, {
    query: async () => ({ revision: 'rev:ready', entities: [], relations: [] }),
  }, 20, {}, 'rev:ready')
  const completions = [], warnings = []
  let reads = 0, deliveredContext, prompt
  const scheduler = new DshAdvisoryScheduler({
    design: {
      advisoryDesignKnowledge: async (_agent, selection) => {
        assert.deepEqual(selection, target)
        reads += 1
        if (reads === 1 && initial === 'unavailable') return undefined
        if (reads === 1 && initial === 'error') throw new Error('provider temporarily unavailable')
        return knowledge
      },
      kitForAgent: () => ({ name: 'fixture', version: '1.0' }),
      readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
      projectForAgent: async () => ({ projectId, root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
      publishAdvisoryReview, refreshAdvisoryProjection: async () => {},
      recordAdvisoryReviewCompletion: async (_agent, completion) => { completions.push(completion) },
    },
    subagents: { start: async (_provider, request) => {
      deliveredContext = request.knowledgeContext
      prompt = request.prompt[0].text
      return { result: Promise.resolve({ stopReason: 'completed', structured: { schemaVersion: 1, inconsistencies: [] },
        knowledgeUsed: true }), dispose: async () => {} }
    } },
    warn: message => warnings.push(message),
  }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    // Finish the original attempt before Knowledge becomes available to the later review.
    await scheduler.startKnowledgeWarmup(agent, change.journalRevision)
    assert.equal(reads, 1)
    await scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, change.journalRevision,
      new AbortController().signal, () => {})
    assert.equal(reads, initial === 'ready' ? 1 : 2, 'reuse a successful snapshot, but refresh a settled miss')
    assert.equal(deliveredContext, knowledge.context)
    assert.doesNotMatch(prompt, /knowledge-fallback/)
    assert.equal(completions.length, 1)
    assert.equal(completions[0].knowledgeUsed, true)
    assert.equal(completions[0].knowledgeSourceCheckpoint, change.commit)
    assert.equal(completions[0].fallbackReason, undefined)
    assert.equal(warnings.length, initial === 'error' ? 1 : 0)
    if (initial === 'error') assert.match(warnings[0], /provider temporarily unavailable/)
  } finally { scheduler.dispose() }
})

for (const initial of ['settled miss', 'recovered queue', 'in-flight error', 'in-flight mismatch', 'new revision', 'all cancelled', 'review before warmup']) {
  test(`independent reviews share only a live Knowledge read after ${initial}`, async () => {
    const agent = { id: 'shared-reader', status: 'idle', session: { events: [] } }
    const project = '11111111-1111-4111-8111-111111111111'
    const change = { journalRevision: 6, commit: 'a'.repeat(40), kit: 'fixture', version: '1.0' }
    const journal = { snapshot: { latestDesignChange: change, design: {}, advisories: [] } }
    const target = { project, checkpoint: change.commit }
    const knowledge = await readAdvisoryDesignKnowledge(target, {
      query: async () => ({ revision: 'rev:ready', entities: [], relations: [] }),
    }, 20, {}, 'rev:ready')
    const gate = Promise.withResolvers()
    const profiles = [OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE]
    const reads = [], receipts = [], contexts = []
    const scheduler = new DshAdvisoryScheduler({
      design: {
        kitForAgent: () => ({ name: 'fixture', version: '1.0' }),
        readDesignJournal: async () => journal,
        projectForAgent: async () => ({ projectId: project, root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
        advisoryDesignKnowledge: async (_agent, selection, signal) => {
          reads.push({ selection, signal })
          if (reads.length === 1 && initial === 'settled miss') return undefined
          if (receipts.length) return knowledge
          await gate.promise
          if (initial === 'in-flight error') throw new Error('reading provider failed')
          if (initial === 'in-flight mismatch') return { ...knowledge, checkpoint: 'b'.repeat(40) }
          return knowledge
        },
        publishAdvisoryReview, refreshAdvisoryProjection: async () => {},
        recordAdvisoryReviewCompletion: async (_agent, completion) => { receipts.push(completion) },
      },
      subagents: { start: async (_provider, request) => {
        contexts.push(request.knowledgeContext)
        return { result: Promise.resolve({ stopReason: 'completed', structured: { schemaVersion: 1,
          ...(request.label.endsWith(OFFICIAL_REFLECTION_PROFILE) ? { researchNeeds: [] } : { inconsistencies: [] }) },
          knowledgeUsed: !!request.knowledgeContext }), dispose: async () => {} }
      } },
      warn: () => {},
    }, { profiles })
    const run = (profile = OFFICIAL_GROUNDING_PROFILE, controller = new AbortController()) => scheduler.runProfile(agent, profile,
      6, controller.signal, () => {}, undefined, undefined, { target: { journal }, mergeable: true, reuseUnchanged: true })
    try {
      if (initial === 'settled miss') await scheduler.startKnowledgeWarmup(agent, 6)
      else if (initial === 'all cancelled') {
        const only = new AbortController()
        const abandoned = run(OFFICIAL_GROUNDING_PROFILE, only)
        await new Promise(resolve => setImmediate(resolve))
        only.abort()
        await abandoned
        assert.equal(reads[0].signal.aborted, true)
      } else if (initial !== 'recovered queue' && initial !== 'review before warmup') {
        scheduler.startKnowledgeWarmup(agent, 6)
        await new Promise(resolve => setImmediate(resolve))
      }
      const cancelled = new AbortController()
      const pending = [run(OFFICIAL_ALIGNMENT_PROFILE, cancelled), run(), run(OFFICIAL_REFLECTION_PROFILE)]
      await new Promise(resolve => setImmediate(resolve))
      if (initial === 'review before warmup') {
        scheduler.startKnowledgeWarmup(agent, 6)
        await new Promise(resolve => setImmediate(resolve))
      }
      cancelled.abort()
      await pending[0]
      const shared = reads.at(-1)
      if (initial === 'new revision') {
        // A new publication supersedes speculative work but the admitted FIFO still owns its read.
        scheduler.startKnowledgeWarmup(agent, 7)
        assert.equal(shared.signal.aborted, false)
      }
      gate.resolve()
      await Promise.all(pending)
      const fresh = initial === 'settled miss' || initial === 'all cancelled'
      assert.deepEqual(reads.map(r => r.selection), fresh ? [target, target] : [target])
      assert.equal(shared.signal.aborted, false)
      const fallback = { 'in-flight error': 'read-error', 'in-flight mismatch': 'checkpoint-mismatch' }[initial]
      assert.deepEqual(receipts.map(r => r.profile).sort(), profiles.slice(1).sort())
      assert.deepEqual(receipts.map(r => r.fallbackReason), [fallback, fallback])
      const expected = fallback ? undefined : knowledge.context
      assert.deepEqual(contexts, [expected, expected])
      if (fallback || initial === 'review before warmup') {
        await run()
        assert.equal(reads.length, fallback ? 2 : 1)
        assert.equal(contexts.at(-1), knowledge.context)
      }
    } finally { gate.resolve(); scheduler.dispose() }
  })
}

test('snapshot publication and retiring the in-flight read leave no gap for another reader', async () => {
  const agent = { id: 'warmup-handoff' }
  const target = { project: '11111111-1111-4111-8111-111111111111', checkpoint: 'a'.repeat(40) }
  const change = { journalRevision: 6, commit: target.checkpoint, kit: 'fixture', version: '1.0' }
  const snapshot = await readAdvisoryDesignKnowledge(target, {
    query: async () => ({ revision: 'rev:ready', entities: [], relations: [] }),
  }, 20, {}, 'rev:ready')
  const gate = Promise.withResolvers()
  let calls = 0
  const scheduler = new DshAdvisoryScheduler({ design: {
    kitForAgent: () => ({ name: change.kit, version: change.version }),
    readDesignJournal: async () => ({ snapshot: { latestDesignChange: change } }),
    projectForAgent: async () => ({ projectId: target.project }),
    advisoryDesignKnowledge: async () => ++calls === 1 ? gate.promise : undefined,
  }, warn: assert.fail }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    const read = () => scheduler.readKnowledge(agent, 6, target, new AbortController().signal)
    const first = read()
    const warmup = scheduler.startKnowledgeWarmup(agent, 6)
    await new Promise(resolve => setImmediate(resolve))
    gate.resolve(snapshot)
    // Admit a reader at every microtask boundary spanning provider settlement.
    const readers = [first]
    for (let i = 0; i < 12; i++) {
      await Promise.resolve()
      readers.push(read())
    }
    await warmup
    const values = await Promise.all(readers)
    assert.equal(calls, 1)
    assert.ok(values.every(value => value === snapshot))
  } finally { gate.resolve(snapshot); scheduler.dispose() }
})

test('slow KAG warmup falls back to Design Files without a second queued read', async () => {
  const agent = { id: 'agent-slow', status: 'idle', session: { events: [] } }
  const change = { journalRevision: 4, commit: 'checkpoint-4', kit: 'web_app', version: '1.0' }
  let reads = 0, starts = 0
  const scheduler = new DshAdvisoryScheduler({
    design: {
      advisoryDesignKnowledge: async () => { reads += 1; return new Promise(() => {}) },
      kitForAgent: () => ({ name: 'web_app', version: '1.0' }),
      readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
      projectForAgent: async () => ({ projectId: 'project-1', root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
    },
    subagents: { start: async () => { starts += 1; throw new Error('stop before reviewer execution') } },
    warn: () => {},
  }, { debounceMs: 0, knowledgeReadTimeoutMs: 50, profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    scheduler.startKnowledgeWarmup(agent, change.journalRevision)
    const began = Date.now()
    await assert.rejects(scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, change.journalRevision,
      new AbortController().signal, () => {}), /stop before reviewer execution/)
    assert.ok(Date.now() - began < 1_000, 'KAG cannot hold review dispatch indefinitely')
    assert.equal(reads, 1)
    assert.equal(starts, 1, 'reviewer still starts from pinned Design Files')
  } finally { scheduler.dispose() }
})

test('manual recheck does not duplicate active work or consume a no-op request id', async () => {
  const agent = { id: 'agent-manual', status: 'idle', session: { events: [] } }
  const scheduler = new DshAdvisoryScheduler({
    design: { kitForAgent: () => ({ name: 'web_app', version: '1.0' }) },
    subagents: {}, warn: () => {},
  }, { debounceMs: 0, profiles: [OFFICIAL_GROUNDING_PROFILE] })
  const runs = []
  let releaseFirst
  scheduler.runProfile = async (_agent, _profile, revision, _signal, _onStarted, request, onCompleted) => {
    runs.push({ revision, attemptId:request?.requestId })
    if (runs.length === 1) await new Promise(resolve => { releaseFirst = resolve })
    onCompleted?.()
  }
  const waitFor = async (predicate) => {
    for (let i = 0; i < 100 && !predicate(); i += 1) await new Promise(resolve => setTimeout(resolve, 5))
    assert.ok(predicate(), 'scheduler did not reach the expected phase')
  }
  try {
    assert.deepEqual(scheduler.requestManualReviews(agent, 7, [OFFICIAL_GROUNDING_PROFILE], 'request-1'), [OFFICIAL_GROUNDING_PROFILE])
    await waitFor(() => runs.length === 1)
    assert.deepEqual(scheduler.requestManualReviews(agent, 7, [OFFICIAL_GROUNDING_PROFILE], 'request-1'), [])
    assert.throws(() => scheduler.requestManualReviews(agent, 8, [OFFICIAL_GROUNDING_PROFILE], 'request-1'), /cannot change target/)
    assert.deepEqual(scheduler.requestManualReviews(agent, 7, [OFFICIAL_GROUNDING_PROFILE], 'request-2'), [], 'active same-target work is not duplicated')
    releaseFirst()
    await waitFor(() => scheduler.status(agent).phase === 'idle')
    assert.deepEqual(scheduler.requestManualReviews(agent, 7, [OFFICIAL_GROUNDING_PROFILE], 'request-2'), [OFFICIAL_GROUNDING_PROFILE], 'a noop during active work did not falsely consume this request')
    await waitFor(() => runs.length === 2)
    await waitFor(() => scheduler.status(agent).phase === 'idle')
    assert.deepEqual(scheduler.requestManualReviews(agent, 7, [OFFICIAL_GROUNDING_PROFILE], 'request-2'), [], 'a genuinely admitted request is idempotent')
    assert.deepEqual(scheduler.requestManualReviews(agent, 7, [OFFICIAL_GROUNDING_PROFILE], 'request-3'), [OFFICIAL_GROUNDING_PROFILE])
    await waitFor(() => runs.length === 3)
    assert.deepEqual(runs, [{ revision: 7, attemptId: 'request-1' }, { revision: 7, attemptId: 'request-2' }, { revision: 7, attemptId: 'request-3' }])
  } finally { scheduler.dispose() }
})

test('failed manual attempt leaves its request id retryable', async () => {
  const agent = { id: 'agent-retry', status: 'idle', session: { events: [] } }
  const scheduler = new DshAdvisoryScheduler({ design: { kitForAgent: () => ({ name: 'web_app', version: '1.0' }) },
    subagents: {}, warn: () => {} }, { debounceMs: 0, profiles: [OFFICIAL_GROUNDING_PROFILE] })
  let attempts = 0
  scheduler.runProfile = async (_agent, _profile, _revision, _signal, _onStarted, _attemptId, onCompleted) => {
    attempts += 1
    if (attempts === 1) throw new Error('reviewer failed')
    onCompleted?.()
  }
  const waitFor = async (predicate) => {
    for (let i = 0; i < 100 && !predicate(); i += 1) await new Promise(resolve => setTimeout(resolve, 5))
    assert.ok(predicate())
  }
  try {
    assert.deepEqual(scheduler.requestManualReviews(agent, 11, [OFFICIAL_GROUNDING_PROFILE], 'same-request'), [OFFICIAL_GROUNDING_PROFILE])
    await waitFor(() => scheduler.status(agent).phase === 'failed')
    assert.deepEqual(scheduler.requestManualReviews(agent, 11, [OFFICIAL_GROUNDING_PROFILE], 'same-request'), [OFFICIAL_GROUNDING_PROFILE])
    await waitFor(() => attempts === 2 && scheduler.status(agent).phase === 'idle')
    assert.deepEqual(scheduler.requestManualReviews(agent, 11, [OFFICIAL_GROUNDING_PROFILE], 'same-request'), [])
  } finally { scheduler.dispose() }
})

test('GRA reads the admitted target without journal or HEAD scans, preserving source equivalence and binding checks', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111'
  let head = 'head-derived', reviewCommit = 'review-commit', publicationCommit = 'published-commit'
  let equal = true, mutateHeadDuringQuery = false
  let mutateJournalDuringQuery = false, mutateKitDuringQuery = false, mutateSelectionDuringQuery = false
  let kitVersion = '1.0', selectedProject = projectId
  const comparisons = []
  const publication = () => JSON.stringify({ schemaVersion: 1, key: 'k', edges: 'e', checkpoint: publicationCommit, revision: 'rev:7', warnings: [] })
  const receiver = {
    selectionForAgent: () => ({ projectId: selectedProject }),
    projects: { require: async () => ({ projectId, kit: { name: 'fixture', version: kitVersion } }) },
    assertProjectSelection(_agent, id) { if (id !== selectedProject) throw new Error('project selection changed') },
    journalMutations: new Map(),
    journals: { read: async () => { throw new Error('reader must not scan journal') } },
    withJournalForProject: DesignService.prototype.withJournalForProject,
    requireKnowledgeRuntime: () => ({
      semantic: { publicationCache: () => ({ readSemanticCache: async () => publication() }) },
      service: { query: async ({ revision }) => {
        if (mutateHeadDuringQuery) head = 'new-head'
        if (mutateJournalDuringQuery) reviewCommit = 'new-journal-commit'
        if (mutateKitDuringQuery) kitVersion = '2.0'
        if (mutateSelectionDuringQuery) selectedProject = 'other-project'
        return { revision, entities: [{ id: 'n', provenance: { producer: 'design-file-projection', checkpoint: publicationCommit }, properties: {} }], relations: [] }
      } },
    }),
    designFilesForProject: async () => ({}),
    knowledgeSourceMatches: async (_store, left, right) => { comparisons.push([left, right]); return equal },
  }
  const agent = { id: 'review-agent' }
  const read = () => DesignService.prototype.advisoryDesignKnowledge.call(receiver, agent, { project: projectId, checkpoint: 'review-commit' })
  const knowledge = await read()
  assert.equal(knowledge.checkpoint, reviewCommit)
  assert.equal(knowledge.sourceCheckpoint, publicationCommit)
  assert.deepEqual(comparisons, [[publicationCommit, reviewCommit]])
  assert.equal(JSON.parse(knowledge.context).sourceCheckpoint, publicationCommit)
  equal = false
  assert.equal(await read(), undefined, 'a real Bundle or referenced asset change rejects the old publication')
  equal = true
  mutateHeadDuringQuery = true
  assert.equal((await read()).checkpoint, 'review-commit', 'mutable HEAD cannot replace the admitted immutable review target')
  mutateHeadDuringQuery = false; head = 'head-derived'
  mutateJournalDuringQuery = true
  assert.equal((await read()).checkpoint, 'review-commit', 'reader does not re-admit a target from the changing journal')
  mutateJournalDuringQuery = false; reviewCommit = 'review-commit'
  mutateKitDuringQuery = true
  assert.equal(await read(), undefined, 'Kit identity changing at the same HEAD rejects a late snapshot')
  mutateKitDuringQuery = false; kitVersion = '1.0'
  publicationCommit = 'review-commit'
  receiver.designFilesForProject = async () => { throw new Error('equal pins must not create a Git store') }
  assert.equal((await read()).checkpoint, 'review-commit')
  mutateSelectionDuringQuery = true
  await assert.rejects(read(), /project selection changed/)
})


test('detached review consumes a normal read exceeding the old 250ms budget', async () => {
  const agent = { id: 'agent-normal-kag', status: 'idle', session: { events: [] } }
  const change = { journalRevision: 8, commit: 'checkpoint-8', kit: 'web_app', version: '1.0' }
  let reads = 0, captured
  const scheduler = new DshAdvisoryScheduler({
    design: {
      advisoryDesignKnowledge: async () => {
        reads += 1
        await new Promise(resolve => setTimeout(resolve, 350))
        return { project: 'project-1', checkpoint: change.commit, graph: { entities: [] }, context: 'knowledge-ready-after-250ms' }
      },
      kitForAgent: () => ({ name: 'web_app', version: '1.0' }),
      readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
      projectForAgent: async () => ({ projectId: 'project-1', root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
    },
    subagents: { start: async (_provider, request) => { captured = JSON.stringify(request.prompt); throw new Error('stop before reviewer execution') } },
    warn: () => {},
  }, { debounceMs: 0, profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    scheduler.startKnowledgeWarmup(agent, change.journalRevision)
    await assert.rejects(scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, change.journalRevision,
      new AbortController().signal, () => {}), /stop before reviewer execution/)
    assert.equal(reads, 1)
    assert.match(captured, /knowledge-ready-after-250ms/)
    assert.doesNotMatch(captured, /knowledge-fallback/)
  } finally { scheduler.dispose() }
})

test('cancelled detached preparation neither dispatches a reviewer nor consumes a late snapshot', async () => {
  const agent = { id: 'agent-cancel-kag', status: 'idle', session: { events: [] } }
  const change = { journalRevision: 9, commit: 'checkpoint-9', kit: 'web_app', version: '1.0' }
  let reads = 0, starts = 0, release
  const controller = new AbortController()
  const scheduler = new DshAdvisoryScheduler({
    design: {
      advisoryDesignKnowledge: async () => { reads += 1; return new Promise(resolve => { release = resolve }) },
      kitForAgent: () => ({ name: 'web_app', version: '1.0' }),
      readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
      projectForAgent: async () => ({ projectId: 'project-1', root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
    },
    subagents: { start: async () => { starts += 1 } }, warn: () => {},
  }, { debounceMs: 0, profiles: [OFFICIAL_GROUNDING_PROFILE] })
  try {
    scheduler.startKnowledgeWarmup(agent, change.journalRevision)
    const running = scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, change.journalRevision, controller.signal, () => {})
    while (release === undefined) await new Promise(resolve => setImmediate(resolve))
    controller.abort(new Error('selected project changed'))
    assert.equal(await running, undefined)
    release({ project: 'project-1', checkpoint: change.commit, graph: { entities: [] }, context: 'late-snapshot' })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(reads, 1)
    assert.equal(starts, 0)
  } finally { scheduler.dispose() }
})

for (const invalidation of ['revision', 'kit']) {
  test(`late KAG result cannot dispatch after review ${invalidation} invalidation`, async () => {
    const agent = { id: 'agent-late-' + invalidation, status: 'idle', session: { events: [] } }
    let change = { journalRevision: 10, commit: 'checkpoint-10', kit: 'web_app', version: '1.0' }
    let kit = { name: 'web_app', version: '1.0' }, release, starts = 0
    const scheduler = new DshAdvisoryScheduler({
      design: {
        advisoryDesignKnowledge: async () => new Promise(resolve => { release = resolve }),
        kitForAgent: () => kit,
        readDesignJournal: async () => ({ snapshot: { latestDesignChange: change, design: {}, advisories: [] } }),
        projectForAgent: async () => ({ projectId: 'project-1', root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
      },
      subagents: { start: async () => { starts += 1 } }, warn: () => {},
    }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
    try {
      const running = scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, 10, new AbortController().signal, () => {})
      while (release === undefined) await new Promise(resolve => setImmediate(resolve))
      if (invalidation === 'revision') change = { ...change, journalRevision: 11, commit: 'checkpoint-11' }
      else kit = { ...kit, version: '2.0' }
      release({ project: 'project-1', checkpoint: 'checkpoint-10', graph: { entities: [] }, context: 'stale-snapshot' })
      assert.equal(await running, undefined)
      assert.equal(starts, 0)
    } finally { scheduler.dispose() }
  })
}

test('DSH related-source discovery uses its existing pinned query port, independently of receipt-reuse on/off',async()=>{
  const {queryKnowledgeSnapshot,knowledgeReadResult}=await import('../src/design-knowledge-query.ts')
  const projectId='11111111-1111-4111-8111-111111111111',checkpoint='a'.repeat(40),revision='rev:related'
  const provenance=source=>({producer:'design-file-projection',checkpoint,evidence:[{source,revision:checkpoint,locator:'/rule'}]})
  const graph={revision,entities:[{id:'seed',entityType:'unit',label:'seed',lifecycle:'observed',properties:{},provenance:provenance('functions/functions.json')},
    {id:'related',entityType:'unit',label:'related',lifecycle:'observed',properties:{content:'NOT_A_SOURCE_READ'},provenance:provenance('rules/rules.json')}],
    relations:[{id:'ref',relationType:'reference',from:'seed',to:'related',lifecycle:'observed',properties:{},provenance:provenance('functions/functions.json')}]}
  const knowledge=await readAdvisoryDesignKnowledge({project:projectId,checkpoint},{query:async()=>({revision,entities:[],relations:[]})},30,{},revision)
  const previous=process.env.YUGOO_ADVISORY_EVIDENCE_REUSE
  try {for(const reuse of ['on','off']){
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE=reuse
    const change={journalRevision:5,commit:checkpoint,kit:'fixture',version:'1.0',skill:'functions'},calls=[],selections=[],completions=[]
    let prompt
    const agent={id:'related-'+reuse,status:'idle',session:{events:[]}}
    const scheduler=new DshAdvisoryScheduler({design:{
      advisoryDesignKnowledge:async()=>knowledge,
      queryStoredKnowledge:async(caller,args,signal)=>{assert.equal(caller,agent);signal.throwIfAborted();calls.push(args);return knowledgeReadResult(projectId,checkpoint,queryKnowledgeSnapshot(graph,{...args,projectId}))},
      reusableAdvisoryEvidence:async(_agent,_checkpoint,_signal,options)=>{selections.push(options.paths)},
      kitForAgent:()=>({name:'fixture',version:'1.0'}),
      readDesignJournal:async()=>({snapshot:{latestDesignChange:change,design:{},advisories:[]}}),
      projectForAgent:async()=>({projectId,root:'/tmp/project',designFilesRoot:'/tmp/project/design_files'}),
      publishAdvisoryReview, refreshAdvisoryProjection:async()=>{},recordAdvisoryReviewCompletion:async(_agent,value)=>{completions.push(value)},
    },subagents:{start:async(_provider,request)=>{prompt=request.prompt[0].text;return {result:Promise.resolve({stopReason:'completed',structured:{schemaVersion:1,inconsistencies:[]}}),dispose:async()=>{}}}},warn:message=>assert.fail(message)}, {profiles:[OFFICIAL_GROUNDING_PROFILE]})
    try {
      await scheduler.runProfile(agent,OFFICIAL_GROUNDING_PROFILE,5,new AbortController().signal,()=>{})
      assert.equal(calls.length,3)
      assert.ok(calls.every(args=>args.project===projectId&&args.checkpoint===checkpoint&&args.revision===revision))
      assert.match(prompt,/design_files\/rules\/rules.json/)
      assert.doesNotMatch(prompt,/NOT_A_SOURCE_READ/)
      assert.equal(completions[0].knowledgeUsed,false,'backend discovery is not native Agent source consumption')
      if(reuse==='off')assert.deepEqual(selections,[])
      else assert.deepEqual(selections,[['design_files/functions/functions.json','design_files/rules/rules.json']])
    } finally {scheduler.dispose()}
  }} finally {if(previous===undefined)delete process.env.YUGOO_ADVISORY_EVIDENCE_REUSE;else process.env.YUGOO_ADVISORY_EVIDENCE_REUSE=previous}
})

async function publicationDiscoveryFixture({ depth = 'standard', mode = 'auto', graphAvailable = true,
  changedText = ['Append a Correction record'], preparationError, onPreparation, onQuery, onReuse, onStart,
  ordinaryEdge = false, controller = new AbortController() } = {}) {
  const { queryKnowledgeSnapshot, knowledgeReadResult } = await import('../src/design-knowledge-query.ts')
  const projectId = '11111111-1111-4111-8111-111111111111', checkpoint = 'a'.repeat(40), revision = 'rev:publication'
  const record = (id, file, pointer, label, values) => ({ id, entityType: 'design-record', label, lifecycle: 'observed',
    properties: { file, pointer, owner: file.split('/')[0], recordKind: 'design-record', identityQuality: 'stable',
      fields: Object.entries(values).map(([name, text]) => ({ pointer: `${pointer}/${name}`, text })) },
    provenance: { producer: 'design-file-projection', checkpoint, evidence: [{ source: file, revision: checkpoint, locator: pointer }] } })
  const graph = { revision, entities: [
    record('seed', 'functions/functions.json', '/rules/R', 'Changed rule', { outcome: changedText[0] ?? 'Unchanged' }),
    record('declaration', 'ledger/ledger.json', '/objects/O-9', 'Correction record', { id: 'O-9', name: 'Correction record' }),
    record('reference', 'workflow/workflow.json', '/steps/S-2', 'Save', { remarks: 'ledger:O-9' }),
  ], relations: ordinaryEdge ? [{ id: 'ordinary-reference', from: 'seed', to: 'reference', relationType: 'reference',
    lifecycle: 'observed', properties: {}, provenance: { producer: 'design-file-projection', checkpoint,
      evidence: [{ source: 'workflow/workflow.json', revision: checkpoint, locator: '/steps/S-2' }] } }] : [] }
  const knowledge = await readAdvisoryDesignKnowledge({ project: projectId, checkpoint },
    { query: async () => ({ revision, entities: [], relations: [] }) }, 30, {}, revision)
  const change = { journalRevision: 5, commit: checkpoint, kit: 'fixture', version: '1.0', skill: 'functions' }
  const journal = { records: [], snapshot: { latestDesignChange: change, design: {}, advisories: [] } }
  const calls = [], preparations = [], selections = [], warnings = [], prompts = [], initial = []
  const agent = { id: 'publication-discovery', status: 'idle', session: { events: [] } }
  const scheduler = new DshAdvisoryScheduler({ design: {
    advisoryDesignKnowledge: async () => graphAvailable ? knowledge : undefined,
    advisoryPublicationChangedText: async (caller, target, signal) => {
      assert.equal(caller, agent)
      assert.deepEqual(target, { project: projectId, checkpoint, skill: 'functions' })
      signal.throwIfAborted()
      preparations.push(target)
      await onPreparation?.(signal)
      if (preparationError) throw preparationError
      return changedText
    },
    queryStoredKnowledge: async (_caller, args, signal) => { signal.throwIfAborted(); calls.push(args)
      await onQuery?.(args, signal)
      return knowledgeReadResult(projectId, checkpoint, queryKnowledgeSnapshot(graph, { ...args, projectId })) },
    reusableAdvisoryEvidence: async (_caller, _checkpoint, signal, options) => {
      selections.push(options.paths)
      return onReuse?.(signal, options)
    },
    readReviewPolicy: async () => ({ mode, depth, autoMergeWindowMs: 30000 }),
    kitForAgent: () => ({ name: 'fixture', version: '1.0' }), readDesignJournal: async () => journal,
    projectForAgent: async () => ({ projectId, root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
    publishAdvisoryReview, refreshAdvisoryProjection: async () => {}, recordAdvisoryReviewCompletion: async () => {},
  }, subagents: { start: async (_provider, request) => { prompts.push(request.prompt[0].text)
    initial.push(request.initialEvidencePaths)
    const key = ['inconsistencies', 'questions', 'researchNeeds'].find(k => k in request.outputSchema.properties)
    onStart?.(key, request)
    return { result: Promise.resolve({ stopReason: 'completed', structured: { schemaVersion: 1, [key]: [] } }), dispose: async () => {} } } },
  warn: message => warnings.push(message) }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
  const run = (attemptId, publication = journal, signal = controller.signal, profile = OFFICIAL_GROUNDING_PROFILE, manualDepth = depth) => scheduler.runProfile(agent, profile, 5,
    signal, () => {}, attemptId === undefined ? undefined : mode === 'continuous'
      ? { kind: 'periodic', revision: 5, cycle: attemptId }
      : { kind: 'manual', revision: 5, requestId: attemptId, input: { policy: { mode, depth: manualDepth, autoMergeWindowMs: 30000 }, context: {} } },
    undefined, !attemptId && publication ? {target:{journal:publication},mergeable:true,reuseUnchanged:true} : undefined)
  return { scheduler, run, calls, preparations, selections, warnings, prompts, initial, projectId, checkpoint, revision, graph }
}

test('standard review prioritizes referenced owner artifacts and keeps cross-file leads eligible for verified history', async () => {
  const previous = process.env.YUGOO_ADVISORY_EVIDENCE_REUSE
  try { for (const reuse of ['on', 'off']) {
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE = reuse
    const f = await publicationDiscoveryFixture({ changedText: [], ordinaryEdge: true })
    try {
      for (const [id, source, producer] of [
        ['attachment', 'functions/decisions/plan.txt', 'design-file-projection'],
        ['foreign', 'functions_archive/notes.md', 'design-file-projection'],
        ['candidate', 'functions/other.md', 'alignment'],
      ]) {
        f.graph.relations.push({ id, from: 'seed', to: 'reference', relationType: 'references-artifact',
          lifecycle: 'observed', properties: {}, provenance: { producer, checkpoint: f.checkpoint,
            evidence: [{ source, revision: f.checkpoint }] } })
      }
      const focus = ['design_files/functions/functions.json', 'design_files/functions/decisions/plan.txt']
      for (const profile of [OFFICIAL_REFLECTION_PROFILE, OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_GROUNDING_PROFILE]) {
        await f.run(undefined, undefined, undefined, profile)
        const paths = f.initial.at(-1)
        const locators = JSON.parse(f.prompts.at(-1).split('Related original-source locators (')[1].split('\n')[1])
        const leads = locators.sources.map(source => source.path)
        assert.ok(leads.includes('design_files/functions_archive/notes.md') && leads.includes('design_files/functions/other.md'))
        assert.deepEqual(paths, profile === OFFICIAL_GROUNDING_PROFILE ? [focus[0], ...leads] : focus)
        if (reuse === 'on') assert.deepEqual(f.selections.at(-1), [focus[0], ...leads])
        else assert.deepEqual(f.selections, [])
      }
      assert.deepEqual(f.warnings, [])
    } finally { f.scheduler.dispose() }
  } } finally { if (previous === undefined) delete process.env.YUGOO_ADVISORY_EVIDENCE_REUSE; else process.env.YUGOO_ADVISORY_EVIDENCE_REUSE = previous }
})

test('concurrent profiles reuse one history read and start independently with their own original pages', async () => {
  const starts = []
  const f = await publicationDiscoveryFixture({
    onReuse: () => evidence,
    onStart: (key, request) => starts.push({ key, request }),
  })
  const evidence = { projectId: f.projectId, checkpoint: f.checkpoint, stats: { hits: 1, invalid: 0, unselected: 0 },
    reads: [{ path: 'design_files/functions/functions.json', oid: 'b'.repeat(40), sourceCheckpoint: 'c'.repeat(40),
      offset: 1, length: 1, totalCharacters: 3, offsetUnit: 'unicode-code-points', content: '😀' }] }
  try {
    await Promise.all([OFFICIAL_GROUNDING_PROFILE, OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_REFLECTION_PROFILE]
      .map(profile => f.run(undefined, undefined, undefined, profile)))
    assert.equal(f.selections.length, 1)
    assert.deepEqual(starts.map(s => s.key).sort(), ['inconsistencies', 'questions', 'researchNeeds'])
    for (const { key, request } of starts) {
      assert.deepEqual(request.reusedEvidence, evidence)
      assert.deepEqual(request.initialEvidencePaths, key === 'inconsistencies' ? f.selections[0] : f.selections[0].slice(0, 1))
    }
    assert.ok(f.selections[0].length > 1)
    await f.run()
    assert.equal(f.selections.length, 2, 'a completed read never serves a later request')
    assert.deepEqual(f.warnings, [])
  } finally { f.scheduler.dispose() }
})

test('a shared history read survives one cancellation and separates different paths and depths', async () => {
  const gate = Promise.withResolvers(), reads = [], cancelled = new AbortController()
  const f = await publicationDiscoveryFixture({ onReuse: async (signal, { depth, paths }) => {
    reads.push({ signal, depth, paths })
    await gate.promise
  } })
  const pending = [f.run(undefined, undefined, cancelled.signal), f.run(undefined, undefined, undefined, OFFICIAL_ALIGNMENT_PROFILE),
    f.run('owner-only'), f.run('light', undefined, undefined, undefined, 'light')]
  try {
    await new Promise(resolve => setImmediate(resolve))
    cancelled.abort()
    gate.resolve()
    await assert.rejects(pending[0], error => error === cancelled.signal.reason)
    await Promise.all(pending.slice(1))
    assert.deepEqual(reads.map(r => [r.depth, r.paths.length]).sort(), [['light', 1], ['standard', 1], ['standard', 3]])
    assert.ok(reads.every(r => !r.signal.aborted))
    assert.equal(f.prompts.length, 3)
    assert.deepEqual(f.warnings, [])
  } finally { gate.resolve(); await Promise.allSettled(pending); f.scheduler.dispose() }
})

test('abandoned and failed history reads allow fresh attempts and ordinary original reads', async () => {
  const signals = [], cancelled = new AbortController()
  const f = await publicationDiscoveryFixture({ graphAvailable: false, onReuse: signal => {
    signals.push(signal)
    if (signals.length === 1) cancelled.abort()
    if (signals.length === 2) throw new Error('history unavailable')
  } })
  try {
    await assert.rejects(f.run('cancel', undefined, cancelled.signal), error => error === cancelled.signal.reason)
    assert.equal(signals[0].aborted, true)
    assert.equal(f.prompts.length, 0)
    await f.run('failed')
    assert.match(f.warnings.join(' '), /history unavailable/)
    await f.run('retry')
    assert.equal(signals.length, 3)
    assert.deepEqual(f.initial, [['design_files/functions/functions.json'], ['design_files/functions/functions.json']])
  } finally { f.scheduler.dispose() }
})

test('publication profiles share the immutable Git comparison through graph discovery, without sharing cancellation or judgments', async () => {
  const gate = Promise.withResolvers(), signals = []
  const f = await publicationDiscoveryFixture({ onPreparation: async signal => { signals.push(signal); await gate.promise } })
  const cancelled = new AbortController()
  const pending = [f.run(undefined, undefined, cancelled.signal), f.run(undefined, undefined, undefined, OFFICIAL_ALIGNMENT_PROFILE),
    f.run(undefined, undefined, undefined, OFFICIAL_REFLECTION_PROFILE)]
  try {
    await new Promise(resolve => setImmediate(resolve))
    const before = signals.length
    cancelled.abort()
    gate.resolve()
    await assert.rejects(pending[0], error => error === cancelled.signal.reason)
    await Promise.all(pending.slice(1))
    assert.equal(before, 1)
    assert.equal(signals[0].aborted, false)
    assert.equal(f.calls.filter(args => args.sourceFiles).length, 1)
    assert.equal(f.prompts.length, 2)
    assert.deepEqual(f.warnings, [])
    await f.run()
    assert.equal(f.preparations.length, 2, 'no settled result is cached')
    assert.equal(f.prompts.length, 3)
  } finally { gate.resolve(); await Promise.allSettled(pending); f.scheduler.dispose() }
})

test('concurrent related-source reads share the pinned traversal, not a later review or a different change scope', async () => {
  const gate = Promise.withResolvers()
  const signals = []
  const f = await publicationDiscoveryFixture({ ordinaryEdge: true, onQuery: async (args, signal) => {
    if (args.sourceFiles) { signals.push(signal); await gate.promise }
  } })
  try {
    const cancelled = new AbortController()
    const pending = [f.run('first'), f.run('second'), f.run('third', undefined, cancelled.signal), f.run()]
    await new Promise(resolve => setImmediate(resolve))
    cancelled.abort()
    gate.resolve()
    await assert.rejects(pending[2], error => error === cancelled.signal.reason)
    await Promise.all([pending[0], pending[1], pending[3]])
    assert.equal(signals.length, 2, 'manual searches share one traversal, publication has changed-text evidence')
    assert.ok(signals.every(signal => !signal.aborted))
    assert.equal(f.calls.filter(args => args.incidentTo?.includes('seed')).length, 2)
    assert.equal(f.prompts.length, 3)
    assert.deepEqual(f.warnings, [])
    await f.run('later')
    assert.equal(signals.length, 3, 'a completed traversal is not a cache')
    assert.equal(f.prompts.length, 4)
  } finally { gate.resolve(); f.scheduler.dispose() }
})

test('abandoned and failed related-source reads leave the same scope retryable', async () => {
  const gate = Promise.withResolvers()
  const signals = []
  const f = await publicationDiscoveryFixture({ ordinaryEdge: true, onQuery: async (args, signal) => {
    if (!args.sourceFiles) return
    signals.push(signal)
    if (signals.length === 1) await gate.promise
    if (signals.length === 2) throw new Error('graph offline')
  } })
  try {
    const controller = new AbortController()
    const first = f.run('initial', undefined, controller.signal)
    await new Promise(resolve => setImmediate(resolve))
    controller.abort()
    gate.resolve()
    await assert.rejects(first, error => error === controller.signal.reason)
    assert.equal(signals[0].aborted, true)
    await f.run('retry')
    assert.match(f.warnings.join(' '), /graph offline/)
    assert.equal(f.prompts.length, 1, 'ordinary originals remain usable')
    await f.run('recovered')
    assert.equal(signals.length, 3)
    assert.match(f.prompts.at(-1), /design_files\/workflow\/workflow.json/)
  } finally { gate.resolve(); f.scheduler.dispose() }
})

test('DSH publication changed-text reaches declaration-only candidates with identical reuse on/off scope', async () => {
  const previous = process.env.YUGOO_ADVISORY_EVIDENCE_REUSE, seen = []
  try { for (const reuse of ['on', 'off']) {
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE = reuse
    const f = await publicationDiscoveryFixture()
    try {
      assert.deepEqual(f.graph.relations, [], 'ordinary edges cannot independently supply these candidates')
      await f.run()
      assert.equal(f.preparations.length, 1)
      assert.ok(f.calls.some(args => args.recordKinds?.includes('design-record')))
      assert.ok(f.calls.every(args => args.project === f.projectId && args.checkpoint === f.checkpoint && args.revision === f.revision))
      const plan = JSON.parse(f.prompts[0].split('Related original-source locators (')[1].split('\n')[1])
      const context = JSON.parse(f.prompts[0].split('Stored Design KAG (')[1].split('\n')[1])
      assert.equal(plan.pinsFrom, 'Stored Design KAG')
      assert.deepEqual([context.project, context.checkpoint, context.sourceCheckpoint, context.knowledgeRevision],
        [f.projectId, f.checkpoint, f.checkpoint, f.revision])
      assert.equal(plan.checkpoint, undefined)
      assert.deepEqual(plan.sources.map(source => source.path), ['design_files/ledger/ledger.json', 'design_files/workflow/workflow.json'])
      assert.deepEqual(plan.sources[1].locators, ['/steps/S-2/remarks'])
      seen.push(plan)
      assert.deepEqual(f.selections, reuse === 'off' ? [] : [['design_files/functions/functions.json', ...plan.sources.map(source => source.path)]])
      assert.deepEqual(f.warnings, [])
    } finally { f.scheduler.dispose() }
  } } finally { if (previous === undefined) delete process.env.YUGOO_ADVISORY_EVIDENCE_REUSE; else process.env.YUGOO_ADVISORY_EVIDENCE_REUSE = previous }
  assert.deepEqual(seen[0], seen[1])
})

test('DSH publication changed-text failure retains existing graph-edge discovery', async () => {
  const f = await publicationDiscoveryFixture({ ordinaryEdge: true, preparationError: new Error('canonical JSON unavailable') })
  try {
    await f.run()
    assert.equal(f.preparations.length, 1)
    assert.equal(f.warnings.length, 1)
    assert.match(f.warnings[0], /canonical JSON unavailable/)
    assert.match(f.prompts[0], /design_files\/workflow\/workflow.json/)
    assert.ok(!f.calls.some(args => args.recordKinds), 'failed delta preparation does not invent changed-name scope')
  } finally { f.scheduler.dispose() }
})

test('DSH publication changed-text stays absent for manual periodic light and unavailable-graph reviews', async () => {
  for (const options of [{ attemptId: 'human-recheck' }, { mode: 'continuous', attemptId: 'periodic-5' }, { depth: 'light' }, { graphAvailable: false }]) {
    const f = await publicationDiscoveryFixture(options)
    try {
      await f.run(options.attemptId)
      assert.deepEqual(f.preparations, [], JSON.stringify(options))
      assert.equal(f.prompts.length, 1, 'ordinary review remains available')
    } finally { f.scheduler.dispose() }
  }
  const unchanged = await publicationDiscoveryFixture({ changedText: [] })
  try {
    await unchanged.run()
    assert.equal(unchanged.preparations.length, 1)
    assert.ok(!unchanged.calls.some(args => args.recordKinds))
  } finally { unchanged.scheduler.dispose() }
})

test('DSH publication changed-text cancellation does not fall through to graph queries or reviewer launch', async () => {
  const controller = new AbortController(), reason = new Error('selected project closed')
  let shared
  const f = await publicationDiscoveryFixture({ controller, onPreparation: signal => { shared = signal; controller.abort(reason) } })
  try {
    await assert.rejects(f.run(), error => error === reason)
    assert.equal(f.preparations.length, 1)
    assert.equal(shared.aborted, true, 'the last reader cancels the comparison')
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.prompts, [])
  } finally { f.scheduler.dispose() }
})


// Systemic input review: actual public scheduler admission and runner prompt
// pins, with a controlled non-model child port. No live Host/profile is used.
function systemicManualScopeFixture(initialDepth = 'light') {
  const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
  const prepared = deferred(), firstRelease = deferred(), firstCompleted = deferred(), secondCompleted = deferred()
  const checkpoint = 'a'.repeat(40), revision = 5
  let policy = { mode: 'auto', depth: initialDepth, autoMergeWindowMs: 0 }
  const agent = { id: `systemic-manual-${initialDepth}`, status: 'idle', session: { events: [] } }
  const starts = [], completions = [], warnings = []
  const journal = { records: [], snapshot: { latestDesignChange: { journalRevision: revision, commit: checkpoint,
    skill: 'facts', kit: 'sample', version: '1.0' }, design: { facts: {} }, advisories: [], reviewCompletions: [] } }
  const scheduler = new DshAdvisoryScheduler({ design: {
    kitForAgent: () => ({ name: 'sample', version: '1.0' }), readReviewPolicy: async () => policy,
    readDesignJournal: async () => journal,
    projectForAgent: async () => ({ projectId: 'systemic-project', root: '/tmp/systemic-project', designFilesRoot: '/tmp/systemic-project/design_files' }),
    publishAdvisoryReview, refreshAdvisoryProjection: async () => {},
    recordAdvisoryReviewCompletion: async (_agent, result) => {
      completions.push(result); if (completions.length === 1) firstCompleted.resolve(); else secondCompleted.resolve()
    },
  }, subagents: { async start(_provider, request) {
    const text = request.prompt[0].text, match = text.match(/Pinned input:\n([^\n]+)/)
    assert.ok(match, 'capture the actual official runner input, not the current settings object')
    const input = JSON.parse(match[1]), depth = input.pins.find(pin => pin.source === 'review-depth')?.revision
    starts.push({ depth, input, text, signal: request.signal })
    if (starts.length === 1) prepared.resolve()
    const hold = starts.length === 1
    return { result: (async () => { if (hold) await firstRelease.promise
      return { stopReason: 'completed', structured: { schemaVersion: 1, inconsistencies: [] } } })(), dispose: async () => {} }
  } }, warn: message => warnings.push(message) }, { profiles: [OFFICIAL_GROUNDING_PROFILE], debounceMs: 0 })
  return { scheduler, agent, starts, completions, warnings, prepared, firstRelease, firstCompleted, secondCompleted,
    async configure(depth, mode = policy.mode) { policy = { ...policy, depth, mode }; await scheduler.configureReviews(agent, policy) },
    request(id) { return scheduler.requestManualReviews(agent, revision, [OFFICIAL_GROUNDING_PROFILE], id) },
    close() { firstRelease.resolve(); scheduler.dispose() },
  }
}

test('a manual ID beginning with periodic- stays manual all the way to the receipt, including in off mode', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture(); t.after(() => f.close())
  await f.configure('light', 'off')
  assert.deepEqual(f.request('periodic-user'), [OFFICIAL_GROUNDING_PROFILE])
  await f.prepared.promise
  assert.match(f.starts[0].input.runId, /\.manual\.periodic-user$/)
  f.firstRelease.resolve(); await f.firstCompleted.promise
  assert.deepEqual(f.completions.map(result => result.attemptId), ['periodic-user'])
  assert.deepEqual(f.warnings, [])
})

test('a continuous cycle uses its own run ID without claiming a manual receipt', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture(); t.after(() => f.close())
  await f.configure('light', 'continuous')
  await f.scheduler.continuousClocks.get(f.agent.id).tick()
  await f.prepared.promise
  assert.match(f.starts[0].input.runId, /\.periodic\.[a-f0-9-]+$/)
  f.firstRelease.resolve(); await f.firstCompleted.promise
  assert.equal('attemptId' in f.completions[0], false)
  assert.deepEqual(f.warnings, [])
})

test('systemic manual scope: a new thorough intent at the same checkpoint queues without cancelling the prepared light pass', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture(); t.after(() => f.close())
  await f.configure('light')
  assert.deepEqual(f.request('light-request'), [OFFICIAL_GROUNDING_PROFILE])
  await f.prepared.promise
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.starts[0].depth, 'light'); assert.match(f.starts[0].text, /User-selected review depth: light/)
  await f.configure('thorough')
  const admitted = f.request('thorough-request')
  assert.equal(f.starts[0].signal.aborted, false, 'the already prepared healthy pass must finish')
  assert.equal(f.starts.length, 1, 'new intent does not start a concurrent same-profile child')
  t.diagnostic(JSON.stringify({ sameCheckpoint: f.starts[0].input.pins.find(pin => pin.source === 'design-commit')?.revision,
    firstDepth: f.starts[0].depth, requestedDepth: 'thorough', secondAdmission: admitted, firstAborted: f.starts[0].signal.aborted }))
  assert.deepEqual(admitted, [OFFICIAL_GROUNDING_PROFILE], 'same checkpoint does not make a new requested investigation depth equivalent')
  // A later settings edit must not rewrite the already admitted second intent.
  await f.configure('standard')
  f.firstRelease.resolve(); await f.secondCompleted.promise
  assert.deepEqual(f.starts.map(start => start.depth), ['light', 'thorough'])
  assert.ok(f.starts.every(start => !start.signal.aborted))
  assert.deepEqual(f.completions.map(result => result.attemptId), ['light-request', 'thorough-request'])
  assert.deepEqual(f.warnings, [])
})

test('systemic manual scope: a queued manual request freezes its selected policy before asynchronous preparation', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture('thorough'); t.after(() => f.close())
  await f.configure('thorough')
  assert.deepEqual(f.request('queued-thorough-request'), [OFFICIAL_GROUNDING_PROFILE])
  // No timer/model start has occurred. Change the saved setting after admission.
  await f.configure('light')
  await f.prepared.promise
  t.diagnostic(JSON.stringify({ requestedDepth: 'thorough', admittedId: 'queued-thorough-request',
    actualInputDepth: f.starts[0].depth, actualRunId: f.starts[0].input.runId }))
  assert.equal(f.starts[0].depth, 'thorough', 'dispatch must use the request policy, not whichever setting is current later')
  f.firstRelease.resolve(); await f.firstCompleted.promise
})

test('systemic manual scope: unchanged same-target same-depth requests still join and do not consume the new id', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture(); t.after(() => f.close())
  await f.configure('light'); f.request('original-light-request'); await f.prepared.promise
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(f.request('duplicate-light-request'), [])
  assert.equal(f.starts.length, 1); assert.equal(f.starts[0].signal.aborted, false)
  f.firstRelease.resolve(); await f.firstCompleted.promise
  assert.deepEqual(f.completions.map(result => result.attemptId), ['original-light-request'])
  assert.deepEqual(f.warnings, [])
})

async function manualScopeSettled(check) {
  for (let count = 0; count < 200 && !check(); count++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(check(), 'manual scope did not reach its expected settled state')
}

test('manual scope retention: failed same-ID retry keeps the admitted scope after settings change', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture(); t.after(() => f.close())
  const start = f.scheduler.ports.subagents.start
  let attempts = 0
  f.scheduler.ports.subagents.start = async (...args) => {
    const run = await start(...args)
    return ++attempts === 1 ? { ...run, result: run.result.then(() => { throw Error('recorded reviewer failure') }) } : run
  }
  await f.configure('light'); f.request('retry-original-scope'); await f.prepared.promise
  f.firstRelease.resolve(); await manualScopeSettled(() => f.scheduler.status(f.agent).phase === 'failed')
  await f.configure('thorough')
  assert.deepEqual(f.request('retry-original-scope'), [OFFICIAL_GROUNDING_PROFILE])
  await manualScopeSettled(() => f.completions.length === 1 && f.scheduler.status(f.agent).phase === 'idle')
  assert.deepEqual(f.starts.map(start => start.depth), ['light', 'light'])
  assert.deepEqual(f.completions.map(completion => completion.attemptId), ['retry-original-scope'])
  assert.equal(f.warnings.length, 1)
})

test('manual scope retention: the single ready slot keeps latest pending intent and replaced IDs retry with their original scope', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture(); t.after(() => f.close())
  await f.configure('light'); f.request('healthy-light'); await f.prepared.promise
  await f.configure('thorough'); assert.deepEqual(f.request('replaced-thorough'), [OFFICIAL_GROUNDING_PROFILE])
  await f.configure('standard'); assert.deepEqual(f.request('latest-standard'), [OFFICIAL_GROUNDING_PROFILE])
  assert.equal(f.starts[0].signal.aborted, false)
  f.firstRelease.resolve(); await f.secondCompleted.promise
  await manualScopeSettled(() => f.scheduler.status(f.agent).phase === 'idle')
  assert.deepEqual(f.starts.map(start => start.depth), ['light', 'standard'])
  assert.deepEqual(f.completions.map(completion => completion.attemptId), ['healthy-light', 'latest-standard'])
  await f.configure('light'); assert.deepEqual(f.request('replaced-thorough'), [OFFICIAL_GROUNDING_PROFILE])
  await manualScopeSettled(() => f.completions.length === 3)
  assert.deepEqual(f.starts.map(start => start.depth), ['light', 'standard', 'thorough'])
  assert.equal(f.completions[2].attemptId, 'replaced-thorough'); assert.deepEqual(f.warnings, [])
})

test('manual scope retention: same ID replays its queued original scope and timing changes alone still join', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture('thorough'); t.after(() => f.close())
  await f.configure('thorough'); f.request('queued-original')
  await f.configure('light'); assert.deepEqual(f.request('queued-original'), [])
  await f.prepared.promise; assert.equal(f.starts[0].depth, 'thorough')
  await f.scheduler.configureReviews(f.agent, { mode: 'off', depth: 'thorough', autoMergeWindowMs: 90000 })
  assert.deepEqual(f.request('same-scope-new-timing'), [], 'mode/timing do not create another investigation scope')
  assert.equal(f.starts[0].signal.aborted, false)
  f.firstRelease.resolve(); await f.firstCompleted.promise
})

test('manual scope retention: current human task context participates in joining and stays frozen after admission', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture(); t.after(() => f.close())
  const human = text => f.agent.session.events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
  human('Check the currently selected object.'); await f.configure('light'); f.request('first-context'); await f.prepared.promise
  human('Check a different current question in the same saved object.')
  assert.deepEqual(f.request('second-context'), [OFFICIAL_GROUNDING_PROFILE])
  human('Later conversation must not replace the queued investigation.')
  f.firstRelease.resolve(); await f.secondCompleted.promise
  assert.deepEqual(f.starts.map(start => start.input.userContextSummary), [
    'Check the currently selected object.', 'Check a different current question in the same saved object.' ])
  assert.ok(f.starts.every(start => !start.signal.aborted)); assert.deepEqual(f.warnings, [])
})

test('manual scope retention: ordinary automatic notification cannot rewrite an explicit pending target and policy', { timeout: 5000 }, async t => {
  const f = systemicManualScopeFixture('thorough'); t.after(() => f.close())
  await f.configure('thorough'); f.request('manual-priority')
  await f.configure('light'); f.scheduler.notify(f.agent, 6, [OFFICIAL_GROUNDING_PROFILE])
  await f.prepared.promise
  assert.equal(f.starts[0].depth, 'thorough')
  assert.equal(f.starts[0].input.pins.find(pin => pin.source === 'design-revision').revision, '5')
  f.firstRelease.resolve(); await f.firstCompleted.promise
  assert.equal(f.completions[0].attemptId, 'manual-priority')
})

test('manual recheck joining an unstarted due review keeps its original turn', { timeout: 5_000 }, async () => {
  const f = controlledReviewPreparation()
  try {
    await f.due()
    await f.preparationEntered.promise
    await f.manual()
    await f.publish(2)
    f.preparationRelease.resolve()
    await f.latestCompleted.promise
    assert.deepEqual(f.starts.map(start => start.commit), [f.checkpoint(1), f.checkpoint(2)])
    assert.deepEqual(f.warnings, [])
  } finally { f.close() }
})
