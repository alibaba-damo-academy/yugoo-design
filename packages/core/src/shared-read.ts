export interface PendingRead<T> {
  readonly promise: Promise<T>
  publish?: (value: T) => void
  readonly controller: AbortController
  readers: number
}

/** Only overlapping readers share work. Each can leave independently; only
 * the last can cancel the provider. Never cache a settled result or failure. */
export async function shareRead<T, R = never>(pending: Map<string, PendingRead<T>>, key: string,
  signal: AbortSignal | undefined, start: (signal: AbortSignal) => Promise<T>,
  options?: { timeout?: { ms: number; value: R }; publish?: (value: T) => void }): Promise<T | R | undefined> {
  signal?.throwIfAborted()
  let read = pending.get(key)
  if (!read) {
    const controller = new AbortController()
    const promise = Promise.resolve().then(async () => {
      try {
        controller.signal.throwIfAborted()
        const value = await start(controller.signal)
        // Publish a verified snapshot before retiring this read. A warmup
        // can join after the first reader, even during provider settlement.
        if (!controller.signal.aborted) read?.publish?.(value)
        return value
      } finally {
        if (pending.get(key)?.controller === controller) pending.delete(key)
      }
    })
    read = { controller, promise, readers: 0 }
    pending.set(key, read)
  }
  if (options?.publish) read.publish = options.publish
  read.readers++
  const timeout = options?.timeout
  const stop = Promise.withResolvers<R | undefined>()
  let left = false
  const leave = () => {
    if (left) return
    left = true
    if (--read.readers === 0 && pending.get(key) === read) {
      pending.delete(key)
      read.controller.abort()
    }
  }
  const cancel = () => { leave(); stop.resolve(undefined) }
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = timeout && setTimeout(() => stop.resolve(timeout.value), timeout.ms)
  try {
    return await Promise.race([read.promise, stop.promise])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    leave()
  }
}
