/** Native Claude Hook ancestry. Never infer identity from a process name alone. */
import { findNativeAncestor, readNativeProcess } from './native-process.mjs'

export function isClaudeExecutable(exe) {
  if (typeof exe !== 'string' || !exe.startsWith('/') || exe.includes('/../') || exe.endsWith(' (deleted)')) return false
  return /\/node_modules\/@anthropic-ai\/claude-code\/bin\/claude(?:\.exe)?$/.test(exe)
    || /\/\.local\/share\/claude\/versions\/\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(exe)
}

export async function claudeProcess(pid) {
  const identity = await readNativeProcess(pid)
  return { pid, parent: identity.parent, procStart: identity.procStart, claude: isClaudeExecutable(identity.exe) }
}

export async function nativeClaudeHookProcess() {
  try {
    const found = await findNativeAncestor(process.ppid, readNativeProcess, identity => isClaudeExecutable(identity.exe) ? identity : undefined)
    return { pid: found.pid, procStart: found.procStart }
  } catch {
    throw new Error('Hook is not running under a supported native Claude Code process.')
  }
}
