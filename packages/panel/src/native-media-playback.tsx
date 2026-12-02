import {useEffect,useRef,useState} from 'react'
import {panelText} from './panel-i18n.tsx'
import {PanelContentState} from './panel-content-state.tsx'

export interface MediaExcerpt {start:number;end:number;rate:number;hold:number}
/** Browser playback only. It never renders a file or claims frame-accurate output. */
export function NativeMediaPlayback({url,kind,excerpt,locale,onError}:{url:string;kind:'video'|'audio';excerpt?:MediaExcerpt;locale?:string;onError:()=>void}){
 const media=useRef<HTMLMediaElement|null>(null),frame=useRef<number>(),active=useRef(false),run=useRef(0),position=useRef(0),holding=useRef<number>()
 const [ready,setReady]=useState(false),[running,setRunning]=useState(false),[elapsed,setElapsed]=useState(0),[sourceTime,setSourceTime]=useState(0),[error,setError]=useState<string>()
 const motion=excerpt?(excerpt.end-excerpt.start)/excerpt.rate:0,total=motion+(excerpt?.hold??0)
 const stop=()=>{run.current++;active.current=false;media.current?.pause();if(frame.current!==undefined)cancelAnimationFrame(frame.current);setRunning(false)}
 useEffect(()=>{const element=media.current;position.current=0;holding.current=undefined;setElapsed(0);setRunning(false);setError(undefined);setReady(Number.isFinite(element?.duration));if(element&&excerpt&&Number.isFinite(element.duration)&&excerpt.start<element.duration)element.currentTime=excerpt.start;setSourceTime(element?.currentTime??0);return()=>{run.current++;active.current=false;element?.pause();if(frame.current!==undefined)cancelAnimationFrame(frame.current)}},[url,excerpt?.start,excerpt?.end,excerpt?.rate,excerpt?.hold])
 const play=async()=>{
  const element=media.current;if(!element||!excerpt)return
  if(active.current){stop();return}
  setError(undefined)
  if(!Number.isFinite(element.duration)||excerpt.end>element.duration+.001){setError(panelText('mediaRangeUnavailable',locale));return}
  if(position.current>=total)position.current=0
  const generation=++run.current;active.current=true;setRunning(true)
  const beginHold=()=>{element.pause();element.currentTime=Math.max(excerpt.start,excerpt.end-.000001);holding.current=performance.now()-(Math.max(0,position.current-motion))*1000}
  try{
   if(position.current>=motion)beginHold()
   else{holding.current=undefined;element.playbackRate=excerpt.rate;element.currentTime=excerpt.start+position.current*excerpt.rate;await element.play()}
   if(generation!==run.current||!active.current)return
   const tick=()=>{
    if(generation!==run.current||!active.current)return
    if(holding.current===undefined){position.current=Math.max(0,(element.currentTime-excerpt.start)/excerpt.rate);if(element.currentTime>=excerpt.end||element.ended){position.current=motion;beginHold()}}
    if(holding.current!==undefined)position.current=motion+(performance.now()-holding.current)/1000
    position.current=Math.min(total,position.current);setElapsed(position.current);setSourceTime(element.currentTime)
    if(position.current>=total){stop();return}
    frame.current=requestAnimationFrame(tick)
   };tick()
  }catch{if(generation===run.current&&active.current){stop();setError(panelText('mediaPlaybackUnavailable',locale))}}
 }
 const metadata=()=>{setReady(true);if(excerpt&&media.current){if(excerpt.start<media.current.duration)media.current.currentTime=excerpt.start;else setError(panelText('mediaRangeUnavailable',locale))}}
 const props={src:url,controls:!excerpt,preload:excerpt?'metadata' as const:'none' as const,onError,onLoadedMetadata:metadata,onTimeUpdate:()=>{if(media.current)setSourceTime(media.current.currentTime)},ref:(element:HTMLVideoElement|HTMLAudioElement|null)=>{media.current=element}}
 return <div className='dsh-native-media'>
  {kind==='video'?<video {...props} playsInline/>:<audio {...props}/>}
  {excerpt&&!ready?<PanelContentState state='loading' appearance='compact' message={panelText('refreshing',locale)}/>:null}
  {excerpt?<div className='dsh-native-media-actions'>
   <button type='button' disabled={!ready} onClick={()=>void play()}>{panelText(running?'mediaPausePreview':'mediaPlayPreview',locale)}</button>
   <button type='button' onClick={()=>{stop();position.current=0;holding.current=undefined;setElapsed(0);setSourceTime(excerpt.start);if(media.current)media.current.currentTime=excerpt.start}}>{panelText('mediaResetPreview',locale)}</button>
   <span role='timer'>{panelText('mediaPreviewClock',locale,{source:sourceTime.toFixed(3),output:elapsed.toFixed(3),total:total.toFixed(3)})}</span>
  </div>:null}
  {error?<PanelContentState state='error' appearance='compact' message={error}/>:null}
 </div>
}
