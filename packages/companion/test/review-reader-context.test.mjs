import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, threadId } from './fixture.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { nativeScope } from '../src/native-identity.mjs'
import * as core from '../../core/lib/index.js'

const marker = 'INTERNAL_GRAPH_EVIDENCE_'
const body = marker.repeat(20_000)

for (const host of ['codex', 'qoder']) for (const trigger of ['published', 'manual']) {
  test(`${host} ${trigger} review distinguishes an older pending card from current evidence`, async t => {
    const f = await fixture({ serverOptions: { host } })
    t.after(() => f.close())
    const project = f.server.project
    const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId })
    const save = answer => project.savePanel({ skill: 'smart_questions', eventId: randomUUID(),
      state: { questions: { goal: { prompt: 'Goal', kind: 'text', answer } } } })
    const prepare = async profile => {
      const batch = trigger === 'published'
        ? await api.preparePublicationReviews({ revision: await api.publishedRevision(await project.store.head()),
          dispatchSource: 'automatic-publication', cycleId: randomUUID() })
        : await api.prepareManualReviews({ profiles: [profile], requestId: randomUUID(), userContext: 'Inspect the selected audience.' })
      const reference = batch.requests.find(request => request.profile === profile)
      assert.ok(reference?.reviewId)
      return api.readReview({ reviewId: reference.reviewId })
    }
    await save('researchers')
    const task = await prepare('grounding')
    const nativeRun = { runId: randomUUID(), parentRunId: threadId, transcriptPath: join(f.root, 'fake-child.jsonl') }
    const result = { schemaVersion: 1, inconsistencies: [{ id: 'audience', facets: ['smart_questions', 'research'],
      summary: '用户说明与问题答案不一致', authoritativeReference: 'smart_questions/smart_questions.json',
      correction: '核对并修正目标用户', affectedFacets: ['smart_questions'] }] }
    await api.bindReviewRun({ reviewId: task.reviewId, nativeRun })
    const submitted = await api.submitReview({ reviewId: task.reviewId, nativeRun, result })
    assert.equal(submitted.status, 'completed')
    const verify = async (profile, current) => {
      const request = await prepare(profile)
      const pin = review => review.input.pins.find(p => p.source === 'design-worktree').revision
      assert.equal(pin(task) === pin(request), current)
      const entry = (await api.listAdvisories()).find(e => e.advisory.id === submitted.advisoryId)
      assert.equal(entry.status, 'pending')
      assert.equal(entry.stale, !current)
      const line = request.prompt.split('\n').find(row => row.startsWith('[{') && row.includes(submitted.advisoryId))
      assert.ok(line, 'expected the original advisory in review history')
      const card = JSON.parse(line).find(row => row.id === submitted.advisoryId)
      assert.equal(card.status, 'pending')
      assert.equal(card.currentPendingCard, current)
    }
    if (trigger === 'manual') {
      const auto = await api.prepareReview({ profile: 'reflection', userContext: 'Inspect the selected audience.' })
      assert.equal(auto.outcome, 'deferred')
      assert.equal(auto.dispatch, false)
      assert.equal(auto.reviewId, undefined)
    }
    await verify('reflection', true)
    await save('wholesale buyers')
    await verify('alignment', false)
  })
}

function capturedKnowledge(project, checkpoint) {
  const graph = { revision: 'rev:fixture', entities: [{ id: 'source-record', properties: { evidence: body } }], relations: [] }
  return { project, checkpoint, sourceCheckpoint: checkpoint, knowledgeRevision: graph.revision, graph,
    context: JSON.stringify({ entities: graph.entities, relations: graph.relations }) }
}

for (const host of ['codex', 'workbuddy']) test(`${host} reviewer reads methods and exact KAG pins without preloaded or duplicate graph evidence`, async t => {
  const f = await fixture()
  t.after(() => f.close())
  const project = f.server.project
  await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'native-reader-context' })
  const projectId = project.project.metadata.id
  const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, host,
    knowledge: { captureReview: async checkpoint => capturedKnowledge(projectId, checkpoint) } })
  const batch = await api.prepareReviews({ profiles: ['alignment'] })
  const ref = batch.requests[0]
  assert.equal(ref.dispatch, true)
  assert.equal(ref.prompt, undefined)
  assert.match(batch.requestReadGuidance, /Before investigation .*full design_read_review input with complete prompt, schema and input pins/)
  assert.match(batch.requestReadGuidance, /parent or reviewer may bind the actual child/i)

  const request = await api.readReview({ reviewId: ref.reviewId })
  assert.ok(request.prompt && request.schema && request.input)
  assert.equal(request.revisionChanged, false)
  assert.equal(request.superseded, false)
  assert.match(request.prompt, /design_query_knowledge/)
  assert.match(request.prompt, host === 'workbuddy' ? /Mandatory original-source contract: read only Design Files committed at/ : /Read current Design Files yourself/)
  assert.match(request.prompt, /main conversation must not wait/)
  assert.ok(request.prompt.startsWith(core.officialAdvisoryProfile(core.OFFICIAL_ALIGNMENT_PROFILE).prompt), 'the complete domain method is retained')
  assert.doesNotMatch(request.prompt, /Main Agents, Producers and Workers|On DSH the main Agent|Forward supplied pins to Workers/)
  assert.match(request.prompt, /KAG is an optional read-only discovery aid/)
  assert.match(request.prompt, /unchanged filters/)
  assert.match(request.prompt, /direction is STORAGE incoming\/outgoing/)
  assert.match(request.prompt, /most specific evidenced unit\/field/)
  assert.match(request.prompt, /partial page, unfinished index or isolated node is not proof of missing design/)
  assert.ok(request.prompt.includes(core.knowledgeReviewGuidance(project.kit.relationVocabulary)), 'shared relationship evidence and semantic constraints are retained')
  if (host === 'workbuddy') {
    assert.match(request.prompt, /choose relevant regular files/)
    assert.match(request.prompt, /rather than reading every file or all history by default/)
    assert.match(request.prompt, /page\.complete=true/)
    assert.match(request.prompt, /Do not omit or replace the checkpoint/)
  }
  assert.deepEqual(request.knowledge, {
    project: projectId, checkpoint: batch.revision.checkpoint,
    sourceCheckpoint: batch.revision.checkpoint, knowledgeRevision: 'rev:fixture',
  })
  const pins = request.prompt.match(/Stored KAG query pins: (\{[^\n]+?\})\./)
  assert.ok(pins)
  assert.deepEqual(JSON.parse(pins[1]), { project: projectId, checkpoint: batch.revision.checkpoint, revision: 'rev:fixture' })
  assert.equal(JSON.stringify(request).includes(marker), false)
  assert.ok(JSON.stringify(request).length < body.length / 2, 'internal graph size must not inflate reviewer startup')

  const nativeRun = { runId: '00000000-0000-4000-8000-000000000099', parentRunId: threadId,
    transcriptPath: join(f.root, 'reviewer.jsonl') }
  await api.bindReviewRun({ reviewId: ref.reviewId, nativeRun })
  assert.deepEqual((await api.readReview({ reviewId: ref.reviewId })).nativeRun, nativeRun)
  const stored = JSON.parse(await readFile(join(f.options.stateRoot, projectId, `reviews-${nativeScope(host, threadId)}.json`), 'utf8')).requests[ref.reviewId]
  assert.equal(stored.knowledge.graph.entities[0].properties.evidence, body, 'result validation retains its exact captured graph')
  assert.equal(stored.prompt.includes(marker), false)
  await assert.rejects(api.readReview({ reviewId: 'not-a-request' }), /Unknown review ID/)
})

test('service-managed reviewers retain their existing supplied graph context and snapshot', async t => {
  const f = await fixture()
  t.after(() => f.close())
  const project = f.server.project
  await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'managed-reader-context' })
  const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, managedExecution: true,
    mediaInspectionEntry: join(f.root, 'scripts/design.mjs'),
    knowledge: { captureReview: async checkpoint => capturedKnowledge(project.project.metadata.id, checkpoint) } })
  const request = await api.claimManagedReview({ profile: 'alignment', ownerId: 'fixture-owner' })
  assert.equal(request.status, 'running')
  assert.ok(request.prompt.includes(marker), 'the service-managed supplied-context path is unchanged')
  assert.equal(request.knowledge.graph.entities[0].properties.evidence, body)
  assert.ok(request.prompt.includes(core.KNOWLEDGE_AGENTIC_GUIDANCE), 'managed execution retains its original complete guidance')
  assert.match(request.prompt, /Return only the requested JSON result directly\. The service collects your output/)
  assert.doesNotMatch(request.prompt, /retry the same review at most once|Use that existing binding/)
  assert.doesNotMatch(request.prompt, /Optional bounded media evidence:|inspect-media --project/)
})

test('all native GRA profiles retain their methods and bounded submission guidance without KAG', async t => {
  const f = await fixture()
  t.after(() => f.close())
  const project = f.server.project
  await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'native-review-completion' })
  const mediaInspectionEntry = join(f.root, 'scripts/design.mjs')
  const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, host: 'workbuddy', mediaInspectionEntry })
  const profiles = { grounding: core.OFFICIAL_GROUNDING_PROFILE, reflection: core.OFFICIAL_REFLECTION_PROFILE, alignment: core.OFFICIAL_ALIGNMENT_PROFILE }
  const batch = await api.prepareReviews({ profiles: Object.keys(profiles), userContext: 'Review existing saved evidence only.' })
  assert.equal(batch.requests.length, 3)
  for (const ref of batch.requests) {
    const request = await api.readReview({ reviewId: ref.reviewId })
    assert.equal(request.knowledge, undefined)
    assert.ok(request.prompt.startsWith(core.officialAdvisoryProfile(profiles[request.profile]).prompt))
    assert.deepEqual(request.schema, core.officialAdvisoryProfile(profiles[request.profile]).outputSchema)
    assert.match(request.prompt, /Current user context: Review existing saved evidence only/)
    assert.match(request.prompt, /choose relevant regular files/)
    assert.match(request.prompt, /registered nativeRun from design_read_review/)
    assert.match(request.prompt, /if still unbound, report pending binding and yield without polling/)
    assert.match(request.prompt, /numbers remain numbers, booleans remain booleans, and arrays remain arrays/)
    assert.match(request.prompt, /correct the identified field .* retry the same review at most once/)
    assert.match(request.prompt, /submission delivery\/acceptance is uncertain, stop and return the concrete diagnostic/)
    assert.match(request.prompt, /Do not restart the review, blindly replay a submission/)
    assert.match(request.prompt, /internal state or sibling transcripts through shell commands/)
    assert.match(request.prompt, /accepted advisory with knowledgeError is already submitted/)
    assert.match(request.prompt, /claim completion only after a successful submission receipt/)
    assert.match(request.prompt, /main conversation must not wait/)
    assert.ok(request.prompt.includes(`node ${JSON.stringify(mediaInspectionEntry)} inspect-media`))
    assert.match(request.prompt, /manifest itself is not content inspection/)
    assert.match(request.prompt, /never|Never install\/download a decoder/)
  }
})

test('the shared native reviewer reference keeps autonomous evidence and bounded correction guidance', async () => {
  const text = await readFile(new URL('../plugin/design-system/skills/design-panel/native-execution.md', import.meta.url), 'utf8')
  assert.match(text, /reading every project file,[\s\S]*is not a submission prerequisite/)
  assert.match(text, /does not repeat the Producer\/Worker setup/)
  assert.match(text, /service owns\s+identity and freshness validation/)
  assert.match(text, /`schemaVersion` is the number `1`, not `"1"`/)
  assert.match(text, /one correction of the identified[\s\S]*one retry of the same review/)
  assert.match(text, /or delivery\/acceptance is uncertain, return the concrete diagnostic/)
  assert.match(text, /not permission for the main conversation to wait,[\s\S]*submit the child's result on its behalf/)
  assert.match(text, /`knowledgeError` is already submitted[\s\S]*without resubmitting/)
})

test('compact review status preserves current pins, binding and lifecycle without request material', async t => {
  const f = await fixture(); t.after(() => f.close())
  const project = f.server.project
  await project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'compact-review-start'})
  const projectId = project.project.metadata.id
  const api = createCompanionReviews({project,stateRoot:f.options.stateRoot,threadId,
    knowledge:{captureReview:async checkpoint=>capturedKnowledge(projectId,checkpoint)}})
  const batch = await api.prepareReviews({profiles:['grounding']})
  const reviewId = batch.requests[0].reviewId
  const full = await api.readReview({reviewId})
  assert.ok(full.prompt && full.schema && full.input)
  const compact = await api.readReview({reviewId,view:'status'})
  assert.equal(compact.view,'status')
  assert.equal(compact.projectId,projectId)
  assert.equal(compact.reviewId,reviewId)
  assert.equal(compact.status,'prepared')
  assert.equal(compact.nativeRun,null)
  assert.deepEqual(compact.revision,full.revision)
  assert.deepEqual(compact.pins,full.input.pins)
  assert.equal(compact.sequence,full.sequence)
  assert.equal(compact.revisionChanged,false)
  assert.equal(compact.superseded,false)
  for(const field of ['prompt','schema','input','knowledge','relationVocabulary','activeWork','result','historicalResult']) assert.equal(Object.hasOwn(compact,field),false,field)
  assert.equal(JSON.stringify(compact).includes(marker),false)
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length / 4)
  t.diagnostic(JSON.stringify({fullCharacters:JSON.stringify(full).length,statusCharacters:JSON.stringify(compact).length,modelCalls:0}))
  assert.match(full.prompt,/view: "status"/)
  assert.match(full.prompt,/existing Common bridge CLI fallback/)
  assert.deepEqual(await api.readReview({reviewId,view:'full'}),full,'complete requests remain explicitly available')
  compact.pins.length=0;compact.revision.kit='caller mutation'
  assert.deepEqual((await api.readReview({reviewId,view:'status'})).pins,full.input.pins)
  const nativeRun={runId:'00000000-0000-4000-8000-000000000098',parentRunId:threadId,transcriptPath:join(f.root,'compact-reviewer.jsonl')}
  await api.bindReviewRun({reviewId,nativeRun})
  const running=await api.readReview({reviewId,view:'status'})
  assert.equal(running.status,'running');assert.deepEqual(running.nativeRun,nativeRun)
  assert.equal((await api.submitReview({reviewId,nativeRun,result:{schemaVersion:1,inconsistencies:[]}})).status,'completed')
  assert.equal((await api.readReview({reviewId,view:'status'})).status,'completed','zero findings are a valid completion')
  await api.prepareReviews({profiles:['grounding'],userContext:'A different scoped review'})
  assert.equal((await api.readReview({reviewId,view:'status'})).superseded,true)
  await project.savePanel({skill:'smart_questions',state:{questions:{goal:{prompt:'Goal',kind:'text',answer:'Changed goal'}}},eventId:'compact-review-changed'})
  const changed=await api.readReview({reviewId,view:'status'})
  assert.equal(changed.revisionChanged,true)
  assert.equal(changed.revisionChanged,(await api.readReview({reviewId})).revisionChanged)
  await assert.rejects(api.readReview({reviewId:'not-a-request',view:'status'}),/Unknown review ID/)
  await assert.rejects(api.readReview({reviewId,view:'invalid'}),/view/)
  const foreign=await fixture();t.after(()=>foreign.close())
  const other=createCompanionReviews({project:foreign.server.project,stateRoot:foreign.options.stateRoot,threadId})
  await assert.rejects(other.readReview({reviewId,view:'status'}),/Unknown review ID/)
})

test('Companion discovers related locators through pinned queries without fabricating source reads',async t=>{
  const f=await fixture();t.after(()=>f.close())
  const project=f.server.project,projectId=project.project.metadata.id,revision='rev:related'
  await project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'related-source-start'})
  const calls=[]
  let fail=false,empty=false
  const api=createCompanionReviews({project,stateRoot:f.options.stateRoot,threadId,knowledge:{
    captureReview:async checkpoint=>core.readAdvisoryDesignKnowledge({project:projectId,checkpoint},{query:async()=>({revision,entities:[],relations:[]})},30,{},revision),
    query:async args=>{
      calls.push(args)
      if(fail)throw new Error('optional graph unavailable')
      const provenance=source=>({producer:'design-file-projection',checkpoint:args.checkpoint,evidence:[{source,revision:args.checkpoint,locator:'/decision'}]})
      const graph={revision,entities:empty?[]:[{id:'seed',entityType:'unit',label:'seed',lifecycle:'observed',properties:{},provenance:provenance('smart_questions/smart_questions.json')},
        {id:'neighbor',entityType:'unit',label:'neighbor',lifecycle:'observed',properties:{content:'DO_NOT_INLINE_GRAPH_BODY'},provenance:provenance('functions/functions.json')}],
        relations:empty?[]:[{id:'reference',relationType:'reference',from:'seed',to:'neighbor',lifecycle:'observed',properties:{},provenance:provenance('smart_questions/smart_questions.json')}]}
      return core.knowledgeReadResult(projectId,args.checkpoint,core.queryKnowledgeSnapshot(graph,{...args,projectId}))
    },
  }})
  const previous=process.env.YUGOO_ADVISORY_EVIDENCE_REUSE
  try {for(const setting of ['on','off']){
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE=setting
    const start=calls.length
    const batch=await api.prepareReviews({profiles:['grounding'],userContext:'related-source-'+setting})
    const request=await api.readReview({reviewId:batch.requests[0].reviewId})
    assert.equal(calls.length-start,3)
    assert.deepEqual(calls[start].sourceFiles,['smart_questions/smart_questions.json'])
    assert.equal(calls[start+1].sourceFiles,undefined)
    assert.deepEqual(calls[start+1].entityIds,[])
    assert.match(request.prompt,/Related original-source locators/)
    assert.match(request.prompt,/design_files\/functions\/functions.json/)
    assert.doesNotMatch(request.prompt,/DO_NOT_INLINE_GRAPH_BODY|Previously observed original excerpts/)
    assert.equal((await api.readReview({reviewId:request.reviewId,view:'status'})).prompt,undefined)
  }
  empty=true
  const noCandidates=await api.prepareReviews({profiles:['grounding'],userContext:'no-candidates'})
  assert.match((await api.readReview({reviewId:noCandidates.requests[0].reviewId})).prompt,/"sources":\[\]/)
  empty=false;fail=true
  const unavailable=await api.prepareReviews({profiles:['grounding'],userContext:'graph-unavailable'})
  const request=await api.readReview({reviewId:unavailable.requests[0].reviewId})
  assert.ok(request.schema&&request.input)
  assert.match(request.prompt,/Optional related-source discovery unavailable/)
  } finally {if(previous===undefined)delete process.env.YUGOO_ADVISORY_EVIDENCE_REUSE;else process.env.YUGOO_ADVISORY_EVIDENCE_REUSE=previous}
})
