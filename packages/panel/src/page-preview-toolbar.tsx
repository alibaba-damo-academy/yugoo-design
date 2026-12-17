import { ArrowLeft, ChevronDown, CircleCheck, RefreshCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { PanelRecordHeader } from './panel-workspace.tsx'
import { usePanelI18n } from './panel-i18n.tsx'

/** Keep the view switch in the same corner. Only expose connection edits on demand. */
export function PagePreviewToolbar({ recordId, heading, viewport, passed, editing, actions, onDetails, onCancelPick, onRefresh, disabled, busy }: {
  recordId?: string
  heading: ReactNode
  viewport: ReactNode
  passed: boolean
  editing?: boolean
  actions?: ReactNode
  onDetails?: () => void
  onCancelPick?: () => void
  onRefresh: () => void
  disabled: boolean
  busy: boolean
}) {
  const { t } = usePanelI18n()
  const [expanded, setExpanded] = useState(false)
  const open = expanded || !!editing
  const status = t('navigationGeometryPassed')
  return <>
    <PanelRecordHeader placement="workspace" recordId={recordId} className="yg-page-bar">
      <div className="dsh-navigation-preview-title">{heading}</div>
      <div className="dsh-navigation-preview-actions yg-page-tools">
        {passed ? <span className="yg-page-pass" role="status" title={status} aria-label={status}>
          <CircleCheck size={15} aria-hidden="true" />{t('navigationCheckShort')}
        </span> : null}
        {!onDetails ? actions : null}
        {viewport}
        <button type="button" data-preview-refresh disabled={disabled} aria-label={busy ? t('refreshing') : t('refresh')}
          title={busy ? t('refreshing') : t('refresh')} onClick={onRefresh}>
          {onDetails ? <RefreshCw size={15} aria-hidden="true" className={busy ? 'animate-spin' : undefined} /> : busy ? t('refreshing') : t('refresh')}
        </button>
        {onDetails && actions ? <button type="button" aria-expanded={open} onClick={() => {
          if (open) onCancelPick?.()
          setExpanded(!open)
        }}>{t('navigationEditLinks')}<ChevronDown size={14} aria-hidden="true" style={{ transform: open ? 'rotate(180deg)' : undefined }} /></button> : null}
      </div>
      {onDetails ? <button type="button" className="yg-page-switch" onClick={() => {
        setExpanded(false)
        onCancelPick?.()
        onDetails()
      }}>{t('details')}</button> : null}
    </PanelRecordHeader>
    {open && actions ? <div role="group" aria-label={t('navigationEditLinks')} className="dsh-navigation-preview-actions yg-page-editor">{actions}</div> : null}
  </>
}

export function PageReturnToolbar({ onReturn }: { onReturn: () => void }) {
  const { t } = usePanelI18n()
  return <PanelRecordHeader placement="workspace" className="yg-page-bar">
    <strong className="yg-page-heading">{t('navigationDetailsHeading')}</strong>
    <button type="button" className="yg-page-switch" onClick={onReturn}>
      <ArrowLeft size={14} aria-hidden="true" />{t('navigationReturn')}
    </button>
  </PanelRecordHeader>
}
