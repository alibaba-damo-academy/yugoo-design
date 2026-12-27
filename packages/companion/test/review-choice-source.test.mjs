// Real project Git checkpoints and journal with synthetic live fingerprints
// and notifications. Does not claim installed/native execution.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCompanionReviews } from '../src/reviews.mjs'
import { createDesignMcp } from '../src/mcp.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import {
  DesignJournalStorage, DesignAdvisoryJournal, DesignProjectManager, GitVersioning,
  nodeDesignProjectSpawn, designProjectRecordsRoot, officialAdvisoryProfile, OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE,
} from '../../core/lib/index.js'
const threadId='00000000-0000-4000-8000-000000000001'

test('MCP advertises bounded read and selection tools with strict choice schema',async()=>{
  const server=createDesignMcp(),client=new Client({name:'review-choice-source',version:'1'})
  const [ct,st]=InMemoryTransport.createLinkedPair()
  try {
    await server.connect(st);await client.connect(ct)
    const {tools}=await client.listTools()
    const read=tools.find(x=>x.name==='design_read_review_action')
    const select=tools.find(x=>x.name==='design_select_review_action')
    assert.ok(read && select)
    assert.match(select.description,/host-question.*alignment.*host-research.*reflection/)
    assert.deepEqual(select.inputSchema.properties.kind.enum,['bundle','host-question','host-research','no-action'])
    assert.ok(select.inputSchema.required.includes('acceptanceReceiptId'))
    assert.ok(select.inputSchema.required.includes('currency'))
    const bad=await client.callTool({name:select.name,arguments:{kind:'arbitrary-write'}})
    assert.equal(bad.isError,true)
  } finally {await client.close();await server.close()}
})

async function setup({supported=false,skills=[],decision='accepted',managedExecution=false}={}){
  const root=await mkdtemp(join(tmpdir(),'companion-choice-'))
  let revision='initial'
  const messages=[]
  const opened=await new DesignProjectManager().create({root:join(root,'design'),name:'Review handoff',knowledge:{provider:'ladybug-wasm'}})
  const projectId=opened.metadata.id
  const project={project:opened,kit:{name:'custom',version:'1.0',skills},
    store:new GitVersioning(nodeDesignProjectSpawn,opened.root,'design_files'),mutateAssessment:operation=>operation(),
    readWorkspace:async()=>({checkpoint:await project.store.head(),worktreeRevision:revision}),sendPrompt:async({text})=>{messages.push(text);return {accepted:true}}}
  const journal=new DesignAdvisoryJournal(new DesignJournalStorage(join(designProjectRecordsRoot(opened.root),'reviews'),{},{projectRoot:opened.root}))
  const profile=officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE)
  const question='Who can see an unpublished draft?'
  const advice=profile.project({schemaVersion:1,runId:'run',resultId:'result',pins:[{source:'design-state',revision:'initial'}],facetRefs:['facts']},
    profile.parseOutput({schemaVersion:1,questions:[{id:'q',title:'Clarify draft access',facets:['facts'],question,rationale:'The choice determines who can preview a draft.'}]})).advisories[0]
  await journal.publish(`project:${projectId}`,advice)
  const reopen=()=>createCompanionReviews({project,stateRoot:root,threadId,actionExecutionSupported:supported,managedExecution})
  const api=reopen()
  const accepted=decision==='pending'?undefined:await api.decideAdvisory({advisoryId:advice.id,decision})
  const options=await api.readReviewAction({advisoryId:advice.id})
  const request={advisoryId:advice.id,acceptanceReceiptId:accepted?.acceptanceReceiptId,revision:options.revision,currency:options.currency,reason:'Current user decision requires clarification'}
  const git=new GitVersioning(nodeDesignProjectSpawn,opened.root)
  return {api,request,options,messages,projectId,question,advice,journal,git,reopen,change:()=>{revision='changed'},close:()=>rm(root,{recursive:true,force:true})}
}
test('selection survives only records advancing HEAD, including a replay after restart',async t=>{
  for(const managedExecution of [false,true]) await t.test(managedExecution?'managed':'native',async t=>{
    const f=await setup({managedExecution,supported:true,skills:[{name:'interview',version:'1.0',description:'Clarify',metadata:{}}]})
    t.after(f.close)
    const request={...f.request,kind:'bundle',skillName:'interview'}
    const checkpoint=request.currency.checkpoint
    const recorded=await f.git.commitExact('Save assessment',new Map([['design_records/clarity.json','{}']]),checkpoint)
    assert.notEqual(recorded,checkpoint)
    assert.equal((await f.api.readReviewAction(request)).currency.checkpoint,recorded)
    assert.equal(f.options.candidates.length,1)
    if(managedExecution) await assert.rejects(f.api.selectReviewAction({...request,
      currency:{...request.currency,worktreeRevision:`checkpoint:${recorded}`}}),/context changed/)
    await assert.rejects(f.api.selectReviewAction({...request,revision:request.revision+1}),/journal revision changed/)
    const selected=await f.api.selectReviewAction(request)
    assert.equal(selected.actionReceipts.length,1)
    const head=await f.git.head()
    assert.notEqual(head,recorded)
    const reopened=f.reopen()
    assert.deepEqual(await reopened.selectReviewAction(request),selected)
    assert.equal(await f.git.head(),head)
    assert.deepEqual((await reopened.readReviewAction(request)).candidates,[])
    await assert.rejects(reopened.selectReviewAction({...request,reason:'Replace the decision'}),/cannot change choice/)
    assert.equal(f.messages.length,1)
  })
})
test('selection still requires the same committed Design, live worktree, Kit and vocabulary',async t=>{
  const f=await setup()
  t.after(f.close)
  assert.match(f.options.instruction,/host-question/)
  assert.doesNotMatch(f.options.instruction,/host-research/)
  const request={...f.request,kind:'host-question'}
  for(const change of [{checkpoint:'f'.repeat(40)},{kit:'foreign'},{version:'2.0'},{relationVocabularyRevision:'other'}]){
    await assert.rejects(f.api.selectReviewAction({...request,currency:{...request.currency,...change}}),/context changed/)
  }
  const changed=await f.git.commitExact('Save Design',new Map([['design_files/facts/facts.json','{"owner":"team"}']]),request.currency.checkpoint)
  assert.notEqual(changed,request.currency.checkpoint)
  await assert.rejects(f.api.selectReviewAction(request),/context changed/)
  const fresh=await f.api.readReviewAction(request)
  assert.equal(fresh.entry.selection,undefined)
  assert.equal(fresh.currency.checkpoint,changed)
  f.change()
  await assert.rejects(f.api.selectReviewAction({...request,currency:fresh.currency}),/context changed/)
  assert.equal(await f.git.head(),changed)
})
test('Reflection can recover from the wrong host kind on the same acceptance without another notification',async t=>{
  const f=await setup({decision:'pending'})
  t.after(f.close)
  const profile=officialAdvisoryProfile(OFFICIAL_REFLECTION_PROFILE)
  const advice=profile.project({schemaVersion:1,runId:'external',resultId:'refunds',pins:[{source:'design-state',revision:'initial'}],facetRefs:['facts']},
    profile.parseOutput({schemaVersion:1,researchNeeds:[{id:'refund',facets:['facts'],uncertainty:'Refund terms',
      whyExternalKnowledge:'Terms vary by market. '.repeat(200),researchQuestion:'Which rules apply to deposits?',suggestedSources:[]}]})).advisories[0]
  await f.journal.publish(`project:${f.projectId}`,advice)
  const {acceptanceReceiptId}=await f.api.decideAdvisory({advisoryId:advice.id,decision:'accepted'})
  const read=()=>f.reopen().readReviewAction({advisoryId:advice.id})
  const options=await read()
  const wire=JSON.stringify(options)
  assert.ok(wire.length>4000)
  for(const value of [acceptanceReceiptId,options.currency.checkpoint,options.instruction]) {
    assert.ok(wire.slice(0,2000).includes(value),'selection inputs precede the long finding')
  }
  assert.match(options.instruction,/host-research/)
  assert.doesNotMatch(options.instruction,/host-question/)
  const request={advisoryId:advice.id,acceptanceReceiptId,revision:options.revision,currency:options.currency,reason:'Verify the applicable terms'}
  const head=await f.git.head()
  await assert.rejects(f.api.selectReviewAction({...request,kind:'host-question'}),/review profile/)
  assert.equal(await f.git.head(),head)
  assert.equal((await read()).revision,request.revision)
  const result=await f.reopen().selectReviewAction({...request,kind:'host-research'})
  assert.deepEqual(result.actionReceipts,[])
  const restored=await read()
  assert.equal(restored.entry.selection.kind,'host-research')
  assert.equal(restored.entry.acceptanceReceiptId,acceptanceReceiptId)
  assert.deepEqual(restored.candidates,[])
  assert.doesNotMatch(restored.instruction,/host-research|host-question/)
  assert.equal(f.messages.length,1)
})

test('Companion reads unaccepted advice without activating its follow-up', async t => {
  for (const decision of ['pending','deferred','rejected']) await t.test(decision,async()=>{
    const f=await setup({decision,skills:[{name:'interview',version:'1.0',description:'Clarify',metadata:{}}]})
    try {
      const before=await f.journal.list(`project:${f.projectId}`)
      const options=await f.reopen().readReviewAction({advisoryId:f.advice.id})
      const {acceptanceInstruction,...facts}=f.advice
      assert.ok(acceptanceInstruction)
      assert.deepEqual(options.entry.advisory,facts)
      assert.equal(options.entry.status,decision)
      assert.ok(options.instruction.includes(`is ${decision}`))
      assert.deepEqual(options.candidates,[])
      assert.deepEqual(f.messages,[],'reading, rejection and deferral never send an acceptance prompt')
      assert.deepEqual(await f.journal.list(`project:${f.projectId}`),before)
    } finally {await f.close()}
  })
})
test('Companion can inspect fixed-target findings without selecting a follow-up',async()=>{
  const f=await setup({decision:'pending'})
  try {
    const advice=officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE).project(
      {schemaVersion:1,runId:'ground',resultId:'result',pins:[{source:'design-state',revision:'initial'}],facetRefs:['facts']},
      {schemaVersion:1,inconsistencies:[{id:'access',facets:['facts'],summary:'Conflicting access',authoritativeReference:'design_files/rules.json',correction:'Align with the saved rule',affectedFacets:['facts']}]}).advisories[0]
    await f.journal.publish(`project:${f.projectId}`,advice)
    const options=await f.api.readReviewAction({advisoryId:advice.id})
    assert.deepEqual(options.entry.advisory.items,advice.items)
    assert.equal(options.entry.advisory.acceptanceInstruction,undefined)
    assert.deepEqual(options.candidates,[])
    await assert.rejects(f.api.readReviewAction({advisoryId:'missing'}),/Unknown advisory/)
    await assert.rejects(f.api.selectReviewAction({...f.request,advisoryId:advice.id,kind:'host-question'}),/No agentic choice/)
  } finally {await f.close()}
})
test('selected Bundle reaches existing claim/settle path across restart without a second notification',async()=>{
  const f=await setup({supported:true,skills:[{name:'interview',version:'1.0',description:'Ask questions',execution:{mode:'main'},metadata:{}}]})
  try {
    assert.equal(f.messages.length,1)
    assert.match(f.messages[0],/design_select_review_action/)
    assert.ok(f.messages[0].includes(f.request.advisoryId))
    const result=await f.api.selectReviewAction({...f.request,kind:'bundle',skillName:'interview'})
    const receiptId=result.actionReceipts[0].receiptId
    const api=f.reopen()
    const nativeBinding={mode:'main',mainThreadId:threadId,projectId:f.projectId,skill:'interview',invocationId:'main-interview-1',finished:false}
    await assert.rejects(api.claimReviewAction({receiptId:f.request.acceptanceReceiptId,nativeBinding}),/Unknown/)
    await assert.rejects(api.claimReviewAction({receiptId,nativeBinding:{...nativeBinding,projectId:'foreign'}}),/exact advisory target/)
    const claim=await api.claimReviewAction({receiptId,nativeBinding})
    assert.equal(claim.action.state,'running')
    assert.equal((await api.claimReviewAction({receiptId,nativeBinding})).attemptId,claim.attemptId)
    await assert.rejects(api.settleReviewAction({receiptId,state:'completed',nativeBinding:{...nativeBinding,invocationId:'foreign'}}),/its Bundle invocation/)
    assert.equal((await api.settleReviewAction({receiptId,state:'completed',nativeBinding})).state,'completed')
    const restored=await f.reopen().readReviewAction({advisoryId:f.request.advisoryId})
    assert.equal(restored.entry.advisory.items[0].detail,f.question)
    assert.ok(!f.messages[0].includes(f.question), 'the authoritative question is read once from the saved advisory')
    assert.equal(restored.entry.actionReceipts[0].state,'completed')
    assert.equal(restored.entry.selection.kind,'bundle')
    assert.deepEqual(restored.candidates,[])
    await api.decideAdvisory({advisoryId:f.request.advisoryId,decision:'accepted'})
    assert.equal(f.messages.length,1,'selection, settlement and repeated acceptance do not wake the Agent again')
  } finally {await f.close()}
})
test('zero candidates and unsupported Bundle execution still permit host questioning without write authority',async()=>{
  const f=await setup()
  try {
    assert.deepEqual(f.options.candidates,[])
    const result=await f.api.selectReviewAction({...f.request,kind:'host-question'})
    assert.deepEqual(result.actionReceipts,[])
    assert.notEqual(result.status,'completed')
    await assert.rejects(f.api.claimReviewAction({receiptId:f.request.acceptanceReceiptId}),/unsupported|Unknown/)
  } finally {await f.close()}
})
test('Companion rejects changed evidence and foreign targets, then selects one of multiple candidates',async()=>{
  const skills=['interview','survey'].map(name=>({name,version:'1.0',description:name,metadata:{skillManifest:{review_support:['alignment']}}}))
  const f=await setup({supported:true,skills})
  try {
    assert.equal(f.options.candidates.length,2)
    await assert.rejects(f.api.selectReviewAction({...f.request,kind:'bundle',skillName:'foreign'}),/unavailable/)
    const result=await f.api.selectReviewAction({...f.request,kind:'bundle',skillName:'survey'})
    assert.equal(result.actionReceipts.length,1)
    assert.equal(result.actionReceipts[0].target.skillName,'survey')
    f.change()
    await assert.rejects(f.api.selectReviewAction({...f.request,kind:'no-action'}),/context changed/)
  } finally {await f.close()}
})
