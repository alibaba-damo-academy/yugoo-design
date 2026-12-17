/** Same compact model output schema for native and DSH clarity evaluators. */
const dimension = Object.freeze({ type: 'object', additionalProperties: false,
  required: ['evidence', 'score'], properties: { evidence: { type: 'string' }, score: { type: 'integer' } } })
export const DESIGN_CLARITY_OUTPUT_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['u', 's', 't', 'summary'],
  properties: { u: dimension, s: dimension, t: dimension, summary: { type: 'string' }, nextGap: { type: 'string' } },
})
