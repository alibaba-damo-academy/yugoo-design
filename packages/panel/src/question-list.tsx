import { PanelTextarea } from './panel-textarea.tsx'
import { useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { PanelDisclosureIcon, PanelEditableTitle, PanelRecordHeader, PanelRecordId, PanelWorkspace, PanelWorkspaceNavigation, type PanelWorkspaceNavItem } from './panel-workspace.tsx'
import type { NavigationPlacement } from './navigation-reorder.tsx'
import { QuestionAttachments, type StandardQuestionAttachment } from './question-attachments.tsx'
import type { SidebarIcon } from './dsl.ts'
import { sidebarIcon } from './sidebar-icon.tsx'
import { panelText, usePanelI18n } from './panel-i18n.tsx'
import { PanelSelect } from './panel-select.tsx'

export type StandardQuestionKind = 'text' | 'single' | 'multiple'

export interface StandardQuestionChoice {
  value: string
  label: string
  recommended?: boolean
}

/** Provider-neutral question shape shared by declarative and native panels. */
export interface StandardQuestionItem {
  id: string
  prompt: string
  note?: string
  kind: StandardQuestionKind
  choices?: readonly StandardQuestionChoice[]
  /** Fixed configuration recommendations use the native floating badge. */
  recommendationVariant?: 'inline' | 'fixed-badge'
  answer: string | readonly string[]
  detail?: string
  answered?: boolean
  round?: number
  rejected?: boolean
  attachments?: readonly StandardQuestionAttachment[]
}

export interface StandardQuestionLabels {
  answerPlaceholder: string
  detail: string
  edit: string
  unanswered: string
  recommended: string
}

const DEFAULT_LABELS: StandardQuestionLabels = {
  answerPlaceholder: '填写你的回答，也可以说明暂不确定的部分',
  detail: '补充说明',
  edit: '编辑',
  unanswered: '未回答',
  recommended: '推荐',
}

export interface StandardQuestionListProps {
  questions: readonly StandardQuestionItem[]
  /** Explicitly display saved business IDs; never derive a number from position. */
  showIds?: boolean
  /** Fixed semantic questions retain their existing labels without exposing keys. */
  idExcludedQuestionIds?: readonly string[]
  cardGroups?: readonly { id: string; title: string; questionIds: readonly string[];
    presentation?: { alwaysExpanded?: boolean; showDetail?: boolean; showAttachments?: boolean }
  }[]
  editable?: boolean
  disabled?: boolean
  collapseAnswered?: boolean
  collapseToken?: unknown
  emptyText?: string
  labels?: Partial<StandardQuestionLabels>
  className?: string
  onAnswerChange?: (id: string, answer: string | readonly string[]) => void
  /** Trusted adapters map this to their existing canonical kind field. */
  onKindChange?: (id: string, kind: 'multiple') => void
  allowChoiceActions?: boolean
  choiceActionExcludedIds?: readonly string[]
  onDetailChange?: (id: string, detail: string) => void
  onRejectedChange?: (id: string, rejected: boolean) => void
  protectedQuestionIds?: readonly string[]
  onAttachmentsChange?: (id: string, attachments: readonly StandardQuestionAttachment[]) => void
  onUploadFiles?: (id: string, files: readonly File[]) => Promise<void>
  resolveAttachmentPreview?: (attachment: StandardQuestionAttachment) => Promise<string | undefined>
  renderActions?: (question: StandardQuestionItem, editing: boolean) => ReactNode
  renderAccessory?: (question: StandardQuestionItem, editing: boolean) => ReactNode
}

function answerValues(answer: StandardQuestionItem['answer']): readonly string[] {
  if (Array.isArray(answer)) return answer.map(String).filter(Boolean)
  return String(answer ?? '').split(',').map(value => value.trim()).filter(Boolean)
}

export function standardQuestionAnswered(question: StandardQuestionItem): boolean {
  if (question.answered !== undefined) return question.answered
  if (question.kind === 'text') {
    return typeof question.answer === 'string'
      ? question.answer.trim() !== ''
      : question.answer.some(value => String(value).trim() !== '')
  }
  return answerValues(question.answer).length > 0
}

export function standardQuestionSummary(question: StandardQuestionItem, locale = 'zh-CN'): string {
  if (question.kind === 'text') {
    return typeof question.answer === 'string' ? question.answer : question.answer.join(', ')
  }
  const values = answerValues(question.answer)
  const labels = new Map((question.choices ?? []).map(choice => [choice.value, choice.label]))
  return values.map(value => labels.get(value) ?? value).join(locale.toLowerCase().startsWith('zh') ? '、' : ', ')
}

function QuestionActionIcon({ action }: { action: 'edit' | 'skip' | 'restore' | 'multiple' }): ReactElement {
  return <svg viewBox='0 0 20 20' aria-hidden='true' focusable='false'>
    {action === 'edit'
      ? <path d='m12 4 4 4M4 12l9-9 4 4-9 9-5 1z' />
      : action === 'multiple'
        ? <path d='M3 4h3v3H3zM3 12h3v3H3zM9 5h8M9 13h8' />
      : action === 'restore'
        ? <path d='M4 4v5h5M4 9a6 6 0 1 1 1 6' />
        : <path d='m5 5 10 10M15 5 5 15' />}
  </svg>
}

function QuestionDetail(props: { label: string; value: string; disabled: boolean; showLabel?: boolean; onChange: (value: string) => void }): ReactElement {
  return <label className='dsh-standard-question-detail-label'>
    <span className={props.showLabel ? 'dsh-design-field-label' : 'dsh-question-visually-hidden'}>{props.label}</span>
    <PanelTextarea placeholder={props.label} className='dsh-standard-question-detail' data-testid='standard-question-detail'
      rows={3} value={props.value} disabled={props.disabled}
      onChange={event => { if (!props.disabled) props.onChange(event.target.value) }} />
  </label>
}

function StandardQuestionCard(props: {
  question: StandardQuestionItem
  recordId?: string
  embedded?: boolean
  presentation?: NonNullable<StandardQuestionListProps['cardGroups']>[number]['presentation']
  editable: boolean
  disabled: boolean
  collapseAnswered: boolean
  collapseToken?: unknown
  labels: StandardQuestionLabels
  onAnswerChange?: StandardQuestionListProps['onAnswerChange']
  onKindChange?: StandardQuestionListProps['onKindChange']
  allowChoiceActions: boolean
  onDetailChange?: StandardQuestionListProps['onDetailChange']
  onRejectedChange?: StandardQuestionListProps['onRejectedChange']
  onAttachmentsChange?: StandardQuestionListProps['onAttachmentsChange']
  onUploadFiles?: StandardQuestionListProps['onUploadFiles']
  resolveAttachmentPreview?: StandardQuestionListProps['resolveAttachmentPreview']
  renderActions?: StandardQuestionListProps['renderActions']
  renderAccessory?: StandardQuestionListProps['renderAccessory']
}): ReactElement {
  const { t, locale } = usePanelI18n()
  const answered = standardQuestionAnswered(props.question)
  const bodyId = useId()
  const [bodyVisible, setBodyVisible] = useState(true)
  const [editing, setEditing] = useState(() => props.editable && (!props.collapseAnswered || !answered))
  const previousCollapseToken = useRef(props.collapseToken)
  useEffect(() => {
    if (!props.editable || props.disabled || props.question.rejected) setEditing(false)
    else if (!props.collapseAnswered || !answered) setEditing(true)
  }, [props.disabled, props.editable, props.question.rejected, props.collapseAnswered, answered])
  useEffect(() => {
    if (previousCollapseToken.current === props.collapseToken) return
    previousCollapseToken.current = props.collapseToken
    if (props.collapseAnswered && answered) setEditing(false)
  }, [answered, props.collapseAnswered, props.collapseToken])

  const compact = props.embedded && props.presentation?.alwaysExpanded === true
  const showEditor = props.presentation?.alwaysExpanded === true || editing
  const canEdit = props.editable && !props.disabled && !props.question.rejected
  const canManageRejection = props.editable && !props.disabled
  const showDetail = props.presentation?.showDetail !== false
  const showAttachments = props.presentation?.showAttachments !== false
  const selected = useMemo(() => answerValues(props.question.answer), [props.question.answer])
  const summary = standardQuestionSummary(props.question, locale)
  const hasSummary = summary.trim() !== ''
  const choices = props.question.choices ?? []
  const canUseChoiceActions = props.allowChoiceActions && canEdit && showEditor
  const allSelected = choices.length > 0 && choices.every(choice => selected.includes(choice.value))
  const answerControl = props.question.kind === 'text'
    ? (
      <PanelTextarea
        id={compact ? `${bodyId}-answer` : undefined}
        className='dsh-standard-question-text'
        aria-label={props.question.prompt}
        placeholder={props.labels.answerPlaceholder}
        value={typeof props.question.answer === 'string' ? props.question.answer : selected.join(', ')}
        disabled={!canEdit}
        onChange={(event) => { if (canEdit) props.onAnswerChange?.(props.question.id, event.target.value) }}
      />
    )
    : compact && props.question.kind === 'single' ? (
      <PanelSelect id={`${bodyId}-answer`} aria-labelledby={bodyId}
        value={selected[0] ?? ''}
        placeholder={t('notSureYet')}
        options={choices.map(choice => ({
          value: choice.value, label: choice.recommended ? `${choice.label} (${props.labels.recommended})` : choice.label,
        }))}
        disabled={!canEdit}
        onValueChange={value => { if (canEdit) props.onAnswerChange?.(props.question.id, value) }} />
    ) : (
      <div className='dsh-standard-question-options' role={compact ? 'group' : undefined} aria-labelledby={compact ? bodyId : undefined}>
        {choices.map(choice => {
          const checked = selected.includes(choice.value)
          return (
            <label key={choice.value} className={`dsh-standard-question-option${checked ? ' is-selected' : ''}${!canEdit ? ' is-disabled' : ''}`}>
              <input
                type={props.question.kind === 'single' ? 'radio' : 'checkbox'}
                name={props.question.kind === 'single' ? `dsh-question-${props.question.id}` : undefined}
                checked={checked}
                disabled={!canEdit}
                onChange={() => {
                  if (!canEdit) return
                  if (props.question.kind === 'single') {
                    props.onAnswerChange?.(props.question.id, choice.value)
                    return
                  }
                  props.onAnswerChange?.(
                    props.question.id,
                    checked ? selected.filter(value => value !== choice.value) : [...selected, choice.value],
                  )
                }}
              />
              <span>{choice.label}</span>
              {choice.recommended === true
                ? <span className={`dsh-standard-question-recommended${props.question.recommendationVariant === 'fixed-badge' ? ' is-fixed' : ''}`}>{props.labels.recommended}</span>
                : null}
            </label>
          )
        })}
      </div>
    )

  const supplement = props.question.kind === 'text' ? answerControl : showDetail ? (
    <QuestionDetail showLabel={compact} label={props.labels.detail} value={props.question.detail ?? ''} disabled={!canEdit}
      onChange={value => props.onDetailChange?.(props.question.id, value)} />
  ) : null

  const actions = (
    <div className='dsh-standard-question-actions dsh-panel-record-actions'>
      {props.editable && !showEditor && !props.question.rejected
        ? <button type='button' data-testid='standard-question-edit' disabled={props.disabled} onClick={() => { if (canEdit) { setEditing(true); setBodyVisible(true) } }}><QuestionActionIcon action='edit' /><span>{props.labels.edit}</span></button>
        : null}
      {props.renderActions?.(props.question, editing && canEdit)}
      {canUseChoiceActions && props.question.kind === 'single' && props.onKindChange
        ? <button type='button' data-testid='standard-question-to-multiple' onClick={() => {
            if (canUseChoiceActions && props.question.kind === 'single') props.onKindChange?.(props.question.id, 'multiple')
          }}><QuestionActionIcon action='multiple' /><span>{t('switchMultiple')}</span></button>
        : null}
      {canUseChoiceActions && props.question.kind === 'multiple' && choices.length > 0 && props.onAnswerChange
        ? <button type='button' data-testid='standard-question-select-all' onClick={() => {
            if (canUseChoiceActions && props.question.kind === 'multiple') props.onAnswerChange?.(props.question.id, allSelected ? [] : choices.map(choice => choice.value))
          }}>{t(allSelected ? 'deselectAll' : 'selectAll')}</button>
        : null}
      {props.editable && props.onRejectedChange
        ? <button type='button' disabled={!canManageRejection} onClick={() => { if (canManageRejection) props.onRejectedChange?.(props.question.id, !props.question.rejected) }}><QuestionActionIcon action={props.question.rejected ? 'restore' : 'skip'} /><span>{t(props.question.rejected ? 'restoreQuestion' : 'skipQuestion')}</span></button>
        : null}
      {props.question.rejected === true ? <span className='dsh-standard-question-rejected'>{t('skipped')}</span> : null}
    </div>
  )
  const editor = (
    <div className='dsh-standard-question-editor'>
      <div className={props.question.kind === 'text' ? 'dsh-standard-question-answer-shell' : undefined}>
        {props.question.kind !== 'text' ? answerControl : null}
        {showAttachments ? <QuestionAttachments
          attachments={props.question.attachments ?? []}
          editable={canEdit}
          disabled={!canEdit}
          resolvePreview={props.resolveAttachmentPreview}
          onUploadFiles={props.onUploadFiles ? files => canEdit ? props.onUploadFiles?.(props.question.id, files) ?? Promise.resolve() : Promise.resolve() : undefined}
          onChange={props.onAttachmentsChange ? attachments => { if (canEdit) props.onAttachmentsChange?.(props.question.id, attachments) } : undefined}
        >{supplement}</QuestionAttachments> : supplement}
      </div>
      {props.renderAccessory?.(props.question, editing && canEdit)}
    </div>
  )
  if (compact) return (
    <div className={`dsh-standard-question-field${canEdit ? ' is-editing' : ''}`} data-question-id={props.question.id}
      data-question-kind={props.question.kind} data-answered={answered ? 'true' : 'false'}>
      <div className='dsh-standard-question-field-heading'>
        <label id={bodyId} className={props.recordId ? 'dsh-design-record-header-label' : undefined} htmlFor={props.question.kind === 'multiple' ? undefined : `${bodyId}-answer`}>
          {props.recordId ? <><PanelRecordId value={props.recordId} /><span>{props.question.prompt}</span></> : props.question.prompt}
        </label>
        {actions}
      </div>
      {props.question.note ? <p className='dsh-standard-question-field-note'>{props.question.note}</p> : null}
      {editor}
    </div>
  )

  return (
    <details className={`dsh-panel-content-group dsh-standard-question-card dsh-panel-record-action-context${showEditor && canEdit ? ' is-editing' : ''}${props.embedded ? ' is-embedded' : ''}`} data-question-id={props.question.id} data-answered={answered ? 'true' : 'false'}
      open={bodyVisible} onToggle={event => { if (event.target === event.currentTarget) setBodyVisible(event.currentTarget.open) }}>
      <summary className='dsh-standard-question-header dsh-panel-disclosure dsh-standard-question-toggle'
        aria-expanded={bodyVisible} aria-controls={bodyId}>
        <div className='dsh-standard-question-heading'>
          <h3 className={props.recordId ? 'dsh-design-record-header-label' : undefined}><PanelRecordId value={props.recordId} /><span className='dsh-panel-disclosure-label'>{props.question.prompt}</span></h3>
          {props.question.note ? <p>{props.question.note}</p> : null}
        </div>
        {actions}
        <PanelDisclosureIcon expanded={false} />
      </summary>
      <div id={bodyId} className='dsh-standard-question-body' hidden={!bodyVisible}>
      {showEditor
        ? editor
        : (
          <div className='dsh-standard-question-result'>
            {showAttachments ? <QuestionAttachments
              attachments={props.question.attachments ?? []}
              editable={false}
              resolvePreview={props.resolveAttachmentPreview}
            /> : null}
            {props.renderAccessory?.(props.question, false)}
            {hasSummary
              ? props.question.kind === 'text'
                ? <div className='dsh-panel-reading-item dsh-standard-question-answer'>{summary}</div>
                : <ul className='dsh-panel-reading-list'>{selected.map((value, index) =>
                    <li key={`${index}:${value}`} className='dsh-panel-reading-item dsh-standard-question-answer'>{choices.find(choice => choice.value === value)?.label ?? value}</li>,
                  )}</ul>
              : !answered
                ? <div className='dsh-standard-question-answer is-empty'>{props.labels.unanswered}</div>
                : null}
            {props.question.kind !== 'text' && showDetail && props.question.detail?.trim()
              ? <p><span>{props.labels.detail}</span>{props.question.detail}</p>
              : null}
          </div>
        )}
      </div>
    </details>
  )
}

/**
 * Standard controlled question-list interaction. Product Bundles adapt their
 * canonical state into this model; rounds, attachments and rejection remain
 * optional provider extensions rather than requirements of the base widget.
 */
export function StandardQuestionList(props: StandardQuestionListProps): ReactElement {
  const { t } = usePanelI18n()
  const labels = { ...Object.fromEntries(Object.keys(DEFAULT_LABELS).map(key => [key, t(key as keyof StandardQuestionLabels)])) as unknown as StandardQuestionLabels, ...props.labels }
  const editable = props.editable === true
  const indices = new Map(props.questions.map((question, index) => [question.id, index]))
  const grouped = new Map<number, NonNullable<StandardQuestionListProps['cardGroups']>[number]>()
  const consumed = new Set<number>()
  const claimed = new Set<string>()
  const groupIds = new Set<string>()
  let invalid = false
  for (const group of props.cardGroups ?? []) {
    const positions = group.questionIds.map(id => indices.get(id))
    if (positions.every(index => index === undefined)) continue
    const first = positions[0]
    if (!group.id.trim() || !group.title.trim() || groupIds.has(group.id) || group.questionIds.length === 0
      || new Set(group.questionIds).size !== group.questionIds.length
      || group.questionIds.some(id => claimed.has(id))
      || first === undefined || positions.some((index, offset) => index !== first + offset)) {
      invalid = true
      continue
    }
    groupIds.add(group.id)
    group.questionIds.forEach(id => claimed.add(id))
    grouped.set(first, group)
    positions.slice(1).forEach(index => consumed.add(index!))
  }
  const renderCard = (question: StandardQuestionItem, embedded = false, presentation?: NonNullable<StandardQuestionListProps['cardGroups']>[number]['presentation']) => (
    <StandardQuestionCard
      key={question.id}
      embedded={embedded}
      presentation={presentation}
      question={question}
      recordId={props.showIds === true && !props.idExcludedQuestionIds?.includes(question.id) ? question.id : undefined}
      editable={editable}
      disabled={props.disabled === true}
      collapseAnswered={props.collapseAnswered !== false}
      collapseToken={props.collapseToken}
      labels={labels}
      onAnswerChange={props.onAnswerChange}
      onKindChange={props.onKindChange}
      allowChoiceActions={props.allowChoiceActions === true && !props.choiceActionExcludedIds?.includes(question.id)}
      onDetailChange={props.onDetailChange}
      onRejectedChange={props.protectedQuestionIds?.includes(question.id) ? undefined : props.onRejectedChange}
      onAttachmentsChange={props.onAttachmentsChange}
      onUploadFiles={props.onUploadFiles}
      resolveAttachmentPreview={props.resolveAttachmentPreview}
      renderActions={props.renderActions}
      renderAccessory={props.renderAccessory}
    />
  )
  return (
    <div className={`dsh-standard-question-list${props.className ? ` ${props.className}` : ''}`}>
      {invalid ? <p role='alert'>{t('invalidQuestionCardGroup')}</p> : null}
      {props.questions.length === 0 ? <p className='dsh-standard-question-empty'>{props.emptyText ?? t('noQuestions')}</p> : null}
      {props.questions.map((question, index) => {
        if (consumed.has(index)) return null
        const group = grouped.get(index)
        return group
          ? <section key={question.id} className={`dsh-standard-question-card-group${group.presentation?.alwaysExpanded ? ' dsh-panel-content-group is-compact' : ''}`} data-question-card-group={group.id}>
              <h3 className='dsh-standard-question-card-group-title'>{group.title}</h3>
              {group.presentation?.alwaysExpanded
                ? <div className='dsh-standard-question-group-fields'>{props.questions.slice(index, index + group.questionIds.length).map(item => renderCard(item, true, group.presentation))}</div>
                : props.questions.slice(index, index + group.questionIds.length).map(item => renderCard(item, true, group.presentation))}
            </section>
          : renderCard(question)
      })}
    </div>
  )
}

export interface StandardQuestionGroup {
  id: string
  /** Canonical metadata key; independent of display position and round caption. */
  roundKey?: string
  label: string
  title?: string
  /** Independent round context; absence preserves the authored legacy title projection. */
  description?: string
  current?: boolean
  questionIds: readonly string[]
}

export interface StandardQuestionWorkspaceProps extends Omit<StandardQuestionListProps, 'questions'> {
  questions: readonly StandardQuestionItem[]
  groups?: readonly StandardQuestionGroup[]
  /** Explicit context keyed by numeric round strings; empty means no authored context. */
  rounds?: Readonly<Record<string, { title: string; description: string }>>
  roundOrder?: readonly string[]
  roundParents?: Readonly<Record<string, string>>
  roundTitleLabel?: string
  roundTitleRequired?: boolean
  isRoundTitleEditable?: (roundKey: string) => boolean
  onRoundTitleChange?: (roundKey: string, title: string) => void
  onRoundMove?: (roundKey: string, targetKey: string, placement: NavigationPlacement) => void
  title?: string
  description?: string
  firstRoundIds?: readonly string[]
  historyReadonly?: boolean
  numberedRounds?: boolean
  sidebarIcon?: SidebarIcon
}

/** Display only: keep the complete authored introduction in canonical data. */
function questionRoundCopy(introduction?: string): { title?: string; description?: string } {
  const text = introduction?.trim()
  if (!text) return {}
  // Accept either colon; a pre-existing first-line title remains a boundary.
  const boundary = /[:：]|\r?\n/.exec(text)
  if (!boundary || boundary.index === 0) return { title: text }
  return {
    title: text.slice(0, boundary.index).trim(),
    description: text.slice(boundary.index + boundary[0].length).trim() || undefined,
  }
}

export function inferredQuestionGroups(questions: readonly StandardQuestionItem[], firstRoundIds: readonly string[] = [], numberedRounds = false, locale = 'zh-CN', context?: StandardQuestionWorkspaceProps['rounds']): readonly StandardQuestionGroup[] {
  const rounds = new Map<number, string[]>()
  const fixed: string[] = []
  for (const question of questions) {
    if (firstRoundIds.includes(question.id)) { fixed.push(question.id); continue }
    const round = Number.isFinite(question.round) ? Math.max(0, Math.trunc(Number(question.round))) : 0
    const ids = rounds.get(round) ?? []
    ids.push(question.id)
    rounds.set(round, ids)
  }
  if (fixed.length > 0) {
    const first = rounds.size === 0 ? 0 : Math.min(...rounds.keys())
    rounds.set(first, [...(rounds.get(first) ?? []), ...fixed])
  }
  const ordered = [...rounds.entries()].sort((a, b) => b[0] - a[0])
  return ordered.map(([round, questionIds], index) => ({
    id: `round-${round}`,
    roundKey: String(round),
    label: numberedRounds ? panelText('round', locale, { number: ordered.length - index }) : ordered.length === 1 ? panelText('currentQuestions', locale) : round > 0 ? panelText('round', locale, { number: round }) : panelText('baseQuestions', locale),
    title: context !== undefined ? context[String(round)]?.title : numberedRounds ? questions.find(question => question.id === questionIds[0])?.prompt : undefined,
    description: context !== undefined ? context[String(round)]?.description : undefined,
    current: index === 0,
    questionIds,
  }))
}

/** Full question workspace: reusable navigation, round context, cards and attachments. */
export function StandardQuestionWorkspace(props: StandardQuestionWorkspaceProps): ReactElement {
  const { t, locale } = usePanelI18n()
  const chronological = props.groups ?? inferredQuestionGroups(props.questions, props.firstRoundIds, props.numberedRounds, locale, props.rounds)
  // Only real question groups exist here. Metadata alone never creates a round.
  // Omitted newly published groups remain reachable after the saved order.
  const byKey = new Map(chronological.filter(group => group.roundKey !== undefined).map(group => [group.roundKey!, group]))
  const orderedKeys = [...new Set(props.roundOrder ?? [])]
  const groups = props.roundOrder === undefined ? chronological : [
    ...orderedKeys.flatMap(key => byKey.get(key) ?? []),
    ...chronological.filter(group => group.roundKey === undefined || !orderedKeys.includes(group.roundKey)),
  ]
  const latest = chronological.find(group => group.current)?.id ?? chronological[0]?.id ?? ''
  const [selected, setSelected] = useState(latest)
  const previousLatest = useRef(latest)
  useEffect(() => {
    if (previousLatest.current !== latest) {
      previousLatest.current = latest
      setSelected(latest)
      return
    }
    if (groups.some(group => group.id === selected)) return
    setSelected(groups[0]?.id ?? '')
  }, [groups, selected, latest])
  const group = groups.find(candidate => candidate.id === selected) ?? groups[0]
  const questionMap = new Map(props.questions.map(question => [question.id, question]))
  const visible = group?.questionIds.flatMap(id => questionMap.get(id) ?? []) ?? []
  const invalidRoundGroups = new Set((props.cardGroups ?? []).filter(cardGroup =>
    cardGroup.questionIds.some(id => visible.some(question => question.id === id))
      && groups.filter(round => cardGroup.questionIds.some(id => questionMap.has(id) && round.questionIds.includes(id))).length > 1,
  ))
  const cardGroups = props.cardGroups?.filter(cardGroup => !invalidRoundGroups.has(cardGroup))
  const copyOf = (candidate?: StandardQuestionGroup) => candidate?.description !== undefined
    ? { title: candidate.title?.trim() || undefined, description: candidate.description.trim() || undefined }
    : questionRoundCopy(candidate?.title)
  const roundCopy = copyOf(group)
  const navItems: PanelWorkspaceNavItem[] = groups.map(candidate => {
    const title = copyOf(candidate).title
    // An authored title can describe a persistent topic, not an interview round.
    // Preserve the round caption only when numbering is requested or no
    // separate authored context was supplied (the existing legacy grouping).
    const showRoundCaption = props.numberedRounds || props.rounds === undefined
    const parent = candidate.roundKey === undefined ? undefined : props.roundParents?.[candidate.roundKey]
    return { id: candidate.roundKey ?? candidate.id, label: title ?? candidate.label, eyebrow: title && showRoundCaption ? candidate.label : undefined,
      parentId: parent || undefined }
  })
  return (
    <PanelWorkspace
      guidance={props.description}
      className='dsh-question-workspace'
      autoSaveId='question-workspace'
      sidebar={<PanelWorkspaceNavigation icon={sidebarIcon(props.sidebarIcon)} title={props.title ?? t('questions')} items={navItems} selectedId={group?.roundKey ?? group?.id ?? ''}
        onSelect={id => { const found = groups.find(value => (value.roundKey ?? value.id) === id); if (found) setSelected(found.id) }}
        onMove={props.editable && props.onRoundMove ? (id, target, placement) => {
          const from = groups.find(value => (value.roundKey ?? value.id) === id)?.roundKey
          const to = groups.find(value => (value.roundKey ?? value.id) === target)?.roundKey
          if (from !== undefined && to !== undefined) props.onRoundMove?.(from, to, placement)
        } : undefined} />}
    >
      <div className='dsh-panel-workspace-content dsh-question-workspace-content'>
        <PanelRecordHeader placement='workspace' context={roundCopy.description}>
          <div className='dsh-panel-header-title-group'>
            <h2 className='dsh-panel-header-heading'>{props.editable && props.onRoundTitleChange && group?.roundKey !== undefined
              && props.isRoundTitleEditable?.(group.roundKey) !== false
              ? <PanelEditableTitle aria-label={props.roundTitleLabel ?? t('editTitle')}
                aria-required={props.roundTitleRequired || undefined}
                value={props.rounds?.[group.roundKey]?.title ?? ''} placeholder={roundCopy.title ?? group.label}
                onChange={event => props.onRoundTitleChange?.(group.roundKey!, event.currentTarget.value)} />
              : roundCopy.title ?? group?.label ?? props.title ?? t('questions')}</h2>
            <span className='dsh-panel-header-meta'>{visible.filter(standardQuestionAnswered).length}/{visible.length} {t('answered')}</span>
          </div>
        </PanelRecordHeader>
        {invalidRoundGroups.size > 0 ? <p role='alert'>{t('invalidQuestionCardGroup')}</p> : null}
        <StandardQuestionList {...props} cardGroups={cardGroups} questions={visible} idExcludedQuestionIds={[...(props.idExcludedQuestionIds ?? []), ...(props.firstRoundIds ?? [])]} choiceActionExcludedIds={[...(props.choiceActionExcludedIds ?? []), ...(props.firstRoundIds ?? [])]} editable={props.editable && (!props.historyReadonly || group?.id === latest)} />
      </div>
    </PanelWorkspace>
  )
}
