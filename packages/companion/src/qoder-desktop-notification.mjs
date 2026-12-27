// Qoder injects SDK access only in its own plugin lifecycle. The panel process
// sends one request to that application instance, never to a shared wake queue.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createConnection } from 'node:net'
import { randomUUID } from 'node:crypto'
import { readNativePrivateFile } from './native-hook-transport.mjs'

export const qoderNotificationRoot = () => join(homedir(), '.local/state/design-system/qoder-hooks')
export const qoderEndpointFile = (dir, pid) => join(dir, 'desktop-' + pid + '.json')

export function qoderDesktopNotification({ sessionId, directory, initial, resolveSession }) {
  const unavailable = { accepted: false, status: 'unavailable', notSubmitted: true }
  const unknown = { accepted: false, status: 'unknown' }
  async function endpoint() {
    const current = await resolveSession()
    if (current.pid !== initial.pid || current.procStart !== initial.procStart) throw Error('Qoder changed')
    const record = JSON.parse(await readNativePrivateFile(qoderEndpointFile(directory, current.pid)))
    if (record.start !== initial.procStart || typeof record.socket !== 'string' || !record.socket) throw Error('Qoder unavailable')
    return record
  }
  return {
    threadId: sessionId, host: 'qoder',
    async probe() {
      try { await endpoint(); return { status: 'available' } }
      catch { return { status: 'unavailable' } }
    },
    async send(text, { requestId: inputId = randomUUID() } = {}) {
      if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 196608) return unavailable
      let stream, submitted = false
      try {
        const { socket, nonce } = await endpoint()
        stream = createConnection({ path: socket })
        stream.setTimeout(35000, () => stream.destroy())
        stream.once('connect', () => {
          submitted = true
          stream.end(JSON.stringify({ sessionId, inputId, text, nonce }))
        })
        let bytes = ''
        for await (const chunk of stream.setEncoding('utf8')) {
          bytes += chunk
          if (bytes.length > 2048) return unknown
        }
        const receipt = JSON.parse(bytes)
        if (receipt.sessionId !== sessionId || receipt.inputId !== inputId) return unknown
        if (receipt.accepted === true && receipt.messageId === inputId)
          return { accepted: true, status: 'submitted_unverified', threadId: sessionId, messageId: inputId }
        return receipt.notSubmitted === true ? unavailable : unknown
      } catch { return submitted ? unknown : unavailable }
      finally { stream?.destroy() }
    },
  }
}
