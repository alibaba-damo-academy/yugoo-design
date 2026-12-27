import test from 'node:test'
import assert from 'node:assert/strict'
import {parsePanelManifest,mediaRecordBindingIssues} from '../src/panel-dsl.ts'
import {GENERATED_COMPONENT_KINDS,describePanelComponents} from '../src/panel-component-catalog.ts'
const base=()=>({version:1,panel_kind:'evidence_workbook',sections:[{id:'clips',title:'Clips'}],fields:[{key:'source',control:'record_select',applies_to:['clips'],options_from_panel:{panel_type:'materials',section_id:'items'}},...['start','end','rate','hold'].map(key=>({key,control:'number',applies_to:['clips']})),{key:'sequence',control:'record_select',applies_to:['clips'],options_from_section:'editions'}],ui:{id:'workspace',component:'record_workspace',sources:['clips'],children:[{id:'review',component:'record_media',source:'clips',media:{reference:'source',file:'file',duration:'seconds',timing:{in:'start',out:'end',rate:'rate',hold:'hold'}}}]}})
test('generic authored media binds explicit source/timing; no generated capability or arbitrary executable properties',()=>{
 assert.equal(GENERATED_COMPONENT_KINDS.includes('record_media'),false);assert.doesNotMatch(describePanelComponents(true),/^record_media:/m)
 const value=base();value.sections.push({id:'editions',title:'Editions'});const good=parsePanelManifest(JSON.stringify(value));assert.equal(good.ui.children[0].component,'record_media')
 const target=parsePanelManifest(JSON.stringify({version:1,panel_kind:'evidence_workbook',sections:[{id:'items',title:'Items'}],fields:[{key:'file',control:'text',applies_to:['items']},{key:'seconds',control:'number',applies_to:['items']}],ui:{component:'record_form',id:'materials',source:'items'}}))
 assert.deepEqual(mediaRecordBindingIssues(good.ui.children[0],good,target),[])
 target.fields[1].control='text';assert.match(mediaRecordBindingIssues(good.ui.children[0],good,target)[0],/duration/)
 for(const mutate of [v=>v.ui.children[0].media.url='https://example.invalid/file',v=>v.ui.children[0].media.timing.in='start+1',v=>v.fields[0].control='text',v=>v.ui.children[0].source='elsewhere',v=>v.ui.children[0].media.file='__proto__']){
  const bad=structuredClone(value);mutate(bad);assert.throws(()=>parsePanelManifest(JSON.stringify(bad)))
 }
})
