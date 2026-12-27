import { PanelContextMenu, type PanelContextAction } from './panel-context-menu.tsx'
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent, type PointerEvent, type ReactElement, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Info, PanelsTopLeft, Pencil, Trash2, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { panelPopupTheme } from './panel-select.tsx'
import { Handle, Position } from '@xyflow/react'
import { RELATION_SIDES } from './relation-graph-layout.ts'
import { panelText, usePanelI18n } from './panel-i18n.tsx'
import { NavigationReorderScope, NavigationReorderable, type NavigationReorderBinding, type NavigationPlacement } from './navigation-reorder.tsx'
import { hierarchyKey, projectRecordHierarchy, type HierarchyRecord } from './record-hierarchy.ts'

const DEFAULT_SIDEBAR_WIDTH = 220
const MIN_SIDEBAR_WIDTH = 160
const MAX_SIDEBAR_WIDTH = 460
// Includes shared gutters and card padding, so fixed actions cannot reduce a
// record's editable title to zero. The workspace owns any horizontal overflow.
const MIN_WORKSPACE_CONTENT_WIDTH = 400
const WORKSPACE_DIVIDER_WIDTH = 1

/** Saved identities share the existing card treatment, without an editor. */
export function PanelRecordId({ value, label }: { value?: string; label?: string }): ReactElement | null {
  return value?.trim() ? <small className='dsh-record-board-id' title={label}>{value}</small> : null
}

/** Record forms and specialized readers share the complete title-bar layout.
 * Without a declared variant, preserve the existing unframed record title. */
export function PanelRecordHeader({ variant, placement, titleRole, context, meta, recordId, recordIdLabel, className, children }: {
  variant?: 'detail' | 'card'
  placement?: 'workspace'
  /** The containing view owns hierarchy independently of the header's frame. */
  titleRole?: 'workspace' | 'record'
  /** Optional supporting context; essential decisions stay in the record body. */
  context?: string
  /** Brief read-only record metadata, aligned to the end of the title row. */
  meta?: string
  /** Existing canonical identity; display only, independent of title and counts. */
  recordId?: string
  recordIdLabel?: string
  /** Scene-specific content, with the shared title-bar frame retained. */
  className?: string
  children?: ReactNode
}): ReactElement {
  const style = variant ?? (placement === 'workspace' ? 'detail' : undefined)
  const role = titleRole ?? (style === 'card' ? 'record' : 'workspace')
  const hasContext = !!context?.trim()
  const hasMeta = !!meta?.trim()
  const hasId = !!recordId?.trim()
  const heading = <><PanelRecordId value={recordId} label={recordIdLabel} />{children}</>
  const content = <>{hasMeta ? <span className='dsh-panel-header-main'>{heading}</span> : heading}{hasMeta ? <span className='dsh-panel-header-meta'>{meta}</span> : null}{hasContext ? <p className='dsh-panel-header-context'>{context}</p> : null}</>
  return style
    ? <header data-panel-title-role={role} className={`dsh-design-record-title dsh-design-record-header is-${style}${placement === 'workspace' ? ' is-workspace' : ''}${hasContext ? ' has-context' : ''}${hasMeta ? ' has-meta' : ''}${hasId ? ' has-record-id' : ''}${className ? ` ${className}` : ''}`}>{content}</header>
    : <div data-panel-title-role={role} className={`dsh-design-record-title${hasContext ? ' has-context' : ''}${hasMeta ? ' has-meta' : ''}${hasId ? ' has-record-id' : ''}${className ? ` ${className}` : ''}`}>{content}</div>
}

/** The existing name binding remains the only editor; the pencil only focuses it. */
export function PanelEditableTitle({ locale, ...props }: InputHTMLAttributes<HTMLInputElement> & { locale?: string }): ReactElement {
  const input = useRef<HTMLInputElement>(null)
  const { locale: contextLocale } = usePanelI18n()
  const editLabel = panelText('editTitle', locale ?? contextLocale)
  const canEdit = !props.disabled && !props.readOnly && !!props.onChange
  return <span className='dsh-design-record-header-content'>
    <input {...props} ref={input} className={`dsh-design-record-header-input${props.className ? ` ${props.className}` : ''}`}
      data-panel-title={canEdit ? 'editable' : 'readonly'} />
    {canEdit ? <button type='button' className='dsh-panel-title-edit' aria-label={editLabel} title={editLabel}
      onClick={event => { event.preventDefault(); input.current?.focus({ preventScroll: true }); input.current?.select() }}>
      <Pencil size={14} aria-hidden='true' />
    </button> : null}
  </span>
}

/** Four shared bidirectional ports. The owning canvas uses Loose mode while
 * retaining its own endpoint and write guards; no overlapping target handles.
 */
export function PanelCanvasHandles({ isConnectable = true }: { isConnectable?: boolean } = {}): ReactElement {
  return <>{RELATION_SIDES.map(side => <Handle key={side} id={side} type='source'
    position={side as Position} className='dsh-canvas-node-handle'
    isConnectable={isConnectable} isConnectableStart={isConnectable} isConnectableEnd={isConnectable} />)}</>
}

/** Counts describe the projected graph, not newly persisted business facts. */
export function PanelCanvasToolbar(props: { title: ReactNode; counts: ReactNode; children?: ReactNode; placement?: 'workspace' }): ReactElement {
  const content = <>
    <div className='dsh-panel-header-title-group dsh-canvas-toolbar-heading'><span className='dsh-canvas-toolbar-title'>{props.title}</span>
      <span className='dsh-canvas-toolbar-counts'>{props.counts}</span></div>
    {props.children ? <div className='dsh-canvas-toolbar-actions'>{props.children}</div> : null}
  </>
  return props.placement === 'workspace'
    ? <PanelRecordHeader placement='workspace' className='dsh-canvas-toolbar is-workspace'>{content}</PanelRecordHeader>
    : <header className='dsh-canvas-toolbar'>{content}</header>
}

function savedSidebarWidth(id: string | undefined): number {
  if (!id || typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH
  const saved = window.localStorage.getItem(`dsh-panel-workspace:${id}:sidebar-width`)
  if (saved === null) return DEFAULT_SIDEBAR_WIDTH
  const value = Number(saved)
  return Number.isFinite(value) ? Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, value)) : DEFAULT_SIDEBAR_WIDTH
}

export interface PanelWorkspaceNavItem {
  id: string
  label: string
  /** Explicit parent identity; omitted items retain ordinary flat navigation. */
  parentId?: string
  /** Optional secondary context above the main label, e.g. a round number. */
  eyebrow?: string
  description?: string
  descriptionTitle?: string
  supporting?: string
  meta?: string
  /** Explicit text for the existing status; never inferred from an item ID. */
  statusLabel?: string
  /** Opt in to a marker only when a real status exists. */
  statusIndicator?: boolean
  current?: boolean
  status?: 'complete' | 'partial' | 'empty'
}

/** One disclosure glyph for tree navigation and nested record cards. */
export function PanelDisclosureIcon(props: { expanded: boolean } | { leaf: true }): ReactElement {
  if ('leaf' in props) return <span className='dsh-panel-disclosure-icon' aria-hidden='true' />
  return <svg className='dsh-panel-disclosure-icon' viewBox='0 0 16 16' aria-hidden='true'>
    <path d={props.expanded ? 'm4 6 4 4 4-4' : 'm6 4 4 4-4 4'} />
  </svg>
}

/** Compact details share their first field's heading row with the open control.
 * Keep the accessible name and mounted editors in both disclosure states. */
export function PanelDetailDisclosure({ title, className = '', children }: {
  title: string; className?: string; children?: ReactNode
}): ReactElement {
  return <details className={`dsh-panel-detail-disclosure ${className}`}>
    <summary className='dsh-panel-disclosure' aria-label={title} title={title}>
      <span className='dsh-panel-disclosure-label'>{title}</span>
      <PanelDisclosureIcon expanded={false} />
    </summary>
    {children}
  </details>
}

/** Semantic groups share one stable disclosure, independent of their size.
 * Native details hides the body without unmounting editors or their drafts. */
const PanelContentSurface = createContext<'group' | 'plain'>('group')

export function PanelContentGroup({ title, defaultOpen = true, preview, surface, className = '', children, ...attributes }: {
  title: ReactNode; defaultOpen?: boolean; preview?: ReactNode
  surface?: 'group' | 'plain'
  className?: string; children?: ReactNode; 'aria-label'?: string
}): ReactElement {
  const [expanded, setExpanded] = useState(defaultOpen)
  const inheritedSurface = useContext(PanelContentSurface)
  const resolvedSurface = surface ?? inheritedSurface
  return <PanelContentSurface.Provider value={resolvedSurface}><details {...attributes} className={`dsh-design-form-group dsh-panel-content-group is-collapsible${resolvedSurface === 'plain' ? ' is-plain' : ''} ${className}`}
    open={expanded}
    onToggle={event => { if (event.target === event.currentTarget) setExpanded(event.currentTarget.open) }}>
    <summary className='dsh-design-form-group-title dsh-panel-disclosure'>
      <span className='dsh-panel-disclosure-label'>{title}</span>
      {preview}
      <PanelDisclosureIcon expanded={false} />
    </summary>
    {children}
  </details></PanelContentSurface.Provider>
}

/** Shared sidebar-edge entry to an in-workspace canvas, not another editor. */
export function PanelWorkspaceCanvasToggle(props: { label: string; onOpen: () => void; className?: string; expanded?: boolean }): ReactElement {
  return <button type='button' className={`dsh-panel-workspace-map-toggle${props.className ? ` ${props.className}` : ''}`}
    aria-label={props.label} title={props.label} aria-expanded={props.expanded} onClick={props.onOpen}>
    <PanelDisclosureIcon expanded={false} />
  </button>
}

/**
 * Provider-neutral two-pane shell for a panel-internal navigator and content.
 * It intentionally owns layout only: Bundles supply the information model and
 * the interpreter/native adapter supplies selection behavior.
 */
export function PanelWorkspace(props: {
  sidebar: ReactNode
  children?: ReactNode
  /** Optional action guidance anchored to the workspace, independent of navigation. */
  guidance?: ReactNode
  className?: string
  /** Stable identity used to restore the user's chosen navigation width. */
  autoSaveId?: string
}): ReactElement {
  const { t } = usePanelI18n()
  const root = useRef<HTMLElement>(null)
  const [sidebarWidth, setSidebarWidth] = useState(() => savedSidebarWidth(props.autoSaveId))
  const [workspaceWidth, setWorkspaceWidth] = useState(0)
  const [resizing, setResizing] = useState(false)
  const sidebarMax = workspaceWidth > 0
    ? Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, workspaceWidth - WORKSPACE_DIVIDER_WIDTH - MIN_WORKSPACE_CONTENT_WIDTH))
    : MAX_SIDEBAR_WIDTH
  const effectiveSidebarWidth = Math.min(sidebarWidth, sidebarMax)

  useLayoutEffect(() => {
    const workspace = root.current
    if (!workspace || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => {
      const width = workspace.getBoundingClientRect().width
      // A temporarily hidden view retains its mounted editor and width preference.
      if (width > 0) setWorkspaceWidth(width)
    })
    observer.observe(workspace)
    const width = workspace.getBoundingClientRect().width
    if (width > 0) setWorkspaceWidth(width)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!props.autoSaveId || typeof window === 'undefined') return
    window.localStorage.setItem(`dsh-panel-workspace:${props.autoSaveId}:sidebar-width`, String(Math.round(sidebarWidth)))
  }, [props.autoSaveId, sidebarWidth])

  useEffect(() => {
    const workspace = root.current
    const main = workspace?.querySelector<HTMLElement>(':scope > .dsh-panel-workspace-main')
    const view = main?.ownerDocument.defaultView
    if (!workspace || !main || !view?.requestAnimationFrame || typeof ResizeObserver !== 'function') return
    // A classic scrollbar reduces a surface's content width; an overlay one
    // does not. Measure only a visible, full-width scroll owner in this workspace,
    // never a nested workspace, canvas sidecar or the document inside an iframe.
    const selector = '.dsh-question-workspace-content,.dsh-record-workspace-body,.dsh-record-inspector,.dsh-component-tabs-panel,.dsh-record-board-content,.dsh-artifact-content'
    let frame = 0
    const measure = () => {
      frame = 0
      const bounds = main.getBoundingClientRect()
      let inset = 0
      for (const surface of main.querySelectorAll<HTMLElement>(selector)) {
        if (surface.closest('.dsh-panel-workspace') !== workspace) continue
        const rect = surface.getBoundingClientRect()
        if (!rect.height || Math.abs(rect.left - bounds.left) > 1 || Math.abs(rect.right - bounds.right) > 1) continue
        const css = view.getComputedStyle(surface)
        if (!['auto', 'scroll'].includes(css.overflowY) || surface.scrollHeight <= surface.clientHeight) continue
        const border = (parseFloat(css.borderLeftWidth) || 0) + (parseFloat(css.borderRightWidth) || 0)
        inset = Math.max(inset, surface.offsetWidth - surface.clientWidth - border)
      }
      const value = `${Math.max(0, inset)}px`
      if (main.style.getPropertyValue('--ygd-panel-scrollbar-inset') !== value) main.style.setProperty('--ygd-panel-scrollbar-inset', value)
    }
    const schedule = () => { if (!frame) frame = view.requestAnimationFrame(measure) }
    const sizes = new ResizeObserver(schedule)
    const observe = () => {
      sizes.disconnect(); sizes.observe(main)
      for (const surface of main.querySelectorAll<HTMLElement>(selector)) {
        if (surface.closest('.dsh-panel-workspace') !== workspace) continue
        sizes.observe(surface)
        for (const child of surface.children) sizes.observe(child)
      }
      schedule()
    }
    const changes = new view.MutationObserver(observe)
    changes.observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'open'] })
    observe()
    return () => { changes.disconnect(); sizes.disconnect(); if (frame) view.cancelAnimationFrame(frame); main.style.removeProperty('--ygd-panel-scrollbar-inset') }
  }, [])

  useEffect(() => {
    if (!resizing) return
    const move = (event: globalThis.PointerEvent) => {
      const bounds = root.current?.getBoundingClientRect()
      if (!bounds) return
      const responsiveMax = Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, bounds.width - WORKSPACE_DIVIDER_WIDTH - MIN_WORKSPACE_CONTENT_WIDTH))
      const next = Math.max(MIN_SIDEBAR_WIDTH, Math.min(responsiveMax, event.clientX - bounds.left + (root.current?.scrollLeft ?? 0)))
      setSidebarWidth(preferred => Math.min(preferred, responsiveMax) === next ? preferred : next)
    }
    const finish = () => setResizing(false)
    document.documentElement.dataset.dshPanelResizing = 'true'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish, { once: true })
    window.addEventListener('pointercancel', finish, { once: true })
    return () => {
      delete document.documentElement.dataset.dshPanelResizing
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [resizing])

  const resizeFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = Math.max(MIN_SIDEBAR_WIDTH, Math.min(sidebarMax, effectiveSidebarWidth + (event.key === 'ArrowLeft' ? -12 : 12)))
    setSidebarWidth(preferred => Math.min(preferred, sidebarMax) === next ? preferred : next)
  }

  return (
    <section
      ref={root}
      className={`dsh-panel-workspace${props.guidance ? ' has-guidance' : ''}${resizing ? ' is-resizing' : ''}${props.className ? ` ${props.className}` : ''}`}
      style={{ '--dsh-panel-sidebar-width': `${effectiveSidebarWidth}px` } as CSSProperties}
    >
      <aside className='dsh-panel-workspace-sidebar'>{props.sidebar}</aside>
      <div
        className='dsh-panel-workspace-resize-handle'
        role='separator'
        aria-label={t('resizeSidebar')}
        aria-orientation='vertical'
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={sidebarMax}
        aria-valuenow={Math.round(effectiveSidebarWidth)}
        tabIndex={0}
        onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
          event.preventDefault()
          setResizing(true)
        }}
        onKeyDown={resizeFromKeyboard}
      />
      <main className='dsh-panel-workspace-main'>
        {props.children}
      </main>
      {props.guidance ? <PanelWorkspaceGuidance key={props.autoSaveId} children={props.guidance} /> : null}
    </section>
  )
}

/** Shared sidebar heading and body, also used by choices that are not navigation. */
export function PanelWorkspaceSidebar(props: { title: string; icon?: ReactNode; actions?: ReactNode; children: ReactNode; navigation?: boolean }): ReactElement {
  const heading = useRef<HTMLElement>(null)
  const [actionsOverflow, setActionsOverflow] = useState(false)
  useLayoutEffect(() => {
    const header = heading.current
    const label = header?.querySelector('h2')
    const actions = header?.querySelector<HTMLElement>('.dsh-panel-workspace-tree-actions')
    if (!header || !label || !actions) { setActionsOverflow(false); return }
    const measure = () => {
      const style = getComputedStyle(header)
      const icon = header.firstElementChild === label ? 0 : header.firstElementChild!.getBoundingClientRect().width
      const available = header.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0')
      const required = label.scrollWidth + icon + actions.getBoundingClientRect().width + parseFloat(style.columnGap || '0') * (icon ? 2 : 1)
      setActionsOverflow(required > available + 1)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    for (const element of [header, label, actions]) observer?.observe(element)
    return () => observer?.disconnect()
  }, [props.title, !!props.actions])
  const Container = props.navigation ? 'nav' : 'section'
  return <Container className='dsh-panel-workspace-tree' aria-label={props.title}>
    <header ref={heading} data-actions-overflow={actionsOverflow || undefined}>{props.icon ?? <PanelsTopLeft size={16} aria-hidden='true' />}<h2>{props.title}</h2>
      {props.actions ? <div className='dsh-panel-workspace-tree-actions'>{props.actions}</div> : null}</header>
    <div className='dsh-panel-workspace-tree-body'>{props.children}</div>
  </Container>
}

/** Structure navigation: a flat list is simply a tree without groups. */
export function PanelWorkspaceTree(props: { title: string; icon?: ReactNode; actions?: ReactNode; children: ReactNode }): ReactElement {
  return <NavigationReorderScope><PanelWorkspaceSidebar {...props} navigation /></NavigationReorderScope>
}

/** Apply a choice, rather than navigate to a record. Supplemental visuals are domain-owned. */
export function PanelWorkspaceChoice(props: {
  title: string; description?: string; children?: ReactNode; selected?: boolean; disabled?: boolean; onChoose: () => void
}): ReactElement {
  return <button type='button' className='dsh-panel-workspace-choice' aria-label={props.title}
    aria-pressed={props.selected} disabled={props.disabled} onClick={props.onChoose}>
    <strong>{props.title}</strong>{props.description ? <small>{props.description}</small> : null}{props.children}
  </button>
}

/** Expandable first-tier node; children are rendered with a visible branch spine. */
export function PanelWorkspaceTreeGroup(props: {
  current?: boolean
  label: string
  expanded: boolean
  children: ReactNode
  onToggle: () => void
}): ReactElement {
  return <section className='dsh-panel-workspace-tree-group'>
    <button
      type='button'
      className='dsh-panel-workspace-tree-group-toggle'
      aria-current={props.current && !props.expanded ? 'location' : undefined}
      aria-expanded={props.expanded}
      onClick={props.onToggle}
    >
      <PanelDisclosureIcon expanded={props.expanded} />
      <span>{props.label}</span>
    </button>
    {props.expanded ? <div className='dsh-panel-workspace-tree-children dsh-panel-workspace-tree-level'>{props.children}</div> : null}
  </section>
}

/** Selectable structure item; the optional trailing slot is presentation only. */
export function PanelWorkspaceTreeItem(props: {
  children: ReactNode
  selected?: boolean
  onSelect: () => void
  ariaLabel?: string
  trailing?: ReactNode
  reorder?: NavigationReorderBinding
}): ReactElement {
  return <div className='dsh-panel-workspace-tree-branch dsh-panel-workspace-tree-leaf'>
    <NavigationReorderable binding={props.reorder}>
    <button
      type='button'
      className='dsh-panel-workspace-tree-item'
      aria-label={props.ariaLabel}
      aria-current={props.selected ? 'page' : undefined}
      onClick={props.onSelect}
    ><span className='dsh-panel-workspace-tree-item-structure' aria-hidden='true' />
      <span className='dsh-panel-workspace-tree-label'>{props.children}</span>
      {props.trailing ? <span className='dsh-panel-workspace-tree-trailing'>{props.trailing}</span> : null}
    </button>
    </NavigationReorderable>
  </div>
}

/**
 * A selectable record that can expose contextual child collections. The
 * disclosure is separate from selection so opening the outline never changes
 * the record currently being edited.
 */
export function PanelWorkspaceTreeRecord(props: {
  children?: ReactNode
  label: ReactNode
  reserveToggle?: boolean
  selected?: boolean
  expanded?: boolean
  onSelect: () => void
  onToggle?: () => void
  ariaLabel?: string
  trailing?: ReactNode
  reorder?: NavigationReorderBinding
  contextActions?: readonly PanelContextAction[]
}): ReactElement {
  const { t } = usePanelI18n()
  const expandable = props.children !== undefined
  return <div className={`dsh-panel-workspace-tree-branch dsh-panel-workspace-tree-record${expandable ? ' is-expandable' : ''}`}>
    <NavigationReorderable binding={props.reorder}>
    <div className={`dsh-panel-workspace-tree-record-row${expandable || props.reserveToggle ? ' has-toggle-column' : ''}`}>
      {expandable ? <button type='button' className='dsh-panel-workspace-tree-record-slot dsh-panel-workspace-tree-record-toggle'
        aria-label={t(props.expanded ? 'collapse' : 'expand', { item: props.ariaLabel ?? String(props.label) })}
        aria-expanded={props.expanded} onClick={props.onToggle}>
        <PanelDisclosureIcon expanded={props.expanded === true} />
      </button> : props.reserveToggle ? <span className='dsh-panel-workspace-tree-record-slot' aria-hidden='true' /> : null}
      <PanelContextMenu label={props.ariaLabel ?? String(props.label)} actions={props.contextActions}>{trigger => <button {...trigger} type='button' className='dsh-panel-workspace-tree-item' aria-label={props.ariaLabel}
        aria-current={props.selected ? 'page' : undefined} onClick={props.onSelect}>
        <span className='dsh-panel-workspace-tree-label'>{props.label}</span>
        {props.trailing ? <span className='dsh-panel-workspace-tree-trailing'>{props.trailing}</span> : null}
      </button>}</PanelContextMenu>
    </div>
    </NavigationReorderable>
    {expandable && props.expanded ? <div className='dsh-panel-workspace-tree-record-children dsh-panel-workspace-tree-level'>{props.children}</div> : null}
  </div>
}

/** A compact third-tier collection nested beneath one parent record. */
export function PanelWorkspaceTreeSubgroup(props: {
  label: string
  count: number
  expanded: boolean
  children: ReactNode
  onToggle: () => void
}): ReactElement {
  return <section className='dsh-panel-workspace-tree-subgroup'>
    <button type='button' className='dsh-panel-workspace-tree-subgroup-toggle'
      aria-expanded={props.expanded} onClick={props.onToggle}>
      <PanelDisclosureIcon expanded={props.expanded} />
      <span>{props.label}</span><small>{props.count}</small>
    </button>
    {props.expanded ? <div className='dsh-panel-workspace-tree-subgroup-children dsh-panel-workspace-tree-level'>{props.children}</div> : null}
  </section>
}

/** Add action shown as the final leaf of a tree group. */
export function PanelWorkspaceTreeAdd(props: {
  children: ReactNode
  onAdd: () => void
  ariaLabel?: string
  disabled?: boolean
}): ReactElement {
  return <div className='dsh-panel-workspace-tree-branch is-add'>
    <button type='button' className='dsh-panel-workspace-tree-add' aria-label={props.ariaLabel} disabled={props.disabled} onClick={props.onAdd}>
      <span className='dsh-panel-workspace-tree-add-icon' aria-hidden='true'>＋</span>
      <span className='dsh-panel-workspace-tree-label'>{props.children}</span>
    </button>
  </div>
}

/**
 * Shared workspace-level guidance. It sits with the content it explains and
 * keeps navigation sidebars focused on navigation rather than long prose.
 */
export function PanelWorkspaceTip(props: {
  children: ReactNode
  className?: string
  onDismiss?: () => void
}): ReactElement {
  const { t } = usePanelI18n()
  return (
    <aside className={`dsh-panel-workspace-tip${props.className ? ` ${props.className}` : ''}`} role='note'>
      <span className='dsh-panel-workspace-tip-icon' aria-hidden='true'>
        <svg viewBox='0 0 20 20' focusable='false'>
          <circle cx='10' cy='10' r='7.25' />
          <path d='M10 8.7v4.1M10 6.2h.01' />
        </svg>
      </span>
      <div>{props.children}</div>
      {props.onDismiss ? <button type='button' className='dsh-panel-guidance-dismiss' aria-label={t('dismissGuidance')}
        title={t('dismissGuidance')} onClick={props.onDismiss}><X size={14} aria-hidden='true' /></button> : null}
    </aside>
  )
}

/** Read-on-demand help never changes Panel data or remembers a profile preference. */
export function PanelWorkspaceGuidance(props: { children: ReactNode }): ReactElement {
  const { t } = usePanelI18n()
  return <PanelHelp label={t('panelGuidance')} className='dsh-panel-workspace-guidance'>{props.children}</PanelHelp>
}

/** Required-input expectation, not a new native submit or publication gate. */
export function PanelRequiredMark({ locale }: { locale?: string }): ReactElement {
  const { locale: contextLocale } = usePanelI18n()
  return <span className='dsh-design-required-mark' aria-hidden='true' title={panelText('requiredField', locale ?? contextLocale)}> *</span>
}

/** One caption order for ordinary fields, collection headings and compact forms.
 * Help is a sibling of the native label, never another labelable child inside it. */
export function PanelFieldCaption({ label, required, description, htmlFor, locale, count }: {
  label: string; required?: boolean; description?: string; htmlFor?: string; locale?: string; count?: number
}): ReactElement {
  const { locale: contextLocale } = usePanelI18n()
  const text = <>{label}{required ? <PanelRequiredMark locale={locale} /> : null}</>
  return <>{htmlFor ? <label htmlFor={htmlFor}>{text}</label> : text}
    {count !== undefined ? <PanelCollectionCount count={count} locale={locale} /> : null}
    {description?.trim() ? <PanelHelp label={panelText('fieldHelp', locale ?? contextLocale, { field: label })}>{description}</PanelHelp> : null}
  </>
}

/** Child counts describe the collection, not its completeness. */
export function PanelCollectionCount({ count, locale }: { count: number; locale?: string }): ReactElement {
  const { locale: contextLocale } = usePanelI18n()
  return <small className="dsh-panel-collection-count" aria-label={panelText(count === 1 ? 'itemCountOne' : 'itemCountMany', locale ?? contextLocale, { count })}>({count})</small>
}

/** Ordinary collection actions keep one geometry and order. Callers expose move
 * only when their array order or declared durable order is actually editable. */
export function PanelCollectionActions({ label, onRemove, onMove, first, last, className = '', testId }: {
  label: string; onRemove: () => void; onMove?: (delta: -1 | 1) => void; first?: boolean; last?: boolean; className?: string; testId?: string
}): ReactElement {
  const { t } = usePanelI18n()
  return <span className={`dsh-design-record-actions ${className}`}>
    {onMove ? ([-1, 1] as const).map(delta => <button key={delta} type="button" title={t(delta < 0 ? 'moveUp' : 'moveDown')}
      aria-label={`${t(delta < 0 ? 'moveUp' : 'moveDown')} ${label}`} data-testid={testId ? `${testId}-${delta < 0 ? 'up' : 'down'}` : undefined}
      disabled={delta < 0 ? first : last} onClick={event => { event.preventDefault(); onMove(delta) }}>
      {delta < 0 ? <ArrowUp size={16} aria-hidden="true" /> : <ArrowDown size={16} aria-hidden="true" />}</button>) : null}
    <button type="button" title={t('remove', { item: label })} aria-label={t('remove', { item: label })}
      data-testid={testId ? `${testId}-remove` : undefined} onClick={event => { event.preventDefault(); onRemove() }}><Trash2 size={16} aria-hidden="true" /></button>
  </span>
}

/** One help interaction for field/collection captions and workspace guidance. */
export function PanelHelp(props: { children: ReactNode; label: string; className?: string }): ReactElement {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout>>()
  const cancelClose = () => { clearTimeout(closeTimer.current) }
  const show = () => { cancelClose(); setOpen(true) }
  const leave = () => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      if (!trigger.current?.matches(':focus-visible') && !popup.current?.contains(document.activeElement)) setOpen(false)
    }, 150)
  }
  useEffect(() => () => cancelClose(), [])
  const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' })
  useLayoutEffect(() => {
    if (!open || !trigger.current || !popup.current) return
    const rect = trigger.current.getBoundingClientRect()
    const view = trigger.current.ownerDocument.defaultView!
    const width = Math.min(360, view.innerWidth - 24)
    const theme = panelPopupTheme(trigger.current)
    // Popup typography is owned by the shared stylesheet, not the compact trigger.
    delete theme.fontSize; delete theme.fontWeight; delete theme.lineHeight; delete theme.color
    const below = Math.max(0, view.innerHeight - rect.bottom - 20), above = Math.max(0, rect.top - 20)
    // Bound the chosen side before layout; long/localized text can scroll without
    // relying on a first-frame height measured at the wrong width.
    setPosition({ ...theme, width, left: Math.max(12, Math.min(rect.left, view.innerWidth - width - 12)),
      ...(above < 160 && below > above
        ? { top: rect.bottom + 8, maxHeight: below }
        : { bottom: view.innerHeight - rect.top + 8, maxHeight: above }) })
  }, [open, props.children])
  useEffect(() => {
    if (!open || !trigger.current) return
    const doc = trigger.current.ownerDocument, view = doc.defaultView!
    const outside = (event: Event) => {
      if (!trigger.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); trigger.current?.focus(); setOpen(false) }
    }
    const close = () => setOpen(false)
    doc.addEventListener('pointerdown', outside)
    doc.addEventListener('focusin', outside)
    doc.addEventListener('keydown', escape)
    doc.addEventListener('scroll', outside, true)
    view.addEventListener('resize', close)
    return () => {
      doc.removeEventListener('pointerdown', outside)
      doc.removeEventListener('focusin', outside)
      doc.removeEventListener('keydown', escape)
      doc.removeEventListener('scroll', outside, true)
      view.removeEventListener('resize', close)
    }
  }, [open])
  return <span className={`dsh-panel-help${props.className ? ` ${props.className}` : ''}`} onPointerEnter={show} onPointerLeave={leave}>
    <button ref={trigger} type='button' className='dsh-panel-guidance-trigger' aria-label={props.label}
      aria-expanded={open} aria-describedby={open ? id : undefined}
      onFocus={show} onClick={show}><Info size={16} aria-hidden='true' /></button>
    {open && trigger.current ? createPortal(<div ref={popup} id={id} role='tooltip'
      className='dsh-panel-guidance-popup' style={position} onPointerEnter={cancelClose} onPointerLeave={leave}>
      <div>{props.children}</div>
    </div>, trigger.current.closest<HTMLDialogElement>('dialog[open]') ?? trigger.current.ownerDocument.body) : null}
  </span>
}

/** Card navigation: title plus secondary context, distinct from structure navigation. */
export function PanelWorkspaceNavigation(props: {
  title: string
  className?: string
  actions?: ReactNode
  description?: string
  icon?: ReactNode
  items: readonly PanelWorkspaceNavItem[]
  selectedId: string
  onSelect: (id: string) => void
  onMove?: (id: string, target: string, placement: NavigationPlacement) => void
}): ReactElement {
  const { t } = usePanelI18n()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const hierarchy = projectRecordHierarchy(props.items.map(item => ({ section: '', id: item.id, parent: item.parentId })))
  const binding = (id: string, siblings: readonly string[]): NavigationReorderBinding | undefined => props.onMove ? {
    id, siblings, scope: JSON.stringify([...siblings].sort()), onMove: props.onMove,
  } : undefined
  const treeItem = (entry: HierarchyRecord, siblings: readonly HierarchyRecord[]): ReactElement => {
    const item = props.items.find(value => value.id === entry.id)!
    const children = hierarchy.children.get(hierarchyKey(entry)) ?? []
    return <PanelWorkspaceTreeRecord key={item.id} label={<>
      {item.eyebrow ? <span className='dsh-panel-workspace-nav-eyebrow'>{item.eyebrow}</span> : null}
      <span className='dsh-panel-workspace-nav-heading'><span className='dsh-panel-workspace-nav-label'>{item.label}</span>
        {item.current ? <span className='dsh-panel-workspace-current'>{t('current')}</span> : null}</span>
      {item.description ? <span className='dsh-panel-workspace-nav-description'>{item.description}</span> : null}
      {item.supporting || item.statusLabel || item.meta ? <span className='dsh-panel-workspace-nav-footer'>
        {item.supporting ? <span>{item.supporting}</span> : null}
        {item.statusLabel || item.meta ? <span className='dsh-panel-workspace-nav-meta'>{item.statusLabel ?? item.meta}</span> : null}
      </span> : null}
    </>} ariaLabel={item.label} reserveToggle
      selected={item.id === props.selectedId} expanded={expanded[item.id] ?? true}
      reorder={binding(item.id, siblings.filter(value => props.items.find(candidate => candidate.id === value.id)?.parentId === item.parentId).map(value => value.id))}
      onSelect={() => props.onSelect(item.id)}
      onToggle={children.length ? () => setExpanded(current => ({ ...current, [item.id]: !(current[item.id] ?? true) })) : undefined}>
      {children.length ? children.map(child => treeItem(child, children)) : undefined}
    </PanelWorkspaceTreeRecord>
  }
  if (props.items.some(item => item.parentId)) return <PanelWorkspaceTree title={props.title} icon={props.icon}>
    {hierarchy.issues.size ? <div className='dsh-relation-issues' role='alert'>
      {props.items.filter(item => hierarchy.issues.has(hierarchyKey({ section: '', id: item.id }))).map(item =>
        <button key={item.id} type='button' onClick={() => props.onSelect(item.id)}>{item.label} · {
          hierarchy.issues.get(hierarchyKey({ section: '', id: item.id })) === 'cycle' ? t('navigationCycle') : t('staleReference', { value: item.parentId ?? '' })
        }</button>)}
    </div> : null}
    {hierarchy.roots.map(entry => treeItem(entry, hierarchy.roots))}{props.actions}
  </PanelWorkspaceTree>
  return (
    <NavigationReorderScope>
    <nav className={`dsh-panel-workspace-navigation${props.className ? ` ${props.className}` : ''}`} aria-label={props.title}>
      <header>
        <h2>{props.icon ? <span className='dsh-panel-workspace-nav-icon' aria-hidden='true'>{props.icon}</span> : null}{props.title}</h2>
        {props.description ? <p>{props.description}</p> : null}
      </header>
      <div className='dsh-panel-workspace-nav-items'>
        {props.items.map(item => (
          <NavigationReorderable key={item.id} binding={binding(item.id, props.items.map(value => value.id))}>
          <button
            type='button'
            key={item.id}
            aria-current={item.id === props.selectedId ? 'page' : undefined}
            data-status={item.status}
            onClick={() => { props.onSelect(item.id) }}
          >
            {item.eyebrow ? <span className='dsh-panel-workspace-nav-eyebrow'>{item.eyebrow}</span> : null}
            <span className='dsh-panel-workspace-nav-heading'>
              {item.statusIndicator && item.status ? <span className='dsh-panel-workspace-nav-status' aria-hidden='true' /> : null}
              <span className='dsh-panel-workspace-nav-label'>{item.label}</span>
              {item.current ? <span className='dsh-panel-workspace-current'>{t('current')}</span> : null}
            </span>
            {item.description ? <span className='dsh-panel-workspace-nav-description' title={item.descriptionTitle ?? item.description}>{item.description}</span> : null}
            {item.supporting || item.statusLabel || item.meta ? <span className='dsh-panel-workspace-nav-footer'>
              {item.supporting ? <span>{item.supporting}</span> : null}
              {item.statusLabel || item.meta ? <span className='dsh-panel-workspace-nav-meta'>{item.statusLabel ?? item.meta}</span> : null}
            </span> : null}
          </button>
          </NavigationReorderable>
        ))}
        {props.actions}
      </div>
    </nav>
    </NavigationReorderScope>
  )
}

/** An in-workspace covering view, not a modal or a second editing authority.
 * Callers choose its extent by wrapping either the whole workspace or only its
 * content. The covered view stays mounted, retaining selection and local drafts.
 */
export function PanelWorkspaceCover(props: {
  active: boolean; children: ReactNode; cover: ReactNode; label: string
  onClose: () => void
  keepCoverMounted?: boolean
  returnLabel?: string
}): ReactElement {
  const base = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const surface = useRef<HTMLElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const wasActive = useRef(false)
  const { t } = usePanelI18n()
  useEffect(() => {
    if (props.active) {
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      base.current?.setAttribute('inert', '')
      surface.current?.removeAttribute('inert')
      close.current?.focus({ preventScroll: true })
    } else {
      base.current?.removeAttribute('inert')
      surface.current?.setAttribute('inert', '')
      if (wasActive.current && previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true })
    }
    wasActive.current = props.active
  }, [props.active])
  return <div className="dsh-workspace-cover">
    <div ref={base} className="dsh-workspace-cover-base" aria-hidden={props.active || undefined}
      style={props.active ? { visibility: 'hidden', opacity: 0, pointerEvents: 'none' } : undefined}>{props.children}</div>
    {props.active || props.keepCoverMounted ? <section ref={surface} className="dsh-workspace-cover-surface" aria-label={props.label}
      aria-hidden={!props.active || undefined} style={!props.active ? { visibility: 'hidden', opacity: 0, pointerEvents: 'none' } : undefined}>
      {props.cover}
      <button ref={close} type="button" className="dsh-workspace-cover-return" aria-label={props.returnLabel ?? t('returnToDetails')}
        title={props.returnLabel ?? t('returnToDetails')} onClick={props.onClose}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 4-4 4 4 4" /></svg>
      </button>
    </section> : null}
  </div>
}

/** One explicit choice for independent parent records, shared by hierarchy owners. */
export function PanelHierarchyDeleteConfirmation({ item, descendants, onCancel, onDelete }: {
  item: string; descendants: number; onCancel: () => void; onDelete: (includeChildren: boolean) => void
}): ReactElement {
  const { t } = usePanelI18n(), dialog = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    element.querySelector<HTMLButtonElement>('button')?.focus()
    return () => { if (element.open) element.close() }
  }, [])
  return <dialog ref={dialog} className='dsh-record-create-dialog' aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
    onCancel={event => { event.preventDefault(); onCancel() }}>
    <div className='dsh-record-create-sheet dsh-hierarchy-delete-sheet'>
      <header><h2 id={`${id}-title`}>{t('hierarchyDeleteTitle', { item })}</h2></header>
      <div className='dsh-record-create-sheet-body'><p id={`${id}-description`}>{t('hierarchyDeleteDescription', { count: descendants })}</p></div>
      <footer><button type='button' onClick={onCancel}>{t('cancel')}</button>
        <button type='button' onClick={() => onDelete(false)}>{t('hierarchyDeleteCurrent')}</button>
        <button type='button' className='is-danger' onClick={() => onDelete(true)}>{t('hierarchyDeleteSubtree')}</button></footer>
    </div>
  </dialog>
}
