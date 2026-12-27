import { useEffect, useState, type ReactElement } from 'react'
import type { DesignBundleExecutionOutcomeRead } from 'dsh-design-core'
import { usePanelI18n } from '../panel-i18n.tsx'

interface NoticeProps {
  sessionId: string
  projectId: string
  skill: string
  checkpoint: string
  read: (sessionId: string, skill: string) => Promise<DesignBundleExecutionOutcomeRead>
}

/** A read-only account of the selected Bundle's last run, independent of artifact and edit state. */
export function BundleExecutionNotice({ sessionId, projectId, skill, checkpoint, read }: NoticeProps): ReactElement | null {
  const { t } = usePanelI18n()
  const [result, setResult] = useState<DesignBundleExecutionOutcomeRead>()
  useEffect(() => {
    let current = true
    void read(sessionId, skill).then(value => {
      if (current) setResult(value)
    }, () => {
      // An unavailable history read establishes no execution outcome.
      if (current) setResult(undefined)
    })
    return () => { current = false }
  }, [sessionId, projectId, skill, checkpoint, read])
  const last = result?.projectId === projectId && result.skill === skill && result.checkpoint === checkpoint
    ? result.lastOutcome : undefined
  if (!last) return null
  const heading = last.outcome === 'failed' ? 'lastBundleRunFailed'
    : last.outcome === 'cancelled' ? 'lastBundleRunCancelled' : 'lastBundleRunIncomplete'
  return <div className="dsh-design-run-notice" role="status">
    {t(heading)}{' '}{last.diagnostics.length ? last.diagnostics.join('\n') : t('lastBundleRunReasonUnknown')}
  </div>
}
