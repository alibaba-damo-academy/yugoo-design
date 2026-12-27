// Only the plugin process granted SDK access by Qoder can submit a session input.
// Keep its credentials out of the panel, the project and hook scripts.
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { nativeQoderHookProcess } from '../scripts/qoder-connection.mjs'
import { readNativePrivateFile } from '../scripts/native-hook-transport.mjs'
import { qoderEndpointFile, qoderNotificationRoot } from '../scripts/qoder-desktop-notification.mjs'
import { submitQoderMessage } from './qoder-session-client.mjs'

const windows = process.platform === 'win32'
const read = async file => JSON.parse(await readNativePrivateFile(file))
let stop
export async function activate() {
  if (stop || !process.env.QODER_SDK_CREDENTIAL_FILE) return
  const { pid, procStart: start } = await nativeQoderHookProcess()
  stop = await listen({ pid, start, directory: qoderNotificationRoot(), submit: submitQoderMessage })
}
export async function deactivate() {
  const close = stop
  stop = undefined
  await close?.()
}

export async function listen({ pid, start, directory, submit }) {
  const file = qoderEndpointFile(directory, pid)
  const nonce = randomUUID()
  const acl = windows && await import('../scripts/windows-private-storage.mjs')
  if (windows) await acl.ensureWindowsPrivateDirectory(directory)
  else await mkdir(directory, { recursive: true, mode: 0o700 })
  const folder = windows ? null : await mkdtemp(join(tmpdir(), 'yg-'))
  const socket = windows ? '\\\\.\\pipe\\yugoo-' + randomUUID() : join(folder, 'q')
  const server = createServer({ allowHalfOpen: true }, channel => {
    channel.setTimeout(35000, () => channel.destroy())
    channel.on('error', () => channel.destroy())
    let body = ''
    channel.setEncoding('utf8').on('data', chunk => {
      body += chunk
      if (body.length > 524288) channel.destroy()
    })
    channel.once('end', async () => {
      try {
        const { sessionId, text, inputId, nonce: supplied } = JSON.parse(body)
        if (nonce !== supplied || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId)
            || typeof text !== 'string' || Buffer.byteLength(text) > 196608) return channel.destroy()
        const binding = await read(join(directory, sessionId, 'binding.json'))
        if (binding.pid !== pid || binding.procStart !== start || (await read(file)).nonce !== nonce)
          return channel.end(JSON.stringify({ sessionId, inputId, notSubmitted: true }))
        const receipt = await submit({ sessionId, text, inputId })
        channel.end(JSON.stringify({ sessionId, inputId, ...receipt }))
      } catch { channel.destroy() }
    })
  })
  const temp = file + '.' + randomUUID()
  const close = async () => {
    if (server.listening) server.close()
    if ((await read(file).catch(() => null))?.nonce === nonce) await rm(file, { force: true })
    if (folder) await rm(folder, { recursive: true, force: true })
  }
  try {
    server.listen(socket)
    await once(server, 'listening')
    await writeFile(temp, JSON.stringify({ start, socket, nonce }), { mode: 0o600, flag: 'wx' })
    if (windows) await acl.assertWindowsPrivate(temp)
    await rename(temp, file)
    return close
  } catch (err) { await close(); throw err }
  finally { await rm(temp, { force: true }) }
}
