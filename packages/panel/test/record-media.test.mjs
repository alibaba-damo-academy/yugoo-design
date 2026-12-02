import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {installSelectDom} from './select-interaction.mjs'
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://panel.test/'})
for(const key of ['window','document','HTMLElement','Element','Node','MutationObserver'])globalThis[key]=dom.window[key]
installSelectDom(dom.window)
globalThis.IS_REACT_ACT_ENVIRONMENT=true
globalThis.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}}
after(()=>dom.window.close())
const React=await import('react');globalThis.React=React
const {createRoot}=await import('react-dom/client')
const {renderManifest}=await import('../src/interpreter.ts')
const {applyDesignEditToDraft}=await import('../src/record-state.ts')
const {mediaTiming,mediaTimeline}=await import('../src/record-media.tsx')
const manifest={version:1,panel_kind:'evidence_workbook',sections:[{id:'clips',order:'order'},{id:'editions'}],fields:[{key:'title',control:'text',applies_to:['clips','editions']},{key:'ref',control:'record_select',applies_to:['clips'],options_from_panel:{panel_type:'materials',section_id:'items'}},{key:'edition',control:'record_select',applies_to:['clips'],options_from_section:'editions'},...['begin','end','speed','hold'].map(key=>({key,control:'number',applies_to:['clips']}))],ui:{component:'record_workspace',id:'workspace',sources:['clips'],children:[{component:'record_media',id:'media',source:'clips',media:{reference:'ref',file:'file',duration:'length',timing:{in:'begin',out:'end',rate:'speed',hold:'hold',sequence:'edition'}}},{component:'record_inspector',id:'details'}]}}
const data={editions:{EN:{title:'English v8'},ZH:{title:'中文 v9'}},clips:{a:{title:'First',ref:'r',edition:'EN',begin:2,end:6,speed:2,hold:.5},b:{title:'Second',ref:'r',edition:'ZH',begin:0,end:3,speed:1,hold:0},c:{title:'Third',ref:'r',edition:'EN',begin:0,end:2,speed:1,hold:0}},order:['a','b','c']}
for(const focused of [true,false])test(`host Cancel and context reset resync numeric values with ${focused?'focused':'blurred'} input, without writes or remount`,async()=>{
 const root=createRoot(document.getElementById('root'));let draft=structuredClone(data),writes=0
 const render=()=>root.render(renderManifest(manifest,draft,{locale:'en-US',editable:true,skill:'clips_owner',panelData:()=>({r:{title:'Actual named source',file:'materials/artifacts/source.mp4',length:21}}),onEdit:edit=>{writes++;draft=applyDesignEditToDraft(draft,manifest,edit);render()}}))
 const input=key=>document.querySelector(`[data-field="${key}"] input`)
 const change=async(key,value)=>React.act(async()=>{const node=input(key);node.focus();Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new window.Event('input',{bubbles:true}))})
 try{
  await React.act(render)
  for(const [key,value]of Object.entries({begin:'1',end:'4',speed:'1.5',hold:'1'})){await change(key,value);assert.equal(input(key).value,value);assert.equal(document.activeElement,input(key))}
  assert.equal(writes,4);assert.match(document.body.textContent,/3\.000 s/)
  if(!focused)await React.act(async()=>input('hold').blur())
  const priorFocus=document.activeElement,priorInput=input('hold')
  draft=structuredClone(data);await React.act(render)
  for(const [key,value]of Object.entries({begin:'2',end:'6',speed:'2',hold:'0.5'}))assert.equal(input(key).value,value,key)
  assert.equal(writes,4);assert.match(document.body.textContent,/2\.500 s/)
  assert.equal(input('hold'),priorInput,'reset does not replace the input');assert.equal(document.activeElement,priorFocus)
  await change('speed','');assert.equal(draft.clips.a.speed,undefined);assert.equal(input('speed').value,'')
  draft=structuredClone(data);await React.act(render);assert.equal(input('speed').value,'2');assert.equal(writes,5)
  draft.clips.a={...draft.clips.a,begin:.25,end:5,speed:1.25,hold:0};await React.act(render)
  for(const [key,value]of Object.entries({begin:'0.25',end:'5',speed:'1.25',hold:'0'}))assert.equal(input(key).value,value,`host context refresh ${key}`)
  assert.equal(writes,5,'context reset emits no edit')
 }finally{await React.act(async()=>root.unmount())}
})
test('derived clocks use exact source values and durable order within one sequence, without writing input',()=>{
 const before=structuredClone(data),binding=manifest.ui.children[0].media.timing
 assert.deepEqual(mediaTiming(data.clips.a,binding),{start:2,end:6,rate:2,hold:.5})
 assert.equal(mediaTiming({...data.clips.a,end:5.708333333333333},binding).end,5.708333333333333,'derived arithmetic retains the original precision')
 assert.deepEqual(mediaTimeline(data,manifest,'clips','c',binding),{start:2.5,end:4.5})
 assert.deepEqual(mediaTimeline(data,manifest,'clips','b',binding),{start:0,end:3})
 assert.equal(mediaTiming({...data.clips.a,speed:0},binding),undefined);assert.deepEqual(data,before)
})
test('selected source is named/lazy, bounded to its owner, and local media failure leaves original form and drafts',async()=>{
 let requests=0;const root=createRoot(document.getElementById('root')),copy=structuredClone(data),before=structuredClone(copy)
 const source={title:'Actual named source',file:'materials/artifacts/source.mp4',length:5.708333333333333}
 const options={locale:'en-US',skill:'clips_owner',editable:true,onEdit(){throw Error('preview must not edit')},panelData:()=>({r:source}),artifactFiles:{'materials/artifacts/source.mp4':'v1'},resolveMediaArtifact:async()=>{requests++;throw Error('Temporary source failure')}}
 const click=async text=>React.act(async()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text||b.getAttribute('aria-label')===text);assert.ok(button,text);button.click()})
 try{
  await React.act(async()=>root.render(renderManifest(manifest,copy,options)))
  assert.match(document.body.textContent,/Actual named source/);assert.match(document.body.textContent,/English v8/);assert.match(document.body.textContent,/2\.500/);assert.equal(requests,0);assert.equal(document.querySelector('video'),null)
  assert.match(document.body.textContent,/5\.708/);assert.equal(document.body.textContent.includes('5.708333333333333'),false);assert.equal(source.length,5.708333333333333,'display rounding never changes source precision')
  await click('Review source');assert.equal(requests,1);assert.match(document.body.textContent,/Temporary source failure/);assert.ok(document.querySelector('.dsh-design-record-form'))
  await click('Third');assert.equal(document.querySelector('[role="alert"]'),null);assert.match(document.body.textContent,/2\.500–4\.500/)
  await click('Review source');assert.equal(requests,2);assert.deepEqual(copy,before)
  const bad={...options,panelData:()=>({r:{title:'Keep source record',file:'../secret.mp4'}})}
  await React.act(async()=>root.render(renderManifest(manifest,copy,bad)));assert.equal(document.querySelector('video'),null);assert.equal(requests,2)
 }finally{await React.act(async()=>root.unmount())}
})

 test('contextual reorder swaps only same-sequence canonical slots and keeps all other records',async()=>{
 const copy=structuredClone(data),m=structuredClone(manifest);m.sections[0].navigation='contextual';m.sections[0].add_mode='context';m.ui.sources=['editions','clips'];m.ui.navigation_layout='tree'
 const root=createRoot(document.getElementById('root'));let draft=copy
 const show=()=>root.render(renderManifest(m,draft,{locale:'en-US',editable:true,onPanelUpdate:updates=>{draft={...draft,...updates};show()}}))
 const click=async label=>React.act(async()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label||b.getAttribute('aria-label')===label);assert.ok(button,label);button.click()})
 try{await React.act(async()=>show());await click('Third');await click('Move up Third');assert.deepEqual(draft.order,['c','b','a']);assert.deepEqual(draft.clips,data.clips);await click('Move down Third');assert.deepEqual(draft.order,data.order)}finally{await React.act(async()=>root.unmount())}
 })
