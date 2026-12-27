import { createContext, useContext, useId, useState, type ReactElement, type ReactNode } from 'react'
import type { PanelManifest } from './dsl.ts'
import type { RenderOptions } from './interpreter.ts'
import { sectionBindingOf } from './record-state.ts'
import { preferredNavigationIds } from './navigation-order.ts'
import { usePanelI18n } from './panel-i18n.tsx'

export type NavigationPlacement = 'before' | 'after'
export interface NavigationReorderBinding {
  id: string
  /** Exact siblings supplied by the canonical owner; this action never reparents. */
  siblings: readonly string[]
  scope: string
  onMove: (id: string, target: string, placement: NavigationPlacement) => void
}

/** Move just one identity, preserving all other saved entries, including unseen ones. */
export function reorderNavigationSiblings(order: readonly string[], siblings: readonly string[], id: string,
  target: string, placement: NavigationPlacement): string[] | undefined {
  if (id === target || !siblings.includes(id) || !siblings.includes(target)) return
  const current = [...new Set([...order, ...siblings])]
  const next = current.filter(value => value !== id)
  const index = next.indexOf(target)
  if (index < 0) return
  next.splice(index + (placement === 'after' ? 1 : 0), 0, id)
  return next.every((value, i) => value === current[i]) ? undefined : next
}

interface DragIdentity { owner: string; scope: string; id: string }
const DragContext = createContext<{ owner: string; active?: DragIdentity; setActive: (value?: DragIdentity) => void } | undefined>(undefined)
const DRAG_TYPE = 'application/x-yugoo-navigation-order'

export function NavigationReorderScope({ children }: { children: ReactNode }): ReactElement {
  const owner = useId(), [active, setActive] = useState<DragIdentity>()
  return <DragContext.Provider value={{ owner, active, setActive }}>{children}</DragContext.Provider>
}

/** One drag/drop and keyboard behavior shared by card and structure navigation. */
export function NavigationReorderable({ binding, children }: { binding?: NavigationReorderBinding; children: ReactNode }): ReactElement {
  const context = useContext(DragContext), { t } = usePanelI18n()
  const [placement, setPlacement] = useState<NavigationPlacement>()
  if (!binding || !context || binding.siblings.length < 2) return <>{children}</>
  const accepts = (value?: DragIdentity) => value?.owner === context.owner && value.scope === binding.scope
    && value.id !== binding.id && binding.siblings.includes(value.id)
  const edge = (event: { clientY: number; currentTarget: HTMLElement }): NavigationPlacement => {
    const rect = event.currentTarget.getBoundingClientRect()
    return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
  }
  return <div className='dsh-panel-navigation-reorder' draggable
    data-drop-position={accepts(context.active) ? placement : undefined}
    title={t('reorderNavigationHint')} aria-keyshortcuts='Alt+ArrowUp Alt+ArrowDown'
    onKeyDown={event => {
      if (!event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown'].includes(event.key)
        || (event.target as HTMLElement).closest('input, textarea, [contenteditable=true]')) return
      event.preventDefault(); event.stopPropagation()
      const offset = event.key === 'ArrowUp' ? -1 : 1
      const target = binding.siblings[binding.siblings.indexOf(binding.id) + offset]
      if (target !== undefined) binding.onMove(binding.id, target, offset < 0 ? 'before' : 'after')
    }}
    onDragStart={event => {
      event.stopPropagation()
      const value = { owner: context.owner, scope: binding.scope, id: binding.id }
      context.setActive(value)
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(value))
    }}
    onDragOver={event => {
      if (!accepts(context.active)) return
      event.preventDefault(); event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      setPlacement(edge(event))
    }}
    onDragLeave={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPlacement(undefined)
    }}
    onDrop={event => {
      if (!accepts(context.active)) return
      event.preventDefault(); event.stopPropagation()
      const raw = event.dataTransfer.getData(DRAG_TYPE)
      let value: DragIdentity | undefined
      try { value = JSON.parse(raw) } catch { return }
      if (value && accepts(value) && value.id === context.active?.id) binding.onMove(value.id, binding.id, edge(event))
      setPlacement(undefined); context.setActive(undefined)
    }}
    onDragEnd={event => { event.stopPropagation(); setPlacement(undefined); context.setActive(undefined) }}>
    {children}
  </div>
}

/** Same-sibling reading order only. Explicit form actions still own business order. */
export function sectionNavigationReorder(read: () => { manifest: PanelManifest; data: Record<string, unknown>; options?: RenderOptions },
  section: string, id: string, siblings: readonly string[], declaredOrder?: string): NavigationReorderBinding | undefined {
  const current = read(), storage = sectionBindingOf(current.manifest, section)
  if (!(declaredOrder ?? storage.orderPath) || current.manifest.sections.find(value => value.id === section)?.form?.reorder === false
    || !current.options?.editable || !current.options.navigationOrder) return
  return { id, siblings: preferredNavigationIds(current.options, section, siblings), scope: JSON.stringify([section, [...siblings].sort()]), onMove: (from, target, placement) => {
    const live = read()
    if (!live.options?.editable || !live.options.navigationOrder) return
    const order = preferredNavigationIds(live.options, section, siblings)
    const next = reorderNavigationSiblings(order, siblings, from, target, placement)
    if (!next) return
    const previous = live.options.navigationOrder.read(section) ?? []
    // Preserve preferences for other sibling groups and records temporarily hidden by a view.
    const member = new Set(siblings)
    const merged = [...previous]
    let index = 0
    for (let i = 0; i < merged.length; i++) if (member.has(merged[i]!)) merged[i] = next[index++]!
    merged.push(...next.slice(index))
    live.options.navigationOrder.write(section, merged)
  } }
}
