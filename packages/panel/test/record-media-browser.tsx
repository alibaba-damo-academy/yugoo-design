/** Source browser fixture with existing real media, no native Agent or generation. */
import {useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {DesignWorkspace} from '../src/client/workspace.tsx'
import {panelStore} from '../src/client/store.ts'
import {PanelSamplePreview} from '../src/sample-preview.tsx'
import {createPanelComponentExample} from '../src/component-examples.ts'
import '../src/visual-components.css'
import '@xyflow/react/dist/style.css'
import DESIGN_TW_CSS from '../src/client/generated/design.tw.css?inline'
import {DOCK_CSS} from '../src/client/styles.ts'
const fixture=await(await fetch('/fixture')).json()
function App(){
 const [design,setDesign]=useState(()=>Object.fromEntries(Object.entries(fixture.states).map(([name,state])=>[name,{state,panelYaml:JSON.stringify(fixture.panels[name]),skillManifest:fixture.manifests[name]}])))
 const [controls,setControls]=useState<any>(),[mode,setMode]=useState('project'),failure=useRef(false)
 const example=useMemo(()=>createPanelComponentExample('record_media','en')!,[])
 const runtime=useMemo(()=>({nativePanels:{subscribe:()=>()=>{},revision:()=>0,get:()=>undefined},readGraph:async()=>({content:JSON.stringify(fixture.graph)}),sendPrompt:async()=>{},cancelPendingNextStepQuestion:async()=>false,
  savePanel:async(_session:string,skill:string,state:unknown,options:unknown,eventId:string)=>{const response=await fetch('/save',{method:'POST',body:JSON.stringify({skill,state,options,eventId})});if(!response.ok)throw Error(await response.text());const result=await response.json();setDesign(old=>({...old,[skill]:{...old[skill],state}}));return result},
  readArtifact:async()=>({found:false}),readBinaryArtifact:async()=>({found:false}),
  resolveMediaArtifact:async(_session:string,path:string)=>{if(failure.current){failure.current=false;throw Error('Temporary test media read failed')}return{found:!!fixture.artifactFiles[path],url:'/media?path='+encodeURIComponent(path),mediaType:path.endsWith('.mp3')?'audio/mpeg':'video/mp4'}},
 }),[])
 ;(window as any).mediaReviewTest={snapshot:panelStore.getSnapshot,controls,failOnce:()=>{failure.current=true}}
 return <><style>{DESIGN_TW_CSS+DOCK_CSS}</style><header className='f04-fixture-toolbar'><button onClick={()=>setMode(m=>m==='project'?'catalog':'project')}>Switch catalog example</button><button disabled={!controls?.dirty} onClick={()=>controls?.save()}>Save source fixture</button><button onClick={()=>controls?.retract()}>Cancel source changes</button><span>{controls?.error}</span></header>
 <div className='dsh-design-root dsh-design-dock' style={{position:'relative',height:'calc(100vh - 42px)',width:'100%',border:0}}>
 {mode==='project'?<DesignWorkspace {...({design,projectId:'source-media-fixture',projectName:'Media review fixture',projectPath:'/source-fixture',checkpoint:'source-baseline',worktreeRevision:'worktree:live',sessionId:'source-media-session',dockOpen:true,hideProjectHeader:true,executionAttempts:[],access:{mode:'writable',writable:true,kit:{name:'video_production',version:'0.1'}},artifactFiles:fixture.artifactFiles,runtime,onControlsChange:setControls} as any)}/>:<PanelSamplePreview skill='component_example' panelYaml={example.panelYaml} sample={example.sample} readOnly={false} locale='en-US'/>}
 </div></>
}
createRoot(document.getElementById('root')!).render(<App/>)
