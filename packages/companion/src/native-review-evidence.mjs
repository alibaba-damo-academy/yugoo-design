/** A successfully returned page from one already bound native reviewer, never UI transcript rows. */
import { advisoryEvidenceReceiptFromPage } from '../../core/lib/index.js'

export function nativeReviewEvidenceReceipt(args, page, expected) {
  if (args?.action !== 'read' || args.project !== expected.projectId || args.checkpoint !== expected.checkpoint || !page) return undefined
  if (page.project !== expected.projectId || page.checkpoint !== expected.checkpoint || page.action !== 'read'
    || page.path !== args.path || page.found !== true || page.kind !== 'text'
    || page.page?.offset !== (args.offset ?? 0) || page.page?.offsetUnit !== 'utf16-code-units') return undefined
  try { return advisoryEvidenceReceiptFromPage({ path: page.path, oid: page.oid, content: page.text,
    offset: page.page.offset, totalCharacters: page.page.totalCharacters, offsetUnit: page.page.offsetUnit }) }
  catch { return undefined }
}
