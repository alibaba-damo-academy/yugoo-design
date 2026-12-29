import { type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'

/** The editor stays mounted. Only the toolbar action lives outside its hidden pane. */
export function StudioConversationHeader({ toolbarTarget, id, visible, toggle, zh, children }: {
  toolbarTarget?: HTMLElement | null
  id: string
  visible: boolean
  toggle: () => void
  zh: boolean
  children?: ReactNode
}) {
  const label = visible ? (zh ? '收起对话' : 'Collapse conversation') : (zh ? '展开对话' : 'Expand conversation')
  return <header className="ygd-studio-conversation-header">
    {toolbarTarget && createPortal(
      <button type="button" className="ygd-studio-btn-link ygd-studio-conversation-toggle" title={label}
        aria-expanded={visible} aria-controls={id} onClick={toggle}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 14a3 3 0 0 1-3 3H9l-5 4V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3z" />
        </svg>
        {zh ? 'AI 对话' : 'AI Chat'}
      </button>, toolbarTarget)}
    <div className="ygd-studio-conversation-heading"><h2>{zh ? '对话' : 'Conversation'}</h2>{children}</div>
    <p>{zh ? '表达修改诉求，对照右侧内容逐步完善。' : 'Describe your intent and review the result alongside it.'}</p>
  </header>
}

export function StudioConversationWelcome({ kind, zh }: { kind?: 'kit' | 'bundle'; zh: boolean }) {
  const t = (en: string, cn: string) => zh ? cn : en
  return <div className="ygd-studio-conversation-welcome"><strong>{kind === 'kit'
    ? t('What would make this Kit work better for you?', '你希望怎样调整这个设计套件？')
    : t('What would make this Bundle work better for you?', '你希望怎样调整这个技能包？')}</strong><p>{kind === 'kit'
    ? t('Describe its purpose, design method or Bundle selection. Changes will be proposed for review before saving.', '可以描述套件用途、设计方法或技能包选择。修改会先供你审阅，确认后再保存。')
    : t('Describe its method, fields or Panel. Changes will be proposed for review before saving.', '可以描述设计方法、字段或面板的调整。修改会先供你审阅，确认后再保存。')}</p></div>
}

export function StudioConversationComposer({ zh, inputRef, value, onChange, canSend, send, sendLabel, stop, busy, children }: {
  zh: boolean
  inputRef?: Ref<HTMLTextAreaElement>
  value: string
  onChange: (text: string) => void
  canSend: boolean
  send: () => void
  sendLabel?: string
  stop?: () => void
  busy?: boolean
  children?: ReactNode
}) {
  return <form className="ygd-studio-conversation-composer" onSubmit={event => { event.preventDefault(); if (canSend) send() }}>
    {children}
    <textarea ref={inputRef} className="ygd-studio-text-input ygd-studio-textarea" rows={3} value={value}
      aria-label={zh ? '你希望修改什么？' : 'What would you like to change?'}
      placeholder={zh ? '描述希望如何修改…' : 'Describe a change…'} onChange={event => onChange(event.target.value)}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          event.preventDefault()
          if (canSend) send()
        }
      }} />
    <div className="ygd-studio-conversation-send"><span className="ygd-studio-conversation-note">{zh ? 'Ctrl / ⌘ + Enter 发送' : 'Ctrl / ⌘ + Enter to send'}</span>{stop
      ? <button type="button" className="ygd-studio-btn-primary" disabled={busy} onClick={stop}>{zh ? '停止' : 'Stop'}</button>
      : <button type="submit" className="ygd-studio-btn-primary" disabled={!canSend}>{sendLabel ?? (zh ? '发送' : 'Send')}</button>}</div>
  </form>
}
