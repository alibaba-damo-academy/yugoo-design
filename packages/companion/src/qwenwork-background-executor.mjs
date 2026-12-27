import { readReviewInput, runReviewProcess } from './headless-review.mjs'

const executable = '/Applications/QwenWorkCN.app/Contents/Resources/agent-sdk/bin/flash-cli'
const agent = 'yugoo-review'

// A separate run of the bundled runtime. A desktop login alone does not select
// a provider here. Never let an unset model choose the CLI's public default.
export async function resolveQwenWorkReviewExecutor() {
  // Replacing a caller's inline configuration could change the provider route.
  if (process.platform !== 'darwin' || process.env.QWENWORK_CONFIG_CONTENT) return
  let model, env
  try {
    // A stalled CLI probe must not prevent the foreground panel from opening.
    const signal = AbortSignal.timeout(8_000)
    const config = await runReviewProcess({ executable, args: ['--pure', 'debug', 'config'], input: '', signal })
    model = JSON.parse(config).model
    if (typeof model !== 'string' || !/^[\w.-]+\/[\w.:@+/-]+$/.test(model)) return
    const provider = model.split('/')[0]
    const policy = { permission: { '*': 'deny' }, tools: { '*': false } }
    const options = JSON.stringify({
      model, small_model: model, enabled_providers: [provider], share: 'disabled', snapshot: false, ...policy,
      agent: { [agent]: { mode: 'primary', description: 'Review the supplied snapshot only', model, ...policy } },
    })
    env = () => ({ QWENWORK_CONFIG_CONTENT: options })
    // Check the effective tool policy after the runtime has merged its defaults.
    const resolved = JSON.parse(await runReviewProcess({
      executable, args: ['--pure', 'debug', 'agent', agent], env, input: '', signal,
    }))
    const tools = Object.values(resolved.tools ?? {})
    if (resolved.name !== agent || resolved.model?.providerID !== provider ||
        resolved.model?.modelID !== model.slice(provider.length + 1) ||
        !tools.length || tools.some(value => value !== false)) return
  } catch { return }

  const execute = async request => {
    const input = await readReviewInput(request)
    const stdout = await runReviewProcess({
      executable, input, env, signal: request.signal,
      args: ['--pure', 'run', '--agent', agent, '--model', model, '--format', 'json', '--title', 'Yugoo review'],
    })
    let nativeRunId, text = ''
    try {
      for (const line of stdout.split('\n')) {
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (event.type === 'error' || event.type === 'tool_use' || event.part?.type === 'tool') throw Error()
        if (event.type !== 'text') continue
        if (typeof event.part?.text !== 'string' || nativeRunId && nativeRunId !== event.sessionID) throw Error()
        nativeRunId = event.sessionID
        text += event.part.text
      }
      const result = JSON.parse(text)
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error()
      return { result, ...(nativeRunId ? { nativeRunId } : {}) }
    } catch { throw new Error('QwenWork did not return a structured review') }
  }
  execute.supportsSnapshotQuery = false
  return { backend: 'qwenwork-runtime', execute }
}
