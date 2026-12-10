import test from 'node:test'
import assert from 'node:assert/strict'
import { isCompleteNativeReviewRequest } from '../src/native-review-evidence.mjs'
const evidenceReuse={projectId:'p',checkpoint:'current',stats:{hits:2,invalid:0,unselected:0},reads:[
 {path:'design_files/a/a.json',oid:'blob',offset:2,length:4,offsetUnit:'utf16-code-units',totalCharacters:9,content:'原文😀',sourceCheckpoint:'prior'},
 {path:'design_files/b/b.json',oid:'other-blob',offset:0,length:4,offsetUnit:'utf16-code-units',totalCharacters:4,content:'text',sourceCheckpoint:'prior'},
]}
const full=()=>({prompt:'Complete method',schema:{type:'object'},input:{pins:[{source:'design',revision:'current'}]},evidenceReuse:structuredClone(evidenceReuse)})
test('structured native consumption requires the exact supplied originals and pins',()=>{
 const expected={evidenceReuse};assert.equal(isCompleteNativeReviewRequest(full(),expected),true)
 for(const mutate of [r=>delete r.evidenceReuse,r=>delete r.evidenceReuse.reads,r=>r.evidenceReuse.reads.pop(),
  r=>r.evidenceReuse.reads[1]=structuredClone(r.evidenceReuse.reads[0]),r=>r.evidenceReuse.reads[0].content='改文😀',
  r=>{r.evidenceReuse.reads[0].content='原文';r.evidenceReuse.reads[0].length=2},
  r=>r.evidenceReuse.reads[0].oid='other',r=>r.evidenceReuse.checkpoint='other']){
  const read=full();mutate(read);assert.equal(isCompleteNativeReviewRequest(read,expected),false)
 }
 assert.equal(isCompleteNativeReviewRequest({...full(),view:'status'},expected),false)
})
test('legacy inline and no-preload requests keep their existing complete-read check',()=>{
 const old=full();delete old.evidenceReuse
 assert.equal(isCompleteNativeReviewRequest(old),true)
 assert.equal(isCompleteNativeReviewRequest(old,{evidenceReuse:{stats:{hits:1}}}),true)
 assert.equal(isCompleteNativeReviewRequest({reviewId:'only-status'}),false)
})
