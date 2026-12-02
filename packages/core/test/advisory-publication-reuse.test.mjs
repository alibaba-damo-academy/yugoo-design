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
 const journal={snapshot:{latestDesignChange:change,design:{facts:{}},reviewCompletions:[completion]}}
 const scheduler=new DshAdvisoryScheduler({design:{kitForAgent:()=>kit,readReviewPolicy:async()=>policy,
  readDesignJournal:async()=>journal,projectForAgent:async()=>({projectId:'project'}),
  reviewPublicationUnchanged:async(_agent,target)=>{checks++;assert.equal(target.reviewIdentity,reviewIdentity);return same}},
  subagents:{},warn:assert.fail},{profiles:[profile]})
 scheduler.knowledgeWarmups=new Map();scheduler.knowledgeWarmups.get=()=>{throw Error('dispatch preparation reached')}
 const run=(attempt,publication=journal)=>scheduler.runProfile(agent,profile,7,new AbortController().signal,assert.fail,attempt,assert.fail,publication)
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
  reviewPublicationUnchanged:async(_agent,target)=>{proven=target.completion;return true}}
 const statuses=await DesignService.prototype.reviewStatuses.call(owner,agent)
 assert.equal(reads,1);assert.equal(proven,completion)
 assert.equal(statuses[0].completedAt.commit,proven.commit)
 assert.equal(statuses[0].review,'completed')
})
