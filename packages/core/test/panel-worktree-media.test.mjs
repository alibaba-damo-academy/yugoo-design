import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, open, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { register } = await import('tsx/esm/api'); register()
const { projectWorktreeDesign, projectWorktreeDisplay } = await import('../src/panel-worktree.ts')
const { DesignFilesStore } = await import('../src/design-files.ts')
const { digestWorktreeFile, digestRegularFile, readRegularFileBounded, openRegularFile } = await import('../src/worktree-file-digest.ts')

const MiB = 1024 * 1024
const skills = [{ name: 'media', metadata: { panelYaml: 'existing-shared-panel' } }]
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'panel-media-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'media'))
  await writeFile(join(root, 'media/media.json'), '{"title":"Media references"}')
  const store = new DesignFilesStore({
    readText: async path => { try { return await readFile(path, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e } },
    writeText: async () => assert.fail('projection must not write'),
    digestFile: digestRegularFile, readBytesBounded: readRegularFileBounded,
    readBytes: async () => assert.fail('live artifacts must not use whole-file reads'),
  }, {}, root)
  const digests = [], actualDigest = store.digestWorktreeFile.bind(store)
  store.digestWorktreeFile = path => { digests.push(path); return actualDigest(path) }
  return { root, store, digests }
}
async function sparse(path, bytes) {
  const handle = await open(path, 'wx')
  try { await handle.truncate(bytes); await handle.write(Buffer.from('actual artifact bytes'), 0, 21, bytes - 21) }
  finally { await handle.close() }
}

test('first display reads no media and never supplies a fabricated evidence revision', async t => {
  const { root, store, digests } = await fixture(t)
  await sparse(join(root, 'media/large.mp4'), 80 * MiB)
  store.digestWorktreeFile = () => assert.fail('first display must not await or hash media')
  const display = await projectWorktreeDisplay(store, {}, skills, 'base')
  assert.equal(display.kind, 'display')
  assert.match(display.revision, /^display:/)
  assert.equal(display.evidenceRevision, '')
  assert.equal(display.design.media.state.title, 'Media references')
  assert.match(display.fileVersions['media/large.mp4'], /^metadata:/)
  assert.equal(display.fileDigests.has('media/large.mp4'), false)
  assert.deepEqual(digests, [])
})

test('open media previews do not block canonical records or exact fingerprints', async t => {
  const { root, store } = await fixture(t)
  await writeFile(join(root, 'media/one.mp4'), 'one')
  await writeFile(join(root, 'media/two.mp4'), 'two')
  const handles = await Promise.all(['one', 'two'].map(name => openRegularFile(join(root, `media/${name}.mp4`))))
  try {
    const signal = AbortSignal.timeout(2000)
    const display = await projectWorktreeDisplay(store, {}, skills, 'base', undefined, signal)
    assert.equal(display.design.media.state.title, 'Media references')
    assert.deepEqual(display.displayErrors, {})
    assert.equal((await digestRegularFile(join(root, 'media/one.mp4'), signal)).sha256, sha('one'))
  } finally { await Promise.all(handles.map(handle => handle.close())) }
})

test('an unchanged canonical record recovers from a transient display read failure', async t => {
  const { store } = await fixture(t)
  const read = store.readWorktreeText.bind(store)
  store.readWorktreeText = async () => { throw Error('Transient read failure') }
  const first = await projectWorktreeDisplay(store, {}, skills, 'base')
  assert.equal(first.design.media, undefined)
  assert.match(first.displayErrors['media/media.json'], /Transient/)
  store.readWorktreeText = read
  const recovered = await projectWorktreeDisplay(store, {}, skills, 'base', first)
  assert.equal(recovered.metadataFingerprint, first.metadataFingerprint, 'recovery must not require touching the file')
  assert.equal(recovered.design.media.state.title, 'Media references')
  assert.deepEqual(recovered.displayErrors, {})
})

test('queued fingerprint cancellation releases its place without blocking small reads', async t => {
  const { root } = await fixture(t)
  const { acquireFileRead } = await import('../src/file-read-budget.ts')
  const releases = [await acquireFileRead(), await acquireFileRead()]
  const controller = new AbortController()
  try {
    const waiting = digestRegularFile(join(root, 'media/media.json'), controller.signal)
    controller.abort(Error('Caller cancelled queued fingerprint'))
    await assert.rejects(waiting, /Caller cancelled queued fingerprint/)
    assert.match(Buffer.from(await readRegularFileBounded(join(root, 'media/media.json'), MiB)).toString(), /Media references/)
  } finally { releases.forEach(release => release()) }
  assert.ok((await digestRegularFile(join(root, 'media/media.json'))).sha256)
})

test('Core Remote passes its existing cancellation signal into artifact fingerprinting', async () => {
  const { DesignPanelRemote } = await import('../src/panel-remote.ts')
  const remote = Object.create(DesignPanelRemote.prototype)
  const controller = new AbortController()
  const store = {
    listWorktreeFiles: async () => [{ path: 'media/take.mp4', size: 80 * MiB, mtimeMs: 1, ctimeMs: 1, ino: 1 }],
    readWorktreeText: async () => assert.fail('no canonical in this cancellation fixture'),
    readWorktreeBytes: async () => assert.fail('streaming digest is required'),
    digestWorktreeFile: async (_path, signal) => {
      assert.equal(signal, controller.signal, 'the Remote must not drop the caller signal')
      controller.abort(Error('Caller cancelled active fingerprint'))
      signal.throwIfAborted()
    },
  }
  remote.worktreeProjections = new Map()
  remote.design = {
    withWorkspaceRead: (_agent, _signal, operation) => operation(),
    selectedProjectForAgent: async () => ({ projectId: 'isolated-media-project' }),
    readProjectWorkspaceSnapshot: async () => ({ checkpoint: 'base', design: {} }),
    displayFilesForProject: async () => store,
  }
  await assert.rejects(remote.readWorkspace({ id: 'isolated-agent' }, controller.signal), /Caller cancelled active fingerprint/)
})

test('one corrupt Bundle or linked artifact leaves other records readable and exact evidence fails closed', async t => {
  const { root, store } = await fixture(t)
  await mkdir(join(root, 'other'))
  await writeFile(join(root, 'other/other.json'), '{')
  await symlink(join(root, 'media/media.json'), join(root, 'media/linked.png'))
  const display = await projectWorktreeDisplay(store, {}, [...skills, { name: 'other' }], 'base')
  assert.equal(display.design.media.state.title, 'Media references')
  assert.equal(display.design.other, undefined)
  assert.match(display.displayErrors['other/other.json'], /invalid/)
  assert.match(display.displayErrors['media/linked.png'], /symbolic link/)
  await assert.rejects(projectWorktreeDesign(store, {}, skills, 'base'), /symbolic link/)
})

test('stream capability is explicit; a restricted filesystem is never bypassed by the store', async t => {
  const { root } = await fixture(t)
  await writeFile(join(root, 'media/private.txt'), 'must not be read by an implicit Node path')
  const restricted = new DesignFilesStore({ readText: async () => undefined, writeText: async () => {} }, {}, root)
  assert.equal(restricted.supportsStreamingDigest, false)
  await assert.rejects(restricted.digestWorktreeFile('media/private.txt'), /require digestFile/)
})

test('bounded reads preflight bytes and abort closes the streaming handle', async t => {
  const { root } = await fixture(t)
  const file = join(root, 'media/large.mp4')
  await sparse(file, 80 * MiB)
  await assert.rejects(readRegularFileBounded(file, MiB), /preview.*budget/)
  const controller = new AbortController()
  controller.abort(new Error('cancelled by navigation'))
  await assert.rejects(digestRegularFile(file, controller.signal), /cancelled by navigation/)
})

test('an exhausted artifact listing cannot hide another Bundle canonical record', async t => {
  const { root, store } = await fixture(t)
  await mkdir(join(root, 'aaa'))
  await writeFile(join(root, 'aaa/aaa.json'), '{"title":"Many artifacts"}')
  for (let i = 0; i < 10005; i += 100) await Promise.all(Array.from({ length: Math.min(100, 10005 - i) }, (_, n) => writeFile(join(root, `aaa/file-${i + n}.bin`), '')))
  const display = await projectWorktreeDisplay(store, {}, [{ name: 'aaa' }, ...skills], 'base')
  assert.equal(display.design.aaa.state.title, 'Many artifacts')
  assert.equal(display.design.media.state.title, 'Media references')
  assert.ok(Object.values(display.displayErrors).some(error => error.includes('incomplete')))
  await assert.rejects(projectWorktreeDesign(store, {}, skills, 'base'), /inventory limit/)
})

test('a project with more than64MiB of ordinary artifacts opens and keeps exact per-file identity', async t => {
  const { root, store, digests } = await fixture(t)
  await sparse(join(root, 'media/one.bin'), 34 * MiB)
  await sparse(join(root, 'media/two.bin'), 34 * MiB)
  let snapshot = await projectWorktreeDesign(store, {}, skills, 'base')
  assert.equal(snapshot.design.media.state.title, 'Media references')
  assert.equal(snapshot.fileDigests.get('media/one.bin').bytes, 34 * MiB)
  assert.equal(snapshot.fileDigests.get('media/two.bin').sha256, sha(await readFile(join(root, 'media/two.bin'))))
  assert.deepEqual(digests, ['media/one.bin', 'media/two.bin'])
  digests.length = 0
  assert.equal(await projectWorktreeDesign(store, {}, skills, 'base', snapshot), snapshot)
  assert.deepEqual(digests, [], 'an unchanged poll does not reread videos')
  const before = snapshot, handle = await open(join(root, 'media/two.bin'), 'r+')
  try { await handle.write(Buffer.from('repair'), 0, 6, 3) } finally { await handle.close() }
  snapshot = await projectWorktreeDesign(store, {}, skills, 'base', snapshot)
  assert.notEqual(snapshot.revision, before.revision)
  assert.notEqual(snapshot.evidenceRevision, before.evidenceRevision)
  assert.deepEqual(digests, ['media/two.bin'], 'repair invalidates only the changed artifact')
  assert.equal(snapshot.fileDigests.get('media/two.bin').sha256, sha(await readFile(join(root, 'media/two.bin'))))
  await rm(join(root, 'media/two.bin'))
  snapshot = await projectWorktreeDesign(store, {}, skills, 'base', snapshot)
  assert.equal(snapshot.fileDigests.has('media/two.bin'), false)
  assert.equal(snapshot.fileCache.has('media/two.bin'), false)
})

test('one artifact larger than64MiB is fingerprinted with bounded chunks and no whole-file read', async t => {
  const { root, store } = await fixture(t), path = join(root, 'media/large.bin')
  await sparse(path, 80 * MiB)
  const expected = sha(await readFile(path))
  const handle = await open(path, 'r'), proto = Object.getPrototypeOf(handle), read = proto.read, chunks = []
  await handle.close()
  t.mock.method(proto, 'readFile', () => assert.fail('must not buffer the entire artifact'))
  t.mock.method(proto, 'read', function (buffer, ...args) { chunks.push(buffer.byteLength); return read.call(this, buffer, ...args) })
  const snapshot = await projectWorktreeDesign(store, {}, skills, 'base')
  assert.equal(snapshot.fileDigests.get('media/large.bin').sha256, expected)
  assert.ok(chunks.length > 80)
  assert.ok(Math.max(...chunks) <= 256 * 1024, 'bounded transient memory, independent of file or project size')
})

test('streamed and existing bounded-byte readers produce the same evidence revision', async t => {
  const { root, store } = await fixture(t)
  await writeFile(join(root, 'media/reference.txt'), 'same canonical source bytes')
  const streamed = await projectWorktreeDesign(store, {}, skills, 'base')
  const bounded = await projectWorktreeDesign({
    listWorktreeFiles: () => store.listDisplayFiles(['media']),
    readWorktreeText: path => store.readWorktreeText(path),
    readWorktreeBytes: path => readFile(join(root, path)),
  }, {}, skills, 'base')
  assert.equal(streamed.revision, bounded.revision)
  assert.equal(streamed.evidenceRevision, bounded.evidenceRevision)
  assert.deepEqual(streamed.fileDigests, bounded.fileDigests)
})

test('path, symlink and concurrent-write failures cannot become accepted digests', async t => {
  const { root } = await fixture(t), outside = join(root, 'outside.bin'), path = join(root, 'media/changing.bin')
  await writeFile(outside, 'not a referenced artifact')
  await symlink(outside, join(root, 'media/linked.bin'))
  await assert.rejects(digestWorktreeFile(root, 'media/linked.bin'), /symbolic link/)
  await assert.rejects(digestWorktreeFile(root, '../outside.bin'), /inside design_files/)
  assert.equal(await digestWorktreeFile(root, 'media/missing.bin'), undefined)
  await sparse(path, 2 * MiB)
  const handle = await open(path, 'r'), proto = Object.getPrototypeOf(handle), read = proto.read
  await handle.close()
  let mutated = false
  t.mock.method(proto, 'read', async function (...args) {
    const result = await read.apply(this, args)
    if (!mutated) { mutated = true; await writeFile(path, 'changed during the read') }
    return result
  })
  await assert.rejects(digestWorktreeFile(root, 'media/changing.bin'), /changed while reading/)
})

test('canonical JSON parsing remains bounded before reads and across Bundle states', async () => {
  const file = { path: 'media/media.json', size: MiB + 1, mtimeMs: 1, ctimeMs: 1, ino: 1 }
  const store = { listWorktreeFiles: async () => [file], readWorktreeText: async () => assert.fail('oversized state must fail before allocation'), readWorktreeBytes: async () => undefined }
  await assert.rejects(projectWorktreeDesign(store, {}, skills, 'base'), /state too large/)
  const text = JSON.stringify({ text: 'x'.repeat(MiB - 32) })
  store.listWorktreeFiles = async () => Array.from({ length: 65 }, (_, i) => ({ ...file, path: `b${i}/b${i}.json`, size: text.length }))
  store.readWorktreeText = async () => text
  await assert.rejects(projectWorktreeDesign(store, {}, [], 'base'), /worktree Bundle states exceed/)
})

test('the streamed store read still enforces project read authority', async t => {
  const { root } = await fixture(t)
  const store = new DesignFilesStore({ readText: async () => undefined, writeText: async () => {} }, {}, root, {
    read: async () => { throw Error('selected project changed') }, mutate: async () => assert.fail('no writes'),
  })
  await assert.rejects(store.digestWorktreeFile('media/media.json'), /selected project changed/)
})
