import { readReviewInput, runReviewProcess } from './headless-review.mjs'

// Independent Qoder CLI run using the user's Qoder account. This is not
// an Agent/Task child of the active desktop conversation.
export function createQoderBackgroundExecutor({ executable = 'qodercli' } = {}) {
  const execute = async request => {
    const input = await readReviewInput(request)
    const stdout = await runReviewProcess({
      executable, input, signal: request.signal,
      // Desktop launches Companion inside an SDK session. A standalone -p
      // invocation must not rejoin that session or inherit its auth handoff.
      env: () => ({
        QODER_AGENT_SDK_DAEMON: undefined,
        QODER_AGENT_SDK_ENTRYPOINT: undefined,
        QODER_AGENT_SDK_VERSION: undefined,
        QODER_SESSION_TYPE: undefined,
        QODER_SDK_AUTH_PAYLOAD_FILE: undefined,
      }),
      args: ['-p', '--output-format', 'json', '--no-session-persistence',
        '--tools', '', '--strict-mcp-config', '--setting-sources', 'user',
        '--settings', '{"disableAllHooks":true}'],
    })
    let response
    try { response = JSON.parse(stdout) }
    catch { throw new Error('Qoder CLI returned invalid JSON') }
    if (response?.is_error || typeof response?.result !== 'string') throw new Error('Qoder CLI review failed')
    let result
    try { result = JSON.parse(response.result) }
    catch { throw new Error('Qoder CLI returned an invalid review result') }
    return { result, nativeRunId: response.session_id }
  }
  execute.supportsSnapshotQuery = false
  return execute
}
