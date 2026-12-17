import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDshTestRuntime } from '../../core/test/dsh-asar-test-loader.mjs'
const runtime = loadDshTestRuntime({ asar: process.env.DSH_TEST_ASAR, webAnchor: process.env.DSH_TEST_WEB_ANCHOR })
const { registerDshStudioCurrentKitSource } = await import('../src/authoring-sources.ts')
test.after(() => runtime.close())

test('selection accepts a unique exact local title, prefers identities and preserves ambiguity', async () => {
  let source
  const kit = (name, title, id, revision = 1) => ({ kind:'kit', kit:{name,version:'1'}, title:{zh:title,en:title+' EN'}, id, revision, current:true })
  const rows = [kit('local_main','Task1 工作台','target',3),kit('local_near','Task1 工作台 15134807','other'),kit('local_alias','web_app','alias')]
  const loads = []
  registerDshStudioCurrentKitSource({registerCurrentKitSource(s){source=s;return ()=>{}},listKits(){return [{name:'web_app',version:'1.3'}]}}, {
    async list() { return rows },
    async loadKit(request) { loads.push(request); return request },
    async editCurrent({kit}) { assert.equal(kit.name,'web_app'); return {id:'builtin',revision:2} },
  })
  for (const name of ['local_main','Task1 工作台','Task1 工作台 EN']) assert.deepEqual(await source.load(name),{id:'target',expectedRevision:3})
  assert.equal(await source.load('工作台'),undefined)
  assert.equal(await source.load('Missing'),undefined)
  assert.deepEqual(await source.load('web_app'),{id:'builtin',expectedRevision:2})
  rows.push(kit('local_another','Task1 工作台','ambiguous'))
  await assert.rejects(source.load('Task1 工作台'),/more than one Kit/)
  assert.deepEqual(loads.map(item=>item.id),['target','target','target','builtin'])
})
