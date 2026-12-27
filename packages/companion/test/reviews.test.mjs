import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile, appendFile, readFile, readdir, stat, utimes } from 'node:fs/promises'
import { commitDesignProjectRecords } from '../../core/lib/index.js'
import { join } from 'node:path'
import { fixture, threadId } from './fixture.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createDesignMcp } from '../src/mcp.mjs'
import { modelRequest, modelResponse } from '../src/model-response.mjs'
import { callCompanion } from '../src/connection-file.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'

test('review registry lifecycle evicts inactive observers after durable settlement', async () => {
  const f = await fixture(), active = new Map()
  const runId = '00000000-0000-4000-8000-000000000095'
  try {
    await callCompanion(f.server.connectionPath, { method: 'savePanel', params: { skill: 'smart_questions', state: { questions: {} }, eventId: 'observer-lifecycle' } })
    const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId,
      onActiveReviewRunsChanged(ids) { for (const id of active.keys()) if (!ids.has(id)) active.delete(id) } })
    const args = { profile: 'alignment', userContext: 'Observer lifecycle fixture' }
    const { reviewId, created, dispatch } = await api.prepareReview(args)
    assert.equal(created, true)
    assert.equal(dispatch, true)
    const repeated = await api.prepareReview(args)
    assert.equal(repeated.reviewId, reviewId)
    assert.equal(repeated.dispatch, false)
    assert.equal((await api.readReview({ reviewId })).dispatch, undefined)
    const nativeRun = { runId, parentRunId: threadId, transcriptPath: join(f.root, 'opaque-child-locator.jsonl') }
    await api.bindReviewRun({ reviewId, nativeRun })
    active.set(runId, { cached: true })
    await api.submitReview({ reviewId, nativeRun, result: { schemaVersion: 1, questions: [] } })
    assert.equal(active.size, 0)
    assert.equal((await api.readReview({ reviewId })).status, 'completed')
  } finally { await f.close() }
})

test('default batch selects independent GRA without a second clarity evaluation, reuses same evidence despite paraphrased context',async()=>{
 const f=await fixture()
 const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
 try{
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'default'})
  const first=await call('prepareReviews',{userContext:'initial'})
  assert.deepEqual(first.requests.map(r=>r.profile),['grounding','reflection','alignment'])
  const second=await call('prepareReviews',{userContext:'same user intention paraphrased'})
  assert.deepEqual(second.requests.map(r=>r.reviewId),first.requests.map(r=>r.reviewId))
  assert.ok(second.requests.every(r=>!r.dispatch))
  const explicit=await call('prepareReviews',{profiles:['alignment'],userContext:'explicit new review'})
  assert.ok(explicit.requests[0].dispatch)
  assert.equal((await call('prepareReviews',{})).requests.find(r=>r.profile==='alignment').reviewId,explicit.requests[0].reviewId)
  const other=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId:'00000000-0000-4000-8000-000000000088'})
  const replacement=await other.prepareReviews({userContext:'another session'})
  const resumed=await call('prepareReviews',{userContext:'initial'})
  assert.ok(resumed.requests.every(r=>r.dispatch),'superseded local requests cannot suppress current work')
  for(const request of resumed.requests) {
    assert.notEqual(request.reviewId,replacement.requests.find(r=>r.profile===request.profile).reviewId)
    assert.equal((await call('readReview',{reviewId:request.reviewId})).superseded,false)
  }
 }finally{await f.close()}
})

test('batch references preserve independent contracts, reuse and connection isolation', async () => {
  const f=await fixture(), other=await fixture()
  const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
  try {
    await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'batch-start'})
    const params={profiles:['grounding','reflection','alignment','clarity'],userContext:'先做原型'}
    const batch=await call('prepareReviews',params)
    assert.equal(batch.requests.length,4)
    assert.equal(new Set(batch.requests.map(x=>x.reviewId)).size,4)
    assert.ok(batch.requests.every(x=>x.dispatch && x.created && !('prompt' in x) && !('schema' in x)))
    const again=await call('prepareReviews',params)
    assert.deepEqual(again.requests.map(x=>x.reviewId),batch.requests.map(x=>x.reviewId))
    assert.ok(again.requests.every(x=>!x.dispatch && !x.created))
    const id=batch.requests.find(x=>x.profile==='alignment').reviewId
    const request=await call('readReview',{reviewId:id})
    assert.ok(request.prompt && request.schema)
    assert.equal(request.revisionChanged,false)
    assert.equal(request.superseded,false)
    assert.match(request.prompt,/先做原型/)
    await assert.rejects(callCompanion(other.server.connectionPath,{method:'readReview',params:{reviewId:id}}),/Unknown review ID/)
    const runId='00000000-0000-4000-8000-000000000095', transcriptPath=join(f.root,'batch-child.jsonl')
    const nativeRun={runId,parentRunId:threadId,transcriptPath}
    await writeFile(transcriptPath,JSON.stringify({type:'session_meta',payload:{id:runId,cwd:f.options.projectRoot,
      source:{subagent:{thread_spawn:{parent_thread_id:threadId}}}}})+'\n'+JSON.stringify({type:'event_msg',payload:{type:'task_complete'}})+'\n')
    const bindings=[{reviewId:id,nativeRun},{reviewId:batch.requests[0].reviewId,nativeRun:{...nativeRun,parentRunId:'wrong'}}]
    const bound=await call('bindReviewRuns',{bindings})
    assert.equal(bound.results[0].status,'running')
    assert.match(bound.results[1].error,/bound main conversation/)
    assert.deepEqual((await call('readReview',{reviewId:id})).nativeRun,nativeRun)
    assert.equal((await call('readWorkspace')).reviews.find(item=>item.reviewId===id).status,'unsubmitted','early native completion does not manufacture a submitted result')
    // A follow-up to this same native child reads its now-registered request.
    const recovered=await call('readReview',{reviewId:id})
    assert.equal((await call('submitReview',{reviewId:id,nativeRun:recovered.nativeRun,result:{schemaVersion:1,questions:[]}})).status,'completed')
    assert.equal((await call('bindReviewRuns',{bindings:[bindings[0]]})).results[0].status,'completed')
    assert.ok((await call('prepareReviews',params)).requests.every(x=>!x.dispatch))
    await call('savePanel',{skill:'smart_questions',state:{questions:{goal:{prompt:'目标',kind:'text',answer:'新的目标'}}},eventId:'batch-new-revision'})
    assert.equal((await call('readReview',{reviewId:id})).revisionChanged,true)
    const pending=batch.requests.find(item=>item.profile==='grounding').reviewId
    await call('bindReviewRuns',{bindings:[{reviewId:pending,nativeRun}]})
    assert.equal((await call('submitReview',{reviewId:pending,nativeRun,result:{schemaVersion:1,inconsistencies:[]}})).status,'stale')
    await assert.rejects(call('prepareReviews',{profiles:['alignment','alignment']}),/distinct/)
    await assert.rejects(call('prepareReviews',{profiles:['alignment','invalid']}),/distinct/)
    assert.equal(f.messages.length,0,'batch plumbing never wakes the foreground')
  } finally {await f.close();await other.close()}
})

test('single and batch bindings return compact receipts without copying a large review request', async () => {
  const f = await fixture()
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  try {
    await call('savePanel', { skill: 'smart_questions', state: { questions: {} }, eventId: 'compact-bind' })
    const { reviewId } = await call('prepareReview', { profile: 'alignment' })
    const registry = join(f.options.stateRoot, f.server.project.project.metadata.id, `reviews-${threadId}.json`)
    const state = JSON.parse(await readFile(registry, 'utf8'))
    const request = state.requests[reviewId]
    // Seed a large stored request without involving a model or Knowledge runtime.
    request.prompt += '\n' + 'Fixture review evidence. '.repeat(20000)
    request.knowledge = { project: f.server.project.project.metadata.id, checkpoint: request.revision.checkpoint,
      knowledgeRevision: 'fixture-revision', graph: { entities: [], relations: [] } }
    for (const field of ['prompt', 'schema', 'input', 'knowledge', 'relationVocabulary']) {
      assert.ok(Object.hasOwn(request, field), `fixture contains ${field}`)
    }
    assert.ok(Buffer.byteLength(JSON.stringify(request)) > 262144)
    await writeFile(registry, JSON.stringify(state))
    const runId = '00000000-0000-4000-8000-000000000096', transcriptPath = join(f.root, 'compact-reviewer.jsonl')
    const nativeRun = { runId, parentRunId: threadId, transcriptPath }
    await writeFile(transcriptPath, JSON.stringify({ type: 'session_meta', payload: { id: runId, cwd: f.options.projectRoot,
      source: { subagent: { thread_spawn: { parent_thread_id: threadId } } } } }) + '\n'
      + JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n')

    const binding = { reviewId, nativeRun }, expected = { reviewId, status: 'running', nativeRun }
    const single = await call('bindReviewRun', binding)
    const batch = await call('bindReviewRuns', { bindings: [binding] })
    const repeated = await call('bindReviewRun', binding)
    for (const receipt of [single, batch.results[0], repeated]) {
      assert.deepEqual(receipt, expected)
      for (const field of ['prompt', 'schema', 'input', 'knowledge', 'relationVocabulary']) {
        assert.equal(Object.hasOwn(receipt, field), false, `binding does not return ${field}`)
      }
    }
    const stored = JSON.parse(await readFile(registry, 'utf8')).requests[reviewId]
    assert.deepEqual(stored, { ...request, nativeRun, status: 'running' }, 'the internal request remains intact')
    const detail = await call('readReview', { reviewId })
    assert.equal(detail.prompt, request.prompt, 'review content still has its explicit read route')
    assert.deepEqual(detail.schema, request.schema)
    assert.equal(f.messages.length, 0, 'binding never wakes the foreground')
  } finally { await f.close() }
})

test('batch preparation detects changing evidence and concurrent retries do not dispatch twice', async () => {
  const f=await fixture()
  try {
    await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'initial'})
    const project=f.server.project
    const workspace=await project.readWorkspace()
    let reads=0
    const changing={...project,readWorkspace:async()=>({...workspace,evidenceWorktreeRevision:`changed-${reads++}`})}
    const api=createCompanionReviews({project:changing,stateRoot:f.options.stateRoot,threadId})
    const changed=await api.prepareReviews({profiles:['grounding','reflection']})
    assert.equal(changed.revisionChanged,true)
    assert.ok(changed.requests.every(item=>!item.dispatch))
    assert.ok((await api.readReviewStatus({workspace})).every(row=>!row.reviewId), 'a discarded batch cannot suppress the next dispatch')
    const stable=createCompanionReviews({project,stateRoot:f.options.stateRoot,threadId})
    const batches=await Promise.all([0,1].map(()=>stable.prepareReviews({profiles:['alignment']})))
    assert.equal(batches.flatMap(batch=>batch.requests).filter(item=>item.dispatch).length,1)
    assert.equal(batches[0].requests[0].reviewId,batches[1].requests[0].reviewId)
    const first=batches[0].requests[0].reviewId
    await stable.prepareReviews({profiles:['alignment'],userContext:'新的明确用户要求'})
    assert.equal((await stable.readReview({reviewId:first})).superseded,true)
  } finally {await f.close()}
})

test('scope A to B to A creates a current request instead of reusing superseded history', async () => {
  for (const finishFirst of [true,false]) {
    const f=await fixture()
    try {
      await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'initial'})
      const api=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
      const nativeRun={runId:'00000000-0000-4000-8000-000000000090',parentRunId:threadId,transcriptPath:join(f.root,'review.jsonl')}
      const result={schemaVersion:1,questions:[]}
      const a=await api.prepareReview({profile:'alignment',activeWork:[]})
      await api.bindReviewRun({reviewId:a.reviewId,nativeRun})
      if(finishFirst)await api.submitReview({reviewId:a.reviewId,nativeRun,result})
      const b=await api.prepareReview({profile:'alignment',activeWork:[{skill:'page_design'}]})
      await api.bindReviewRun({reviewId:b.reviewId,nativeRun})
      await api.submitReview({reviewId:b.reviewId,nativeRun,result})
      const next=await api.prepareReview({profile:'alignment',activeWork:[]})
      assert.notEqual(next.reviewId,a.reviewId)
      assert.ok(next.sequence>b.sequence)
      assert.equal((await api.prepareReview({profile:'alignment',activeWork:[]})).reviewId,next.reviewId)
      if(!finishFirst)assert.equal((await api.submitReview({reviewId:a.reviewId,nativeRun,result})).status,'stale')
      await api.bindReviewRun({reviewId:next.reviewId,nativeRun})
      await api.submitReview({reviewId:next.reviewId,nativeRun,result})
      const status=(await api.readReviewStatus({activeWork:[]})).find(item=>item.profile==='alignment')
      assert.equal(status.reviewId,next.reviewId)
      assert.equal(status.status,'completed')
      assert.equal(status.needsReview,false)
    } finally {await f.close()}
  }
})

test('review reminders are derived, scope-aware and distinguish native termination from results', async t => {
  // Publications can legitimately dispatch automatic GRA while these reads run.
  // Keep that event channel separate from a foreground conversation wakeup.
  const foregroundMessages = [], reviewEvents = []
  const f=await fixture({serverOptions:{connection:{threadId,
    async send(text) { foregroundMessages.push(text); return {accepted:true,threadId} },
    async sendEvent(text) { reviewEvents.push(text); return {accepted:true,threadId} },
  }}})
  try {
    const call=(method,params={})=>callCompanion(f.server.connectionPath,{method,params})
    const saved=await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'start'})
    assert.equal(saved.reviews.length,4)
    assert.ok(saved.reviews.every(item=>item.status==='due'))
    const runId='00000000-0000-4000-8000-000000000088', transcriptPath=join(f.root,'review.jsonl')
    const nativeRun={runId,parentRunId:threadId,transcriptPath}
    const event=type=>JSON.stringify({type:'event_msg',payload:{type}})+'\n'
    await writeFile(transcriptPath,JSON.stringify({type:'session_meta',payload:{id:runId,cwd:f.options.projectRoot,
      source:{subagent:{thread_spawn:{parent_thread_id:threadId}}}}})+'\n'+event('task_started'))
    const a=await call('prepareReview',{profile:'alignment',userContext:'先做原型'})
    await call('bindReviewRun',{reviewId:a.reviewId,nativeRun})
    const current=async()=> (await call('readWorkspace')).reviews.find(item=>item.profile==='alignment')
    assert.equal((await current()).status,'running')
    await appendFile(transcriptPath,event('task_complete'))
    assert.equal((await current()).status,'unsubmitted')
    await appendFile(transcriptPath,event('task_started'))
    assert.equal((await current()).status,'running','same native agent may resume')
    await appendFile(transcriptPath,event('turn_aborted'))
    assert.equal((await current()).status,'interrupted')
    await appendFile(transcriptPath,event('task_failed'))
    assert.equal((await current()).status,'failed')
    // Submit is a separate fact; the native event never manufactures a result.
    await call('submitReview',{reviewId:a.reviewId,nativeRun,result:{schemaVersion:1,questions:[]}})
    assert.equal((await current()).status,'completed')
    const registry=join(f.options.stateRoot,f.server.project.project.metadata.id,`reviews-${threadId}.json`)
    const before=await readFile(registry,'utf8')
    await call('readWorkspace'); await call('readWorkspace')
    assert.equal(await readFile(registry,'utf8'),before,'poll never creates requests or persists reminders')
    // A legacy request used the same input but told reviewers to exclude whole Bundles.
    const legacy=JSON.parse(before)
    const canonical=value=>value && typeof value==='object'
      ? Array.isArray(value) ? `[${value.map(canonical)}]` : `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
      : JSON.stringify(value)
    legacy.requests[a.reviewId].requestKey=createHash('sha256').update(canonical({profile:'alignment',revision:a.revision,userContext:'先做原型',activeWork:[]})).digest('hex')
    delete legacy.requests[a.reviewId].activeWork
    await writeFile(registry,JSON.stringify(legacy))
    assert.equal((await current()).scopeChanged,true)
    assert.notEqual((await call('prepareReview',{profile:'alignment',userContext:'先做原型'})).reviewId,a.reviewId,'do not reuse obsolete exclusion prompt')
    const api=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
    const work=[{skill:'page_design',artifactFile:'page_design/a.html'},{skill:'page_design',artifactFile:null}]
    const first=await api.prepareReview({profile:'grounding',activeWork:work,userContext:'先做原型'})
    const same=await api.prepareReview({profile:'grounding',activeWork:[...work].reverse().concat(work),userContext:'先做原型'})
    assert.equal(first.reviewId,same.reviewId,'order/duplicates are not new work')
    assert.ok(!first.prompt.includes('work to exclude'))
    assert.equal(first.input.userContextSummary,'先做原型')
    assert.equal((await api.readReviewStatus({activeWork:[]})).find(x=>x.profile==='grounding').scopeChanged,true)
    const next=await api.prepareReview({profile:'grounding',activeWork:[],userContext:'先做原型'})
    assert.notEqual(first.reviewId,next.reviewId,'scope clearance allows follow-up at unchanged revision')
    assert.deepEqual(first.revision,next.revision)
    await call('registerNativeRun',{...nativeRun,role:'producer',skill:'smart_questions',artifactId:'smart_questions'})
    const settled=await call('finishNativeRun',{runId,scope:'state',outcome:'pause'})
    assert.equal(settled.accepted,true)
    assert.equal(settled.reviews.length,4)
    await appendFile(transcriptPath,event('task_complete'))
    await appendFile(transcriptPath,event('task_started'))
    const resumed=await call('prepareReview',{profile:'reflection'})
    assert.deepEqual(resumed.activeWork,[{skill:'smart_questions',artifactFile:null}], 'historical settlement does not hide resumed editing')
    await writeFile(registry,'invalid JSON')
    const after=await call('savePanel',{skill:'smart_questions',state:{questions:{}},eventId:'after-review-failure'})
    assert.match(after.reviewStatusError,/files remain saved/)
    assert.ok(await f.server.project.store.read('smart_questions'))
    assert.equal(foregroundMessages.length,0,'review reads never wake foreground')
    for (const text of reviewEvents) assert.match(text,/Background GRA rule notice/)
    t.diagnostic(`Scheduled GRA events: ${reviewEvents.length}; foreground wakeups: ${foregroundMessages.length}`)
  } finally {await f.close()}
})

test('background results use exact native identity, shared journal policy and real action settlement', async () => {
  const f = await fixture()
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  const state = { questions: { overview: { prompt: '目标用户', kind: 'text', answer: '研究者', detail: '' } } }
  let id = 10
  async function child() {
    const runId = `00000000-0000-4000-8000-${String(id++).padStart(12, '0')}`
    const transcriptPath = join(f.root, `${runId}.jsonl`)
    const nativeRun = { runId, parentRunId: threadId, transcriptPath }
    await writeFile(transcriptPath, JSON.stringify({ type: 'session_meta', payload: { id: runId, cwd: f.options.projectRoot,
      source: { subagent: { thread_spawn: { parent_thread_id: threadId } } } } }) + '\n' + JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n')
    return nativeRun
  }
  try {
    await f.server.project.savePanel({ skill: 'smart_questions', state, eventId: 'initial' })
    const task = await call('prepareReview', { profile: 'grounding' })
    const initial = await call('readReview', { reviewId: task.reviewId })
    assert.match(initial.prompt, /No suggestion-handling records were supplied/)
    assert.doesNotMatch(initial.prompt, /Reuse the supplied review disposition memory|deferral postpones/)
    assert.equal((await call('prepareReview', { profile: 'grounding' })).reviewId, task.reviewId)
    const nativeRun = await child()
    const result = { schemaVersion: 1, inconsistencies: [{ id: 'audience', facets: ['smart_questions', 'research'],
      summary: '用户说明与问题答案不一致', authoritativeReference: 'smart_questions/smart_questions.json',
      correction: '核对并修正目标用户', affectedFacets: ['smart_questions'] }] }
    await assert.rejects(call('submitReview', { reviewId: task.reviewId, result, nativeRun }), /registered native reviewer/)
    await call('bindReviewRun', { reviewId: task.reviewId, nativeRun })
    await assert.rejects(call('bindReviewRun', { reviewId: task.reviewId, nativeRun: await child() }), /rebound/)
    const submitted = await call('submitReview', { reviewId: task.reviewId, result, nativeRun })
    assert.equal(submitted.status, 'completed')
    assert.deepEqual(await call('submitReview', { reviewId: task.reviewId, result, nativeRun }), submitted)
    await assert.rejects(call('submitReview', { reviewId: task.reviewId, result: { schemaVersion: 1, inconsistencies: [] }, nativeRun }), /different result/)
    assert.equal(f.messages.length, 0, 'background review never queues foreground work')
    assert.equal((await call('readWorkspace')).advisories.length, 1)
    const accepted = await call('decideAdvisory', { advisoryId: submitted.advisoryId, decision: 'accepted' })
    assert.equal(f.messages.length, 1, 'only explicit user acceptance wakes foreground')
    assert.equal(accepted.actionReceipts[0].state, 'ready')
    const readStatus = async () => modelResponse('readWorkspace',
      await call('readWorkspace', modelRequest({ method: 'readWorkspace', params: {} }).params))
    const status = await readStatus()
    assert.deepEqual(status.readyAdvisoryIds, [submitted.advisoryId])
    assert.ok(!JSON.stringify(status).includes(accepted.actionReceipts[0].receiptId))
    assert.equal((await call('readWorkspace')).readyAdvisoryIds, undefined)
    assert.equal((await call('listAdvisories')).length, 0)
    await call('decideAdvisory', { advisoryId: submitted.advisoryId, decision: 'accepted' })
    assert.equal(f.messages.length, 1)
    let producer = await child()
    const wrong = await child()
    await call('registerNativeRun', { ...producer, role: 'producer', skill: 'smart_questions', artifactId: 'smart_questions' })
    await call('registerNativeRun', { ...wrong, role: 'producer', skill: 'function_modules', artifactId: 'function_modules' })
    const receiptId = accepted.actionReceipts[0].receiptId
    const typo = receiptId.slice(0, -1) + (receiptId.endsWith('0') ? '1' : '0')
    const wrongClaim = runId => call('claimReviewAction', { runId, receiptId: typo })
    const readAction = () => call('readReviewAction', { advisoryId: submitted.advisoryId })
    const before = await readAction()
    await assert.rejects(wrongClaim(wrong.runId), /Unknown action receipt$/)
    await assert.rejects(wrongClaim(producer.runId), error => {
      assert.match(error.message, /Unknown action receipt.*design_read_review_action/)
      assert.equal(error.advisoryId, submitted.advisoryId)
      assert.ok(!error.message.includes(accepted.acceptanceReceiptId))
      assert.ok(!error.message.includes(receiptId), 'use the original read path to revalidate the target')
      return true
    })
    const server = createDesignMcp()
    const client = new Client({ name: 'receipt-recovery', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    try {
      await server.connect(serverTransport)
      await client.connect(clientTransport)
      const invoke = connection => client.callTool({ name: 'design_claim_action', arguments: { connection, runId: producer.runId, receiptId: typo } })
      const hint = await invoke(f.server.connectionPath)
      assert.equal(hint.isError, true)
      assert.ok(hint.content[0].text.endsWith('advisoryId: ' + submitted.advisoryId))
      const fake = 'advice-' + 'ae'.repeat(32)
      const failure = await invoke(join(f.root, fake))
      assert.equal(failure.isError, true)
      assert.ok(!failure.content[0].text.includes(fake))
      assert.doesNotMatch(failure.content[0].text, /advisoryId:/)
    } finally {
      await client.close()
      await server.close()
    }
    const cancelled = await child()
    await call('registerNativeRun', { ...cancelled, role: 'producer', skill: 'smart_questions', artifactId: 'smart_questions' })
    await appendFile(cancelled.transcriptPath, JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } }) + '\n')
    await call('finishNativeRun', { runId: cancelled.runId, outcome: 'cancelled' })
    await assert.rejects(wrongClaim(cancelled.runId), /Unknown action receipt$/)
    await assert.rejects(call('claimReviewAction', { runId: cancelled.runId, receiptId }), /already settled/)
    const recovered = await readAction()
    assert.equal(recovered.revision, before.revision)
    assert.equal(recovered.entry.actionReceipts[0].receiptId, receiptId)
    assert.equal(recovered.entry.actionReceipts[0].state, 'ready')
    assert.equal(f.messages.length, 1)
    await assert.rejects(call('claimReviewAction', { runId: wrong.runId, receiptId }), /exact advisory target/)
    const claim = await call('claimReviewAction', { runId: producer.runId, receiptId })
    assert.equal((await readStatus()).readyAdvisoryIds, undefined)
    await assert.rejects(wrongClaim(producer.runId), /Unknown action receipt$/)
    assert.equal(claim.claimed, true)
    assert.deepEqual(await call('claimReviewAction', { runId: producer.runId, receiptId }), claim)
    await assert.rejects(call('settleReviewAction', { runId: producer.runId, receiptId }), /not ended/)
    await call('finishNativeRun', { runId: producer.runId, outcome: 'failed' })
    await appendFile(producer.transcriptPath, JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } }) + '\n')
    assert.equal((await call('settleReviewAction', { runId: producer.runId, receiptId })).state, 'failed')
    await assert.rejects(call('claimReviewAction', { runId: producer.runId, receiptId }), /already settled/)
    producer = await child()
    await call('registerNativeRun', { ...producer, role: 'producer', skill: 'smart_questions', artifactId: 'smart_questions' })
    assert.equal((await call('claimReviewAction', { runId: producer.runId, receiptId })).claimed, true)
    await call('finishNativeRun', { runId: producer.runId })
    await appendFile(producer.transcriptPath, JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } }) + '\n')
    assert.equal((await call('settleReviewAction', { runId: producer.runId, receiptId })).state, 'completed')
    await assert.rejects(call('claimReviewAction', { runId: producer.runId, receiptId }), /already settled/)

    const clarity = await call('prepareReview', { profile: 'clarity' }), clarityRun = await child()
    await call('bindReviewRun', { reviewId: clarity.reviewId, nativeRun: clarityRun })
    const assessment = { summary: '目标清晰，细节待完善', u: { score: 70, evidence: '明确研究者'.repeat(300) }, s: { score: 40, evidence: '只有目标说明' }, t: { score: 20, evidence: '尚无技术设计' } }
    assert.equal((await call('submitReview', { reviewId: clarity.reviewId, nativeRun: clarityRun, result: assessment })).status, 'completed')
    assert.equal((await call('readWorkspace')).clarity.assessment.u, 70)
    assert.equal((await call('readWorkspace')).clarity.explanation.u, assessment.u.evidence, 'native review evidence reaches the shared UI without truncation')
    const late = await call('prepareReview', { profile: 'alignment' }), lateRun = await child()
    const followup = await call('readReview', { reviewId: late.reviewId })
    assert.ok(followup.prompt.includes(submitted.advisoryId))
    assert.equal(followup.prompt.match(/deferral postpones/g)?.length, 1)
    assert.match(followup.prompt, /accepted suggestion is not a fact until the owner files reflect it/)
    assert.doesNotMatch(followup.prompt, /No suggestion-handling records were supplied|Reuse the supplied review disposition memory/)
    await call('bindReviewRun', { reviewId: late.reviewId, nativeRun: lateRun })
    await f.server.project.savePanel({ skill: 'smart_questions', state: { ...state, questions: { overview: { ...state.questions.overview, answer: '学生' } } }, eventId: 'new-answer' })
    assert.equal((await call('submitReview', { reviewId: late.reviewId, nativeRun: lateRun, result: { schemaVersion: 1, questions: [] } })).status, 'stale')
    assert.equal((await call('readWorkspace')).clarity.needsReassessment, true)
    await assert.rejects(call('updateSettings', { maxSuggestions: 11 }), /1 through 10/)
    assert.equal((await call('updateSettings', { maxSuggestions: 2 })).maxSuggestions, 2)
  } finally { await f.close() }
})

test('settings acknowledge before automatic recovery, but shutdown joins recovery behind the review lock', async () => {
  const f = await fixture({ serverOptions: { backgroundReviews: true, reviewExecutor: async () => assert.fail('no publication') } })
  const call = (method, params) => callCompanion(f.server.connectionPath, { method, params })
  const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId, managedExecution: true })
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  let lock, closing
  try {
    // Let startup recovery finish before blocking the independent settings recovery.
    await call('readWorkspace')
    lock = api.publicationQueue(async () => { entered.resolve(); await release.promise })
    await entered.promise
    assert.equal((await call('updateSettings', { maxSuggestions: 2 })).maxSuggestions, 2)
    closing = f.close()
    assert.equal(await Promise.race([closing.then(() => 'closed'),
      new Promise(resolve => setTimeout(() => resolve('waiting'), 80))]), 'waiting')
  } finally {
    release.resolve()
    await lock
    await (closing ?? f.close())
  }
})

test('project clarity ordering spans native threads and rejects prototype review IDs', async () => {
  const f = await fixture()
  try {
    await f.server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'initial' })
    const make = id => createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId: id })
    const otherId = '00000000-0000-4000-8000-000000000099'
    const a = make(threadId), b = make(otherId)
    const old = await a.prepareReview({ profile: 'clarity' })
    const fresh = await b.prepareReview({ profile: 'clarity' })
    assert.ok(fresh.sequence > old.sequence)
    const bind = (parent, runId) => ({ parentRunId: parent, runId, transcriptPath: '/test/native.jsonl' })
    const first = bind(threadId, '00000000-0000-4000-8000-000000000051')
    const second = bind(otherId, '00000000-0000-4000-8000-000000000052')
    await a.bindReviewRun({ reviewId: old.reviewId, nativeRun: first })
    await b.bindReviewRun({ reviewId: fresh.reviewId, nativeRun: second })
    const result = { summary: '评估', u: { score: 70, evidence: '明确' }, s: { score: 40, evidence: '部分' }, t: { score: 20, evidence: '待补' } }
    assert.equal((await b.submitReview({ reviewId: fresh.reviewId, nativeRun: second, result })).status, 'completed')
    assert.equal((await a.submitReview({ reviewId: old.reviewId, nativeRun: first, result: { ...result, u: { score: 10, evidence: '旧评估' } } })).status, 'stale')
    assert.equal((await a.readClarity()).assessment.u, 70)
    for (const reviewId of ['__proto__', 'constructor', 'toString']) {
      await assert.rejects(a.bindReviewRun({ reviewId, nativeRun: first }), /Unknown review ID/)
      await assert.rejects(a.submitReview({ reviewId, nativeRun: first, result }), /Unknown review ID/)
    }
  } finally { await f.close() }
})

test('independent service processes serialize clarity allocation and promotion', async () => {
  const f = await fixture(), children = []
  try {
    await f.server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'initial' })
    const workspace = await f.server.project.readWorkspace()
    const base = { stateRoot: f.options.stateRoot, workspace, project: {
      project: f.server.project.project,
      kit: { name: f.server.project.kit.name, version: f.server.project.kit.version, skills: [] },
    } }
    async function start(thread) {
      const child = fork(new URL('./review-process.mjs', import.meta.url), [JSON.stringify({ ...base, threadId: thread })], { silent: true })
      children.push(child)
      await new Promise((resolve, reject) => { child.once('message', resolve); child.once('error', reject) })
      let seq = 0
      return (method, params) => new Promise((resolve, reject) => {
        const id = ++seq
        const listener = message => {
          if (message.id !== id) return
          child.off('message', listener)
          message.error ? reject(new Error(message.error)) : resolve(message.value)
        }
        child.on('message', listener); child.send({ id, method, params })
      })
    }
    const ids = [threadId, '00000000-0000-4000-8000-000000000088']
    const callers = await Promise.all(ids.map(start))
    const tasks = await Promise.all(callers.map(call => call('prepareReview', { profile: 'clarity' })))
    assert.notEqual(tasks[0].sequence, tasks[1].sequence)
    const bindings = ids.map((parentRunId, i) => ({ parentRunId, runId: `00000000-0000-4000-8000-00000000006${i}`, transcriptPath: '/fixture/native.jsonl' }))
    await Promise.all(callers.map((call, i) => call('bindReviewRun', { reviewId: tasks[i].reviewId, nativeRun: bindings[i] })))
    const results = await Promise.all(callers.map((call, i) => call('submitReview', { reviewId: tasks[i].reviewId, nativeRun: bindings[i], result: {
      summary: '评估', u: { score: 60 + i, evidence: '明确' }, s: { score: 40, evidence: '部分' }, t: { score: 20, evidence: '待补' },
    } })))
    const newest = tasks[0].sequence > tasks[1].sequence ? 0 : 1
    assert.equal(results[newest].status, 'completed')
    assert.equal(results[1 - newest].status, 'stale')
    assert.equal((await callers[0]('readClarity')).assessment.u, 60 + newest)
  } finally {
    await Promise.all(children.map(child => new Promise(resolve => { child.once('exit', resolve); child.kill() })))
    await f.close()
  }
})

test('display review snapshot shares one lock with writers and releases it after failure', async () => {
  const f = await fixture()
  let entered, release, fail = false, block = true
  const enteredPromise = new Promise(resolve => { entered = resolve })
  const held = new Promise(resolve => { release = resolve })
  const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId,
    getSettings: async () => { if (block) { entered(); await held }; if (fail) throw Error('display settings failed'); return {} } })
  try {
    const workspace = await f.server.project.readWorkspace({ displayOnly: true })
    const reading = api.readPresentation({ workspace })
    await enteredPromise
    let writerFinished = false
    const writer = assert.rejects(api.bindReviewRun({ reviewId: 'unknown' }), /Unknown/).finally(() => { writerFinished = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(writerFinished, false, 'writer waits for the complete display projection')
    block = false; release()
    const combined = await reading; await writer
    assert.deepEqual(combined, { reviews: await api.readReviewStatus({ workspace }), clarity: await api.readClarity(workspace), advisories: await api.listAdvisories(workspace) })
    fail = true
    await assert.rejects(api.readPresentation({ workspace }), /display settings failed/)
    fail = false
    const recovered = await api.readPresentation({ workspace, includeReviews: false })
    assert.deepEqual(recovered.reviews, [], 'hosts without background reviews keep that boundary')
    assert.deepEqual(recovered.clarity, combined.clarity)
  } finally { release(); await f.close() }
})


test('a killed review owner is recovered once while live and successor locks are preserved', async () => {
  const f = await fixture(), children = []
  try {
    await f.server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'crash-lock' })
    const base = { stateRoot: f.options.stateRoot, workspace: await f.server.project.readWorkspace(), project: {
      project: f.server.project.project, kit: { name: f.server.project.kit.name, version: f.server.project.kit.version, skills: [] },
    } }
    async function start(threadId) {
      const child = fork(new URL('./review-process.mjs', import.meta.url), [JSON.stringify({ ...base, threadId })], { silent: true })
      children.push(child)
      await new Promise((resolve, reject) => { child.once('message', resolve); child.once('error', reject) })
      let sequence = 0
      return { child, call(method) { return new Promise((resolve, reject) => {
        const id = ++sequence
        const listener = message => {
          if (message.id !== id) return
          child.off('message', listener)
          message.error ? reject(Error(message.error)) : resolve(message)
        }
        child.on('message', listener); child.send({ id, method, params: { profile: 'clarity' } })
      }) } }
    }
    const holder = await start(threadId)
    assert.equal((await holder.call('holdLock')).locked, true)
    const lock = join(f.options.stateRoot, f.server.project.project.metadata.id, 'review.lock')
    const owner = await readdir(lock)
    assert.equal(owner.length, 1)
    assert.ok(owner[0].startsWith(`owner-${holder.child.pid}-`))
    await utimes(lock, 1, 1)
    const contenders = await Promise.all(['00000000-0000-4000-8000-000000000087', '00000000-0000-4000-8000-000000000088'].map(start))
    let completed = 0
    const pending = contenders.map(({ call }, index) => call('holdLock').then(message => { completed++; return { ...message, index } }))
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.equal(completed, 0, 'even an old lock is retained while its PID is alive')
    assert.deepEqual(await readdir(lock), owner)
    const stop = child => new Promise(resolve => { child.once('exit', resolve); child.kill('SIGKILL') })
    await stop(holder.child)
    const successor = await Promise.race(pending)
    assert.equal(successor.locked, true)
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.equal(completed, 1, 'a competing recoverer must not delete the live successor lock')
    assert.ok((await readdir(lock))[0].startsWith(`owner-${contenders[successor.index].child.pid}-`))
    await stop(contenders[successor.index].child)
    const last = await pending[1 - successor.index]
    assert.equal(last.locked, true)
    await stop(contenders[last.index].child)
    const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
    assert.ok(Array.isArray(await api.readReviewStatus()))
    await assert.rejects(stat(lock), { code: 'ENOENT' })
  } finally {
    await Promise.all(children.filter(child => child.exitCode === null && child.signalCode === null).map(child => new Promise(resolve => { child.once('exit', resolve); child.kill('SIGKILL') })))
    await f.close()
  }
})

// Publication-rule origin is explicit; exactPublication and an absent manual ID
// remain insufficient to classify legacy or manually prepared historical work.
test('automatic rule provenance preserves equivalent-evidence reuse without reclassifying the existing request', async () => {
  const f=await fixture()
  const api=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
  const save=async eventId=>api.publishedRevision((await f.server.project.savePanel({
    skill:'smart_questions',state:{questions:{}},eventId})).commit)
  try {
    const first=await save('source-identity-first')
    const original=await api.preparePublicationReviews({revision:first})
    const before=await api.readReview({reviewId:original.requests[0].reviewId})
    assert.equal(before.dispatchSource,undefined)
    const audit=await save('source-identity-audit')
    assert.notEqual(audit.checkpoint,first.checkpoint)
    const automatic=await api.preparePublicationReviews({revision:audit,dispatchSource:'automatic-publication'})
    assert.deepEqual(automatic.requests.map(row=>row.reviewId),original.requests.map(row=>row.reviewId))
    assert.ok(automatic.requests.every(row=>!row.dispatch),'provenance is not a new evaluation scope')
    const reused=await api.readReview({reviewId:automatic.requests[0].reviewId})
    assert.equal(reused.dispatchSource,undefined,'reuse never guesses or backfills an existing source')
    assert.deepEqual(reused.revision,before.revision)
    assert.deepEqual(reused.input.pins,before.input.pins)
    const manual=await api.prepareManualReviews({requestId:'source-identity-manual',profiles:['grounding']})
    assert.equal(manual.requests[0].dispatch,true,'explicit manual identity remains independent')
    assert.notEqual(manual.requests[0].reviewId,original.requests[0].reviewId)
    const cycle=await api.preparePublicationReviews({revision:audit,dispatchSource:'automatic-publication',cycleId:'source-identity-cycle'})
    assert.ok(cycle.requests.every(row=>row.dispatch),'an explicit continuous cycle retains independent request identity')
    const repeated=await api.preparePublicationReviews({revision:audit,dispatchSource:'automatic-publication',cycleId:'source-identity-cycle'})
    assert.deepEqual(repeated.requests.map(row=>row.reviewId),cycle.requests.map(row=>row.reviewId))
    assert.ok(repeated.requests.every(row=>!row.dispatch))
  } finally {await f.close()}
})

async function automaticRuleFixture({ draft = false } = {}) {
  const f = await fixture()
  await f.server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'rule-start' })
  if (draft) await writeFile(join(f.options.projectRoot, 'design_files', 'smart_questions', 'draft.md'), 'unpublished')
  let failCurrentness = false
  const project = { ...f.server.project, requireWritable: async () => {
    if (failCurrentness) throw new Error('fixture currentness unavailable')
    return f.server.project.requireWritable()
  } }
  const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId })
  const revision = await api.publishedRevision(await project.store.head())
  const batch = await api.preparePublicationReviews({ revision, dispatchSource: 'automatic-publication' })
  const reviewId = batch.requests.find(item => item.profile === 'alignment').reviewId
  const nativeRun = { runId: '00000000-0000-4000-8000-000000000097', parentRunId: threadId,
    transcriptPath: join(f.root, 'automatic-child.jsonl') }
  const change = () => f.server.project.savePanel({ skill: 'smart_questions', eventId: 'rule-new-source',
    state: { questions: { goal: { prompt: 'Goal', kind: 'text', answer: 'Changed source' } } } })
  return { ...f, api, revision, reviewId, batch, nativeRun, change, failCurrentness: value => { failCurrentness = value } }
}

test('a mistyped review status ID offers only current unbound references in the original notice', async t => {
  const { api, batch, revision, reviewId, nativeRun, close, change, failCurrentness, messages } = await automaticRuleFixture()
  t.after(close)
  const typo = reviewId.slice(0, -1) + (reviewId.endsWith('0') ? '1' : '0')
  const unknown = { message: 'Unknown review ID' }
  const miss = () => api.readReview({ reviewId: typo, view: 'status' })
  await assert.rejects(miss(), unknown) // Prepared but never notified.
  const requests = batch.requests.slice(0, 2)
  const notice = (checkpoint, status) => api.publicationQueue((_, state) => {
    state.nativeDelivery = { checkpoint, status, requests }
  })
  await notice(revision.checkpoint, 'queued')
  await assert.rejects(api.readReview({ reviewId: typo }), unknown)
  await assert.rejects(api.readRequestBinding(typo), unknown)
  await assert.rejects(api.bindReviewRun({ reviewId: typo, nativeRun }), unknown)
  const expectRefs = refs => assert.rejects(miss(), error => {
    assert.match(error.message, /^Unknown review ID.*original notice/)
    assert.doesNotMatch(error.message, /dispatch|launch|spawn|background agent/i)
    assert.ok(error.message.includes(revision.checkpoint))
    assert.deepEqual(JSON.parse(error.message.split('\n').at(-1)), refs.map(({ profile, reviewId }) => ({ profile, reviewId })))
    return true
  })
  await expectRefs(requests)
  const [first, second] = requests
  assert.equal((await api.readReview({ reviewId: first.reviewId, view: 'status' })).status, 'prepared')
  await api.bindReviewRun({ reviewId: first.reviewId, nativeRun })
  await expectRefs([second])
  await notice('0'.repeat(40), 'queued')
  await assert.rejects(miss(), unknown)
  await notice(revision.checkpoint, 'prepared-unavailable')
  await assert.rejects(miss(), unknown)
  await notice(revision.checkpoint, 'delivery-unknown')
  await expectRefs([second])
  failCurrentness(true)
  await assert.rejects(miss(), unknown)
  failCurrentness(false)
  await change()
  await assert.rejects(miss(), unknown)
  assert.deepEqual(messages, [])
})

test('published GRA follows committed evidence through drafts, settlement and the next publication', async t => {
  const f = await automaticRuleFixture({ draft: true })
  try {
    const { api, revision, nativeRun } = f
    const reviewId = f.batch.requests.find(row => row.profile === 'grounding').reviewId
    const status = async workspace => (await api.readReviewStatus({ workspace, activeWork: [{ skill: 'smart_questions' }] })).find(row => row.reviewId === reviewId)
    assert.equal((await status()).revisionChanged, false)
    assert.deepEqual((await api.reconcileAutomaticReviews()).settled, [])
    const live = await api.prepareReview({ profile: 'reflection', userContext: 'Check current files' })
    const path = 'design_files/smart_questions/smart_questions.json'
    const file = join(f.options.projectRoot, path), original = await readFile(file)
    await writeFile(file, JSON.stringify({ questions: { draft: { answer: 'unsaved' } } }))
    assert.equal((await api.readReview({ reviewId: live.reviewId })).revisionChanged, true)
    const request = await api.readReview({ reviewId })
    assert.equal(request.revisionChanged, false)
    assert.deepEqual(request.revision, revision)
    assert.equal((await api.readReview({ reviewId, view: 'status' })).revisionChanged, false)
    const workspace = await f.server.project.readWorkspace()
    assert.equal((await status(workspace)).revisionChanged, false)
    assert.equal((await status({ ...workspace, evidenceVerification: 'pending' })).revisionChanged, false)
    const page = await f.server.project.readGit({ action: 'read', project: f.server.project.project.metadata.id,
      checkpoint: revision.checkpoint, path })
    assert.deepEqual(JSON.parse(page.text), { questions: {} })
    assert.equal((await api.bindReviewRun({ reviewId, nativeRun })).status, 'running')
    const result = { schemaVersion: 1, inconsistencies: [{ id: 'audience', facets: ['smart_questions', 'research'],
      summary: '用户说明与问题答案不一致', authoritativeReference: 'smart_questions/smart_questions.json',
      correction: '核对并修正目标用户', affectedFacets: ['smart_questions'] }] }
    const compare = t.mock.method(f.server.project.store, 'designEvidenceRevisionAt', async () => { throw new Error('comparison unavailable') })
    await assert.rejects(api.submitReview({ reviewId, nativeRun, result }), /comparison unavailable/)
    assert.equal((await api.readReview({ reviewId })).status, 'running')
    compare.mock.restore()
    const submitted = await api.submitReview({ reviewId, nativeRun, result })
    assert.equal(submitted.status, 'completed')
    assert.equal((await status()).status, 'completed')
    assert.equal((await api.listAdvisories())[0].stale, false)
    const noLive = createCompanionReviews({ stateRoot: f.options.stateRoot, threadId,
      project: { ...f.server.project, readWorkspace: async () => { throw new Error('live unavailable') } } })
    const mixed = await noLive.readReviewStatus()
    assert.equal(mixed.find(row => row.reviewId === reviewId).status, 'completed')
    assert.equal(mixed.find(row => row.reviewId === live.reviewId).revisionChanged, true)
    assert.equal((await noLive.listAdvisories())[0].stale, false)
    const display = await f.server.project.readWorkspace({ displayOnly: true })
    assert.equal((await api.listAdvisories({ ...display, evidenceVerification: 'pending' }))[0].stale, false)
    await writeFile(file, original)
    await f.change()
    assert.equal((await api.readReview({ reviewId })).revisionChanged, true)
    assert.equal((await status()).status, 'due')
    assert.equal((await api.listAdvisories())[0].stale, true)
  } finally { await f.close() }
})

test('published GRA replaces only a wrongly retired automatic request once and preserves its audit', async () => {
  const f = await automaticRuleFixture({ draft: true })
  try {
    const { api, revision, reviewId, nativeRun } = f
    const registry = join(f.options.stateRoot, f.server.project.project.metadata.id, `reviews-${threadId}.json`)
    const state = JSON.parse(await readFile(registry, 'utf8'))
    const old = state.requests[reviewId]
    old.status = 'stale'
    old.outcome = { reviewId, status: 'stale', reason: 'obsolete-before-start', revisionChanged: true, superseded: false }
    await writeFile(registry, JSON.stringify(state))
    const prepare = async () => (await api.preparePublicationReviews({ revision, dispatchSource: 'automatic-publication' })).requests
    const fresh = (await prepare()).filter(row => row.dispatch)
    assert.deepEqual(fresh.map(row => row.profile), ['alignment'])
    assert.notEqual(fresh[0].reviewId, reviewId)
    assert.deepEqual(JSON.parse(await readFile(registry, 'utf8')).requests[reviewId], old)
    assert.ok((await prepare()).every(row => !row.dispatch))
    const binding = { reviewId: fresh[0].reviewId, nativeRun }
    await api.bindReviewRun(binding)
    assert.equal((await api.submitReview({ ...binding, result: { schemaVersion: 1, questions: [] } })).status, 'completed')
    assert.ok((await prepare()).every(row => !row.dispatch))
    await f.change()
    await api.reconcileAutomaticReviews()
    assert.ok((await prepare()).every(row => !row.dispatch), 'never revive a genuinely obsolete publication')
  } finally { await f.close() }
})

async function archiveAfterSave(f, api) {
  const projectRoot = f.options.projectRoot
  const saved = await f.server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'before-archive' })
  const revision = await api.publishedRevision(saved.commit)
  const path = 'design_records/knowledge/archive.json'
  await mkdir(join(projectRoot, 'design_records/knowledge'), { recursive: true })
  await writeFile(join(projectRoot, path), '{"archive":{}}')
  const recorded = await commitDesignProjectRecords({ projectRoot, paths: [path], message: 'Archive knowledge', expectedHead: saved.commit })
  assert.notEqual(recorded, saved.commit)
  assert.equal(await f.server.project.store.sameDesignEvidenceAt(recorded, saved.commit), true)
  return { checkpoint: saved.commit, revision, context: '', exactPublication: true, dispatchSource: 'automatic-publication', reuseUnchanged: true }
}

test('archive-only commits do not replace prepared, running or completed Agent reviews during automatic delivery', async t => {
  const f = await fixture(); t.after(() => f.close())
  const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
  const target = await archiveAfterSave(f, api)
  const first = await api.prepareReviews({ userContext: 'Check seller eligibility.' })
  assert.equal(first.requests.length, 3)
  assert.ok(first.requests.every(row => row.dispatch))
  assert.equal(first.revision.worktreeRevision, target.revision.worktreeRevision)
  assert.notEqual(first.revision.checkpoint, target.checkpoint)
  const bindings = first.requests.map(({ reviewId }, i) => ({ reviewId, nativeRun: {
    runId: '00000000-0000-4000-8000-00000000005' + i, parentRunId: threadId, transcriptPath: join(f.root, i + '.jsonl') } }))
  const results = [{ schemaVersion: 1, inconsistencies: [] }, { schemaVersion: 1, researchNeeds: [] }, { schemaVersion: 1, questions: [] }]
  const submit = async i => assert.equal((await api.submitReview({ ...bindings[i], result: results[i] })).status, 'completed')
  await api.bindReviewRun(bindings[0])
  await submit(0)
  await api.bindReviewRun(bindings[1])
  const batch = await api.preparePublicationReviews(target)
  assert.deepEqual(batch.requests.map(row => row.reviewId), first.requests.map(row => row.reviewId))
  assert.ok(batch.requests.every(row => !row.dispatch))
  await submit(1)
  await api.bindReviewRun(bindings[2])
  await submit(2)
  for (const { reviewId } of first.requests) {
    const row = await api.readReview({ reviewId })
    assert.equal(row.superseded, false)
    assert.deepEqual(row.revision, first.revision)
  }
})

test('an unscoped timer preserves WorkBuddy Agent reviews pinned to the same design', async t => {
  const f = await fixture(); t.after(() => f.close())
  const project = { ...f.server.project, readWorkspace: async () => assert.fail('published reviews do not read drafts') }
  const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, host: 'workbuddy' })
  const target = await archiveAfterSave(f, api)
  const first = await api.prepareReviews({ userContext: 'Check seller eligibility.', activeWork: [{ skill: 'smart_questions' }] })
  assert.equal(first.requests.length, 3)
  assert.ok(first.requests.every(row => row.dispatch))
  assert.notEqual(first.revision.checkpoint, target.checkpoint)
  for (const revision of [target.revision, first.revision]) {
    const batch = await api.preparePublicationReviews({ ...target, checkpoint: revision.checkpoint, revision })
    assert.deepEqual(batch.requests.map(row => row.reviewId), first.requests.map(row => row.reviewId))
    assert.ok(batch.requests.every(row => !row.dispatch))
  }
  const distinct = await api.preparePublicationReviews({ ...target, context: 'Investigate shipping instead.' })
  assert.ok(distinct.requests.every(row => row.dispatch))
})

test('archive-only commits also preserve automatic reviews when Agent preparation follows publication', async t => {
  const f = await fixture(); t.after(() => f.close())
  const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
  const target = await archiveAfterSave(f, api)
  const first = await api.preparePublicationReviews(target)
  const profiles = first.requests.map(row => row.profile)
  const next = await api.prepareReviews({ profiles })
  assert.ok(next.requests.every(row => !row.dispatch))
  assert.deepEqual(next.requests.map(row => row.reviewId), first.requests.map(row => row.reviewId))
  const changed = await api.prepareReview({ profile: 'alignment', userContext: 'A separate explicit review' })
  assert.notEqual(changed.reviewId, first.requests.find(row => row.profile === 'alignment').reviewId)
})

test('replaying an earlier publication cannot displace a bound review of changed evidence', async t => {
  const f = await automaticRuleFixture(); t.after(() => f.close())
  await f.change()
  const { reviewId } = await f.api.prepareReview({ profile: 'alignment' })
  const binding = { reviewId, nativeRun: f.nativeRun }
  await f.api.bindReviewRun(binding)
  const replay = await f.api.preparePublicationReviews({ revision: f.revision, dispatchSource: 'automatic-publication' })
  assert.ok(replay.requests.every(row => !row.dispatch))
  assert.equal((await f.api.submitReview({ ...binding, result: { schemaVersion: 1, questions: [] } })).status, 'completed')
})

test('replaying an earlier publication covered by live reviews leaves a new bound review intact', async t => {
  const f = await fixture(); t.after(() => f.close())
  const project = f.server.project
  const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId })
  const target = await archiveAfterSave(f, api)
  await api.prepareReviews({})
  assert.ok((await api.preparePublicationReviews(target)).requests.every(row => !row.dispatch))
  await project.savePanel({ skill: 'smart_questions', eventId: 'changed-after-archive',
    state: { questions: { goal: { prompt: 'Goal', kind: 'text', answer: 'New goal' } } } })
  const { reviewId } = await api.prepareReview({ profile: 'alignment' })
  const binding = { reviewId, nativeRun: { runId: '00000000-0000-4000-8000-000000000097', parentRunId: threadId,
    transcriptPath: join(f.root, 'new-review.jsonl') } }
  await api.bindReviewRun(binding)
  const replay = await api.preparePublicationReviews(target)
  assert.ok(replay.requests.every(row => !row.dispatch))
  assert.equal((await api.submitReview({ ...binding, result: { schemaVersion: 1, questions: [] } })).status, 'completed')
})

test('archive-only reuse respects the immediate policy and a new method at the same checkpoint', async t => {
  const f = await fixture(); t.after(() => f.close())
  const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
  const target = await archiveAfterSave(f, api)
  const first = await api.preparePublicationReviews(target)
  const configure = depth => callCompanion(f.server.connectionPath, { method: 'updateReviewPolicy',
    params: { policy: { mode: 'auto', autoMergeWindowMs: 0, depth } } })
  await configure('standard')
  const agent = await api.prepareReview({ profile: 'alignment' })
  assert.equal(agent.dispatch, true)
  assert.notEqual(agent.reviewId, first.requests.find(row => row.profile === 'alignment').reviewId)
  await configure('thorough')
  const updated = await api.preparePublicationReviews(target)
  assert.ok(updated.requests.every(row => row.dispatch))
})

test('a live Agent review cannot cover a distinct publication policy, changed depth or explicit context', async t => {
  const f = await fixture(); t.after(() => f.close())
  const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
  const target = await archiveAfterSave(f, api)
  for (const change of [{ reuseUnchanged: false }, { context: 'An explicit task' }, { cycleId: 'new-cycle' }, { depth: 'thorough' }]) {
    const prior = await api.prepareReviews({ profiles: ['alignment'], userContext: 'Seller eligibility.' })
    assert.equal(prior.requests[0].dispatch, true)
    if (change.depth) await callCompanion(f.server.connectionPath, { method: 'updateReviewPolicy', params: {
      policy: { mode: 'auto', autoMergeWindowMs: 30000, depth: change.depth } } })
    const publication = await api.preparePublicationReviews({ ...target, ...change })
    assert.equal(publication.requests.find(row => row.profile === 'alignment').dispatch, true, JSON.stringify(change))
  }
})

test('published GRA does not reuse an initiative after a draft diverges from its original clean pin', async () => {
  const f = await fixture()
  try {
    const api = createCompanionReviews({ project: f.server.project, stateRoot: f.options.stateRoot, threadId })
    const saved = await f.server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'live-before-draft' })
    const revision = await api.publishedRevision(saved.commit)
    const live = await api.prepareReview({ profile: 'alignment' })
    await writeFile(join(f.options.projectRoot, 'design_files', 'smart_questions', 'draft.md'), 'unpublished')
    const batch = await api.preparePublicationReviews({ revision, dispatchSource: 'automatic-publication' })
    const row = batch.requests.find(item => item.profile === 'alignment')
    assert.equal(row.dispatch, true)
    assert.notEqual(row.reviewId, live.reviewId)
    assert.equal((await api.readReview({ reviewId: row.reviewId })).revisionChanged, false)
  } finally { await f.close() }
})

test('published GRA remains available when a live initiative cannot verify the worktree', async () => {
  const f = await fixture()
  try {
    const saved = await f.server.project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'live-unavailable' })
    let broken = false, reads = 0
    const project = { ...f.server.project, readWorkspace: async () => {
      if (broken) { reads++; throw new Error('live unavailable') }
      return f.server.project.readWorkspace()
    } }
    const options = { project, stateRoot: f.options.stateRoot, threadId }
    const api = createCompanionReviews(options)
    const revision = await api.publishedRevision(saved.commit)
    const live = await api.prepareReview({ profile: 'alignment' })
    broken = true
    const batch = await api.preparePublicationReviews({ revision, dispatchSource: 'automatic-publication' })
    assert.equal(reads, 1, 'only an unfinished clean initiative needs a live comparison')
    assert.ok(batch.requests.every(row => row.dispatch && row.reviewId !== live.reviewId))
    const rows = await api.readReviewStatus()
    assert.ok(rows.filter(row => row.reviewId).every(row => row.revisionChanged === false))
    assert.equal(reads, 1, 'superseded live history does not require a new worktree read')
    const buddy = createCompanionReviews({ ...options, host: 'workbuddy' })
    const prepared = await buddy.prepareReviews({})
    assert.equal(prepared.revisionChanged, false)
    assert.deepEqual(prepared.revision, revision)
    assert.equal(prepared.requests.length, 3)
    assert.ok(prepared.requests.every(row => row.dispatch))
    assert.equal(reads, 1)
    await assert.rejects(buddy.prepareReviews({ profiles: ['clarity'] }), /live unavailable/)
  } finally { await f.close() }
})

test('automatic rule new binding settles changed evidence as stale without a fabricated result or changed pins', async () => {
  const f = await automaticRuleFixture()
  try {
    const before = await f.api.readReview({ reviewId: f.reviewId })
    assert.equal(before.dispatchSource, 'automatic-publication')
    assert.equal((await f.api.readReview({ reviewId: f.reviewId, view: 'status' })).dispatchSource, 'automatic-publication')
    await f.change()
    const full = await f.api.readReview({ reviewId: f.reviewId })
    assert.equal(full.revisionChanged, true)
    assert.ok(full.prompt && full.schema && full.input.pins.length, 'historical full reads remain available')
    await writeFile(f.nativeRun.transcriptPath, JSON.stringify({ type: 'session_meta', payload: {
      id: f.nativeRun.runId, cwd: f.options.projectRoot, source: { subagent: { thread_spawn: { parent_thread_id: threadId } } },
    } }) + '\n' + JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n')
    const receipt = await callCompanion(f.server.connectionPath, { method: 'bindReviewRun',
      params: { reviewId: f.reviewId, nativeRun: f.nativeRun } })
    assert.deepEqual(receipt, { reviewId: f.reviewId, status: 'stale' }, 'HTTP binding reports the existing terminal status without a running binding')
    const stopped = await f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun })
    assert.equal(stopped.status, 'stale')
    assert.deepEqual(stopped.outcome, { reviewId: f.reviewId, status: 'stale', reason: 'obsolete-before-start', revisionChanged: true, superseded: false })
    assert.equal(stopped.nativeRun, undefined)
    assert.equal(stopped.resultDigest, undefined)
    assert.equal(stopped.historicalResult, undefined)
    assert.deepEqual(stopped.revision, before.revision)
    assert.deepEqual(stopped.input.pins, before.input.pins)
    assert.deepEqual(await f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun }), stopped, 'repeated stop is idempotent')
    await assert.rejects(f.api.submitReview({ reviewId: f.reviewId, nativeRun: f.nativeRun, result: { schemaVersion: 1, questions: [] } }), /registered native reviewer/)
  } finally { await f.close() }
})

test('automatic rule new binding stops a superseded request even when its Design evidence is unchanged', async () => {
  const f = await automaticRuleFixture()
  try {
    await f.api.prepareReview({ profile: 'alignment', userContext: 'A separate explicit review' })
    const read = await f.api.readReview({ reviewId: f.reviewId, view: 'status' })
    assert.equal(read.revisionChanged, false)
    assert.equal(read.superseded, true)
    const stopped = await f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun })
    assert.equal(stopped.status, 'stale')
    assert.equal(stopped.outcome.superseded, true)
    assert.equal(stopped.nativeRun, undefined)
  } finally { await f.close() }
})

test('automatic rule currentness failure preserves prepared work for recovery and never cancels a bound reviewer', async () => {
  const f = await automaticRuleFixture()
  try {
    f.failCurrentness(true)
    await assert.rejects(f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun }), /fixture currentness unavailable/)
    f.failCurrentness(false)
    const recovered = await f.api.readReview({ reviewId: f.reviewId })
    assert.equal(recovered.status, 'prepared')
    assert.equal(recovered.nativeRun, undefined)
    assert.equal((await f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun })).status, 'running')
    await f.change()
    const running = await f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun })
    assert.equal(running.status, 'running', 'source changes after binding do not cancel a finite active review')
    const result = await f.api.submitReview({ reviewId: f.reviewId, nativeRun: f.nativeRun, result: { schemaVersion: 1, questions: [] } })
    assert.equal(result.status, 'stale', 'the normal result still uses existing stale settlement')
  } finally { await f.close() }
})

test('automatic rule protection preserves manual and source-unknown historical binding and rejects invented origin', async () => {
  const f = await automaticRuleFixture()
  try {
    const legacy = await f.api.preparePublicationReviews({ revision: f.revision, cycleId: 'legacy-fixture' })
    const unknownId = legacy.requests.find(item => item.profile === 'alignment').reviewId
    const manual = await f.api.prepareManualReviews({ requestId: 'explicit-history', profiles: ['alignment'] })
    const manualId = manual.requests[0].reviewId
    const unmarked = await f.api.prepareReview({ profile: 'alignment', exactPublication: true,
      userContext: 'Historical request without a manual ID', dispatchSource: 'automatic-publication' })
    assert.equal(unmarked.manualRequestId, undefined)
    assert.equal(unmarked.dispatchSource, undefined, 'public prepare arguments cannot manufacture rule provenance')
    await assert.rejects(f.api.preparePublicationReviews({ revision: f.revision, dispatchSource: 'inferred-from-missing-manual-id' }), /Unsupported publication review dispatch source/)
    await f.change()
    await f.api.reconcileAutomaticReviews()
    for (const reviewId of [unknownId, manualId, unmarked.reviewId]) {
      const read = await f.api.readReview({ reviewId })
      assert.equal(read.dispatchSource, undefined)
      assert.equal(read.exactPublication, true)
      assert.equal(read.revisionChanged, true)
      assert.equal(read.status, 'prepared', 'scheduler reconciliation preserves manual and unmarked historical work')
      assert.ok(read.prompt && read.input.pins.length)
      assert.equal((await f.api.bindReviewRun({ reviewId, nativeRun: f.nativeRun })).status, 'running')
      assert.equal((await f.api.submitReview({ reviewId, nativeRun: f.nativeRun, result: { schemaVersion: 1, questions: [] } })).status, 'stale')
    }
  } finally { await f.close() }
})

test('automatic rule evidence comparison failure does not settle unverified work as stale', async t => {
  const f = await automaticRuleFixture()
  try {
    await f.change()
    const compare = t.mock.method(f.server.project.store, 'designEvidenceRevisionAt', async () => { throw new Error('fixture evidence comparison unavailable') })
    await assert.rejects(f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun }), /fixture evidence comparison unavailable/)
    const unverified = await f.api.readReview({ reviewId: f.reviewId })
    assert.equal(unverified.status, 'prepared')
    assert.equal(unverified.revisionChanged, null)
    assert.equal(unverified.nativeRun, undefined)
    assert.equal(unverified.outcome, undefined)
    compare.mock.restore()
    assert.equal((await f.api.bindReviewRun({ reviewId: f.reviewId, nativeRun: f.nativeRun })).status, 'stale', 'ordinary recovery settles only after evidence comparison succeeds')
  } finally { await f.close() }
})

test('automatic rule reconciliation settles a full-read obsolete child that exits without binding and frees current work', async t => {
  const f = await automaticRuleFixture()
  try {
    const original = await f.api.readReview({ reviewId: f.reviewId })
    await f.change()
    const full = await f.api.readReview({ reviewId: f.reviewId })
    assert.equal(full.revisionChanged, true)
    assert.equal(full.status, 'prepared', 'full/status observations never write a terminal state')
    assert.equal(full.nativeRun, undefined)
    // The child follows the full-read instruction: no binding and no result.
    const compare = t.mock.method(f.server.project.store, 'designEvidenceRevisionAt', async () => { throw new Error('fixture lifecycle evidence unavailable') })
    await assert.rejects(f.api.reconcileAutomaticReviews(), /fixture lifecycle evidence unavailable/)
    const unverified = await f.api.readReview({ reviewId: f.reviewId })
    assert.equal(unverified.status, 'prepared')
    assert.equal(unverified.revisionChanged, null)
    assert.deepEqual(unverified.input.pins, original.input.pins)
    assert.equal(unverified.outcome, undefined)
    compare.mock.restore()
    await f.api.reconcileAutomaticReviews()
    const stopped = await f.api.readReview({ reviewId: f.reviewId })
    assert.equal(stopped.status, 'stale')
    assert.equal(stopped.nativeRun, undefined)
    assert.equal(stopped.resultDigest, undefined)
    assert.deepEqual(stopped.input.pins, original.input.pins)
    assert.ok((await f.api.readReviewStatus()).every(row => !['prepared', 'running'].includes(row.status)), 'obsolete prepared requests cannot keep the continuous clock busy')
    const revision = await f.api.publishedRevision((await f.server.project.readWorkspace()).checkpoint)
    const next = await f.api.preparePublicationReviews({ revision, dispatchSource: 'automatic-publication' })
    assert.ok(next.requests.every(row => row.dispatch))
    assert.notEqual(next.requests.find(row => row.profile === 'alignment').reviewId, f.reviewId)
  } finally { await f.close() }
})


test('automatic rule old scope cannot bind after same-checkpoint task focus changes',async()=>{
 const f=await automaticRuleFixture()
 try {
  const original=await f.api.readReview({reviewId:f.reviewId})
  const investigationFocus={projectId:f.server.project.project.metadata.id,taskId:'new-current-task',paths:['design_files/smart_questions/smart_questions.json']}
  const current=await f.api.prepareReviews({userContext:'Inspect this current task only',investigationFocus})
  assert.ok(current.requests.find(r=>r.profile==='alignment').dispatch)
  const old=await f.api.readReview({reviewId:f.reviewId,view:'status'})
  assert.equal(old.revisionChanged,false);assert.equal(old.superseded,true)
  const stopped=await f.api.bindReviewRun({reviewId:f.reviewId,nativeRun:f.nativeRun})
  assert.equal(stopped.status,'stale');assert.equal(stopped.outcome.reason,'obsolete-before-start')
  assert.equal(stopped.nativeRun,undefined);assert.equal(stopped.resultDigest,undefined)
  assert.deepEqual(stopped.input.pins,original.input.pins)
 } finally {await f.close()}
})


test('review correction: publication without scope does not inherit an Agent task scope',async()=>{
 const f=await fixture()
 try {
  await f.server.project.savePanel({skill:'smart_questions',state:{questions:{}},eventId:'publication-scope-correction'})
  const api=createCompanionReviews({project:f.server.project,stateRoot:f.options.stateRoot,threadId})
  const focus={projectId:f.server.project.project.metadata.id,taskId:'agent-task',paths:['design_files/smart_questions/smart_questions.json']}
  const agent=await api.prepareReviews({userContext:'Current task',investigationFocus:focus})
  const revision=await api.publishedRevision((await f.server.project.readWorkspace()).checkpoint)
  const publication=await api.preparePublicationReviews({revision,dispatchSource:'automatic-publication'})
  for(const row of publication.requests){
   assert.equal(row.dispatch,true)
   assert.notEqual(row.reviewId,agent.requests.find(r=>r.profile===row.profile).reviewId)
   assert.equal((await api.readReview({reviewId:row.reviewId})).investigationFocus,undefined)
  }
  const repeated=await api.preparePublicationReviews({revision,dispatchSource:'automatic-publication'})
  assert.deepEqual(repeated.requests.map(r=>r.reviewId),publication.requests.map(r=>r.reviewId))
  assert.ok(repeated.requests.every(r=>!r.dispatch))
 }finally{await f.close()}
})

const refundReviewResult = { schemaVersion: 1, inconsistencies: [{ id: 'refund-constraint',
  facets: ['smart_questions', 'research'], summary: 'Refund approval condition is unclear',
  authoritativeReference: 'smart_questions/smart_questions.json', correction: 'Verify who can approve a refund', affectedFacets: ['smart_questions'] }] }

test('a bound human-scoped review remains current when a newer default publication is prepared', { timeout: 60000 }, async () => {
  const f = await fixture()
  try {
    const project = f.server.project
    const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId })
    const saved = await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'manual-refund' })
    const investigationFocus = { projectId: project.project.metadata.id, taskId: 'check-refund', paths: ['design_files/smart_questions/smart_questions.json'] }
    const manual = await api.prepareManualReviews({ profiles: ['grounding'], requestId: 'manual-check', userContext: 'Only check refunds', investigationFocus })
    const { reviewId } = manual.requests[0]
    const nativeRun = { runId: '00000000-0000-4000-8000-000000000098', parentRunId: threadId, transcriptPath: join(f.root, 'manual-refund.jsonl') }
    await api.bindReviewRun({ reviewId, nativeRun })
    assert.equal((await api.readReview({ reviewId, view: 'status' })).manualRecheck, true)
    await api.preparePublicationReviews({ revision: await api.publishedRevision(saved.commit), dispatchSource: 'automatic-publication' })
    const current = (await api.readReviewStatus({ preparedAutomaticOnly: true })).find(row => row.profile === 'grounding')
    assert.equal(current.status, 'prepared')
    assert.notEqual(current.reviewId, reviewId)
    const manualStatus = await api.readReview({ reviewId, view: 'status' })
    assert.equal(manualStatus.revisionChanged, false)
    assert.equal(manualStatus.superseded, false)
    // The bound historical format had no human-origin marker, but its explicit
    // manual ID and focused scope remain evidence of the same user request.
    const registry = join(f.options.stateRoot, project.project.metadata.id, `reviews-${threadId}.json`)
    const stored = JSON.parse(await readFile(registry, 'utf8'))
    delete stored.requests[reviewId].manualRecheck
    await writeFile(registry, JSON.stringify(stored))
    assert.equal((await api.readReview({ reviewId })).superseded, false)
    const submission = { reviewId, nativeRun, result: refundReviewResult }
    const completed = await api.submitReview(submission)
    assert.equal(completed.status, 'completed')
    assert.ok(completed.advisoryId)
    assert.deepEqual(await api.submitReview(submission), completed)
    assert.equal((await api.listAdvisories()).filter(entry => !entry.stale).length, 1)
    assert.equal((await api.readReviewStatus()).find(row => row.profile === 'grounding').reviewId, current.reviewId,
      'latest status display and manual result publication are independent')

    // A default reviewer may report the same matter afterwards. The shared
    // Journal still owns exact duplicate suppression.
    const autoRun = { runId: '00000000-0000-4000-8000-000000000099', parentRunId: threadId, transcriptPath: join(f.root, 'default-refund.jsonl') }
    await api.bindReviewRun({ reviewId: current.reviewId, nativeRun: autoRun })
    const duplicate = await api.submitReview({ reviewId: current.reviewId, nativeRun: autoRun, result: refundReviewResult })
    assert.equal(duplicate.status, 'completed')
    assert.equal(duplicate.duplicateSuppressed, true)
    assert.equal((await api.listAdvisories()).filter(entry => !entry.stale).length, 1)

    // An unscoped explicit recheck already covers the default publication.
    const noFocus = (await api.prepareManualReviews({ profiles: ['grounding'], requestId: 'manual-no-focus' })).requests[0]
    const unscoped = await api.preparePublicationReviews({ revision: await api.publishedRevision(await project.store.head()), dispatchSource: 'automatic-publication' })
    assert.equal(unscoped.requests.find(row => row.profile === 'grounding').reviewId, noFocus.reviewId)
    assert.equal((await api.readReview({ reviewId: noFocus.reviewId })).superseded, false)
  } finally { await f.close() }
})

test('a different human review scope does not supersede an existing one, while replacement and changed evidence do', async () => {
  const f = await fixture()
  try {
    const project = f.server.project
    const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId })
    const saved = await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'manual-scope' })
    const investigationFocus = { projectId: project.project.metadata.id, taskId: 'check-refund', paths: ['design_files/smart_questions/smart_questions.json'] }
    const requests = async (requestId, taskId, userContext) => (await api.prepareManualReviews({ profiles: ['grounding'], requestId, userContext,
      investigationFocus: { ...investigationFocus, taskId } })).requests[0].reviewId
    const oldId = await requests('refund-old', 'check-refund', 'Only check refunds')
    const oldRun = { runId: '00000000-0000-4000-8000-000000000098', parentRunId: threadId, transcriptPath: join(f.root, 'refund-old.jsonl') }
    await api.bindReviewRun({ reviewId: oldId, nativeRun: oldRun })
    const unrelated = await requests('shipping-check', 'check-shipping', 'Only check shipping')
    assert.equal((await api.readReview({ reviewId: oldId })).superseded, false)
    // A genuinely new explicit pass of this matter at a different review
    // depth replaces the earlier pass. Identical active work is joined instead.
    await callCompanion(f.server.connectionPath,{method:'updateReviewPolicy',params:{policy:{mode:'auto',autoMergeWindowMs:30000,depth:'thorough'}}})
    const replacement = await requests('refund-new', 'check-refund', 'Only check refunds')
    assert.notEqual(replacement, oldId)
    assert.equal((await api.readReview({ reviewId: oldId })).superseded, true)
    assert.equal((await api.readReview({ reviewId: unrelated })).superseded, false)
    assert.equal((await api.submitReview({ reviewId: oldId, nativeRun: oldRun, result: refundReviewResult })).status, 'stale')
    const newRun = { ...oldRun, runId: '00000000-0000-4000-8000-000000000099', transcriptPath: join(f.root, 'refund-new.jsonl') }
    await api.bindReviewRun({ reviewId: replacement, nativeRun: newRun })
    await api.preparePublicationReviews({ revision: await api.publishedRevision(saved.commit), dispatchSource: 'automatic-publication' })
    await project.savePanel({ skill: 'smart_questions', state: { questions: { goal: { prompt: 'Goal', kind: 'text', answer: 'Different source' } } }, eventId: 'changed-manual-scope' })
    const changed = await api.readReview({ reviewId: replacement, view: 'status' })
    assert.equal(changed.superseded, false)
    assert.equal(changed.revisionChanged, true)
    const historical = await api.submitReview({ reviewId: replacement, nativeRun: newRun, result: refundReviewResult })
    assert.equal(historical.status, 'stale')
    assert.deepEqual((await api.readReview({ reviewId: replacement })).historicalResult, refundReviewResult)
    assert.equal((await api.listAdvisories()).length, 0)
  } finally { await f.close() }
})

test('joining a running native investigation records the human commitment on its original owner and preserves current findings', async () => {
  const f = await fixture()
  try {
    const project = f.server.project
    const api = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId })
    let observations = 0
    const other = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId:'00000000-0000-4000-8000-000000000088',
      observeReviewRun() { observations++; return { available: true, recordedStatus: 'failed' } } })
    const saved = await project.savePanel({ skill:'smart_questions',state:{questions:{}},eventId:'join-existing-review' })
    const question = { profiles:['grounding'],userContext:'Only check refunds',investigationFocus:{
      projectId:project.project.metadata.id,taskId:'check-refund',paths:['design_files/smart_questions/smart_questions.json'] } }
    const initial=(await api.prepareReviews(question)).requests[0]
    const nativeRun={runId:'00000000-0000-4000-8000-000000000090',parentRunId:threadId,transcriptPath:join(f.root,'existing-owner.jsonl')}
    await api.bindReviewRun({reviewId:initial.reviewId,nativeRun})
    const before=await api.readReview({reviewId:initial.reviewId})
    const joined=(await other.prepareManualReviews({...question,requestId:'human-join-other'})).requests[0]
    assert.equal(joined.reviewId,initial.reviewId);assert.equal(joined.dispatch,false)
    assert.equal(observations,0,'only the owner observes its native run')
    const owned=await api.readReview({reviewId:initial.reviewId})
    assert.deepEqual(owned,{...before,manualRecheck:true,manualRequestId:'human-join-other'})
    await assert.rejects(other.readReview({reviewId:initial.reviewId}),/Unknown review ID/)

    const later=await api.preparePublicationReviews({revision:await api.publishedRevision(saved.commit),dispatchSource:'automatic-publication'})
    assert.equal(later.requests.find(row=>row.profile==='grounding').dispatch,true)
    const alias=(await api.prepareManualReviews({...question,requestId:'human-join-local'})).requests[0]
    assert.equal(alias.reviewId,initial.reviewId);assert.equal(alias.dispatch,false)
    assert.deepEqual((await api.readReview({reviewId:initial.reviewId,view:'status'})).manualRecheckIds,['human-join-local'])
    assert.equal((await api.readReview({reviewId:initial.reviewId,view:'status'})).superseded,false)
    const completed=await api.submitReview({reviewId:initial.reviewId,nativeRun,result:refundReviewResult})
    assert.equal(completed.status,'completed');assert.ok(completed.advisoryId)
    assert.equal((await other.listAdvisories()).filter(entry=>!entry.stale).length,1)
    for(const [caller,requestId] of [[api,'human-join-local'],[other,'human-join-other']]) {
      const repeated=(await caller.prepareManualReviews({...question,requestId})).requests[0]
      assert.equal(repeated.reviewId,initial.reviewId);assert.equal(repeated.dispatch,false)
    }
  } finally { await f.close() }
})
