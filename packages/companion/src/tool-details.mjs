/** Public native tool data, separate from message text and private reasoning. */
export function nativeToolDetails(values) {
  let input = values.input
  if (typeof input === 'string') { try { input = JSON.parse(input) } catch {} }
  if (input && typeof input === 'object' && !Array.isArray(input)) values = { ...values, command: values.command ?? input.command ?? input.cmd, cwd: values.cwd ?? input.cwd ?? input.workdir }
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
}

export function codexToolDetails(item) {
  if (!['CommandExecution', 'McpToolCall', 'DynamicToolCall', 'FileChange', 'WebSearch', 'CollabAgentToolCall'].includes(item.type)) return undefined
  return nativeToolDetails({
    name: item.tool ?? item.tool_name,
    input: item.arguments ?? item.args ?? item.input,
    command: item.command,
    cwd: item.cwd,
    exitCode: item.exit_code ?? item.exitCode,
    output: item.result ?? item.output,
    stdout: item.stdout ?? item.aggregated_output,
    stderr: item.stderr,
    ...(item.type === 'FileChange' ? { input: item.changes } : {}),
    ...(item.type === 'WebSearch' ? { input: item.query, output: item.results } : {}),
  })
}

export function toolDetailText(value) {
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2) ?? ''
}

export function toolCommandSummary(details) {
  const input = details?.input
  let command = details?.command ?? (input && typeof input === 'object' ? input.command ?? input.cmd : undefined)
  // Native CommandExecution can encode argv as either an array or JSON text.
  // Format only the summary; the expanded details retain the exact record.
  if (typeof command === 'string') { try { const argv = JSON.parse(command); if (Array.isArray(argv)) command = argv } catch {} }
  if (Array.isArray(command)) command = command.map(arg => typeof arg === 'string' && /^[A-Za-z0-9_./:=+-]+$/.test(arg) ? arg : JSON.stringify(arg)).join(' ')
  return command === undefined ? undefined : toolDetailText(command).split('\n')[0]
}
