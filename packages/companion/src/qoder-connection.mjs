/** Native Hook process identity, without the optional cross-session registry. */
import { findNativeAncestor, readNativeProcess } from './native-process.mjs'

export function isQoderExecutable(exe) {
  if (typeof exe !== 'string' || !exe.startsWith('/') || exe.includes('/../') || exe.endsWith(' (deleted)')) return false
  return /\/qodercli-\d+\.\d+\.\d+$/.test(exe)
}

/** The Electron main process has no worker/plugin script argument; Helpers use another executable. */
export function isQoderDesktopApplication(exe, args = exe) {
  if (typeof exe !== 'string' || !exe.startsWith('/') || exe.includes('/../') || exe.endsWith(' (deleted)')) return false
  if (!/\/Qoder\.app\/Contents\/MacOS\/Qoder$/.test(exe)) return false
  return typeof args === 'string' && args.trim() === exe
}

function qoderIdentity(identity) {
  return isQoderExecutable(identity.exe) || isQoderDesktopApplication(identity.exe, identity.args)
}

export async function qoderProcess(pid) {
  const identity = await readNativeProcess(pid)
  return { pid, parent: identity.parent, procStart: identity.procStart, qoder: qoderIdentity(identity) }
}

export async function nativeQoderHookProcess() {
  try {
    const found = await findNativeAncestor(process.ppid, readNativeProcess, identity => qoderIdentity(identity) ? identity : undefined)
    return { pid: found.pid, procStart: found.procStart }
  } catch {
    throw new Error('Hook is not running under a supported native Qoder process.')
  }
}
