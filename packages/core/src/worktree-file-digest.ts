/** Node adapter: bounded reads and byte-exact fingerprints of stable regular files. */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import type { BigIntStats } from 'node:fs'
import { acquireFileRead } from './file-read-budget.ts'
import { resolveConfinedFilePath } from './confined-fs.ts'

const CHUNK_BYTES = 256 * 1024
export interface WorktreeFileDigest { readonly bytes: number; readonly sha256: string }
interface GitFileFingerprint extends WorktreeFileDigest { readonly gitBlobSha1?: string; readonly gitBlobSha256?: string }
/** Local filesystem version, never a content digest or publication identity. */
export function fileVersion(s: BigIntStats): string {
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
}

/** The returned handle pins one version; every chunk checks for mutation/replacement. */
export async function openRegularFile(path: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  let before: BigIntStats, handle
  try {
    before = await lstat(path, { bigint: true })
    if (!before.isFile()) throw new Error('Artifact is not a regular file.')
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const changed = () => new Error('Artifact changed while reading; reopen its preview.')
  const version = fileVersion(before)
  const verify = async () => {
    signal?.throwIfAborted()
    if (fileVersion(await handle.stat({ bigint: true })) !== version || fileVersion(await lstat(path, { bigint: true })) !== version) throw changed()
  }
  try {
    if (before.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Artifact byte count is not representable.')
    await verify()
  } catch (error) { await handle.close(); throw error }
  const size = Number(before.size)
  return {
    size, version,
    /** The descriptor is borrowed only inside this callback; the owner alone
     * closes it. Verify the pinned file before and after external decoding. */
    async withDescriptor<T>(operation: (descriptor: number) => Promise<T>): Promise<T> {
      await verify()
      const value = await operation(handle.fd)
      await verify()
      return value
    },
    async *chunks(start = 0, end = size - 1): AsyncGenerator<Uint8Array> {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end >= size || end < start - 1) throw new Error('Invalid artifact byte range.')
      const buffer = Buffer.allocUnsafe(Math.max(1, Math.min(CHUNK_BYTES, end - start + 1)))
      let position = start
      await verify()
      while (position <= end) {
        signal?.throwIfAborted()
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, end - position + 1), position)
        if (!bytesRead) throw changed()
        await verify()
        position += bytesRead
        yield buffer.subarray(0, bytesRead)
      }
      await verify()
    },
    verify, close: () => handle.close(),
  }
}

async function fingerprint(path: string, signal?: AbortSignal, objects = false): Promise<GitFileFingerprint | undefined> {
  const release = await acquireFileRead(signal)
  try {
    const file = await openRegularFile(path, signal)
    if (!file) return undefined
    try {
      const hash = createHash('sha256')
      const header = `blob ${file.size}\0`
      const gitSha1 = objects ? createHash('sha1').update(header) : undefined, gitSha256 = objects ? createHash('sha256').update(header) : undefined
      for await (const chunk of file.chunks()) { hash.update(chunk); gitSha1?.update(chunk); gitSha256?.update(chunk) }
      return Object.freeze({ bytes: file.size, sha256: hash.digest('hex'), ...(objects ? { gitBlobSha1: gitSha1!.digest('hex'), gitBlobSha256: gitSha256!.digest('hex') } : {}) })
    } finally { await file.close() }
  } finally { release() }
}

export function digestRegularFile(path: string, signal?: AbortSignal): Promise<WorktreeFileDigest | undefined> { return fingerprint(path,signal) }
/** Optional trusted filesystem capability. These proofs never enter Panel DTOs. */
export function fingerprintRegularFile(path: string, signal?: AbortSignal): Promise<GitFileFingerprint | undefined> { return fingerprint(path,signal,true) }

/** Reject before allocation, then require a stable byte-exact read. */
export async function readRegularFileBounded(path: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array | undefined> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('Invalid artifact read budget.')
  const file = await openRegularFile(path, signal)
  if (!file) return undefined
  try {
    if (file.size > maxBytes) {
      const budget = maxBytes >= 1024 * 1024 && maxBytes % (1024 * 1024) === 0
        ? `${maxBytes / (1024 * 1024)} MiB (${maxBytes} bytes)` : `${maxBytes} bytes`
      throw new Error(`Artifact exceeds this preview's ${budget} budget. The original is preserved.`)
    }
    const bytes = Buffer.allocUnsafe(file.size)
    let offset = 0
    for await (const chunk of file.chunks()) { bytes.set(chunk, offset); offset += chunk.byteLength }
    return bytes
  } finally { await file.close() }
}

/** Convenience for confined Node-adapter tests; stores use their injected adapter. */
export async function digestWorktreeFile(root: string, relativePath: string, signal?: AbortSignal): Promise<WorktreeFileDigest | undefined> {
  const path = await resolveConfinedFilePath(root, relativePath)
  const result = await digestRegularFile(path, signal)
  await resolveConfinedFilePath(root, relativePath)
  return result
}
