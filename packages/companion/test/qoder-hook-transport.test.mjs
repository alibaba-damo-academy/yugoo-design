import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, mkdir, readdir, realpath, rename, rm, writeFile, readFile, symlink } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createQoderHookConnection, receiveQoderHook, registerQoderHook, QODER_NOTICE_FILE } from '../src/qoder-hook-transport.mjs'
import { requireNotificationAccepted } from '../src/notification-result.mjs'

test('Qoder CwdChanged keeps only the conversation notification at the original binding', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'qoder-context-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const nested = join(root, 'other')
  await mkdir(nested)
  const script = join(root, 'qoder-context.mjs')
  await copyFile(new URL('../plugin-qoder/design-system/scripts/qoder-context.mjs', import.meta.url), script)
  const transport = JSON.stringify(new URL('../src/qoder-hook-transport.mjs', import.meta.url).href)
  // Use the real registry with only the process identity and private root supplied by the test.
  await writeFile(join(root, 'qoder-hook-transport.mjs'), `
    import { registerQoderHook as register } from ${transport}
    export const registerQoderHook = event => register(event, {
      hookRoot: ${JSON.stringify(join(root, 'private'))}, resolveSession: async () => ({pid:1234,procStart:'1'})
    })
  `)
  const run = (hook_event_name, cwd) => {
    const input = JSON.stringify({hook_event_name, cwd, session_id:'00000000-0000-4000-8000-000000000001'})
    const child = spawnSync(process.execPath, [script], {input, encoding:'utf8'})
    assert.equal(child.status, 0, child.stderr)
    return JSON.parse(child.stdout).hookSpecificOutput
  }
  assert.deepEqual(run('CwdChanged', nested).watchPaths, [])
  run('SessionStart', root)
  assert.deepEqual(run('CwdChanged', nested).watchPaths,
    [join(root, QODER_NOTICE_FILE)])
})

test('Hook session isolation, concurrent/coalesced notifications, restart guard and unknown receipt', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-qoder-hook-'))
  const workspace = join(root, 'workspace')
  const alias = join(root, 'alias')
  await mkdir(workspace)
  await symlink(workspace, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const sessionId = '00000000-0000-4000-8000-000000000001'
  const other = '00000000-0000-4000-8000-000000000002'
  let native = { pid: 1234, procStart: 10 }
  const options = { sessionId, nativeCwd: workspace, hookRoot: join(root, 'private'), timeoutMs: 2000, resolveSession: async () => native }
  const event = { hook_event_name: 'FileChanged', cwd: workspace, session_id: sessionId, file_path: join(alias, QODER_NOTICE_FILE), event: 'change' }
  await registerQoderHook({ ...event, hook_event_name: 'SessionStart' }, options)
  const outputs = []; let consume = true, stopped = false, removeNextClaim = false
  const loop = (async () => {
    while (!stopped) {
      if (consume) {
        assert.equal(await receiveQoderHook({ ...event, session_id: other }, options), '')
        const receiverOptions = { ...options, afterClaim: async base => {
          if (removeNextClaim) { removeNextClaim = false; await rm(`${base}.claimed`) }
        } }
        const values = await Promise.all([receiveQoderHook(event, receiverOptions), receiveQoderHook(event, receiverOptions)])
        outputs.push(...values.filter(Boolean))
      }
      await delay(20)
    }
  })()
  try {
    const connection = await createQoderHookConnection(options)
    assert.deepEqual(outputs, []) // Readiness probe must not wake model.
    const results = await Promise.all([connection.send('FIRST'), connection.send('SECOND')])
    assert.ok(results.every(x => x.accepted && x.status === 'hook_received'))
    assert.equal(outputs.join('\n').match(/FIRST/g).length, 1)
    assert.equal(outputs.join('\n').match(/SECOND/g).length, 1)
    const changedCwd = join(workspace, 'design_files'); await mkdir(changedCwd)
    assert.deepEqual(await registerQoderHook({ ...event, cwd: changedCwd, hook_event_name: 'CwdChanged' }, options), [join(await realpath(workspace), QODER_NOTICE_FILE)])
    event.cwd = changedCwd
    assert.equal((await connection.send('AFTER_CD')).accepted, true)
    assert.match(outputs.join('\n'), /AFTER_CD/)
    removeNextClaim = true
    const race = await Promise.all([connection.send('RACE_A'), connection.send('RACE_B')])
    assert.equal(race.filter(x => x.accepted).length, 1)
    assert.equal(outputs.join('\n').match(/RACE_[AB]/g).length, 1)
    assert.equal(await receiveQoderHook({ ...event, agent_id: 'worker' }, options), '')
    native = { pid: 5678, procStart: 20 }
    await assert.rejects(connection.send('stale'), { message: /process changed/, notSubmitted: true })
    native = { pid: 1234, procStart: 10 }
    consume = false
    // Drain an already-entered receiver iteration before testing no delivery.
    // Flipping consume alone cannot cancel its pending filesystem reads.
    stopped = true
    await loop
    // One Hook receives both messages, but only the first fits its native
    // output budget. Its explicit rejection proves the other was not sent.
    const largeMessages = ['A'.repeat(110000), 'B'.repeat(110000)]
    const largeResults = Promise.all(largeMessages.map(text => connection.send(text)))
    const inbox = join(options.hookRoot, sessionId)
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await readdir(inbox)).filter(name => name.endsWith('.pending')).length === 2) break
      await delay(10)
    }
    const pending = async () => (await readdir(inbox)).filter(name => name.endsWith('.pending')).sort()
    const before = await pending()
    assert.equal(before.length, 2)
    // Reject a different directory, a different marker, and a missing registered
    // directory even when the watcher reports its original absolute path.
    await writeFile(join(changedCwd, QODER_NOTICE_FILE), 'unrelated')
    for (const file_path of [join(changedCwd, QODER_NOTICE_FILE), join(alias, 'other'), QODER_NOTICE_FILE]) {
      assert.equal(await receiveQoderHook({ ...event, file_path }, options), '')
    }
    const physical = await realpath(workspace)
    const moved = join(root, 'moved')
    await rename(workspace, moved)
    try {
      assert.equal(await receiveQoderHook(event, options), '')
      assert.equal(await receiveQoderHook({ ...event, file_path: join(physical, QODER_NOTICE_FILE) }, options), '')
    } finally { await rename(moved, workspace) }
    assert.deepEqual(await pending(), before)
    const largeOutput = await receiveQoderHook(event, options)
    assert.equal(largeMessages.filter(message => largeOutput.includes(message)).length, 1)
    const largeReceipts = await largeResults
    assert.equal(largeReceipts.filter(receipt => receipt.status === 'hook_received').length, 1)
    assert.deepEqual(largeReceipts.find(receipt => !receipt.accepted), { accepted: false, status: 'unavailable', notSubmitted: true })
    const result = await connection.send('UNKNOWN')
    assert.deepEqual(result, { accepted: false, status: 'unknown' })
    assert.equal(await receiveQoderHook(event, options), '') // no late automatic replay
  } finally { stopped = true; await loop; await rm(root, { recursive: true, force: true }) }
})

test('Native Hook registration and late SessionEnd cannot remove a replacement instance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-qoder-registration-'))
  const event = { hook_event_name: 'SessionStart', session_id: '00000000-0000-4000-8000-000000000001', cwd: root }
  let native = { pid: 1234, procStart: '1' }
  const options = { hookRoot: root, resolveSession: async () => native }
  try {
    await registerQoderHook(event, options)
    native = { pid: 5678, procStart: '2' }
    await registerQoderHook(event, options)
    await registerQoderHook({ ...event, hook_event_name: 'SessionEnd' }, { ...options, resolveSession: async () => ({ pid: 1234, procStart: '1' }) })
    const binding = join(root, event.session_id, 'binding.json')
    assert.equal(JSON.parse(await readFile(binding, 'utf8')).pid, 5678)
    await registerQoderHook({ ...event, hook_event_name: 'SessionEnd' }, options)
    assert.equal(JSON.parse(await readFile(binding, 'utf8')).pid, 5678)
    assert.match(requireNotificationAccepted({ accepted: true, status: 'hook_received' }, 'Qoder'), /Hook 已接收/)
    assert.throws(() => requireNotificationAccepted({ accepted: false, status: 'unknown' }, 'Qoder'), /不要盲目重发/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('Missing Hook fails startup; existing user file and symlink are not overwritten', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-qoder-hook-'))
  const options = { sessionId: '00000000-0000-4000-8000-000000000001', nativeCwd: root, hookRoot: join(root, 'private'), timeoutMs: 100,
    resolveSession: async () => ({ pid: 1234, procStart: 1 }) }
  try {
    await registerQoderHook({ hook_event_name:'SessionStart', session_id:options.sessionId, cwd:root }, options)
    await assert.rejects(createQoderHookConnection(options), /Hook did not respond/)
    const trigger = join(root, QODER_NOTICE_FILE)
    await writeFile(trigger, 'user data')
    await assert.rejects(createQoderHookConnection(options), { message: /existing file/, notSubmitted: true })
    assert.equal(await readFile(trigger, 'utf8'), 'user data')
    await rm(trigger)
    const target = join(root, 'untouched'); await writeFile(target, 'safe')
    await symlink(target, trigger)
    await assert.rejects(createQoderHookConnection(options))
    assert.equal(await readFile(target, 'utf8'), 'safe')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('First panel instruction needs just one Qoder callback, with probing still available on request', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'qoder-direct-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sessionId = '00000000-0000-4000-8000-000000000001'
  const options = { sessionId, nativeCwd: root, hookRoot: join(root, 'private'), timeoutMs: 1500,
    resolveSession: async () => ({ pid: 1234, procStart: 1 }), probeOnOpen: false }
  const event = { cwd: root, session_id: sessionId, hook_event_name: 'FileChanged',
    file_path: join(root, QODER_NOTICE_FILE), event: 'change' }
  await registerQoderHook({ ...event, hook_event_name: 'SessionStart' }, options)
  const inbox = join(options.hookRoot, sessionId)
  async function receiveOnce() {
    for (let i = 0; i < 150; i++) {
      if ((await readdir(inbox)).some(name => name.endsWith('.pending'))) return receiveQoderHook(event, options)
      await delay(10)
    }
    assert.fail('Expected one Qoder notification')
  }
  const opened = createQoderHookConnection(options)
  const first = opened.then(connection => connection.send('Yugoo accepted advisory #1'))
  const [message, result] = await Promise.all([receiveOnce(), first])
  assert.match(message, /Yugoo accepted advisory #1/)
  assert.equal(result.status, 'hook_received')
  assert.equal(await receiveQoderHook(event, options), '')
  const connection = await opened
  const [readiness, empty] = await Promise.all([connection.probe(), receiveOnce()])
  assert.equal(readiness.status, 'available')
  assert.equal(empty, '')
})
