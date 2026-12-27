import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {resolveCodexMainTranscript, resolveNativeRun} from '../src/native-run-resolution.mjs'

test('main transcript discovery verifies exact UUID/cwd and rejects ambiguity and children',async()=>{
 const root=await mkdtemp(join(tmpdir(),'main-transcript-test-'))
 const id='00000000-0000-4000-8000-000000000077'
 const path=join(root,`rollout-${id}.jsonl`)
 const options={threadId:id,nativeCwd:root,sessionsRoot:root}
 const header={type:'session_meta',payload:{id,cwd:root}}
 try {
  assert.equal(await resolveCodexMainTranscript(options),undefined)
  await writeFile(path,JSON.stringify(header)+'\n')
  assert.equal(await resolveCodexMainTranscript(options),path)
  await assert.rejects(resolveCodexMainTranscript({...options,nativeCwd:tmpdir()}),/cwd mismatch/)
  await writeFile(join(root,`duplicate-${id}.jsonl`),JSON.stringify(header)+'\n')
  await assert.rejects(resolveCodexMainTranscript(options),/ambiguous/)
  assert.equal(await resolveCodexMainTranscript({...options,transcriptPath:path}),path)
  header.payload.source={subagent:{thread_spawn:{parent_thread_id:id}}}
  await writeFile(path,JSON.stringify(header)+'\n')
  await assert.rejects(resolveCodexMainTranscript({...options,transcriptPath:path}),/child session/)
  header.payload.source={subagent:'review'}
  await writeFile(path,JSON.stringify(header)+'\n')
  await assert.rejects(resolveCodexMainTranscript({...options,transcriptPath:path}),/child session/)
  await writeFile(path,'secret invalid json\n')
  await assert.rejects(resolveCodexMainTranscript({...options,transcriptPath:path}),error=>!error.message.includes('secret'))
 } finally { await rm(root,{recursive:true,force:true}) }
})

test('serve may defer only unavailable exact transcript evidence; default validation and identity stay strict', async()=>{
 const root=await mkdtemp(join(tmpdir(),'main-transcript-pending-'))
 const id='00000000-0000-4000-8000-000000000077',path=join(root,'exact.jsonl')
 const options={threadId:id,nativeCwd:root,sessionsRoot:root,transcriptPath:path}
 try {
  await assert.rejects(resolveCodexMainTranscript(options),{code:'ENOENT'})
  assert.equal(await resolveCodexMainTranscript({...options,deferIncomplete:true}),path)
  await writeFile(path,'{"type":"session_meta"')
  await assert.rejects(resolveCodexMainTranscript(options),/incomplete/)
  assert.equal(await resolveCodexMainTranscript({...options,deferIncomplete:true}),path)
  await writeFile(path,' '.repeat(1024*1024))
  await assert.rejects(resolveCodexMainTranscript({...options,deferIncomplete:true}),/exceeds limit/)
  await writeFile(path,'secret invalid JSON\n')
  await assert.rejects(resolveCodexMainTranscript({...options,deferIncomplete:true}),error=>!error.message.includes('secret'))
  await writeFile(path,JSON.stringify({type:'session_meta',payload:{id:'wrong',cwd:root}})+'\n')
  await assert.rejects(resolveCodexMainTranscript({...options,deferIncomplete:true}),/UUID/)
  await writeFile(path,JSON.stringify({type:'session_meta',payload:{id,cwd:tmpdir()}})+'\n')
  await assert.rejects(resolveCodexMainTranscript({...options,deferIncomplete:true}),/cwd/)
  await writeFile(path,JSON.stringify({type:'session_meta',payload:{id,cwd:root,source:{subagent:'child'}}})+'\n')
  await assert.rejects(resolveCodexMainTranscript({...options,deferIncomplete:true}),/child/)
  await assert.rejects(resolveCodexMainTranscript({...options,transcriptPath:root,deferIncomplete:true}),/regular file/)
  if(process.platform!=='win32'){
   const linked=join(root,'symlink.jsonl');await symlink(path,linked)
   await assert.rejects(resolveCodexMainTranscript({...options,transcriptPath:linked,deferIncomplete:true}),{code:'ELOOP'})
   await rm(linked)
  }
  await rm(path)
  assert.equal(await resolveCodexMainTranscript({threadId:id,nativeCwd:root,sessionsRoot:root,deferIncomplete:true}),undefined,'no discovery result is not an invented path')
 }finally{await rm(root,{recursive:true,force:true})}
})

test('actual CLI serve forwards exact missing and incomplete transcripts without starting a host', async()=>{
 const {registerHooks}=await import('node:module')
 const root=await mkdtemp(join(tmpdir(),'main-cli-pending-'))
 const id='00000000-0000-4000-8000-000000000077',path=join(root,'native.jsonl')
 const base=new URL('../src/',import.meta.url)
 const mockNames={
  'server.mjs':'export async function startCompanion(options){globalThis.__cx3StartOptions=options;return {url:"http://not-launched",connectionPath:"not-written",close:async()=>{}}}',
  'project.mjs':'export const openCompanionProject=()=>{throw new Error("not used")}',
  'project-commands.mjs':'export const runCompanionCommand=()=>{throw new Error("not used")}',
  'mcp.mjs':'export const startDesignMcp=()=>{throw new Error("not used")}',
  'model-response.mjs':'export const modelRequest=()=>{throw new Error("not used")}; export const modelResponse=modelRequest',
  // This test owns CLI argument forwarding and real transcript identity checks,
  // not database startup, worker signal ownership or media decoding. Those
  // dependency boundaries have their own integration/lifecycle tests.
  'knowledge.mjs':'export const companionKnowledgeRuntimeUrl=()=>new URL("file:///not-loaded-knowledge.mjs");export const loadCompanionKnowledgeRuntime=()=>{throw new Error("not used")}',
  'cli-lifecycle.mjs':'export const startStandaloneCompanion=({loadRuntime,start})=>start({loadRuntime})',
  'media-review-evidence.mjs':'export const inspectMediaEvidence=()=>{throw new Error("not used")}',
 }
 const replacements=new Map(Object.entries(mockNames).map(([name,source])=>[new URL(name,base).href,source]))
 replacements.set(new URL('../../core/lib/index.js',base).href,'export const validateSkillDesign=()=>{throw new Error("not used")};export const readRegularFileBounded=()=>{throw new Error("not used")}')
 const hook=registerHooks({
  // Resolve mocked dependencies before Node checks whether built lib files
  // exist; a source-only CLI boundary test must not depend on a stale build.
  resolve(specifier,context,next){const url=context.parentURL&&new URL(specifier,context.parentURL).href;return replacements.has(url)?{url,shortCircuit:true}:next(specifier,context)},
  load(url,context,next){return replacements.has(url)?{format:'module',source:replacements.get(url),shortCircuit:true}:next(url,context)},
 })
 const previousLog=console.log,previousArgs=process.argv
 const priorExecutor=process.env.CODEX_THREAD_ID
 const priorSignals=new Map(['SIGINT','SIGTERM'].map(name=>[name,new Set(process.listeners(name))]))
 try{
  console.log=()=>{}
  process.argv=[process.execPath,'test-entry','--help']
  const {main}=await import('../src/plugin-cli.mjs')
  process.argv=previousArgs
  process.env.CODEX_THREAD_ID=id
  const args=['serve','--project',root,'--host-cwd',root,'--transcript',path,'--state-root',join(root,'state')]
  await main(args)
  assert.equal(globalThis.__cx3StartOptions.threadId,id)
  assert.equal(globalThis.__cx3StartOptions.transcriptPath,path)
  await writeFile(path,'{"type":"session_meta"')
  await main(args)
  assert.equal(globalThis.__cx3StartOptions.transcriptPath,path)
  await writeFile(path,'secret invalid\n')
  globalThis.__cx3StartOptions=undefined
  await assert.rejects(main(args),/Invalid main transcript header/)
  assert.equal(globalThis.__cx3StartOptions,undefined,'invalid identity must never reach startup')
 }finally{
  if(priorExecutor===undefined)delete process.env.CODEX_THREAD_ID
  else process.env.CODEX_THREAD_ID=priorExecutor
  process.argv=previousArgs;console.log=previousLog;hook.deregister();delete globalThis.__cx3StartOptions
  for(const [name,previous]of priorSignals)for(const listener of process.listeners(name))if(!previous.has(listener))process.removeListener(name,listener)
  await rm(root,{recursive:true,force:true})
 }
})

test('exact Codex rollover names keep the first UUID as owner and reject ambiguity',async t=>{
 const root=await mkdtemp(join(tmpdir(),'codex-rollover-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const id='00000000-0000-4000-8000-000000000077'
 const extra='00000000-0000-4000-8000-000000000088'
 const opts={threadId:id,nativeCwd:root,sessionsRoot:root}
 const prefix=join(root,'rollout-2026-12-10T05-23-54-')
 const path=prefix+id+'_'+extra+'.jsonl'
 const header=(owner=id,source)=>JSON.stringify({type:'session_meta',payload:{id:owner,cwd:root,source}})+'\n'
 for(const pair of [extra+'_'+id,id+'_backup',id+'_'+extra+'_'+extra,id+'_'+extra+'.tmp']){
   await writeFile(prefix+pair+'.jsonl',header())
 }
 assert.equal(await resolveCodexMainTranscript(opts),undefined)
 await writeFile(path,header())
 assert.equal(await resolveCodexMainTranscript(opts),path)
 const child=()=>resolveNativeRun({runId:id},{host:'codex',threadId:extra,mainTranscriptPath:join(root,'parent.jsonl')})
 assert.equal((await child()).transcriptPath,path)
 await assert.rejects(resolveCodexMainTranscript({...opts,nativeCwd:tmpdir()}),/cwd mismatch/)
 await writeFile(path,header(extra))
 await assert.rejects(resolveCodexMainTranscript(opts),/UUID mismatch/)
 await writeFile(path,header(id,{subagent:'review'}))
 await assert.rejects(resolveCodexMainTranscript(opts),/child session/)
 await writeFile(path,header())
 const original=prefix+id+'.jsonl'
 await writeFile(original,header())
 await assert.rejects(child(),/ambiguous/)
 await assert.rejects(resolveCodexMainTranscript(opts),/ambiguous/)
 assert.equal(await resolveCodexMainTranscript({...opts,transcriptPath:path}),path)
 await rm(original)
 await writeFile(prefix+id+'_'+id+'.jsonl',header())
 await assert.rejects(resolveCodexMainTranscript(opts),/ambiguous/)
})
