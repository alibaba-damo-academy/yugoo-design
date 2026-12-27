import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { readDesignGit, designGitReadArguments } from '../src/design-git-read.ts'
import { GitVersioning } from '../src/git.ts'
import { executeNativeGit } from '../src/git-native.ts'
import { nativeGitOperation } from '../src/git-native-operation.ts'

const head = 'a'.repeat(40), old = 'b'.repeat(40), projectId = 'project-one'
function fixture() {
  const calls = []
  const git = new Proxy({
    head: async () => head,
    isAncestor: async (from, to) => from === old && to === head,
    historyAt: async () => [],
    commitMessageAt: async () => 'Complete message\n\nFull body\n',
    diffCommit: async () => '+current\n',
    diffBetween: async () => '-before\n+after\n',
    listEntriesAt: async () => [],
    readBytesAt: async () => Buffer.from('committed file\n'),
    blobOidAt: async () => 'c'.repeat(40),
  }, { get(target, name) { return typeof target[name] === 'function' ? (...args) => { calls.push([name, ...args]); return target[name](...args) } : target[name] } })
  return { git, projectId, calls, status: async () => ({ head, porcelain: '' }) }
}

test('complete diff and historical text round trip through pinned Unicode-safe pages', async () => {
  const f = fixture(), text = 'x'.repeat(16383) + '😀' + '中文\n'.repeat(18000)
  f.git.diffBetween = async () => text
  f.git.readBytesAt = async () => Buffer.from(text)
  for (const action of ['diff', 'read']) {
    let offset = 0, assembled = '', count = 0
    do {
      const result = await readDesignGit(f, { action, checkpoint: old, project: projectId,
        ...(action === 'diff' ? { from: head } : {}), path: 'design_files/example/content.json', offset })
      assert.equal(result.checkpoint, old)
      assert.equal(result.page.offsetUnit, 'utf16-code-units')
      assert.ok(result.text.length <= 16384)
      assert.equal(result.text.includes('\uFFFD'), false)
      assembled += result.text; count++
      if (result.page.complete) { assert.equal(result.page.nextOffset, null); break }
      offset = result.page.nextOffset
    } while (count < 20)
    assert.equal(assembled, text)
    assert.ok(count > 1)
  }
})

test('history pages retain the original commit when HEAD advances and expose further entries', async () => {
  const f = fixture()
  const entries = Array.from({ length: 120 }, (_, n) => ({ commit: n.toString(16).padStart(40, '0'), subject: String(n), committedAt: '2026-10-16T00:00:00Z' }))
  f.git.historyAt = async (commit, limit, path, _signal, offset) => {
    assert.equal(commit, old); assert.equal(path, 'design_files/example'); return entries.slice(offset, offset + limit)
  }
  let offset = 0, read = []
  do {
    const result = await readDesignGit(f, { action: 'history', checkpoint: old, path: 'design_files/example', offset, limit: 50 })
    read.push(...result.entries)
    if (result.page.complete) break
    offset = result.page.nextOffset
  } while (read.length < 150)
  assert.deepEqual(read, entries)
  assert.equal(f.calls.some(([name]) => ['publish', 'commit', 'spawn'].includes(name)), false)
})

test('tool input rejects mutation, arbitrary roots, traversal, symbolic revisions and unpinned pages before reading', async () => {
  const f = fixture()
  for (const args of [
    { action: 'commit' }, { action: 'rollback' }, { action: 'status', root: '/other' },
    { action: 'read', path: '../outside' }, { action: 'read', path: 'C:/private' },
    { action: 'read', path: '.GIT/config' }, { action: 'read', path: 'a\\b' },
    { action: 'read' }, { action: 'diff', checkpoint: 'HEAD~1' },
    { action: 'diff', offset: 1 }, { action: 'diff', path: 'a' },
    { action: 'history', limit: 51 }, { action: 'history', offset: -1 },
    { action: 'status', from: old }, { action: 'message', path: 'a' },
    { action: 'read', path: 'a', project: 'other' },
  ]) await assert.rejects(readDesignGit(f, args))
  assert.equal(f.calls.length, 0)
  assert.deepEqual(designGitReadArguments({ action: 'read', path: 'design_files/a.json' }), { action: 'read', path: 'design_files/a.json' })
})

test('list metadata remains bounded and scoped without exposing repository internals', async () => {
  const f = fixture()
  f.git.listEntriesAt = async (checkpoint, _signal, maxBytes, path) => {
    assert.equal(checkpoint, head); assert.equal(maxBytes, 2 << 20)
    assert.equal(path, 'design_files', 'scope must reach traversal before its metadata budget')
    return [{ path: 'project.json' }, { path: 'design_files/a.json' }, { path: 'design_files/sub/b.json' }]
  }
  const first = await readDesignGit(f, { action: 'list', path: 'design_files', limit: 1 })
  assert.deepEqual(first.entries, [{ path: 'design_files/a.json' }])
  assert.equal(first.page.complete, false)
  const second = await readDesignGit(f, { action: 'list', path: 'design_files', limit: 1, offset: first.page.nextOffset, checkpoint: first.checkpoint })
  assert.deepEqual(second.entries, [{ path: 'design_files/sub/b.json' }]); assert.equal(second.page.complete, true)
})

test('historical reads reject unsupported bytes before capture and never pretend binary data is text', async () => {
  const f = fixture()
  f.git.readBytesAt = async (_commit, _path, _signal, maxBytes) => { assert.equal(maxBytes, 16 << 20); return Buffer.from([0, 255]) }
  const value = await readDesignGit(f, { action: 'read', checkpoint: old, path: 'design_files/image.bin' })
  assert.equal(value.kind, 'binary'); assert.equal(value.contentIncluded, false); assert.equal(value.text, undefined)
  f.git.readBytesAt = async () => { throw Error('blob size exceeds bound') }
  await assert.rejects(readDesignGit(f, { action: 'read', path: 'design_files/large.txt' }), /exceeds/)
  f.git.readBytesAt = async () => undefined
  assert.equal((await readDesignGit(f, { action: 'read', path: 'design_files/missing' })).found, false)
})

test('live status rejects changing HEAD, historical status and out-of-history commit pins', async () => {
  const f = fixture()
  assert.equal((await readDesignGit(f, { action: 'status' })).live, true)
  f.status = async () => ({ head: old, porcelain: ' M state.json' })
  await assert.rejects(readDesignGit(f, { action: 'status' }), /changed/)
  await assert.rejects(readDesignGit(f, { action: 'status', checkpoint: old }), /historical/)
  await assert.rejects(readDesignGit(f, { action: 'message', checkpoint: 'd'.repeat(40) }), /outside/)
  await assert.rejects(readDesignGit(f, { action: 'diff', from: 'd'.repeat(40) }), /outside/)
})

test('live status preserves small complete observations and bounds a 49 KiB preview without a live cursor', async () => {
  const f = fixture()
  for (const porcelain of ['', ' M design_files/中文.json\n']) {
    f.status = async () => ({ head, porcelain })
    assert.deepEqual(await readDesignGit(f, { action: 'status' }), {
      project: projectId, checkpoint: head, action: 'status', head, porcelain,
      dirty: porcelain !== '', live: true, complete: true,
    })
  }
  // Same scale as the observed response; the original private status bytes are not retained.
  for (const minimumBytes of [49 * 1024, 300 * 1024]) {
    const records = []
    for (let n = 0, bytes = 0; bytes < minimumBytes; n++) {
      const record = ` M design_files/items/item-${String(n).padStart(5, '0')}.json\n`
      records.push(record); bytes += Buffer.byteLength(record)
    }
    const porcelain = records.join('')
    f.status = async () => ({ head, porcelain })
    const result = await readDesignGit(f, { action: 'status' })
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 16384, 'budget includes JSON encoding and metadata')
    assert.equal(result.dirty, true)
    assert.equal(result.live, true)
    assert.equal(result.complete, false)
    assert.equal(result.truncated, true)
    assert.equal(result.page, undefined)
    assert.equal(result.nextOffset, undefined)
    assert.equal(result.truncation.totalEntries, records.length)
    assert.ok(result.truncation.returnedEntries > 0)
    assert.ok(result.truncation.returnedEntries < records.length)
    assert.equal(result.porcelain, records.slice(0, result.truncation.returnedEntries).join(''))
    assert.equal(result.truncation.totalPorcelainBytes, Buffer.byteLength(porcelain))
    assert.equal(result.truncation.returnedPorcelainBytes, Buffer.byteLength(result.porcelain))
    assert.match(result.followUp.workingTree, /Host.*file tools/u)
    assert.match(result.followUp.workingTree, /no continuation/u)
    assert.match(result.followUp.committed.instructions, /not.*uncommitted/u)
    assert.deepEqual(result.followUp.committed.list, { action: 'list', project: projectId, checkpoint: head })
  }
  await assert.rejects(readDesignGit(f, { action: 'status', offset: 1, checkpoint: head }), /no stable pagination/u)
})

test('status JSON byte budget preserves escaped Unicode records and complete NUL rename pairs', async () => {
  const f = fixture()
  const unicodeRecords = Array.from({ length: 500 }, (_, n) => ` M "design_files/中文😀\\\\name-${n}.json"\n`)
  f.status = async () => ({ head, porcelain: unicodeRecords.join('') })
  const unicode = await readDesignGit(f, { action: 'status' })
  assert.ok(Buffer.byteLength(JSON.stringify(unicode)) <= 16384)
  assert.equal(unicode.porcelain, unicodeRecords.slice(0, unicode.truncation.returnedEntries).join(''))
  assert.equal(unicode.porcelain.includes('\uFFFD'), false)

  const prefix = Array.from({ length: 350 }, (_, n) => `?? design_files/a-${String(n).padStart(4, '0')}.json\0`)
  const rename = `R  design_files/${'dir/'.repeat(850)}新😀.json\0design_files/${'old/'.repeat(850)}旧\nname.json\0`
  const suffix = '?? design_files/after.json\0'
  const porcelain = prefix.join('') + rename + suffix
  f.status = async () => ({ head, porcelain })
  const nul = await readDesignGit(f, { action: 'status' })
  assert.ok(Buffer.byteLength(JSON.stringify(nul)) <= 16384)
  assert.equal(nul.truncation.totalEntries, prefix.length + 2, 'rename has two paths but one status entry')
  assert.equal(nul.truncation.returnedEntries, prefix.length)
  assert.equal(nul.porcelain, prefix.join(''), 'never return only the first path of a rename')

  f.status = async () => ({ head, porcelain: rename + prefix.join('') + suffix })
  const firstRename = await readDesignGit(f, { action: 'status' })
  assert.ok(firstRename.porcelain.startsWith(rename), 'an included rename retains both exact paths')
  assert.ok(Buffer.byteLength(JSON.stringify(firstRename)) <= 16384)
})

test('a status record larger than the encoded budget never becomes a partial record or a clean worktree', async () => {
  const f = fixture()
  // Each path is below 4 KiB, but JSON escaping makes the two-path entry exceed the response budget.
  const directory = `${'\u0001'.repeat(180)}/`.repeat(22)
  const porcelain = `R  ${directory}new.json\0${directory}old.json\0`
  assert.ok(Buffer.byteLength(JSON.stringify({ porcelain })) > 16384)
  f.status = async () => ({ head, porcelain })
  const result = await readDesignGit(f, { action: 'status' })
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 16384)
  assert.equal(result.porcelain, '')
  assert.equal(result.dirty, true)
  assert.equal(result.complete, false)
  assert.equal(result.truncated, true)
  assert.equal(result.truncation.totalEntries, 1)
  assert.equal(result.truncation.returnedEntries, 0)
})

test('directory filters normalize trailing slashes and root aliases consistently before Git traversal', async () => {
  const f = fixture()
  f.git.listEntriesAt = async (_checkpoint, _signal, _maxBytes, path) => path === undefined
    ? [{ path: 'project.json' }] : [{ path: `${path}/a.json` }]
  for (const action of ['list', 'history', 'diff']) {
    for (const path of ['', '.']) {
      const input = { action, path }
      assert.deepEqual(designGitReadArguments(input), { action })
      const result = await readDesignGit(f, input)
      assert.equal(result.path, undefined)
      if (action === 'list') assert.deepEqual(result.entries, [{ path: 'project.json' }])
      assert.equal(input.path, path, 'normalization must not mutate caller arguments')
    }
  }
  for (const action of ['list', 'history', 'diff']) {
    const result = await readDesignGit(f, { action, checkpoint: old, path: 'design_files/子目录/',
      ...(action === 'diff' ? { from: head } : {}) })
    assert.equal(result.path, 'design_files/子目录')
  }
  assert.equal(f.calls.filter(([name]) => name === 'listEntriesAt').at(-1)[4], 'design_files/子目录')
  assert.equal(f.calls.findLast(([name]) => name === 'historyAt')[3], 'design_files/子目录')
})

test('directory normalization retains traversal protections and exact historical file paths', async () => {
  const f = fixture()
  for (const action of ['list', 'history', 'diff']) {
    for (const path of ['/', '/tmp/', '../', 'a/../', 'a//b/', '.git/', 'a/.GIT/', 'a/\n/', 'a/\0/', 'a/\u007f/', 'C:/', 'a\\b/', './a/']) {
      await assert.rejects(readDesignGit(f, { action, path,
        ...(action === 'diff' ? { from: old } : {}) }), /safe repository-relative/u)
    }
  }
  for (const path of ['', '.', 'design_files/file.json/']) {
    await assert.rejects(readDesignGit(f, { action: 'read', path }), /safe repository-relative/u)
  }
  assert.equal(f.calls.length, 0, 'unsafe paths reject before any repository read')
})

const exec = promisify(execFile)
async function repositoryFixture(t, backend) {
  const root = await mkdtemp(join(tmpdir(), 'design-git-paths-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'no-global-config'),
    GIT_AUTHOR_NAME: 'Read fixture', GIT_AUTHOR_EMAIL: 'fixture@invalid',
    GIT_COMMITTER_NAME: 'Read fixture', GIT_COMMITTER_EMAIL: 'fixture@invalid' }
  const command = (...argv) => exec('git', argv, { cwd: root, env })
  await command('init', '--quiet')
  const paths = ['project.json', 'design_files/alpha/a.txt', 'design_files/alpha/deep/b.txt',
    'design_files/alphabet/sibling.txt', 'design_files/beta/b.txt',
    'design_files/literal[1]/file.txt', 'design_files/literal1/file.txt',
    'design_files/star*/file.txt', 'design_files/star-next/file.txt']
  const commits = []
  for (const value of ['before', 'after']) {
    for (const path of paths) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await writeFile(join(root, path), `${value}: ${path}\n`)
    }
    await command('add', '--all')
    await command('commit', '--quiet', '-m', value)
    commits.push((await command('rev-parse', 'HEAD')).stdout.trim())
  }
  const unrelated = (await command('commit-tree', `${commits[1]}^{tree}`, '-m', 'outside selected history')).stdout.trim()
  const operations = []
  const spawn = Object.assign(async request => {
    assert.equal(backend, 'cli', 'native reads must not invoke system Git')
    operations.push(request.argv)
    const [command, ...argv] = request.argv
    const result = await exec(command, argv, { cwd: request.cwd, signal: request.signal, env,
      ...(request.binaryStdout ? { encoding: 'buffer' } : {}) }).then(result => ({ ...result, exitCode: 0 }), error => {
        if (!Number.isInteger(error.code)) throw error
        return { ...error, exitCode: error.code }
      })
    return { exitCode: result.exitCode, stdout: request.binaryStdout ? '' : result.stdout, stderr: String(result.stderr),
      ...(request.binaryStdout ? { stdoutBytes: result.stdout } : {}) }
  }, { native: async request => {
    operations.push(request.operation)
    return executeNativeGit(request.cwd, nativeGitOperation(request.operation), request.signal)
  } })
  return { ports: { git: new GitVersioning(spawn, root, undefined, false, backend), projectId,
    status: async () => ({ head: commits[1], porcelain: '' }) }, commits, unrelated, paths, operations }
}

for (const backend of ['native', 'cli']) test(`${backend} Git entry preserves literal root, directory and regular-file read semantics`, async t => {
  const f = await repositoryFixture(t, backend)
  const pins = { project: projectId, checkpoint: f.commits[1] }
  const invoke = args => readDesignGit(f.ports, { ...pins, ...args })
  for (const path of [undefined, '', '.']) {
    const listing = await invoke({ action: 'list', ...(path === undefined ? {} : { path }) })
    assert.deepEqual(listing.entries.map(entry => entry.path).sort(), [...f.paths].sort())
    const history = await invoke({ action: 'history', ...(path === undefined ? {} : { path }) })
    assert.deepEqual(history.entries.map(entry => entry.commit), [...f.commits].reverse())
    const diff = await invoke({ action: 'diff', from: f.commits[0], ...(path === undefined ? {} : { path }) })
    assert.match(diff.text, /project\.json/u)
    assert.match(diff.text, /design_files\/beta\/b\.txt/u)
  }
  for (const directory of ['design_files', 'design_files/alpha', 'design_files/alpha/deep',
    'design_files/literal[1]', 'design_files/star*']) {
    const expected = f.paths.filter(path => path.startsWith(`${directory}/`)).sort()
    for (const path of [directory, `${directory}/`]) {
      const listed = await invoke({ action: 'list', path })
      assert.equal(listed.path, directory)
      assert.deepEqual(listed.entries.map(entry => entry.path).sort(), expected)
      const history = await invoke({ action: 'history', path })
      assert.deepEqual(history.entries.map(entry => entry.commit), [...f.commits].reverse())
      const diff = await invoke({ action: 'diff', from: f.commits[0], path })
      const changed = [...diff.text.matchAll(/^\+after: (.+)$/gmu)].map(match => match[1]).sort()
      assert.deepEqual(changed, expected, 'directory scope is literal, not a glob or similarly prefixed sibling')
    }
  }
  const file = 'design_files/alpha/a.txt'
  assert.deepEqual((await invoke({ action: 'list', path: file })).entries.map(entry => entry.path), [file])
  assert.deepEqual((await invoke({ action: 'history', path: file })).entries.map(entry => entry.commit), [...f.commits].reverse())
  const diff = await invoke({ action: 'diff', from: f.commits[0], path: file })
  assert.deepEqual([...diff.text.matchAll(/^\+after: (.+)$/gmu)].map(match => match[1]), [file])
  assert.equal((await invoke({ action: 'read', path: file })).text, `after: ${file}\n`)
  assert.equal((await invoke({ action: 'read', checkpoint: f.commits[0], path: file })).text, `before: ${file}\n`)
  await assert.rejects(invoke({ action: 'read', path: 'design_files/alpha' }), /not a regular file/u)
  await assert.rejects(invoke({ action: 'read', path: 'design_files/alpha/' }), /safe repository-relative/u)
  assert.equal((await invoke({ action: 'read', path: 'design_files/missing.txt' })).found, false)
  const observed = f.operations.length
  for (const action of ['list', 'history', 'diff', 'read']) {
    for (const path of ['../outside', '/private', '.GIT/config', 'a/../b', 'a//b', 'a\0b', 'a\nb', 'C:/private', 'a\\b']) {
      await assert.rejects(invoke({ action, path, ...(action === 'diff' ? { from: f.commits[0] } : {}) }), /safe repository-relative/u)
    }
  }
  assert.equal(f.operations.length, observed, 'rejected unsafe paths never reach the Git backend')
  await assert.rejects(invoke({ action: 'diff', path: 'design_files/' }), /requires.*from/u)
  await assert.rejects(invoke({ action: 'history', checkpoint: f.unrelated }), /outside/u)
  await assert.rejects(invoke({ action: 'diff', from: f.unrelated, path: 'design_files/' }), /outside/u)
})

test('cancellation cannot return a late read result as success', async () => {
  const f = fixture(), controller = new AbortController()
  f.git.commitMessageAt = async () => { controller.abort(new Error('cancelled fixture')); return 'late text' }
  await assert.rejects(readDesignGit(f, { action: 'message' }, controller.signal), /cancelled fixture/)
  const g = fixture()
  await assert.rejects(readDesignGit(g, { action: 'status' }, AbortSignal.abort(new Error('pre-aborted'))), /pre-aborted/)
  assert.equal(g.calls.length, 0)
})
