/** Native Hook process identity, without the optional cross-session registry. */
import { win32 } from 'node:path'
import { findNativeAncestor, readNativeProcess } from './native-process.mjs'
import { windowsCommandArgs, windowsProcess, withWindowsInspection } from './windows-native-platform.mjs'

export function isQoderExecutable(exe) {
  if (typeof exe !== 'string' || !exe.startsWith('/') || exe.includes('/../') || exe.endsWith(' (deleted)')) return false
  return /\/qodercli-\d+\.\d+\.\d+$/.test(exe)
}

/** On Windows the Electron helpers and plugin scripts use the same executable as the main process. */
export function isQoderDesktopApplication(exe, args = exe) {
  if (typeof exe !== 'string' || typeof args !== 'string') return false
  if (/^[a-z]:\\/i.test(exe)) {
    if (win32.normalize(exe) !== exe || !/\\Qoder\\\.qoder-versions\\\d+\.\d+\.\d+\\Qoder\.exe$/i.test(exe)) return false
    const argv = windowsCommandArgs(args)
    return argv.length === 1 && argv[0].toLowerCase() === exe.toLowerCase()
  }
  if (!exe.startsWith('/') || exe.includes('/../') || exe.endsWith(' (deleted)')) return false
  if (!/\/Qoder\.app\/Contents\/MacOS\/Qoder$/.test(exe)) return false
  return args.trim() === exe
}

export async function qoderProcess(pid) {
  if (process.platform === 'win32') {
    const { parent, procStart, executable, commandLine } = await windowsProcess(pid)
    const desktop = isQoderDesktopApplication(executable, commandLine)
    return { pid, parent, procStart, qoder: desktop, desktop }
  }
  const { parent, procStart, exe, args } = await readNativeProcess(pid)
  const desktop = isQoderDesktopApplication(exe, args)
  return { pid, parent, procStart, qoder: isQoderExecutable(exe) || desktop, desktop }
}

export async function nativeQoderHookProcess() {
  try {
    const find = () => findNativeAncestor(process.ppid, qoderProcess, identity => identity.qoder ? identity : undefined)
    const found = process.platform === 'win32' ? await withWindowsInspection(find) : await find()
    return { pid: found.pid, procStart: found.procStart }
  } catch {
    throw new Error('Hook is not running under a supported native Qoder process.')
  }
}
