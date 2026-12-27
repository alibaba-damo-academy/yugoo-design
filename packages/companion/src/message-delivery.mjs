/** Read-only delivery projection. The native Host owns queued input and history. */
import { randomUUID } from 'node:crypto'

const receiptKeys = ['accepted', 'status', 'threadId', 'messageId', 'queuedSubmissionId', 'clientUserMessageId', 'notSubmitted']
const receiptOf = value => Object.fromEntries(receiptKeys.filter(key => ['string', 'boolean'].includes(typeof value?.[key])).map(key => [key, value[key]]))

export function messagePreview(text) {
  // Retained messages from older Companions have this exact context terminator.
  const oldEnd = 'Read the current Design Files when this notification has no save diff (for example after restarting the companion). File bytes are authoritative; do not reapply already saved edits.'
  if (text.startsWith('Design Project:') && text.includes(oldEnd)) text = text.slice(text.indexOf(oldEnd) + oldEnd.length).trimStart()
  if (text.startsWith('<yugoo-context>\n') && text.includes('\n</yugoo-context>\n\n')) text = text.slice(text.indexOf('\n</yugoo-context>\n\n') + '\n</yugoo-context>\n\n'.length)
  return text.slice(0, 180)
}

export function createMessageDelivery(native, { host } = {}) {
  const records = new Map()
  let reading
  const remember = record => {
    records.set(record.id, record)
    // Retain every unresolved input; old completed display receipts need no outbox.
    const completed = [...records.values()].filter(item => item.consumption === 'consumed')
    for (const item of completed.slice(0, -20)) records.delete(item.id)
  }
  const connection = {
    ...native,
    ...((native.host ?? host) ? { host: native.host ?? host } : {}),
    async send(text, metadata = {}) {
      if (typeof metadata.messageText !== 'string') return native.send(text, metadata)
      const record = { id: metadata.requestId ?? randomUUID(), text: messagePreview(metadata.messageText ?? text), createdAt: new Date().toISOString(), submission: 'sending', consumption: 'unconfirmed' }
      remember(record)
      try {
        const result = await native.send(text, { ...metadata, requestId: record.id })
        record.receipt = receiptOf(result)
        record.submission = result?.accepted === true ? result.status ?? 'accepted' : result?.notSubmitted === true ? 'not_submitted' : result?.status ?? 'unknown'
        record.consumption = ['queued', 'queued_for_resume'].includes(record.submission) ? 'pending' : 'unconfirmed'
        const nativeId = result?.clientUserMessageId ?? result?.messageId
        if (nativeId && nativeId !== record.id) { records.delete(record.id); record.id = nativeId }
        remember(record)
        return result
      } catch (error) {
        record.receipt = receiptOf(error)
        record.submission = error?.notSubmitted === true ? 'not_submitted' : 'unknown'
        const nativeId = error?.clientUserMessageId ?? error?.messageId
        if (nativeId && nativeId !== record.id) { records.delete(record.id); record.id = nativeId }
        remember(record)
        throw error
      }
    },
  }
  return {
    connection,
    read() {
      reading ??= (async () => {
        if (typeof native.readMessageDeliveries === 'function') {
          try {
            for (const observed of await native.readMessageDeliveries([...records.values()])) {
              const prior = records.get(observed.id)
              if (prior?.consumption === 'consumed') continue
              remember({ ...prior, ...observed, ...(prior?.text ? { text: prior.text } : {}) })
            }
          } catch {
            // Read failure cannot turn accepted input into an unsent message.
            for (const record of records.values()) if (record.consumption !== 'consumed' && record.submission !== 'sending') record.consumption = 'unconfirmed'
          }
        }
        return [...records.values()].map(record => ({ ...record }))
      })().finally(() => { reading = undefined })
      return reading
    },
  }
}
