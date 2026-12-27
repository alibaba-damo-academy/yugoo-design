import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createAdvisoryEvidence, prepareAdvisoryStartingInput } from '../src/advisory-evidence.ts'
import { GitBlobSizeLimitError } from '../src/git.ts'

const COMMIT = 'a'.repeat(40)
const PROJECT = '11111111-1111-4111-8111-111111111111'
const MAX_RAW_BYTES = 32768
const MAX_SERIALIZED_BYTES = 32768
const MAX_TOTAL_BYTES = 8_388_608
const MAX_FILE_BYTES = 1_048_576
const freshSignal = () => new AbortController().signal

test('a later literal hit takes precedence over earlier individual terms', async () => {
  const f = await fixture({ 'design_files/a.txt': 'A then B', 'design_files/b.txt': '😀 A|B' })
  const result = await f.evidence.search('A|B', freshSignal())
  assert.equal(Object.hasOwn(result, 'firstIndividualTermHits'), false)
  assert.deepEqual(result.matches, [{ path: 'design_files/b.txt', line: 1, offset: 2, text: '😀 A|B' }])
})

test('pinned grep distinguishes a missing literal from its individual keywords', async () => {
  const file = 'design_files/facts.txt'
  const content = '😀标准费率\nAPI 服务；标准费率\nA|B 是一个完整标签'
  const f = await fixture({ [file]: content })
  const search = text => f.evidence.search(text, freshSignal())
  const result = await search('标准|服务|PIPL')
  assert.deepEqual(result.matches, [])
  assert.deepEqual(result.firstIndividualTermHits, [
    { term: '标准', path: file, offset: 1 },
    { term: '服务', path: file, offset: Array.from('😀标准费率\nAPI ').length },
  ])
  assert.equal(f.calls.filter(c => c.kind === 'read' && c.path === file).length, 1)
  assert.deepEqual((await search('法规|市场')).firstIndividualTermHits, [])
  for (const text of ['A|B', '标准', '标准.*费率', 'A||B']) {
    const other = await search(text)
    assert.equal(Object.hasOwn(other, 'firstIndividualTermHits'), false)
    assert.equal(other.matches.length, text === '标准' ? 2 : text === 'A|B' ? 1 : 0)
  }
})

async function fixture(entries = { 'design_files/facts.txt': 'Saved facts.' }, options = {}) {
  const metadata = { kind: 'dsh-design-project', formatVersion: 3, id: PROJECT, name: 'Small snapshot',
    createdAt: '2026-10-15T00:00:00.000Z', knowledge: { provider: 'ladybug-wasm' }, kit: { name: 'fixture', version: '1.0' } }
  const projectText = JSON.stringify(metadata, null, 2) + '\n'
  const projectBytes = options.projectBytes?.(Buffer.from(projectText)) ?? Buffer.from(projectText)
  const blobs = new Map([['project.json', projectBytes],
    ...Object.entries(entries).map(([path, value]) => [path, Buffer.isBuffer(value) ? value : Buffer.from(value)])])
  const paths = [...blobs.keys()]
  const calls = []
  let onRead
  const git = {
    ...(options.withOids ? { async blobOidAt(_commit, path) {
      const bytes = blobs.get(path)
      return bytes && createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
    } } : {}),
    async listPathsAt(commit, signal) {
      calls.push({ kind: 'list', commit, signal })
      signal.throwIfAborted()
      return paths
    },
    async readBytesAt(commit, path, signal, maxBytes) {
      const call = { kind: 'read', commit, path, signal, maxBytes }
      calls.push(call)
      signal.throwIfAborted()
      await onRead?.(call)
      const bytes = blobs.get(path)
      if (bytes === undefined) return undefined
      if (maxBytes !== undefined && bytes.length > maxBytes) throw new GitBlobSizeLimitError(path, bytes.length, maxBytes)
      return Uint8Array.from(bytes)
    },
  }
  const kit = { name: 'fixture', version: '1.0', resources: {}, skills: options.skills ?? [
    { name: 'example', version: '1.0', content: 'Complete method.', metadata: { schemaYaml: 'type: object\n' } },
  ] }
  const evidence = await createAdvisoryEvidence({ git, commit: COMMIT, projectId: PROJECT, signal: freshSignal(),
    resolveKit: () => kit, resolveBundle: () => undefined })
  return { evidence, blobs, paths, calls, projectText,
    reads: () => calls.filter(call => call.kind === 'read'),
    intercept(callback) { onRead = callback } }
}

function assertComplete(snapshot, expected) {
  assert.equal(snapshot.project, PROJECT)
  assert.equal(snapshot.checkpoint, COMMIT)
  assert.equal(snapshot.complete, true)
  assert.deepEqual(snapshot.files.map(file => file.path).sort(), [...expected.keys()].sort())
  for (const file of snapshot.files) {
    const content = expected.get(file.path)
    assert.deepEqual(file, { checkpoint: COMMIT, path: file.path, offset: 0,
      totalCharacters: Array.from(content).length, complete: true, content })
  }
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot), 'utf8') <= MAX_SERIALIZED_BYTES)
}

test('partial evidence reads distinguish Unicode offsets from inclusive source lines', async () => {
  const path = 'design_files/page.html'
  const f = await fixture({ [path]: '🚀a\r\nbb\nc' })
  const page = (offset, size) => f.evidence.read(path, offset, size, freshSignal())
  assert.deepEqual((await page(1, 4)).sourceLines, [1, 2])
  assert.deepEqual((await page(4, 3)).sourceLines, [2, 2])
  assert.deepEqual((await page(7, 5)).sourceLines, [3, 3])
  assert.equal((await page(8, 1)).sourceLines, undefined)
  assert.equal((await page(0, 8)).sourceLines, undefined)
  assert.equal(f.reads().filter(call => call.path === path).length, 1)
})

test('creating ordinary evidence does not pre-read facts or alter the existing tools', async () => {
  const f = await fixture()
  assert.deepEqual(f.reads().map(call => call.path), ['project.json'])
  assert.equal(f.calls.filter(call => call.kind === 'list').length, 1)
  assert.deepEqual(f.evidence.list('design_files/'), ['design_files/facts.txt'])
  assert.equal(f.evidence.resource('example', 'schema.yaml', 0, 12000, freshSignal()).content, 'type: object\n')
  assert.equal(f.reads().length, 1, 'discovery and Bundle resources must not eagerly read project facts')
})

test('immutable owner bindings include saved Kit owners and exclude fileless or foreign names', async () => {
  const skills = ['published', 'imported_owner', 'fileless', 'directory_name_only'].map(name => ({
    name, catalogName: `qualified_${name}`, version: '1.0', content: 'Complete method.', metadata: {},
  }))
  const f = await fixture({
    'design_files/published/published.json': '{"new":"saved"}',
    'design_files/imported_owner/imported_owner.json': '{"old":"saved"}',
    'design_files/foreign_owner/foreign_owner.json': '{"foreign":"not in Kit"}',
    'design_files/directory_name_only': 'A file is not an owning Bundle directory.',
    'notes/fileless/fileless.json': 'Not an authoritative Design File.',
  }, { skills })
  assert.deepEqual(f.evidence.manifest.facetRefs, ['published', 'imported_owner'])
  assert.deepEqual(f.reads().map(call => call.path), ['project.json'], 'owner discovery does not read fact bodies')
  assert.equal(f.calls.filter(call => call.kind === 'list').length, 1)
  assert.equal(f.evidence.manifest.bundles.find(bundle => bundle.bindingKey === 'imported_owner').name, 'qualified_imported_owner')
})

test('a small snapshot contains every allowed original fact page, including empty, Unicode and non-JSON artifacts', async () => {
  const entries = {
    'design_files/empty.txt': '',
    'design_files/intent/原文.json': '{\r\n  "intent": "中文 😀", "number": 9007199254740993\r\n}\r\n',
    'design_files/artifacts/design.svg': '<svg><!-- saved artifact, not a JSON record --></svg>\n',
    'README.md': 'Outside canonical project evidence.',
    'scenarios/demo/view.json': 'Derived experience, not canonical facts.',
  }
  const f = await fixture(entries)
  const fullManifest = JSON.stringify(f.evidence.manifest)
  const expected = new Map([['project.json', f.projectText],
    ...Object.entries(entries).filter(([path]) => path.startsWith('design_files/') && !path.startsWith('scenarios/'))])
  const snapshot = await f.evidence.readSmallSnapshot(freshSignal())
  assertComplete(snapshot, expected)
  assert.equal(JSON.stringify(f.evidence.manifest), fullManifest)
  for (const page of snapshot.files) assert.deepEqual(await f.evidence.read(page.path, 0, 12000, freshSignal()), page)
  assert.deepEqual(f.reads().map(call => call.path).sort(), [...expected.keys()].sort(), 'each immutable file is read only once')
  assert.ok(f.calls.every(call => call.commit === COMMIT), 'all discovery and content use the same immutable checkpoint')
})

test('more than four allowed files falls back before pre-reading and leaves ordinary reads available', async () => {
  const f = await fixture(Object.fromEntries(Array.from({ length: 4 }, (_, index) => [`design_files/${index}.txt`, `Fact ${index}`])))
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  assert.deepEqual(f.reads().map(call => call.path), ['project.json'])
  assert.equal((await f.evidence.read('design_files/3.txt', 0, 12000, freshSignal())).content, 'Fact 3')
})

test('aggregate UTF-8 bytes include cached files and pass only the remaining small limit to Git', async () => {
  const first = 'design_files/a.txt', second = 'design_files/b.txt'
  const text = '界'.repeat(6000)
  const f = await fixture({ [first]: text, [second]: text })
  await f.evidence.read(first, 0, 12000, freshSignal())
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined, 'two individually short pages exceed the aggregate raw-byte limit')
  const smallRead = f.reads().find(call => call.path === second)
  assert.equal(smallRead.maxBytes, MAX_RAW_BYTES - Buffer.byteLength(f.projectText) - Buffer.byteLength(text))
  assert.ok(smallRead.maxBytes > 0 && smallRead.maxBytes < Buffer.byteLength(text))
  assert.equal(f.reads().filter(call => call.path === first).length, 1, 'warm files are not read from Git again')
  assert.equal((await f.evidence.read(second, 0, 12000, freshSignal())).content, text, 'small-snapshot fallback must not narrow the normal reader')
  const warmCalls = f.reads().length
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined, 'cached bytes still count toward snapshot completeness limits')
  assert.equal(f.reads().length, warmCalls)
})

test('an oversized first file is rejected by the low Git byte cap before being exposed as a partial snapshot', async () => {
  const path = 'design_files/large.txt'
  const f = await fixture({ [path]: 'x'.repeat(MAX_RAW_BYTES + 1) })
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  const call = f.reads().find(call => call.path === path)
  assert.equal(call.maxBytes, MAX_RAW_BYTES - Buffer.byteLength(f.projectText))
  const page = await f.evidence.read(path, 0, 12000, freshSignal())
  assert.equal(page.complete, false)
  assert.equal(page.nextOffset, 12000)
  assert.equal(page.totalCharacters, MAX_RAW_BYTES + 1)
})

test('JSON escaping is counted in the final serialized snapshot limit', async () => {
  const path = 'design_files/escaped.txt', text = '\0'.repeat(6000)
  const f = await fixture({ [path]: text })
  assert.ok(Buffer.byteLength(f.projectText) + Buffer.byteLength(text) < MAX_RAW_BYTES)
  assert.ok(Buffer.byteLength(JSON.stringify(text)) > MAX_SERIALIZED_BYTES)
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  assert.equal((await f.evidence.read(path, 0, 12000, freshSignal())).content, text)
})

test('a page longer than 12000 Unicode characters falls back without hiding its ordinary continuation', async () => {
  const path = 'design_files/paged.txt', text = 'x'.repeat(12001)
  const f = await fixture({ [path]: text })
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  const first = await f.evidence.read(path, 0, 12000, freshSignal())
  assert.equal(first.complete, false)
  assert.equal(first.nextOffset, 12000)
  const last = await f.evidence.read(path, first.nextOffset, 12000, freshSignal())
  assert.equal(last.complete, true)
  assert.equal(first.content + last.content, text)
})

test('the complete-page boundary counts Unicode characters rather than UTF-16 code units', async () => {
  const path = 'design_files/unicode.txt', text = '😀'.repeat(4000) + 'x'.repeat(8000)
  assert.equal(Array.from(text).length, 12000)
  assert.ok(text.length > 12000)
  const f = await fixture({ [path]: text })
  assertComplete(await f.evidence.readSmallSnapshot(freshSignal()), new Map([['project.json', f.projectText], [path, text]]))
})

test('original UTF-8 BOM is retained and counts toward the complete-page boundary', async () => {
  const path = 'design_files/bom.txt', text = '\uFEFF' + 'x'.repeat(11999)
  const f = await fixture({ [path]: text })
  assertComplete(await f.evidence.readSmallSnapshot(freshSignal()), new Map([['project.json', f.projectText], [path, text]]))
  assert.equal((await f.evidence.read(path, 0, 12000, freshSignal())).content, text)
  const longer = await fixture({ [path]: text + 'x' })
  assert.equal(await longer.evidence.readSmallSnapshot(freshSignal()), undefined)
  const first = await longer.evidence.read(path, 0, 12000, freshSignal())
  assert.equal(first.totalCharacters, 12001); assert.equal(first.complete, false)
  assert.equal(first.content, text)
  assert.equal((await longer.evidence.read(path, first.nextOffset, 12000, freshSignal())).content, 'x')
})

test('successful repeated snapshots reuse cache and retain the remaining raw-byte cap', async () => {
  const first = 'design_files/a.txt', second = 'design_files/b.txt'
  const f = await fixture({ [first]: 'a'.repeat(11000), [second]: 'b'.repeat(10000) })
  const expected = new Map([['project.json', f.projectText], [first, 'a'.repeat(11000)], [second, 'b'.repeat(10000)]])
  assertComplete(await f.evidence.readSmallSnapshot(freshSignal()), expected)
  const calls = f.reads()
  assert.equal(calls.find(call => call.path === first).maxBytes, MAX_RAW_BYTES - Buffer.byteLength(f.projectText))
  assert.equal(calls.find(call => call.path === second).maxBytes, MAX_RAW_BYTES - Buffer.byteLength(f.projectText) - 11000)
  const warmCalls = f.reads().length
  assertComplete(await f.evidence.readSmallSnapshot(freshSignal()), expected)
  assert.equal(f.reads().length, warmCalls, 'prefetch must share the same immutable file cache as the ordinary reader')
})

test('snapshot preparation cannot bypass an exhausted shared read budget', async () => {
  const f = await fixture()
  for (let index = 0; index < 256; index++) f.evidence.list('')
  await assert.rejects(f.evidence.readSmallSnapshot(freshSignal()), /read budget exhausted/)
  assert.deepEqual(f.reads().map(call => call.path), ['project.json'])
})

test('the small read cap also respects the existing total-byte budget', async () => {
  const good = 'design_files/a.txt', bad = 'design_files/z.bin'
  const f = await fixture({ [good]: '0123456789abcdef', [bad]: Buffer.alloc(MAX_FILE_BYTES, 255) })
  for (let index = 0; index < 7; index++) {
    await assert.rejects(f.evidence.read(bad, 0, 12000, freshSignal()), error => error instanceof TypeError)
  }
  const remaining = MAX_TOTAL_BYTES - Buffer.byteLength(f.projectText) - 7 * MAX_FILE_BYTES
  f.blobs.set(bad, Buffer.alloc(remaining - 8, 255))
  await assert.rejects(f.evidence.read(bad, 0, 12000, freshSignal()), error => error instanceof TypeError)
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  assert.equal(f.reads().find(call => call.path === good).maxBytes, 8, 'the prefetch cap must not reset or exceed the shared remaining bytes')
  await assert.rejects(f.evidence.read(good, 0, 12000, freshSignal()), error => error instanceof GitBlobSizeLimitError)
})

test('a non-UTF-8 artifact makes optional text preparation ineligible while ordinary reads remain fatal', async () => {
  const f = await fixture({ 'design_files/binary.bin': Buffer.from([255, 254, 128]) })
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  await assert.rejects(f.evidence.read('design_files/binary.bin', 0, 12000, freshSignal()), error => error instanceof TypeError)
  assert.equal((await f.evidence.read('project.json', 0, 12000, freshSignal())).content, f.projectText)
})

test('non-UTF-8 cached metadata omits the optional snapshot without changing the existing parser or cached read', async () => {
  const f = await fixture({}, { projectBytes(bytes) {
    bytes[bytes.indexOf('Small snapshot')] = 255
    return bytes
  } })
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  assert.equal((await f.evidence.read('project.json', 0, 12000, freshSignal())).content, f.blobs.get('project.json').toString('utf8'))
})

test('an arbitrary reader TypeError cannot impersonate optional non-text ineligibility', async () => {
  const f = await fixture(), failure = new TypeError('arbitrary upstream error')
  f.intercept(call => { if (call.path !== 'project.json') throw failure })
  await assert.rejects(f.evidence.readSmallSnapshot(freshSignal()), error => error === failure)
})

test('a manifest-listed source becoming unavailable is not hidden as a small-snapshot fallback', async () => {
  const path = 'design_files/facts.txt', f = await fixture({ [path]: 'Saved facts.' })
  f.blobs.delete(path)
  await assert.rejects(f.evidence.readSmallSnapshot(freshSignal()), /committed file is unavailable/)
})

for (const message of ['committed blob integrity mismatch', 'committed artifact is not a regular file', 'untyped error exceeds 32768 bytes']) {
  test(`snapshot preparation propagates ${message}`, async () => {
    const f = await fixture()
    const failure = new Error(message)
    f.intercept(call => { if (call.path !== 'project.json') throw failure })
    await assert.rejects(f.evidence.readSmallSnapshot(freshSignal()), error => error === failure,
      'only GitBlobSizeLimitError may be converted to the size fallback')
  })
}

test('a pre-cancelled snapshot reads nothing and does not return cached facts as success', async () => {
  const f = await fixture()
  await f.evidence.read('design_files/facts.txt', 0, 12000, freshSignal())
  const before = f.reads().length
  const reason = new Error('cancel before snapshot'), controller = new AbortController()
  controller.abort(reason)
  await assert.rejects(f.evidence.readSmallSnapshot(controller.signal), error => error === reason)
  assert.equal(f.reads().length, before)
})

test('cancellation at raw-read completion cannot produce a successful or silently omitted snapshot', async () => {
  const f = await fixture()
  const reason = new Error('cancel completing snapshot'), controller = new AbortController()
  f.intercept(call => {
    if (call.path === 'design_files/facts.txt') {
      assert.equal(call.signal, controller.signal)
      controller.abort(reason)
    }
  })
  await assert.rejects(f.evidence.readSmallSnapshot(controller.signal), error => error === reason)
  f.intercept(undefined)
  assert.equal((await f.evidence.readSmallSnapshot(freshSignal())).complete, true, 'cancellation must not poison a later valid attempt')
})

test('snapshot and ordinary reads share the same queued immutable read', async () => {
  const f = await fixture()
  let entered, release
  const started = new Promise(resolve => { entered = resolve })
  const held = new Promise(resolve => { release = resolve })
  f.intercept(async call => {
    if (call.path === 'design_files/facts.txt') { entered(); await held }
  })
  const ordinary = f.evidence.read('design_files/facts.txt', 0, 12000, freshSignal())
  await started
  let snapshot
  try { snapshot = f.evidence.readSmallSnapshot(freshSignal()) }
  finally { release() }
  const [page, result] = await Promise.all([ordinary, snapshot])
  assert.deepEqual(result.files.find(file => file.path === page.path), page)
  assert.equal(f.reads().filter(call => call.path === page.path).length, 1)
})

test('initial GRA source pages prepare only explicit current locators beyond the complete-snapshot file limit', async () => {
  const owner = 'design_files/example/example.json', related = 'design_files/related/related.json'
  const f = await fixture({ [owner]: 'OWNER_SOURCE_😀', [related]: 'RELATED_SOURCE',
    'design_files/unrelated/a.txt': 'DO_NOT_PRELOAD', 'design_files/unrelated/b.txt': 'DO_NOT_PRELOAD_EITHER' }, { withOids: true })
  assert.equal(await f.evidence.readSmallSnapshot(freshSignal()), undefined)
  const pages = await f.evidence.readStartingPages([owner, related, owner, 'scenarios/demo.html', '../project.json', 'design_files/missing.json'],
    { maxBytes: 32768, existingReads: [] }, freshSignal())
  assert.deepEqual(pages.map(page => page.path), [owner, related])
  for (const page of pages) {
    assert.equal(page.content, f.blobs.get(page.path).toString('utf8'))
    assert.equal(page.checkpoint, COMMIT); assert.equal(page.offset, 0); assert.equal(page.complete, true)
    assert.equal(page.offsetUnit, 'unicode-code-points'); assert.match(page.oid, /^[a-f0-9]{40}$/)
  }
  assert.deepEqual(f.reads().map(call => call.path), ['project.json', owner, related])
})

test('initial GRA source pages retain partial Unicode ranges, exact duplicate exclusion and the remaining byte budget', async () => {
  const owner = 'design_files/example/example.json', related = 'design_files/related/related.json'
  const raw = 'A'.repeat(11999) + '😀TAIL'
  const f = await fixture({ [owner]: raw, [related]: 'R'.repeat(12000), 'design_files/small.txt': 'small' }, { withOids: true })
  const [first] = await f.evidence.readStartingPages([owner], { maxBytes: 32768, existingReads: [] }, freshSignal())
  assert.equal(first.content, 'A'.repeat(11999) + '😀'); assert.equal(first.nextOffset, 12000)
  assert.equal(first.complete, false); assert.equal(first.totalCharacters, 12004)
  assert.equal((await f.evidence.read(owner, first.nextOffset, 12000, freshSignal())).content, 'TAIL')
  const seen = { path: owner, oid: first.oid, offset: 0, length: 12000, offsetUnit: 'unicode-code-points', totalCharacters: 12004 }
  const remaining = await f.evidence.readStartingPages([owner, related, 'design_files/small.txt'],
    { maxBytes: 1000, existingReads: [seen] }, freshSignal())
  assert.deepEqual(remaining.map(page => page.path), ['design_files/small.txt'], 'do not duplicate a provided exact range or silently cut a page to fit')
  assert.ok(Buffer.byteLength(JSON.stringify(remaining)) <= 1000)
  const changedIdentity = await f.evidence.readStartingPages([owner],
    { maxBytes: 32768, existingReads: [{ ...seen, oid: 'b'.repeat(40) }] }, freshSignal())
  assert.equal(changedIdentity.length, 1, 'a different source identity cannot suppress current original bytes')
})

test('initial GRA source pages skip only owned unsupported-size/text conditions and propagate real failures or cancellation', async () => {
  const binary = 'design_files/binary.bin', giant = 'design_files/giant.txt', owner = 'design_files/facts.txt'
  const f = await fixture({ [binary]: Buffer.from([255, 254]), [giant]: 'G'.repeat(MAX_FILE_BYTES + 1), [owner]: 'valid current original' })
  const pages = await f.evidence.readStartingPages([binary, giant, owner], { maxBytes: 32768, existingReads: [] }, freshSignal())
  assert.deepEqual(pages.map(page => page.path), [owner])
  await assert.rejects(f.evidence.read(binary, 0, 12000, freshSignal()), TypeError)
  await assert.rejects(f.evidence.read(giant, 0, 12000, freshSignal()), GitBlobSizeLimitError)
  for (const cancellation of [false, true]) {
    const fail = await fixture(), controller = new AbortController(), reason = Error(cancellation ? 'initial source cancelled' : 'real source error')
    fail.intercept(call => { if (call.path === owner) { if (cancellation) controller.abort(reason); else throw reason } })
    await assert.rejects(fail.evidence.readStartingPages([owner], { maxBytes: 32768, existingReads: [] }, controller.signal), error => error === reason)
  }
})

test('initial GRA source pages are an explicit official-runner option rather than a generic complete-snapshot opt-in', async () => {
  const { analyzeDshDesignAdvisory } = await import('../src/dsh-advisory-runner.ts')
  const { OFFICIAL_GROUNDING_PROFILE } = await import('../src/official-advisory-profiles.ts')
  const paths = ['design_files/current/current.json', 'design_files/related/related.json']
  const beforeStart = () => {}
  let disposed = 0
  const outcome = await analyzeDshDesignAdvisory({ parent: {}, provider: 'spawn', profile: OFFICIAL_GROUNDING_PROFILE,
    panelChange: 'Panel save /choice',
    input: { schemaVersion: 1, runId: 'initial-pages', resultId: 'initial-pages-result', pins: [{ source: 'design-commit', revision: COMMIT }], facetRefs: ['current'] },
    projectRoot: '/p', designFilesRoot: '/p/design_files', reviewCommit: COMMIT, initialEvidencePaths: paths, beforeStart,
    signal: freshSignal(), stillCurrent: () => true }, {
    async start(_provider, request) {
      assert.match(request.prompt[0].text, /Panel save \/choice/)
      assert.deepEqual(request.initialEvidencePaths, paths)
      assert.equal(request.beforeStart, beforeStart)
      assert.equal(request.includeSmallSnapshot, undefined)
      return { id: 'one-independent-review', result: Promise.resolve({ stopReason: 'completed', structured: { schemaVersion: 1, inconsistencies: [] } }),
        async dispose() { disposed++ } }
    },
  })
  assert.equal(outcome.status, 'produced'); assert.equal(disposed, 1)
})

test('initial GRA priority keeps the current owner and actual related pages ahead of large historical input', async () => {
  const owner = 'design_files/current/current.json', related = 'design_files/related/related.json'
  const old = 'design_files/previous/large.txt', small = 'design_files/previous/small.txt'
  const f = await fixture({ [owner]: 'CURRENT_'.repeat(250), [related]: 'RELATED_'.repeat(250),
    [old]: 'H'.repeat(40000), [small]: 'useful historical original' }, { withOids: true })
  const read = (path, offset, length) => {
    const text = f.blobs.get(path).toString('utf8'), bytes = f.blobs.get(path)
    return { path, offset, length, totalCharacters: text.length, offsetUnit: 'unicode-code-points',
      oid: createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'),
      content: text.slice(offset, offset + length), sourceCheckpoint: 'b'.repeat(40) }
  }
  const previous = { projectId: PROJECT, checkpoint: COMMIT,
    reads: [read(old, 0, 12000), read(old, 12000, 12000), read(old, 24000, 7000), read(small, 0, f.blobs.get(small).length)],
    stats: { hits: 4, invalid: 0, unselected: 0 } }
  const prepared = await prepareAdvisoryStartingInput(f.evidence, [owner, related], previous, freshSignal())
  assert.deepEqual(prepared.pages.map(page => page.path), [owner, related], 'current owner first, then only actual related locators')
  const pagesBytes = Buffer.byteLength(JSON.stringify({ checkpoint: COMMIT, files: prepared.pages }))
  const previousBytes = Buffer.byteLength(JSON.stringify(prepared.reusedEvidence))
  assert.ok(pagesBytes + previousBytes <= 32768)
  assert.deepEqual(prepared.reusedEvidence.reads.map(page => [page.path, page.offset]), [[old, 0], [old, 12000], [small, 0]])
  assert.equal(prepared.reusedEvidence.stats.unselected, 1)
  assert.ok(!('complete' in prepared) && !('covered' in prepared.reusedEvidence), 'unselected history is not a coverage claim')
  assert.equal((await f.evidence.read(old, 24000, 7000, freshSignal())).content, 'H'.repeat(7000))
  const generic = await prepareAdvisoryStartingInput(f.evidence, [], previous, freshSignal())
  assert.deepEqual(generic.pages, []); assert.equal(generic.reusedEvidence, previous, 'no starting paths leaves generic historical input unchanged')
})

test('starting evidence subtracts only the delivered prefix in the historical range’s own units', async () => {
  const owner = 'design_files/current/original.txt', raw = 'A'.repeat(11999) + '😀尾🚀'
  const f = await fixture({ [owner]: raw }, { withOids: true })
  const [page] = await f.evidence.readStartingPages([owner], { maxBytes: 32768, existingReads: [] }, freshSignal())
  for (const offsetUnit of ['unicode-code-points', 'utf16-code-units']) {
    const count = text => offsetUnit === 'unicode-code-points' ? Array.from(text).length : text.length
    const range = (offset, content) => ({ path: owner, oid: page.oid, sourceCheckpoint: 'b'.repeat(40),
      offsetUnit, offset, length: count(content), totalCharacters: count(raw), content })
    const end = count(page.content)
    const tail = range(end, '尾🚀')
    for (const read of [range(0, raw), range(11999, '😀尾🚀'), tail, range(0, page.content)]) {
      const previous = { projectId: PROJECT, checkpoint: COMMIT, reads: [Object.freeze(read)],
        stats: { hits: 1, invalid: 0, unselected: 0 } }
      const { reusedEvidence } = await prepareAdvisoryStartingInput(f.evidence, [owner], previous, freshSignal())
      const covered = read.offset + read.length <= end
      assert.deepEqual(reusedEvidence.reads, covered ? [] : [tail])
      assert.equal(reusedEvidence.stats.unselected, covered ? 1 : 0)
    }
  }
})

test('initial GRA priority excludes a current first page covered by a longer same-source historical range', async () => {
  const owner = 'design_files/current/current.json', raw = 'A'.repeat(11999) + '😀TAIL'
  const f = await fixture({ [owner]: raw }, { withOids: true })
  const [page] = await f.evidence.readStartingPages([owner], { maxBytes: 32768, existingReads: [] }, freshSignal())
  const covered = { path: owner, oid: page.oid, offset: 0, length: 12004, totalCharacters: 12004, offsetUnit: 'unicode-code-points' }
  for (const existing of [covered, { ...covered, length: raw.length, totalCharacters: raw.length, offsetUnit: 'utf16-code-units' }]) {
    assert.equal((await f.evidence.readStartingPages([owner], { maxBytes: 32768, existingReads: [existing] }, freshSignal())).length, 0)
  }
  for (const existing of [{ ...covered, length: 11999 }, { ...covered, offset: 12000, length: 4 },
    { ...covered, oid: 'b'.repeat(40) }, { ...covered, totalCharacters: 12005 }]) {
    assert.equal((await f.evidence.readStartingPages([owner], { maxBytes: 32768, existingReads: [existing] }, freshSignal())).length, 1)
  }
})

test('search hits can be read directly at the same Unicode offset, including long lines', async () => {
  const path = 'design_files/example/flow.html'
  const another = 'design_files/example/note.txt'
  const term = '😀必须填写原因'
  const preamble = '\uFEFF标题😀\r\n\n'
  const prefix = '文😀'.repeat(350)
  const { evidence } = await fixture({ [path]: preamble + prefix + term + '\n' + term, [another]: term })
  const result = await evidence.search(term, freshSignal())
  const first = Array.from(preamble + prefix).length
  const length = Array.from(term).length
  assert.equal(result.checkpoint, COMMIT)
  assert.deepEqual(result.matches.map(hit => [hit.path, hit.line, hit.offset]), [
    [path, 3, first], [path, 4, first + length + 1], [another, 1, 0],
  ])
  for (const hit of result.matches) {
    assert.ok(hit.text.includes(term))
    assert.ok(Array.from(hit.text).length <= 500)
    const read = await evidence.read(hit.path, hit.offset, length, freshSignal())
    assert.equal(read.content, term)
    assert.equal(read.checkpoint, result.checkpoint)
  }
})

test('literal hits name the owning JSON field, including array indices, without guessing from references', async () => {
  const file = 'design_files/flow.json'
  const data = { empty: [{}, []], processes: { 'P/1~': { exceptions: [{ handling: '😀 block submit' }] } },
    nodes: { 'N-015': { remarks: 'F-011 block submit' }, 'N-016': { remarks: 'history' } } }
  const text = JSON.stringify(data, null, 2)
  const f = await fixture({ [file]: text + '\n', 'design_files/plain.json': JSON.stringify(data),
    'design_files/invalid.json': '{\n"handling":"block submit"', 'design_files/other.txt': text })
  const hits = (await f.evidence.search('block submit', freshSignal())).matches
  const owners = hits.filter(hit => hit.path === file)
  assert.deepEqual(owners.map(hit => hit.pointer), ['/processes/P~11~0/exceptions/0/handling', '/nodes/N-015/remarks'])
  for (const hit of owners) {
    assert.equal(Array.from(text).slice(hit.offset, hit.offset + 12).join(''), 'block submit')
    assert.equal(hit.text, text.split('\n')[hit.line - 1])
  }
  assert.equal(hits.length, 6)
  assert.ok(hits.filter(hit => hit.path !== file).every(hit => !Object.hasOwn(hit, 'pointer')))
  assert.equal(f.calls.filter(c => c.kind === 'read' && c.path === file).length, 1)
})

test('a matching HTML label exposes nearby control and help without adding matches or reading again', async () => {
  const path = 'design_files/a.html'
  const label = '<label for="x">😀 Reason *</label>'
  const control = '<textarea id="x"></textarea>'
  const hint = '<small>Required for approval</small>'
  const next = '<label>Details *</label>'
  const data = [label, control, hint, next, '<input>', '<label>Other</label>'].join('\n')
  const f = await fixture({ [path]: data })
  const result = await f.evidence.search('Reason', freshSignal())
  assert.deepEqual(result.matches, [{ path, line: 1, offset: Array.from(label.split('Reason')[0]).length,
    text: label, following: control + '\n' + hint }])
  assert.equal(f.calls.filter(c => c.kind === 'read' && c.path === path).length, 1)
  const other = (await f.evidence.search('Details', freshSignal())).matches[0]
  assert.doesNotMatch(other.following ?? '', /Other/)
  const hits = (await f.evidence.search('Required', freshSignal())).matches
  assert.equal(hits.length, 1)
  assert.equal(hits[0].line, 3)
  assert.equal(hits[0].text, hint)
  assert.ok(!Object.hasOwn(hits[0], 'following'))
})

test('label context stays bounded and does not repeat hits or extend other sources', async () => {
  const label = '<label>Name</label>'
  const f = await fixture({
    'design_files/long.html': [label, '<input>', '😀'.repeat(500)].join('\n'),
    'design_files/also.html': [label, '<input placeholder="Name">', 'Name is required'].join('\n'),
    'design_files/other.txt': [label, '<input>', 'help'].join('\n'),
  })
  const { matches } = await f.evidence.search('Name', freshSignal())
  assert.equal(matches.length, 5)
  for (const hit of matches) {
    assert.ok(Array.from(hit.text + (hit.following ?? '')).length <= 500)
    assert.ok(!Object.hasOwn(hit, 'following'))
  }
})

test('consistency search locates the quoted field id in the same file without inferring a binding or reading again', async () => {
  const path = 'design_files/new-form.html'
  const form = ['😀', '<label for="transfer-id">Transfer reference</label>', '<input id="transfer-id">',
    '<small>Required</small>', '<script>']
  const script = ["const ref = document.getElementById('transfer-id')", 'apply.disabled = !ref.value',
    'apply.onclick = () => {', '  if (!ref.value) return', '  save(ref.value)', '}']
  const data = [...form, ...script, '</script>', '<p>Unrelated</p>'].join('\n')
  const f = await fixture({ [path]: data })
  const plain = await f.evidence.search('Transfer reference', freshSignal())
  const review = await f.evidence.search('Transfer reference', freshSignal(), { includeFieldContext: true })
  const [{ fieldIdContext, ...hit }] = review.matches
  assert.deepEqual(fieldIdContext, { line: 6, offset: Array.from(form.join('\n') + '\n').length, text: script.join('\n') })
  assert.equal(review.matches.length, 1)
  assert.deepEqual(hit, plain.matches[0])
  assert.equal(hit.offset, Array.from(data.slice(0, data.indexOf('Transfer'))).length)
  assert.equal(f.calls.filter(c => c.kind === 'read' && c.path === path).length, 1)
})

test('placeholder and help matches leave the field lookup reachable without repeating literal hits', async () => {
  const path = 'design_files/details.html'
  const label = '<label for="ref">Reference</label>'
  const lookup = 'const ref = document.getElementById("ref");'
  for (const [control, help] of [
    ['<input id="ref" placeholder="Reference">', '<small>Optional</small>'],
    ['<input id="ref">', '<small>Reference is optional</small>'],
    ['<input id="ref" placeholder="Reference">', '<small>Reference is optional</small>'],
  ]) {
    const lines = [label, control, help, '<script>', lookup, '</script>']
    const f = await fixture({ [path]: lines.join('\n') })
    const plain = await f.evidence.search('Reference', freshSignal())
    const review = await f.evidence.search('Reference', freshSignal(), { includeFieldContext: true })
    const [{ fieldIdContext, adjacent, ...first }, ...rest] = review.matches
    assert.deepEqual([first, ...rest], plain.matches)
    assert.equal(fieldIdContext?.text, lookup)
    assert.equal(fieldIdContext.line, 5)
    assert.equal(first.following, undefined)
    assert.deepEqual(adjacent ?? [], [control, help].flatMap((text, i) =>
      text.includes('Reference') ? [] : [{ line: i + 2, text }]))
    assert.equal(f.calls.filter(c => c.kind === 'read' && c.path === path).length, 1)
  }
})

test('field id context stays bounded and skips ambiguous ids, overlapping hits and unrelated files', async () => {
  const label = '<label for="code">Access code</label>\n<input id="code">\n<small>Enter it</small>'
  const line = 'let control = document.getElementById("code");'
  const search = async entries => (await fixture(entries)).evidence.search('Access code', freshSignal(), { includeFieldContext: true })
  for (const data of [label + '\n' + line, label + '\n<input id="code">\n<script>\n' + line,
    label.replace('id="code"', 'id="other"') + '\n<script>\n' + line,
    label + '\n<script>\n' + line + '\n' + line, label + '\n<script>\n// ' + line,
    label + '\n<script>\n' + line + ' // Access code',
    label + '\n<script>\n' + line + '😀'.repeat(512)]) {
    const { matches } = await search({ 'design_files/a.html': data, 'design_files/b.html': '<script>\n' + line })
    assert.ok(matches.every(hit => !Object.hasOwn(hit, 'fieldIdContext')))
  }
  const long = label + '\n<script>\n' + line + '\n' + ('// ' + '😀'.repeat(48) + '\n').repeat(30)
  const { matches } = await search({ 'design_files/a.html': long, 'design_files/b.html': long })
  assert.equal(matches.filter(hit => hit.fieldIdContext).length, 1)
  const { text } = matches[0].fieldIdContext
  assert.ok(text.startsWith(line) && Buffer.byteLength(text) <= 768)
  assert.ok(long.includes(text + '\n'))
})

test('optional literal preparation cannot consume the budget of a later targeted read', async () => {
  const large = Buffer.alloc(MAX_FILE_BYTES, 120)
  const last = 'design_files/z/detail.html'
  const f = await fixture({ ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['design_files/' + i + '.txt', large])),
    [last]: 'Specific evidence' })
  assert.equal(await f.evidence.search('missing', freshSignal(), { includeFieldContext: true, preparation: true }), undefined)
  assert.equal((await f.evidence.read(last, 0, 100, freshSignal())).content, 'Specific evidence')
  assert.equal(f.reads().filter(r => r.path === last).length, 1)
  assert.ok(f.reads().length <= 3)
})
