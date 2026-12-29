import { toolDetailText, toolCommandSummary, type NativeToolDetails as ToolDetails } from './tool-details.mjs'
import { resolveIconGlyph } from '../../panel/src/client/ported/ui/icon-glyph-map.tsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ExecutionRollingLog } from '../../panel/src/client/execution-rolling-log.tsx'
import type { DesignPanelWorkspaceRead, DesignExecutionLogRead } from '../../panel/src/client/types.ts'
import { AssistantRuntimeProvider, MessageProvider, MessagePrimitive, ComposerPrimitive, ThreadPrimitive, useAssistantRuntime, useAuiState, useExternalStoreRuntime, type ThreadMessageLike, type ToolCallMessagePart } from '@assistant-ui/react'
import type { ReactNode } from 'react'
import type { DesignBilingualText } from '../../core/src/types.ts'
import { compactConversationHistory, conversationWork } from './conversation-history.mjs'
import { companionChromeText, type CompanionChromeKey } from './locale.ts'

import { StudioConversationHeader, StudioConversationWelcome, StudioConversationComposer } from '../../studio-ui/src/StudioConversation.tsx'
import { ConversationActivity } from '../../studio-ui/src/ConversationActivity.tsx'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { SkillManifestLite } from '../../panel/src/client/types.ts'


type EmbeddedDocument = { type: 'document'; title?: string; mimeType: string; text: string }
export interface RecordedConversation {
  available: boolean
  threadId?: string
  recordedStatus: string
  catchingUp?: boolean
  backgroundActivity?: boolean
  activityEpoch?: string | number
  lastEventAt?: string
  designSessionStartedAt?: string
  error?: string
  omitted: number
  messageDeliveries?: { id: string; text: string; submission: string; consumption: 'pending' | 'consumed' | 'unconfirmed' }[]
  rows: { toolDetails?: ToolDetails; id: string; role: string; label: string; labelText?: DesignBilingualText; text: string; status: string; timestamp?: string; activityEpoch?: string | number; presentationKind?: 'reasoning'; parts?: ({type:'text'; text:string} | EmbeddedDocument)[]; childRunIds?: string[];
    questions?: { id: string; question: string; options: { label: string; description: string }[] }[] }[]
}

type ConversationProps = {
  locale?: string
  hostLabel?: string
  value?: RecordedConversation
  thread?: string
  visible: boolean
  onClose?: () => void
  send: (text: string) => Promise<void>
  attempts?: DesignPanelWorkspaceRead['executionAttempts']
  panels?: DesignPanelWorkspaceRead['design']
  onOpenPanel?: (skill: string) => void
  readExecutionLog?: (runId: string, afterSeq?: number) => Promise<DesignExecutionLogRead>
  beforeComposer?: ReactNode
  continuation?: ReactNode
  composerDisabledReason?: string
  studio?: {
    toolbarTarget?: HTMLElement | null
    kind?: 'kit' | 'bundle'
    toggle: () => void
    draft: string
    onChange: (draft: string) => void
  }
  initialDraft?: string
  renderError?: (message: string, source: 'history' | 'send') => ReactNode
  renderDisabledReason?: (reason: string) => ReactNode
}

type HistoryEntry = ReturnType<typeof compactConversationHistory>[number]

type HostRow = RecordedConversation['rows'][number]
const markdownParts: Components = {
  table: ({ node, ...props }) => <div className="companion-table-scroll" tabIndex={0}><table {...props} /></div>,
  a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
}
const markdownPlugins = [remarkGfm]

function toolPart(row: HostRow) {
  let input = row.toolDetails?.input
  if (typeof input === 'string') { try { input = JSON.parse(input) } catch {} }
  return { type: 'tool-call' as const, toolCallId: row.id, toolName: row.toolDetails?.name ?? row.label,
    args: input && typeof input === 'object' && !Array.isArray(input) ? input as ToolCallMessagePart['args'] : {},
    argsText: row.toolDetails?.input === undefined ? '' : toolDetailText(row.toolDetails.input),
    artifact: { label: row.label, labelText: row.labelText, text: row.text, status: row.status, toolDetails: row.toolDetails },
    isError: row.status === 'failed',
    result: row.status === 'running' || row.status === 'in_progress' ? undefined
      : row.toolDetails?.output !== undefined ? row.toolDetails.output : row.toolDetails?.stdout ?? (row.text || undefined) }
}

function historyId(entry: HistoryEntry): string {
  if (entry.kind === 'activity') return 'activity:' + entry.rows[0].id
  if (entry.kind === 'producer') return 'producer:' + entry.attempt.attemptId
  return 'row:' + entry.row.id
}

function toThreadMessage(entry: HistoryEntry): ThreadMessageLike {
  const id = historyId(entry)
  if (entry.kind === 'activity') return { id, role: 'assistant', content: entry.rows.map(toolPart) }
  if (entry.kind === 'producer') return { id, role: 'assistant',
    content: [{ type: 'data', name: 'design-attempt', data: entry.attempt }] }
  const row = entry.row
  if (row.role === 'user') return { id, role: 'user', content: row.text }
  // Older transcript readers identified the public summary by its adapter-owned bilingual label.
  const reasoning = row.presentationKind === 'reasoning' || row.labelText?.en === 'Reasoning summary'
  const content: Exclude<ThreadMessageLike['content'], string>[number][] = []
  if (row.parts?.length) {
    for (const block of row.parts) {
      content.push(block.type === 'document' ? {type:'data', name:'document', data:block} : block)
    }
  } else if (row.text) content.push({ type: reasoning ? 'reasoning' : 'text', text: row.text })
  if (row.questions?.length) content.push({type: 'data', name: 'host-questions', data: row.questions})
  return { id, role: 'assistant', content }
}

const DisclosureChevron = resolveIconGlyph('icon-line-operation-unfold')

function DisclosureIcon() {
  return <DisclosureChevron className="companion-disclosure-icon" size={14} strokeWidth={1.5} aria-hidden="true" />
}

function ToolCallDetails({ details, legacyText, running, zh }: { details?: ToolDetails; legacyText?: string; running: boolean; zh: boolean }) {
  const label = (cn: string, en: string) => zh ? cn : en
  const field = (name: string, value: unknown, key: string) => <section key={key}><strong>{name}</strong>
    <pre tabIndex={0} aria-label={name}>{value === '' ? label('（空）', '(empty)') : toolDetailText(value)}</pre></section>
  const hasOutput = details?.output !== undefined || details?.stdout !== undefined || details?.stderr !== undefined || !!legacyText
  return <div className="companion-part-body companion-tool-details">
    {details?.name && field(label('工具', 'Tool'), details.name, 'tool')}
    {details?.command !== undefined ? <>
      {field(label('命令', 'Command'), details.command, 'command')}
      {details.cwd !== undefined && field(label('工作目录', 'Working directory'), details.cwd, 'cwd')}
    </> : details?.input !== undefined ? field(label('参数', 'Arguments'), details.input, 'arguments')
      : <p>{label('宿主未记录调用参数。', 'The host did not record call arguments.')}</p>}
    {details?.exitCode !== undefined && field(label('退出码', 'Exit code'), details.exitCode, 'exit-code')}
    {details?.output !== undefined ? field(label('结果', 'Result'), details.output, 'result') : legacyText ? field(label('结果', 'Result'), legacyText, 'legacy-result') : null}
    {details?.stdout !== undefined && field(label('输出', 'Output'), details.stdout, 'stdout')}
    {details?.stderr !== undefined && field(label('错误输出', 'Error output'), details.stderr, 'stderr')}
    {!hasOutput && <p>{running ? label('等待宿主返回结果。', 'Waiting for the host result.') : label('宿主未记录执行结果。', 'The host did not record an execution result.')}</p>}
  </div>
}

function MessageContent({entry, locale, hostLabel, panels, onOpenPanel, readExecutionLog}: {
  entry: HistoryEntry; locale: string; hostLabel: string
} & Pick<ConversationProps, 'panels' | 'onOpenPanel' | 'readExecutionLog'>) {
  const zh = locale.toLowerCase().startsWith('zh')
  const lang = zh ? 'zh' : 'en'
  const labels: Record<string,string> = zh ? {running:'进行中',in_progress:'进行中',completed:'已完成',failed:'失败',cancelled:'已取消',interrupted:'已中断',unknown:'结果待核对'} :
    {running:'Running',in_progress:'Running',completed:'Completed',failed:'Failed',cancelled:'Cancelled',interrupted:'Interrupted',unknown:'Outcome unknown'}
  const row = entry.kind === 'message' ? entry.row : undefined
  return <MessagePrimitive.Root asChild><article className={row ? 'companion-message' : 'companion-event-parts'} data-role={row?.role ?? 'activity'} data-message-id={row?.id}>
    {row && <div className="companion-message-label">{row.labelText?.[lang] ?? row.label}</div>}
    <MessagePrimitive.Parts>{({part}) => {
      if (part.type === 'text') return <div className="companion-message-content"><div className="companion-prose">
        <ReactMarkdown remarkPlugins={markdownPlugins} components={markdownParts} skipHtml>{part.text}</ReactMarkdown></div>
      </div>
      if (part.type === 'reasoning') return <details className="companion-part companion-custom-disclosure"><summary><DisclosureIcon />{zh ? '查看思考摘要' : 'View reasoning summary'}</summary>
        <div className="companion-part-body">{part.text}</div></details>
      if (part.type === 'tool-call') {
        const tool = part.artifact as Pick<HostRow,'label'|'labelText'|'text'|'status'|'toolDetails'>
        const title = tool.labelText?.[lang] ?? tool.label ?? part.toolName
        const status = <small data-outcome={tool.status}>{labels[tool.status] ?? tool.status}</small>
        const summary = toolCommandSummary(tool.toolDetails)
        return <details className="companion-part companion-tool-detail companion-custom-disclosure"><summary><DisclosureIcon />{title}{summary && <code className="companion-tool-command-summary" title={summary}>{summary}</code>} {status}</summary>
          <ToolCallDetails details={tool.toolDetails} legacyText={tool.text} running={['running','in_progress'].includes(tool.status)} zh={zh} />
        </details>
      }
      if (part.type === 'data' && part.name === 'document') {
        const doc = part.data as EmbeddedDocument
        return <section className="companion-part companion-document">
          <header><strong>{doc.title || (zh ? '文档' : 'Document')}</strong></header>
          {doc.mimeType === 'text/markdown' ? <div className="companion-prose">
            <ReactMarkdown remarkPlugins={markdownPlugins} components={markdownParts} skipHtml>{doc.text}</ReactMarkdown>
          </div> : <pre className="companion-part-body">{doc.text}</pre>}
        </section>
      }
      if (part.type === 'data' && part.name === 'host-questions') return (part.data as NonNullable<HostRow['questions']>).map(question =>
        <section key={question.id} aria-label={companionChromeText('nativeQuestion',locale)} className="companion-part companion-native-question">
          <strong>{question.question}</strong><ul>{question.options.map((option,i)=><li key={i}>{option.label}{option.description && <p>{option.description}</p>}</li>)}</ul>
          <small>{companionChromeText(row?.status === 'running' ? 'nativeAnswerInHost' : 'nativeQuestionEnded',locale,{host:hostLabel})}</small>
        </section>)
      if (part.type === 'data' && part.name === 'design-attempt' && entry.kind === 'producer') {
        const attempt = entry.attempt, panel = panels?.[attempt.skill]
        const manifest = panel?.skillManifest as SkillManifestLite | undefined
        const title = manifest?.title?.[lang] ?? manifest?.label?.[lang] ?? attempt.skill
        return <section className="companion-part companion-document" data-producer-run={attempt.runId}>
          {entry.earlier && <small>{companionChromeText('conversationEarlierTask',locale)}</small>}
          <header><strong>{title}</strong>{panel && onOpenPanel && <button type="button" onClick={()=>onOpenPanel(attempt.skill)}>{zh?'打开面板':'Open panel'}</button>}</header>
          {attempt.artifactFile && <div>{attempt.artifactFile}</div>}
          <ExecutionRollingLog locale={lang} runId={attempt.runId} label={title+' · Producer'} presentation="conversation"
            active={attempt.phase==='working'||attempt.phase==='queued'} terminalSequence={['completed','failed','cancelled'].includes(attempt.phase)?attempt.sequence:undefined} readExecutionLog={readExecutionLog}/>
        </section>
      }
      return null
    }}</MessagePrimitive.Parts>
  </article></MessagePrimitive.Root>
}

export function Conversation(props: ConversationProps) {
  const entries = useMemo(() => compactConversationHistory(props.value?.rows, props.attempts), [props.value?.rows, props.attempts])
  const work = conversationWork(props.value, props.attempts)
  const runtime = useExternalStoreRuntime({
    messages: entries,
    convertMessage: toThreadMessage,
    isRunning: work.status === 'running',
    onNew: async message => {
      const text = message.content.filter(part => part.type === 'text').map(part => part.text).join('\n')
      if (text.trim()) await props.send(text)
    },
  })
  return <AssistantRuntimeProvider runtime={runtime}>
    <ConversationView {...props} entries={entries} work={work} />
  </AssistantRuntimeProvider>
}

function ConversationView({ entries, work, locale = 'zh', hostLabel: suppliedHostLabel, value, thread, visible, onClose, send, readExecutionLog, panels, onOpenPanel, beforeComposer, continuation, composerDisabledReason, studio, initialDraft, renderError, renderDisabledReason }: ConversationProps & { entries: HistoryEntry[]; work: ReturnType<typeof conversationWork> }) {
  const t = (key: CompanionChromeKey, values?: Record<string, string | number>) => companionChromeText(key, locale, values)
  const hostLabel = suppliedHostLabel || t('nativeAgent')
  const messages = useAuiState(state => state.thread.messages)
  const messagesById = useMemo(() => new Map(messages.map(message => [message.id,message])), [messages])
  const { composer } = useAssistantRuntime().thread
  const mainDraft = useAuiState(state => state.composer.text)
  const draft = studio?.draft ?? mainDraft
  const usedPrefill = useRef<string>()
  useEffect(() => {
    if (!initialDraft || usedPrefill.current === initialDraft) return
    usedPrefill.current = initialDraft
    if (!composer.getState().text.trim()) composer.setText(initialDraft)
  }, [composer, initialDraft])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notifying, setNotifying] = useState(false)
  const [connectionOpen, setConnectionOpen] = useState(false)
  const connectionInfo = useRef<HTMLDivElement>(null)
  const sendMenu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (sendMenu.current && !sendMenu.current.contains(event.target as Node)) sendMenu.current.open = false
      if (connectionInfo.current && !connectionInfo.current.contains(event.target as Node)) setConnectionOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])
  const savedScroll = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const followedTail = useRef(true)
  useLayoutEffect(() => {
    if (visible && scrollRef.current) scrollRef.current.scrollTop = followedTail.current ? scrollRef.current.scrollHeight : savedScroll.current
  }, [visible])
  const pendingDeliveries = value?.messageDeliveries?.filter(delivery => delivery.consumption !== 'consumed') ?? []
  const latestRow = value?.rows.at(-1)
  const replyVisible = latestRow?.role === 'assistant' && latestRow.presentationKind !== 'reasoning' && latestRow.labelText?.en !== 'Reasoning summary' && Boolean(latestRow.text.trim())
    && (value?.activityEpoch === undefined || latestRow.activityEpoch === value.activityEpoch)
  const showThinking = work.status === 'running' && !replyVisible
  const state = ({ running: t('workRunning'), background: t('workBackground'), waiting: t('workWaiting'), completed: t('workCompleted'), interrupted: t('workInterrupted'), failed: t('workFailed'), unknown: t('workUnknown') } as Record<string, string>)[work.status] ?? t('unknown')
  const zh = locale.startsWith('zh')
  const connection = (<div ref={connectionInfo} className="companion-connection" data-open={connectionOpen || undefined}>
        <button type="button" aria-label={t('connectionInfo')} aria-expanded={connectionOpen} onClick={() => setConnectionOpen(open => !open)}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 9v5M10 6v1"/></svg></button>
        <div className="companion-connection-popover">
          <p>{hostLabel} · {thread ?? t('connecting')}</p>
          <p>{work.status === 'unknown' ? t('conversationStatusUnknown') : t('mainConversationStatus', { state })}</p>
          {value?.designSessionStartedAt && <p>{t('conversationSessionBoundary', { host: hostLabel })}</p>}
          <p>{t('conversationRecordedMessages', { host: hostLabel })}</p>
        </div>
      </div>)
  const activity = ['running', 'waiting', 'failed', 'interrupted'].includes(work.status) && <span role="status">{work.status==='running' && <span className="companion-spinner" aria-hidden="true"/>}{t('mainConversationStatus', { state })}</span>
  const submit = async () => {
    if (!thread || !draft.trim() || sending || composerDisabledReason) return
    setSending(true); setError('')
    try {
      await send(draft)
      if (!studio && composer.getState().text === draft) composer.setText('')
    }
    catch (error) { setError(String(error)) }
    finally { setSending(false) }
  }
  const feedback = <>
      {composerDisabledReason && (renderDisabledReason ? renderDisabledReason(composerDisabledReason) : <p role="status">{composerDisabledReason}</p>)}
      {error && (renderError ? renderError(error, 'send') : <p role="alert">{error}</p>)}
  </>
  return <ThreadPrimitive.Root asChild><section id="companion-conversation" className={studio ? 'companion-conversation ygd-studio-conversation' : 'companion-conversation'} data-conversation-boundary aria-label={t('conversationTitle', { host: hostLabel })} hidden={!visible}>
    {studio
      ? <StudioConversationHeader id="companion-conversation" visible={visible} zh={zh} toolbarTarget={studio.toolbarTarget} toggle={studio.toggle}>
          {connection}{activity}
        </StudioConversationHeader>
      : <header className="dsh-design-project-header">
          <div className="companion-conversation-heading">
            <div className="companion-conversation-title"><strong>{t('conversationTitle', { host: hostLabel })}</strong>{connection}</div>
            {activity}
          </div>
          <button type="button" className="companion-icon-button" aria-label={t('closeConversation')} title={t('collapseConversation')} onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5"/></svg>
          </button>
        </header>}
    {!value?.available && (value?.error && renderError ? renderError(value.error, 'history') : <p role="status" className="companion-conversation-hint">{value?.error ?? t('conversationReading')}</p>)}
    {value?.catchingUp && <p role="status" className="companion-conversation-hint companion-sync-status"><span className="companion-spinner" aria-hidden="true"/>{t('conversationCatchingUp')}</p>}
    <ThreadPrimitive.Viewport scrollToBottomOnRunStart={false} className={studio ? 'companion-conversation-history ygd-studio-conversation-log' : 'companion-conversation-history'} data-conversation-scroll ref={scrollRef} onScroll={event => {
      if (!visible || event.currentTarget.clientHeight === 0) return
      savedScroll.current = event.currentTarget.scrollTop
      followedTail.current = event.currentTarget.scrollHeight - savedScroll.current - event.currentTarget.clientHeight < 10
    }}>
      {studio?.kind && !entries.length && <StudioConversationWelcome kind={studio.kind} zh={zh} />}
      {!!value?.omitted && <p className="companion-conversation-hint">{t('conversationRecent', { count: value.rows.length, host: hostLabel })}</p>}
      {/* The runtime can retain earlier history; display this window by recorded ID. */}
      {entries.map((entry,index) => {
        const message = messagesById.get(historyId(entry))
        if (!message || (entry.kind === 'producer' && !visible)) return null
        const content = <MessageContent entry={entry} locale={locale} hostLabel={hostLabel} panels={panels} onOpenPanel={onOpenPanel} readExecutionLog={readExecutionLog} />
        return <MessageProvider key={historyId(entry)} message={message} index={index} isLast={index===entries.length-1}>
          {entry.kind === 'activity' ? <ConversationActivity disclosureIcon={<DisclosureIcon />} showSpinner={false} rows={entry.rows} active={work.activeId === entry.rows[0].id}
            terminal={['completed','failed','interrupted'].includes(work.status)} locale={locale.startsWith('zh')?'zh':'en'}>
            {content}
          </ConversationActivity> : content}
        </MessageProvider>
      })}
    </ThreadPrimitive.Viewport>
    {showThinking && <p className="companion-thinking" role="status"><span className="companion-spinner" aria-hidden="true"/>{t('conversationThinking')}</p>}
    {!studio && beforeComposer}
    {continuation}
    {!!pendingDeliveries.length && <section className="companion-message-deliveries" aria-label={t('messageDelivery')}>
      <strong>{t('messageDelivery')}</strong>
      <ul>{[...pendingDeliveries].reverse().map(delivery => <li key={delivery.id}>
        <p className="companion-delivery-text">{delivery.text}</p>
        <div className="companion-delivery-states" role="status">
          <span>{t('deliverySubmission')}{t(({
            sending: 'sending', queued: 'deliveryQueued', queued_for_resume: 'deliveryResumeQueued',
            hook_received: 'deliveryHookReceived', user_input_accepted: 'deliveryHostAccepted',
            submitted_unverified: 'deliverySubmitted', not_submitted: 'deliveryNotSubmitted',
            unavailable: 'deliveryUnavailable', denied: 'deliveryDenied', expired: 'deliveryExpired',
            busy: 'deliveryNotSubmitted', held: 'deliveryHeld',
          } as Record<string, CompanionChromeKey>)[delivery.submission] ?? 'deliveryUnknown')}</span>
          <span>{t('deliveryConsumption')}{t(delivery.consumption === 'pending' ? 'deliveryWaiting' : 'deliveryUnconfirmed')}</span>
        </div>
      </li>)}</ul>
    </section>}
    {studio
      ? <StudioConversationComposer zh={zh} value={draft} onChange={studio.onChange}
          send={submit} canSend={!!thread && !sending && !!draft.trim() && !composerDisabledReason}
          sendLabel={sending ? t('sending') : t('sendToHost', { host: hostLabel })}>
          {beforeComposer}{feedback}
        </StudioConversationComposer>
      : <form data-composer-card onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="companion-input-shell">
      <ComposerPrimitive.Input submitMode="none" cancelOnEscape={false} addAttachmentOnPaste={false}
        unstable_focusOnRunStart={false} unstable_focusOnThreadSwitched={false} unstable_focusOnScrollToBottom={false}
        aria-label={t('messageCurrentHost', { host: hostLabel })} minRows={2} maxRows={7} placeholder={t('messagePlaceholder', { host: hostLabel })}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          event.preventDefault()
          if (!sending && thread && draft.trim() && !composerDisabledReason) event.currentTarget.form?.requestSubmit()
        }} />
      <div className="companion-composer-actions">
        <div className="companion-send-group">
          <button type="submit" disabled={!thread || sending || !draft.trim() || !!composerDisabledReason}>{sending ? t('sending') : t('sendToHost', { host: hostLabel })}</button>
          <details ref={sendMenu} className="companion-send-menu" onKeyDown={event => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }
          }}>
            <summary aria-label={t('moreSendOptions')} title={t('moreSendOptions')}>
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
            </summary>
            <div className="companion-send-options">
              <button type="button" className="companion-notify" disabled={!thread || notifying} onClick={async () => {
                if (sendMenu.current) sendMenu.current.open = false
                setNotifying(true)
                try { await send(t('readAndContinuePrompt')) }
                catch (error) { setError(String(error)) }
                finally { setNotifying(false) }
              }}>{notifying ? t('notifying') : t('readAndContinue')}</button>
            </div>
          </details>
        </div>
      </div>
      </div>
      {feedback}
    </form>}
  </section></ThreadPrimitive.Root>
}
