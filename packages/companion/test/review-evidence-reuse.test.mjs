import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture, threadId } from './fixture.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { GitVersioning, nodeDesignProjectSpawn, advisoryEvidenceReceiptFromPage, readProjectAdvisoryEvidence } from '../../core/lib/index.js'

test('completed native source observations persist and supply revalidated original input after reopening', async () => {
  const f=await fixture(), path='design_files/smart_questions/smart_questions.json'
  try {
    await callCompanion(f.server.connectionPath,{method:'savePanel',params:{skill:'smart_questions',state:{questions:{}},eventId:'evidence-start'}})
    const git=new GitVersioning(nodeDesignProjectSpawn,f.server.project.project.root)
    const options={project:f.server.project,stateRoot:f.options.stateRoot,threadId}
    const api=createCompanionReviews({...options,desktopReviewAdapter:true})
    const first=await api.prepareReview({profile:'alignment',userContext:'first evidence pass',exactPublication:true})
    assert.match(first.prompt,/Mandatory original-source contract/)
    assert.match(first.prompt,/same exact private Companion connection you used for design_read_review/)
    assert.match(first.prompt,/Do not use ordinary exec_command, cat, sed, rg, live filesystem reads or shell Git/)
    assert.doesNotMatch(first.prompt,/Read current Design Files yourself/)
    assert.match(first.prompt,new RegExp(first.revision.checkpoint))
    const nativeRun={runId:'00000000-0000-4000-8000-000000000095',parentRunId:threadId,transcriptPath:join(f.root,'exact-child.jsonl')}
    await api.bindReviewRun({reviewId:first.reviewId,nativeRun})
    const args={action:'read',project:options.project.project.metadata.id,checkpoint:first.revision.checkpoint,path}
    const page=await options.project.readGit(args)
    api.captureSourcePage(first.reviewId,args,page)
    assert.equal((await api.submitReview({reviewId:first.reviewId,nativeRun,result:{schemaVersion:1,questions:[]}})).status,'completed')
    const batches=await readProjectAdvisoryEvidence(f.server.project.project.root,f.server.project.project.metadata.id)
    const content=Buffer.from(await git.readBytesAt(first.revision.checkpoint,path)).toString('utf8')
    const observed=advisoryEvidenceReceiptFromPage({path,oid:await git.blobOidAt(first.revision.checkpoint,path),content,
      offset:0,totalCharacters:content.length,offsetUnit:'utf16-code-units'})
    assert.equal(batches.length,1);assert.deepEqual(batches[0].reads,[observed])
    const reopened=createCompanionReviews(options)
    const live=await reopened.prepareReview({profile:'alignment',userContext:'current worktree check'})
    assert.equal(live.evidenceReuse,undefined)
    assert.match(live.prompt,/This is a current-worktree check/)
    assert.doesNotMatch(live.prompt,/Previously observed original excerpts/)
    const next=await reopened.prepareReview({profile:'alignment',userContext:'second evidence pass',exactPublication:true})
    assert.equal(next.evidenceReuse.stats.hits,1)
    assert.equal(next.evidenceReuse.reads[0].path,path)
    assert.equal(next.evidenceReuse.reads[0].content,Buffer.from(await git.readBytesAt(next.revision.checkpoint,path)).toString('utf8'))
    assert.deepEqual((await reopened.readReview({reviewId:next.reviewId})).evidenceReuse,next.evidenceReuse)
    assert.equal((await reopened.readReview({reviewId:next.reviewId,view:'status'})).evidenceReuse,undefined)
    assert.match(next.prompt,/Previously observed original excerpts/)
    assert.match(next.prompt,/No prior negative query or whole-review coverage is reused/)
    assert.match(next.prompt,/current discovery\/list\/grep/)
    assert.match(next.prompt,/questions/)
    const previous=process.env.YUGOO_ADVISORY_EVIDENCE_REUSE
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE='off'
    try {
      const control=await reopened.prepareReview({profile:'alignment',userContext:'same build control arm',exactPublication:true})
      assert.equal(control.evidenceReuse,undefined)
      assert.doesNotMatch(control.prompt,/Previously observed original excerpts/)
      assert.match(control.prompt,/Read current Design Files yourself|Start with action=list/)
    } finally {
      if(previous===undefined)delete process.env.YUGOO_ADVISORY_EVIDENCE_REUSE
      else process.env.YUGOO_ADVISORY_EVIDENCE_REUSE=previous
    }
    const foreground=await reopened.prepareManualReviews({requestId:'structured-main',executionMode:'foreground',profiles:['alignment']})
    const main=await reopened.readReview({reviewId:foreground.requests[0].reviewId})
    assert.deepEqual(main.evidenceReuse.reads,next.evidenceReuse.reads)
    const managed=createCompanionReviews({...options,stateRoot:join(f.root,'managed-state'),managedExecution:true})
    const background=await managed.claimManagedReview({profile:'reflection',ownerId:'test-owner',exactPublication:true})
    assert.equal(background.evidenceReuse.stats.hits,1)
    assert.equal(background.evidenceReuse.reads,undefined,'prompt/schema-only executors keep originals inline')
    assert.ok(background.prompt.includes(JSON.stringify(next.evidenceReuse.reads[0])))
  } finally {await f.close()}
})


test('current-task locators admit unchanged cross-Bundle receipts; changed, missing and absent scope never inherit them', async () => {
  const f=await fixture(), project=f.server.project, projectId=project.project.metadata.id
  const {mkdir,writeFile}=await import('node:fs/promises')
  const path='design_files/flow_design/P-004.json'
  const previous=process.env.YUGOO_ADVISORY_EVIDENCE_REUSE
  try {
    await project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'scope-start'})
    await mkdir(join(project.project.root,'design_files/flow_design'),{recursive:true})
    await writeFile(join(project.project.root,path),JSON.stringify({id:'P-004',node:'N-027',required:true}))
    const git=new GitVersioning(nodeDesignProjectSpawn,project.project.root)
    await git.commit('Test source scope',[path])
    const options={project,stateRoot:f.options.stateRoot,threadId}
    const api=createCompanionReviews({...options,desktopReviewAdapter:true})
    const first=await api.prepareReview({profile:'alignment',userContext:'Observe P-004',exactPublication:true})
    const nativeRun={runId:'00000000-0000-4000-8000-000000000095',parentRunId:threadId,transcriptPath:join(f.root,'scoped-child.jsonl')}
    await api.bindReviewRun({reviewId:first.reviewId,nativeRun})
    const args={action:'read',project:options.project.project.metadata.id,checkpoint:first.revision.checkpoint,path}
    const page=await options.project.readGit(args)
    api.captureSourcePage(first.reviewId,args,page)
    await api.submitReview({reviewId:first.reviewId,nativeRun,result:{schemaVersion:1,questions:[]}})
    const reopened=createCompanionReviews(options)
    const focus={projectId,taskId:'current-turn',paths:[path]}
    const base={profile:'alignment',userContext:'Check P-004/N-027 against the saved rules',exactPublication:true}
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE='on'
    const selected=await reopened.prepareReview({...base,investigationFocus:focus})
    assert.deepEqual(selected.investigationFocus,focus)
    assert.equal(selected.evidenceReuse.stats.hits,1)
    assert.match(selected.prompt,/P-004/)
    assert.match(selected.prompt,/scope hints, not observed reads/)
    assert.deepEqual(selected.activeWork,[],'current task is not a fabricated active edit')
    const unknown=await reopened.prepareReview({...base,investigationFocus:{...focus,paths:['design_files/flow_design/missing.json']}})
    assert.equal(unknown.evidenceReuse,undefined)
    assert.doesNotMatch(unknown.prompt,/Previously observed original excerpts/)
    assert.deepEqual(unknown.unavailableFocusPaths,['design_files/flow_design/missing.json'])
    assert.notEqual(unknown.requestKey,selected.requestKey)
    assert.match(unknown.prompt,/continue ordinary scoped discovery/)
    const absent=await reopened.prepareReview(base)
    assert.equal(absent.investigationFocus,undefined)
    assert.equal(absent.evidenceReuse,undefined)
    assert.notEqual(absent.requestKey,selected.requestKey)
    await assert.rejects(reopened.prepareReview({...base,investigationFocus:{...focus,projectId:'another-project'}}),/this project/)
    await assert.rejects(reopened.prepareReview({...base,investigationFocus:{...focus,paths:['design_files/../secret']}}),/this project/)
    await assert.rejects(reopened.prepareReview({...base,userContext:'',investigationFocus:focus}),/requires userContext/)
    // Independent request stores keep the exact input/identity constant between
    // OFF and ON. No model is used and no receipt is invented by the focus.
    const offApi=createCompanionReviews({...options,stateRoot:join(f.root,'off-state')})
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE='off'
    const off=await offApi.prepareReview({...base,investigationFocus:focus})
    assert.deepEqual(off.investigationFocus,selected.investigationFocus)
    assert.equal(off.requestKey,selected.requestKey)
    assert.deepEqual(off.unavailableFocusPaths,selected.unavailableFocusPaths)
    assert.equal(off.evidenceReuse,undefined)
    assert.doesNotMatch(off.prompt,/Previously observed original excerpts/)
    process.env.YUGOO_ADVISORY_EVIDENCE_REUSE='on'
    await writeFile(join(project.project.root,path),JSON.stringify({id:'P-004',node:'N-027',required:false}))
    await git.commit('Change scoped source',[path])
    const changed=await reopened.prepareReview({...base,investigationFocus:focus})
    assert.equal(changed.evidenceReuse,undefined,'changed blob is still invalid despite task scope')
    assert.doesNotMatch(changed.prompt,/Previously observed original excerpts/)
  } finally {
    if(previous===undefined)delete process.env.YUGOO_ADVISORY_EVIDENCE_REUSE
    else process.env.YUGOO_ADVISORY_EVIDENCE_REUSE=previous
    await f.close()
  }
})

test('MCP main entry carries task scope into batch identity and preserves explicit manual replay',async()=>{
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js')
  const {InMemoryTransport}=await import('@modelcontextprotocol/sdk/inMemory.js')
  const {createDesignMcp}=await import('../src/mcp.mjs')
  const f=await fixture(), server=createDesignMcp(), client=new Client({name:'task-focus',version:'1'})
  const [ct,st]=InMemoryTransport.createLinkedPair()
  try {
    await server.connect(st);await client.connect(ct)
    await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'mcp-focus'})
    const focus={projectId:f.server.project.project.metadata.id,taskId:'turn-1',paths:['design_files/smart_questions/smart_questions.json']}
    const invoke=async(name,args)=>{
      const r=await client.callTool({name,arguments:{connection:f.server.connectionPath,...args}})
      assert.ok(!r.isError,JSON.stringify(r));return JSON.parse(r.content[0].text)
    }
    for(const name of ['design_prepare_review','design_prepare_reviews','design_recheck_reviews']){
      const tool=(await client.listTools()).tools.find(t=>t.name===name)
      assert.deepEqual(tool.inputSchema.properties.investigationFocus.required,['projectId','taskId','paths'])
    }
    const first=await invoke('design_prepare_reviews',{userContext:'Check this saved question',investigationFocus:focus})
    const initial=await invoke('design_read_review',{reviewId:first.requests[0].reviewId})
    assert.deepEqual(initial.investigationFocus,focus)
    const same=await invoke('design_prepare_reviews',{userContext:'Rephrasing the same saved-question check',investigationFocus:{...focus,paths:[...focus.paths,...focus.paths]}})
    assert.deepEqual(same.requests.map(r=>r.reviewId),first.requests.map(r=>r.reviewId))
    const changed=await invoke('design_prepare_reviews',{userContext:'Check this saved question',investigationFocus:{...focus,taskId:'turn-2'}})
    assert.ok(changed.requests.every((r,i)=>r.reviewId!==first.requests[i].reviewId))
    const old=await invoke('design_read_review',{reviewId:first.requests[0].reviewId,view:'status'})
    assert.equal(old.revisionChanged,false)
    assert.equal(old.superseded,true,'changed task scope is visible despite unchanged Design checkpoint')
    const absent=await invoke('design_prepare_reviews',{userContext:'Check this saved question'})
    assert.ok(absent.requests.every((r,i)=>r.reviewId!==changed.requests[i].reviewId))
    assert.equal((await invoke('design_read_review',{reviewId:absent.requests[0].reviewId})).investigationFocus,undefined)
    const manual=await invoke('design_recheck_reviews',{requestId:'manual-focus',profiles:['alignment'],userContext:'Check this saved question',investigationFocus:focus})
    const replay=await invoke('design_recheck_reviews',{requestId:'manual-focus',profiles:['alignment']})
    assert.equal(replay.requests[0].reviewId,manual.requests[0].reviewId)
    assert.deepEqual((await invoke('design_read_review',{reviewId:replay.requests[0].reviewId})).investigationFocus,focus)
  } finally {await client.close();await server.close();await f.close()}
})

test('automatic publication discovery uses its changed current JSON leaves without prior task focus',async()=>{
  const f=await fixture()
  try {
    const {readAdvisoryDesignKnowledge,queryKnowledgeSnapshot,knowledgeReadResult}=await import('../../core/lib/index.js')
    let saveSequence=0
    const save=state=>callCompanion(f.server.connectionPath,{method:'savePanel',params:{skill:'smart_questions',state,eventId:'discovery-'+(++saveSequence)}})
    const before={questions:{old:{prompt:'Administrator'},current:{prompt:'Initial'}}}
    await save(before)
    await save({questions:{...before.questions,current:{prompt:'Correction record'}}})
    const project=f.server.project,projectId=project.project.metadata.id,checkpoint=await project.store.head()
    const record=(id,file,pointer,label,fields)=>({id,entityType:'design-record',label,lifecycle:'observed',
      properties:{file,pointer,owner:file.split('/')[0],recordKind:'design-record',identityQuality:'stable',fields:Object.entries(fields).map(([key,text])=>({pointer:pointer+'/'+key,text}))},
      provenance:{producer:'design-file-projection',checkpoint,evidence:[{source:file,revision:checkpoint,locator:pointer}]}})
    const graph={revision:'rev:current',generation:'current',relations:[],entities:[
      record('seed','smart_questions/smart_questions.json','/questions/current','Current',{prompt:'Correction record'}),
      record('object','ledger/ledger.json','/objects/O-9','Correction record',{name:'Correction record'}),
      record('step','flow/flow.json','/steps/S','Save',{remarks:'ledger:O-9'}),
      record('role','access/access.json','/roles/R-1','Administrator',{name:'Administrator'}),
      record('unrelated','other/other.json','/steps/U','Unrelated',{remarks:'access:R-1'}),
    ]}
    const knowledge={captureReview:c=>readAdvisoryDesignKnowledge({project:projectId,checkpoint:c},{revision:async()=>graph.revision,query:async args=>queryKnowledgeSnapshot(graph,args)},64),
      query:async args=>knowledgeReadResult(projectId,checkpoint,queryKnowledgeSnapshot(graph,args),{sourceCheckpoint:checkpoint})}
    const api=createCompanionReviews({project,stateRoot:f.options.stateRoot,threadId,knowledge})
    const revision=await api.publishedRevision(checkpoint)
    const batch=await api.preparePublicationReviews({revision,dispatchSource:'automatic-publication'})
    const request=await api.readReview({reviewId:batch.requests.find(x=>x.profile==='alignment').reviewId})
    assert.equal(request.dispatchSource,'automatic-publication')
    assert.equal(request.investigationFocus,undefined)
    assert.equal(request.relatedSourcesError,undefined)
    assert.match(request.prompt,/ledger\/ledger.json/)
    assert.match(request.prompt,/flow\/flow.json/)
    assert.doesNotMatch(request.prompt,/other\/other.json/)
    assert.doesNotMatch(request.prompt,/access\/access.json/)
    assert.equal(request.evidenceReuse,undefined,'new locators are not successful original reads')
  } finally {await f.close()}
})
