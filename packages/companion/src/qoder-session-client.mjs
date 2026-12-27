import { createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { isAbsolute } from 'node:path'

const protocol = 'qoder.application-sdk.v1'
const limit = 16 * 1024 * 1024
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(value)
const json = async file => JSON.parse(await readFile(file, 'utf8'))

function write(socket, frame) {
  const data = Buffer.from(JSON.stringify({ protocol, ...frame }))
  if (data.length > limit) throw Error('SDK frame too large')
  const header = Buffer.alloc(4)
  header.writeUInt32LE(data.length)
  socket.write(Buffer.concat([header, data]))
}

async function* frames(socket) {
  let buffer = Buffer.alloc(0)
  for await (const chunk of socket) {
    buffer = Buffer.concat([buffer, chunk])
    while (buffer.length >= 4) {
      const size = buffer.readUInt32LE()
      if (!size || size > limit) throw Error('Invalid SDK frame')
      if (buffer.length < size + 4) break
      const frame = JSON.parse(buffer.subarray(4, size + 4).toString())
      if (frame.protocol !== protocol) throw Error('Unexpected SDK protocol')
      buffer = buffer.subarray(size + 4)
      yield frame
    }
  }
  throw Error('SDK connection closed')
}

// One authorized plugin connection, one original session, one submission.
export async function submitQoderMessage({ sessionId, text, inputId, credentialFile = process.env.QODER_SDK_CREDENTIAL_FILE }) {
  const unavailable = { accepted: false, status: 'unavailable', notSubmitted: true }
  const unknown = { accepted: false, status: 'unknown' }
  let socket, timeout, submitted = false
  try {
    if (!id(sessionId) || !id(inputId) || typeof text !== 'string' || !text.trim() || !credentialFile || !isAbsolute(credentialFile)) return unavailable
    const credential = await json(credentialFile)
    if (credential.schemaVersion !== 1 || !id(credential.client?.id) || !isAbsolute(credential.endpointFile)) return unavailable
    const { protocol: version, address, serverInstanceId } = await json(credential.endpointFile)
    if (version !== protocol || !id(serverInstanceId) || !['unix', 'unix-socket', 'named-pipe'].includes(address.transport)
      || !isAbsolute(address.path)) return unavailable
    const key = createPrivateKey(credential.privateKeyPkcs8Pem)
    if (key.asymmetricKeyType !== 'ed25519') return unavailable
    const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64url')
    socket = createConnection({ path: address.path })
    timeout = setTimeout(() => socket.destroy(), 30_000)
    const stream = frames(socket)
    const receive = async () => (await stream.next()).value
    write(socket, { type: 'hello', expectedServerInstanceId: serverInstanceId, sdkVersion: '1.0.0',
      client: credential.client, credential: { publicKey } })
    const challenge = await receive()
    if (challenge.type !== 'hello-challenge' || typeof challenge.nonce !== 'string' || !challenge.nonce) return unavailable
    const proof = JSON.stringify([protocol + '/client-proof', serverInstanceId, challenge.nonce, credential.client.id, publicKey])
    write(socket, { type: 'hello-proof', signature: sign(null, Buffer.from(proof), key).toString('base64url') })
    const hello = await receive()
    const authorityEndpointId = hello.descriptor?.endpointId || hello.descriptor?.id
    if (hello.type !== 'hello-result' || hello.ok !== true || hello.serverInstanceId !== serverInstanceId || !id(authorityEndpointId)) return unavailable
    const session = { authorityEndpointId, sessionId }
    async function invoke(method, input) {
      const requestId = randomUUID()
      write(socket, { type: 'invoke', requestId, method, input })
      if (method === 'chatSessions.submitRich') submitted = true
      const response = await receive()
      if (response.type !== 'result' || response.requestId !== requestId) throw Error('Unexpected SDK response')
      return response.result
    }
    const read = await invoke('chatSessions.readSummary', { session })
    const summary = read?.value
    if (!read?.ok || summary?.session?.sessionId !== sessionId || summary.session.authorityEndpointId !== authorityEndpointId) return unavailable
    const agentId = summary.agentPresentation?.agentId || summary.agentId || summary.session.agentId || summary.summary?.agentId
    if (typeof agentId !== 'string' || !agentId.trim() || agentId.length > 512 || /[\x00-\x1f\x7f]/.test(agentId)) return unavailable
    const result = await invoke('chatSessions.submitRich', { session, newSession: false, inputId, agentId,
      dispatchMode: 'start', prompt: text, attachments: [], selectedSkillNames: [], selectedPluginIds: [],
      selectedConnectorIds: [], selectedAgentNames: [], selectedCapabilityCommands: [], referencedChatSessionIds: [] })
    if (result?.ok === false && ['APPLICATION_PERMISSION_DENIED', 'CHAT_SESSION_INPUT_NOT_DELIVERED'].includes(result.failure?.error?.code)) return unavailable
    if (result?.ok !== true || result.value?.inputId !== inputId || !['started', 'queued', 'steered', 'replaced'].includes(result.value.disposition)) return unknown
    return { accepted: true, status: 'submitted_unverified', messageId: inputId }
  } catch {
    return submitted ? unknown : unavailable
  } finally {
    clearTimeout(timeout)
    socket?.destroy()
  }
}
