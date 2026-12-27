import test from 'node:test'
import assert from 'node:assert/strict'
import { isAbsolute } from 'node:path'
import { findNativeAncestor, readNativeProcess } from '../src/native-process.mjs'
import { isQoderDesktopApplication, isQoderExecutable, qoderProcess } from '../src/qoder-connection.mjs'
import { windowsProcess } from '../src/windows-native-platform.mjs'

test('native process identity reads the current process on this platform', async () => {
  const read = process.platform === 'win32' ? windowsProcess : readNativeProcess
  const identity = await read(process.pid)
  assert.equal(identity.pid, process.pid)
  assert.ok(Number.isSafeInteger(identity.parent) && identity.parent >= 0)
  assert.ok(identity.procStart.length > 0)
  assert.ok(isAbsolute(identity.exe ?? identity.executable))
  await assert.rejects(read(1), /Invalid native PID/)
  await assert.rejects(read(1.5), /Invalid native PID/)
  const inspected = await qoderProcess(process.pid)
  assert.deepEqual(inspected, { pid: process.pid, parent: identity.parent, procStart: identity.procStart, qoder: false, desktop: false })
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

test('Windows Qoder desktop identifies the versioned main process through same-executable helpers', async () => {
  const app = 'C:\\Users\\Sample User\\AppData\\Local\\Programs\\Qoder\\.qoder-versions\\0.6.1\\Qoder.exe'
  const main = '"' + app + '"'
  assert.equal(isQoderDesktopApplication(app, '  ' + main.toLowerCase() + '  '), true)
  for (const path of ['Qoder.exe', 'C:\\Tools\\Qoder.exe', app.replace('0.6.1', 'latest'),
    app.replace('Programs', 'Programs\\..'), app.replace('Qoder.exe', 'Qoder Helper.exe')]) {
    assert.equal(isQoderDesktopApplication(path, '"' + path + '"'), false)
  }
  for (const args of [main.replace('0.6.1', '0.6.2'), main + ' --type=renderer', main + ' --import worker.mjs',
    main + ' "C:\\plugins\\scripts\\design.mjs" mcp', main + ' ""']) {
    assert.equal(isQoderDesktopApplication(app, args), false)
  }
  const chain = new Map([[12, main + ' --import worker.mjs'], [11, main + ' --type=utility'], [10, main]])
  const found = await findNativeAncestor(12, async pid => ({pid, parent: pid - 1, args: chain.get(pid)}),
    identity => isQoderDesktopApplication(app, identity.args) ? identity : undefined)
  assert.equal(found.pid, 10)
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
