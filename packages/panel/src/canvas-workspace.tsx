import { preferredNavigationEntries } from './navigation-order.ts'
import { hierarchyKey, projectRecordHierarchy, removeHierarchyItem, type HierarchyRecord } from './record-hierarchy.ts'
import { reorderNavigationSiblings, sectionNavigationReorder } from './navigation-reorder.tsx'
import { lazy, Suspense, useEffect, useRef, useState, type ReactElement } from 'react'
import { sidebarIcon } from './sidebar-icon.tsx'
import { browserRandomUuid } from './browser-uuid.ts'
import type { ComponentNode, PanelManifest } from './dsl.ts'
import { applyPanelUpdatesToDraft, fieldIsVisible, fieldsForSection, fieldValuesOf, pathGet, recordIdentityOf, recordsAtPath, sectionBindingOf, type DesignData } from './record-state.ts'
import type { RenderOptions } from './interpreter.ts'
import { PanelEditableTitle, PanelRecordHeader, PanelWorkspace, PanelWorkspaceTree, PanelWorkspaceTreeRecord, PanelWorkspaceTreeAdd, PanelHierarchyDeleteConfirmation } from './panel-workspace.tsx'
import { usePanelI18n } from './panel-i18n.tsx'
import { PanelContentState } from './panel-content-state.tsx'
import { emptyCanvasScene, parseCanvasScene } from './canvas-scene.ts'
import { ArrowUp, ArrowDown, Trash2 } from 'lucide-react'
import { confinedEditableArtifact, discardTextArtifactRecordEdits, PANEL_TEXT_ARTIFACTS_KEY, stageTextArtifact, type PendingTextArtifact } from './text-artifact-edit.ts'
const Surface = lazy(() => import('./excalidraw-surface.tsx'))

export function CanvasWorkspace({ node, manifest, data, options }: { node: ComponentNode; manifest: PanelManifest; data: DesignData; options?: RenderOptions }) {
  const { t } = usePanelI18n(), config = node.canvas!, binding = sectionBindingOf(manifest, node.source!)
  const records = recordsAtPath(data, binding.recordsPath), order = binding.orderPath ? pathGet(data, binding.orderPath) : undefined
  const ids = [...new Set([...(Array.isArray(order) ? order.filter((id): id is string => typeof id === 'string' && Object.hasOwn(records, id)) : []), ...Object.keys(records)])]
  const [choice, select] = useState(() => options?.recordSelections?.read(options.skill ?? '', node.id)?.record ?? ids[0] ?? ''), [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({}), [deleteTarget, setDeleteTarget] = useState<string>()
  const workspaceElement = useRef<HTMLDivElement>(null), pendingNameFocus = useRef<string>()
  const parentField = node.navigation_hierarchy?.field
  const entries = preferredNavigationEntries(options, node.source!, ids.map(id => [id, id] as const)).map(([id]) => ({ section: node.source!, id, parent: parentField ? fieldValuesOf(records[id]!, binding.fieldsPath)[parentField] : undefined }))
  const hierarchy = projectRecordHierarchy(entries)
  const selected = ids.includes(choice) ? choice : ids[0], record = selected ? fieldValuesOf(records[selected]!, binding.fieldsPath) : undefined
  const file = record?.[config.file_field], scope = { skill: options?.skill ?? '', assetsDirectory: config.asset_directory }
  const valid = typeof file === 'string' && confinedEditableArtifact(file, scope.skill) && file === `${scope.skill}/${config.scene_directory}/${selected}.json`
  const knownAbsent = valid && options?.artifactFiles !== undefined && options.artifactFiles[file] === undefined
  const fileKey = JSON.stringify([file, valid ? options?.artifactFiles?.[file] : undefined, retry])
  const pendingList = (data as unknown as Record<string, unknown>)[PANEL_TEXT_ARTIFACTS_KEY]
  const pending = Array.isArray(pendingList) ? (pendingList as PendingTextArtifact[]).find(item => item.path === file && item.binding.record === selected) : undefined
  const [loaded, setLoaded] = useState<{ key: string; content?: string; pending?: boolean; error?: string }>()
  useEffect(() => {
    let gone = false
    if (!valid || !options?.readArtifact) return
    void options.readArtifact(file).then(result => {
      if (!result.found) {
        if (knownAbsent) { if (!gone) setLoaded({ key: fileKey, pending: true }); return }
        throw Error(t('canvasUnavailable'))
      }
      if (!gone) setLoaded({ key: fileKey, content: result.content })
    }).catch(reason => { if (!gone) setLoaded({ key: fileKey, error: String(reason) }) })
    return () => { gone = true }
  }, [fileKey, options?.readArtifact, knownAbsent])
  let scene, error = loaded?.key === fileKey ? loaded.error : undefined
  const content = pending?.content ?? (loaded?.key === fileKey ? loaded.content : undefined)
  try { if (content !== undefined) scene = parseCanvasScene(content, scope) } catch (reason) { error = String(reason) }
  // Local edits pin a canvas to its original file generation. External refreshes
  // do not destroy undo or silently replace an unsaved scene.
  const imageVersion = JSON.stringify(Object.values(scene?.files ?? {}).filter(image => options?.artifactFiles?.[image.path] !== undefined)
    .map(image => [image.path, options?.artifactFiles?.[image.path]]))
  const version = JSON.stringify([fileKey, imageVersion])
  const identity = useRef({ selected, base: pending?.baseVersion ?? version, pending: !!pending, epoch: 0 })
  if (identity.current.selected !== selected) identity.current = { selected, base: pending?.baseVersion ?? version, pending: !!pending, epoch: identity.current.epoch + 1 }
  else if (identity.current.pending && !pending) identity.current = { selected, base: version, pending: false, epoch: identity.current.epoch + 1 }
  else if (!pending) identity.current.base = version
  identity.current.pending = !!pending
  const baseVersion = identity.current.base
  const editable = !!options?.editable && !!options.onPanelUpdate && !!options.onStageArtifact && !!options.registerBeforeSave
  const canCreate = editable && manifest.sections.find(section => section.id === node.source)?.add_mode !== 'none'
  useEffect(() => { if (!editable || deleteTarget && !Object.hasOwn(records, deleteTarget)) setDeleteTarget(undefined) }, [editable, deleteTarget, records])
  const titleField = fieldsForSection(manifest.fields, node.source!).find(field => field.key === config.label_field)
  const titleEditable = editable && !!options?.onEdit && !!titleField
    && ['text', 'textarea'].includes(titleField.control) && !titleField.readonly && fieldIsVisible(titleField, record ?? {})
  const ancestors: string[] = []
  let ancestor = hierarchy.parents.get(hierarchyKey({ section: node.source!, id: selected ?? '' }))
  while (ancestor && !ancestors.includes(ancestor)) { ancestors.push(ancestor); ancestor = hierarchy.parents.get(ancestor) }
  useEffect(() => {
    setExpanded(current => ancestors.every(id => current[id]) ? current : { ...current, ...Object.fromEntries(ancestors.map(id => [id, true])) })
  }, [JSON.stringify(ancestors)])
  useEffect(() => {
    if (selected) options?.recordSelections?.write(scope.skill, node.id, { section: node.source!, record: selected })
  }, [selected, options?.recordSelections, scope.skill, node.id, node.source])
  useEffect(() => {
    const pending = pendingNameFocus.current
    if (!pending) return
    if (!editable || choice !== pending) { pendingNameFocus.current = undefined; return }
    if (!Object.hasOwn(records, pending)) return
    const input = workspaceElement.current?.querySelector<HTMLInputElement>('[data-panel-title="editable"]')
    if (input && !input.disabled) { pendingNameFocus.current = undefined; input.focus(); input.select() }
  }, [records, selected, choice, editable])
  const choose = (id: string) => {
    const apply = () => { pendingNameFocus.current = undefined; select(id) }
    if (options?.beforeNavigate) options.beforeNavigate(apply)
    else apply()
  }
  const update = (values: Record<string, unknown>) => { if (editable) options?.onPanelUpdate?.(values) }
  const add = (parent?: string) => {
    if (!canCreate || (parent && !Object.hasOwn(records, parent))) return
    const id = `scene-${browserRandomUuid()}`, path = `${scope.skill}/${config.scene_directory}/${id}.json`
    const value = { [config.id_field]: id, [config.label_field]: config.new_title, [config.file_field]: path, ...(parentField && parent ? { [parentField]: parent } : {}) }
    const updates = { [binding.recordsPath]: { ...records, [id]: value }, ...(binding.orderPath ? { [binding.orderPath]: [...ids, id] } : {}) }
    const next = stageTextArtifact(applyPanelUpdatesToDraft(data, updates), scope.skill, {
      path, baseVersion: 'new', content: JSON.stringify(emptyCanvasScene()), binding: { recordsPath: binding.recordsPath, record: id, field: config.file_field },
    })
    update({ ...updates, [PANEL_TEXT_ARTIFACTS_KEY]: next[PANEL_TEXT_ARTIFACTS_KEY] })
    pendingNameFocus.current = id
    select(id)
  }
  const selectedEntry = entries.find(entry => entry.id === selected)
  const selectedParent = selectedEntry ? hierarchy.parents.get(hierarchyKey(selectedEntry)) : undefined
  const siblings = (parent?: string) => parent ? hierarchy.children.get(parent) ?? [] : hierarchy.roots
  const selectedSiblings = siblings(selectedParent).map(entry => entry.id)
  const businessSiblings = ids.filter(id => selectedSiblings.includes(id))
  const move = (delta: number) => {
    const target = businessSiblings[businessSiblings.indexOf(selected!) + delta]
    if (!target || !editable || !binding.orderPath || manifest.sections.find(section => section.id === node.source)?.form?.reorder === false) return
    const next = reorderNavigationSiblings(ids, businessSiblings, selected!, target, delta < 0 ? 'before' : 'after')
    if (next) update({ [binding.orderPath]: next })
  }
  const remove = (id: string, includeChildren: boolean) => {
    if (!editable) return
    const plan = removeHierarchyItem(records, ids, parentField, id, includeChildren)
    let pendingEdits = pendingList
    for (const removed of plan.removed) pendingEdits = discardTextArtifactRecordEdits(pendingEdits, binding.recordsPath, removed)
    update({ [binding.recordsPath]: plan.records, ...(binding.orderPath ? { [binding.orderPath]: plan.order } : {}),
      ...(pendingList === undefined ? {} : { [PANEL_TEXT_ARTIFACTS_KEY]: pendingEdits }) })
    setDeleteTarget(undefined)
  }
  const renderEntry = (entry: HierarchyRecord, group: readonly HierarchyRecord[]): ReactElement => {
    const key = hierarchyKey(entry), children = hierarchy.children.get(key) ?? []
    const label = String(fieldValuesOf(records[entry.id]!, binding.fieldsPath)[config.label_field] || entry.id)
    return <PanelWorkspaceTreeRecord key={key} label={label} ariaLabel={label} reserveToggle={!!parentField}
      reorder={sectionNavigationReorder(() => ({ manifest, data, options }), node.source!, entry.id, group.map(item => item.id))}
      selected={selected === entry.id} onSelect={() => choose(entry.id)} expanded={!!expanded[key]}
      onToggle={() => setExpanded(current => ({ ...current, [key]: !current[key] }))}
      contextActions={canCreate && parentField ? [
        { id: 'new-sibling', label: t('hierarchyNewSibling'), onSelect: () => {
          const parent = fieldValuesOf(records[entry.id]!, binding.fieldsPath)[parentField]
          add(typeof parent === 'string' ? parent : undefined)
        } },
        { id: 'new-child', label: t('hierarchyNewChild'), onSelect: () => add(entry.id) },
      ] : undefined}>
      {children.length ? <>
        {children.map(child => renderEntry(child, children))}
        {canCreate ? <PanelWorkspaceTreeAdd onAdd={() => add(entry.id)}>{t('hierarchyNewChild')}</PanelWorkspaceTreeAdd> : null}
      </> : undefined}
    </PanelWorkspaceTreeRecord>
  }
  const deletion = deleteTarget && Object.hasOwn(records, deleteTarget) ? removeHierarchyItem(records, ids, parentField, deleteTarget, true) : undefined
  return <PanelWorkspace guidance={node.guidance} autoSaveId={`canvas:${manifest.panel_kind}:${node.id}`} sidebar={<PanelWorkspaceTree icon={sidebarIcon(node.sidebar_icon)} title={node.title ?? t('canvas')}>
    {hierarchy.roots.map(entry => renderEntry(entry, hierarchy.roots))}
    {canCreate ? <PanelWorkspaceTreeAdd onAdd={() => add()}>{t('canvasAdd')}</PanelWorkspaceTreeAdd> : null}
  </PanelWorkspaceTree>}><div className="dsh-canvas-workspace" ref={workspaceElement}>
    {selected && record ? <>
      <PanelRecordHeader placement="workspace" className="dsh-canvas-heading" recordId={recordIdentityOf(manifest, node.source!, record)?.value}><PanelEditableTitle aria-label={t('canvasTitle')} aria-required={titleField?.required || undefined}
        value={String(record[config.label_field] ?? '')} disabled={!titleEditable}
        onChange={event => { if (titleEditable) options?.onEdit?.({ section: node.source!, record: selected, field: config.label_field, value: event.target.value }) }} />
        <div className="dsh-design-record-actions">
        <button type="button" aria-label={t('canvasUp')} title={t('canvasUp')} disabled={!editable || businessSiblings.indexOf(selected) === 0} onClick={() => move(-1)}><ArrowUp size={16} aria-hidden="true" /></button>
        <button type="button" aria-label={t('canvasDown')} title={t('canvasDown')} disabled={!editable || businessSiblings.indexOf(selected) === businessSiblings.length - 1} onClick={() => move(1)}><ArrowDown size={16} aria-hidden="true" /></button>
        <button type="button" aria-label={t('canvasDelete')} title={t('canvasDelete')} className="dsh-canvas-delete" disabled={!editable} onClick={() => {
          const plan = removeHierarchyItem(records, ids, parentField, selected, true)
          if (plan.descendants.size) setDeleteTarget(selected)
          else if (window.confirm(t('canvasDeleteConfirm'))) remove(selected, false)
        }}><Trash2 size={16} aria-hidden="true" /></button>
        </div>
      </PanelRecordHeader>
      {pending && identity.current.base !== 'new' && identity.current.base !== version ? <p role="alert">{t('canvasChanged')}</p> : null}
      <div className="dsh-canvas-stage">{valid && scene ? <Suspense fallback={<PanelContentState state="loading" message={t('canvasLoading')} kind="canvas" />}>
        <Surface key={`${selected}:${identity.current.base}:${identity.current.epoch}`} scene={scene} scope={scope} assets={pending?.assets}
          disabled={!editable} readImages={options?.readBinaryArtifact} register={options?.registerBeforeSave ?? (() => () => {})}
          onChange={edit => options?.onStageArtifact?.({ ...edit, baseVersion, path: file, binding: { recordsPath: binding.recordsPath, record: selected, field: config.file_field } })} />
      </Suspense> : <div className="dsh-artifact-placeholder"><PanelContentState kind="canvas"
        state={error || !valid ? 'error' : knownAbsent || loaded?.key === fileKey && loaded.pending ? 'empty' : !options?.readArtifact ? 'unavailable' : 'loading'}
        message={error ?? (!valid || !options?.readArtifact ? t('canvasUnavailable') : knownAbsent || loaded?.key === fileKey && loaded.pending ? t('canvasPending') : t('canvasLoading'))}>
        {error ? <button type="button" onClick={() => setRetry(value => value + 1)}>{t('retry')}</button> : null}
        </PanelContentState></div>}</div>
    </> : <PanelContentState state="empty" message={t('canvasEmpty')} kind="canvas" />}
  </div>{deleteTarget && deletion ? <PanelHierarchyDeleteConfirmation item={String(fieldValuesOf(records[deleteTarget]!, binding.fieldsPath)[config.label_field] || deleteTarget)}
    descendants={deletion.descendants.size} onCancel={() => setDeleteTarget(undefined)} onDelete={includeChildren => remove(deleteTarget, includeChildren)} /> : null}</PanelWorkspace>
}
