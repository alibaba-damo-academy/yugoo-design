import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { originalEvidenceFixture as recorded } from './fixtures/original-evidence.mjs'
import { fitReviewRequestContext, fullReviewProjection, reviewRequestBytes, REVIEW_INITIAL_CONTEXT_MAX_BYTES, REVIEW_REQUEST_READ_GUIDANCE } from '../src/review-request-context.mjs'
import { modelTextResult, modelResponse } from '../src/model-response.mjs'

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

// Portable constructed contract fixture; recorded customer material is only
// used by analysis/recorded-source-budget.test.mjs with an explicit env path.
const digest = value => createHash('sha256').update(value).digest('hex')
const unchanged = recorded.ranges.filter(range => range.c2Comparison.sameBytesAndBlob)
const recordedEvidence = () => ({
  projectId: unchanged[0].sourceProjectId,
  checkpoint: unchanged[0].c2Comparison.checkpoint,
  reads: unchanged.map(range => ({ ...range.captureReceipt,
    content: range.content, sourceCheckpoint: range.sourceCheckpoint })),
  stats: { hits: unchanged.length, invalid: 1, unselected: 0 },
})
const recordedBase = () => ({ ...base(), revision: {
  checkpoint: unchanged[0].c2Comparison.checkpoint, kit: 'web_app', version: '1.3',
}, input: { pins: [
  { source: 'review-depth', revision: 'standard' },
  { source: 'design-worktree', revision: unchanged[0].c2Comparison.checkpoint },
] } })
const structuredPrompt = required => (locators, evidence) => [required, locators,
  evidence ? 'Read the complete supplied original excerpts in evidenceReuse.reads with their source and range pins.' : '',
].filter(Boolean).join('\n')
const actualEnvelopeBytes = request => Buffer.byteLength(JSON.stringify(
  modelTextResult(modelResponse('readReview', fullReviewProjection(request)))))

test('structured evidence preserves portable original-source literals and every source/range pin through full MCP transport', () => {
  assert.equal(recorded.classification, 'CONSTRUCTED_CONTRACT_FIXTURE')
  assert.equal(unchanged.length, 3)
  const packet = recordedEvidence(), before = structuredClone(packet)
  assert.ok(packet.reads.reduce((sum, row) => sum + row.content.length, 0) <= 32768,
    'the fixture is already within the unchanged upstream source-selection limit')
  const supplied = { ...packet, reads: [packet.reads.find(row => row.path.includes('role_access/'))],
    stats: { ...packet.stats, hits: 1 } }
  const request = fitReviewRequestContext(recordedBase(), {
    structuredEvidence: true, promptFor: structuredPrompt('Complete required method'), reusedEvidence: supplied,
  })
  const full = fullReviewProjection(request)
  const parsed = JSON.parse(modelTextResult(modelResponse('readReview', full)).content[0].text)
  assert.deepEqual(parsed.evidenceReuse, supplied)
  assert.deepEqual(parsed.input, recordedBase().input)
  assert.deepEqual(parsed.revision, recordedBase().revision)
  assert.deepEqual(parsed.schema, recordedBase().schema)
  assert.equal(parsed.knowledge.graph, undefined)
  for (const row of parsed.evidenceReuse.reads) {
    const original = unchanged.find(range => range.path === row.path)
    assert.equal(row.content, original.content)
    assert.equal(Buffer.byteLength(row.content), original.contentUtf8Bytes)
    assert.equal(row.content.length, original.length)
    assert.equal(digest(row.content), original.contentSha256)
    assert.deepEqual(Object.fromEntries(Object.keys(original.captureReceipt).map(key => [key, row[key]])), original.captureReceipt)
    assert.equal(row.sourceCheckpoint, original.sourceCheckpoint)
    assert.ok(!parsed.prompt.includes(row.content), 'structured source text is not duplicated in the method')
  }
  assert.deepEqual(packet, before, 'the helper does not mutate supplied observations')
  assert.equal(reviewRequestBytes(request), actualEnvelopeBytes(request))
  assert.ok(actualEnvelopeBytes(request) <= REVIEW_INITIAL_CONTEXT_MAX_BYTES)
})

test('complete source ranges fit only as whole observations within the actual escaped envelope', () => {
  const packet = recordedEvidence(), before = structuredClone(packet)
  const request = fitReviewRequestContext(recordedBase(), {
    structuredEvidence: true, promptFor: structuredPrompt('Required method '.repeat(1700)),
    relatedSources: {}, renderRelatedSources, reusedEvidence: packet,
  })
  assert.match(request.prompt, /Exact original locator/)
  assert.ok(request.evidenceReuse?.reads.length > 0)
  assert.ok(request.evidenceReuse.reads.length < packet.reads.length,
    'the complete fixture ranges cannot all join this constructed method')
  assert.ok(actualEnvelopeBytes(request) <= REVIEW_INITIAL_CONTEXT_MAX_BYTES)
  assert.equal(reviewRequestBytes(request), actualEnvelopeBytes(request))
  for (const row of request.evidenceReuse.reads) {
    assert.deepEqual(row, packet.reads.find(original => original.path === row.path),
      'budget selection cannot crop, rewrite or retarget a retained observation')
  }
  assert.equal(request.evidenceReuse.projectId, packet.projectId)
  assert.equal(request.evidenceReuse.checkpoint, packet.checkpoint)
  assert.equal(request.evidenceReuse.stats.hits, request.evidenceReuse.reads.length)
  assert.equal(request.evidenceReuse.stats.invalid, packet.stats.invalid)
  assert.equal(request.evidenceReuse.stats.unselected, packet.reads.length - request.evidenceReuse.reads.length)
  assert.ok(request.evidenceReuse.reads.every(row => !row.path.includes('business_rules/')),
    'changed rules were excluded by the portable source fixture, not revalidated by this transport helper')
  assert.deepEqual(packet, before)
})

test('structured mode falls back without partial originals when no complete observation fits', () => {
  const required = 'Required complete method '.repeat(2200)
  const options = { structuredEvidence: true, promptFor: structuredPrompt(required),
    relatedSources: {}, renderRelatedSources }
  const withoutEvidence = fitReviewRequestContext(recordedBase(), options)
  const rejected = fitReviewRequestContext(recordedBase(), { ...options, reusedEvidence: recordedEvidence() })
  assert.deepEqual(rejected, withoutEvidence)
  assert.equal(rejected.evidenceReuse, undefined)
  assert.equal(rejected.prompt, required)
  assert.deepEqual(rejected.input, recordedBase().input)
  assert.deepEqual(rejected.schema, recordedBase().schema)
  assert.ok(actualEnvelopeBytes(rejected) > REVIEW_INITIAL_CONTEXT_MAX_BYTES,
    'required material survives; 48 KiB is an optional-preload target, not a truncation license')
})

test('omitted and false structuredEvidence preserve legacy prompt transport with portable source bytes', () => {
  const packet = recordedEvidence()
  const options = { promptFor: (locators, evidence) => ['Required legacy method', locators,
    evidence ? `Original excerpts: ${JSON.stringify(evidence)}` : ''].filter(Boolean).join('\n'),
    reusedEvidence: { ...packet, reads: [packet.reads.find(row => row.path.includes('role_access/'))],
      stats: { ...packet.stats, hits: 1 } } }
  const implicit = fitReviewRequestContext(recordedBase(), options)
  const explicit = fitReviewRequestContext(recordedBase(), { ...options, structuredEvidence: false })
  assert.deepEqual(implicit, explicit)
  assert.deepEqual(Object.keys(explicit.evidenceReuse), ['stats'])
  assert.ok(explicit.prompt.includes(JSON.stringify(options.reusedEvidence)))
  assert.equal(explicit.evidenceReuse.reads, undefined)
  assert.deepEqual(fullReviewProjection(explicit).input, recordedBase().input)
  assert.ok(actualEnvelopeBytes(explicit) <= REVIEW_INITIAL_CONTEXT_MAX_BYTES)
})

test('full read transport retains structured originals while a supplied native status view stays status-only', () => {
  const packet = recordedEvidence()
  const nativeRun = { runId: 'native-status-fixture', parentRunId: 'parent-status-fixture' }
  const request = fitReviewRequestContext({ ...recordedBase(), nativeRun }, {
    structuredEvidence: true, promptFor: structuredPrompt('Required method'),
    reusedEvidence: { ...packet, reads: packet.reads.filter(row => row.path.includes('role_access/')),
      stats: { ...packet.stats, hits: 1 } },
  })
  const projected = fullReviewProjection(request, true, true)
  assert.equal(projected.revisionChanged, true)
  assert.equal(projected.superseded, true)
  assert.deepEqual(projected.evidenceReuse, request.evidenceReuse)
  assert.deepEqual(modelResponse('readReview', projected), projected)
  // Status is supplied by the existing readReview endpoint, not generated by
  // this helper. This test checks transport separation, not endpoint execution.
  const status = { reviewId: request.reviewId, view: 'status', status: 'running',
    revision: request.revision, pins: request.input.pins, nativeRun,
    revisionChanged: true, superseded: true }
  const transportedStatus = JSON.parse(modelTextResult(modelResponse('readReview', status)).content[0].text)
  assert.deepEqual(transportedStatus, status)
  for (const key of ['prompt', 'schema', 'evidenceReuse', 'knowledge']) assert.equal(transportedStatus[key], undefined)
  assert.match(REVIEW_REQUEST_READ_GUIDANCE, /supplied original-evidence fields must also be complete/)
  assert.match(REVIEW_REQUEST_READ_GUIDANCE, /evidenceReuse\.reads content and its source and range pins/)
  assert.match(REVIEW_REQUEST_READ_GUIDANCE, /status view or truncated\/wrapped body is not the full review input/)
  assert.match(REVIEW_REQUEST_READ_GUIDANCE, /parent or reviewer may bind the actual child/)
  assert.match(REVIEW_REQUEST_READ_GUIDANCE, /revisionChanged:null.*leave that automatic review unstarted/)
})
