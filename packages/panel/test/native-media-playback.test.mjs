// Browser controls use a media-element clock; decoding is a separate real-browser receipt.
import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://panel.test/'})
for(const key of ['window','document','HTMLElement','Element','Node'])globalThis[key]=dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react');globalThis.React=React
const {createRoot}=await import('react-dom/client')
const {NativeMediaPlayback}=await import('../src/native-media-playback.tsx')
after(()=>dom.window.close())
test('excerpt auditions range/rate/hold, pauses on unmount, and retires late play completions',async t=>{
 let clock=0,counter=0,pauses=0,resolvePlay,delayed=false;const frames=new Map()
 t.mock.method(performance,'now',()=>clock)
 globalThis.requestAnimationFrame=fn=>{frames.set(++counter,fn);return counter};globalThis.cancelAnimationFrame=id=>frames.delete(id)
 const proto=dom.window.HTMLMediaElement.prototype
 Object.defineProperty(proto,'duration',{configurable:true,get:()=>20})
 proto.pause=function(){pauses++};proto.play=function(){return delayed?new Promise(resolve=>{resolvePlay=resolve}):Promise.resolve()}
 const root=createRoot(document.getElementById('root'))
 let excerpt={start:2,end:6,rate:2,hold:.5};const render=()=>root.render(React.createElement(NativeMediaPlayback,{url:'/real.mp4',kind:'video',excerpt,locale:'en-US',onError(){throw Error('unexpected error')}}))
 const click=async text=>React.act(async()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent===text);assert.ok(b,text);b.click()})
 const tick=async()=>React.act(async()=>{const callbacks=[...frames.values()];frames.clear();callbacks.forEach(fn=>fn(clock))})
 try{
  await React.act(async()=>render());const media=document.querySelector('video');assert.equal(media.hasAttribute('autoplay'),false)
  await React.act(async()=>media.dispatchEvent(new dom.window.Event('loadedmetadata')))
  await click('Play edit preview');assert.equal(media.playbackRate,2);assert.equal(media.currentTime,2)
  media.currentTime=6;await tick();assert.ok(media.currentTime<6&&media.currentTime>5.99)
  clock=500;await tick();assert.match(document.body.textContent,/2\.500 \/ 2\.500/);assert.equal(frames.size,0)
  delayed=true;await click('Play edit preview');await click('Pause preview');const pending=resolvePlay
  delayed=false;await click('Play edit preview');assert.equal(frames.size,1);await React.act(async()=>pending());assert.equal(frames.size,1,'late promise must not create a second playback loop')
  excerpt={start:1,end:4,rate:1,hold:0};await React.act(render)
  assert.equal(frames.size,0,'editing the excerpt retires the running clock');assert.ok([...document.querySelectorAll('button')].some(b=>b.textContent==='Play edit preview'))
  assert.equal(media.currentTime,1);assert.match(document.body.textContent,/1\.000.*0\.000 \/ 3\.000/)
  await click('Play edit preview');assert.equal(frames.size,1,'one click restarts the changed excerpt')
  const before=pauses;await React.act(async()=>root.unmount());assert.ok(pauses>before);assert.equal(frames.size,0)
 }finally{if(document.getElementById('root').childNodes.length)await React.act(async()=>root.unmount())}
})
