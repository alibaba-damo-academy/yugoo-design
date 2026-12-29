/** The app runtime owns desktop messages. macOS won't load the project's
 * native Git library there. Let the already selected Node own MCP stdio,
 * the Panel and review, handing only desktop notifications to its parent. */
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, constants, lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { verifyNodeRuntime } from './npm-node-runtime.mjs'
import { createCodexDesktopConnection } from './codex-desktop-connection.mjs'
import { unknownDeliveryError } from './notification-delivery.mjs'

// Desktop registration always uses the verified shared Node. Only a Work
// launch with the desktop's own endpoint needs the app's message runtime.
export async function workMessageRuntime(env = process.env) {
  const pipe = env.CODEX_APP_TOOLS_PIPE_PATH
  if (process.platform !== 'darwin' || env.CODEX_APP_TOOLS_CALLER_HOST_ID !== 'durable' ||
      !pipe || !isAbsolute(pipe) || typeof process.execve !== 'function') return
  const resources = '/Applications/ChatGPT.app/Contents/Resources/'
  try {
    const socket = await lstat(pipe)
    if (!socket.isSocket() || socket.uid !== process.getuid()) return
    const runtime = await realpath(resources + 'node')
    if (!runtime.startsWith(resources)) return
    await access(runtime, constants.X_OK)
    return runtime
  } catch { return undefined }
}

export function hasWorkSender() {
  return process.env.YUGOO_CHATGPT_MCP === '1' && process.connected === true
}

export async function startChatgptMcpHost(mappingPath) {
  const { nodeRuntime } = JSON.parse(await readFile(mappingPath, 'utf8'))
  const { executable } = await verifyNodeRuntime(nodeRuntime)
  const { CODEX_APP_TOOLS_PIPE_PATH: endpoint, CODEX_APP_TOOLS_CALLER_HOST_ID: callerHostId, ...env } = process.env
  env.YUGOO_CHATGPT_MCP = '1'
  const child = fork(process.argv[1], process.argv.slice(2), {
    execPath: executable, execArgv: [], stdio: 'inherit', env,
  })
  const connections = new Map()
  child.on('message', async ({ id, action, threadId, chatgptConversationId, text }) => {
    if (!id || !chatgptConversationId || !['probe', 'send'].includes(action)) return
    const key = JSON.stringify([threadId, chatgptConversationId])
    let result
    try {
      if (!connections.has(key)) connections.set(key, createCodexDesktopConnection(threadId, {
        executorThreadId: threadId, chatgptConversationId, endpoint, callerHostId,
      }))
      const connection = connections.get(key)
      result = action === 'probe' ? await connection.probe() : await connection.send(text)
    } catch (error) {
      result = error?.notSubmitted || action === 'probe'
        ? { status: 'unavailable', accepted: false, notSubmitted: true }
        : { status: 'unknown', accepted: false, transportCategory: error?.transportCategory }
    }
    if (child.connected) child.send({ id, result }, () => {})
  })
  child.once('exit', code => { process.exitCode = code ?? 1 })
}

export function chatgptPanelConnection(threadId, chatgptConversationId) {
  const request = (action, text) => new Promise((resolve, reject) => {
    if (!hasWorkSender()) {
      return resolve({ status: 'unavailable', accepted: false, notSubmitted: true })
    }
    const id = randomUUID()
    const finish = result => {
      clearTimeout(timeout)
      process.off('message', receive)
      process.off('disconnect', disconnected)
      if (result?.status === 'unknown') reject(unknownDeliveryError({ transportCategory: result.transportCategory }))
      else resolve(result)
    }
    const receive = message => { if (message?.id === id) finish(message.result) }
    const disconnected = () => finish({ status: 'unknown', transportCategory: 'disconnected' })
    // Bounds only the desktop receipt after a click, never the user's editing time.
    const timeout = setTimeout(() => finish({ status: 'unknown', transportCategory: 'timeout' }), 30000)
    process.on('message', receive)
    process.once('disconnect', disconnected)
    process.send({ id, action, threadId, chatgptConversationId, text }, error => { if (error) disconnected() })
  })
  return { host: 'codex', inputMode: 'desktop', threadId, inlineMainState: true,
    probe: () => request('probe'), send: text => request('send', text) }
}
