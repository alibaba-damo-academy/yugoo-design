/** Per-service, version-bound media capabilities. No file bytes in JSON/model context. */
import { randomBytes } from 'node:crypto'

const types = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' }
export function artifactRange(value, size) {
  if (value === undefined) return { start: 0, end: size - 1, partial: false }
  const match = /^bytes=(\d*)-(\d*)$/.exec(value)
  if (!match || (!match[1] && !match[2])) return undefined
  let start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  let end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return undefined
  return { start, end, partial: true }
}

export function createArtifactMedia({ open, prefix }) {
  const entries = new Map(), active = new Set()
  let closed = false
  const expire = () => {
    for (const [key, entry] of entries) if (entry.used < Date.now() - 30 * 60_000) entries.delete(key)
    while (entries.size >= 64) entries.delete(entries.keys().next().value)
  }
  return {
    async resolve({ path, revision }, signal) {
      if (closed) throw Error('Media reader closed.')
      if (revision !== undefined && !revision.startsWith('worktree:')) throw Error('Media playback requires the live project; committed media playback is not available.')
      const mediaType = types[path?.split('.').pop()?.toLowerCase()]
      if (!mediaType) throw Error('This media format is not supported for playback. The original is preserved.')
      const file = await open(path, signal)
      if (!file) return { found: false }
      try {
        if (closed) throw Error('Media reader closed.')
        if (!file.size) throw Error('This media file is empty. The original is preserved.')
        expire()
        // Reuse one resource only while its complete file identity is unchanged.
        for (const [key, entry] of entries) if (entry.path === path && entry.version === file.version) {
          entry.used = Date.now()
          return { found: true, url: `${prefix}${key}`, mediaType, byteLength: file.size }
        }
        const key = randomBytes(24).toString('hex')
        entries.set(key, { path, version: file.version, mediaType, size: file.size, used: Date.now() })
        return { found: true, url: `${prefix}${key}`, mediaType, byteLength: file.size }
      } finally { await file.close() }
    },
    async serve(request, response) {
      if (!request.url?.startsWith(prefix)) return false
      const entry = entries.get(request.url.slice(prefix.length))
      const fail = (status, message, headers = {}) => { response.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', ...headers }); response.end(message) }
      if (closed || !entry || entry.used < Date.now() - 30 * 60_000) { fail(410, 'Reopen this media preview.'); return true }
      if (!['GET', 'HEAD'].includes(request.method)) { fail(405, 'GET or HEAD required.'); return true }
      if (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin') { fail(403, 'Same-origin media required.'); return true }
      const abort = new AbortController()
      const cancel = () => { if (!response.writableEnded) abort.abort(new Error('Media request disconnected.')) }
      request.once('aborted', cancel); response.once('close', cancel)
      active.add(abort)
      let file
      try {
        file = await open(entry.path, abort.signal)
        if (!file || file.version !== entry.version || file.size !== entry.size) { fail(409, 'This media changed. Reopen its preview.'); return true }
        entry.used = Date.now()
        // No strong content ETag is invented from metadata. If-Range cannot be
        // verified, so HTTP requires the complete same-version representation.
        const range = artifactRange(request.headers['if-range'] ? undefined : request.headers.range, file.size)
        if (!range) { fail(416, 'Requested range is unavailable.', { 'Content-Range': `bytes */${file.size}` }); return true }
        const length = range.end - range.start + 1
        response.writeHead(range.partial ? 206 : 200, { 'Content-Type': entry.mediaType, 'Content-Length': length,
          'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
          ...(range.partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${file.size}` } : {}) })
        if (request.method === 'HEAD') { response.end(); return true }
        for await (const chunk of file.chunks(range.start, range.end)) {
          abort.signal.throwIfAborted()
          // Await consumption before reusing the fixed file-read buffer. This
          // applies backpressure even when socket.write() initially returns true.
          await new Promise((resolve, reject) => {
            const stop = () => { cleanup(); reject(abort.signal.reason) }
            const cleanup = () => abort.signal.removeEventListener('abort', stop)
            abort.signal.addEventListener('abort', stop, { once: true })
            response.write(chunk, error => { cleanup(); error ? reject(error) : resolve() })
          })
        }
        response.end()
      } catch (error) {
        if (response.headersSent) response.destroy(error)
        else if (!abort.signal.aborted) fail(503, String(error.message ?? error))
      } finally {
        request.off('aborted', cancel); response.off('close', cancel); active.delete(abort)
        await file?.close()
      }
      return true
    },
    close() { closed = true; entries.clear(); for (const controller of active) controller.abort(new Error('Media service closed.')) },
  }
}
