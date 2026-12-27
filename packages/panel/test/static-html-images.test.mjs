import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
const {register}=await import('tsx/esm/api');register()
const dom=new JSDOM('<div id="root"></div>',{pretendToBeVisual:true,url:'https://panel.test/'})
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react');globalThis.React=React
const {createRoot}=await import('react-dom/client')
const {bundleImagePath,projectImagePath,prepareHtmlImages,staticImageDataUrl,useStaticHtmlImages,STATIC_IMAGE_URL_TEXT_BYTES}=await import('../src/client/panels/artifact-html-images.ts')
const {PanelLocaleContext}=await import('../src/panel-i18n.tsx')
const {secureDesignSrcDoc}=await import('../src/client/srcdoc-security.ts')
const path='example/artifacts/board.html',image='example/artifacts/顾问.png'
// Synthetic transport/container fixtures only. Pixel decoding uses real PNGs
// in the separate browser/native acceptance, never these header-only bytes.
const png=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000','hex')
const binary=(bytes=png,type='image/png')=>({found:true,mediaType:type,base64:bytes.toString('base64'),byteLength:bytes.length})
const tick=()=>new Promise(resolve=>setTimeout(resolve,15))

test('static relative references stay inside the real Bundle while old cross-Bundle previews remain supported',()=>{
  for(const src of ['./顾问.png','顾问.png','%E9%A1%BE%E9%97%AE.png?preview=1#one'])assert.equal(bundleImagePath(path,src),image)
  assert.equal(bundleImagePath(path,'../images/person.webp'),'example/images/person.webp')
  for(const src of ['../../outside/a.png','../../other/../example/a.png','%2e%2e/%2e%2e/other/a.png','/tmp/a.png','//server/a.png','https://server/a.png','file:/tmp/a.png','data:image/png;base64,YQ==','..\\a.png','%zz.png','bad%7f.png'])assert.equal(bundleImagePath(path,src),undefined,src)
  assert.equal(projectImagePath('page_design/pages/home.html','../../design_style/images/logo.png'),'design_style/images/logo.png')
  assert.equal(bundleImagePath('../unsafe.html','a.png'),undefined)
})

test('transport length and real container signatures must match the existing supported format',()=>{
  assert.match(staticImageDataUrl(image,binary()),/^data:image\/png;base64,/)
  for(const value of [binary(Buffer.from('<svg/>')),binary(png,'image/jpeg'),{...binary(),byteLength:1},{...binary(),byteLength:10*1024*1024+1},{...binary(),base64:'bad='},{...binary(),base64:' '+binary().base64}])assert.equal(staticImageDataUrl(image,value),undefined)
  assert.equal(staticImageDataUrl('example/artifacts/file.pdf',binary()),undefined)
  assert.match(staticImageDataUrl('example/artifacts/a.jpg',binary(Buffer.from([255,216,255,0]),'image/jpeg')),/^data:image\/jpeg/)
  assert.match(staticImageDataUrl('example/artifacts/a.webp',binary(Buffer.from('RIFF0000WEBP'),'image/webp')),/^data:image\/webp/)
})

test('projection deduplicates reads but counts every injected image and keeps CSP policy intact',()=>{
  const html='<h1>Board</h1><img src="顾问.png" alt="Original"><img src="顾问.png"><p>Notes</p>'
  const p=prepareHtmlImages(path,html,{sameBundle:true})
  assert.deepEqual(p.paths,[image]);assert.equal(p.uses.get(image),2)
  const failed=p.render({[image]:null},{loading:'Loading',unavailable:'Unavailable'})
  assert.match(failed,/Original — Unavailable/);assert.match(failed,/Notes/)
  const successful=p.render({[image]:staticImageDataUrl(image,binary())},{loading:'Loading',unavailable:'Unavailable'})
  assert.doesNotMatch(successful,/Unavailable/);assert.match(successful,/alt="Original"/)
  const secured=secureDesignSrcDoc(successful,'static-document')
  assert.match(secured,/img-src data: blob:/);assert.match(secured,/connect-src 'none'/);assert.match(secured,/script-src 'none'/)
  assert.doesNotMatch(html,/data:image/)
})

async function harness(run){
  const container=document.getElementById('root'),root=createRoot(container)
  const trace=[]
  let snapshot,props={path,html:'<h1>Readable</h1><img src="顾问.png"><p>Keep text</p>',files:{[path]:'h1',[image]:'i1'},read:async()=>binary()}
  function Harness(){snapshot=useStaticHtmlImages(props.path,props.html,{skill:'example',readBinaryArtifact:props.read,artifactFiles:props.files,sourceRevision:'source'},props.refresh);trace.push({length:snapshot?.length??0,urls:(snapshot?.match(/data:image/g)??[]).length});return null}
  const show=async patch=>{props={...props,...patch};await React.act(async()=>{root.render(React.createElement(PanelLocaleContext.Provider,{value:'en-US'},React.createElement(Harness)));await tick()})}
  try{await run({show,html:()=>snapshot,trace})}finally{await React.act(async()=>root.unmount())}
}

test('image-only changes hydrate without editing HTML; unrelated inventory stays cached and unindexed paths are not read',async()=>harness(async({show,html})=>{
  let calls=0;const read=async()=>{calls++;return binary()}
  await show({read});assert.equal(calls,1);assert.match(html(),/data:image\/png/)
  await show({files:{[path]:'h1',[image]:'i1','other/record.json':'changed'}});assert.equal(calls,1)
  await show({files:{[path]:'h1'}});assert.doesNotMatch(html(),/data:image/);assert.equal(calls,1)
  await show({files:{[path]:'h1',[image]:'i2'}});assert.equal(calls,2);assert.match(html(),/data:image\/png/)
  await show({html:'<h1>Keep text</h1><img src="../../outside.png">',files:{'outside.png':'exists',[path]:'h2'}});assert.equal(calls,2);assert.match(html(),/Keep text/)
}))

test('switching a board cancels queued reads and old in-flight data cannot replace the new view',async()=>harness(async({show,html})=>{
  const calls=[];let finish
  const read=file=>{calls.push(file);if(file===image)return new Promise(resolve=>{finish=resolve});return Promise.resolve(binary())}
  await show({read,html:'<h1>Old</h1><img src="顾问.png"><img src="later.png">',files:{[path]:'h1',[image]:'i1','example/artifacts/later.png':'l1'}})
  assert.deepEqual(calls,[image])
  await show({path:'example/artifacts/new.html',html:'<h1>New</h1><img src="new.png">',files:{'example/artifacts/new.html':'h2','example/artifacts/new.png':'n1'}})
  await React.act(async()=>{finish(binary());await tick()})
  assert.ok(!calls.includes('example/artifacts/later.png'));assert.match(html(),/New/);assert.doesNotMatch(html(),/>Old</)
}))

test('a repeated large image is locally omitted by actual data-URL text cost while smaller siblings remain',async()=>harness(async({show,html})=>{
  const large=Buffer.alloc(8*1024*1024);png.copy(large)
  const calls=[];const read=async file=>{calls.push(file);return binary(file.endsWith('large.png')?large:png)}
  const largePath='example/artifacts/large.png'
  await show({read,html:'<h1>Budget board</h1><img src="large.png"><img src="large.png"><img src="large.png"><img src="顾问.png"><p>Readable notes</p>',files:{[path]:'b1',[largePath]:'large',[image]:'i1'}})
  assert.ok(staticImageDataUrl(largePath,binary(large)).length*3>STATIC_IMAGE_URL_TEXT_BYTES)
  assert.equal((html().match(/data:image\/png/g)??[]).length,1);assert.match(html(),/Readable notes/)
  assert.equal(calls.filter(file=>file===largePath).length,1,'duplicate tags share the first bounded read')
}))

test('cached images cannot exceed the new budget in the render before a changed HTML policy effect',async()=>harness(async({show,html,trace})=>{
  const large=Buffer.alloc(9*1024*1024);png.copy(large)
  const read=async()=>binary(large)
  await show({read,html:'<h1>One image</h1><img src="顾问.png">'})
  assert.equal((html().match(/data:image/g)??[]).length,1)
  const start=trace.length
  await show({html:'<h1>Repeated cached image</h1><img src="顾问.png"><img src="顾问.png"><img src="顾问.png">'})
  assert.ok(trace.slice(start).every(render=>render.length<STATIC_IMAGE_URL_TEXT_BYTES),'every render, including before effects, must respect the current policy')
  assert.ok(trace.slice(start).every(render=>render.urls===0),'an old reader snapshot is unavailable under the new multiplicity policy')
}))

test('a deterministic format failure settles once and recovers on file identity or explicit refresh',async()=>harness(async({show,html})=>{
  let calls=0,bad=true;const read=async()=>{calls++;return binary(bad?Buffer.from('not a PNG'):png)}
  await show({read});await React.act(async()=>{await new Promise(resolve=>setTimeout(resolve,300))})
  assert.equal(calls,1,'a known invalid container is not a transport retry');assert.doesNotMatch(html(),/data:image/)
  bad=false;await show({files:{[path]:'h1',[image]:'i2'}});assert.equal(calls,2);assert.match(html(),/data:image\/png/)
  bad=true;await show({files:{[path]:'h1',[image]:'i3'}});assert.equal(calls,3)
  bad=false;await show({refresh:1});assert.equal(calls,4);assert.match(html(),/data:image\/png/)
}))

test('transient transport errors retain the existing retry window',async()=>harness(async({show,html})=>{
  let calls=0;const read=async()=>{if(++calls===1)throw Error('temporary transport outage');return binary()}
  await show({read});await React.act(async()=>{await new Promise(resolve=>setTimeout(resolve,350))})
  assert.equal(calls,2);assert.match(html(),/data:image\/png/)
}))

test('changing one image hash retains an unchanged sibling cache and its budget charge',async()=>harness(async({show,html})=>{
  const sibling='example/artifacts/sibling.png',calls=[];const read=async file=>{calls.push(file);return binary()}
  await show({read,html:'<img src="顾问.png"><img src="sibling.png">',files:{[path]:'h1',[image]:'i1',[sibling]:'s1'}})
  assert.equal(calls.length,2)
  await show({files:{[path]:'h1',[image]:'i2',[sibling]:'s1'}})
  assert.equal(calls.filter(file=>file===image).length,2);assert.equal(calls.filter(file=>file===sibling).length,1)
  assert.equal((html().match(/data:image/g)??[]).length,2)
}))
