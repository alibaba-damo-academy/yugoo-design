import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readdir, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { copyNativeHookModules } from '../build-plugin.mjs'

test('two panels in the same Qoder Desktop process submit to their own session, never via wake hooks', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yugoo-addressed-')))
  t.after(() => rm(root, { force: true, recursive: true }))
  const hookRoot = join(root, 'private')
  await cp(new URL('../plugin-qoder/design-system/native', import.meta.url), join(root, 'native'), { recursive: true })
  await copyNativeHookModules(root, {host:'qoder'})
  const {listen} = await import(pathToFileURL(join(root,'native/session.mjs')))
  const {registerQoderHook,createQoderHookConnection,QODER_NOTICE_FILE} = await import(pathToFileURL(join(root,'scripts/qoder-hook-transport.mjs')))
  const seen = []
  let start='A'
  const options={hookRoot,resolveSession:async()=>({desktop:true,pid:1001,procStart:start})}
  async function open(sessionId) {
    await registerQoderHook({ hook_event_name:'SessionStart', session_id:sessionId, cwd:root },options)
    return createQoderHookConnection({ ...options,sessionId,probeOnOpen:false })
  }
  const first=await open('00000000-0000-4000-8000-000000000001')
  const second=await open('00000000-0000-4000-8000-000000000002')
  assert.equal((await first.send('no plugin authorization')).notSubmitted,true)
  const close = await listen({directory:hookRoot,pid:1001,start,submit:async ({sessionId,text,inputId})=>{
    seen.push([sessionId,text,inputId])
    return {accepted:true,messageId:inputId}
  }})
  try {
    for (const [panel,text,id] of [[second,'保存并继续','save'],[first,'接受','accept'],[second,'接受','second']]) {
      const result=await panel.send(text,{requestId:id})
      assert.equal(result.accepted,true)
      assert.equal(result.threadId,panel.threadId)
      assert.deepEqual(seen.at(-1),[panel.threadId,text,id])
    }
    start='B'
    assert.equal((await first.send('stale')).notSubmitted,true)
    assert.equal(seen.length,3)
    assert.equal((await readdir(root)).includes(QODER_NOTICE_FILE),false)
  } finally { await close() }
})
