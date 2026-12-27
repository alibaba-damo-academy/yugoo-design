import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,mkdir,writeFile,readFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { openRegularFile } from '../../core/lib/index.js'
import { inspectMediaEvidence,mediaStreams } from '../src/media-review-evidence.mjs'

const checkpoint='a'.repeat(40),projectId='project-test'
function chunk(type,body){
 const payload=Buffer.concat([Buffer.from(type),body]);let crc=0xffffffff
 for(const byte of payload){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
 const n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(body.length);c.writeUInt32BE((crc^0xffffffff)>>>0)
 return Buffer.concat([n,payload,c])
}
const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,255,0,0]))),chunk('IEND',Buffer.alloc(0))])
const probe='Input #0, mov:\n  Stream #0:0(und): Video: h264, yuv420p, 1920x1080 [SAR 1:1 DAR 16:9]\n  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo, fltp\nStream mapping:\n'
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'media-inspection-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const projectRoot=join(root,'project');await mkdir(projectRoot)
 const file=join(projectRoot,'source.mp4'),bytes=Buffer.from('test local decoder fixture')
 await writeFile(file,bytes)
 const oid=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
 let opens=0
 const project={project:{root:projectRoot,metadata:{id:projectId}},store:{head:async()=>checkpoint,isAncestor:async()=>true,
   blobInfoAt:async()=>({oid,size:bytes.length})},openMediaArtifact:async()=>{opens++;return openRegularFile(file)}}
 return {root,file,project,get opens(){return opens},stateRoot:join(root,'state'),request:{project:projectId,checkpoint,path:'assets/source.mp4'}}
}

test('metadata and absent decoder do not read media or mint inspection claims',async t=>{
 const f=await fixture(t)
 const metadata=await inspectMediaEvidence({...f,request:f.request})
 assert.equal(metadata.state,'metadata-only');assert.equal(f.opens,0)
 const unavailable=await inspectMediaEvidence({...f,request:{...f.request,frames:[{time:1}]}})
 assert.equal(unavailable.state,'unavailable');assert.equal(f.opens,0)
 assert.deepEqual(unavailable.coverage,{decodedFrames:0,inspectedFrames:0,audioDecoded:false,audioListened:false,humanAccepted:false,wholeSourceReviewed:false})
})

test('one failed frame remains local; successful evidence retains pins/PTS/crop and honest coverage',async t=>{
 const f=await fixture(t),commands=[]
 const run=async(_exe,args)=>{
  commands.push(args)
  if(args[0]==='-version')return {stdout:'ffmpeg fixture\n',stderr:''}
  if(args.includes('-t'))return {stdout:'',stderr:probe}
  const filter=args[args.indexOf('-vf')+1]
  if(filter.includes('999'))throw Error('No decoded frame at requested time')
  await writeFile(args.at(-1),png)
  return {stdout:'',stderr:'[showinfo] n:   0 pts: 24 pts_time:1.041667 fmt:yuv420p sar:1/1 s:1920x1080'}
 }
 const result=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,frames:[{time:1,crop:{x:10,y:20,width:100,height:80}},{time:999}]}})
 assert.equal(result.state,'partial');assert.equal(result.frames[0].actualPtsSeconds,1.041667)
 assert.deepEqual(result.frames[0].crop,{x:10,y:20,width:100,height:80})
 assert.equal(result.frames[1].status,'unavailable');assert.equal(result.coverage.decodedFrames,1)
 assert.equal(result.coverage.inspectedFrames,0);assert.equal(result.coverage.wholeSourceReviewed,false)
 assert.equal(result.source.checkpoint,checkpoint)
 assert.equal(result.source.sha256,createHash('sha256').update('test local decoder fixture').digest('hex'))
 for(const args of commands.slice(1)){
  assert.equal(args[args.indexOf('-protocol_whitelist')+1],'fd')
  assert.equal(args[args.indexOf('-i')+1],'fd:')
  assert.equal(args[args.indexOf('-fd')+1],'3')
 }
 assert.equal(JSON.parse(await readFile(result.receipt,'utf8')).coverage.inspectedFrames,0)
})

test('foreign pins, dirty source and project-internal derivative stores are rejected',async t=>{
 const f=await fixture(t),run=()=>assert.fail('Decoder must not run')
 await assert.rejects(inspectMediaEvidence({...f,request:{...f.request,project:'foreign'},decoder:'/native/ffmpeg',run}),/project pin/)
 await assert.rejects(inspectMediaEvidence({...f,request:{...f.request,frames:[{time:0}]},stateRoot:join(f.project.project.root,'cache'),decoder:'/native/ffmpeg',run}),/outside/)
 await writeFile(f.file,'new unrelated bytes')
 await assert.rejects(inspectMediaEvidence({...f,request:{...f.request,frames:[{time:0}]},decoder:'/native/ffmpeg',run}),/differs from the pinned/)
})

test('out-of-bounds crops are not silently accepted as clamped evidence',async t=>{
 const f=await fixture(t)
 const run=async(_exe,args)=>{
  if(args[0]==='-version')return {stdout:'fixture',stderr:''}
  if(args.includes('-t'))return {stdout:'',stderr:probe}
  await writeFile(args.at(-1),png)
  return {stdout:'',stderr:'n: 0 pts: 0 pts_time:0 fmt:yuv420p sar:1/1 s:100x100'}
 }
 const result=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,frames:[{time:0,crop:{x:99,y:0,width:10,height:10}}]}})
 assert.equal(result.frames[0].status,'unavailable');assert.match(result.frames[0].reason,/outside the source frame/)
 assert.equal(result.coverage.decodedFrames,0)
})

test('ambiguous streams require a constrained input index; SAR, seek and RGB24 are explicit',async t=>{
 const f=await fixture(t),argsSeen=[]
 const streams=probe.replace('Stream mapping:','  Stream #0:3(zho): Video: h264, yuv420p, 1920x1080 [SAR 2:1 DAR 32:9]\nStream mapping:')
 const run=async(_exe,args)=>{
  argsSeen.push(args)
  if(args[0]==='-version')return {stdout:'fixture',stderr:''}
  if(args.includes('-t'))return {stdout:'',stderr:streams}
  await writeFile(args.at(-1),png)
  return {stdout:'',stderr:'config in time_base: 1/24\nn: 0 pts: 1440 pts_time:60 fmt:yuv420p sar:2/1 s:1920x1080'}
 }
 const ambiguous=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,frames:[{time:60}]}})
 assert.equal(ambiguous.frames[0].status,'unavailable');assert.match(ambiguous.frames[0].reason,/ambiguous/)
 const selected=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,videoStream:3,frames:[{time:60}]}})
 const frame=selected.frames[0]
 assert.equal(frame.selectedStream.index,3);assert.equal(frame.selectedStream.language,'zho')
 assert.equal(frame.actualPtsSeconds,60);assert.equal(frame.pts,1440);assert.equal(frame.timeBase,'1/24')
 assert.equal(frame.sourceSampleAspectRatio,'2:1');assert.equal(frame.pixelFormat,'rgb24')
 const command=argsSeen.at(-1)
 assert.equal(command[command.indexOf('-map')+1],'0:3');assert.equal(command[command.indexOf('-ss')+1],'58')
 assert.ok(command.includes('-copyts'));assert.equal(command[command.indexOf('-pix_fmt')+1],'rgb24')
 assert.match(command[command.indexOf('-vf')+1],/dar.*setsar=1/)
})

test('a truncated PNG cannot become decoded evidence even with successful decoder exit',async t=>{
 const f=await fixture(t)
 const run=async(_exe,args)=>{
  if(args[0]==='-version')return {stdout:'fixture',stderr:''}
  if(args.includes('-t'))return {stdout:'',stderr:probe}
  await writeFile(args.at(-1),png.subarray(0,-12))
  return {stdout:'',stderr:'n: 0 pts: 0 pts_time:0 fmt:yuv420p sar:1/1 s:100x100'}
 }
 const result=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,frames:[{time:0}]}})
 assert.equal(result.frames[0].status,'unavailable');assert.match(result.frames[0].reason,/incomplete/)
})

test('unspecified SAR retains readable pixels with a geometry limitation, not a new gate',async t=>{
 const f=await fixture(t)
 const run=async(_exe,args)=>{
  if(args[0]==='-version')return {stdout:'fixture',stderr:''}
  if(args.includes('-t'))return {stdout:'',stderr:probe}
  await writeFile(args.at(-1),png)
  return {stdout:'',stderr:'n: 0 pts: 0 pts_time:0 fmt:yuv420p sar:0/1 s:1920x1080'}
 }
 const result=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,frames:[{time:0}]}})
 assert.equal(result.frames[0].status,'decoded-not-inspected');assert.equal(result.frames[0].sourceAspectRatioDeclared,false)
 assert.match(result.frames[0].transform,/geometry.*not certified/)
})

test('audio evidence retains exact selected track and decoded duration, never listening acceptance',async t=>{
 const f=await fixture(t)
 const run=async(_exe,args)=>{
  if(args[0]==='-version')return {stdout:'fixture',stderr:''}
  if(args.includes('-t'))return {stdout:'',stderr:probe}
  const pcm=Buffer.alloc(19200),wav=Buffer.alloc(44+pcm.length)
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(2,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(192000,28)
  wav.writeUInt16LE(4,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(pcm.length,40)
  await writeFile(args.at(-1),wav)
  return {stdout:'',stderr:'n:0 pts:48000 pts_time:1 rate:48000 nb_samples:4800'}
 }
 const result=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,audioStream:1,audio:{start:1,end:1.1}}})
 assert.equal(result.audio.selectedStream.index,1);assert.equal(result.audio.selectedStream.channels,2)
 assert.equal(result.audio.decodedSamples,4800);assert.equal(result.audio.decodedDurationSeconds,.1)
 assert.equal(result.audio.channels,2);assert.equal(result.audio.sampleRate,48000)
 assert.equal(result.audio.status,'decoded-not-listened');assert.equal(result.coverage.audioListened,false)
 const receipt=await import('node:fs/promises').then(m=>m.stat(result.receipt))
 assert.equal(receipt.mode&0o777,0o600)
})

test('a source mutation during decoding invalidates the whole inspection receipt',async t=>{
 const f=await fixture(t)
 const run=async(_exe,args)=>{
  if(args[0]==='-version')return {stdout:'fixture',stderr:''}
  if(args.includes('-t'))return {stdout:'',stderr:probe}
  await writeFile(args.at(-1),png)
  await writeFile(f.file,'changed source after decoder read')
  return {stdout:'',stderr:'n:0 pts:0 pts_time:0 fmt:yuv420p sar:1/1 s:100x100'}
 }
 const result=await inspectMediaEvidence({...f,decoder:'/native/ffmpeg',run,request:{...f.request,frames:[{time:0}]}})
 assert.equal(result.state,'invalidated');assert.match(result.reason,/changed/)
 assert.equal(result.coverage.decodedFrames,0);assert.equal(result.coverage.inspectedFrames,0)
 assert.equal(JSON.parse(await readFile(result.receipt,'utf8')).state,'invalidated')
})

test('opt-in native decoder transports a seekable fd, anamorphic video and explicit alternate audio',{
 skip:!process.env.YUGOO_TEST_MEDIA_DECODER&&'Set an existing absolute YUGOO_TEST_MEDIA_DECODER; this test never downloads software',
},async t=>{
 const f=await fixture(t),decoder=process.env.YUGOO_TEST_MEDIA_DECODER
 await rm(f.file)
 await promisify(execFile)(decoder,['-hide_banner','-nostdin','-f','lavfi','-i','color=c=red:size=32x16:rate=2',
  '-f','lavfi','-i','sine=frequency=440:duration=1','-f','lavfi','-i','sine=frequency=880:duration=1',
  '-map','0:v','-map','1:a','-map','2:a','-vf','setsar=2','-c:v','libx264','-c:a','aac','-metadata:s:a:0','language=eng','-metadata:s:a:1','language=zho','-t','1','-n',f.file],{maxBuffer:1024*1024})
 const bytes=await readFile(f.file),oid=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
 f.project.store.blobInfoAt=async()=>({oid,size:bytes.length})
 const result=await inspectMediaEvidence({...f,decoder,signal:AbortSignal.timeout(30000),request:{...f.request,frames:[{time:.5}],audioStream:2,audio:{start:.1,end:.6}}})
 assert.equal(result.state,'decoded-not-reviewed',JSON.stringify(result))
 assert.equal(result.frames[0].sourceSampleAspectRatio,'2:1')
 assert.equal(result.frames[0].width/result.frames[0].height,4)
 assert.equal(result.frames[0].actualPtsSeconds,.5)
 assert.equal(result.audio.selectedStream.language,'zho')
 assert.equal(result.audio.selectedStream.index,2)
 assert.equal(result.audio.decodedDurationSeconds,.5)
 assert.equal(result.coverage.inspectedFrames,0);assert.equal(result.coverage.audioListened,false)
})
