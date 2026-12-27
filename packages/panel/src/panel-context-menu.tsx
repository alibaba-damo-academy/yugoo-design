import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { panelPopupTheme } from './panel-select.tsx'

export interface PanelContextAction { id: string; label: string; disabled?: boolean; onSelect: () => void }
type Trigger = Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onContextMenu' | 'onKeyDown' | 'aria-haspopup' | 'aria-expanded' | 'aria-keyshortcuts'>

/** Context actions reuse the trigger's theme, including within native dialogs. */
export function PanelContextMenu({ label, actions, children }: {
  label: string; actions?: readonly PanelContextAction[]; children: (trigger: Trigger) => ReactElement
}): ReactElement {
  const [anchor, setAnchor] = useState<{ trigger: HTMLButtonElement; x: number; y: number; theme: CSSProperties }>()
  const menu = useRef<HTMLDivElement>(null)
  const close = (restore = false) => { if (restore) anchor?.trigger.focus(); setAnchor(undefined) }
  useEffect(() => {
    if (!anchor || !menu.current) return
    const popup = menu.current, doc = anchor.trigger.ownerDocument, win = doc.defaultView!
    const rect = popup.getBoundingClientRect()
    popup.style.left = `${Math.max(8, Math.min(anchor.x, win.innerWidth - rect.width - 8))}px`
    popup.style.top = `${Math.max(8, Math.min(anchor.y, win.innerHeight - rect.height - 8))}px`
    popup.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const outside = (event: Event) => { if (!popup.contains(event.target as Node)) setAnchor(undefined) }
    const scroll = (event: Event) => { if (!popup.contains(event.target as Node)) setAnchor(undefined) }
    const resize = () => setAnchor(undefined)
    doc.addEventListener('pointerdown', outside)
    doc.addEventListener('scroll', scroll, true)
    win.addEventListener('resize', resize)
    return () => { doc.removeEventListener('pointerdown', outside); doc.removeEventListener('scroll', scroll, true); win.removeEventListener('resize', resize) }
  }, [anchor])
  useEffect(() => { if (!actions?.length) setAnchor(undefined) }, [actions?.length])
  const open = (trigger: HTMLButtonElement, x: number, y: number) => setAnchor({ trigger, x, y, theme: panelPopupTheme(trigger) })
  const trigger: Trigger = actions?.length ? {
    'aria-haspopup': 'menu', 'aria-expanded': !!anchor, 'aria-keyshortcuts': 'Shift+F10',
    onContextMenu: event => { event.preventDefault(); event.stopPropagation(); open(event.currentTarget, event.clientX, event.clientY) },
    onKeyDown: event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault(); event.stopPropagation()
      const rect = event.currentTarget.getBoundingClientRect(); open(event.currentTarget, rect.left, rect.bottom)
    },
  } : {}
  return <>{children(trigger)}{anchor && actions?.length ? createPortal(<div ref={menu} className="dsh-panel-context-menu" role="menu" aria-label={label}
    style={{ ...anchor.theme, position: 'fixed', left: anchor.x, top: anchor.y }} onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return }
      if (event.key === 'Tab') { close(true); return }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
      event.preventDefault(); event.stopPropagation()
      const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
      const current = items.indexOf(menu.current!.ownerDocument.activeElement as HTMLButtonElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    }}>{actions.map(action => <button key={action.id} type="button" role="menuitem" tabIndex={-1} disabled={action.disabled}
      onClick={() => { close(true); action.onSelect() }}>{action.label}</button>)}</div>, anchor.trigger.closest('dialog[open]') ?? anchor.trigger.ownerDocument.body) : null}</>
}
