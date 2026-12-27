import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { register } from 'tsx/esm/api'
register()
const require = createRequire(import.meta.url)
const nativeStub = 'data:text/javascript,' + encodeURIComponent(`
  import { useEffect } from ${JSON.stringify(pathToFileURL(require.resolve('react')).href)};
  export const acquireDesignUiFont = () => ({ready: Promise.resolve({status:'ready'}),release(){}});
  export function Excalidraw(props) {
    globalThis.nativeCanvasProps = props;
    useEffect(() => { props.excalidrawAPI(globalThis.nativeCanvasAPI) }, []);
    return null;
  }
`)
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier === '@excalidraw/excalidraw') return {url:nativeStub,shortCircuit:true}
  if (specifier.endsWith('.css')) return {url:'data:text/javascript,export {}',shortCircuit:true}
  return next(specifier, context)
} })
const { default: Surface } = await import('../src/excalidraw-surface.tsx')
hook.deregister()
const dom = new JSDOM('<!doctype html><div id="root"></div>')
for (const key of ['window','document','HTMLElement','Element','Node','Event','MutationObserver','getComputedStyle']) globalThis[key] = dom.window[key]
globalThis.React = React
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const box = {id:'large',type:'rectangle',x:8000,y:5000,width:5000,height:3000,isDeleted:false}
const state = {viewBackgroundColor:'#fff',isLoading:false,width:1000,height:700,scrollX:0,scrollY:0,zoom:{value:1}}
async function mount(elements = [box], disabled = false) {
  const root = createRoot(document.getElementById('root')), fits = [], edits = []
  globalThis.nativeCanvasProps = undefined
  globalThis.nativeCanvasAPI = {scrollToContent(...args) { fits.push(args) }}
  await React.act(async () => { root.render(React.createElement(Surface, {
    scene:{elements,appState:{viewBackgroundColor:'#fff'},files:{}},scope:{skill:'whiteboard',assetsDirectory:'attachments'},
    disabled,register:()=>()=>{},onChange:value=>edits.push(value),
  })); await Promise.resolve() })
  assert.ok(globalThis.nativeCanvasProps, 'native scene mounted after file/font preparation')
  const emit = async (appState, scene = elements) => React.act(() => globalThis.nativeCanvasProps.onChange(scene, {...state,...appState}, {}))
  return {fits,edits,emit,close:()=>React.act(()=>root.unmount())}
}

test('native scene restoration waits for dimensions, fits once, and leaves subsequent viewport changes alone', async () => {
  const f = await mount()
  try {
    await f.emit({isLoading:true})
    await f.emit({width:0})
    await f.emit({height:0})
    assert.equal(f.fits.length,0)
    await f.emit({})
    assert.deepEqual(f.fits,[[undefined,{fitToContent:true,viewportZoomFactor:0.8,animate:false}]])
    await f.emit({scrollX:900,scrollY:-200,zoom:{value:.3}})
    await f.emit({width:1400,height:900,scrollX:900,zoom:{value:.3}})
    assert.equal(f.fits.length,1,'manual pan/zoom and later resizing never refit')
    assert.equal(f.edits.length,0,'viewport initialization is not a design edit')
  } finally {await f.close()}
})

test('read-only scenes also open with a fit; reopening another native surface gets its own initial viewport', async () => {
  for (const disabled of [true,false]) {
    const f = await mount([box],disabled)
    try {await f.emit({});assert.equal(f.fits.length,1);assert.equal(f.edits.length,0)}
    finally {await f.close()}
  }
})

test('an empty restored board never recenters the first user drawing or serializes viewport state', async () => {
  const f = await mount([])
  try {
    await f.emit({})
    await f.emit({scrollX:500,zoom:{value:2}},[box])
    assert.equal(f.fits.length,0)
    assert.equal(f.edits.length,1)
    const saved = JSON.parse(f.edits[0].content)
    assert.deepEqual(saved.appState,{viewBackgroundColor:'#fff'})
    assert.deepEqual(saved.elements,[box])
  } finally {await f.close()}
})
