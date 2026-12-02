import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { ComponentNode, PanelManifest } from './dsl.ts'
import { localizePanelManifest, relatedRecordBindingIssues } from './dsl.ts'
import type { RenderOptions } from './interpreter.ts'
import { useRecordSelection } from './visual-components.tsx'
import { fieldValuesOf, orderedRecordIds, pathGet, recordLabel, recordsAtPath, sectionBindingOf, type DesignData, type DesignEdit } from './record-state.ts'
import { relatedMediaPath } from './related-record-state.ts'
import { ArtifactGallery } from './artifact-gallery.tsx'
import { PanelContentGroup, PanelHelp, PanelWorkspaceChoice } from './panel-workspace.tsx'
import { PanelContentState } from './panel-content-state.tsx'
import { panelText } from './panel-i18n.tsx'

/** An embedded view of real target-owner records; no second workspace or save authority. */
export function RelatedRecordWorkspace({ node, options, render }: {
  node: ComponentNode; manifest: PanelManifest; data: DesignData; options?: RenderOptions
  render: (manifest: PanelManifest, data: DesignData, id: string, options: RenderOptions) => ReactElement
}): ReactElement | null {
  const { selected } = useRecordSelection()
  const parent = selected && selected.section === node.source ? selected.record : undefined
  const ref = node.related
  const port = options?.relatedOwners
  const target = ref && port?.get(ref.panel_type)
  const source = options?.skill ? port?.get(options.skill) : undefined
  const key = JSON.stringify([options?.skill, node.id, parent, source?.definition, target?.definition])
  const [selection, setSelection] = useState<{ key: string; id: string; mediaAttempt: number }>()
  const [failure, setFailure] = useState<{ key: string; message: string }>()
  const live = useRef({ mounted: true, key, candidate: selection?.key === key ? selection.id : undefined })
  live.current.key = key
  live.current.candidate = selection?.key === key ? selection.id : undefined
  const flushing = useRef(0)
  const registration = useRef<NonNullable<RenderOptions['registerBeforeSave']>>(() => () => {})
  const registerBeforeSave = useMemo<NonNullable<RenderOptions['registerBeforeSave']>>(() =>
    (flush, discard) => registration.current(flush, discard), [port, key, live.current.candidate])
  useEffect(() => { live.current.mounted = true; return () => { live.current.mounted = false } }, [])
  if (!parent || !ref) return null
  const issue = !target || !source || !port ? panelText('relatedOwnerUnavailable', options?.locale)
    : relatedRecordBindingIssues(options!.skill!, node, target.manifest)[0]
  if (issue || !target || !source || !port) return <PanelContentGroup title={node.title ?? ref.panel_type} defaultOpen={node.default_open !== false}>
    <PanelContentState state='unavailable' message={issue ?? panelText('relatedOwnerUnavailable', options?.locale)} />
  </PanelContentGroup>
  const binding = sectionBindingOf(target.manifest, ref.section_id)
  const records = recordsAtPath(target.draft, binding.recordsPath)
  const order = binding.orderPath ? pathGet(target.draft, binding.orderPath) : undefined
  const ids = orderedRecordIds(records, Array.isArray(order) ? order.filter((id): id is string => typeof id === 'string') : undefined)
    .filter(id => fieldValuesOf(records[id]!, binding.fieldsPath)[ref.reference_field] === parent)
  const id = selection?.key === key && ids.includes(selection.id) ? selection.id : undefined
  const writable = !target.unavailable && ref.editable_fields.length > 0
  const current = () => live.current.mounted && live.current.key === key && live.current.candidate === id
  const onEdit = (edit: DesignEdit) => {
    try {
      if (!current() || !id) throw Error(panelText('relatedContextChanged', options?.locale))
      port.edit({ sourceOwner: options!.skill!, sourceDefinition: source.definition, sourceSection: node.source!, targetOwner: ref.panel_type, nodeId: node.id,
        parent, candidate: id, targetDefinition: target.definition }, edit)
      setFailure(undefined)
    } catch (error) {
      if (live.current.mounted && live.current.key === key) setFailure({ key, message: error instanceof Error ? error.message : String(error) })
      if (flushing.current) throw error
    }
  }
  const values = id ? fieldValuesOf(records[id]!, binding.fieldsPath) : undefined
  const rawMedia = ref.media_field && values?.[ref.media_field]
  const path = relatedMediaPath(ref.panel_type, rawMedia)
  const supported = path && /\.(?:mp4|m4v|mov|webm|mp3|wav|ogg|png|jpe?g|webp)$/iu.test(path)
  const targetManifest = localizePanelManifest({ ...target.manifest,
    sections: target.manifest.sections.map(section => {
      const title = section.form?.header?.title
      return title && 'field' in title && !ref.editable_fields.includes(title.field)
        ? { ...section, form: { ...section.form, header: { ...section.form!.header!, title: { ...title, editable: false } } } } : section
    }),
    fields: target.manifest.fields.map(field => ({ ...field, readonly: field.readonly || !ref.editable_fields.includes(field.key) })),
  }, options?.locale)
  // Deliberately do not forward source-bound native callbacks, full-state updates,
  // attachment staging, lifecycle, execution or save-and-generate commands.
  registration.current = (flush, discard) => port.registerBeforeSave(ref.panel_type, async () => {
    if (!current()) throw Error(panelText('relatedContextChanged', options?.locale))
    flushing.current++
    try { await flush() } finally { flushing.current-- }
    if (!current()) throw Error(panelText('relatedContextChanged', options?.locale))
  }, discard)
  const targetOptions: RenderOptions = {
    locale: options?.locale, skill: ref.panel_type, editable: writable,
    canonicalData: target.draft, collapseToken: target.definition,
    panelData: options?.panelData, onEdit,
    registerBeforeSave,
  }
  const choose = (candidate: string) => {
    const apply = () => { if (live.current.mounted && live.current.key === key) { setSelection(previous => ({ key, id: candidate, mediaAttempt: previous?.key === key && previous.id === candidate ? previous.mediaAttempt + 1 : 0 })); setFailure(undefined) } }
    // Re-selecting the current candidate retries only its media; the owner form
    // stays mounted, including any pending native field input.
    if (id === candidate) apply()
    else if (options?.beforeNavigate) options.beforeNavigate(apply)
    else apply()
  }
  return <section className='dsh-related-owner' data-related-owner={ref.panel_type}>
    <PanelContentGroup title={node.title ?? ref.panel_type} defaultOpen={node.default_open !== false}
      preview={target.dirty ? <span className='dsh-design-collection-count'>{panelText('relatedUnsaved', options?.locale)}</span> : undefined}>
      {target.unavailable ? <PanelHelp label={ref.panel_type}>{target.unavailable}</PanelHelp> : null}
      {!ids.length ? <PanelContentState state='empty' message={panelText('relatedNoRecords', options?.locale)} /> : null}
      <div className='dsh-related-owner-choices'>{ids.map(candidate => <PanelWorkspaceChoice key={candidate}
        title={recordLabel(fieldValuesOf(records[candidate]!, binding.fieldsPath), candidate)} selected={id === candidate}
        onChoose={() => choose(candidate)} />)}</div>
      {id ? <div className='dsh-related-owner-detail' key={`${key}:${id}`}>
        {rawMedia ? supported ? <ArtifactGallery key={selection?.mediaAttempt ?? 0} paths={[path!]} currentPath={path} options={options} />
          : <PanelContentState state='error' message={panelText('mediaFormatUnavailable', options?.locale)} /> : null}
        {render(targetManifest, target.draft, id, targetOptions)}
      </div> : null}
      {failure?.key === key ? <PanelContentState state='error' message={failure.message} /> : null}
    </PanelContentGroup>
  </section>
}
