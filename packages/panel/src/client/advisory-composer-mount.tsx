import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * input.dock remains the sole React owner. DSH's composer overlay keeps that
 * fallback mounted but hides it during native interactions. Move only our own
 * stable portal container above the overlay, preserving both trees and drafts.
 * Older hosts without this scoped DOM contract keep the ordinary dock position.
 */
export function AdvisoryComposerMount({ sessionId, children }: {
  sessionId: string
  children: ReactNode
}): ReactElement {
  const anchor = useRef<HTMLDivElement>(null)
  const [container] = useState(() => document.createElement('div'))
  useLayoutEffect(() => {
    const origin = anchor.current
    if (!origin) return
    container.style.display = 'contents'
    container.dataset.advisorySession = sessionId
    origin.append(container)
    const fallback = origin.closest<HTMLElement>('[data-chain-overlay-fallback="conversation.composer"]')
    const seat = fallback?.closest<HTMLElement>('[data-composer-seat]')
    const conversation = seat?.closest('[data-conversation-content]')
    let observer: MutationObserver | undefined
    if (fallback && seat && origin.closest('[data-composer-seat]') === seat
      && conversation?.getAttribute('data-conversation-session') === sessionId) {
      const place = (): void => {
        const target = fallback.style.display === 'none' ? seat : origin
        if (container.parentElement !== target) target.prepend(container)
      }
      place()
      observer = new MutationObserver(place)
      observer.observe(fallback, { attributes: true, attributeFilter: ['style'] })
    }
    return () => {
      observer?.disconnect()
      container.remove()
    }
  }, [container, sessionId])
  return <div ref={anchor} style={{ display: 'contents' }}>{createPortal(children, container)}</div>
}

/** Explicit opening focuses only the matching conversation's card. */
export function revealAdvisoryComposerInbox(sessionId: string): void {
  window.requestAnimationFrame(() => {
    const mount = [...document.querySelectorAll<HTMLElement>('[data-advisory-session]')]
      .find(node => node.dataset.advisorySession === sessionId)
    const inbox = mount?.querySelector<HTMLElement>('#dsh-advisory-composer-inbox')
    if (!inbox) return
    inbox.scrollIntoView({ block: 'nearest' })
    inbox.focus({ preventScroll: true })
  })
}
