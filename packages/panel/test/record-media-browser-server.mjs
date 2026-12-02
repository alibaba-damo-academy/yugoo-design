/** Only the synthetic source fixture is writable. Existing media paths are read-only inputs. */
import {createServer} from 'node:http'
import {createReadStream} from 'node:fs'
import {readFile,writeFile,stat,mkdir} from 'node:fs/promises'
import {join,resolve,extname} from 'node:path'
import {createHash} from 'node:crypto'
import {kit,states,openStore,validate} from '../../skills-video/test/helpers.mjs'
import {applyPanelEdit,validatorFromSchemaYaml,parseSchemaYaml} from '../../core/lib/index.js'
const {register}=await import('tsx/esm/api');register()
const {projectDesignGraph}=await import('../../core/src/design-graph.ts')
const out=process.env.MEDIA_F04_OUT,stateRoot=process.env.MEDIA_F04_STATE,existing=process.env.MEDIA_F04_INPUT_ROOT,resultFile=process.env.MEDIA_F04_RESULT
if(!out||!stateRoot||!existing||!resultFile)throw Error('Explicit build/state and existing media roots required')
await mkdir(stateRoot,{recursive:true});const store=await openStore(stateRoot)
const original=JSON.parse(await readFile(join(existing,'film_takes/film_takes.json'),'utf8'))
const movie=join(existing,original.takes.second_v5.media_file),voice=join(existing,original.takes.first_voice.media_file)
const aliases={'film_takes/artifacts/source.mp4':movie,'film_takes/artifacts/voice.mp3':voice,'film_edit/artifacts/english-baseline.mp4':movie,'film_edit/artifacts/chinese-baseline.mp4':movie,'film_edit/artifacts/existing-result.mp4':resultFile}
const artifactFiles=Object.fromEntries(await Promise.all(Object.entries(aliases).map(async([key,file])=>{const info=await stat(file);return[key,`${info.size}:${info.mtimeMs}`]})))
let edit=await store.read('film_edit')
if(!edit){
 edit={cuts:{E1:{id:'E1',title:'English cut one',take_id:'video',mix_id:'EN',in_s:0,out_s:4,rate:1,hold_after_s:.5},Z1:{id:'Z1',title:'中文剪辑一',take_id:'video',mix_id:'ZH',in_s:1,out_s:4,rate:1,hold_after_s:0},E2:{id:'E2',title:'English cut two',take_id:'video',mix_id:'EN',in_s:4,out_s:6,rate:2,hold_after_s:0}},cuts_order:['E1','Z1','E2'],cues:{},cues_order:[],mixes:{EN:{id:'EN',title:'English sample — synthetic sequence',baseline_file:'film_edit/artifacts/english-baseline.mp4',master_file:'film_edit/artifacts/existing-result.mp4'},ZH:{id:'ZH',title:'中文样例 — 合成序列',baseline_file:'film_edit/artifacts/chinese-baseline.mp4'}},mixes_order:['EN','ZH']}
 await applyPanelEdit(store,{skill:'film_edit',state:edit},async()=>{},validatorFromSchemaYaml(kit.skills.find(s=>s.name==='film_edit').metadata.schemaYaml))
}
const fixture=async()=>({states:{...states,film_edit:await store.read('film_edit'),film_takes:{takes:{video:{id:'video',title:'Existing source video — actual media fixture',shot_id:'S2',media_file:'film_takes/artifacts/source.mp4',duration_s:17.600998,decision:'unreviewed'},voice:{id:'voice',title:'Existing speech — actual media fixture',shot_id:'S1',media_file:'film_takes/artifacts/voice.mp3',duration_s:20.4,decision:'unreviewed'}},takes_order:['video','voice'],runs:{}}},panels:Object.fromEntries(kit.skills.map(s=>[s.name,s.metadata.panelManifest])),manifests:Object.fromEntries(kit.skills.map(s=>[s.name,s.metadata.skillManifest])),artifactFiles})
const graphFor=values=>projectDesignGraph(Object.fromEntries(Object.entries(values).map(([name,state])=>[name+'/'+name+'.json',state])),'source-fixture',Object.fromEntries(kit.skills.map(skill=>[skill.name+'/'+skill.name+'.json',parseSchemaYaml(skill.metadata.schemaYaml)])),{purpose:'storage'})
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://127.0.0.1')
 if(url.pathname==='/fixture'){const value=await fixture();value.states.film_shots.shots.S2.title='中文v9 · 修正规则与打勾';value.graph=graphFor(value.states);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));return}
 if(url.pathname==='/save'&&req.method==='POST'){
  let body='';for await(const chunk of req)body+=chunk;const request=JSON.parse(body);if(request.skill!=='film_edit')throw Error('This fixture saves only its edit owner')
  const skill=kit.skills.find(s=>s.name===request.skill);const issues=await validate('film_edit',request.state,undefined,['state']);if(issues.length)throw Error(JSON.stringify(issues));const before=await store.read('film_edit')
  await applyPanelEdit(store,{skill:request.skill,state:request.state},async()=>{},validatorFromSchemaYaml(skill.metadata.schemaYaml));const checkpoint=await store.head()
  await writeFile(join(stateRoot,'last-save.json'),JSON.stringify({before,after:request.state,checkpoint},null,2));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({eventId:request.eventId,commit:checkpoint,skill:request.skill,state:request.state}));return
 }
 if(url.pathname==='/media'){
  const path=url.searchParams.get('path'),file=aliases[path];if(!file){res.writeHead(404);res.end();return}const info=await stat(file),match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??'');const start=match?Number(match[1]):0,end=match&&match[2]?Math.min(Number(match[2]),info.size-1):info.size-1
  if(start>end||start>=info.size){res.writeHead(416);res.end();return}res.writeHead(match?206:200,{'Content-Type':path.endsWith('.mp3')?'audio/mpeg':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,...match?{'Content-Range':`bytes ${start}-${end}/${info.size}`}:{}});createReadStream(file,{start,end}).pipe(res);return
 }
 if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><meta charset="utf-8"><title>F04 source media review</title><style>html,body,#root{margin:0;height:100%;font-family:system-ui} .f04-fixture-toolbar{height:42px;display:flex;align-items:center;gap:8px;padding:0 10px;box-sizing:border-box}</style><div id="root"></div><script type="module" src="/fixture.js"></script></html>');return}
 const path=resolve(out,'.'+url.pathname);if(!path.startsWith(resolve(out)+'/'))throw Error('Invalid static path');const bytes=await readFile(path);res.setHeader('Content-Type',extname(path)==='.js'?'application/javascript':extname(path)==='.css'?'text/css':'application/octet-stream');res.end(bytes)
}catch(error){res.writeHead(500);res.end(String(error.message))}})
server.listen(0,'127.0.0.1',()=>{const url=`http://127.0.0.1:${server.address().port}`;console.log(JSON.stringify({url,stateRoot,scope:'source fixture only; existing media read-only; no native Agent or generation'}));void writeFile(join(stateRoot,'server.json'),JSON.stringify({url,pid:process.pid}))})
