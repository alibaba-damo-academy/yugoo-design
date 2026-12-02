/** Read-only native history. The Host owns storage, clocks and child identity. */
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { openNativeConnection, requireThreadId } from './codex-connection.mjs'

const METHODS = new Set(['thread/read', 'thread/turns/list', 'thread/items/list', 'thread/items/read'])
const MAX_BYTES = 4 * 1024 * 1024
const MAX_TURNS = 64
const MAX_ITEMS = 512
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
const stable = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)

export class CodexHistoryError extends Error {
  constructor(code) { super(code); this.code = code }
}
const fail = code => { throw new CodexHistoryError(code) }

function identity(thread) {
  const { id, sessionId, parentThreadId, historyMode, createdAt, cwd, source, originator, cliVersion } = thread
  return { id, sessionId, parentThreadId, historyMode, createdAt, cwd, source, originator, cliVersion }
}

// Only clock values and opaque references belong in a failed binding receipt.
export function failHistoryTime(check, clocks, entry) {
  const clockValues = Object.fromEntries(Object.entries(clocks).map(([key, value]) =>
    [key, value === null || Number.isFinite(value) ? value : typeof value]))
  const diagnostic = { check, clocks: clockValues }
  if (entry) {
    diagnostic.itemType = /^[a-zA-Z]{1,48}$/.test(entry.item.type) ? entry.item.type : 'unknown'
    diagnostic.itemRef = createHash('sha256').update(JSON.stringify([entry.turnId, entry.item.id])).digest('hex').slice(0, 16)
  }
  const error = new CodexHistoryError('native-history-time-unverified')
  error.timeDiagnostic = diagnostic
  throw error
}

export function codexHistoryTimes(entry) {
  const { startedAtMs: start, completedAtMs: completed } = entry
  const itemStart = entry.item.startedAtMs, itemEnd = entry.item.completedAtMs
  let check
  if (!finite(start)) check = 'entry-start-invalid'
  else if (!finite(completed)) check = 'entry-end-invalid'
  else if (completed < start) check = 'entry-end-before-start'
  else if (itemStart != null && itemStart !== start) check = 'item-start-mismatch'
  else if (itemEnd != null && itemEnd !== completed) check = 'item-end-mismatch'
  if (check) failHistoryTime(check, { start, completed, itemStart, itemEnd }, entry)
  return { start, completed }
}

/** Short-lived official proxy sessions only; no daemon startup or model client.
 * Pins deliberately exclude the unstable Thread.path compatibility locator. */
export function createCodexHistoryReader({ sessionId, projectRoot, connect = openNativeConnection }) {
  requireThreadId(sessionId)
  if (!isAbsolute(projectRoot ?? '')) throw Error('Exact native cwd is required.')
  const pins = new Map()
  return {
    retainActiveRuns(ids) {
      for (const id of pins.keys()) if (id !== sessionId && !ids.has(id)) pins.delete(id)
    },
    async read(operation) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15000)
      let client, observedAtMs, bytes = 0, count = 0
      const observedPins = new Map()
      try {
        client = await connect(['app-server', 'proxy'], { signal: controller.signal, forceProxyTermination: false })
        await client.request('initialize', { clientInfo: { name: 'design_companion_history', version: '0.1.0' }, capabilities: { experimentalApi: true } })
        client.notify('initialized', {})
        const request = async (method, params) => {
          if (!METHODS.has(method)) fail('native-history-method-rejected')
          let result
          try { result = await client.request(method, params) }
          catch (error) {
            if (error?.rpcCode === -32601) fail('native-history-interface-unsupported')
            if (error?.transportCategory === 'message-too-large') fail('native-history-item-too-large')
            if (error?.transportCategory === 'rpc-rejected') fail('native-history-request-rejected')
            fail('native-history-transport-unavailable')
          }
          bytes += Buffer.byteLength(JSON.stringify(result) ?? '')
          if (bytes > MAX_BYTES) fail('native-history-byte-bound')
          return result
        }
        const thread = async (id, { retain = true } = {}) => {
          requireThreadId(id)
          const value = (await request('thread/read', { threadId: id, includeTurns: false }))?.thread
          if (!value || value.id !== id || value.cwd !== projectRoot || !finite(value.createdAt) || !Number.isInteger(value.createdAt)
            || !['legacy', 'paginated'].includes(value.historyMode)) fail('native-history-origin-unverified')
          requireThreadId(value.sessionId)
          if (id === sessionId ? value.parentThreadId !== null || value.source?.subAgent !== undefined
            : value.parentThreadId !== sessionId || value.source?.subAgent?.thread_spawn?.parent_thread_id !== sessionId) {
            fail('native-history-lineage-mismatch')
          }
          const key = stable(identity(value)), pin = pins.get(id) ?? observedPins.get(id)
          if (pin !== undefined && pin !== key) fail('native-history-origin-changed')
          observedPins.set(id, key)
          if (retain || id === sessionId) {
            if (!pins.has(id) && pins.size >= 64) fail('native-history-identity-bound')
            pins.set(id, key)
          }
          return value
        }
        const main = await thread(sessionId)
        const page = (result, expected) => {
          if (!result || !Array.isArray(result.data) || result.data.length > expected
            || result.nextCursor !== null && typeof result.nextCursor !== 'string') fail('native-history-page-invalid')
          return result
        }
        const parseTurn = turn => {
          if (typeof turn?.id !== 'string' || !Array.isArray(turn.items) || turn.items.length
            || turn.itemsView !== 'notLoaded' || !finite(turn.startedAt)
            || turn.completedAt !== null && (!finite(turn.completedAt) || turn.completedAt < turn.startedAt)
            || !['completed', 'interrupted', 'failed', 'inProgress'].includes(turn.status)) fail('native-history-turn-invalid')
          return turn
        }
        const edgeTurns = async id => {
          const edges = []
          for (const sortDirection of ['asc', 'desc']) {
            const p = page(await request('thread/turns/list', { threadId: id, limit: 1, sortDirection, itemsView: 'notLoaded' }), 1)
            if (p.data.length !== 1) fail('native-history-child-incomplete')
            edges.push(parseTurn(p.data[0]))
          }
          // These are explicitly first/last metadata, never a complete scan.
          return { first: edges[0], last: edges[1] }
        }
        const turns = async (id, since, all = false) => {
          const result = [], cursors = new Set()
          let cursor = null
          for (;;) {
            const p = page(await request('thread/turns/list', {
              threadId: id, cursor, limit: 8, sortDirection: 'desc', itemsView: 'notLoaded',
            }), 8)
            for (const turn of p.data) {
              parseTurn(turn)
              if (!all && turn.completedAt !== null && (turn.completedAt + 1) * 1000 <= since) return result
              if (result.some(t => t.id === turn.id)) fail('native-history-page-gap')
              result.push(turn)
              if (result.length > MAX_TURNS) fail('native-history-turn-bound')
            }
            if (p.nextCursor === null) return result
            if (!p.data.length || cursors.has(p.nextCursor)) fail('native-history-page-gap')
            cursors.add(p.nextCursor); cursor = p.nextCursor
          }
        }
        const itemPages = async function* (id, turnId, sortDirection = 'asc') {
          const cursors = new Set(), ids = new Set()
          if (!['asc', 'desc'].includes(sortDirection)) fail('native-history-page-invalid')
          let cursor = null
          for (;;) {
            const p = page(await request('thread/items/list', { threadId: id, turnId, cursor, limit: 20,
              sortDirection, deferOutput: { commandExecution: true, mcpToolCall: true } }), 20)
            for (const entry of p.data) {
              if (entry.turnId !== turnId || typeof entry.item?.id !== 'string' || typeof entry.item.type !== 'string'
                || ids.has(entry.item.id)) fail('native-history-page-gap')
              if (++count > MAX_ITEMS) fail('native-history-item-bound')
              ids.add(entry.item.id)
            }
            // Validate continuation before exposing a page, including an early
            // positive proof. A cyclic cursor is never a successful partial read.
            if (p.nextCursor !== null && (!p.data.length || cursors.has(p.nextCursor))) fail('native-history-page-gap')
            yield p.data
            if (p.nextCursor === null) return
            cursors.add(p.nextCursor); cursor = p.nextCursor
          }
        }
        const items = async (id, turnId) => {
          const result = []
          for await (const entries of itemPages(id, turnId)) result.push(...entries)
          return result
        }
        const readItem = async (id, turnId, itemId) => {
          const result = await request('thread/items/read', { threadId: id, turnId, itemIds: [itemId] })
          if (!Array.isArray(result?.data) || result.data.length !== 1 || result.data[0].turnId !== turnId
            || result.data[0].item?.id !== itemId || result.data[0].outputDeferred === true) fail('native-history-item-incomplete')
          return result.data[0]
        }
        observedAtMs = Date.now()
        const result = await operation({ main, thread, turns, edgeTurns, items, itemPages, readItem, now: observedAtMs })
        // A storage migration/cwd/source replacement during this read is not a
        // valid observation from the pinned connection.
        await thread(sessionId)
        return result
      } catch (error) {
        if (error instanceof CodexHistoryError) {
          if (error.timeDiagnostic) error.timeDiagnostic.observedAtMs = observedAtMs
          throw error
        }
        throw new CodexHistoryError('native-history-transport-unavailable')
      } finally {
        clearTimeout(timer)
        await client?.close()
      }
    },
  }
}
