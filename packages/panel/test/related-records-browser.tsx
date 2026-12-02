/** Source-only interaction fixture. No native Host, installed profile or model access. */
import { useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DesignWorkspace } from '../src/client/workspace.tsx'
import { panelStore } from '../src/client/store.ts'
import { PanelSamplePreview } from '../src/sample-preview.tsx'
import { createPanelComponentExample } from '../src/component-examples.ts'
import '../src/visual-components.css'
import '@xyflow/react/dist/style.css'
import DESIGN_TW_CSS from '../src/client/generated/design.tw.css?inline'
import { DOCK_CSS } from '../src/client/styles.ts'
const fixture = await (await fetch('/fixture')).json()
function App() {
  const [design, setDesign] = useState(() => Object.fromEntries(Object.entries(fixture.states).map(([name, state]) => [name, {
    state, panelYaml: JSON.stringify(fixture.panels[name]), skillManifest: { title: { en: name }, presentation: { mode: 'declarative' } },
  }])))
  const mediaFailure = useRef(false)
  const [controls, setControls] = useState<any>()
  const [mode, setMode] = useState('project')
  const sample = useMemo(() => createPanelComponentExample('related_record_workspace', 'en')!, [])
  const runtime = useMemo(() => ({
    nativePanels: { subscribe: () => () => {}, revision: () => 0, get: () => undefined },
    readGraph: async () => ({ content: '{}' }),
    savePanel: async (_session: string, skill: string, state: unknown, options: unknown, eventId: string) => {
      const response = await fetch('/save', { method: 'POST', body: JSON.stringify({ skill, state, options, eventId }) })
      if (!response.ok) throw Error(await response.text())
      const result = await response.json()
      setDesign(old => ({ ...old, [skill]: { ...old[skill], state } }))
      return result
    },
    sendPrompt: async () => {}, cancelPendingNextStepQuestion: async () => false,
    readArtifact: async (_session: string, path: string) => (await fetch(`/artifact?path=${encodeURIComponent(path)}`)).json(),
    readBinaryArtifact: async () => { throw Error('This fixture only exercises native media.') },
    resolveMediaArtifact: async (_session: string, path: string) => { if (mediaFailure.current) { mediaFailure.current = false; throw Error('Temporary media read failed') }; return ({ found: !!fixture.artifactFiles[path], url: `/media?path=${encodeURIComponent(path)}`, mediaType: path.endsWith('.mp3') ? 'audio/mpeg' : 'video/mp4' }) },
  }), [])
  ;(window as any).relatedTest = { snapshot: panelStore.getSnapshot, controls, mode, failMediaOnce: () => { mediaFailure.current = true } }
  return <><style>{DESIGN_TW_CSS + DOCK_CSS}</style>
    <header><button onClick={() => setMode(old => old === 'project' ? 'catalog' : 'project')}>Switch example</button><button disabled={!controls?.dirty} onClick={() => controls?.save()}>Save source fixture</button><button onClick={() => controls?.retract()}>Cancel source changes</button><span>{controls?.error}</span></header>
    <div className='dsh-design-root dsh-design-dock' style={{ position: 'relative', height: 'calc(100vh - 46px)', width: '100%', border: 0 }}>
      {mode === 'project' ? <DesignWorkspace {...({ design, projectId: 'source-related-fixture', projectName: 'Related candidates', projectPath: '/source-fixture',
        checkpoint: 'source-baseline', worktreeRevision: 'worktree:live', sessionId: 'source-session', dockOpen: true, hideProjectHeader: true, executionAttempts: [],
        access: { mode: 'writable', writable: true, kit: { name: 'fixture_kit', version: '0.1' } }, artifactFiles: fixture.artifactFiles,
        runtime, onControlsChange: setControls,
      } as any)} /> : <PanelSamplePreview skill='component_example' panelYaml={sample.panelYaml} sample={sample.sample} owners={sample.owners} readOnly={false} locale='en-US' />}
    </div>
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
