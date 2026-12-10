import { modelTextResult } from './model-response.mjs'

// A conservative preload target for the complete escaped MCP envelope, not a
// universal Host limit. Required methods/schema/pins are never truncated.
export const REVIEW_INITIAL_CONTEXT_MAX_BYTES = 48 * 1024
export const REVIEW_REQUEST_READ_GUIDANCE = 'The reviewer must receive a parseable full design_read_review response containing the complete prompt, schema and input pins before investigation or binding. Any supplied original-evidence fields must also be complete, including evidenceReuse.reads content and its source and range pins; summary counters alone are not the supplied original evidence. A successful tool call, status view or truncated/wrapped body is not consumption proof. For a new unbound request explicitly marked dispatchSource="automatic-publication", revisionChanged:true or superseded:true means stop before investigation or binding and report the obsolete request without a result, replacement or changed pins. This does not stop an already bound reviewer or change explicit manual historical and source-unknown execution. If required material is missing, stop and report the transport failure to the parent; do not investigate, submit, repeat model attempts or claim READ_OK.'

export function fullReviewProjection(request, revisionChanged = false, superseded = false) {
  const { knowledge, ...rest } = request
  return { ...rest, ...(knowledge ? { knowledge: Object.fromEntries(Object.entries(knowledge).filter(([key]) => key !== 'graph')) } : {}),
    revisionChanged, superseded }
}

export const reviewRequestBytes = request => Buffer.byteLength(JSON.stringify(modelTextResult(fullReviewProjection(request))))

/** Prefer locators, then complete revalidated reads that actually fit. A skipped
 * range remains available through the ordinary pinned reader; it is no hit. */
export function fitReviewRequestContext(request, { promptFor, relatedSources, renderRelatedSources, reusedEvidence, structuredEvidence = false }) {
  const make = (locators, evidence) => ({ ...request, prompt: promptFor(locators, evidence),
    // Keep legacy prompt transport unless the caller explicitly opts in. In
    // structured mode promptFor still sees the selected evidence and can point
    // to the complete field without serializing its original text a second time.
    ...(evidence?.reads.length ? { evidenceReuse: structuredEvidence ? evidence : { stats: evidence.stats } } : {}) })
  const fits = value => reviewRequestBytes(value) <= REVIEW_INITIAL_CONTEXT_MAX_BYTES
  const locators = relatedSources ? renderRelatedSources(relatedSources, text => fits(make(text))) : ''
  let result = make(locators)
  if (!reusedEvidence?.reads.length) return result
  const reads = []
  // Small complete observations first; do not shorten source ranges or their pins.
  for (const read of [...reusedEvidence.reads].sort((a, b) => Buffer.byteLength(JSON.stringify(a)) - Buffer.byteLength(JSON.stringify(b)))) {
    const evidence = { ...reusedEvidence, reads: [...reads, read], stats: { ...reusedEvidence.stats,
      hits: reads.length + 1, unselected: reusedEvidence.stats.unselected + reusedEvidence.reads.length - reads.length - 1 } }
    const candidate = make(locators, evidence)
    if (fits(candidate)) { reads.push(read); result = candidate }
  }
  return result
}
