import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, get } from 'node:http'
import { mkdtemp, mkdir, open, writeFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArtifactMedia, artifactRange } from '../src/artifact-media.mjs'
const { register } = await import('tsx/esm/api'); register()
const { openRegularFile } = await import('../../core/src/worktree-file-digest.ts')
const { resolveConfinedFilePath } = await import('../../core/src/confined-fs.ts')

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'companion-media-'))
  await mkdir(join(root, 'shots'))
  const path = join(root, 'shots/take.mp4'), file = await open(path, 'wx')
  await file.truncate(80 * 1024 * 1024)
  await file.write(Buffer.from('FRAME'), 0, 5, 40 * 1024 * 1024)
  await file.close()
  let chunks = 0, opened = 0, closed = 0
  const media = createArtifactMedia({ prefix: '/media/test/', open: async (relative, signal) => {
    const file = await openRegularFile(await resolveConfinedFilePath(root, relative), signal)
    if (!file) return undefined
    opened++
    return { ...file, close: async () => { closed++; await file.close() }, async *chunks(...args) {
      for await (const chunk of file.chunks(...args)) { chunks++; yield chunk }
    } }
  } })
  const server = createServer(async (req, res) => { if (!await media.serve(req, res)) { res.writeHead(404); res.end() } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  t.after(async () => { media.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }) })
  return { root, path, media, origin, counts: () => ({ chunks, opened, closed }) }
}

test('80MiB media resolves without body reads and seeking transfers only requested bytes', async t => {
  const f = await fixture(t)
  const resource = await f.media.resolve({ path: 'shots/take.mp4', revision: 'worktree:live' })
  assert.equal(resource.byteLength, 80 * 1024 * 1024)
  assert.equal(f.counts().chunks, 0, 'preparing the URL must not preload the media')
  const response = await fetch(f.origin + resource.url, { headers: { Range: 'bytes=41943040-41943044' } })
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('Content-Range'), 'bytes 41943040-41943044/83886080')
  assert.equal(await response.text(), 'FRAME')
  assert.equal(f.counts().chunks, 1)
  const invalid = await fetch(f.origin + resource.url, { headers: { Range: 'bytes=90000000-' } })
  assert.equal(invalid.status, 416)
  assert.equal(invalid.headers.get('Content-Range'), 'bytes */83886080')
  const head = await fetch(f.origin + resource.url, { method: 'HEAD', headers: { Range: 'bytes=0-4', 'If-Range': '"unknown"' } })
  assert.equal(head.status, 200, 'unverified If-Range serves the complete pinned representation')
  assert.equal(head.headers.get('Content-Length'), '83886080')
  assert.equal(f.counts().opened, f.counts().closed)
})

test('same-path replacement invalidates the old resource instead of mixing seek versions', async t => {
  const f = await fixture(t)
  const old = await f.media.resolve({ path: 'shots/take.mp4' })
  await writeFile(join(f.root, 'new.mp4'), 'replacement')
  await rename(join(f.root, 'new.mp4'), f.path)
  const changed = await fetch(f.origin + old.url, { headers: { Range: 'bytes=0-2' } })
  assert.equal(changed.status, 409)
  const current = await f.media.resolve({ path: 'shots/take.mp4' })
  assert.notEqual(current.url, old.url)
  const response = await fetch(f.origin + current.url, { headers: { Range: 'bytes=0-2' } })
  assert.equal(await response.text(), 'rep')
  const crossSite = await fetch(f.origin + current.url, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
  assert.equal(crossSite.status, 403)
  await assert.rejects(f.media.resolve({ path: '../outside.mp4' }), /inside design_files/)
  await assert.rejects(f.media.resolve({ path: 'shots/take.mp4', revision: 'abcdef' }), /live project/)
})

test('client disconnect and service close release owned file handles', async t => {
  const f = await fixture(t), resource = await f.media.resolve({ path: 'shots/take.mp4' })
  await new Promise((resolve, reject) => {
    const request = get(f.origin + resource.url, response => response.once('data', () => { request.destroy(); resolve() }))
    request.once('error', error => { if (error.code !== 'ECONNRESET') reject(error) })
  })
  for (let i = 0; i < 50 && f.counts().opened !== f.counts().closed; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.counts().opened, f.counts().closed)
  f.media.close()
  assert.equal((await fetch(f.origin + resource.url)).status, 410)
})

test('single HTTP ranges reject ambiguous or unrepresentable ranges', () => {
  assert.deepEqual(artifactRange('bytes=-5', 20), { start: 15, end: 19, partial: true })
  assert.deepEqual(artifactRange('bytes=10-', 20), { start: 10, end: 19, partial: true })
  for (const value of ['bytes=0-1,3-4', 'bytes=-0', 'bytes=30-', 'bytes=3-1', 'bytes=99999999999999999999-']) assert.equal(artifactRange(value, 20), undefined)
})
