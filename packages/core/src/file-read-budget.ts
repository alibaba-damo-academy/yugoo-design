/** Bound concurrent exact fingerprints; open previews and small reads never wait here. */
let active = 0
const waiters: (() => void)[] = []
const MAX_ACTIVE = 2
export async function acquireFileRead(signal?: AbortSignal): Promise<() => void> {
  signal?.throwIfAborted()
  if (active >= MAX_ACTIVE) {
    await new Promise<void>((resolve, reject) => {
      const remove = () => { const i = waiters.indexOf(wake); if (i >= 0) waiters.splice(i, 1) }
      const cleanup = () => { signal?.removeEventListener('abort', abort) }
      const abort = () => { remove(); cleanup(); reject(signal?.reason ?? new Error('File read cancelled.')) }
      const wake = () => { cleanup(); resolve() }
      waiters.push(wake)
      signal?.addEventListener('abort', abort, { once: true })
    })
  } else active++
  let released = false
  const release = () => {
    if (released) return
    released = true
    const next = waiters.shift()
    if (next) next() // Transfer this slot before a new caller can acquire it.
    else active--
  }
  if (signal?.aborted) { release(); signal.throwIfAborted() }
  return release
}
