import test from 'node:test'
import assert from 'node:assert/strict'

const { register } = await import('tsx/esm/api')
register()
const { DshAdvisoryScheduler } = await import('../src/dsh-advisory-plugin.ts')
const { default: DesignService } = await import('../src/design-service.ts')
const { OFFICIAL_GROUNDING_PROFILE } = await import('../src/official-advisory-profiles.ts')
const { readAdvisoryDesignKnowledge } = await import('../src/advisory-knowledge.ts')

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
      refreshAdvisoryProjection: async () => {},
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
      refreshAdvisoryProjection: async () => {},
      recordAdvisoryReviewCompletion: async (_agent, completion) => { completions.push(completion) },
    },
    subagents: { start: async (_provider, request) => {
      assert.equal(JSON.parse(request.knowledgeContext).coverage.status, 'not-inlined')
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
      refreshAdvisoryProjection: async () => {},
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
    scheduler.startKnowledgeWarmup(agent, change.journalRevision)
    // Finish the original attempt before Knowledge becomes available to the later review.
    await scheduler.knowledgeWarmups.get(agent.id).promise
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
  scheduler.runProfile = async (_agent, _profile, revision, _signal, _onStarted, attemptId, onCompleted) => {
    runs.push({ revision, attemptId })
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
      refreshAdvisoryProjection:async()=>{},recordAdvisoryReviewCompletion:async(_agent,value)=>{completions.push(value)},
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
  changedText = ['Append a Correction record'], preparationError, onPreparation, ordinaryEdge = false, controller = new AbortController() } = {}) {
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
  const journal = { snapshot: { latestDesignChange: change, design: {}, advisories: [] } }
  const calls = [], preparations = [], selections = [], warnings = [], prompts = []
  const agent = { id: 'publication-discovery', status: 'idle', session: { events: [] } }
  const scheduler = new DshAdvisoryScheduler({ design: {
    advisoryDesignKnowledge: async () => graphAvailable ? knowledge : undefined,
    advisoryPublicationChangedText: async (caller, target, signal) => {
      assert.equal(caller, agent)
      assert.deepEqual(target, { project: projectId, checkpoint, skill: 'functions' })
      assert.equal(signal, controller.signal)
      preparations.push(target)
      onPreparation?.()
      if (preparationError) throw preparationError
      return changedText
    },
    queryStoredKnowledge: async (_caller, args, signal) => { signal.throwIfAborted(); calls.push(args)
      return knowledgeReadResult(projectId, checkpoint, queryKnowledgeSnapshot(graph, { ...args, projectId })) },
    reusableAdvisoryEvidence: async (_caller, _checkpoint, _signal, options) => { selections.push(options.paths) },
    readReviewPolicy: async () => ({ mode, depth, autoMergeWindowMs: 30000 }),
    kitForAgent: () => ({ name: 'fixture', version: '1.0' }), readDesignJournal: async () => journal,
    projectForAgent: async () => ({ projectId, root: '/tmp/project', designFilesRoot: '/tmp/project/design_files' }),
    refreshAdvisoryProjection: async () => {}, recordAdvisoryReviewCompletion: async () => {},
  }, subagents: { start: async (_provider, request) => { prompts.push(request.prompt[0].text)
    return { result: Promise.resolve({ stopReason: 'completed', structured: { schemaVersion: 1, inconsistencies: [] } }), dispose: async () => {} } } },
  warn: message => warnings.push(message) }, { profiles: [OFFICIAL_GROUNDING_PROFILE] })
  const run = (attemptId, publication = journal) => scheduler.runProfile(agent, OFFICIAL_GROUNDING_PROFILE, 5,
    controller.signal, () => {}, attemptId, undefined, publication)
  return { scheduler, run, calls, preparations, selections, warnings, prompts, projectId, checkpoint, revision, graph }
}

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
  const f = await publicationDiscoveryFixture({ controller, onPreparation: () => controller.abort(reason) })
  try {
    await assert.rejects(f.run(), error => error === reason)
    assert.equal(f.preparations.length, 1)
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.prompts, [])
  } finally { f.scheduler.dispose() }
})
