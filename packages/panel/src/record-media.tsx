import {useState,type ReactElement} from 'react'
import type {ComponentNode,PanelManifest} from './dsl.ts'
import type {RenderOptions} from './interpreter.ts'
import {useRecordSelection} from './visual-components.tsx'
import {fieldValuesOf,recordsAtPath,sectionBindingOf,recordLabel,orderedRecordIds,pathGet,type DesignData} from './record-state.ts'
import {relatedMediaPath} from './related-record-state.ts'
import {ArtifactGallery} from './artifact-gallery.tsx'
import type {MediaExcerpt} from './native-media-playback.tsx'
import {PanelContentGroup} from './panel-workspace.tsx'
import {PanelContentState} from './panel-content-state.tsx'
import {panelText} from './panel-i18n.tsx'

export function mediaTiming(record:Record<string,unknown>,binding:NonNullable<NonNullable<ComponentNode['media']>['timing']>):MediaExcerpt|undefined{
 const start=record[binding.in],end=record[binding.out],rate=binding.rate?record[binding.rate]??1:1,hold=binding.hold?record[binding.hold]??0:0
 return [start,end,rate,hold].every(value=>typeof value==='number'&&Number.isFinite(value))&&Number(start)>=0&&Number(end)>Number(start)&&Number(rate)>0&&Number(hold)>=0?{start:Number(start),end:Number(end),rate:Number(rate),hold:Number(hold)}:undefined
}
export function mediaTimeline(data:DesignData,manifest:PanelManifest,section:string,id:string,binding:NonNullable<NonNullable<ComponentNode['media']>['timing']>):{start?:number;end?:number}{
 const def=sectionBindingOf(manifest,section),map=recordsAtPath(data,def.recordsPath),values=map[id]&&fieldValuesOf(map[id]!,def.fieldsPath)
 if(!values)return{}
 const order=def.orderPath?pathGet(data,def.orderPath):undefined,ids=orderedRecordIds(map,Array.isArray(order)?order:undefined)
 let time=0
 for(const key of ids){const record=fieldValuesOf(map[key]!,def.fieldsPath);if(binding.sequence&&String(record[binding.sequence]??'')!==String(values[binding.sequence]??''))continue
  const timing=mediaTiming(record,binding);if(!timing)return{}
  const duration=(timing.end-timing.start)/timing.rate+timing.hold;if(key===id)return{start:time,end:time+duration};time+=duration
 };return{}
}
/** A read-only view. All facts remain in the selected record and its real source owner. */
export function RecordMedia({node,manifest,data,options}:{node:ComponentNode;manifest:PanelManifest;data:DesignData;options?:RenderOptions}):ReactElement|null{
 const {selected}=useRecordSelection(),binding=node.media!,locale=options?.locale,t=(key:Parameters<typeof panelText>[0],values?:Record<string,string|number>)=>panelText(key,locale,values)
 const [view,setView]=useState<{key:string;mode:'source'|'edit';attempt:number}>()
 if(!selected||selected.section!==node.source)return null
 const def=sectionBindingOf(manifest,selected.section),raw=recordsAtPath(data,def.recordsPath)[selected.record];if(!raw)return null
 const record=fieldValuesOf(raw,def.fieldsPath),ref=binding.reference?manifest.fields.find(field=>field.key===binding.reference&&field.applies_to?.includes(selected.section))?.options_from_panel:undefined
 const owner=ref?.panel_type??options?.skill
 let source=record
 if(ref){
  const target=options?.relatedOwners?.get(ref.panel_type),section=target&&sectionBindingOf(target.manifest,ref.section_id),id=record[binding.reference!]
  const pool=target&&section?recordsAtPath(target.draft,section.recordsPath):options?.panelData?.(ref.panel_type,ref.section_id)
  const found=typeof id==='string'&&pool&&Object.hasOwn(pool,id)?pool[id]:undefined
  if(!found)return <PanelContentGroup title={node.title??t('mediaSource')}><PanelContentState state='unavailable' message={t('mediaSourceUnresolved')}/></PanelContentGroup>
  source=section?fieldValuesOf(found,section.fieldsPath):found
 }
 const file=source[binding.file];if((typeof file!=='string'||!file)&&!node.description)return null
 const path=owner&&relatedMediaPath(owner,file),sourceId=binding.reference?record[binding.reference]:selected.record,title=recordLabel(source,String(sourceId??''))
 const key=JSON.stringify([selected.section,selected.record,path]),mode=view?.key===key?view.mode:'source',attempt=view?.key===key?view.attempt:0
 const timing=binding.timing&&mediaTiming(record,binding.timing),timeline=binding.timing&&mediaTimeline(options?.canonicalData??data,manifest,selected.section,selected.record,binding.timing)
 const sequenceKey=binding.timing?.sequence,sequenceField=sequenceKey?manifest.fields.find(field=>field.key===sequenceKey&&field.applies_to?.includes(selected.section)):undefined,sequenceSection=sequenceField?.options_from_section
 const sequenceDef=sequenceSection?sectionBindingOf(manifest,sequenceSection):undefined,sequenceId=sequenceKey&&record[sequenceKey]
 const sequencePool=sequenceDef?recordsAtPath(data,sequenceDef.recordsPath):undefined
 const sequenceRecord=sequencePool&&typeof sequenceId==='string'&&Object.hasOwn(sequencePool,sequenceId)?sequencePool[sequenceId]:undefined
 const sequenceName=sequenceRecord?recordLabel(fieldValuesOf(sequenceRecord,sequenceDef!.fieldsPath),String(sequenceId)):t(typeof sequenceId==='string'&&sequenceId?'mediaSequenceUnavailable':'mediaSequenceUnassigned')
 const duration=timing?(timing.end-timing.start)/timing.rate+timing.hold:undefined,measured=binding.duration?source[binding.duration]:undefined
 return <PanelContentGroup title={node.title??title}>
  <div className='dsh-record-media' data-record-media={node.id}>
   <strong>{title}</strong>
   {typeof measured==='number'?<p>{t('mediaMeasuredSource',{seconds:measured.toFixed(3)})}</p>:null}
   {timing?<dl className='dsh-record-media-timing'>
    {sequenceKey?<><dt>{t('mediaSequenceName')}</dt><dd>{sequenceName}</dd></>:null}
    <dt>{t('mediaSourceRange')}</dt><dd>{timing.start.toFixed(3)}–{timing.end.toFixed(3)} s</dd>
    <dt>{t('mediaRateHold')}</dt><dd>{timing.rate}× + {timing.hold} s</dd>
    <dt>{t('mediaOutputLength')}</dt><dd>{duration!.toFixed(3)} s</dd>
    <dt>{t('mediaSequenceRange')}</dt><dd>{timeline?.start!==undefined?`${timeline.start.toFixed(3)}–${timeline.end!.toFixed(3)} s`:t('mediaTimelineUnknown')}</dd>
   </dl>:null}
   {binding.timing&&!timing?<PanelContentState state='error' message={t('mediaTimingInvalid')}/>:null}
   {timing?<p>{t('mediaPreviewMeaning')}</p>:null}
   {path?<>
    <div className='dsh-native-media-actions'>
     <button type='button' aria-pressed={view?.key===key&&mode==='source'} onClick={()=>setView({key,mode:'source',attempt:attempt+1})}>{t(ref?'mediaOpenSource':'mediaOpenFile')}</button>
     {timing&&/\.(mp4|m4v|mov|webm|mp3|wav|ogg)$/iu.test(path)?<button type='button' aria-pressed={view?.key===key&&mode==='edit'} onClick={()=>setView({key,mode:'edit',attempt:attempt+1})}>{t('mediaOpenEdit')}</button>:null}
    </div>
    {view?.key===key?<ArtifactGallery key={`${key}:${attempt}`} paths={[path]} currentPath={path} options={options} excerpt={mode==='edit'&&timing?timing:undefined}/>:null}
   </>:<PanelContentState state='empty' message={node.description??t('mediaSourceUnresolved')}/>}
  </div>
 </PanelContentGroup>
}
