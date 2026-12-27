/** Actual Bundle contracts and shared draft interactions; real browser/save checks are separate. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import React from 'react'
const { loadDesignBundle } = await import('../../core/src/kit-loader.ts')
const { validatePanelManifest, localizePanelManifest } = await import('../../core/src/panel-dsl.ts')
const { validateSkillDesign } = await import('../../core/src/validate-design.ts')
const { recordDeletionUpdates } = await import('../src/record-state.ts')
const fs = {readText: async path => {try {return await readFile(path,'utf8')} catch(e) {if(e.code!=='ENOENT')throw e}},listDir:readdir,isDirectory:async path=>(await stat(path)).isDirectory()}
const dom = new JSDOM('<div id="root"></div>',{url:'https://panel.test/',pretendToBeVisual:true})
for(const key of ['window','document','HTMLElement','HTMLButtonElement','HTMLInputElement','HTMLFormElement','HTMLSelectElement','DocumentFragment','NodeFilter','CustomEvent','Element','Node','Event','MouseEvent','MutationObserver','getComputedStyle'])globalThis[key]=dom.window[key]
globalThis.React=React;globalThis.IS_REACT_ACT_ENVIRONMENT=true
globalThis.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}}
globalThis.requestAnimationFrame=callback=>setTimeout(callback,0);globalThis.cancelAnimationFrame=clearTimeout
dom.window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}})
dom.window.HTMLElement.prototype.scrollTo=function(){}
dom.window.HTMLElement.prototype.scrollIntoView=function(){}
dom.window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')}
dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')}
const {createRoot}=await import('react-dom/client')
const {renderManifest,applyDesignEditToDraft,applyPanelUpdatesToDraft}=await import('../src/interpreter.ts')
const {PanelLocaleContext}=await import('../src/panel-i18n.tsx')
const configs=[['business_rules','rules','rule_order'],['quality_acceptance','requirements','requirement_order']]
for(const [name,section,order] of configs){
 const dir=fileURLToPath(new URL(`../../skills-web-app/bundles/${name}/`,import.meta.url))
 const {skill}=await loadDesignBundle(fs,{rootDir:dir,sourceId:'organized-record-test'})
 const manifest=localizePanelManifest(skill.metadata.panelManifest,'en-US')
 const item=(id,title,parent)=>({id,title,group:'Original classification',condition:'Independent condition',...(name==='business_rules'?{outcome:'Independent outcome',notes:'Original source'}:{pass_criteria:'Independent criterion',verification:'Original evidence'}),...(parent?{parent}:{})})
 const state=()=>({schema_version:4,[section]:{root:item('root','Parent'),child:item('child','Child','root'),deep:item('deep','Third level','child'),leaf:item('leaf','Independent leaf')},[order]:['root','leaf','child','deep']})
 const validate=value=>validateSkillDesign(skill,value,{scopes:['state']})
 test(`${name}: actual loader supports group plus organization hierarchy, flat legacy and representative preview`,async()=>{
  assert.deepEqual(validatePanelManifest(manifest),[])
  assert.deepEqual(manifest.ui.navigation_hierarchy,{field:'parent',root_source:section,child_source:section})
  const flat=state();for(const row of Object.values(flat[section]))delete row.parent
  assert.deepEqual(await validate(flat),[])
  assert.deepEqual(await validate(state()),[])
  assert.deepEqual(await validate(JSON.parse(await readFile(`${dir}reference/preview.json`,'utf8'))),[])
  for(const parent of ['missing','root','deep']){const bad=state();bad[section].root.parent=parent;assert.ok((await validate(bad)).some(row=>/parent/.test(row.code)))}
 })
 test(`${name}: parent removal promotes direct children or explicitly removes subtree without changing independent facts`,()=>{
  const data=state(),before=structuredClone(data)
  const promoted=applyPanelUpdatesToDraft(data,recordDeletionUpdates(manifest,data,section,'child',false).updates)
  assert.equal(promoted[section].deep.parent,'root');assert.equal(promoted[section].deep.condition,'Independent condition')
  assert.deepEqual(promoted[section].leaf,before[section].leaf)
  const subtree=applyPanelUpdatesToDraft(data,recordDeletionUpdates(manifest,data,section,'child',true).updates)
  assert.equal(subtree[section].child,undefined);assert.equal(subtree[section].deep,undefined);assert.deepEqual(subtree[section].leaf,before[section].leaf)
  assert.deepEqual(data,before)
 })
 test(`${name}: first child menu, exact collection tail, manual top level, cancellation and readonly share one capability`,async()=>{
  const root=createRoot(document.getElementById('root'));let current,change,allowed=true
  function Harness(){const [data,setData]=React.useState(state());current=data;change=setData
   const panel={...manifest,sections:manifest.sections.map(s=>({...s,add_mode:allowed?'default':'none'}))}
   return React.createElement(PanelLocaleContext.Provider,{value:'en-US'},renderManifest(panel,data,{locale:'en-US',editable:true,onPanelUpdate:next=>setData(value=>applyPanelUpdatesToDraft(value,next)),onEdit:edit=>setData(value=>applyDesignEditToDraft(value,panel,edit))}))}
  const mount=()=>React.act(()=>root.render(React.createElement(Harness)))
  const nav=()=>document.querySelector('nav'),label=text=>[...nav().querySelectorAll('button')].find(e=>e.getAttribute('aria-label')===text)
  const key=(element)=>element.dispatchEvent(new window.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}))
  try{await mount()
   const group=[...nav().querySelectorAll('button')].find(e=>e.textContent==='Original classification');if(!label('Independent leaf'))await React.act(()=>group.click())
   assert.ok(label('Independent leaf'));assert.equal(label('Independent leaf').closest('.dsh-panel-workspace-tree-record').querySelector('.dsh-panel-workspace-tree-record-toggle'),null)
   await React.act(()=>key(label('Independent leaf')))
   await React.act(()=>[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent==='New child').click())
   const created=Object.keys(current[section]).find(id=>!['root','child','deep','leaf'].includes(id));assert.ok(created)
   assert.equal(current[section][created].parent,'leaf');assert.equal(current[section][created].group,'Original classification')
   const branch=label('Independent leaf').closest('.dsh-panel-workspace-tree-record');const tail=branch.querySelector('.dsh-panel-workspace-tree-add');assert.ok(tail)
   await React.act(()=>tail.click());assert.equal(Object.values(current[section]).filter(row=>row.parent==='leaf').length,2)
   await React.act(()=>change(state()));assert.deepEqual(current,state(),'cancel restores canonical tree and independent content')
   const adds=nav().querySelectorAll('.dsh-panel-workspace-tree-add');await React.act(()=>adds[adds.length-1].click());const top=Object.values(current[section]).find(row=>!['root','child','deep','leaf'].includes(row.id));assert.ok(top);assert.equal(top.parent,undefined)
   await React.act(()=>change(state()))
   await React.act(()=>label('Parent').click())
   const remove=()=>document.querySelector('[data-testid="record-remove-root"]')
   await React.act(()=>remove().click());assert.ok(document.querySelector('dialog[open]'))
   await React.act(()=>[...document.querySelectorAll('dialog button')].find(e=>e.textContent==='Cancel').click());assert.deepEqual(current,state())
   await React.act(()=>remove().click())
   await React.act(()=>[...document.querySelectorAll('dialog button')].find(e=>e.textContent==='Delete only this item').click())
   assert.equal(current[section].root,undefined);assert.equal(current[section].child.parent,undefined);assert.equal(current[section].deep.parent,'child')
   await React.act(()=>change(state()));await React.act(()=>label('Parent').click());await React.act(()=>remove().click())
   await React.act(()=>[...document.querySelectorAll('dialog button')].find(e=>e.textContent==='Delete with children').click())
   assert.deepEqual(Object.keys(current[section]),['leaf'])
   const cross=state();cross[section].child.group='Other classification';cross[section].deep.group='Other classification'
   await React.act(()=>change(cross))
   if(!label('Child'))await React.act(()=>[...nav().querySelectorAll('button')].find(e=>e.textContent==='Other classification').click())
   await React.act(()=>key(label('Child')))
   await React.act(()=>[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent==='New sibling').click())
   const sibling=Object.values(current[section]).find(row=>!['root','child','deep','leaf'].includes(row.id))
   assert.equal(sibling.parent,'root','same-level creation retains canonical parent across classifications')
   assert.equal(sibling.group,'Other classification','the authored sibling classification wins over its parent classification')
   await React.act(()=>change(state()))
   allowed=false;await mount();assert.equal(nav().querySelector('.dsh-panel-workspace-tree-add'),null)
   await React.act(()=>key(label('Independent leaf')));assert.equal(document.querySelector('[role=menu]'),null)
  }finally{await React.act(()=>root.unmount())}
 })
}

test('a cross-classification sibling uses the canonical parent without copying another classification into the tree', async()=>{
 const {RecordHierarchyTree}=await import('../src/record-hierarchy-tree.tsx')
 const root=createRoot(document.getElementById('root')),created=[]
 const entries=[{section:'items',id:'parent'},{section:'items',id:'child',parent:'parent'}]
 try{
  await React.act(()=>root.render(React.createElement(PanelLocaleContext.Provider,{value:'en-US'},React.createElement(RecordHierarchyTree,{
   entries,rootSource:'items',childSource:'items',label:e=>e.id,onSelect(){},canCreate:()=>true,onCreate:(...args)=>created.push(args),addLabel:()=> 'Add item',
   group:e=>e.id==='parent'?'One':'Two',renderGroup:(_name,content)=>content,
  }))))
  assert.equal(document.querySelectorAll('button[aria-label="parent"]').length,1)
  const child=document.querySelector('button[aria-label="child"]')
  await React.act(()=>child.dispatchEvent(new window.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true})))
  await React.act(()=>[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent==='New sibling').click())
  assert.equal(created.length,1);assert.equal(created[0][1].id,'parent');assert.equal(created[0][2].id,'child')
 }finally{await React.act(()=>root.unmount())}
})
