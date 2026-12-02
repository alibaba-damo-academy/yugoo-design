import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeReviewEvidenceReceipt } from '../src/native-review-evidence.mjs'

const checkpoint = 'a'.repeat(40), oid = 'b'.repeat(40)
const expected = { projectId:'project', checkpoint, connection:'/exact/private.json' }
const args = { action:'read', project:'project', checkpoint, connection:expected.connection, path:'design_files/source.txt', offset:1 }
const result = () => ({content:[{type:'text',text:JSON.stringify({action:'read',project:'project',checkpoint,path:args.path,
  found:true,oid,kind:'text',text:'😀x',page:{offset:1,totalCharacters:4,offsetUnit:'utf16-code-units',complete:true}})}]})

test('only exact successful native read pages mint source receipts with their real paging unit', () => {
  assert.deepEqual(nativeReviewEvidenceReceipt(args,result(),expected),{
    path:args.path,oid,offset:1,length:3,offsetUnit:'utf16-code-units',totalCharacters:4,
  })
  for (const changes of [{connection:'/foreign'},{project:'foreign'},{checkpoint:'c'.repeat(40)},{path:'design_files/other.txt'},{offset:0},{action:'list'}]) {
    assert.equal(nativeReviewEvidenceReceipt({...args,...changes},result(),expected),undefined)
  }
  for (const flag of [true,'false',null]) assert.equal(nativeReviewEvidenceReceipt(args,{...result(),isError:flag},expected),undefined)
  assert.equal(nativeReviewEvidenceReceipt(args,result(),{...expected,connection:undefined}),undefined)
  for (const changes of [{found:false},{kind:'binary'},{oid:undefined},{text:undefined},{checkpoint:'c'.repeat(40)},
    {page:{offset:1,totalCharacters:4,offsetUnit:'unicode-code-points'}}]) {
    const value=result();value.content[0].text=JSON.stringify({...JSON.parse(value.content[0].text),...changes})
    assert.equal(nativeReviewEvidenceReceipt(args,value,expected),undefined)
  }
})
