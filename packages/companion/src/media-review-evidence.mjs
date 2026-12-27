/** Optional native-Host decoder adapter. No model, network, Design write or GRA dispatch. */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { mediaInspectionRequest, MEDIA_REVIEW_GUIDANCE, resolveConfinedFilePath } from '../../core/lib/index.js'

const formats = { mp4:'mov', m4v:'mov', mov:'mov', webm:'matroska', mkv:'matroska', mp3:'mp3', wav:'wav', ogg:'ogg' }
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
/** Version-bound FFmpeg adapter metadata, not inferred from a filename. Unknown
 * or ambiguous streams remain unavailable; callers may select an exact index. */
export function mediaStreams(stderr) {
  const input=stderr.split(/\n(?:Stream mapping:|Output #)/)[0]
  return [...input.matchAll(/^\s*Stream #0:(\d+)(?:\[[^\]]*\])?(?:\(([^)]*)\))?:\s*(Video|Audio):\s*([^, ]+)([^\n]*)/gm)].map(m=>{
    const audio=/(\d+) Hz,\s*([^,]+)/.exec(m[5]),channels=audio?({mono:1,stereo:2})[audio[2]]:undefined
    return {index:Number(m[1]),kind:m[3].toLowerCase(),codec:m[4],language:m[2]??null,
      attachedPicture:/\(attached pic\)/.test(m[5]),
      ...(audio?{sampleRate:Number(audio[1]),channelLayout:audio[2],channels:channels??null}:{})}
  })
}
function selectStream(streams,kind,index) {
  const candidates=streams.filter(s=>s.kind===kind&&(index!==undefined?s.index===index:!s.attachedPicture))
  return candidates.length===1?candidates[0]:{unavailable:`${kind} stream ${index===undefined?'is missing or ambiguous; supply its explicit input index':'index is unavailable or has another kind'}`,candidates:streams.filter(s=>s.kind===kind)}
}
function outside(root, target) { const p = relative(resolve(root), resolve(target)); return p === '..' || p.startsWith(`..${sep}`) || isAbsolute(p) }
async function physicalDestination(path) {
  let current=resolve(path);const suffix=[]
  for(;;){
    try{return join(await realpath(current),...suffix)}
    catch(error){if(error.code!=='ENOENT')throw error;suffix.unshift(basename(current));current=dirname(current)}
  }
}

/** Only fixed argv constructed here can reach the explicitly selected decoder.
 * fd is seekable and the input protocol whitelist excludes network/filesystem
 * references inside containers. There is no path/pipe/file protocol fallback. */
export async function runMediaDecoder(executable, argv, descriptor, signal) {
  if (!isAbsolute(executable)) throw Error('Select an absolute native decoder executable; no download or PATH fallback is performed')
  signal?.throwIfAborted()
  return new Promise((resolveResult, reject) => {
    const child = spawn(executable, argv, { shell:false, stdio:['ignore','pipe','pipe',descriptor], signal, killSignal:'SIGTERM' })
    let out = '', error = '', overflow = false
    const collect = (kind, bytes) => {
      if (Buffer.byteLength(out) + Buffer.byteLength(error) + bytes.length > 128 * 1024) {
        overflow = true; child.kill('SIGTERM'); return
      }
      if (kind === 'out') out += bytes.toString('utf8'); else error += bytes.toString('utf8')
    }
    child.stdout.on('data', bytes => collect('out', bytes)); child.stderr.on('data', bytes => collect('error', bytes))
    let failure
    child.once('error', value => { failure = value })
    child.once('close', code => {
      if (failure) reject(failure)
      else if (overflow) reject(Error('Decoder diagnostic output exceeded128KiB; owned decoder was stopped'))
      else if (code !== 0) reject(Error(`Native decoder exited${code}: ${error.slice(-3000)}`))
      else resolveResult({ stdout:out, stderr:error })
    })
  })
}

async function derivative(path, kind) {
  const s = await stat(path), cap = 8 * 1024 * 1024
  if (!s.isFile() || !s.size || s.size > cap) throw Error('Decoded derivative missing, empty or outside the bounded evidence budget')
  const bytes = await readFile(path)
  if (kind === 'image') {
    if (!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || bytes.toString('ascii',12,16) !== 'IHDR') throw Error('Decoder did not produce PNG evidence')
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
    if (!width || !height || width > 1280 || height > 1280) throw Error('Decoded image dimensions exceed evidence budget')
    if (bytes[24]!==8 || bytes[25]!==2 || !bytes.subarray(-12).equals(Buffer.from([0,0,0,0,73,69,78,68,174,66,96,130]))) throw Error('Decoded PNG is incomplete or not RGB24')
    return { path, mimeType:'image/png', bytes:bytes.length, sha256:sha256(bytes), width, height, pixelFormat:'rgb24',pixelAspectRatio:'1:1' }
  }
  if (bytes.toString('ascii',0,4) !== 'RIFF' || bytes.toString('ascii',8,12) !== 'WAVE') throw Error('Decoder did not produce WAV evidence')
  let format, dataBytes
  for (let at=12;at+8<=bytes.length;) {
    const size=bytes.readUInt32LE(at+4),end=at+8+size
    if (end>bytes.length) throw Error('Decoded WAV chunk is incomplete')
    const kind=bytes.toString('ascii',at,at+4)
    if(kind==='fmt '&&size>=16)format={codec:bytes.readUInt16LE(at+8),channels:bytes.readUInt16LE(at+10),rate:bytes.readUInt32LE(at+12),align:bytes.readUInt16LE(at+20),bits:bytes.readUInt16LE(at+22),
      ...(size>=40?{subformat:bytes.readUInt16LE(at+32)}:{})}
    if(kind==='data')dataBytes=size
    at=end+(size%2)
  }
  if(!format || !(format.codec===1||format.codec===65534&&format.subformat===1) || format.channels<1 || format.channels>32 || !format.rate || format.rate>384000 || format.align!==format.channels*2 || format.bits!==16 || !dataBytes || dataBytes%format.align)throw Error('Decoded WAV is not complete supported PCM16')
  return { path, mimeType:'audio/wav', bytes:bytes.length, sha256:sha256(bytes),channels:format.channels,sampleRate:format.rate,
    decodedSamples:dataBytes/format.align, decodedDurationSeconds:dataBytes/(format.align*format.rate),
    transform:'PCM signed16-bit at source rate and channel count; derived listening excerpt, not byte-identical encoded audio or mastering approval' }
}

export async function inspectMediaEvidence({ project, request: raw, stateRoot, decoder, run = runMediaDecoder, signal }) {
  const request = mediaInspectionRequest(raw)
  const id = project.project.metadata.id
  if (request.project !== id) throw Error('Media project pin does not match the selected project')
  if (!await project.store.isAncestor(request.checkpoint, await project.store.head())) throw Error('Media checkpoint is outside this project history')
  const info = await project.store.blobInfoAt(request.checkpoint, request.path)
  if (!info) throw Error('Pinned media source is unavailable')
  const result = { schemaVersion:1, project:id, source:{ checkpoint:request.checkpoint, path:request.path, oid:info.oid, byteLength:info.size },
    state:'metadata-only', frames:[], audio:null,
    coverage:{ decodedFrames:0, inspectedFrames:0, audioDecoded:false, audioListened:false, humanAccepted:false, wholeSourceReviewed:false },
    method:MEDIA_REVIEW_GUIDANCE }
  if (!request.frames && !request.audio) return result
  if (!decoder) return { ...result, state:'unavailable', reason:'No native decoder selected. Source metadata is not content inspection; use an existing native tool or supply an absolute --media-decoder.' }
  const format = formats[request.path.split('.').pop()?.toLowerCase()]
  if (!format) return { ...result, state:'unavailable', reason:'This adapter supports local MOV/MP4, Matroska/WebM, MP3, WAV and Ogg. No alternate parser or permission fallback is attempted.' }
  const storage=await physicalDestination(stateRoot)
  if (!outside(await realpath(project.project.root), storage)) throw Error('Derived inspection storage must be outside the Design Project')
  const file = await project.openMediaArtifact(request.path, signal)
  if (!file) throw Error('Pinned media bytes are not available in this native workspace')
  try {
    // The open descriptor remains owned until all decoding ends. A matching
    // filename/mtime or a saved receipt never substitutes for full byte identity.
    const hash = createHash('sha256'), git = createHash(info.oid.length === 40 ? 'sha1' : 'sha256').update(`blob ${file.size}\0`)
    for await (const bytes of file.chunks()) { hash.update(bytes); git.update(bytes) }
    if (file.size !== info.size || git.digest('hex') !== info.oid) throw Error('Current media differs from the pinned source; no live substitution is permitted')
    result.source.sha256 = hash.digest('hex')
    const decode = async argv => {
      await file.verify()
      const fresh = await project.openMediaArtifact(request.path, signal)
      if (!fresh) throw Error('Pinned source became unavailable')
      try {
        if (fresh.version !== file.version) throw Error('Pinned source changed before decoding')
        const value = await fresh.withDescriptor(descriptor=>run(decoder,argv,descriptor,signal))
        await fresh.verify(); await file.verify()
        return value
      } finally { await fresh.close() }
    }
    const parent = join(storage,id,'media-evidence')
    await resolveConfinedFilePath(storage,`${id}/media-evidence/placeholder`)
    await mkdir(parent,{recursive:true,mode:0o700})
    await resolveConfinedFilePath(storage,`${id}/media-evidence/placeholder`)
    const directory = await mkdtemp(join(parent,'inspection-'))
    result.receipt=join(directory,'evidence.json')
    result.retention={owner:'calling native Host/task',directory,cleanup:'After all review consumers have retained the needed evidence, remove only this owned inspection directory. Referenced evidence must be retained. No automatic cross-task deletion.'}
    const version = await decode(['-version'])
    result.decoder = { executable:decoder, version:version.stdout.split('\n')[0], transport:'seekable fd:3; input protocol whitelist=fd; no file/network fallback' }
    const input = (seek=0) => ['-hide_banner','-nostdin','-threads','1','-filter_threads','1','-max_alloc','67108864','-copyts',
      ...(seek>0?['-seek_timestamp','1','-ss',String(seek)]:[]),'-protocol_whitelist','fd','-f',format,'-fd','3','-i','fd:']
    const probe=await decode([...input(),'-map','0:v?','-map','0:a?','-t','0','-c','copy','-f','null','pipe:1'])
    const streams=mediaStreams(probe.stderr)
    if(streams.length>64)throw Error('Input stream inventory exceeds64 entries')
    result.source.streams=streams
    const video=selectStream(streams,'video',request.videoStream),audio=selectStream(streams,'audio',request.audioStream)
    for (const [index, frame] of (request.frames ?? []).entries()) {
      const path = join(directory,`frame-${index}.png`)
      try {
        if(video.unavailable)throw Error(`${video.unavailable}; available=${JSON.stringify(video.candidates)}`)
        await file.verify()
        const crop = frame.crop ? `crop=${frame.crop.width}:${frame.crop.height}:${frame.crop.x}:${frame.crop.y}:exact=1,` : ''
        const aspect='if(gt(sar,0),dar,iw/ih)'
        const filter = `select=gte(t\\,${frame.time}),showinfo,${crop}scale=w='min(1280,1280*${aspect})':h='min(1280,1280/${aspect})',setsar=1`
        const output = await decode([...input(Math.max(0,frame.time-2)),'-map',`0:${video.index}`,'-vf',filter,'-frames:v','1','-c:v','png','-pix_fmt','rgb24','-threads','1',
          '-map_metadata','-1','-fs',String(8*1024*1024),'-f','image2','-n',path])
        await file.verify()
        const match = /\bn:\s*0\b[^\n]*\bpts_time:\s*(-?[0-9.eE+-]+)/.exec(output.stderr)
        const clock=/config in time_base:\s*(\d+)\/(\d+)/.exec(output.stderr)
        const raw=/\bn:\s*0\b[^\n]*\bpts:\s*(-?\d+)/.exec(output.stderr)
        const pts = clock&&raw ? Number(raw[1])*Number(clock[1])/Number(clock[2]) : match ? Number(match[1]) : NaN
        if (!Number.isFinite(pts) || pts < frame.time - 0.000001) throw Error('Actual decoded frame PTS could not be verified')
        const dimensions = /\bn:\s*0\b[^\n]*\bs:(\d+)x(\d+)/.exec(output.stderr)
        if (!dimensions) throw Error('Actual source dimensions could not be verified')
        const sourceWidth=Number(dimensions[1]),sourceHeight=Number(dimensions[2])
        const sar=/\bn:\s*0\b[^\n]*\bsar:(\d+)\/(\d+)/.exec(output.stderr)
        const declaredAspect=!!sar&&Number(sar[1])>0&&Number(sar[2])>0
        if (frame.crop && (frame.crop.x+frame.crop.width>sourceWidth || frame.crop.y+frame.crop.height>sourceHeight)) throw Error('Requested crop is outside the source frame; no clamped crop is accepted')
        result.frames.push({ requestedTime:frame.time, actualPtsSeconds:pts, crop:frame.crop ?? null,
          ...(clock&&raw ? { pts:Number(raw[1]),timeBase:`${clock[1]}/${clock[2]}` } : { clockPrecision:'decoder pts_time text; exact rational timebase unavailable' }),
          sourceWidth,sourceHeight,
          selectedStream:video,sourceSampleAspectRatio:sar?`${sar[1]}:${sar[2]}`:null,sourceAspectRatioDeclared:declaredAspect,
          sourcePixelFormat:/\bn:\s*0\b[^\n]*\bfmt:([a-zA-Z0-9_]+)/.exec(output.stderr)?.[1]??null,
          transform:declaredAspect?'Source-pixel crop, DAR-preserving resize, square pixels, RGB24; alpha/HDR mastering fidelity not certified'
            :'Source SAR unspecified: raw-pixel aspect presentation, square pixels and RGB24; geometry/alpha/HDR fidelity not certified',
          status:'decoded-not-inspected', ...await derivative(path,'image') })
        result.coverage.decodedFrames++
      } catch (error) {
        if (signal?.aborted) throw error
        result.frames.push({ requestedTime:frame.time, status:'unavailable', reason:String(error.message ?? error) })
      }
    }
    if (request.audio) {
      const path = join(directory,'audio.wav')
      try {
        if(audio.unavailable)throw Error(`${audio.unavailable}; available=${JSON.stringify(audio.candidates)}`)
        const { start,end } = request.audio
        await file.verify()
        const output = await decode([...input(Math.max(0,start-2)),'-map',`0:${audio.index}`,'-af',`atrim=start=${start}:end=${end},ashowinfo,asetpts=PTS-STARTPTS`,
          '-c:a','pcm_s16le','-map_metadata','-1','-fs',String(8*1024*1024),'-f','wav','-n',path])
        await file.verify()
        const match = /\bn:\s*0\b[^\n]*\bpts_time:\s*(-?[0-9.eE+-]+)/.exec(output.stderr)
        const firstPts = match ? Number(match[1]) : NaN
        if (!Number.isFinite(firstPts)) throw Error('Actual decoded audio start PTS could not be verified')
        if(firstPts<start-0.000001||firstPts>=end)throw Error('Decoded audio PTS is outside the requested interval')
        const decoded=await derivative(path,'audio')
        if(audio.sampleRate&&decoded.sampleRate!==audio.sampleRate||audio.channels&&decoded.channels!==audio.channels)throw Error('Decoded audio unexpectedly changed the selected source rate or channel count')
        const complete=firstPts+decoded.decodedDurationSeconds>=end-2/decoded.sampleRate
        result.audio = { selectedStream:audio,requestedInterval:request.audio, firstDecodedPtsSeconds:firstPts,
          decodedInterval:{start:firstPts,end:firstPts+decoded.decodedDurationSeconds},requestedIntervalComplete:complete,
          status:'decoded-not-listened',...decoded }
        result.coverage.audioDecoded = true
      } catch (error) {
        if (signal?.aborted) throw error
        result.audio = { requestedInterval:request.audio,status:'unavailable',reason:String(error.message ?? error) }
      }
    }
    await file.verify()
    result.state = result.frames.some(f => f.status === 'unavailable') || result.audio?.status === 'unavailable' || result.audio?.requestedIntervalComplete===false ? 'partial' : 'decoded-not-reviewed'
    await writeFile(result.receipt,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600})
    return result
  } catch(error) {
    if(!result.receipt)throw error
    result.state='invalidated'
    result.reason=String(error.message??error)
    result.frames=result.frames.map(frame=>({...frame,status:'invalidated'}))
    if(result.audio)result.audio={...result.audio,status:'invalidated'}
    result.coverage={decodedFrames:0,inspectedFrames:0,audioDecoded:false,audioListened:false,humanAccepted:false,wholeSourceReviewed:false}
    await writeFile(result.receipt,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600})
    return result
  } finally { await file.close() }
}
