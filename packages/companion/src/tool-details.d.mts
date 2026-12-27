export interface NativeToolDetails {
  name?: string
  input?: unknown
  command?: unknown
  cwd?: string
  exitCode?: number
  output?: unknown
  stdout?: string
  stderr?: string
}
export function nativeToolDetails(values: NativeToolDetails): NativeToolDetails
export function codexToolDetails(item: Record<string, unknown>): NativeToolDetails | undefined
export function toolDetailText(value: unknown): string
export function toolCommandSummary(details?: NativeToolDetails): string | undefined
