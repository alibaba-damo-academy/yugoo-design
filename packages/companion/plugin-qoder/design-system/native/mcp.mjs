// Qoder for Mac 0.5 injects the granted SDK into its own stdio MCP process.
// Use the same sender as desktop.lifecycle. No SDK is needed to run MCP tools.
import { activate, deactivate } from './session.mjs'

if (process.env.QODER_SDK_CREDENTIAL_FILE) {
  try {
    await activate()
    process.stdin.once('end', () => { void deactivate() })
  } catch {
    console.error('Yugoo Design: Qoder session notifications unavailable.')
  }
}
await import('../scripts/design.mjs')
