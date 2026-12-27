/** Presentation of exact native question payloads; never infer questions from prose. */
export function nativeQuestions(value) {
  value = payload(value)
  if (!Array.isArray(value?.questions)) return []
  return value.questions.slice(0, 6).flatMap((q, i) => {
    if (typeof q?.question !== 'string' || !q.question.trim()) return []
    return [{ id: typeof q.id === 'string' ? q.id : String(i),
      question: q.question.slice(0, 4000),
      options: (Array.isArray(q.options) ? q.options : []).slice(0, 12).flatMap(o =>
        typeof o?.label === 'string' ? [{ label: o.label.slice(0, 500),
          description: typeof o.description === 'string' ? o.description.slice(0, 2000) : '' }] : []) }]
  })
}

// Private observation, never a confirmation or a browser-facing answer field.
export const selectedQuestionOption = Symbol('selectedQuestionOption')

function payload(value) {
  if (typeof value !== 'string') return value
  if (value.length > 65536) return
  try { return JSON.parse(value) } catch { return undefined }
}

const single = values => Array.isArray(values) && values.length === 1 ? values[0] : undefined
const exactText = (value, max) => typeof value === 'string' && value.length <= max && value.trim() !== ''

// Use the original inputs. Presentation can truncate labels, drop malformed
// questions and manufacture an index for a missing id.
export function singleChoiceQuestion(input) {
  const q = single(payload(input)?.questions)
  if (!exactText(q?.question, 4000) || (q.multiSelect !== undefined && q.multiSelect !== false)
    || q.multi_select !== undefined || (q.id !== undefined && !exactText(q.id, 500))
    || (q.header !== undefined && !exactText(q.header, 500))
    || !Array.isArray(q.options) || !q.options.length || q.options.length > 12) return
  const labels = q.options.map(o => o?.label)
  if (!labels.every(label => exactText(label, 500)) || new Set(labels).size !== labels.length) return
  const descriptions = q.options.map(o => o.description)
  if (descriptions.some(d => d !== undefined && (typeof d !== 'string' || d.length > 2000))) return
  return { id:q.id, question:q.question, header:q.header, labels, descriptions, multiSelect:q.multiSelect }
}

export function sameChoiceQuestion(a, b) {
  return !!a && !!b && a.id === b.id && a.question === b.question && a.header === b.header
    && a.labels.length === b.labels.length && a.labels.every((label, i) =>
      label === b.labels[i] && a.descriptions[i] === b.descriptions[i])
}

function onlyAnswer(map, key) {
  if (map && typeof map === 'object' && !Array.isArray(map)
    && Object.hasOwn(map, key) && Object.keys(map).length === 1) return map[key]
}

export function qoderSelectedOption(question, result) {
  const echo = singleChoiceQuestion(result)
  if (!sameChoiceQuestion(question, echo) || echo.multiSelect !== false) return
  const answer = onlyAnswer(result.answers, question.question)
  return question.labels.find(label => label === answer)
}

export function codexSelectedOption(question, output) {
  if (!exactText(question?.id, 500)) return
  const answer = onlyAnswer(payload(output)?.answers, question.id)
  if (!answer || Object.keys(answer).length !== 1) return
  const value = single(answer.answers)
  return question.labels.find(label => label === value)
}

// A private symbol on a fresh snapshot is invisible to JSON, object spread
// and the browser projection. Rewinding the selected branch drops the signal.
export function withSelectedOption(row, label) {
  return label === undefined ? row : Object.defineProperty({ ...row }, selectedQuestionOption, { value:label })
}

const asyncName = name => ['request_user_input_async', 'functions.request_user_input_async'].includes(name)
export const asyncQuestionOrigin = Symbol('asyncQuestionOrigin')

// Desktop reports delivery first, then emits the user's actual reply twice:
// a user response envelope followed by its native UserMessage presentation.
// Observe only a single unambiguous choice. Never process a reply as a command.
export function createAsyncChoice(threadId) {
  let pending, turn
  const reset = () => { pending = undefined }
  return {
    reset(nextTurn) { reset(); turn = nextTurn },
    observe(p, epoch, isReused) {
      if (turn !== undefined && p?.turn_id !== undefined && p.turn_id !== turn) return reset()
      if (p?.type === 'function_call' && asyncName(p.name)) {
        reset()
        const question = single(payload(p.arguments)?.questions)
        const labels = question?.options
        if (exactText(p.call_id, 500) && !isReused() && !p.isMeta && exactText(question?.title, 4000)
            && [undefined,false].includes(question.multiSelect) && question.multi_select === undefined
            && [undefined,false].includes(p.is_error) && [undefined,'running','in_progress','completed'].includes(p.status)
            && (p.thread_id === undefined || p.thread_id === threadId)
            && Array.isArray(labels) && labels.length > 0 && labels.length <= 12
            && labels.every(l => exactText(l, 500)) && new Set(labels).size === labels.length)
          pending = { id:p.call_id, epoch, title:question.title, labels, origin:{} }
        return
      }
      if (!pending) return
      if (pending.epoch !== epoch || p?.thread_id !== undefined && p.thread_id !== threadId) return reset()
      if (p?.call_id === pending.id) {
        const receipt = payload(p.output)
        if (p.type !== 'function_call_output' || pending.accepted || ![undefined,false].includes(p.is_error)
            || ![undefined,'completed'].includes(p.status) || receipt?.accepted !== true || Object.keys(receipt).length !== 1) return reset()
        pending.accepted = true
      } else if (p?.type === 'message' && p.role === 'user') {
        const block = single(p.content)
        if (!exactText(p.id, 500) || p.isMeta || p.is_error || ![undefined,'completed'].includes(p.status) || pending.answered ||
            !pending.accepted || pending.reply || block?.type !== 'input_text' || !exactText(block.text, 65536)) return reset()
        const text = block.text.trim()
        const body = /^<send_user_message_question_reply>([\s\S]+)<\/send_user_message_question_reply>$/.exec(text)
        const item = body && single(payload(body[1]))
        const id = payload(item?.questionItemId)
        if (typeof item?.questionItemId !== 'string' || Object.keys(item).length !== 3 || !Array.isArray(id) || id.length !== 3 ||
            id[0] !== 'request_user_input_async' || id[1] !== pending.id || id[2] !== 0 ||
            item.question !== pending.title || !pending.labels.includes(item.answer)) return reset()
        pending.reply = { text:block.text, answer:item.answer }
      }
    },
    bind(row) {
      if (pending && row.toolCallId === pending.id && row.activityEpoch === pending.epoch) {
        pending.row = row
      }
    },
    user(row, rows, event, prior) {
      const item = event.item
      if (!pending?.reply || prior || event.isMeta || item.isMeta || event.is_error || item.is_error ||
          (turn !== undefined && event.turn_id !== turn) || single(item.content)?.type !== 'text' ||
          row.status !== 'completed' || row.activityEpoch !== pending.epoch || pending.row?.status !== 'completed' ||
          !rows.includes(pending.row) || row.text !== pending.reply.text) return reset()
      pending.answered = row
      pending.selected = pending.reply.answer
      delete pending.reply
    },
    project(row) {
      if (pending?.row !== row && pending?.answered !== row) return row
      const copy = withSelectedOption({ ...row }, pending.answered === row ? pending.selected : undefined)
      return Object.defineProperty(copy, asyncQuestionOrigin, { value:pending.origin })
    },
  }
}
