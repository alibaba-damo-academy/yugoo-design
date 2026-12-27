/** The real declarative Panel, confined to an in-memory sample. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createRelatedOwnerPort } from './related-record-state.ts'
import { parsePanelManifest } from './dsl.ts'
import { createPanelSaveBarrier } from './panel-save-barrier.ts'
import { recordsAtPath, sectionBindingOf, type DesignData } from './record-state.ts'
import { PanelContentState } from './panel-content-state.tsx'
import { DslPanel } from './client/panels/dsl-panel.tsx'
import FLOW_CSS from '@xyflow/react/dist/style.css?inline'
import VISUAL_CSS from './visual-components.css?inline'
import CONTENT_STATE_CSS from './panel-content-state.css?inline'

export interface PanelSamplePreviewProps {
  skill: string
  panelYaml: string
  /** Original sample and collapse baseline; replacing it resets local edits. */
  sample: Record<string, unknown>
  /** Loaded synthetic owner definitions and complete local samples; no project store. */
  owners?: Readonly<Record<string, { panelYaml: string; sample: Record<string, unknown> }>>
  /** Host-validated synthetic files from the same bounded definition snapshot. No project reader. */
  artifacts?: Readonly<Record<string, string>>
  /** When supplied, the caller owns edits and reflects onChange into value. */
  value?: Record<string, unknown>
  onChange?: (value: Record<string, unknown>) => void
  locale?: string
  /** Samples are documentation by default. Editing changes sample data only. */
  readOnly?: boolean
}

const noBinary = async (): Promise<never> => { throw new Error('Artifacts are unavailable in an isolated sample preview.') }

export function PanelSamplePreview({ skill, panelYaml, sample, artifacts, owners, value, onChange, locale, readOnly = true }: PanelSamplePreviewProps) {
  const [local, setLocal] = useState(() => ({ sample, value: structuredClone(sample) }))
  useEffect(() => { setLocal({ sample, value: structuredClone(sample) }) }, [sample])
  const draft = value ?? (local.sample === sample ? local.value : structuredClone(sample))
  const [ownerState, setOwnerState] = useState<{ owners: typeof owners; sample: typeof sample; drafts: Record<string, DesignData> }>({ owners, sample, drafts: {} })
  const ownerDrafts = ownerState.owners === owners && ownerState.sample === sample ? ownerState.drafts : {}
  const latest = useRef({ skill, panelYaml, sample, draft, readOnly, owners, ownerDrafts })
  latest.current = { skill, panelYaml, sample, draft, readOnly, owners, ownerDrafts }
  const [error, setError] = useState<string>()
  const barrier = useMemo(() => createPanelSaveBarrier(), [skill, panelYaml, sample, owners])
  useSyncExternalStore(barrier.subscribe, () => [...barrier.pendingSkills()].sort().join('\0'))
  const activeBarrier = useRef(barrier)
  activeBarrier.current = barrier
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const relatedOwners = useMemo(() => createRelatedOwnerPort({
    current: () => mounted.current && activeBarrier.current === barrier, locked: () => false,
    get: owner => {
      const live = latest.current, source = owner === live.skill
      const entry = live.owners?.[owner]
      if (!source && !entry) return undefined
      const definition = source ? live.panelYaml : entry!.panelYaml
      const data = source ? live.draft : live.ownerDrafts[owner] ?? entry!.sample
      return { definition, manifest: parsePanelManifest(definition), draft: data as DesignData,
        unavailable: live.readOnly ? 'This sample is read-only.' : undefined,
        dirty: barrier.pendingSkills().has(owner) || (!source && JSON.stringify(data) !== JSON.stringify(entry!.sample)) }
    },
    write: (owner, next) => {
      latest.current.ownerDrafts = { ...latest.current.ownerDrafts, [owner]: next }
      setOwnerState({ owners: latest.current.owners, sample: latest.current.sample, drafts: latest.current.ownerDrafts })
    },
    registerBeforeSave: (owner, flush, discard) => barrier.register(owner, flush, discard),
  }), [barrier])
  const files = useMemo(() => {
    const retained = { ...artifacts }
    return {
      artifactFiles: Object.fromEntries(Object.keys(retained).map(path => [path, 'studio-sample'])),
      readArtifact: async (path: string) => Object.hasOwn(retained, path)
        ? { found: true, content: retained[path]! } : { found: false, content: '' },
    }
  }, [artifacts])
  return <div className="dsh-panel-sample-preview">
    <style>{FLOW_CSS + '\n' + VISUAL_CSS + '\n' + CONTENT_STATE_CSS}</style>
    {error ? <PanelContentState state='error' message={error} /> : null}
    <DslPanel key={skill} skill={skill} panelYaml={panelYaml} draft={draft} originalState={sample}
      relatedOwners={relatedOwners} panelData={(owner, section) => {
        const loaded = relatedOwners.get(owner)
        return loaded ? recordsAtPath(loaded.draft, sectionBindingOf(loaded.manifest, section).recordsPath) : {}
      }} beforeNavigate={navigate => { void barrier.flush().then(() => { if (activeBarrier.current === barrier) { setError(undefined); navigate() } }, failure => { if (activeBarrier.current === barrier) setError(failure instanceof Error ? failure.message : String(failure)) }) }}
      artifactFiles={files.artifactFiles} readArtifact={files.readArtifact} readBinaryArtifact={noBinary} allowAttachments={false} readOnly={readOnly} locale={locale}
      onChange={next => {
        if (readOnly || next === null || typeof next !== 'object' || Array.isArray(next)) return
        const changed = next as Record<string, unknown>
        if (value === undefined) setLocal({ sample, value: changed })
        onChange?.(changed)
      }} />
  </div>
}
