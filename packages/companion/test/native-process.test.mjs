import test from 'node:test'
import assert from 'node:assert/strict'
import { findNativeAncestor, readNativeProcess } from '../src/native-process.mjs'
import { isQoderDesktopApplication, isQoderExecutable, qoderProcess } from '../src/qoder-connection.mjs'

test('native process identity reads the current process on this platform', async () => {
  const identity = await readNativeProcess(process.pid)
  assert.equal(identity.pid, process.pid)
  assert.ok(Number.isSafeInteger(identity.parent) && identity.parent >= 0)
  assert.ok(identity.procStart.length > 0)
  assert.ok(identity.exe.startsWith('/'))
  await assert.rejects(readNativeProcess(1), /Invalid native PID/)
  await assert.rejects(readNativeProcess(1.5), /Invalid native PID/)
  const inspected = await qoderProcess(process.pid)
  assert.equal(inspected.pid, process.pid)
  assert.equal(typeof inspected.qoder, 'boolean')
})

test('Qoder identity accepts versioned CLI and the desktop main process only', () => {
  assert.equal(isQoderExecutable('/Users/me/.qoder/bin/qodercli/qodercli-1.1.87'), true)
  assert.equal(isQoderExecutable('/opt/qoder/qodercli-1.1.87'), true)
  for (const path of ['/tmp/qodercli-1.1.87/evil', 'qodercli-1.1.87', '/tmp/qodercli-latest',
    '/tmp/qodercli-1.1.87 (deleted)', '/tmp/../qodercli-1.1.87', '/tmp/qodercli-1.1.87/']) assert.equal(isQoderExecutable(path), false)
  const app = '/Applications/Qoder.app/Contents/MacOS/Qoder'
  assert.equal(isQoderDesktopApplication(app, app), true)
  assert.equal(isQoderDesktopApplication(app, ` ${app} `), true)
  assert.equal(isQoderDesktopApplication(app, `${app} /Applications/Qoder.app/Contents/Resources/app.asar.unpacked/node_modules/@qoder-ai/qoder-agent-sdk/dist/_worker/qoder-worker-runtime.obf.mjs --sdk`), false)
  assert.equal(isQoderDesktopApplication(app, `${app} /Users/me/.qoder/plugins/cache/local/yugoo-design/0.3.17/scripts/design.mjs mcp`), false)
  assert.equal(isQoderDesktopApplication('/Applications/Qoder.app/Contents/Frameworks/Qoder Helper.app/Contents/MacOS/Qoder Helper', 'Qoder Helper --type=gpu-process'), false)
  assert.equal(isQoderDesktopApplication('/tmp/Qoder.app/Contents/MacOS/Qoder', '/tmp/Qoder.app/Contents/MacOS/Qoder'), true)
  assert.equal(isQoderDesktopApplication('/tmp/Qoder.app/Contents/MacOS/Qoder/evil', '/tmp/Qoder.app/Contents/MacOS/Qoder/evil'), false)
})

test('bounded ancestry walk returns the first host-owned match and fails closed', async () => {
  const app = '/Applications/Qoder.app/Contents/MacOS/Qoder'
  const chain = new Map([
    [12, { pid: 12, parent: 11, procStart: 'a', exe: '/usr/bin/node', args: '/usr/bin/node hook.mjs' }],
    [11, { pid: 11, parent: 10, procStart: 'b', exe: app, args: `${app} --sdk worker.mjs` }],
    [10, { pid: 10, parent: 1, procStart: 'c', exe: app, args: app }],
    [9, { pid: 9, parent: 1, procStart: 'd', exe: '/usr/bin/node', args: '/usr/bin/node hook.mjs' }],
  ])
  await assert.rejects(findNativeAncestor(12, async pid => chain.get(pid), () => undefined), /ancestry is unavailable/)
  const matched = await findNativeAncestor(12, async pid => chain.get(pid), identity => identity.pid === 10 ? identity : undefined)
  assert.equal(matched.pid, 10)
  await assert.rejects(findNativeAncestor(9, async pid => chain.get(pid), () => undefined), /ancestry is unavailable/)
})
