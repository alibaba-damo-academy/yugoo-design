import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { submitQoderMessage } from '../src/qoder-session-client.mjs'

const protocol = 'qoder.application-sdk.v1'
const input = { sessionId: 'test-session', text: '语构 面板保存', inputId: 'test-event' }
const unavailable = { accepted: false, status: 'unavailable', notSubmitted: true }
const unknown = { accepted: false, status: 'unknown' }

test('without plugin credentials no session input is submitted', async () => {
  assert.deepEqual(await submitQoderMessage({ ...input, credentialFile: '' }), unavailable)
})

test('authenticated local SDK submits once, only to the matched session', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'yugoo-sdk-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const credentialFile = join(dir, 'test.json'), endpointFile = join(dir, 'endpoint.json')
  const address = process.platform === 'win32'
    ? { transport: 'named-pipe', path: '\\\\.\\pipe\\' + randomUUID() }
    : { transport: 'unix', path: join(dir, 'server.sock') }
  await writeFile(credentialFile, JSON.stringify({ schemaVersion: 1, client: { id: 'plugin' }, endpointFile,
    privateKeyPkcs8Pem: privateKey.export({ format: 'pem', type: 'pkcs8' }) }))
  await writeFile(endpointFile, JSON.stringify({ protocol, address, serverInstanceId: 'instance' }))
  const target = { sessionId: input.sessionId, authorityEndpointId: 'endpoint' }
  const calls = []
  let scenario
  const server = createServer(socket => {
    let bytes = Buffer.alloc(0)
    function reply(obj) {
      const payload = Buffer.from(JSON.stringify({ protocol, ...obj }))
      const header = Buffer.alloc(4)
      header.writeUInt32LE(payload.length)
      socket.write(header)
      socket.write(payload)
    }
    socket.on('data', chunk => {
      bytes = Buffer.concat([bytes, chunk])
      if (bytes.length < 4 || bytes.length < bytes.readUInt32LE() + 4) return
      const m = JSON.parse(bytes.subarray(4).toString())
      bytes = Buffer.alloc(0)
      assert.equal(m.protocol, protocol)
      if (m.type === 'hello') {
        assert.equal(m.expectedServerInstanceId, 'instance')
        assert.deepEqual(m.credential, { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') })
        return reply({ type: 'hello-challenge', nonce: 'fixture' })
      }
      if (m.type === 'hello-proof') {
        const proof = [protocol + '/client-proof', 'instance', 'fixture', 'plugin', publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')]
        assert.ok(verify(null, Buffer.from(JSON.stringify(proof)), publicKey, Buffer.from(m.signature, 'base64url')))
        return reply({ type: 'hello-result', ok: scenario !== 'denied', descriptor: { endpointId: 'endpoint' }, serverInstanceId: 'instance' })
      }
      calls.push(m.method)
      assert.deepEqual(m.input.session, target)
      const answer = result => reply({ type: 'result', requestId: m.requestId, result })
      if (m.method === 'chatSessions.readSummary') {
        const session = scenario === 'different' ? { ...target, sessionId: 'other' } : target
        return answer({ ok: true, value: { session, agentPresentation: { agentId: 'original' } } })
      }
      assert.equal(m.method, 'chatSessions.submitRich')
      assert.equal(m.input.newSession, false)
      assert.equal(m.input.agentId, 'original')
      assert.equal(m.input.prompt, input.text)
      assert.equal(m.input.inputId, input.inputId)
      assert.equal(m.input.dispatchMode, 'start')
      if (scenario === 'lost') return socket.destroy()
      if (scenario === 'rejected') return answer({ ok: false, failure: { error: { code: 'CHAT_SESSION_INPUT_NOT_DELIVERED' } } })
      return answer({ ok: true, value: { inputId: scenario === 'wrong' ? 'other' : input.inputId, disposition: 'queued' } })
    })
  })
  server.listen(address.path)
  await once(server, 'listening')
  t.after(() => server.close())
  const methods = ['chatSessions.readSummary', 'chatSessions.submitRich']
  for (const [name, count, expected] of [
    ['denied', 0, unavailable], ['different', 1, unavailable], ['lost', 2, unknown],
    ['rejected', 2, unavailable], ['wrong', 2, unknown],
    ['ok', 2, { accepted: true, status: 'submitted_unverified', messageId: input.inputId }],
  ]) {
    scenario = name
    calls.length = 0
    assert.deepEqual(await submitQoderMessage({ ...input, credentialFile }), expected, name)
    assert.deepEqual(calls, methods.slice(0, count), name)
  }
})
