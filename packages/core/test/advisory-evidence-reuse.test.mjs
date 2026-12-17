import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const { register } = await import('tsx/esm/api'); register()
const { parseAdvisoryEvidenceReadReceipt, parseAdvisoryEvidenceBatch, advisoryEvidenceReceiptFromPage,
  reuseAdvisoryEvidence } = await import('../src/advisory-evidence-reuse.ts')
const { findAdvisoryRelatedSources, renderAdvisoryRelatedSources, renderReviewRelatedSources } = await import('../src/advisory-knowledge.ts')
const { queryKnowledgeSnapshot, knowledgeReadResult } = await import('../src/design-knowledge-query.ts')

const old = 'a'.repeat(40), current = 'b'.repeat(40), path = 'design_files/functions/functions.json'
const signal = () => new AbortController().signal
const blob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
const batch = (reads, overrides = {}) => ({ projectId: 'project-1', sourceCheckpoint: old,
  profile: 'design.grounding', depth: 'light', runId: 'native-review-1', reads, ...overrides })
function fixture(entries = [[path, 'saved facts']]) {
  const files = new Map(entries.map(([name, value]) => [name, typeof value === 'string' ? Buffer.from(value) : value]))
  const calls = []
  return { files, calls, git: {
    async blobOidAt(checkpoint, name, abort) {
      assert.equal(checkpoint, current); abort.throwIfAborted(); calls.push(['oid', name])
      const bytes = files.get(name); return bytes === undefined ? undefined : blob(bytes)
    },
    async readBytesAt(checkpoint, name, abort) {
      assert.equal(checkpoint, current); abort.throwIfAborted(); calls.push(['read', name]); return files.get(name)
    },
  } }
}
function receipt(f, overrides = {}) {
  const content = f.files.get(path).toString('utf8')
  return advisoryEvidenceReceiptFromPage({ path, oid: blob(f.files.get(path)), offset: 0,
    content, offsetUnit: 'unicode-code-points', totalCharacters: Array.from(content).length, ...overrides })
}
const reuse = (f, batches, overrides = {}) => reuseAdvisoryEvidence({ projectId: 'project-1', checkpoint: current,
  batches, git: f.git, maxCharacters: 1000, signal: signal(), ...overrides })

test('strict receipts reject unsupported authority, traversal, invented fields and invalid ranges', () => {
  const f = fixture(), read = receipt(f)
  for (const name of ['/etc/passwd', '../project.json', 'design_files/../project.json', 'design_files//x',
    'design_files/x/', 'design_files/x:y', 'design_files/x\\y', 'design_files/x\0y',
    'design_kit/bundles/x/SKILL.md', 'design_records/x.json', 'scenarios/preview.html']) {
    assert.throws(() => parseAdvisoryEvidenceReadReceipt({ ...read, path: name }), /path/)
  }
  for (const change of [{ oid: 'HEAD' }, { oid: 'A'.repeat(40) }, { offset: -1 }, { offset: 0.5 },
    { length: Number.MAX_SAFE_INTEGER + 1 }, { offset: 2, length: read.totalCharacters },
    { totalCharacters: -1 }, { offsetUnit: 'bytes' }, { complete: true }, { content: 'cached conclusion' }]) {
    assert.throws(() => parseAdvisoryEvidenceReadReceipt({ ...read, ...change }))
  }
  const end = parseAdvisoryEvidenceReadReceipt({ ...read, offset: read.totalCharacters, length: 0 })
  assert.equal(end.length, 0)
  assert.equal(parseAdvisoryEvidenceReadReceipt({ ...read, oid: 'c'.repeat(64) }).oid.length, 64)
  assert.equal(parseAdvisoryEvidenceReadReceipt({ ...read, path: 'project.json' }).path, 'project.json')
})

test('batch parsing keeps observations immutable and rejects conclusions or missing scope identity', () => {
  const f = fixture(), candidate = batch([receipt(f)]), parsed = parseAdvisoryEvidenceBatch(candidate)
  assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.reads) && Object.isFrozen(parsed.reads[0]))
  candidate.reads[0] = null
  assert.equal(parsed.reads[0].path, path)
  for (const change of [{ projectId: '' }, { sourceCheckpoint: 'HEAD' }, { depth: undefined }, { depth: 'all' },
    { profile: '' }, { runId: '' }, { reads: {} }, { conclusion: 'passed' }, { covered: true }]) {
    assert.throws(() => parseAdvisoryEvidenceBatch({ ...batch([]), ...change }))
  }
  assert.deepEqual(parseAdvisoryEvidenceBatch(batch([])).reads, [])
})

test('page normalization distinguishes code points from UTF-16 and preserves an EOF page range', async () => {
  const f = fixture([[path, '开😀关é尾']]), content = f.files.get(path).toString('utf8'), oid = blob(f.files.get(path))
  const cp = advisoryEvidenceReceiptFromPage({ path, oid, offset: 1, content: '😀', offsetUnit: 'unicode-code-points', totalCharacters: Array.from(content).length })
  const utf16 = advisoryEvidenceReceiptFromPage({ path, oid, offset: 1, content: '😀', offsetUnit: 'utf16-code-units', totalCharacters: content.length })
  assert.equal(cp.length, 1); assert.equal(utf16.length, 2)
  const last = advisoryEvidenceReceiptFromPage({ path, oid, offset: 3, content: content.slice(3),
    offsetUnit: 'utf16-code-units', totalCharacters: content.length })
  const result = await reuse(f, [batch([cp, utf16, last])])
  assert.deepEqual(result.reads.map(read => read.content), ['😀', '😀', '关é尾'])
  assert.equal(result.reads[2].offset, 3, 'an EOF page never expands into a whole file')
  assert.deepEqual(f.calls, [['oid', path], ['read', path]], 'one current source read serves its observed ranges')
})

test('persisted UTF-16 ranges that split a surrogate pair are skipped without expanding their evidence', async () => {
  const f = fixture([[path, 'A😀B']]), r = receipt(f)
  const partial = { ...r, offsetUnit: 'utf16-code-units', totalCharacters: 4, length: 1 }
  const result = await reuse(f, [batch([{ ...partial, offset: 1 }, { ...partial, offset: 2 }, { ...partial, offset: 1, length: 2 }])])
  assert.deepEqual(result.reads.map(read => read.content), ['😀'])
  assert.deepEqual(result.stats, { hits: 1, invalid: 2, unselected: 0 })
  for (const content of ['\ud83d', '\ude00']) {
    assert.throws(() => advisoryEvidenceReceiptFromPage({ path, oid: r.oid, offset: 1, content,
      offsetUnit: 'utf16-code-units', totalCharacters: 4 }), /surrogate pair/)
  }
})

test('same source survives an unrelated commit and preserves original text, BOM and observation locator', async () => {
  const f = fixture([[path, '\ufeff{"title":"keep 😀","note":"é"}\n']]), r = receipt(f)
  const result = await reuse(f, [batch([r])])
  assert.equal(result.checkpoint, current)
  assert.equal(result.reads[0].sourceCheckpoint, old)
  assert.equal(result.reads[0].content, f.files.get(path).toString('utf8'))
  assert.deepEqual(result.stats, { hits: 1, invalid: 0, unselected: 0 })
  assert.equal(result.reads[0].oid, r.oid)
})

test('changed, removed, wrong-project and falsely sized observations do not supply source text', async () => {
  const f = fixture(), saved = receipt(f), wrongSize = { ...saved, totalCharacters: saved.totalCharacters + 1 }
  const result = await reuse(f, [batch([saved], { projectId: 'other-project' }), batch([
    { ...saved, oid: 'c'.repeat(40) }, { ...saved, path: 'design_files/deleted.json' }, wrongSize,
  ])])
  assert.deepEqual(result.reads, [])
  assert.deepEqual(result.stats, { hits: 0, invalid: 4, unselected: 0 })
  assert.deepEqual(f.calls.filter(call => call[0] === 'read'), [['read', path]])
})

test('non-UTF8, NUL binary and unavailable bytes are unknown instead of invented text', async () => {
  for (const bytes of [Buffer.from([0xff, 0xfe]), Buffer.from('text\0binary')]) {
    const f = fixture([[path, bytes]])
    const r = { path, oid: blob(bytes), offset: 0, length: 1, offsetUnit: 'utf16-code-units', totalCharacters: 1 }
    const result = await reuse(f, [batch([r])])
    assert.deepEqual(result.stats, { hits: 0, invalid: 1, unselected: 0 })
  }
  const f = fixture(), r = receipt(f)
  f.git.readBytesAt = async () => undefined
  assert.equal((await reuse(f, [batch([r])])).stats.invalid, 1)
})

test('budget only selects ranges, skips oversized pages and leaves later small reads available', async () => {
  const f = fixture([[path, '😀ok']]), r = receipt(f)
  const emoji = { ...r, length: 1 }, small = { ...r, offset: 1, length: 1 }
  const result = await reuse(f, [batch([emoji, small])], { maxCharacters: 1 })
  assert.deepEqual(result.reads.map(read => read.content), ['o'])
  assert.deepEqual(result.stats, { hits: 1, invalid: 0, unselected: 1 })
  assert.equal((await f.git.readBytesAt(current, path, signal())).toString('utf8'), '😀ok')
  const zero = fixture()
  assert.deepEqual((await reuse(zero, [batch([receipt(zero)])], { maxCharacters: 0 })).stats,
    { hits: 0, invalid: 0, unselected: 1 })
  assert.deepEqual(zero.calls, [], 'no reuse does not require an evidence read')
})

test('duplicate ranges are selected once without old conclusions or cross-method coverage', async () => {
  const f = fixture(), r = receipt(f)
  const result = await reuse(f, [batch([r]), batch([r], { runId: 'later', profile: 'design.alignment', depth: 'thorough' })])
  assert.deepEqual(result.stats, { hits: 1, invalid: 0, unselected: 1 })
  assert.deepEqual(Object.keys(result).sort(), ['checkpoint', 'projectId', 'reads', 'stats'])
  assert.ok(!('covered' in result) && !('complete' in result) && !('conclusion' in result.reads[0]))
})

test('unchanged old evidence does not absorb a newly related file or certify an old negative query', async () => {
  const added = 'design_files/flows/new-role.json'
  const f = fixture(), r = receipt(f)
  f.files.set(added, Buffer.from('{"role":"new approver","related":"functions"}'))
  const result = await reuse(f, [batch([r])])
  assert.equal(result.stats.hits, 1)
  assert.deepEqual(result.reads.map(read => read.path), [path])
  assert.ok(!f.calls.some(call => call[1] === added), 'the receipt says nothing about newly discovered dependencies')
  assert.match((await f.git.readBytesAt(current, added, signal())).toString('utf8'), /new approver/)
  assert.throws(() => parseAdvisoryEvidenceBatch({ ...batch([r]), negativeQueries: [{ query: 'approver', matches: [] }] }),
    /invalid fields/, 'no old negative search or completeness conclusion can enter this reuse contract')
})

test('real Git errors and cancellation propagate rather than becoming cache misses', async () => {
  for (const method of ['blobOidAt', 'readBytesAt']) {
    const f = fixture(), r = receipt(f), failure = new Error('storage read failed')
    f.git[method] = async () => { throw failure }
    await assert.rejects(reuse(f, [batch([r])]), error => error === failure)
  }
  const f = fixture(), r = receipt(f), abort = new AbortController(), reason = new Error('cancel review')
  abort.abort(reason)
  await assert.rejects(reuse(f, [batch([r])], { signal: abort.signal }), error => error === reason)
  assert.deepEqual(f.calls, [])
  const mid = fixture(), midRead = receipt(mid), during = new AbortController()
  mid.git.readBytesAt = async () => { during.abort(reason); return mid.files.get(path) }
  await assert.rejects(reuse(mid, [batch([midRead])], { signal: during.signal }), error => error === reason)
})


test('optional reconstruction uses the existing source read budget and still selects later small ranges', async () => {
  const f=fixture(), read=receipt(f), calls=[]
  const large={...read,path:'design_files/large.txt',oid:'f'.repeat(40)}
  const originalOid=f.git.blobOidAt, originalRead=f.git.readBytesAt
  f.git.blobOidAt=async(c,p,a)=>p===large.path?large.oid:originalOid(c,p,a)
  f.git.readBytesAt=async(c,p,a,maxBytes)=>{
    calls.push({p,maxBytes})
    if(p===large.path) {const error=new Error('too large');Object.assign(error,{name:'GitBlobSizeLimitError',path:p,size:2_000_000,maxBytes});throw error}
    return originalRead(c,p,a)
  }
  const result=await reuse(f,[batch([large,large,read])])
  assert.equal(result.stats.unselected,2);assert.equal(result.stats.hits,1)
  assert.equal(calls.filter(c=>c.p===large.path).length,1)
  assert.ok(calls.every(c=>c.maxBytes===1_048_576))
  f.git.readBytesAt=async()=>{const e=new Error('I/O');e.name='GitBlobSizeLimitError';throw e}
  await assert.rejects(reuse(f,[batch([read])]),/I\/O/)
})


test('current related starting files select reuse without expanding a simple task to unrelated historical sources', async () => {
  const {selectAdvisoryEvidenceForReview}=await import('../src/advisory-evidence-journals.ts')
  const f=fixture(), read=receipt(f), unrelated={...read,path:'design_files/other/other.json'}
  const batches=[batch([read,unrelated])]
  const options={profile:'design.grounding',depth:'light',paths:[path]}
  assert.deepEqual(selectAdvisoryEvidenceForReview(batches,options)[0].reads,[read])
  assert.deepEqual(selectAdvisoryEvidenceForReview(batches,{...options,paths:[]}),[])
  for (const profile of ['design.reflection','design.alignment']) {
    const selected=selectAdvisoryEvidenceForReview(batches,{...options,profile,depth:'standard'})
    assert.deepEqual(selected[0].reads,[read])
    const reused=await reuse(f,selected)
    assert.equal(reused.stats.hits,1)
    assert.equal(reused.reads[0].path,path)
  }
  assert.equal(selectAdvisoryEvidenceForReview(batches,{...options,depth:'thorough'})[0].reads.length,2)
})

function relatedFixture() {
  const project='project-1',checkpoint=current,revision='rev:pinned'
  const evidence=(source,locator)=>({source,revision:checkpoint,...(locator?{locator}:{})})
  const provenance=(source,producer='design-file-projection')=>({producer,checkpoint,evidence:[evidence(source,'/rule')]})
  const node=(id,source)=>({id,entityType:'unit',label:id,lifecycle:'observed',properties:{content:'DO_NOT_INLINE_ARTIFACT_BODY'},provenance:provenance(source)})
  const edge=(id,from,to,source,embedding=false)=>({id,from,to,relationType:'reference',lifecycle:'observed',properties:embedding?{projection:'embedding-v1'}:{},provenance:provenance(source,embedding?'source-analysis':'design-file-projection')})
  const graph={revision,entities:[node('a','functions/functions.json'),node('b','rules/rules.json'),node('c','pages/page.html')],
    relations:[edge('explicit','a','b','rules/rules.json'),edge('semantic','c','a','pages/page.html',true)]}
  const calls=[]
  const query=async args=>{
    calls.push(args)
    assert.deepEqual([args.project,args.checkpoint,args.revision],[project,checkpoint,revision])
    return knowledgeReadResult(project,checkpoint,queryKnowledgeSnapshot(graph,{...args,projectId:project}))
  }
  return {graph,calls,query,knowledge:{project,checkpoint,sourceCheckpoint:checkpoint,knowledgeRevision:revision,graph:{revision,entities:[],relations:[]}}}
}

test('related discovery uses pinned source seeds then independent incident and endpoint filters', async()=>{
  const f=relatedFixture(),plan=await findAdvisoryRelatedSources(f.knowledge,[path],f.query)
  assert.deepEqual(f.calls.map(args=>[args.sourceFiles,args.entityIds,args.relationIds,args.incidentTo,args.direction]),[
    [['functions/functions.json'],undefined,[],undefined,undefined],
    [undefined,[],undefined,['a'],'both'],
    [undefined,['b','c'],[],undefined,undefined],
  ])
  assert.deepEqual(plan.sources.map(source=>source.path),['design_files/rules/rules.json','design_files/pages/page.html'])
  assert.equal(plan.sources[0].via[0].origin,'file')
  assert.equal(plan.sources[1].via[0].origin,'embedding')
  assert.deepEqual(plan.sources[0].locators,['/rule'])
  assert.equal(plan.coverage.partial,false)
  assert.equal(JSON.stringify(plan).includes('DO_NOT_INLINE_ARTIFACT_BODY'),false)
  assert.match(renderAdvisoryRelatedSources(plan),/not read receipts or verified findings/)
})

test('related selection changes with the pinned graph, not saved conclusions or an old first page', async()=>{
  const f=relatedFixture()
  assert.equal((await findAdvisoryRelatedSources(f.knowledge,[path],f.query)).sources.length,2)
  f.graph.relations=f.graph.relations.filter(edge=>edge.id!=='explicit')
  assert.deepEqual((await findAdvisoryRelatedSources(f.knowledge,[path],f.query)).sources.map(source=>source.path),['design_files/pages/page.html'])
  f.graph.relations=[]
  const empty=await findAdvisoryRelatedSources(f.knowledge,[path],f.query)
  assert.deepEqual(empty.sources,[])
  assert.equal(empty.coverage.seedCount,1)
  f.graph.relations=[{id:'new-reference',from:'a',to:'b',relationType:'reference',lifecycle:'observed',properties:{},provenance:f.graph.entities[0].provenance}]
  assert.equal((await findAdvisoryRelatedSources(f.knowledge,[path],f.query)).sources[0].path,'design_files/rules/rules.json')
  f.graph.entities=f.graph.entities.filter(entity=>entity.id!=='b')
  const deleted=await findAdvisoryRelatedSources(f.knowledge,[path],f.query)
  assert.deepEqual(deleted.sources,[])
  assert.equal(deleted.coverage.unresolvedEndpoints,1)
  assert.equal(deleted.coverage.partial,true)
})

test('related discovery rejects changed pins and retains bounded/unknown coverage without inventing reads', async()=>{
  for(const key of ['project','checkpoint','revision']){
    const f=relatedFixture()
    await assert.rejects(findAdvisoryRelatedSources(f.knowledge,[path],async args=>({...await f.query(args),[key]:'changed'})),/pins/)
  }
  const f=relatedFixture()
  const partial=await findAdvisoryRelatedSources(f.knowledge,[path],async args=>{
    const result=await f.query(args);return {...result,page:{...result.page,nextOffset:64}}
  })
  assert.equal(partial.coverage.partial,true)
  const unavailable=async()=>{throw new Error('optional graph unavailable')}
  await assert.rejects(findAdvisoryRelatedSources(f.knowledge,[path],unavailable),/unavailable/)
  assert.deepEqual((await findAdvisoryRelatedSources(f.knowledge,['../x','/tmp/x','x\\y','journal:entry'],f.query)).sources,[])
})

test('new dependency locators never mint receipts; observed reuse still validates current related blobs', async()=>{
  const f=relatedFixture(),plan=await findAdvisoryRelatedSources(f.knowledge,[path],f.query)
  assert.ok(plan.sources.length)
  const files=fixture([['design_files/rules/rules.json','original rule']])
  assert.equal((await reuse(files,[])).reads.length,0,'zero previous observations remain zero reused reads')
  const name='design_files/rules/rules.json',bytes=files.files.get(name)
  const observed=advisoryEvidenceReceiptFromPage({path:name,oid:blob(bytes),offset:0,content:bytes.toString(),offsetUnit:'utf16-code-units',totalCharacters:bytes.length})
  assert.equal((await reuse(files,[batch([observed])])).reads.length,1)
  files.files.set(name,Buffer.from('changed rule'))
  assert.equal((await reuse(files,[batch([observed])])).reads.length,0,'changed related rule cannot reuse old bytes')
  files.files.delete(name)
  assert.equal((await reuse(files,[batch([observed])])).reads.length,0,'deleted related source cannot reuse old bytes')
})

test('light follows explicit source links while standard labels semantic candidates separately',async()=>{
  const f=relatedFixture()
  const light=await findAdvisoryRelatedSources(f.knowledge,[path],f.query,'light')
  assert.deepEqual(light.sources.map(source=>source.path),['design_files/rules/rules.json'])
  assert.deepEqual(f.calls[1].relationOrigins,['file'])
  assert.equal((await findAdvisoryRelatedSources(f.knowledge,[path],f.query)).sources.length,2)
})

test('source incarnation and verified equivalent source checkpoint remain pinned across stages',async()=>{
  const f=relatedFixture();f.knowledge.sourceCheckpoint='d'.repeat(40);f.graph.generation='incarnation:1'
  const equivalent=async args=>({...await f.query(args),sourceCheckpoint:f.knowledge.sourceCheckpoint})
  const matched=await findAdvisoryRelatedSources(f.knowledge,[path],equivalent)
  assert.equal(matched.sources.length,2)
  assert.equal(matched.sourceCheckpoint,f.knowledge.sourceCheckpoint)
  assert.equal(matched.generation,'incarnation:1')
  for(const key of ['generation','sourceCheckpoint']){
    let calls=0
    await assert.rejects(findAdvisoryRelatedSources(f.knowledge,[path],async args=>{
      const result=await equivalent(args);return ++calls>1?{...result,[key]:'foreign'}:result
    }),/source\/generation pins/)
  }
  f.graph.entities[1].provenance.evidence=[{source:'project.json',revision:current},{source:'journal:old-advice',revision:current},{source:'opaque-entry',revision:current},{source:'design_records/journal/old.json',revision:current}]
  const safe=await findAdvisoryRelatedSources(f.knowledge,[path],equivalent)
  assert.ok(safe.sources.every(source=>!source.path.includes('project.json')&&!source.path.includes('journal:')&&!source.path.includes('opaque-entry')&&!source.path.includes('design_records/')))
})

test('related locator model input has one UTF-8 byte budget across valid query pages and full rendering',async t=>{
  const f=relatedFixture(),provenance=source=>({producer:'design-file-projection',checkpoint:current,evidence:[{source,revision:current}]})
  const pointers=new Set(),seed=f.graph.entities[0]
  f.graph.entities=[seed];f.graph.relations=[]
  for(let i=0;i<32;i++){
    const source=`rules/rule-${i}.json`,locators=i===31?['/short']:[0,1,2,3].map(j=>`/${i}/${j}/`+'界😀'.repeat(390))
    locators.forEach(pointer=>pointers.add(pointer))
    f.graph.entities.push({id:'node-'+i,entityType:'unit',label:'related',lifecycle:'observed',properties:{},provenance:{...provenance(source),evidence:locators.map(locator=>({source,revision:current,locator}))}})
    f.graph.relations.push({id:'ref-'+i,from:'a',to:'node-'+i,relationType:'reference',lifecycle:'observed',properties:{},provenance:provenance('functions/functions.json')})
  }
  const pageBytes=[]
  const plan=await findAdvisoryRelatedSources(f.knowledge,[path],async args=>{const page=await f.query(args);pageBytes.push(Buffer.byteLength(JSON.stringify(page)));return page})
  assert.equal(pageBytes.length,3)
  assert.ok(pageBytes.every(size=>size<2*1024*1024),'all original queries stay within their existing response budget')
  assert.ok(Buffer.byteLength(JSON.stringify(plan))<=32*1024)
  const rendered=renderAdvisoryRelatedSources(plan)
  assert.ok(Buffer.byteLength(rendered)<=32*1024,'budget includes the model-facing header and instructions, in UTF-8 bytes')
  assert.equal(plan.coverage.partial,true)
  assert.ok(plan.sources.some(source=>source.path==='design_files/rules/rule-31.json'),'late short item is not starved by earlier large items')
  for(const source of plan.sources)for(const locator of source.locators)assert.ok(pointers.has(locator),'pointers stay complete, including astral/multibyte characters')
  t.diagnostic(JSON.stringify({queryBytes:pageBytes,planBytes:Buffer.byteLength(JSON.stringify(plan)),renderedBytes:Buffer.byteLength(rendered),sources:plan.sources.length}))
})

test('a locator can share only the exact snapshot delivered in its own review text', () => {
  const pins = { project: 'project-1', checkpoint: current, sourceCheckpoint: old, knowledgeRevision: 'rev:1' }
  const plan = { ...pins, generation: 'dataset:3', sources: [], coverage: { seedCount: 2, relationCount: 0, unresolvedEndpoints: 1, partial: true } }
  const standalone = renderAdvisoryRelatedSources(plan)
  const joined = context => renderReviewRelatedSources(plan, context)
  for (const header of [pins, { ...pins, coverage: { status: 'not-inlined' } }]) {
    const text = joined(JSON.stringify(header))
    const { pinsFrom, ...rest } = JSON.parse(text.split('\n')[1])
    assert.equal(pinsFrom, 'Stored Design KAG')
    assert.deepEqual({ ...pins, ...rest }, plan)
    assert.ok(Buffer.byteLength(text) < Buffer.byteLength(standalone))
  }
  for (const field of Object.keys(pins)) {
    assert.equal(joined(JSON.stringify({ ...pins, [field]: 'other' })), standalone)
    assert.equal(joined(JSON.stringify({ ...pins, [field]: undefined })), standalone)
  }
  for (const context of [undefined, '{', 'null']) assert.equal(joined(context), standalone)
})

test('rendering also bounds externally supplied locator plans and never truncates source pins',()=>{
  const base={project:'project-1',checkpoint:current,sourceCheckpoint:old,knowledgeRevision:'rev:1',coverage:{seedCount:1,relationCount:2,unresolvedEndpoints:0,partial:false}}
  const via=[{id:'ref',origin:'file',meaning:'reference'}]
  const huge={path:'design_files/rules/large.json',locators:['/'+'x'.repeat(33000)],via}
  const short={path:'design_files/rules/short.json',locators:['/whole'],via}
  const rendered=renderAdvisoryRelatedSources({...base,sources:[huge,short]})
  assert.ok(Buffer.byteLength(rendered)<=32*1024)
  const projected=JSON.parse(rendered.split('\n')[1])
  assert.equal(projected.coverage.partial,true)
  assert.deepEqual(projected.sources,[short])
  const shared = renderReviewRelatedSources({ ...base, sources: [huge, short] }, JSON.stringify(base))
  const { pinsFrom, ...rest } = JSON.parse(shared.split('\n')[1])
  assert.equal(pinsFrom, 'Stored Design KAG')
  assert.deepEqual({ ...base, ...rest }, projected)
  assert.deepEqual([projected.project,projected.checkpoint,projected.sourceCheckpoint,projected.knowledgeRevision],[base.project,current,old,'rev:1'])
  assert.throws(()=>renderAdvisoryRelatedSources({...base,knowledgeRevision:'r'.repeat(33000),sources:[]}),/metadata.*budget/)
  const semantic=Array.from({length:31},(_,i)=>({path:`design_files/pages/page-${i}.json`,locators:['/'+'s'.repeat(1000)],via:[{id:'semantic-'+i,origin:'embedding',meaning:'similar'}]}))
  const file={path:'design_files/rules/explicit.json',locators:['/'+'f'.repeat(8000)],via}
  const prioritized=JSON.parse(renderAdvisoryRelatedSources({...base,sources:[...semantic,file]}).split('\n')[1])
  assert.equal(prioritized.sources[0].path,file.path,'explicit file evidence precedes cheaper semantic candidates')
  assert.deepEqual(prioritized.sources[0].locators,file.locators)
  const small={...base,sources:[short]}
  assert.deepEqual(JSON.parse(renderAdvisoryRelatedSources(small).split('\n')[1]),small,'unchanged small plans keep their exact projection')
  const transportBound=renderAdvisoryRelatedSources({...base,sources:[file,short]},text=>Buffer.byteLength(JSON.stringify({text}))<2400)
  assert.deepEqual(JSON.parse(transportBound.split('\n')[1]).sources,[short],'caller transport budget retains complete short locators')
  assert.equal(JSON.parse(transportBound.split('\n')[1]).coverage.partial,true)
  assert.equal(renderAdvisoryRelatedSources(small,()=>false),'','required review material takes precedence over optional locator metadata')
})

function declarationFixture() {
  const f=relatedFixture()
  const record=(id,file,pointer,label,values)=>({id,entityType:'design-record',label,lifecycle:'observed',
    properties:{file,pointer,owner:file.split('/')[0],recordKind:'design-record',identityQuality:'stable',
      fields:Object.entries(values).map(([name,text])=>({pointer:pointer+'/'+name,text}))},
    provenance:{producer:'design-file-projection',checkpoint:current,evidence:[{source:file,revision:current,locator:pointer}]}})
  f.graph.entities=[record('seed','functions/functions.json','/rules/R','Changed rule',{outcome:'Administrator may append a Correction record'}),
    record('object','ledger/ledger.json','/objects/O-9','Correction record',{id:'O-9',name:'Correction record'}),
    record('role','access/access.json','/roles/A-1','Administrator',{name:'Administrator'}),
    record('step','flow/flow.json','/steps/S-2','Save',{remarks:'ledger:O-9',process:'P-2'}),
    record('process','flow/flow.json','/processes/P-2','Correction',{name:'Correction'}),
    record('other-process','flow/flow.json','/processes/P-1','Unrelated',{name:'Unrelated'}),
    record('policy','access/access.json','/policies/Q-1','Append',{when:'Correction record is append only'}),
    {...record('artifact','flow/fix.bpmn','','fix.bpmn',{}),entityType:'design-artifact',properties:{file:'flow/fix.bpmn',owner:'flow',recordKind:'design-artifact',identityQuality:'stable'}}]
  const edge=(id,from,to,relationType)=>({id,from,to,relationType,lifecycle:'observed',properties:{},
    provenance:{producer:'design-file-projection',checkpoint:current,evidence:[]}})
  f.graph.relations=[edge('typed','step','process','identifier-match'),edge('artifact-link','process','artifact','references-artifact'),edge('containment','step','other-process','contains')]
  f.changed=['Administrator may append a Correction record']
  return f
}

test('current changed strings discover declared-name candidates with explicit owner identity and local artifact witnesses',async()=>{
  const f=declarationFixture(), result=await findAdvisoryRelatedSources(f.knowledge,[path],f.query,'standard',f.changed)
  assert.deepEqual(result.sources.map(x=>x.path),['design_files/ledger/ledger.json','design_files/flow/flow.json','design_files/access/access.json','design_files/flow/fix.bpmn'])
  assert.ok(result.sources[1].locators.includes('/processes/P-2'))
  assert.ok(!JSON.stringify(result).includes('P-1'))
  assert.ok(!JSON.stringify(result).includes('/roles/A-1'),'common role mention is not a bridge')
  assert.equal(result.sources[0].via[0].origin,'text-mention')
  assert.equal(result.coverage.partial,false)
  assert.deepEqual((await findAdvisoryRelatedSources(f.knowledge,[path],f.query,'light',f.changed)).sources,[])
  assert.deepEqual((await findAdvisoryRelatedSources(f.knowledge,[path],f.query,'standard',[])).sources,[])
})

test('ambiguous names, absent or unrelated owner-ID text, and incomplete inventory do not expand review scope',async()=>{
  for(const mode of ['duplicate-name','unqualified','unrelated-id','missing-reference','partial-inventory']) {
    const f=declarationFixture()
    if(mode==='duplicate-name')f.graph.entities.push({...structuredClone(f.graph.entities[1]),id:'duplicate'})
    if(mode==='unqualified')f.graph.entities.find(x=>x.id==='step').properties.fields[0].text='O-9'
    if(mode==='unrelated-id')f.graph.entities.find(x=>x.id==='step').properties.fields[0].text='ledger:O-8; elsewhere O-9'
    if(mode==='missing-reference')f.graph.entities=f.graph.entities.filter(x=>x.id!=='step')
    const query=mode==='partial-inventory'?async args=>{
      const page=await f.query(args)
      return args.recordKinds?{...page,page:{...page.page,nextOffset:args.offset+64}}:page
    }:f.query
    const plan=await findAdvisoryRelatedSources(f.knowledge,[path],query,'standard',f.changed)
    assert.deepEqual(plan.sources,[],mode)
    if(mode==='partial-inventory')assert.equal(plan.coverage.partial,true)
  }
})

test('declaration discovery preserves all current pins and handles paged inventories',async()=>{
  const f=declarationFixture()
  for(let i=0;i<65;i++)f.graph.entities.unshift({...structuredClone(f.graph.entities[0]),id:'padding'+i,label:'padding'+i})
  const result=await findAdvisoryRelatedSources(f.knowledge,[path],f.query,'standard',f.changed)
  assert.ok(result.sources.some(x=>x.path==='design_files/flow/fix.bpmn'))
  assert.ok(f.calls.some(x=>x.recordKinds && x.offset===64))
  await assert.rejects(findAdvisoryRelatedSources(f.knowledge,[path],async args=>{
    const page=await f.query(args);return args.recordKinds?{...page,checkpoint:'other'}:page
  },'standard',f.changed),/pins/)
})

test('changed text contains current changed leaves only, not unchanged old rules or deleted text',async()=>{
  const {advisoryChangedText}=await import('../src/advisory-knowledge.ts')
  const before={rules:{old:{outcome:'Administrator across all projects'},changed:{outcome:'reason required'},deleted:'removed'}}
  const after={rules:{old:{outcome:'Administrator across all projects'},changed:{outcome:'reason optional'}}}
  assert.deepEqual(advisoryChangedText(before,after),['reason optional'])
  assert.deepEqual(advisoryChangedText(after,after),[])
})
