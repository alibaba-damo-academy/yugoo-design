import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { createReviewExecutor } from './review-executor.mjs'
import { createQoderBackgroundExecutor } from './qoder-background-executor.mjs'
import { resolveQwenWorkReviewExecutor } from './qwenwork-background-executor.mjs'
import { createClaudeBackgroundExecutor } from './claude-background-executor.mjs'

function executable(path) {
  if (!path || !isAbsolute(path)) return false
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch { return false }
}

function localCommand(name) {
  const dirs = [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.local', 'bin')]
  const command = process.platform === 'win32' ? name + '.exe' : name
  return dirs.filter(isAbsolute).map(dir => join(dir, command)).find(executable)
}

// Select once at host startup. No switch of account or product after a failure.
// These are independent processes. They do not post prompts to a user session.
export async function hostReviewExecutor({ host, codexDesktop, reviewModel, desktopReviewRuntime = process.env.CODEX_APP_RUNTIME_CLI_PATH }) {
  if (host === 'qwenwork') return resolveQwenWorkReviewExecutor()
  if (host === 'codex') {
    const path = codexDesktop ? desktopReviewRuntime : localCommand('codex')
    if (executable(path)) return { backend: codexDesktop ? 'codex-app-runtime' : 'codex-cli',
      execute: createReviewExecutor({ executable: path, model: reviewModel }) }
  }
  if (host === 'qoder') {
    const path = localCommand('qodercli')
    if (path) return { backend: 'qoder-cli', execute: createQoderBackgroundExecutor({ executable: path }) }
  }
  if (host === 'claude-code') {
    const path = localCommand('claude')
    if (path) return { backend: 'claude-code', execute: createClaudeBackgroundExecutor({ executable: path }) }
  }
}
