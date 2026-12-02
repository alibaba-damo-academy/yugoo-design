import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { mediaInspectionRequest, MEDIA_REVIEW_GUIDANCE } from '../src/media-review-evidence.ts'
import { digestRegularFile,fingerprintRegularFile } from '../src/worktree-file-digest.ts'
import { DesignFilesStore } from '../src/design-files.ts'
import { projectWorktreeDesign } from '../src/panel-worktree.ts'
import { projectCommittedDesignEvidence } from '../src/design-evidence-fingerprint.ts'
import { GitVersioning,GitBlobSizeLimitError } from '../src/git.ts'

const pin = { project:'project',checkpoint:'a'.repeat(40),path:'assets/参考.mp4' }
test('bounded explicit selectors reject unpinned, unsafe or unbounded requests',()=>{
  assert.deepEqual(mediaInspectionRequest({...pin,frames:[{time:1,crop:{x:0,y:2,width:100,height:80}}],audio:{start:1,end:3}}).audio,{start:1,end:3})
  for(const x of [{...pin,checkpoint:'HEAD'},{...pin,path:'../secret'},{...pin,path:'https://host/file'},
    {...pin,path:'/absolute/file'},{...pin,frames:Array(9).fill({time:1})},{...pin,frames:[{time:NaN}]},
    {...pin,audio:{start:0,end:31}},{...pin,frames:[{time:1,crop:{x:-1,y:0,width:1,height:1}}]}, {...pin,command:'anything'}])assert.throws(()=>mediaInspectionRequest(x))
  assert.match(MEDIA_REVIEW_GUIDANCE,/Sparse frames/)
  assert.match(MEDIA_REVIEW_GUIDANCE,/not independent KAG sources/)
})

test('streamed private proof identifies bytes without widening public digests',async()=>{
  const root=await mkdtemp(join(tmpdir(),'media-digest-'))
  try{
    await mkdir(join(root,'assets'));const path=join(root,pin.path),body=Buffer.from('exact\0media bytes')
    await writeFile(path,body)
    const digest=await fingerprintRegularFile(path)
    assert.equal(digest.gitBlobSha1,createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex'))
    const git={objectFormat:async()=>'sha1'}
    const store=new DesignFilesStore({digestFile:digestRegularFile,fingerprintFile:fingerprintRegularFile},git,root)
    const publicDigest=await store.digestWorktreeFile(pin.path)
    assert.deepEqual(Object.keys(publicDigest).sort(),['bytes','sha256'])
    assert.deepEqual(await store.evidenceIdentityForDigest(pin.path,publicDigest),{algorithm:'git-sha1',digest:digest.gitBlobSha1})
    await writeFile(path,'dirty bytes')
    const dirty=await store.digestWorktreeFile(pin.path)
    assert.notEqual((await store.evidenceIdentityForDigest(pin.path,dirty)).digest,digest.gitBlobSha1)
    const cold=new DesignFilesStore({digestFile:digestRegularFile,fingerprintFile:fingerprintRegularFile},git,root)
    await assert.rejects(cold.evidenceIdentityForDigest(pin.path,publicDigest),/changed while verifying/)
    await rm(path);await symlink('/etc/hosts',path)
    await assert.rejects(new DesignFilesStore({digestFile:digestRegularFile,fingerprintFile:fingerprintRegularFile},git,root).digestWorktreeFile(pin.path),/symbolic link/)
  }finally{await rm(root,{recursive:true,force:true})}
})

test('committed large metadata matches clean live identity; dirty or missing media cannot become current',async()=>{
 const size=70*1024*1024,oid='c'.repeat(40),paths=['example/example.json','example/large.mp4']
 const published={listPathsAt:async()=>paths,blobInfoAt:async(_c,p)=>({oid:p.endsWith('.json')?'d'.repeat(40):oid,size:p.endsWith('.json')?2:size}),
  readTextAt:async()=>'{}',readBytesAt:()=>assert.fail('large immutable bytes must not be allocated')}
 const committed=await projectCommittedDesignEvidence(published,pin.checkpoint)
 let liveOid=oid,missing=false
 const live={listWorktreeFiles:async()=>(missing?paths.slice(0,1):paths).map(path=>({path,size:path.endsWith('.json')?2:size,mtimeMs:0,ctimeMs:0,ino:0})),
  readWorktreeText:async()=>'{}',readWorktreeBytes:()=>assert.fail('large live body must stream'),digestWorktreeFile:async()=>({bytes:size,sha256:'b'.repeat(64)}),
  evidenceIdentityForDigest:async()=>({algorithm:'git-sha1',digest:liveOid})}
 assert.equal((await projectWorktreeDesign(live,{},[],pin.checkpoint)).evidenceRevision,committed)
 liveOid='e'.repeat(40)
 assert.notEqual((await projectWorktreeDesign(live,{},[],pin.checkpoint)).evidenceRevision,committed)
 missing=true
 assert.notEqual((await projectWorktreeDesign(live,{},[],pin.checkpoint)).evidenceRevision,committed)
 assert.equal(await projectCommittedDesignEvidence(published,pin.checkpoint),committed,'historical pin unaffected by live changes')
})

test('small committed evidence retains the preexisting exact fingerprint',async()=>{
 const body=Buffer.from('ordinary text'),paths=['example/example.json','example/参考.txt']
 const pinned={listPathsAt:async()=>paths,blobInfoAt:async(_c,p)=>({oid:'a'.repeat(40),size:p.endsWith('.json')?2:body.length}),readTextAt:async()=>'{}',readBytesAt:async()=>body}
 const live={listWorktreeFiles:async()=>paths.map(path=>({path,size:body.length,mtimeMs:0,ctimeMs:0,ino:0})),readWorktreeText:async()=>'{}',readWorktreeBytes:async()=>body}
 assert.equal(await projectCommittedDesignEvidence(pinned,pin.checkpoint),(await projectWorktreeDesign(live,{},[],pin.checkpoint)).evidenceRevision)
})

test('native metadata uses entry/header only and body caps remain enforced',async()=>{
 const ops=[]
 const spawn=()=>assert.fail('native metadata must not spawn Git')
 spawn.native=async({operation})=>{ops.push(operation.kind);return {value:operation.kind==='entry'?{commitFound:true,entry:{mode:0o100644,oid:'b'.repeat(40)}}:{found:true,kind:'blob',size:80*1024*1024}}}
 const git=new GitVersioning(spawn,'/test/project',undefined,false,'native')
 assert.equal((await git.blobInfoAt(pin.checkpoint,'movie.mp4')).size,80*1024*1024)
 assert.deepEqual(ops,['entry','blob-header'])
 await assert.rejects(git.readBytesAt(pin.checkpoint,'movie.mp4',undefined,64*1024*1024),GitBlobSizeLimitError)
 assert.equal(ops.includes('blob'),false)
})

test('large immutable streaming fingerprints preserve the existing live evidence algorithm',async()=>{
  const files=[{path:'example/example.json',size:2},{path:'example/large.mp4',size:70*1024*1024}].map(f=>({...f,mtimeMs:0,ctimeMs:0,ino:0}))
  const digest={bytes:70*1024*1024,sha256:'b'.repeat(64)}
  const base={listWorktreeFiles:async()=>files,readWorktreeText:async()=>'{}',readWorktreeBytes:async()=>{throw Error('large body must not be allocated')}}
  const live=await projectWorktreeDesign({...base,digestWorktreeFile:async()=>digest},{},[],'a'.repeat(40))
  const immutable=await projectWorktreeDesign({...base,digestWorktreeFile:async()=>({...digest,gitBlobSha1:'c'.repeat(40)})},{},[],'a'.repeat(40))
  assert.equal(live.evidenceRevision,immutable.evidenceRevision)
  await assert.rejects(projectWorktreeDesign(base,{},[],'a'.repeat(40)),/streaming fingerprint required/)
})
