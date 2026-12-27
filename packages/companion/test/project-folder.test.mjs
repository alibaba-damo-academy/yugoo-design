import test from 'node:test'
import assert from 'node:assert/strict'
import { openBoundProjectFolder } from '../src/project-folder.mjs'
const root = '/Users/test/设计 项目 #1; $HOME'
const request = {projectId:'p'}
function fixture(path = root) {
  const calls = [], refresh = []
  const project = {
    project:{metadata:{id:'p'}, root:path},
    async refreshIdentity(display) { refresh.push(display); return this.project }
  }
  const io = {
    platform:'darwin',
    fs:{realpath:async path=>path, lstat:async()=>({isDirectory:()=>true})},
    run:async (...args)=>{ calls.push(args) }
  }
  return {project,io,calls,refresh,open:(params=request)=>openBoundProjectFolder(project, params, io)}
}

test('one Finder call with a literal bound directory, read-only identity check, no shell or returned path', async () => {
  const f = fixture()
  assert.deepEqual(await f.open(), {opened:true})
  assert.deepEqual(f.refresh, [true])
  assert.equal(f.calls.length, 1)
  const [[command, args, opts]] = f.calls
  assert.equal(command, '/usr/bin/open')
  assert.deepEqual(args, ['-a','/System/Library/CoreServices/Finder.app','--',root+'/'])
  assert.equal(opts.shell, false)
  assert.ok(opts.timeout > 0)
})

test('reject missing, mismatched or extra client fields before touching the project', async () => {
  const f = fixture()
  for (const params of [null, {}, [], 'p', {projectId:'q'}, {projectId:['p']}, {...request,path:root},
    {...request,root:'/other'}, {...request,command:'other'}, {...request,io:{}}, Object.create(request)]) {
    await assert.rejects(f.open(params), /Invalid project/)
  }
  assert.deepEqual(f.refresh, [])
  assert.deepEqual(f.calls, [])
})

test('never open relative paths, missing directories, links, files, application bundles or stale projects', async () => {
  for (const path of ['relative', '/', '/a/../b', '/A.APP', '/a.app/Contents', '/a.bundle', '/Installer.pkg', '/a\0b']) {
    const f = fixture(path)
    await assert.rejects(f.open())
    assert.deepEqual(f.calls, [])
  }
  for (const change of [
    f=>{f.io.fs.realpath=async()=>'/redirected'},
    f=>{f.io.fs.lstat=async()=>({isDirectory:()=>false})},
    f=>{f.io.fs.lstat=async()=>{throw Error('missing')}},
    f=>{f.project.refreshIdentity=async()=>({metadata:{id:'q'},root})},
    f=>{f.project.refreshIdentity=async()=>({metadata:{id:'p'},root:'/other'})},
    f=>{f.project.refreshIdentity=async()=>{throw Error('metadata unavailable')}},
  ]) {
    const f = fixture()
    change(f)
    await assert.rejects(f.open(), /Could not open/)
    assert.deepEqual(f.calls, [])
  }
})

test('one in-flight request, sanitized failure, no automatic retry or fallback', async () => {
  const f = fixture()
  let release
  const pending = new Promise(resolve=>{ release=resolve })
  f.io.run=async()=>{f.calls.push(1); await pending; throw Error(root)}
  const first = f.open()
  await assert.rejects(f.open(), /already opening/)
  release()
  await assert.rejects(first, {message:'Could not open the bound project folder.'})
  assert.equal(f.calls.length, 1)
  f.io.run=async()=>{f.calls.push(2)}
  assert.deepEqual(await f.open(), {opened:true})
  assert.deepEqual(f.calls, [1,2])
})

test('fixed Linux executable and no desktop guessing on other systems', async () => {
  const f = fixture()
  f.io.platform = 'linux'
  await f.open()
  assert.deepEqual(f.calls[0].slice(0,2), ['/usr/bin/gio',['open','--',root+'/']])
  assert.equal(f.calls[0][2].shell, false)
  f.io.platform = 'other'
  await assert.rejects(f.open(), /unavailable/)
  assert.equal(f.calls.length, 1)
})
