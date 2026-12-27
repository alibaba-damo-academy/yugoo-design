/** Shared immutable/live evidence identity. Identity is not media inspection. */
import { createHash, type Hash } from 'node:crypto'

export const LARGE_ARTIFACT_IDENTITY_BYTES=64*1024*1024
export const MAX_EVIDENCE_BUNDLES=128,MAX_EVIDENCE_BUNDLE_BYTES=1024*1024,MAX_EVIDENCE_STATE_BYTES=64*1024*1024
export interface ArtifactEvidenceIdentity { readonly algorithm:'git-sha1'|'git-sha256';readonly digest:string }
export function appendArtifactEvidence(hash:Hash,path:string,digest:{bytes:number;sha256:string}|{bytes:number;identity:ArtifactEvidenceIdentity}):void {
  const value='identity' in digest?`${digest.identity.algorithm}:${digest.identity.digest}`:digest.sha256
  hash.update(path).update('\0').update(String(digest.bytes)).update('\0').update(value).update('\0')
}
export function gitArtifactEvidenceIdentity(oid:string):ArtifactEvidenceIdentity {
  if(!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(oid))throw new Error('Invalid immutable artifact object identity')
  return {algorithm:oid.length===40?'git-sha1':'git-sha256',digest:oid}
}

/** Same canonical/attachment/evidence rules as the live Panel projection, with
 * bounded small-body reads and tagged metadata identity for large artifacts.
 * No fake content SHA256, live substitution, omitted source or second fence. */
export async function projectCommittedDesignEvidence(store:{
  listPathsAt(commit:string,signal?:AbortSignal):Promise<readonly string[]>
  blobInfoAt(commit:string,path:string,signal?:AbortSignal):Promise<{oid:string;size:number}|undefined>
  readTextAt(commit:string,path:string,signal?:AbortSignal):Promise<string|undefined>
  readBytesAt(commit:string,path:string,signal?:AbortSignal,maxBytes?:number):Promise<Uint8Array|undefined>
},checkpoint:string,signal?:AbortSignal):Promise<string> {
  const paths=[...await store.listPathsAt(checkpoint,signal)].sort()
  const canonical=paths.filter(path=>{const p=path.split('/');return p.length===2&&p[1]===`${p[0]}.json`})
  if(canonical.length>MAX_EVIDENCE_BUNDLES)throw new Error('design panel: worktree exceeds 128 Bundle states')
  const hash=createHash('sha256'),isEvidence=(path:string)=>path!=='_experiences'&&!path.startsWith('_experiences/')
  let stateBytes=0
  for(const path of canonical){
    signal?.throwIfAborted()
    const info=await store.blobInfoAt(checkpoint,path,signal)
    if(!info||info.size>MAX_EVIDENCE_BUNDLE_BYTES)throw new Error(`design panel: state too large or unavailable: ${path}`)
    const text=await store.readTextAt(checkpoint,path,signal)
    if(text===undefined)throw new Error(`Committed Design state unavailable: ${path}`)
    stateBytes+=Buffer.byteLength(text)
    if(stateBytes>MAX_EVIDENCE_STATE_BYTES)throw new Error('design panel: worktree Bundle states exceed 67108864 bytes')
    const state:unknown=JSON.parse(text)
    if(!state||typeof state!=='object'||Array.isArray(state))throw new Error(`Invalid committed Design state: ${path}`)
    if(isEvidence(path))hash.update(path).update('\0').update(text).update('\0')
  }
  const canonicalSet=new Set(canonical)
  for(const path of paths){
    signal?.throwIfAborted()
    if(canonicalSet.has(path)||!isEvidence(path))continue
    if(path.includes('/attachments/')){hash.update(path).update('\0');continue}
    const info=await store.blobInfoAt(checkpoint,path,signal)
    if(!info)throw new Error(`Committed artifact identity unavailable: ${path}`)
    if(info.size>LARGE_ARTIFACT_IDENTITY_BYTES){
      appendArtifactEvidence(hash,path,{bytes:info.size,identity:gitArtifactEvidenceIdentity(info.oid)})
    }else{
      const bytes=await store.readBytesAt(checkpoint,path,signal,LARGE_ARTIFACT_IDENTITY_BYTES)
      if(bytes===undefined)throw new Error(`Committed artifact unavailable: ${path}`)
      appendArtifactEvidence(hash,path,{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})
    }
  }
  return `worktree:${hash.digest('hex')}`
}
