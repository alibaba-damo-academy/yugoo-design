import { readReviewInput, runReviewProcess } from './headless-review.mjs'

/** One Claude Code print session per review. The snapshot arrives entirely on stdin. */
export function createClaudeBackgroundExecutor({ executable = 'claude' } = {}) {
  const execute = async ({ prompt, outputSchema, cwd, signal }) => {
    const input = await readReviewInput({ prompt, outputSchema, cwd, signal })
    const args = [
      '-p', '--safe-mode', '--no-session-persistence',
      '--tools', '', '--disallowedTools', 'mcp__*', '--strict-mcp-config',
      '--output-format', 'json', '--json-schema', JSON.stringify(outputSchema),
    ]
    const stdout = await runReviewProcess({ executable, args, input, signal })
    let reply
    try { reply = JSON.parse(stdout) }
    catch { throw new Error('Claude Code returned invalid review JSON') }
    const result = reply?.structured_output
    if (reply?.is_error || (reply?.subtype && reply.subtype !== 'success') ||
        !result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('Claude Code did not return a structured review')
    }
    return { result, ...(reply.session_id ? { nativeRunId: reply.session_id } : {}) }
  }
  execute.supportsSnapshotQuery = false
  return execute
}
