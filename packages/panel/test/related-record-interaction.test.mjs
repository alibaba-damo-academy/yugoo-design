import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { stringify } from 'yaml'
const dom = new JSDOM('<!doctype html><div id="root"></div>',{url:'http://127.0.0.1:3000/'})
for(const key of ['window','document','HTMLElement','Element','Node','HTMLFormElement','HTMLInputElement','HTMLTextAreaElement','MutationObserver','DocumentFragment','CustomEvent'])globalThis[key]=dom.window[key]
globalThis.getComputedStyle=dom.window.getComputedStyle.bind(dom.window)
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react');globalThis.React=React
const {createRoot}=await import('react-dom/client')
const {renderManifest}=await import('../src/interpreter.ts')
const {createRelatedOwnerPort}=await import('../src/related-record-state.ts')
const {createPanelSaveBarrier}=await import('../src/panel-save-barrier.ts')
const {relatedFixture}=await import('./fixtures/related-records.mjs')
after(()=>dom.window.close())
async function harness(run, table=false) {
 const f=relatedFixture(),barrier=createPanelSaveBarrier(),root=createRoot(document.getElementById('root'))
 if(table){ f.target.fields.push({key:'grid',label:'Samples',control:'data_table',applies_to:['candidates']});f.parent.ui.children[0].children[0].related.editable_fields.push('grid') }
 const h={...f,unavailable:undefined,available:true,writes:[],media:[],registrations:[],errors:[]}
 const owners={topics:{manifest:f.parent,definition:stringify(f.parent),draft:f.sourceData},materials:{manifest:f.target,definition:stringify(f.target),draft:f.targetData}}
 h.port=createRelatedOwnerPort({current:()=>true,locked:()=>false,get:owner=>h.available?{...owners[owner],unavailable:owner==='materials'?h.unavailable:undefined,dirty:h.writes.length>0}:undefined,
  write:(owner,draft)=>{h.writes.push(owner);owners[owner].draft=draft;h.targetData=draft},
  registerBeforeSave:(owner,...args)=>{h.registrations.push(owner);return barrier.register(owner,...args)} })
 // Match the workspace's memoized project/session readers. Rerendering a draft
 // must not itself retry media or mask a missing explicit recovery action.
 const mediaOptions={artifactFiles:{'materials/artifacts/one.mp4':'v1','materials/artifacts/two.mp4':'v2','materials/artifacts/voice.mp3':'v3'},
  resolveMediaArtifact:async(path,signal)=>{h.media.push({path,signal});if(h.failMedia){h.failMedia=false;throw Error('Temporary media read failed')}return{found:true,url:'/media/'+path.split('/').pop(),mediaType:path.endsWith('.mp3')?'audio/mpeg':'video/mp4'}}}
 h.show=()=>React.act(async()=>root.render(renderManifest(f.parent,f.sourceData,{skill:'topics',locale:'en-US',editable:true,relatedOwners:h.port,...mediaOptions,
  beforeNavigate:navigate=>{void barrier.flush().then(navigate,error=>h.errors.push(error.message))}})))

 h.click=async text=>{const btn=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text||b.getAttribute('aria-label')===text);assert.ok(btn,text);await React.act(async()=>btn.click());await h.show()}
 h.type=async value=>{const el=document.querySelector('.dsh-related-owner textarea');assert.ok(el);await React.act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype,'value').set.call(el,value);el.dispatchEvent(new dom.window.Event('input',{bubbles:true}))});await h.show()}
 h.barrier=barrier
 try{await h.show();await run(h)}finally{await React.act(async()=>root.unmount())}
}
test('parent filter/order, complete owner edit, candidate native preview/abort, local media failure and unavailable owner stay isolated',async()=>harness(async h=>{
 await h.click('Beta')
 assert.deepEqual([...document.querySelectorAll('.dsh-related-owner-choices button')].map(b=>b.textContent),['Alternative video','First video','Missing media','Voice candidate'])
 assert.equal(h.media.length,0)
 await h.click('First video');assert.equal(document.querySelector('video').hasAttribute('autoplay'),false)
 await h.type('Human review one');await h.type('Human review two')
 assert.equal(h.targetData.body.materials['2'].facts.observation,'Human review two');assert.deepEqual(h.writes,['materials','materials'])
 assert.equal(h.targetData.receipts.exact.note,'Original technical receipt');assert.equal(document.querySelector('.dsh-related-owner input:not([readonly])'),null)
 await h.click('Voice candidate');assert.equal(h.media[0].signal.aborted,true);assert.ok(document.querySelector('audio'));assert.equal(document.querySelector('video'),null)
 await h.click('Missing media');assert.equal(document.querySelector('audio'),null);assert.match(document.querySelector('.dsh-related-owner').textContent,/missing|unavailable|not available/i);assert.ok(document.querySelector('.dsh-related-owner textarea'))
 h.unavailable='This Bundle is running.';await h.show();assert.equal(document.querySelector('.dsh-related-owner textarea'),null)
 h.available=false;await h.show();assert.match(document.body.textContent,/not loaded/)
 assert.ok(document.querySelector('.dsh-design-record-form'),'parent still reads')
}))
test('foreign native field pending input registers the TARGET owner; navigation blocks and Cancel discards pending without changing canonical',async()=>harness(async h=>{
 await h.click('Beta');await h.click('First video')
 await h.click('Add field')
 assert.ok(document.querySelector('[role="dialog"]'))
 const requests=h.media.length;await h.click('First video');assert.equal(h.media.length,requests+1);assert.ok(document.querySelector('[role="dialog"]'),'same-candidate media retry keeps native field input mounted')
 assert.deepEqual([...h.barrier.pendingSkills()],['materials']);assert.ok(h.registrations.every(x=>x==='materials'))
 await assert.rejects(h.barrier.flush('materials'),/field/i)
 await h.click('Alpha');assert.ok(document.querySelector('[role="dialog"]'),'failed flush retains current editor')
 assert.equal(h.errors.length,1)
 await React.act(async()=>h.barrier.discard());await h.show()
 assert.equal(document.querySelector('[role="dialog"]'),null);assert.equal(h.barrier.hasPendingChanges(),false)
 assert.equal(h.writes.length,0);assert.equal(h.targetData.body.materials['2'].facts.grid,undefined)
 await h.click('Alpha');assert.equal(document.querySelector('.dsh-related-owner textarea'),null)
},true))

test('reselecting the sole candidate recovers one failed media request without losing its owner draft',async()=>harness(async h=>{
 for(const key of Object.keys(h.targetData.body.materials))if(key!=='2')delete h.targetData.body.materials[key]
 h.failMedia=true
 await h.click('Beta');await h.click('First video')
 assert.equal(document.querySelectorAll('.dsh-related-owner-choices button').length,1)
 assert.equal(h.media.length,1);assert.match(document.body.textContent,/Temporary media read failed/)
 await h.type('Preserve review across retry')
 await h.click('First video')
 assert.equal(h.media.length,2,'explicit repeated candidate selection must request media again')
 assert.ok(document.querySelector('.dsh-related-owner video'));assert.equal(document.querySelector('video').hasAttribute('autoplay'),false)
 assert.equal(h.targetData.body.materials['2'].facts.observation,'Preserve review across retry')
 assert.equal(document.querySelector('.dsh-related-owner textarea').value,'Preserve review across retry')
}))
