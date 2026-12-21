import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api'); register()
const { default: DesignService } = await import('../src/design-service.ts')
const { DshAdvisoryScheduler } = await import('../src/dsh-advisory-plugin.ts')
const { dshAdvisoryReviewIdentity } = await import('../src/dsh-advisory-context.ts')
const { OFFICIAL_GROUNDING_PROFILE: profile } = await import('../src/official-advisory-profiles.ts')
const { deriveReviewStatuses } = await import('../src/design-knowledge-status.ts')
const { parseAdvisoryReviewCompletion } = await import('../src/design-journal.ts')
const agent={id:'reuse-agent',status:'idle',session:{snapshotEvents:()=>[]}}
const kit={name:'test',version:'1.0',relationVocabulary:{revision:'v1'}}
const change={journalRevision:7,commit:'current',skill:'facts',kit:kit.name,version:kit.version}
const reviewIdentity=dshAdvisoryReviewIdentity(agent,profile,undefined,change.skill,['facts'])
const completion={profile,reviewIdentity,designRevision:2,commit:'reviewed',itemCount:0,knowledgeUsed:false,
 fallbackReason:'unavailable',kit:kit.name,kitVersion:kit.version,vocabularyRevision:'v1',journalRevision:3}

test('completion input identity is optional for old records, strict and retained for current empty results',()=>{
 const {journalRevision,...data}=completion
 assert.equal(parseAdvisoryReviewCompletion(data).reviewIdentity,reviewIdentity)
 const {reviewIdentity:_identity,...old}=data
 assert.equal(parseAdvisoryReviewCompletion(old).reviewIdentity,undefined)
 for(const identity of ['',null,'wrong','a'.repeat(65)]) assert.throws(()=>parseAdvisoryReviewCompletion({...data,reviewIdentity:identity}),/reviewIdentity/)

})

test('reuse needs the same actual input identity, Kit pins and proven project evidence',async()=>{
 let recorded=completion,same=true,reads=0
 const owner={readDesignJournal:async()=>({snapshot:{reviewCompletions:[recorded]}}),kitForAgent:()=>kit,
  projectForAgent:async()=>({projectId:'project'}),designFilesForProject:async()=>({sameDesignEvidenceAt:async(a,b)=>{
   reads++;assert.equal(a,'reviewed');assert.equal(b,'current');return same
  }})}
 const check=identity=>DesignService.prototype.reviewPublicationUnchanged.call(owner,agent,{profile,checkpoint:'current',reviewIdentity:identity})
 assert.equal(await check(reviewIdentity),true)
 assert.equal(await check('b'.repeat(64)),false)
 recorded={...completion,reviewIdentity:undefined};assert.equal(await check(reviewIdentity),false)
 recorded={...completion,kitVersion:'2.0'};assert.equal(await check(reviewIdentity),false)
 recorded={...completion,vocabularyRevision:'v2'};assert.equal(await check(reviewIdentity),false)
 recorded=completion;same=false;assert.equal(await check(reviewIdentity),false)
 assert.equal(reads,2,'unknown identity never compares or guesses historical evidence')
 for(const depth of ['light','thorough']) assert.notEqual(dshAdvisoryReviewIdentity(agent,profile,depth,'facts',['facts']),reviewIdentity)
 assert.notEqual(dshAdvisoryReviewIdentity(agent,profile,'standard','other',['facts']),reviewIdentity)
})

test('ordinary DSH auto skips before Knowledge/model preparation; explicit paths retain their semantics',async()=>{
 let policy={mode:'auto',autoMergeWindowMs:1000},checks=0,same=true
 const journal={records:[],snapshot:{latestDesignChange:change,design:{facts:{}},advisories:[],reviewCompletions:[completion]}}
 const scheduler=new DshAdvisoryScheduler({design:{kitForAgent:()=>kit,readReviewPolicy:async()=>policy,
  readDesignJournal:async()=>journal,projectForAgent:async()=>({projectId:'project'}),
  reviewPublicationUnchanged:async(_agent,target)=>{checks++;assert.equal(target.reviewIdentity,reviewIdentity);return same}},
  subagents:{},warn:assert.fail},{profiles:[profile]})
 scheduler.knowledgeWarmups=new Map();scheduler.knowledgeWarmups.get=()=>{throw Error('dispatch preparation reached')}
 const run=(attempt,publication=journal)=>scheduler.runProfile(agent,profile,7,new AbortController().signal,assert.fail,
  attempt ? {kind:'manual',revision:7,requestId:attempt,input:{policy,context:{}}} : undefined,assert.fail,
  publication && {target:{journal:publication},mergeable:true,reuseUnchanged:true})
 try {
  assert.equal(await run(),undefined);assert.equal(checks,1)
  same=false;await assert.rejects(run(),/dispatch preparation reached/);assert.equal(checks,2)
  same=true
  for(const next of [{mode:'every-publication',autoMergeWindowMs:1000},{mode:'auto',autoMergeWindowMs:0},{mode:'continuous',autoMergeWindowMs:1000}]) {
   policy=next;await assert.rejects(run(),/dispatch preparation reached/)
  }
  policy={mode:'auto',autoMergeWindowMs:1000}
  await assert.rejects(run('human-explicit'),/dispatch preparation reached/)
  await assert.rejects(scheduler.runProfile(agent,profile,7,new AbortController().signal,assert.fail),/dispatch preparation reached/)
  assert.equal(checks,2,'only ordinary auto publication tests equivalence')
 }finally{scheduler.dispose()}
})

test('source-equivalent freshness retains the original completion pin without fabricating a run',()=>{
 const journal={latestDesignChange:change,reviewCompletions:[completion]}
 assert.equal(deriveReviewStatuses(journal,[profile])[0].review,'due')
 const equivalent=deriveReviewStatuses(journal,[profile],undefined,new Map([[profile,true]]))[0]
 assert.equal(equivalent.review,'completed');assert.equal(equivalent.completedAt.commit,'reviewed')
 assert.equal(equivalent.completedAt.designRevision,2)
 assert.equal(journal.reviewCompletions[0],completion)
 const samePin={...journal,latestDesignChange:{...change,commit:completion.commit,journalRevision:completion.designRevision}}
 assert.equal(deriveReviewStatuses(samePin,[profile],undefined,new Map([[profile,false]]))[0].review,'due','changed scope/context requires review even at the same commit')
})

test('real Git evidence admits audit-only commits and rejects source or project Kit changes',async()=>{
 const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises')
 const {tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process')
 const {GitVersioning,nodeDesignProjectSpawn}=await import('../lib/index.js')
 const root=await mkdtemp(join(tmpdir(),'gra-publication-evidence-'))
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
 try {
  await mkdir(join(root,'design_files'));await mkdir(join(root,'design_kit'));await mkdir(join(root,'design_records/journal'),{recursive:true})
  await writeFile(join(root,'design_files/facts.json'),'{"saved":true}')
  await writeFile(join(root,'design_kit/kit.yaml'),'version: 1\n')
  git('init','--quiet');git('config','user.name','Test');git('config','user.email','test@local')
  const save=()=>{git('add','.');git('commit','--quiet','--allow-empty','-m','Test');return git('rev-parse','HEAD')}
  const first=save(),versioning=new GitVersioning(nodeDesignProjectSpawn,root)
  const identity=await versioning.designEvidenceRevisionAt(first)
  await writeFile(join(root,'design_records/journal/audit.jsonl'),'{"observed":true}')
  assert.equal(await versioning.designEvidenceRevisionAt(save()),identity)
  await writeFile(join(root,'design_files/facts.json'),'{"saved":false}')
  assert.notEqual(await versioning.designEvidenceRevisionAt(save()),identity)
  await writeFile(join(root,'design_files/facts.json'),'{"saved":true}')
  await writeFile(join(root,'design_kit/kit.yaml'),'version: 2\n')
  assert.notEqual(await versioning.designEvidenceRevisionAt(save()),identity)
  await assert.rejects(versioning.designEvidenceRevisionAt('f'.repeat(40)),/./)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('freshness proves its selected completion, never a later completion from another Journal read',async()=>{
 let reads=0,proven
 const journal={snapshot:{latestDesignChange:change,design:{facts:{}},reviewCompletions:[completion]}}
 const owner={advisoryRuntimeStatus:()=>({available:true,profiles:[profile],profileStatus:[]}),selectionForAgent:()=>({projectId:'project'}),
  readDesignJournal:async()=>{reads++;return journal},readReviewPolicy:async()=>({mode:'auto',autoMergeWindowMs:1000}),
  projectForAgent:async()=>({projectId:'project'}),kitForAgent:()=>kit,
  designFilesForProject:async()=>({sameDesignEvidenceAt:async(left,right)=>{proven=[left,right];return true}})}
 const statuses=await DesignService.prototype.reviewStatuses.call(owner,agent)
 assert.equal(reads,1);assert.deepEqual(proven,[completion.commit,change.commit])
 assert.equal(statuses[0].completedAt.commit,completion.commit)
 assert.equal(statuses[0].review,'completed')
})

test('review admission uses one policy, journal and prepared Kit for only the selected profiles', async () => {
 const { OFFICIAL_REFLECTION_PROFILE: other, OFFICIAL_ALIGNMENT_PROFILE: third } = await import('../src/official-advisory-profiles.ts')
 const profiles = [profile, other, third]
 for (const requested of [[profile], profiles, [third, third]]) {
  const calls = [], scheduled = []
  const entries = profiles.map(p => ({ ...completion, profile: p, commit: p === third ? 'another' : 'reviewed',
   reviewIdentity: dshAdvisoryReviewIdentity(agent, p, undefined, change.skill, ['facts']) }))
  const owner = Object.assign(Object.create(DesignService.prototype), {
   projectContentEpochs: new Map(),
   advisoryRuntimeStatus: () => ({available:true, profiles, profileStatus:[]}),
   advisoryRuntime: {provider:{requestReviews: (_agent, rev, due) => scheduled.push([rev, due])}},
   selectionForAgent: () => ({projectId:'project', revision:1}), kitForAgent: () => kit,
   readReviewPolicy: async () => { calls.push('policy'); return {mode:'auto', autoMergeWindowMs:1000} },
   readDesignJournal: async (_agent, input) => {
    calls.push(input || 'history')
    const latestDesignChange = input === 'kit' ? change : {...change, commit:'later', journalRevision:8}
    return {snapshot:{latestDesignChange, design:{facts:{}}, reviewCompletions:entries}}
   },
   projectForAgent: async () => { calls.push('refresh'); return {projectId:'project'} },
   designFilesForProject: async () => {
    calls.push('store')
    return {sameDesignEvidenceAt: async (left, right) => { calls.push([left, right]); return left === 'another' }}
   },
  })
  const result = await owner.requestReviews(agent, requested)
  const expected = [...new Set(entries.filter(e => requested.includes(e.profile)).map(e => e.commit))]
  assert.deepEqual(calls, ['policy', 'kit', 'store', ...expected.map(commit => [commit, 'current'])])
  assert.equal(result.target.checkpoint, 'current')
  const due = requested.filter(p => p !== third)
  assert.deepEqual(scheduled, due.length ? [[7, due]] : [])
 }
})

test('an absent completion in the selected publication cannot be replaced by a later read', async () => {
 const owner = {readDesignJournal: async () => assert.fail('the selected publication has no completion')}
 const target = {profile, checkpoint:'current', reviewIdentity, completion:undefined}
 assert.equal(await DesignService.prototype.reviewPublicationUnchanged.call(owner, agent, target), false)
})

test('freshness shares a comparison only after checking each profile and never across reads', async () => {
 const { OFFICIAL_REFLECTION_PROFILE: other, OFFICIAL_ALIGNMENT_PROFILE: third } = await import('../src/official-advisory-profiles.ts')
 const profiles = [profile, other, third]
 const entries = profiles.map(p => ({ ...completion, profile:p, kitVersion:p === third ? 'older' : kit.version,
  reviewIdentity:dshAdvisoryReviewIdentity(agent, p, undefined, change.skill, ['facts']) }))
 let reads = 0, comparisons = 0, current = true
 const owner = Object.assign(Object.create(DesignService.prototype), {
  advisoryRuntimeStatus: () => ({available:true, profiles}), selectionForAgent: () => ({projectId:'project', revision:1}),
  readDesignJournal: async () => ({snapshot:{latestDesignChange:change, design:{facts:{}}, reviewCompletions:entries}}),
  readReviewPolicy: async () => ({mode:'auto', autoMergeWindowMs:1000}), kitForAgent: () => kit,
  projectForAgent: async () => { reads++; return {projectId:'project'} },
  designFilesForProject: async () => ({sameDesignEvidenceAt: async () => { comparisons++; return current }}),
 })
 assert.deepEqual((await owner.reviewStatuses(agent)).map(x => x.review), ['completed', 'completed', 'due'])
 current = false
 assert.deepEqual((await owner.reviewStatuses(agent)).map(x => x.review), ['due', 'due', 'due'])
 assert.deepEqual({reads, comparisons}, {reads:2, comparisons:2})
})

test('review binds Panel changes as evidence without treating an entire record as user input', async () => {
  const { panelChangeContext } = await import('../src/dsh-advisory-context.ts')
  const previous = { type: 'design/changed', revision: 3, data: { ...change, commit: 'earlier', origin: 'agent',
    state: { 'a/b~c': { label: 'Unchanged', choice: '', detail: '' } } } }
  const panel = { type: 'design/changed', revision: 7, data: { ...change, origin: 'panel',
    state: { 'a/b~c': { label: 'Unchanged', choice: 'yes', detail: 'Private text' } } } }
  const read = (...records) => panelChangeContext({ records, snapshot: { latestDesignChange: change } })
  const note = read(previous, { type: 'design/clarity-reported', revision: 5 }, panel)
  assert.match(note, /Panel save/)
  assert.match(note, /\/a~1b~0c\/choice/)
  assert.match(note, /\/a~1b~0c\/detail/)
  assert.doesNotMatch(note, /Private text|Unchanged|label|earlier|filledByUser/)
  const pending = { ...previous, data: { ...previous.data, execution: { stateStatus: 'pending', handoff: 'must_edit' },
    state: { 'a/b~c': { label: 'Unchanged', choice: '', detail: 'Private draft' } } } }
  const handoff = read(pending, panel)
  assert.match(handoff, /Agent left.*blank.*user supplied/)
  assert.match(handoff, /"filledByUser":\["\/a~1b~0c\/choice"\]/)
  assert.doesNotMatch(handoff, /Private text|Private draft|Unchanged/)
  assert.equal(handoff.match(/\/choice/g).length, 1)
  assert.match(handoff, /"otherChangedPaths":\["\/a~1b~0c\/detail"\]/)
  for (const edit of [{ origin: 'panel' }, { execution: { stateStatus: 'pending', handoff: 'optional' } }]) {
    assert.doesNotMatch(read({ ...pending, data: { ...pending.data, ...edit } }, panel), /filledByUser/)
  }
  assert.notEqual(dshAdvisoryReviewIdentity(agent,profile,undefined,change.skill,['facts'],undefined,handoff),
    dshAdvisoryReviewIdentity(agent,profile,undefined,change.skill,['facts'],undefined,note))
  assert.doesNotMatch(read(pending, { ...panel, data: { ...panel.data, state: { 'a/b~c': { choice: '', detail: '' } } } }), /filledByUser/)

  assert.notEqual(dshAdvisoryReviewIdentity(agent,profile,undefined,change.skill,['facts'],undefined,note),reviewIdentity)
  assert.equal(read(panel), undefined)
  for (const edits of [{ origin: 'agent' }, { commit: 'another' }, { skill: 'other' }, { state: previous.data.state }]) {
    assert.equal(read(previous, { ...panel, data: { ...panel.data, ...edits } }), undefined)
  }
  assert.equal(read(previous, {type:'design/kit-selected', revision:4}, panel), undefined)
  assert.equal(read({ ...previous, data: { ...previous.data, version: '2' } }, panel), undefined)
})

test('a new Kit epoch invalidates due admission even under the same Kit name and version', async () => {
 const epochs = new Map()
 const owner = Object.assign(Object.create(DesignService.prototype), {
  projectContentEpochs: epochs, selectionForAgent: () => ({projectId:'project',revision:1}),
  advisoryRuntimeStatus: () => ({available:true,profiles:[profile]}),
  advisoryRuntime: {provider:{requestReviews: () => assert.fail('stale dispatch')}},
  readDesignJournal: async () => ({snapshot:{latestDesignChange:change, design:{facts:{}}, reviewCompletions:[completion]}}),
  readReviewPolicy: async () => ({mode:'auto',autoMergeWindowMs:1000}), kitForAgent: () => kit,
  designFilesForProject: async () => ({sameDesignEvidenceAt: async () => {epochs.set('project',1); return false}}),
 })
 assert.equal((await owner.requestReviews(agent)).outcome,'rejected')
})

test('the model status reminder uses its sampled policy and drops a replacement binding', async () => {
 const main = {...agent, session:{...agent.session, header:{}}}
 let revision=1, reads=0
 const owner = Object.assign(Object.create(DesignService.prototype), {
  selectionForAgent: () => ({projectId:'project',revision}),
  knowledgeStatusSnapshot: async () => ({project:'project', state:'current', freshness:'matching'}),
  advisoryRuntimeStatus: () => ({available:true,profiles:[profile]}),
  readDesignJournal: async () => ({snapshot:{latestDesignChange:change, design:{facts:{}}, reviewCompletions:[completion]}}),
  readReviewPolicy: async () => {reads++; return {mode:'off',autoMergeWindowMs:1000}},
 })
 assert.match(await owner.renderKnowledgeOrchestrationContext(main), /Project GRA policy/)
 assert.equal(reads,1)
 owner.readReviewPolicy = async () => {revision++; return {mode:'off',autoMergeWindowMs:1000}}
 assert.equal(await owner.renderKnowledgeOrchestrationContext(main),'')
})

/** Real journal and scheduler. Only the host selection and reviewer result are driven by the test. */
async function publicationFixture({ empty, switchAt, evidence }, run) {
 const { mkdtemp, rm } = await import('node:fs/promises')
 const { tmpdir } = await import('node:os')
 const { join } = await import('node:path')
 const { DesignJournalRegistry } = await import('../src/design-journal-registry.ts')
 const root = await mkdtemp(join(tmpdir(), 'review-publication-'))
 const projects = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'].map(projectId => ({
  projectId, root: join(root, projectId), designFilesRoot: join(root, projectId, 'design_files'), kit,
 }))
 const owner = {...agent, id:'publication-owner'}
 const controller = new AbortController()
 const effects = [], notices = []
 const journals = new DesignJournalRegistry(scope => join(scope,'journal'))
 const read = journals.read.bind(journals)
 let explicitReads = 0, completions = 0, refreshes = 0, starts = 0, pinned = kit
 journals.read = (...args) => { explicitReads++; return read(...args) }
 let current = projects[0]
 const design = Object.assign(Object.create(DesignService.prototype), {
  activeWorkspaces: new WeakMap([[owner,{project:current,binding:{revision:1}}]]),
  selectedAgents: new Set([new WeakRef(owner)]),
  projectContentEpochs: new Map(), journalMutations: new Map(), journals,
  projectForAgent: async () => { refreshes++; return current },
  projectIdentityForAgent: async () => current, kitForAgent: () => pinned,
  advisoryDesignKnowledge: undefined, reusableAdvisoryEvidence: undefined,
  readReviewPolicy: async () => ({mode:'every-publication',autoMergeWindowMs:0}),
  notifyWorkspaceChange: event => {
   notices.push([current.projectId,event.journalRevision])
   queueMicrotask(() => { changeScope('notified'); changeScope('rebound') })
  },
 })
 const readForAgent = design.readDesignJournal.bind(design)
 design.readDesignJournal = async (...args) => {
  const result = await readForAgent(...args)
  if (explicitReads === 1) changeScope('memory')
  return result
 }
 function changeScope(point) {
  if (point !== switchAt) return
  if (point === 'content') design.projectContentEpochs.set(current.projectId,1)
  else if (point === 'abort') controller.abort()
  else if (point === 'kit') pinned = {...kit,version:'2.0'}
  else if (point === 'rebound') {
   design.activeWorkspaces.set(owner, {project:projects[1],binding:{revision:2}})
   design.activeWorkspaces.set(owner, {project:current,binding:{revision:3}})
  }
  else {
   if (point !== 'binding') current = projects[1]
   design.activeWorkspaces.set(owner, {project:current,binding:{revision:2}})
  }
 }
 journals.subscribe(current.root, current.projectId, result => {
  const fact = result.records.at(-1).type
  effects.push(fact)
  if (effects.length === 3) changeScope('raw-committed')
  if (fact === 'design/advisory-published' || fact === 'design/advisory-review-published') changeScope('published')
  if (fact === 'design/advisory-review-completed') changeScope('completed')
 })
 // A storage operation may wait behind another reader even after entering
 // the service queue. Interpose only at the final read, before its mutator.
 const store = journals.entryOf(current.root).storage
 const readFile = store.readFile.bind(store)
 store.readFile = async file => {
  const result = await readFile(file)
  if (reviewerDisposed) {
   if (effects.length === 2) changeScope('raw-read')
   if (!effects.length && !empty) changeScope('precommit')
   if (notices.length && !completions) changeScope('precompletion')
   if (completions) changeScope('preobservation')
  }
  return result
 }
 const queued = design.withJournalForProject.bind(design)
 let reviewerDisposed = false
 design.withJournalForProject = (project, key, op) => queued(project, key, (...args) => {
  if (reviewerDisposed && !effects.length) changeScope('queued')
  return op(...args)
 })
 const publication = {revision:7, records:[], snapshot:{
  latestDesignChange:{...change,commit:'a'.repeat(40)}, design:{facts:{}, rules:{}}, advisories:[], reviewCompletions:[],
 }}
 const evidenceReads = evidence ? [{path:'design_files/facts/facts.json',oid:'b'.repeat(40),
  offset:0,length:5,offsetUnit:'unicode-code-points',totalCharacters:5}] : undefined
 const scheduler = new DshAdvisoryScheduler({ design, warn:assert.fail, subagents:{
  start: async () => ({
   id:'child-' + ++starts,
   result: Promise.resolve({stopReason:'completed',evidenceReads,structured:{schemaVersion:1,inconsistencies:(typeof empty==='function'?empty(starts):empty) ? [] : [{
    id:'mismatch',facets:['facts','rules'],summary:'The declared renewal limits differ.',
    authoritativeReference:'facts/limit.md',correction:'Align the rule with the policy.',affectedFacets:['rules'],
   }]}}),
   async dispose() {
    reviewerDisposed = true
    for (const point of ['dispose','abort','binding','content','kit']) changeScope(point)
   },
  }),
 }}, {profiles:[profile]})
 try {
  const review = async (attempt = 'one') => scheduler.runProfile(owner, profile, 7, controller.signal,
   () => {}, {kind:'manual',revision:7,requestId:attempt,input:{policy:await design.readReviewPolicy(),context:{}}}, () => { completions++; changeScope('afterCompletion') },
   {target:{journal:publication},mergeable:false,reuseUnchanged:false})
  await run({ design, owner, scheduler, changeScope, review, notices, effects, projects, read: i => read(projects[i].root, projects[i].projectId),
   counts: () => ({ explicitReads, completions, refreshes, starts }) })
 } finally { scheduler.dispose(); journals.dispose(); await rm(root,{recursive:true,force:true}) }
}

// Exercise both decisions on a real journal. A request admitted by the service
// can be redundant by the time the scheduler actually prepares its input.
async function dueFixture(empty, run) {
 await publicationFixture({empty, evidence:true}, async ({design, owner, scheduler, projects:[project], read, counts}) => {
  const commit = 'a'.repeat(40)
  for (const skill of ['rules','facts']) {
   await design.journals.append(project.root, project.projectId, {
    type:'design/changed', data:{kit:kit.name, version:kit.version, skill, origin:'agent', commit, state:{}},
   })
  }
  let depth = 'standard'
  Object.assign(design, {
   advisoryRuntime:{provider:scheduler}, advisoryRuntimeStatus:()=>({available:true,profiles:[profile],profileStatus:[]}),
   automaticReviewFeedback:undefined, reviewPublicationQueue:undefined,
   readReviewPolicy:async()=>({mode:'auto',autoMergeWindowMs:1000,depth}),
   designFilesForProject:async()=>({sameDesignEvidenceAt:async(a,b)=>a===commit && b===commit}),
  })
  scheduler.schedule=()=>{}
  const request = async next => { depth=next; return (await design.requestReviews(owner)).reason }
  const drain = async next => {
   depth=next
   const [key,entry]=[...scheduler.loops][0]
   await scheduler.drain(key,entry)
   assert.equal(entry.lastError,undefined)
   return read(0)
  }
  await run({request,drain,counts,design,scheduler,owner})
 })
}

for (const empty of [false,true]) {
 test('same revision, different review inputs have independent runs, including a return to the first depth, empty='+empty, async()=>{
  await dueFixture(empty, async ({request,drain,counts})=>{
   for(const depth of ['standard','light','standard']) {
    assert.equal(await request(depth),'reviews-triggered')
    const {snapshot}=await drain(depth)
    assert.equal(snapshot.reviewCompletions[0].attemptId,undefined)
    assert.equal(await request(depth),'none-due')
   }
   const {records,snapshot}=await drain('standard')
   assert.equal(counts().starts,3)
   const ids=records.filter(r=>r.type==='design/advisory-evidence-observed').map(r=>r.data.runId)
   assert.equal(ids.length,3)
   assert.equal(new Set(ids).size,3)
   for (const id of ids) assert.match(id,/^design-2-grounding\.auto\.[0-9a-f-]{36}$/)
   assert.equal(snapshot.advisories.length,empty?0:1,'same proposed action stays suppressed across attempts')
  })
 })
}

test('an ordinary due request rechecks equivalence after the policy changes back before dispatch',async()=>{
 await dueFixture(false,async({request,drain,counts})=>{
  assert.equal(await request('standard'),'reviews-triggered')
  const original=await drain('standard')
  assert.equal(await request('light'),'reviews-triggered')
  const again=await drain('standard')
  assert.equal(counts().starts,1)
  assert.equal(again.revision,original.revision)
 })
})

test('a manual request cannot join a comparison which can end without starting any review',async()=>{
 await dueFixture(false,async({request,drain,counts,design,scheduler,owner})=>{
  assert.equal(await request('standard'),'reviews-triggered')
  await drain('standard')
  assert.equal(await request('light'),'reviews-triggered')
  const comparing=Promise.withResolvers(), release=Promise.withResolvers()
  design.reviewPublicationUnchanged=()=>{comparing.resolve();return release.promise}
  const inFlight=drain('standard')
  await comparing.promise
  const scheduled=scheduler.requestManualReviews(owner,2,[profile],'periodic-human')
  release.resolve(true)
  await inFlight
  assert.deepEqual(scheduled,[profile])
  const {snapshot}=await drain('standard')
  assert.equal(counts().starts,2)
  assert.equal(snapshot.reviewCompletions[0].attemptId,'periodic-human')
 })
})

test('an old manual receipt repaired after a newer empty review cannot change which evidence is current',async()=>{
 await dueFixture(n=>n>1,async({owner,design,scheduler,request,drain,counts})=>{
  const manual=()=>design.requestManualReviews(owner,'periodic-replay',[profile])
  const record=design.recordAdvisoryReviewCompletion
  const warnings=[]
  scheduler.ports.warn=message=>warnings.push(message)
  design.recordAdvisoryReviewCompletion=async()=>{ throw Error('lost completion') }
  assert.equal((await manual()).outcome,'accepted')
  const first=await drain('standard')
  assert.equal(first.snapshot.advisories.length,1)
  assert.equal(first.snapshot.reviewCompletions.length,0)
  assert.equal(warnings.length,1)
  design.recordAdvisoryReviewCompletion=record
  assert.equal(await request('light'),'reviews-triggered')
  const current=await drain('light')
  assert.equal(current.snapshot.reviewCompletions[0].itemCount,0)
  for(let i=0;i<2;i++) assert.equal((await manual()).reason,'request-already-completed')
  const repaired=await design.readDesignJournal(owner)
  assert.equal(repaired.revision,current.revision+1)
  assert.equal(repaired.records.at(-1).data.attemptId,'periodic-replay')
  assert.deepEqual(repaired.snapshot.reviewCompletions,current.snapshot.reviewCompletions)
  assert.equal(await request('light'),'none-due')
  assert.equal(await request('standard'),'reviews-triggered')
  assert.equal(counts().starts,2)
 })
})

test('an identical empty pass after an incomplete manual publication is a later review, not a replay', async () => {
 await dueFixture(n=>n!==2, async ({owner,design,scheduler,request,drain,counts})=>{
  const manual=()=>design.requestManualReviews(owner,'m1',[profile])
  const clock={mode:'continuous',continuousIntervalMs:60000,autoMergeWindowMs:1000,depth:'standard'}
  const read=design.readReviewPolicy
  let policy=clock
  design.readReviewPolicy=async()=>policy
  await scheduler.configureReviews(owner,clock)
  const tick=async()=>{
   await scheduler.continuousClocks.get(owner.id).tick()
   return drain('standard')
  }
  const first=await tick()
  const record=design.recordAdvisoryReviewCompletion
  const warnings=[]
  scheduler.ports.warn=m=>warnings.push(m)
  design.recordAdvisoryReviewCompletion=async()=>{throw Error('lost completion')}
  policy={...clock,depth:'light'}
  assert.equal((await manual()).outcome,'accepted')
  const interrupted=await drain('light')
  assert.equal(interrupted.snapshot.advisories.length,1)
  assert.equal(warnings.length,1)
  design.recordAdvisoryReviewCompletion=record
  policy=clock
  const last=await tick()
  const latest=last.snapshot.reviewCompletions[0]
  assert.equal(counts().starts,3)
  assert.equal(latest.reviewIdentity,first.snapshot.reviewCompletions[0].reviewIdentity)
  assert.ok(latest.journalRevision>interrupted.snapshot.advisories[0].publishedRevision)
  const {journalRevision,...receipt}=latest
  assert.equal((await record.call(design,owner,receipt)).recorded,false,'the immediate replay is idempotent')
  assert.equal((await manual()).reason,'request-already-completed')
  assert.deepEqual((await design.readDesignJournal(owner)).snapshot.reviewCompletions,[latest])
  design.readReviewPolicy=read
  await scheduler.configureReviews(owner,await read())
  assert.equal(await request('standard'),'none-due')
  assert.equal(await request('thorough'),'reviews-triggered')
 })
})

test('a publication already owns its manual ID across restart even if its completion was lost', async () => {
 await dueFixture(false, async ({owner,design,scheduler,drain,counts})=>{
  const manual=()=>design.requestManualReviews(owner,'manual.same/target',[profile])
  const warnings=[]
  scheduler.ports.warn=m=>warnings.push(m)
  design.recordAdvisoryReviewCompletion=async()=>{throw Error('lost completion')}
  assert.equal((await manual()).outcome,'accepted')
  const first=await drain('standard')
  assert.equal(first.snapshot.advisories.length,1)
  assert.equal(warnings.length,1)
  const project=await design.projectForAgent(owner)
  await design.journals.append(project.root,project.projectId,{
   type:'design/changed',data:{kit:kit.name,version:kit.version,skill:'rules',origin:'agent',commit:'b'.repeat(40),state:{}},
  })
  scheduler.reset(owner)
  assert.equal((await manual()).reason,'request-id-target-mismatch')
  assert.equal(counts().starts,1)
  assert.equal(scheduler.loops.size,0)
 })
})

test('a replay between publication and completion cannot discard the live reviewer’s input identity', async () => {
 await dueFixture(false, async ({owner,design,request,drain,counts})=>{
  const manual=()=>design.requestManualReviews(owner,'in-flight',[profile])
  const record=design.recordAdvisoryReviewCompletion.bind(design)
  const paused=Promise.withResolvers(),resume=Promise.withResolvers()
  design.recordAdvisoryReviewCompletion=async(...args)=>{
   if(args[1].reviewIdentity){paused.resolve(args[1]);await resume.promise}
   return record(...args)
  }
  assert.equal((await manual()).outcome,'accepted')
  const pending=drain('standard')
  const original=await paused.promise
  try { assert.equal((await manual()).reason,'already-active-or-requested') } finally { resume.resolve() }
  const last=await pending
  assert.equal(last.records.filter(row=>row.type==='design/advisory-review-completed').length,1)
  assert.equal(last.snapshot.reviewCompletions[0].reviewIdentity,original.reviewIdentity)
  assert.equal(await request('thorough'),'reviews-triggered')
  assert.equal(counts().starts,1)
 })
})

test('a replay with a stale admission snapshot repairs the intervening publication at dispatch', async () => {
 await dueFixture(false, async ({owner,design,scheduler,drain,counts})=>{
  const manual=()=>design.requestManualReviews(owner,'overlap',[profile])
  const read=design.readReviewPolicy, record=design.recordAdvisoryReviewCompletion
  const paused=Promise.withResolvers(), resume=Promise.withResolvers()
  const warnings=[]
  scheduler.ports.warn=m=>warnings.push(m)
  design.readReviewPolicy=async()=>{paused.resolve();await resume.promise;return read()}
  const retry=manual()
  await paused.promise
  design.readReviewPolicy=read
  assert.equal((await manual()).outcome,'accepted')
  design.recordAdvisoryReviewCompletion=async()=>{throw Error('lost completion')}
  const first=await drain('standard')
  assert.equal(first.snapshot.advisories.length,1)
  assert.equal(first.snapshot.reviewCompletions.length,0)
  design.recordAdvisoryReviewCompletion=record
  resume.resolve()
  assert.equal((await retry).outcome,'accepted')
  const last=await drain('standard')
  assert.equal(counts().starts,1)
  assert.equal(last.snapshot.advisories.length,1)
  assert.equal(last.snapshot.reviewCompletions[0].attemptId,'overlap')
  assert.equal(last.snapshot.reviewCompletions[0].reviewIdentity,undefined,'recovery never claims a model observation')
  assert.equal(warnings.length,1)
 })
})

async function concurrentReviews({ empty = false, different = false, periodic = false, publication = false, cancel, fail } = {}) {
 await dueFixture(empty,async ({owner,design,scheduler,counts})=>{
  const peer = { ...owner,id:'peer', ...(different ? { session:{ snapshotEvents:()=>[
   { type:'user/message',data:{ source:{kind:'user'},content:[{type:'text',text:'Check a different design constraint'}] } },
  ] } } : {}) }
  design.activeWorkspaces.set(peer,design.activeWorkspaces.get(owner))
  design.selectedAgents.add(new WeakRef(peer))
  if(periodic) design.readReviewPolicy=async()=>({mode:'continuous',autoMergeWindowMs:1000})
  if(publication) design.readReviewPolicy=async()=>({mode:'every-publication',autoMergeWindowMs:0})
  const entered=Promise.withResolvers(), release=Promise.withResolvers()
  const start=scheduler.ports.subagents.start
  const warnings=[]
  scheduler.ports.warn=message=>warnings.push(message)
  const record=design.recordAdvisoryReviewCompletion
  if(fail==='receipt') design.recordAdvisoryReviewCompletion=async()=>{ throw Error('receipt unavailable') }
  scheduler.ports.subagents.start=async(...args)=>{
   const handle=await start(...args)
   if(counts().starts===1) {
    entered.resolve()
    await release.promise
    if(fail==='provider') throw Error('review provider unavailable')
   } else if(different) {
    const result=await handle.result
    result.structured.inconsistencies[0].summary='The second requirement conflicts with the policy.'
   }
   return handle
  }
  const queue=async(agent,cycle)=>{
   if(periodic) scheduler.enqueueAutomatic(agent,[profile],{kind:'periodic',revision:2,cycle})
   else if(publication && agent===owner) {
    await scheduler.notifyPublication(agent,await design.readDesignJournal(agent),await design.readReviewPolicy(agent))
   }
   else assert.equal((await design.requestReviews(agent,[profile])).reason,'reviews-triggered')
   return [...scheduler.loops].find(([,entry])=>entry.agent===agent)
  }
  const first=await queue(owner,'one')
  const active=scheduler.drain(...first)
  await entered.promise
  const second=await queue(peer,'two')
  const read=design.readDesignJournal.bind(design)
  const prepared=Promise.withResolvers()
  // Wait for the peer to sample the actual input, not just open the journal.
  const sample=peer.session.snapshotEvents
  peer.session={snapshotEvents:()=>{ prepared.resolve(); return sample() }}
  const pending=scheduler.drain(...second)
  await prepared.promise
  await new Promise(resolve=>setImmediate(resolve))
  if(cancel==='owner') first[1].controller.abort()
  if(cancel==='switch') design.activeWorkspaces.delete(owner)
  if(cancel==='peer') {
   second[1].controller.abort()
   await pending
  }
  release.resolve()
  await Promise.all([active,pending])
  const {records,snapshot}=await read(peer)
  assert.equal(counts().starts,different||cancel==='owner'||cancel==='switch'?2:1)
  const receipts=records.filter(r=>r.type==='design/advisory-review-completed')
  assert.equal(receipts.length,fail?0:different?2:1)
  assert.equal(new Set(receipts.map(r=>r.data.reviewIdentity)).size,receipts.length)
  assert.equal(snapshot.advisories.length,empty||fail==='provider'?0:different?2:1)
  if(fail) assert.ok(warnings.some(w=>w.includes(fail+' unavailable')))
  else assert.deepEqual(warnings,[])
  if(periodic||fail) {
   design.recordAdvisoryReviewCompletion=record
   await scheduler.drain(...await queue(peer,'three'))
   assert.equal(counts().starts,different?3:2,'a future cycle or explicit retry is independent')
   assert.ok((await read(peer)).snapshot.reviewCompletions[0].reviewIdentity)
  }
 })
}

test('automatic reviews with the same project inputs share the in-flight reviewer across conversations',()=>concurrentReviews())
test('concurrent empty reviews have one real completion',()=>concurrentReviews({empty:true}))
test('a pinned publication and a simultaneous initiative can share one pass',()=>concurrentReviews({publication:true}))
test('concurrent reviews of different user inputs retain distinct results',()=>concurrentReviews({different:true}))
test('overlapping clocks share a review but later cycles still run',()=>concurrentReviews({periodic:true}))
test('a current conversation can still review when its peer is cancelled',()=>concurrentReviews({cancel:'owner'}))
test('another project selected by the owner cannot consume an active peer request',()=>concurrentReviews({cancel:'switch'}))
test('cancelling a joiner neither waits for nor interrupts the owner',()=>concurrentReviews({cancel:'peer'}))
for (const fail of ['provider','receipt']) {
 test('a shared '+fail+' failure does not cause a silent retry or consume a later request',()=>concurrentReviews({fail}))
}

for(const source of ['publication','initiative']) {
 test('a peer completed the same input after the '+source+' captured its target', async()=>{
  await dueFixture(true,async({design,owner,scheduler,counts,request,drain})=>{
   const peer={...owner,id:'peer'}
   design.activeWorkspaces.set(peer,design.activeWorkspaces.get(owner))
   design.selectedAgents.add(new WeakRef(peer))
   assert.equal(await request('standard'),'reviews-triggered')
   const journal=await design.readDesignJournal(peer)
   const run=(request,publication)=>scheduler.runProfile(peer,profile,2,new AbortController().signal,()=>{},
    request,undefined,publication)
   let pending
   if(source==='initiative') {
    const paused=Promise.withResolvers(),release=Promise.withResolvers()
    const resolve=design.projectForAgent
    design.projectForAgent=async(agent,...args)=>{
     if(agent===peer) { paused.resolve();await release.promise }
     return resolve(agent,...args)
    }
    pending=run({kind:'due',revision:2,reuseUnchanged:true})
    await paused.promise
    await drain('standard')
    release.resolve()
   } else {
    await drain('standard')
    pending=run(undefined,{target:{journal},mergeable:true,reuseUnchanged:true})
   }
   await pending
   assert.equal(counts().starts,1,'an empty pass still covers the same input')
   const records=(await design.readDesignJournal(peer)).records
   assert.equal(records.filter(r=>r.type==='design/advisory-evidence-observed').length,1)
   await run(undefined,{target:{journal},mergeable:false,reuseUnchanged:false})
   assert.equal(counts().starts,2,'a queued per-publication target keeps its own coverage')
  })
 })
}

test('a newer version cannot replace an older queued review with its own completion',async()=>{
 await dueFixture(true, async({design,owner,scheduler,counts,request,drain})=>{
  const pinned=await design.readDesignJournal(owner)
  await request('standard')
  await drain('standard')
  const read=design.readDesignJournal.bind(design)
  design.readDesignJournal=async(...args)=>{
   const journal=await read(...args)
   const snapshot=journal.snapshot
   const latestDesignChange={...snapshot.latestDesignChange,journalRevision:7,commit:'b'.repeat(40)}
   return {...journal,snapshot:{...snapshot,latestDesignChange,
    reviewCompletions:snapshot.reviewCompletions.map(r=>({...r,designRevision:7,commit:latestDesignChange.commit}))}}
  }
  design.designFilesForProject=async()=>({sameDesignEvidenceAt:async()=>true})
  await scheduler.runProfile(owner,profile,2,new AbortController().signal,()=>{},
   undefined,undefined,{target:{journal:pinned},mergeable:true,reuseUnchanged:true})
  assert.equal(counts().starts,2)
 })
})

for (const stage of ['queued','model','receipt','policy']) {
 test('the same manual request joins its project owner in another conversation during '+stage, async () => {
  await dueFixture(false, async ({owner,design,scheduler,drain,counts,request})=>{
   const peer={...owner,id:'peer'}
   design.activeWorkspaces.set(peer,design.activeWorkspaces.get(owner))
   design.selectedAgents.add(new WeakRef(peer))
   const manual=agent=>design.requestManualReviews(agent,'project-request',[profile])
   const paused=Promise.withResolvers(),resume=Promise.withResolvers()
   const port=stage==='model'?scheduler.ports.subagents:design
   const method=stage==='model'?'start':stage==='policy'?'readReviewPolicy':'recordAdvisoryReviewCompletion'
   const original=port[method].bind(port)
   if(stage!=='queued')port[method]=async(...args)=>{
    paused.resolve()
    await resume.promise
    return original(...args)
   }
   const stale=stage==='policy'?manual(peer):undefined
   if(stale) {await paused.promise;port[method]=original}
   assert.equal((await manual(owner)).outcome,'accepted')
   const active=stage==='model'||stage==='receipt'?drain('standard'):undefined
   if(active) {await paused.promise;port[method]=original}
   let replay
   try {
    if(stale) resume.resolve()
    replay=await (stale??manual(peer))
   } finally {resume.resolve()}
   const last=await (active??drain('standard'))
   assert.equal(replay.reason,'already-active-or-requested')
   assert.equal(counts().starts,1)
   assert.equal(scheduler.loops.size,1)
   assert.equal(last.snapshot.advisories.length,1)
   assert.equal(last.records.filter(r=>r.type==='design/advisory-review-completed').length,1)
   assert.ok(last.snapshot.reviewCompletions[0].reviewIdentity)
   assert.equal(await request('light'),'reviews-triggered')
  })
 })
}

test('identical request IDs in separate projects do not share a review slot', async () => {
 await dueFixture(false, async ({owner,design,scheduler})=>{
  const peer={...owner,id:'another-project'}
  const other={...design.activeWorkspaces.get(owner).project,projectId:'22222222-2222-4222-8222-222222222222'}
  design.activeWorkspaces.set(peer,{project:other,binding:{revision:1}})
  design.selectedAgents.add(new WeakRef(peer))
  const journal=await design.readDesignJournal(owner)
  design.readDesignJournal=async()=>journal
  for(const agent of [owner,peer]) {
   assert.equal((await design.requestManualReviews(agent,'independent',[profile])).outcome,'accepted')
  }
  assert.equal(scheduler.loops.size,2)
 })
})

test('reuse on a due trigger is limited to positive automatic windows at both decisions',async()=>{
 const auto={mode:'auto',autoMergeWindowMs:1000}
 for(const admitted of [undefined,{...auto,autoMergeWindowMs:0},{...auto,mode:'every-publication'},{...auto,mode:'continuous'},auto]) {
  await dueFixture(true,async({owner,scheduler,request,drain,counts})=>{
   assert.equal(await request('standard'),'reviews-triggered')
   await drain('standard')
   scheduler.requestReviews(owner,2,[profile],admitted)
   await drain('standard')
   assert.equal(counts().starts,admitted===auto?1:2)
  })
 }
})

for (const empty of [false,true]) {
 test('a failed completion leaves a retryable profile and does not recycle its '+(empty?'evidence':'advisory')+' ID',async()=>{
  await dueFixture(empty,async({request,drain,counts,design,scheduler})=>{
   const warnings=[]
   scheduler.ports.warn=message=>warnings.push(message)
   const record=design.recordAdvisoryReviewCompletion
   design.recordAdvisoryReviewCompletion=async()=>{ throw Error('simulated append failure') }
   if(!empty) design.recordAdvisoryEvidence=undefined
   assert.equal(await request('standard'),'reviews-triggered')
   const first=await drain('standard')
   assert.equal(first.snapshot.reviewCompletions.length,0)
   assert.equal(first.records.at(-1).type,empty?'design/advisory-evidence-observed':'design/advisory-review-published')
   design.recordAdvisoryReviewCompletion=record
   assert.equal(await request('light'),'reviews-triggered')
   const next=await drain('light')
   assert.equal(counts().starts,2)
   assert.equal(warnings.length,1)
   assert.match(warnings[0],/simulated append failure/)
   assert.equal(next.snapshot.reviewCompletions.length,1)
   if(empty) assert.equal(new Set(next.records.filter(r=>r.type==='design/advisory-evidence-observed').map(r=>r.data.runId)).size,2)
   else assert.deepEqual(next.snapshot.advisories,first.snapshot.advisories)
  })
 })
}

for (const empty of [false,true]) {
 test('no late ' + (empty ? 'empty review' : 'publication') + ' after disposal or a queued selection change', async () => {
  for (const switchAt of ['dispose','binding','content','queued','abort','kit','memory']) {
   await publicationFixture({empty, switchAt}, async ({review, notices, read, counts}) => {
    assert.equal(await review(), undefined, switchAt)
    assert.equal(counts().starts,switchAt === 'memory' ? 0 : 1,switchAt)
    assert.equal((await read(1)).revision, 0, 'a replacement project never receives the old result')
    assert.equal((await read(0)).revision, 0, switchAt)
    assert.equal(counts().completions, 0)
    assert.deepEqual(notices, [])
   })
  }
 })
}

test('advice persisted just before a switch stays in its project without notifying the replacement or claiming completion', async () => {
 await publicationFixture({switchAt:'published'}, async ({review, notices, read, effects, counts}) => {
  assert.equal(await review(), undefined)
  assert.equal((await read(0)).snapshot.advisories.length,1)
  assert.equal((await read(1)).revision,0)
  assert.deepEqual(effects,['design/advisory-review-published'])
  assert.equal(counts().completions,0)
  assert.deepEqual(notices,[])
 })
})

test('an already durable completion cannot consume a request in a replacement binding', async () => {
 await publicationFixture({switchAt:'completed'}, async ({review, read, effects, counts}) => {
  assert.equal(await review(), undefined)
  assert.deepEqual(effects,['design/advisory-review-published','design/advisory-review-completed'])
  assert.equal((await read(1)).revision,0)
  assert.equal(counts().completions,0)
 })
})

test('the publication fold distinguishes replay, suppression and an empty review without rereading the published journal', async () => {
 await publicationFixture({}, async ({review,notices,effects,read,counts,projects}) => {
  const first = await review()
  assert.equal(first.profile, profile)
  assert.deepEqual(await review(),first,'existing identical publication still proves the ID')
  assert.equal(await review('two'),undefined,'another ID with all items suppressed was not published')
  assert.equal((await read(0)).snapshot.advisories.length,1)
  assert.deepEqual(effects,['design/advisory-review-published','design/advisory-review-completed','design/advisory-review-published','design/advisory-review-completed'])
  assert.deepEqual(notices,[[projects[0].projectId,1],[projects[0].projectId,2],[projects[0].projectId,3]])
  assert.equal(counts().explicitReads,3,'one current handling-memory read per attempt')
  assert.equal(counts().refreshes,6,'resolve the Kit at preparation and final validation only')
  assert.equal(counts().completions,3,'a durable replay and an intentionally suppressed result both settle')
 })
 await publicationFixture({empty:true}, async ({review,effects,counts,read,notices,projects}) => {
  assert.equal(await review(), undefined)
  assert.deepEqual(effects,['design/advisory-review-published','design/advisory-review-completed'])
  assert.equal((await read(0)).snapshot.reviewCompletions[0].itemCount,0)
  assert.deepEqual(notices,[[projects[0].projectId,1]])
  assert.equal(counts().explicitReads,1,'handling memory only; the atomic publication returns the fold')
 })
})

test('changing selection in response to a workspace notice fences completion even after a return to the original project', async () => {
 for (const empty of [false,true]) for (const switchAt of ['notified','rebound']) {
  await publicationFixture({empty,switchAt,evidence:true}, async ({review,notices,effects,read,counts,projects}) => {
   assert.equal(await review(),undefined)
   assert.deepEqual(effects,['design/advisory-review-published'])
   assert.deepEqual(notices,[[projects[0].projectId,1]])
   assert.equal((await read(1)).revision,0)
   assert.equal(counts().completions,0)
  })
 }
})

test('source observations stay with the binding that accepted the completed review', async () => {
 for (const switchAt of ['afterCompletion',undefined]) {
  await publicationFixture({empty:true,switchAt,evidence:true}, async ({review,effects,read,counts}) => {
   await review()
   assert.equal((await read(1)).revision,0)
   assert.equal(counts().completions,1)
   assert.deepEqual(effects,['design/advisory-review-published','design/advisory-review-completed',...(switchAt ? [] : ['design/advisory-evidence-observed'])])
  })
 }
})

test('the storage decision ignores results superseded during the final journal read', async () => {
 for (const [empty,switchAt,expected] of [
  [false,'precommit',[]], [false,'precompletion',['design/advisory-review-published']],
  [true,'precompletion',['design/advisory-review-published']], [true,'preobservation',['design/advisory-review-published','design/advisory-review-completed']],
 ]) {
  await publicationFixture({empty,switchAt,evidence:true}, async ({review,effects,read}) => {
   assert.equal(await review(),undefined)
   assert.deepEqual(effects,expected,switchAt)
   assert.equal((await read(1)).revision,0)
  })
 }
})

test('a separately delivered review cannot override its explicit project pin with the current selection', async () => {
 const { publishDshDesignAdvisory } = await import('../src/dsh-advisory.ts')
 const { runDshDesignAdvisory } = await import('../src/dsh-advisory-runner.ts')
 await publicationFixture({switchAt:'later'}, async ({design,owner,changeScope,review,notices,read,projects}) => {
  await review()
  const advisory = (await read(0)).snapshot.advisories[0].advisory
  assert.equal(advisory.inputs.find(pin => pin.source === 'design-project').revision,projects[0].projectId)
  notices.length = 0
  let deliveries = 0
  owner.inject = () => { deliveries++ }
  changeScope('later')
  await publishDshDesignAdvisory(design,owner,advisory)
  assert.equal((await read(1)).revision,0,'late exported delivery')
  assert.equal(await design.publishAdvisory(owner,advisory),false,'late raw service publication')
  assert.equal((await read(1)).revision,0)
  assert.equal(deliveries,0)
  assert.deepEqual(notices,[])
  let starts = 0
  const result = await runDshDesignAdvisory({
   design,parent:owner,provider:'spawn',profile,signal:new AbortController().signal,
   projectRoot:projects[0].root,designFilesRoot:projects[0].designFilesRoot,reviewCommit:'a'.repeat(40),
   input:{schemaVersion:1,runId:'prior',resultId:'advice',pins:advisory.inputs,facetRefs:['facts','rules']},
   stillCurrent:()=>true,
  },{ start:async()=>{ starts++; throw new Error('stale input reached child') } })
  assert.equal(result.status,'stale')
  assert.equal(starts,0)
  for (const pinned of [false,true]) {
   const inputs = advisory.inputs.filter(pin => pin.source !== 'design-project')
   if (pinned) inputs.push({source:'design-project',revision:projects[1].projectId})
   // Distinct suggestions can have a historical checkpoint under FIFO.
   const valid = {...advisory,id:'retained-' + String(pinned),inputs,
    items:advisory.items.map(item=>({...item,detail:item.detail+String(pinned)}))}
   await publishDshDesignAdvisory(design,owner,valid)
  }
  assert.equal(deliveries,2)
  assert.equal((await read(1)).snapshot.advisories.length,2)
 })
})

test('the raw service binds an unscoped result before entering either journal queue', async () => {
 for (const switchAt of ['raw-read','raw-committed']) {
  await publicationFixture({switchAt}, async ({design,owner,review,notices,read}) => {
   await review()
   const advisory=(await read(0)).snapshot.advisories[0].advisory
   const another={...advisory,id:'additional',items:advisory.items.map(item=>({...item,detail:'new observation'}))}
   notices.length=0
   assert.equal(await design.publishAdvisory(owner,another),false)
   assert.deepEqual(notices,[])
   assert.equal((await read(1)).revision,0)
   assert.equal((await read(0)).snapshot.advisories.length,switchAt==='raw-read'?1:2)
  })
 }
})

test('a separate delivery passes its pins to the originating-scope port before any effect', async () => {
 const {publishDshDesignAdvisory}=await import('../src/dsh-advisory.ts')
 await publicationFixture({switchAt:'later'}, async ({design,owner,review,changeScope,read})=>{
  await review()
  const {advisory}=(await read(0)).snapshot.advisories[0]
  changeScope('later')
  owner.inject=assert.fail
  await publishDshDesignAdvisory({captureReviewScope:design.captureReviewScope.bind(design),
   publishAdvisory:assert.fail},owner,advisory)
 })
})

test('a new instruction changes GRA freshness on the first request, not after its first tool result', async () => {
 const ask = {role:'user', id:'question', source:{kind:'user'}, content:[{type:'text', text:'Review the revised constraints'}]}
 const events = [
  {type:'turn/start',data:{turn:1}},
  {type:'user/message',data:{...ask,id:'previous',content:[{type:'text',text:'Design an editor'}]}},
  {type:'turn/end',data:{turn:1}}, {type:'turn/start',data:{turn:2}},
 ]
 const main = {session:{snapshotEvents:()=>events}}
 const previous = {...completion,reviewIdentity:dshAdvisoryReviewIdentity(main,profile,undefined,change.skill,['facts'])}
 const owner = Object.assign(Object.create(DesignService.prototype), {
  advisoryRuntimeStatus:()=>({available:true,profiles:[profile]}), selectionForAgent:()=>({projectId:'project',revision:1}),
  readDesignJournal:async()=>({snapshot:{latestDesignChange:change,design:{facts:{}},reviewCompletions:[previous]}}),
  kitForAgent:()=>kit,projectForAgent:async()=>({projectId:'project'}),
  designFilesForProject:async()=>({sameDesignEvidenceAt:async()=>true}),
 })
 const read = async pending => (await owner.reviewStatuses(main,{mode:'auto',autoMergeWindowMs:1000},pending))[0].review
 assert.equal(await read(), 'completed')
 assert.equal(await read([{...ask,content:[{type:'text',text:'继续'}]}]), 'completed')
 assert.equal(await read([ask]), 'due')
 assert.equal(events.length, 4)
 assert.equal(await read(), 'completed', 'the assembly preview never becomes dispatch authority')
 events.push({type:'user/message',data:ask})
 assert.equal(await read(), 'due')
})

test('review preview follows claimed order and project boundaries, including steering and abandoned turns', async () => {
 const { registerReviewInputPreview } = await import('../src/design-service.ts')
 const { recentHumanContext } = await import('../src/dsh-advisory-context.ts')
 const hooks = new Map()
 let revision = 1
 const preview = registerReviewInputPreview({on:(name, fn)=>hooks.set(name,fn)},()=>({projectId:'a',revision}))
 const main = {session:{events:[{type:'turn/start',data:{turn:1}}]}}
 const claim = (id, source={kind:'user'})=>hooks.get('agent/inbox/claimed')({
  agent:main,turn:main.session.events.at(-1).data.turn,message:{role:'user',id,source,content:[{type:'text',text:id}]},
 })
 const project = () => recentHumanContext(main,preview(main))
 claim('first')
 claim('first')
 claim('notice',{kind:'yugoo-design',form:'notice'})
 claim('second')
 assert.equal(project(),'first\nsecond')
 assert.equal(preview(agent),undefined)
 hooks.get('session/event')(main.session,{type:'step/start'})
 assert.equal(preview(main),undefined)
 claim('steering')
 assert.equal(project(),'steering')
 // A direct opening instruction can carry over. A completed earlier turn cannot.
 main.session.events.push({type:'user/message',data:preview(main)[0]},{type:'turn/end',data:{turn:1}},{type:'turn/start',data:{turn:2}})
 hooks.get('session/event')(main.session,{type:'turn/end'})
 assert.equal(project(),'steering')
 claim('selected',{kind:'yugoo-design',form:'project-entry',selection:'changed'})
 assert.equal(project(),undefined)
 claim('fresh')
 assert.equal(project(),'fresh')
 revision++
 assert.equal(preview(main),undefined)
 claim('cancelled')
 hooks.get('session/event')(main.session,{type:'turn/end'})
 assert.equal(preview(main),undefined)
})
