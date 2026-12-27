import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as core from '../../core/lib/index.js'
import { createCompanionReviews } from '../src/reviews.mjs'
import { nativeInvocationId } from '../src/native-identity.mjs'

test('managed action claims and settlements belong to one invocation even when Qoder reuses a run name', async t => {
  const stateRoot = await mkdtemp(join(tmpdir(), 'managed-action-'))
  t.after(() => rm(stateRoot, {recursive:true, force:true}))
  const opened = await new core.DesignProjectManager().create({root:join(stateRoot, 'design'), name:'Actions', knowledge:{provider:'ladybug-wasm'}})
  const projectId = opened.metadata.id
  const project = {project:opened, kit:{name:'custom',version:'1.0',skills:[{name:'interview',version:'1.0',metadata:{}}]},
    store:new core.GitVersioning(core.nodeDesignProjectSpawn,opened.root,'design_files'), mutateAssessment:op=>op()}
  const journal = new core.DesignAdvisoryJournal(new core.DesignJournalStorage(
    join(core.designProjectRecordsRoot(opened.root),'reviews'), {}, {projectRoot:opened.root}))
  const profile = core.officialAdvisoryProfile(core.OFFICIAL_ALIGNMENT_PROFILE)
  const advice = profile.project({schemaVersion:1,runId:'run',resultId:'result',pins:[{source:'design-state',revision:'initial'}],facetRefs:['facts']},
    profile.parseOutput({schemaVersion:1,questions:[{id:'q',title:'Access',facets:['facts'],question:'Who can view drafts?',rationale:'Clarify access.'}]})).advisories[0]
  const conversation = 'project:' + projectId
  await journal.publish(conversation,advice)
  const [accepted] = await journal.decide(conversation,{advisoryId:advice.id,decision:'accepted'})
  const selected = await journal.selectReviewAction(conversation,{
    advisoryId:advice.id,acceptanceReceiptId:accepted.acceptanceReceiptId,kind:'bundle',reason:'Clarify access.'},
    {actionId:'bundle:interview',target:{kitName:'custom',kitVersion:'1.0',skillName:'interview',bundleVersion:'1.0',entityRefs:advice.actionSpec.entityRefs}})
  const receiptId = selected.actionReceipts[0].receiptId
  const session = (threadId = randomUUID()) => {
    const api = createCompanionReviews({project,stateRoot,threadId,host:'qoder',managedExecution:true,actionExecutionSupported:true})
    const nativeBinding = {projectId,role:'producer',parentRunId:threadId,runId:'agent1',skill:'interview',
      invocationId:nativeInvocationId('qoder',threadId,'agent1')}
    return {threadId,claim:()=>api.claimReviewAction({receiptId,nativeBinding}),
      settle:state=>api.settleReviewAction({receiptId,nativeBinding:{...nativeBinding,finished:true},state})}
  }
  const first = session(), second = session()
  const claim = await first.claim()
  assert.deepEqual(await session(first.threadId).claim(),claim)
  await t.test('another session cannot replay a running attempt', async () => {
    await assert.rejects(second.claim(),/another Bundle invocation/)
  })
  await t.test('another session cannot settle the attempt', async () => {
    await assert.rejects(second.settle('completed'),/its Bundle invocation/)
  })
  await t.test('a legacy claim retains the original owner across restart', async () => {
    const file = join(stateRoot,projectId,'reviews-managed.json')
    const saved = JSON.parse(await readFile(file,'utf8'))
    delete saved.claims[receiptId].invocationId
    await writeFile(file,JSON.stringify(saved))
    assert.deepEqual(await session(first.threadId).claim(),claim)
    await assert.rejects(second.claim(),/another Bundle invocation/)
    await assert.rejects(second.settle('completed'),/its Bundle invocation/)
  })
  assert.equal((await first.settle('failed')).state,'failed')
  const retry = await second.claim()
  assert.notEqual(retry.attemptId,claim.attemptId)
  assert.deepEqual(await session(second.threadId).claim(),retry)
  await assert.rejects(first.settle('completed'),/its Bundle invocation/)
  assert.equal((await second.settle('completed')).state,'completed')
  assert.equal((await second.settle('completed')).state,'completed')
})
