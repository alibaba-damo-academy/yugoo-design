import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { readReviewInput, runReviewProcess } from './headless-review.mjs'

// Use WorkBuddy's own packaged runtime. A standalone codebuddy on PATH can
// belong to a different product or account.
export function workBuddyReviewExecutor(resources = defaultResources()) {
  if (!resources || !isAbsolute(resources)) return
  const cli = join(resources, 'app.asar.unpacked', 'cli', 'dist', 'codebuddy-lite-wb.mjs')
  if (!existsSync(cli)) return
  const execute = async request => {
    // The Windows build returns an empty success with plain piped text. Its
    // stream input accepts the whole request without putting it on argv.
    const content = await readReviewInput(request)
    const input = JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })
    const stdout = await runReviewProcess({
      executable: process.execPath, input, signal: request.signal,
      args: [cli, '-p', '--input-format', 'stream-json', '--output-format', 'json',
        '--tools', '', '--strict-mcp-config', '--no-session-persistence',
        '--setting-sources', 'user', '--settings', '{"disableAllHooks":true}'],
    })
    let reply, result
    try {
      const frames = JSON.parse(stdout)
      reply = Array.isArray(frames) ? frames.at(-1) : frames
      if (reply?.type === 'result' && reply.subtype === 'success' && !reply.is_error) result = JSON.parse(reply.result)
    } catch { /* Do not persist a parse error containing private output. */ }
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error('WorkBuddy did not return a review')
    return { result, nativeRunId: reply.session_id }
  }
  execute.supportsSnapshotQuery = false
  return execute
}

// Versioned Windows installs keep previous builds. Use the launcher's active
// version only, never a directory scan or an arbitrary newer download.
export function workBuddyWindowsResources(installation) {
  const record = join(installation, 'activation.record')
  if (!existsSync(record)) return join(installation, 'resources')
  try {
    const [format, , , version] = readFileSync(record, 'utf8').split(/\r?\n/)
    if (format === 'WB-ACTIVATION-1' && /^\d+\.\d+\.\d+$/.test(version)) return join(installation, 'versions', version, 'resources')
  } catch { /* A launcher update can replace the record while opening the panel. */ }
}

function defaultResources() {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return workBuddyWindowsResources(join(process.env.LOCALAPPDATA, 'Programs', 'WorkBuddy'))
  if (process.platform === 'darwin') return '/Applications/WorkBuddy.app/Contents/Resources'
}
