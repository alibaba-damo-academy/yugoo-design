import test from 'node:test'
import assert from 'node:assert/strict'
import { fitReviewRequestContext, fullReviewProjection, reviewRequestBytes, REVIEW_INITIAL_CONTEXT_MAX_BYTES } from '../src/review-request-context.mjs'
import { modelTextResult } from '../src/model-response.mjs'

const base = () => ({reviewId:'review-1', input:{pins:[{source:'design',revision:'exact'}]},
  schema:{type:'object',properties:{questions:{type:'array'}}}, knowledge:{project:'p',graph:{private:'not preloaded'}}})
const promptFor = (locators, evidence) => ['Complete required method '.repeat(1100),locators,
  evidence ? `Original excerpts: ${JSON.stringify(evidence)}` : ''].filter(Boolean).join('\n')
const read = (path, content) => ({path,content,checkpoint:'exact',oid:'blob',offset:0,totalCharacters:content.length})
const reusedEvidence = reads => ({projectId:'p',checkpoint:'exact',reads,stats:{hits:reads.length,invalid:2,unselected:3}})
const renderRelatedSources = (_plan, fits) => fits('Exact original locator /long/pointer') ? 'Exact original locator /long/pointer' : ''

test('budget counts the actual escaped MCP envelope and UTF-8, with the same full projection', () => {
  const request={...base(),prompt:'中文\\"\n'.repeat(50)}
  assert.equal(reviewRequestBytes(request), Buffer.byteLength(JSON.stringify(modelTextResult(fullReviewProjection(request)))))
  assert.equal(fullReviewProjection(request).knowledge.graph,undefined)
  assert.deepEqual(fullReviewProjection(request).schema,request.schema)
  assert.deepEqual(fullReviewProjection(request).input,request.input)
  assert.ok(reviewRequestBytes(request)>JSON.stringify(fullReviewProjection(request)).length)
})

test('preloads only complete observations that fit, retaining locators and correct hit counts', () => {
  const small=read('short.json','中文\\"\n'.repeat(40)), huge=read('huge.json','中文\\"\n'.repeat(10000))
  const options={promptFor,relatedSources:{},renderRelatedSources}
  const off=fitReviewRequestContext(base(),options)
  const on=fitReviewRequestContext(base(),{...options,reusedEvidence:reusedEvidence([huge,small])})
  assert.ok(reviewRequestBytes(on)<=REVIEW_INITIAL_CONTEXT_MAX_BYTES)
  assert.match(off.prompt,/Exact original locator/)
  assert.match(on.prompt,/Exact original locator/)
  assert.ok(on.prompt.includes(JSON.stringify(small)))
  assert.doesNotMatch(on.prompt,/huge.json/)
  assert.deepEqual(on.evidenceReuse.stats,{hits:1,invalid:2,unselected:4})
  assert.deepEqual(on.schema,off.schema);assert.deepEqual(on.input,off.input)
  const none=fitReviewRequestContext(base(),{...options,reusedEvidence:reusedEvidence([huge])})
  assert.deepEqual(none,off,'zero preload is a valid ordinary-read fallback')
})

test('required method/schema/input survive even when larger than optional transport target', () => {
  const required='Required complete method 中文'.repeat(10000)
  const request=fitReviewRequestContext(base(),{promptFor:(locator,evidence)=>[required,locator,evidence&&JSON.stringify(evidence)].filter(Boolean).join('\n'),
    relatedSources:{},renderRelatedSources,reusedEvidence:reusedEvidence([read('a','small')])})
  assert.equal(request.prompt,required)
  assert.deepEqual(request.input,base().input)
  assert.deepEqual(request.schema,base().schema)
  assert.equal(request.evidenceReuse,undefined)
  assert.ok(reviewRequestBytes(request)>REVIEW_INITIAL_CONTEXT_MAX_BYTES)
})
