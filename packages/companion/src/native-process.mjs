/** Read one native process generation without assuming a Linux-only proc filesystem. */
import { execFile } from 'node:child_process'
import { readFile, readlink } from 'node:fs/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)

function coordinate(pid) {
  if (!Number.isSafeInteger(pid) || pid < 2) throw new Error('Invalid native PID.')
}

/**
 * @typedef {{pid:number,parent:number,procStart:string,exe:string,args:string}} NativeProcessIdentity
 * Linux keeps its exact /proc generation fields; macOS uses the stable ps start string.
 * @param {number} pid
 * @returns {Promise<NativeProcessIdentity>}
 */
export async function readNativeProcess(pid) {
  coordinate(pid)
  if (process.platform === 'linux') {
    const [exe, stat] = await Promise.all([readlink(`/proc/${pid}/exe`), readFile(`/proc/${pid}/stat`, 'utf8')])
    const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)
    const parent = Number(fields[1]), procStart = fields[19]
    if (!Number.isSafeInteger(parent) || parent < 0 || !/^\d+$/.test(procStart ?? '')) throw new Error('Invalid native process identity.')
    return { pid, parent, procStart, exe, args: exe }
  }
  if (process.platform === 'darwin') {
    let output
    try {
      output = (await run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'ppid=,lstart=,comm='], { encoding: 'utf8' })).stdout
    } catch {
      throw new Error('Native process is not running.')
    }
    const match = /^\s*(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.+)$/u.exec(output.trimEnd())
    if (!match) throw new Error('Invalid native process identity.')
    const parent = Number(match[1])
    const procStart = match[2].replace(/\s+/gu, ' ')
    const exe = match[3].trim()
    if (!Number.isSafeInteger(parent) || parent < 0 || !exe) throw new Error('Invalid native process identity.')
    let args = exe
    try {
      args = (await run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'args='], { encoding: 'utf8' })).stdout.trimEnd() || exe
    } catch { /* The executable identity still identifies the same live process. */ }
    return { pid, parent, procStart, exe, args }
  }
  throw new Error(`Native process identity is unsupported on ${process.platform}.`)
}

/** Bounded ancestry walk shared by host adapters; identity predicates stay host-owned. */
export async function findNativeAncestor(start, read, match) {
  let pid = start
  for (let depth = 0; depth < 8 && pid > 1; depth++) {
    const identity = await read(pid)
    const found = match(identity)
    if (found !== undefined) return found
    pid = identity.parent
  }
  throw new Error('Native process ancestry is unavailable.')
}
