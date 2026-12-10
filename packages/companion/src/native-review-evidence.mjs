/** A successfully returned page from one already bound native reviewer, never UI transcript rows. */
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { advisoryEvidenceReceiptFromPage } from '../../core/lib/index.js'

export function nativeReviewEvidenceReceipt(args, result, expected) {
  if (!isAbsolute(expected.connection ?? '') || args?.action !== 'read' || args.project !== expected.projectId || args.checkpoint !== expected.checkpoint
    || args.connection !== expected.connection || !result || result.isError !== undefined && result.isError !== false || result?.error != null) return undefined
  const blocks = result?.content
  if (!Array.isArray(blocks) || blocks.length !== 1 || blocks[0]?.type !== 'text' || typeof blocks[0].text !== 'string') return undefined
  let page
  try { page = JSON.parse(blocks[0].text) } catch { return undefined }
  if (page.project !== expected.projectId || page.checkpoint !== expected.checkpoint || page.action !== 'read'
    || page.path !== args.path || page.found !== true || page.kind !== 'text'
    || page.page?.offset !== (args.offset ?? 0) || page.page?.offsetUnit !== 'utf16-code-units') return undefined
  try { return advisoryEvidenceReceiptFromPage({ path: page.path, oid: page.oid, content: page.text,
    offset: page.page.offset, totalCharacters: page.page.totalCharacters, offsetUnit: page.page.offsetUnit }) }
  catch { return undefined }
}

/** A native receipt must contain the full method, schema and pinned input.
 * A status-only projection can never establish initial request consumption.
 */
export function isCompleteNativeReviewRequest(read, expected) {
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  return record(read) && (read.view === undefined || read.view === 'full')
    && typeof read.prompt === 'string' && read.prompt.trim().length > 0
    && record(read.schema) && Object.keys(read.schema).length > 0
    && record(read.input) && Array.isArray(read.input.pins) && read.input.pins.length > 0
    && (!expected?.evidenceReuse?.reads?.length || isDeepStrictEqual(read.evidenceReuse, expected.evidenceReuse))
}
