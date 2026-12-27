import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve, dirname, basename } from 'node:path'
import { loadDesignKit } from '../src/kit-loader.ts'
import { validatePanelManifest, relatedRecordBindingIssues } from '../src/panel-dsl.ts'
import { PANEL_COMPONENT_CATALOG, GENERATED_COMPONENT_KINDS } from '../src/panel-component-catalog.ts'
import { relatedFixture } from '../../panel/test/fixtures/related-records.mjs'
const text = { type: 'string' }, list = { type: 'array', items: text }
const schema = target => ({ type: 'object', properties: target ? {
  body: { type: 'object', properties: { materials: { type: 'map', value: { type: 'object', properties: { facts: { type: 'object', properties: Object.fromEntries(['id','title','topic','file','decision','observation'].map(key => [key,text])) } } } } } },
  material_order: list, receipts: { type: 'map', value: { type: 'object', properties: { note: text } } },
} : { body: { type: 'object', properties: { topics: { type: 'map', value: { type: 'object', properties: { facts: { type: 'object', properties: { title: text } } } } } } }, topic_order: list } })
async function load(change = () => {}) {
  const f = relatedFixture(); change(f)
  const root = resolve('.related-contract-not-written'), files = new Map()
  files.set(resolve(root,'mindset.md'), '---\nname: related_fixture\nversion: "0.1"\n---\n<design_skills>\n## topics\n## materials\n</design_skills>\n')
  for (const [name,panel] of [['topics',f.parent],['materials',f.target]]) {
    const dir = resolve(root,'skills',name)
    const docs = { 'skill.yaml': { name,version:'0.1',title:{zh:name,en:name},label:{zh:name,en:name},execution:{mode:'main',handoff:'must_edit'},presentation:{mode:'declarative'} },
      'schema.yaml': schema(name === 'materials'), 'panel.yaml': panel,
      'validation.yaml': {skill:name,rules:[{id:'content',scope:['completion'],code:'fixture.empty',check:{non_empty_map:name==='materials'?'body.materials':'body.topics'}}]},
    }
    for (const [file,value] of Object.entries(docs)) files.set(resolve(dir,file), JSON.stringify(value))
    files.set(resolve(dir,'SKILL.md'),`---\nname: ${name}\ndescription: Shared native related contract fixture.\n---\n# Method\n`)
  }
  return loadDesignKit({ readText: async path => files.get(path), listDir: async path => [...new Set([...files.keys()].filter(file => dirname(file) === path).map(file => basename(file)).concat(path === resolve(root,'skills') ? ['topics','materials'] : []))], isDirectory: async path => [...files.keys()].some(file => file.startsWith(path+'/')) },root,{sourceId:'fixture:related'})
}
test('authored component is source bound; generated vocabulary cannot grant cross-owner writes', () => {
  assert.equal(PANEL_COMPONENT_CATALOG.related_record_workspace.sourceBound,true)
  assert.equal(GENERATED_COMPONENT_KINDS.includes('related_record_workspace'),false)
  const f=relatedFixture();assert.deepEqual(validatePanelManifest(f.parent),[])
  for(const value of [undefined,{}, {panel_type:'materials',section_id:'candidates',reference_field:'topic',editable_fields:['topic']}, {panel_type:'materials',section_id:'candidates',reference_field:'topic',editable_fields:['observation','observation']}]) {
    const v=relatedFixture().parent;v.ui.children[0].children[0].related=value;assert.ok(validatePanelManifest(v).some(error=>error.includes('related_record_workspace')))
  }
  const duplicate=relatedFixture().parent;duplicate.ui.children.push({...structuredClone(duplicate.ui.children[0].children[0])});assert.ok(validatePanelManifest(duplicate).some(error=>error.includes('unambiguous component id')))
  const outside=relatedFixture().parent;outside.ui=outside.ui.children[0].children[0];assert.ok(validatePanelManifest(outside).length)
})
test('real Kit loader accepts explicit inverse relationship and rejects wrong target section/reference/media/edit permission',async()=>{
  assert.ok(await load())
  for(const change of [
    f=>f.parent.ui.children.push(structuredClone(f.parent.ui.children[0].children[0])),
    f=>f.parent.ui.children[0].children[0].related.panel_type='missing',
    f=>f.parent.ui.children[0].children[0].related.section_id='missing',
    f=>f.target.fields.find(x=>x.key==='topic').options_from_panel.section_id='missing',
    f=>f.target.fields.find(x=>x.key==='topic').control='text',
    f=>f.target.fields.find(x=>x.key==='topic').options_from_section='receipts',
    f=>f.target.fields.find(x=>x.key==='topic').applies_to=['receipts'],
    f=>f.parent.ui.children[0].children[0].related.editable_fields=['id'],
    f=>f.parent.ui.children[0].children[0].related.media_field='missing',
    f=>f.target.fields.find(x=>x.key==='observation').readonly=true,
  ]) await assert.rejects(load(change))
  await load(f=>{f.parent.ui.children[0].children[0].related.editable_fields=[];delete f.parent.ui.children[0].children[0].related.media_field})
  const f=relatedFixture();assert.deepEqual(relatedRecordBindingIssues('topics',f.parent.ui.children[0].children[0],f.target),[])
})
