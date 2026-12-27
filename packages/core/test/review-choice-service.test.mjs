import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, readdir, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { register } = await import('tsx/esm/api'); register()
const { default: DesignService } = await import('../src/design-service.ts')
const { DesignJournalRegistry } = await import('../src/design-journal-registry.ts')
const { DesignJournalStorage } = await import('../src/design-journal-storage.ts')
const { parseSessionDesignAdvisories } = await import('../src/design-advisory-events.ts')
const { registerKnowledgeOrchestrationTools } = await import('../src/dsh-knowledge-orchestration-tools.ts')
const { officialAdvisoryProfile, OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_REFLECTION_PROFILE, OFFICIAL_GROUNDING_PROFILE } = await import('../src/official-advisory-profiles.ts')

const input = { schemaVersion:1, runId:'review', resultId:'result', pins:[{source:'design-revision',revision:'1'}],facetRefs:['facts'] }
const output = {schemaVersion:1,questions:[{id:'audience',facets:['facts'],decision:'Audience',question:'Who uses this?',rationale:'Different workflows',impact:'Navigation'}]}
test('review tools use configured profile identities and distinguish manual review scope', () => {
  const tools = new Map()
  registerKnowledgeOrchestrationTools({ tools: { register: tool => tools.set(tool.name, tool) } }, {})
  for (const name of ['design_request_reviews', 'design_recheck_reviews']) {
    assert.match(tools.get(name).description, /exact profile IDs from <design-knowledge-status>/)
  }
  assert.match(tools.get('design_recheck_reviews').description, /matching active scope and target/)
})

test('DSH registers callable read/select tools and forwards exact selection arguments',async()=>{
  const tools=[],calls=[]
  registerKnowledgeOrchestrationTools({tools:{register:tool=>tools.push(tool)}},{
    reviewActionOptions:async(...args)=>{calls.push(args);return {revision:2}},
    selectReviewAction:async(...args)=>{calls.push(args);return {status:'accepted'}},
  })
  const read=tools.find(t=>t.name==='design_read_review_action'),select=tools.find(t=>t.name==='design_select_review_action')
  assert.ok(read && select)
  assert.match(select.description, /host-question.*alignment.*host-research.*reflection/)
  assert.match(select.parameters.properties.skillName.description, /Omit for host-question, host-research and no-action/)
  assert.match(select.parameters.properties.revision.description, /DesignJournal revision, not the design-revision/)
  assert.match(select.parameters.properties.selectionRevision.description, /selected-project binding revision/)
  const agent={id:'a'},args={advisoryId:'advice',acceptanceReceiptId:'accepted',kitName:'custom',kitVersion:'1.0',kind:'no-action',projectId:'project',selectionRevision:1,revision:2,reason:'Resolved'}
  assert.equal(JSON.parse((await read.execute({advisoryId:'advice'},{agent})).content).revision,2)
  await select.execute(args,{agent})
  assert.deepEqual(calls,[[agent,'advice'],[agent,args]])
  await assert.rejects(select.execute(args,{}),/Agent is required/)
})
test('official Web App loads candidate hints without a unique question capability',async()=>{
  const { loadDesignKit }=await import('../src/kit-loader.ts')
  const { reviewCandidates }=await import('../src/review-support.ts')
  const root=fileURLToPath(new URL('../../skills-web-app/',import.meta.url))
  const kit=await loadDesignKit({readText:async p=>readFile(p,'utf8').catch(()=>undefined),
    listDir:p=>readdir(p),isDirectory:async p=>(await stat(p)).isDirectory()},root,{sourceId:'review-choice-official-source'})
  assert.deepEqual(reviewCandidates(kit,'alignment').map(x=>x.name),['smart_questions'])
  assert.deepEqual(reviewCandidates(kit,'reflection').map(x=>x.name),['research'])
  assert.equal(kit.skills.find(x=>x.name==='smart_questions').metadata.skillManifest.semantic_capabilities,undefined)
})
test('official profiles propose choices, not fixed Question or Research targets', () => {
  const alignment=officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE).project(input,output).advisories[0]
  assert.equal(alignment.actionSpec.kind,'review-choice')
  assert.equal(alignment.actionSpec.profile,'alignment')
  assert.match(alignment.acceptanceInstruction,/design_select_review_action/)
  assert.match(alignment.acceptanceInstruction,/design_read_review_action/)
  assert.doesNotMatch(alignment.acceptanceInstruction,/Who uses this\?/,'acceptance locates the complete finding instead of copying it again')
  assert.equal(alignment.items[0].title, 'Who uses this?', 'the authoritative question remains complete')
  assert.equal(alignment.items[0].rationale, 'Different workflows')
  assert.doesNotMatch(alignment.acceptanceInstruction,/invoke exactly one current Kit question capability/)
  const reflection=officialAdvisoryProfile(OFFICIAL_REFLECTION_PROFILE).project(input,{schemaVersion:1,researchNeeds:[{id:'r',facets:['facts'],uncertainty:'Unknown API',whyExternalKnowledge:'Published API matters',researchQuestion:'Which API?',suggestedSources:[]}]}).advisories[0]
  assert.deepEqual(reflection.actionSpec,{kind:'review-choice',profile:'reflection',entityRefs:['research-r']})
})

test('advisory context reads restored Journal state without emitting duplicate inbox messages', async () => {
  const agent = {inject() { assert.fail('aggregate routing belongs in runtime context') }}
  let project = 'project-one', reads = 0, afterRead
  const receiver = {activeWorkspaces:new Map([[agent, {project:{projectId:project, root:'/selected-project'}}]]),
    selectionForAgent: () => project ? {projectId:project} : undefined,
    journals:{async read(root, id) { reads++; assert.equal(root, '/selected-project'); assert.equal(id, 'project-one'); afterRead?.(); return {snapshot:{advisories:[]}} }},
    advisoryCurrency: () => ({}), currentAdvisoryEntries: entries => entries}
  const render = () => DesignService.prototype.renderAdvisoryProjection.call(receiver, agent)
  const initial = await render(); assert.match(initial, /count="0"/)
  assert.equal(await render(), initial, 'unchanged Journal state is deduplicable by the Host')
  assert.equal(reads, 2, 'restoration needs no old process-local projection cache')
  afterRead = () => { project = 'project-two' }
  assert.equal(await render(), '', 'selection changes during reading cannot leak the old project')
  project = undefined; assert.equal(await render(), '')
})

test('restored advisory context preserves deferral without repeatedly routing the user back to review', async t => {
  const root = await mkdtemp(join(tmpdir(), 'gra-deferred-context-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let journals = new DesignJournalRegistry(() => root)
  const advisory = officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE).project(input, output).advisories[0]
  await journals.publish(root, 'project', advisory)
  const render = async (designRevision = 1) => {
    const agent = { inject() { assert.fail('restoration must not inject another inbox message') } }
    const receiver = {
      activeWorkspaces: new Map([[agent, { project: { projectId: 'project', root } }]]),
      selectionForAgent: () => ({ projectId: 'project' }), journals,
      advisoryCurrency: () => ({ designRevision }), currentAdvisoryEntries: DesignService.prototype.currentAdvisoryEntries,
    }
    return DesignService.prototype.renderAdvisoryProjection.call(receiver, agent)
  }
  assert.match(await render(), /count="1" actionable="1"/)
  const stale = await render(2)
  assert.match(stale, /count="1" actionable="0" stale="1"/)
  assert.ok(!stale.includes(advisory.id) && !stale.includes(advisory.summary))
  await journals.decide(root, 'project', { advisoryId: advisory.id, decision: 'deferred' }, [])
  journals = new DesignJournalRegistry(() => root)
  const restored = await render()
  assert.match(restored, /count="1" actionable="0"/)
  assert.ok(restored.includes(`[deferred] ${advisory.summary}`), 'retain the finding and its human disposition')
  assert.doesNotMatch(restored, /When offering the next host-native Design choice/)
  assert.match(restored, /unless the user asks to revisit it or materially new evidence/)
  assert.equal(await render(), restored, 'unchanged restored context remains deduplicable')
  const pending = officialAdvisoryProfile(OFFICIAL_REFLECTION_PROFILE).project(
    { ...input, runId: 'new-review', resultId: 'new-result' },
    { schemaVersion: 1, researchNeeds: [{ id: 'api', facets: ['facts'], uncertainty: 'Unknown API', whyExternalKnowledge: 'Published API matters', researchQuestion: 'Which API?', suggestedSources: [] }] },
  ).advisories[0]
  await journals.publish(root, 'project', pending)
  const mixed = await render()
  assert.match(mixed, /count="2" actionable="1"/)
  assert.ok(mixed.includes(`[pending] ${pending.summary}`))
  assert.ok(mixed.includes(pending.id) && mixed.includes(advisory.id), 'source references survive mixed pending/deferred projection')
  assert.match(mixed, /reviewing these 1 pending advisory item\(s\)/)
  assert.match(mixed, /No source has a reserved option/)
  assert.match(mixed, /context does not trigger next-step recommendations/)
  assert.match(mixed, /preserves their references and exact action-receipt pairings, not combined authorization/)
  assert.doesNotMatch(mixed, /reserve one option|leaving at most two/)
  assert.match(mixed, /Do not repeat deferred advice unless/)
  const outdated = await render(2)
  assert.match(outdated, /count="2" actionable="0" stale="2"/)
  assert.ok(!outdated.includes(advisory.id) && !outdated.includes(pending.id))
  assert.equal(await render(), mixed, 'the inbox and routing context are derived without mutating dispositions')
  const latest = officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE).project(
    { ...input, runId: 'latest', resultId: 'updated', pins: [{ source: 'design-revision', revision: '2' }] },
    { ...output, questions: [{ ...output.questions[0], id: 'privacy', decision: 'Privacy', question: 'Who can see submissions?' }] },
  ).advisories[0]
  await journals.publish(root, 'project', latest)
  const partial = await render(2)
  assert.match(partial, /count="2" actionable="1" stale="1"/)
  assert.ok(partial.includes(latest.id) && !partial.includes(pending.id) && !partial.includes(advisory.id))
  const accepted = await journals.decide(root, 'project', { advisoryId: advisory.id, decision: 'accepted' }, [])
  assert.equal(accepted.find(entry => entry.advisory.id === advisory.id).status, 'accepted', 'explicit later acceptance still works')
})

test('advisory reads reflect disposition without publishing acceptance instructions early', async t => {
  const cases = [
    [OFFICIAL_ALIGNMENT_PROFILE, output],
    [OFFICIAL_REFLECTION_PROFILE, {schemaVersion:1,researchNeeds:[{id:'api',facets:['facts'],uncertainty:'Unknown API',whyExternalKnowledge:'Published API matters',researchQuestion:'Which API?',suggestedSources:[]}]}],
    [OFFICIAL_GROUNDING_PROFILE, {schemaVersion:1,inconsistencies:[{id:'conflict',facets:['facts'],summary:'Conflicting access rules',authoritativeReference:'design_files/rules.json',correction:'Align the page with the saved rule.',affectedFacets:['facts']}]}],
  ]
  for (const [profile, result] of cases) for (const status of ['pending','deferred','rejected','accepted']) {
    await t.test(`${profile}: ${status}`, async () => {
      const root = await mkdtemp(join(tmpdir(),'advisory-read-disposition-'))
      try {
        const journals = new DesignJournalRegistry(() => root)
        const advisory = officialAdvisoryProfile(profile).project(input,result).advisories[0]
        await journals.publish('scope','main',advisory)
        const actions=advisory.actionSpec.kind==='bundle-revisions'?advisory.actionSpec.targets.map(target=>({
          actionId:`bundle:${target.skillName}`,target:{kitName:'custom',kitVersion:'1.0',skillName:target.skillName,bundleVersion:'1.0',entityRefs:target.entityRefs},
        })):[]
        if (status !== 'pending') await journals.decide('scope','main',{advisoryId:advisory.id,decision:status},status==='accepted'?actions:[])
        const service = {journals,kitForAgent:()=>({name:'custom',version:'1.0',skills:[{name:'interview',version:'1.0',description:'Clarify',metadata:{}}]}),
          selectionForAgent:()=>({projectId:'project',revision:1}),withJournal:(_agent,fn)=>fn('scope','main',{projectId:'project'})}
        const before = await journals.read('scope','main')
        const tools = []
        registerKnowledgeOrchestrationTools({tools:{register:tool=>tools.push(tool)}},{
          reviewActionOptions: (...args)=>DesignService.prototype.reviewActionOptions.call(service,...args),
        })
        const read = tools.find(tool=>tool.name==='design_read_review_action')
        const options = JSON.parse((await read.execute({advisoryId:advisory.id},{agent:{}})).content)
        const {acceptanceInstruction, ...facts} = advisory
        assert.equal(options.entry.status,status)
        assert.deepEqual(options.entry.advisory,status==='accepted'?advisory:facts)
        const kinds = options.instruction.match(/host-(?:question|research)/g) ?? []
        const expected = profile === OFFICIAL_ALIGNMENT_PROFILE ? ['host-question'] : ['host-research']
        assert.deepEqual(kinds, status === 'accepted' && advisory.actionSpec.kind === 'review-choice' ? expected : [])
        if (status === 'accepted' && profile === OFFICIAL_ALIGNMENT_PROFILE) {
          assert.match(options.instruction, /top-level revision.*Host actions grant no Design File write authority/)
          assert.match(options.instruction, /already answered, choose no-action unless the user explicitly reopens/)
          assert.match(options.instruction, /every option and recommendation against all settled constraints/)
        } else assert.doesNotMatch(options.instruction, /remaining trade-off/)
        if (status === 'accepted') {
          assert.equal(options.entry.advisory.acceptanceInstruction,acceptanceInstruction)
          assert.equal(options.entry.acceptanceReceiptId,before.snapshot.advisories[0].acceptanceReceiptId)
          assert.equal(options.candidates.length,advisory.actionSpec.kind==='review-choice'?1:0)
        } else {
          assert.equal(Object.hasOwn(options.entry.advisory,'acceptanceInstruction'),false)
          assert.ok(options.instruction.includes(`is ${status}`))
          assert.doesNotMatch(options.instruction,/For design_select_review_action|Revalidate current evidence and necessity before selecting/)
          assert.deepEqual(options.candidates,[])
        }
        assert.deepEqual(await journals.read('scope','main'),before,'read preserves publication, disposition and receipts')
      } finally {await rm(root,{recursive:true,force:true})}
    })
  }
})

test('legacy accepted advice retains its instruction through execution and restart', async () => {
  const root=await mkdtemp(join(tmpdir(),'legacy-advisory-read-'))
  try {
    const journals=new DesignJournalRegistry(()=>root)
    const {actionSpec,...projected}=officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE).project(input,output).advisories[0]
    const advisory={...projected,schemaVersion:1}
    await journals.publish('scope','main',advisory)
    const [accepted]=await journals.decide('scope','main',{advisoryId:advisory.id,decision:'accepted'},[])
    for (const state of ['queued','running','failed','queued','running','needs-user-input','queued','running','completed']) {
      // Historical records remain readable; current callers cannot execute v1 advice.
      await new DesignJournalStorage(root).append('main',{type:'design/advisory-execution',data:{advisoryId:advisory.id,receiptId:accepted.acceptanceReceiptId,state}})
      const reopened=new DesignJournalRegistry(()=>root)
      const service={journals:reopened,kitForAgent:()=>({name:'custom',version:'1.0',skills:[]}),
        selectionForAgent:()=>({projectId:'project',revision:1}),withJournal:(_agent,fn)=>fn('scope','main',{projectId:'project'})}
      const options=await DesignService.prototype.reviewActionOptions.call(service,{},advisory.id)
      assert.equal(options.entry.status,state)
      assert.equal(options.entry.acceptanceReceiptId,accepted.acceptanceReceiptId)
      assert.deepEqual(options.entry.advisory,advisory)
      assert.doesNotMatch(options.instruction,/without treating this advisory as an accepted task/)
      assert.deepEqual(options.candidates,[],'legacy advice cannot use the v2 choice protocol')
    }
  } finally {await rm(root,{recursive:true,force:true})}
})

async function fixture(questions = output.questions) {
  const root=await mkdtemp(join(tmpdir(),'gra-choice-service-'))
  const journals=new DesignJournalRegistry(()=>root)
  const kit={name:'custom',version:'1.0',skills:[{name:'interview',version:'2.0',description:'Clarify product choices',metadata:{}}]}
  const advisory=officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE).project(input,{...output,questions}).advisories[0]
  await journals.publish('scope','main',advisory)
  const entries=await journals.decide('scope','main',{advisoryId:advisory.id,decision:'accepted'},[])
  let binding={projectId:'project',revision:1}
  const service={journals,kitForAgent:()=>kit,selectionForAgent:()=>binding,withJournal:(_a,fn)=>fn('scope','main',{projectId:'project'}),notifyWorkspaceChange(){},injectAdvisoryProjection(){}}
  const read=()=>DesignService.prototype.reviewActionOptions.call(service,{},advisory.id)
  const select=params=>DesignService.prototype.selectReviewAction.call(service,{},params)
  const options=await read()
  const request={advisoryId:advisory.id,acceptanceReceiptId:entries[0].acceptanceReceiptId,revision:options.revision,projectId:'project',selectionRevision:1,kitName:kit.name,kitVersion:kit.version,reason:'Current evidence requires a short interview'}
  return {read,select,request,kit,service,switchProject:()=>{binding={projectId:'other',revision:2}},close:async()=>{await rm(root,{recursive:true,force:true})}}
}

test('current selection identity and receipts stay ahead of long complete findings', async () => {
  const questions = [{ ...output.questions[0], decision: 'Which conditions apply? ' + 'Relevant scope. '.repeat(240),
    rationale: 'Confirmed user context. '.repeat(250) }]
  const f = await fixture(questions)
  try {
    const before = await f.service.journals.read('scope', 'main')
    const options = await f.read(), wire = JSON.stringify(options), prefix = wire.slice(0, 2000)
    assert.ok(wire.length > 10000, 'exercise a finding large enough for Host result pruning')
    for (const [key, value] of Object.entries({...f.request, revision:before.revision})) {
      if (['projectId','selectionRevision','revision','kitName','kitVersion','acceptanceReceiptId'].includes(key)) {
        assert.ok(prefix.includes(JSON.stringify(key)+':'+JSON.stringify(value)), `${key} remains in the short response head`)
      }
    }
    assert.deepEqual(options.entry, before.snapshot.advisories[0], 'all findings, references, disposition and receipts remain complete')
    assert.deepEqual(options.entry.advisory.items.map(item => item.rationale), questions.map(q => q.rationale))
    assert.match(options.instruction, /top-level revision \(the current DesignJournal revision\)/)
    assert.equal(options.revision, 2)
    assert.equal(options.entry.advisory.inputs.find(pin => pin.source === 'design-revision').revision, '1')
    assert.deepEqual(await f.service.journals.read('scope', 'main'), before, 'reading never changes the journal')
  } finally { await f.close() }
})

test('wrong Design revision reports the exact conflict and rereading recovers the original acceptance', async () => {
  const f = await fixture()
  try {
    const before = await f.service.journals.read('scope', 'main')
    await assert.rejects(f.select({...f.request,kind:'no-action',revision:1}), error => {
      assert.match(error.message, /journal revision changed before selection \(expected 1, current 2\)/)
      assert.match(error.message, /design_read_review_action.*top-level revision \(DesignJournal\), not the advisory's design-revision/)
      assert.match(error.message, /waiting or retrying the same stale value cannot resolve/)
      return true
    })
    assert.deepEqual(await f.service.journals.read('scope', 'main'), before, 'failed choice retains the original accepted receipt and facts')
    const current = await f.read()
    const request = {...f.request,kind:'no-action',revision:current.revision}
    const selected = await f.select(request)
    assert.equal(selected.acceptanceReceiptId, f.request.acceptanceReceiptId)
    assert.equal(selected.selection.kind, 'no-action')
    assert.deepEqual(selected.actionReceipts, [], 'no-action still grants no Design write authority')
    assert.deepEqual(await f.select(request), selected, 'lost-response retry remains idempotent after the journal advances')
    assert.equal((await f.service.journals.read('scope', 'main')).revision, before.revision + 1)
  } finally { await f.close() }
})

test('unmarked suitable Bundle can be selected; exact target is minted only after selection',async()=>{
  const f=await fixture()
  try {
    const options=await f.read()
    assert.deepEqual(options.entry.actionReceipts,[])
    assert.deepEqual(options.candidates[0].review_support,[])
    const selected=await f.select({...f.request,kind:'bundle',skillName:'interview'})
    assert.deepEqual((await f.select({...f.request,kind:'bundle',skillName:'interview'})).actionReceipts,selected.actionReceipts,'lost response retries reuse the original receipt')
    assert.equal(selected.actionReceipts.length,1)
    assert.deepEqual(selected.actionReceipts[0].target,{kitName:'custom',kitVersion:'1.0',skillName:'interview',bundleVersion:'2.0',entityRefs:['question-audience']})
    const wire={advisory:selected.advisory,status:selected.status,stale:false,acceptanceReceiptId:selected.acceptanceReceiptId,
      actionReceipts:selected.actionReceipts,executionStatus:selected.executionStatus,selection:selected.selection}
    assert.deepEqual(parseSessionDesignAdvisories([wire])[0].selection,selected.selection)
    assert.throws(()=>parseSessionDesignAdvisories([{...wire,selection:{...selected.selection,acceptanceReceiptId:'foreign'}}]),/identity mismatch/)
    assert.throws(()=>parseSessionDesignAdvisories([{...wire,actionReceipts:[{...selected.actionReceipts[0],target:{...selected.actionReceipts[0].target,skillName:'foreign'}}]}]),/action mismatch/)
  } finally {await f.close()}
})

test('host fallback mints no write receipt and wrong Kit, revision, or target is rejected',async()=>{
  const f=await fixture()
  try {
    await assert.rejects(f.select({...f.request,kind:'bundle',skillName:'absent'}),/not in/)
    await assert.rejects(f.select({...f.request,kind:'no-action',kitVersion:'changed'}),/context changed/)
    await assert.rejects(f.select({...f.request,kind:'no-action',revision:0}),/revision changed/)
    await assert.rejects(f.select({...f.request,kind:'host-question',skillName:'interview'}),/cannot carry/)
    const selected=await f.select({...f.request,kind:'host-question'})
    assert.equal(selected.actionReceipts.length,0)
    assert.notEqual(selected.status,'completed','selection is not evidence of execution')
    const restored = await f.read()
    assert.deepEqual(restored.entry.selection, selected.selection)
    assert.deepEqual(restored.candidates, [])
    assert.match(restored.instruction, /Do not select again or repeat an answered question/)
    assert.doesNotMatch(restored.instruction, /choose no-action|For design_select_review_action/)
    const wire={advisory:selected.advisory,status:selected.status,stale:false,acceptanceReceiptId:selected.acceptanceReceiptId,
      actionReceipts:selected.actionReceipts,executionStatus:selected.executionStatus,selection:{...selected.selection,kind:'host-research'}}
    assert.throws(()=>parseSessionDesignAdvisories([wire]),/profile mismatch/)
  } finally {await f.close()}
})

test('project switching while an options read is pending cannot mix Kit and journal scopes',async()=>{
  const f=await fixture()
  try {
    const original=f.service.journals.read.bind(f.service.journals)
    f.service.journals.read=async(...args)=>{const result=await original(...args);f.switchProject();return result}
    await assert.rejects(f.read(),/project changed/)
    await assert.rejects(f.select({...f.request,kind:'host-question'}),/project changed/)
  } finally {await f.close()}
})

test('Grounding details read by exact report id preserves receipts and cannot select another Bundle', async () => {
  const root = await mkdtemp(join(tmpdir(), 'grounding-read-service-'))
  try {
    const journals = new DesignJournalRegistry(() => root)
    const kit = { name: 'fixture', version: '1.0', skills: ['design_style', 'page_design'].map(name => ({ name, version: '1.0' })) }
    const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE)
    const advice = (runId, detail) => profile.project({ ...input, runId }, { schemaVersion: 1, inconsistencies: [{
      id: 'GND-004', facets: ['page_design', 'design_style'], summary: detail,
      authoritativeReference: 'design_files/page_design/pages/detail.html', correction: detail, affectedFacets: ['page_design', 'design_style'],
    }] }).advisories[0]
    const previous = advice('previous', 'Change the sidebar layout.')
    const current = advice('current', 'Fix ../tokens.css to ../../design_style/tokens.css.')
    for (const advisory of [previous, current]) await journals.publish('scope', 'main', advisory)
    const actions = current.actionSpec.targets.map(target => ({ actionId: `bundle:${target.skillName}`,
      target: { kitName: kit.name, kitVersion: kit.version, skillName: target.skillName, bundleVersion: '1.0', entityRefs: target.entityRefs } }))
    await journals.decide('scope', 'main', { advisoryId: current.id, decision: 'accepted' }, actions)
    const service = { journals, kitForAgent: () => kit, selectionForAgent: () => ({ projectId: 'project', revision: 1 }),
      withJournal: (_agent, fn) => fn('scope', 'main', { projectId: 'project' }) }
    const before = await journals.read('scope', 'main')
    const read = advisoryId => DesignService.prototype.reviewActionOptions.call(service, {}, advisoryId)
    const options = await read(current.id)
    assert.equal(options.entry.advisory.id, current.id)
    assert.equal(options.entry.status, 'accepted')
    assert.match(options.entry.advisory.items[0].detail, /tokens\.css/)
    assert.doesNotMatch(options.entry.advisory.items[0].detail, /sidebar/)
    assert.equal(options.entry.actionReceipts.length, 2)
    assert.deepEqual(options.candidates, [], 'fixed targets expose no new choice authority')
    assert.match((await read(previous.id)).entry.advisory.items[0].detail, /sidebar/)
    await assert.rejects(read(current.items[0].id), /unknown advisory.*full advisoryId/)
    await assert.rejects(DesignService.prototype.selectReviewAction.call(service, {}, {
      advisoryId: current.id, acceptanceReceiptId: options.entry.acceptanceReceiptId, kind: 'bundle', skillName: 'page_design',
      reason: 'Try to replace an existing target', projectId: 'project', selectionRevision: 1,
      revision: options.revision, kitName: kit.name, kitVersion: kit.version,
    }), /no agentic choice/)
    assert.deepEqual(await journals.read('scope', 'main'), before, 'reads and rejected selection never mutate receipts or the journal')
  } finally { await rm(root, { recursive: true, force: true }) }
})
