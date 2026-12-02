import { Fragment, useState, type ReactElement, type ReactNode } from 'react'
import { hierarchyKey, projectRecordHierarchy, type HierarchyRecord } from './record-hierarchy.ts'
import type { NavigationReorderBinding } from './navigation-reorder.tsx'
import { PanelWorkspaceTreeAdd, PanelWorkspaceTreeRecord } from './panel-workspace.tsx'
import { usePanelI18n } from './panel-i18n.tsx'

/** One organization tree for list and card workspaces. Group headings remain
 * projections; only the explicitly declared parent reference creates a branch. */
export function RecordHierarchyTree(props: {
  entries: readonly HierarchyRecord[]; rootSource: string; childSource: string
  selected?: { section: string; id: string }
  label: (entry: HierarchyRecord) => string
  onSelect: (entry: HierarchyRecord) => void
  canCreate: (section: string) => boolean
  onCreate: (section: string, parent?: HierarchyRecord, sibling?: HierarchyRecord) => void
  addLabel: (section: string) => string
  reorder?: (entry: HierarchyRecord, siblings: readonly HierarchyRecord[]) => NavigationReorderBinding | undefined
  group?: (entry: HierarchyRecord) => string | undefined
  renderGroup?: (name: string | undefined, content: ReactNode, roots: readonly HierarchyRecord[]) => ReactNode
}): ReactElement {
  const { t } = usePanelI18n(), canonical = projectRecordHierarchy(props.entries)
  // Classification remains independent: a parent outside this classification
  // does not get copied into it, and the authored reference stays untouched.
  const hierarchy = projectRecordHierarchy(props.entries.map(entry => {
    const parentKey = canonical.parents.get(hierarchyKey(entry))
    const parent = props.entries.find(value => hierarchyKey(value) === parentKey)
    return canonical.issues.has(hierarchyKey(entry)) || (props.group && parent && props.group(parent) !== props.group(entry))
      ? {...entry, parent: undefined} : entry
  }))
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const reveal = (entry: HierarchyRecord) => {
    const open: Record<string, boolean> = {}
    let key: string | undefined = hierarchyKey(entry)
    while (key && !open[key]) { open[key] = true; key = hierarchy.parents.get(key) }
    setExpanded(current => ({ ...current, ...open }))
  }
  const create = (section: string, parent?: HierarchyRecord, sibling?: HierarchyRecord) => {
    if (parent) reveal(parent)
    props.onCreate(section, parent, sibling)
  }
  const render = (entry: HierarchyRecord, siblings: readonly HierarchyRecord[]): ReactElement => {
    const key = hierarchyKey(entry), children = hierarchy.children.get(key) ?? []
    const unique = props.entries.filter(value => value.id === entry.id).length === 1
    const canAdd = unique && props.canCreate(props.childSource)
    const parentKey = canonical.parents.get(key), parent = props.entries.find(value => hierarchyKey(value) === parentKey)
    const selected = props.selected?.section === entry.section && props.selected.id === entry.id
    const open = expanded[key] ?? selected
    return <PanelWorkspaceTreeRecord key={key} label={props.label(entry)} ariaLabel={props.label(entry)} reserveToggle
      selected={selected} expanded={open} reorder={props.reorder?.(entry, siblings)}
      onSelect={() => { props.onSelect(entry); reveal(entry) }}
      onToggle={() => setExpanded(current => ({ ...current, [key]: !open }))}
      contextActions={[
        ...(props.canCreate(entry.section) ? [{ id: 'new-sibling', label: t('hierarchyNewSibling'), onSelect: () => create(entry.section, parent, entry) }] : []),
        ...(canAdd ? [{ id: 'new-child', label: t('hierarchyNewChild'), onSelect: () => create(props.childSource, entry) }] : []),
      ]}>
      {children.length || (props.rootSource !== props.childSource && canAdd) ? <>
        {children.map(child => render(child, children))}
        {canAdd ? <PanelWorkspaceTreeAdd ariaLabel={props.addLabel(props.childSource)} onAdd={() => create(props.childSource, entry)}>{props.addLabel(props.childSource)}</PanelWorkspaceTreeAdd> : null}
      </> : undefined}
    </PanelWorkspaceTreeRecord>
  }
  const groups = new Map<string | undefined, HierarchyRecord[]>()
  for (const entry of hierarchy.roots) {
    const group = props.group?.(entry)
    groups.set(group, [...(groups.get(group) ?? []), entry])
  }
  return <>
    {canonical.issues.size ? <div className="dsh-relation-issues" role="alert">{props.entries.filter(entry => canonical.issues.has(hierarchyKey(entry))).map(entry => <button key={hierarchyKey(entry)} type="button" onClick={() => props.onSelect(entry)}>{props.label(entry)} · {canonical.issues.get(hierarchyKey(entry)) === 'cycle' ? t('graphCycle') : t(canonical.issues.get(hierarchyKey(entry)) === 'ambiguous' ? 'ambiguousReference' : 'staleReference', { value: String(entry.parent) })}</button>)}</div> : null}
    {[...groups].map(([name, entries]) => <Fragment key={JSON.stringify(name ?? null)}>{props.renderGroup ? props.renderGroup(name, <>{entries.map(entry => render(entry, entries))}{props.canCreate(props.rootSource) ? <PanelWorkspaceTreeAdd ariaLabel={props.addLabel(props.rootSource)} onAdd={() => create(props.rootSource, undefined, entries[0])}>{props.addLabel(props.rootSource)}</PanelWorkspaceTreeAdd> : null}</>, entries) : entries.map(entry => render(entry, entries))}</Fragment>)}
    {props.canCreate(props.rootSource) ? <PanelWorkspaceTreeAdd ariaLabel={props.addLabel(props.rootSource)} onAdd={() => create(props.rootSource)}>{props.addLabel(props.rootSource)}</PanelWorkspaceTreeAdd> : null}
  </>
}
