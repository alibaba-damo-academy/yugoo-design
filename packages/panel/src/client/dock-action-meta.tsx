/**
 * Project header with completion, project name and a native folder action.
 * The directory is an action input, never a third line or hidden path tooltip.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { parseClarityView } from './clarity.ts'
import { ClarityDockReadout } from './clarity-dock.tsx'
import { useLang } from './ported/host.ts'

/** True when the action bar carries at least one metadata line. */
export function hasDockMeta(
  clarity: unknown,
  projectPath: string | null | undefined,
  projectName?: string | null,
): boolean {
  const view = parseClarityView(clarity)
  return view !== undefined
    || (typeof projectPath === 'string' && projectPath.trim() !== '')
    || (typeof projectName === 'string' && projectName.trim() !== '')
}

/**
 * The metadata block rendered above the Design Bundle tabs.
 * @param props.clarity - the DesignJournal-backed clarity value.
 * @param props.projectName - selected project's human-readable name.
 * @param props.projectPath - selected project root, or null before binding.
 * @returns the left metadata column, or null when both values are absent.
 */
export function DesignDockMeta(props: {
  compact?: boolean
  clarity: unknown
  projectName: string | null | undefined
  projectPath: string | null | undefined
  canOpenProjectFolder?: () => Promise<boolean>
  openProjectFolder?: (path: string) => Promise<void>
}): ReactElement | null {
  const t = useLang()
  const name = typeof props.projectName === 'string' && props.projectName.trim() !== ''
    ? props.projectName.trim()
    : undefined
  const path = typeof props.projectPath === 'string' && props.projectPath.trim() !== ''
    ? props.projectPath
    : undefined
  const [folderAvailable, setFolderAvailable] = useState(false)
  const [operation, setOperation] = useState({ pending: false, failed: false })
  const generation = useRef(0)
  const metadata = useRef<HTMLDivElement>(null)
  const [inline, setInline] = useState(false)
  useLayoutEffect(() => {
    const element = metadata.current
    const header = element?.closest<HTMLElement>('.dsh-design-project-header')
    if (!element || !header) return
    const rows = props.compact ? [element] : [...element.querySelectorAll<HTMLElement>(':scope > div')]
    const adaptive = !props.compact && header.closest('.dsh-design-dock')
    // Budget the project (including its folder action) first in a shared row.
    const project = rows.find(row => row.classList.contains('dsh-design-project-identity'))
    const priority = project ? [project, ...rows.filter(row => row !== project)] : rows
    const measure = (): void => {
      if (!adaptive) {
        for (const row of rows) row.toggleAttribute('data-overflow', row.scrollWidth > row.clientWidth)
        return
      }
      const style = header.ownerDocument.defaultView!.getComputedStyle(header)
      const gaps = element.ownerDocument.defaultView!.getComputedStyle(element)
      const height = header.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      const stacked = rows.reduce((total, row) => total + row.offsetHeight, 0) + parseFloat(gaps.rowGap)
      const single = rows.length > 1 && stacked > height
      setInline(single)
      // Hidden groups stay measurable but take no space in either layout.
      let available = element.clientWidth
      for (const row of priority) {
        const required = row.scrollWidth
        row.toggleAttribute('data-overflow', required > available)
        if (single && required <= available) available -= required + parseFloat(gaps.columnGap)
      }
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (adaptive) {
      observer?.observe(header)
      observer?.observe(element)
    }
    for (const row of rows) {
      observer?.observe(row)
      for (const child of row.children) observer?.observe(child)
    }
    return () => observer?.disconnect()
  }, [props.clarity, props.compact, name, folderAvailable, t])
  useEffect(() => {
    const current = ++generation.current
    setFolderAvailable(false)
    setOperation({ pending: false, failed: false })
    if (path && props.openProjectFolder && props.canOpenProjectFolder) {
      void props.canOpenProjectFolder().then(
        available => { if (current === generation.current) setFolderAvailable(available) },
        () => { if (current === generation.current) setFolderAvailable(false) },
      )
    }
    return () => { generation.current++ }
  }, [path, props.openProjectFolder, props.canOpenProjectFolder])
  const openFolder = (): void => {
    if (!path || !props.openProjectFolder || operation.pending) return
    const current = generation.current
    setOperation({ pending: true, failed: false })
    void props.openProjectFolder(path).then(
      () => { if (current === generation.current) setOperation({ pending: false, failed: false }) },
      () => { if (current === generation.current) setOperation({ pending: false, failed: true }) },
    )
  }
  if (!hasDockMeta(props.clarity, props.projectPath, props.projectName)) return null
  const identity = name || folderAvailable ? (
    <div key='identity' className={props.compact ? 'dsh-design-compact-project' : 'dsh-design-project-identity'}>
      {name && <span data-testid='design-dock-meta-name' title={name}>{props.compact ? name : `${t.design_project_label}${name}`}</span>}
      {path && folderAvailable && <button type='button' className='dsh-design-project-folder'
        data-testid='design-project-open-folder' aria-label={t.design_project_open_folder}
        title={t.design_project_open_folder} disabled={operation.pending} aria-busy={operation.pending || undefined}
        onClick={openFolder}>
        <svg width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
          <path d='M3 8V5a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v3M3 8h18l-3 12H3a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z' />
        </svg>
      </button>}
    </div>
  ) : null
  const completion = <ClarityDockReadout key='completion' value={props.clarity} compact={props.compact} singleLine={!props.compact} />
  return (
    <div ref={metadata} className={`dsh-design-dock-meta${props.compact ? ' dsh-design-dock-meta-compact' : ''}`}
      data-testid='design-dock-meta' data-inline={inline || undefined}>
      {inline ? [identity, completion] : [completion, identity]}
      {operation.failed && <span role='alert' className='dsh-design-project-folder-error'>{t.design_project_open_folder_failed}</span>}
    </div>
  )
}
