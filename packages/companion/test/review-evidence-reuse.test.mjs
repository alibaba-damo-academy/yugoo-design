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
    let observed
    const options={project:f.server.project,stateRoot:f.options.stateRoot,threadId}
    const api=createCompanionReviews({...options,readEvidence:async request=>{
      const bytes=await git.readBytesAt(request.revision.checkpoint,path)
      const content=Buffer.from(bytes).toString('utf8')
      observed=advisoryEvidenceReceiptFromPage({path,oid:await git.blobOidAt(request.revision.checkpoint,path),content,
        offset:0,totalCharacters:content.length,offsetUnit:'utf16-code-units'})
      return {status:'observed',reads:[observed]}
    }})
    const first=await api.prepareReview({profile:'alignment',userContext:'first evidence pass',exactPublication:true})
    assert.match(first.prompt,/Mandatory original-source contract/)
    assert.match(first.prompt,/same exact private Companion connection you used for design_read_review/)
    assert.match(first.prompt,/Do not use ordinary exec_command, cat, sed, rg, live filesystem reads or shell Git/)
    assert.doesNotMatch(first.prompt,/Read current Design Files yourself/)
    assert.match(first.prompt,new RegExp(first.revision.checkpoint))
    const nativeRun={runId:'00000000-0000-4000-8000-000000000095',parentRunId:threadId,transcriptPath:join(f.root,'exact-child.jsonl')}
    await api.bindReviewRun({reviewId:first.reviewId,nativeRun})
    assert.equal((await api.submitReview({reviewId:first.reviewId,nativeRun,result:{schemaVersion:1,questions:[]}})).status,'completed')
    const batches=await readProjectAdvisoryEvidence(f.server.project.project.root,f.server.project.project.metadata.id)
    assert.equal(batches.length,1);assert.deepEqual(batches[0].reads,[observed])
    const reopened=createCompanionReviews(options)
    const live=await reopened.prepareReview({profile:'alignment',userContext:'current worktree check'})
    assert.equal(live.evidenceReuse,undefined)
    assert.match(live.prompt,/This is a current-worktree check/)
    assert.doesNotMatch(live.prompt,/Previously observed original excerpts/)
    const next=await reopened.prepareReview({profile:'alignment',userContext:'second evidence pass',exactPublication:true})
    assert.equal(next.evidenceReuse.stats.hits,1)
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
  } finally {await f.close()}
})
