/** Host-neutral bounded selectors and interpretation of derived media evidence.
 * This is neither a review scheduler nor a second source of Design facts. */
export interface MediaFrameSelector {
  readonly time: number
  readonly crop?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}
export interface MediaInspectionRequest {
  readonly project: string
  readonly checkpoint: string
  readonly path: string
  readonly videoStream?: number
  readonly audioStream?: number
  readonly frames?: readonly MediaFrameSelector[]
  readonly audio?: { readonly start: number; readonly end: number }
}
// Bound text readers can evaluate saved requirements, never the actual media.
export const TEXT_REVIEW_GUIDANCE = 'This review has text only. File references, metadata, transcripts and playback controls cannot prove what was seen or heard. Mark any dependent media claim unverified, state the limitation and continue reviewing supported facts. Never upload media or start another model client.'

export const MEDIA_REVIEW_GUIDANCE = [
  'Binary metadata, file existence, hashes, HTML image tags, a transcript and successful playback controls do not prove that media content was seen or heard.',
  'For a consequential media claim, use the native Host\'s existing media tools to obtain bounded derived evidence at the review\'s exact project/checkpoint/path. Start with the affected time span and references; do not decode or submit every asset by default. No decoder/model capability is implied by a filename or Kit.',
  'Keep source object identity, actual decoded frame PTS, crop/resize and audio interval/resampling with each derivative. These are disposable inspection artifacts, not independent KAG sources or accepted Design facts. A derivative from different bytes or another baseline cannot support this review.',
  'Read actual image pixels with native image tools and audio with a verified native listening capability. Preparing, decoding or delivering a derivative is not model inspection, human acceptance or permission to change Design. If audio cannot be heard, say so; subtitles/waveforms are not listening evidence. Never start another model client or upload media to obtain missing capabilities.',
  'Cite the source locator, actual time/region and inspected evidence with a finding. Separate decoded coverage from inspected coverage. Sparse frames support only those frames; they cannot certify temporal continuity, occlusion, all-frame text coverage, lip sync or the whole film. A cropped image cannot establish unchanged pixels outside that crop. A sampled mismatch may justify a finding; no sampled mismatch cannot prove absence.',
  'If evidence is unavailable, unsupported, outside the inspected scope or over an operation budget, retain that concrete limitation. Continue useful saved-design review without fabricating a media PASS, changing user policy, creating a gate or forcing synchronous review. Existing GRA pins, typed result, stale fencing and advisory-only authority remain unchanged.',
].join('\n')

function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw new Error('Invalid media inspection declaration')
  return value as Record<string, unknown>
}
function time(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 86_400) throw new Error('Media time must be finite seconds in 0..86400')
  return value
}
export function mediaInspectionRequest(input: unknown): MediaInspectionRequest {
  const v = object(input, ['project', 'checkpoint', 'path', 'frames', 'audio', 'videoStream', 'audioStream'])
  if (typeof v.project !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(v.project)) throw new Error('Exact media project pin required')
  if (typeof v.checkpoint !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(v.checkpoint)) throw new Error('Exact media checkpoint required')
  if (typeof v.path !== 'string' || v.path.length > 4096 || /[\\:\u0000-\u001f\u007f]/u.test(v.path)
    || v.path.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) throw new Error('Media path must be Design Files-relative')
  let frames: MediaFrameSelector[] | undefined
  for (const field of ['videoStream','audioStream']) if(v[field]!==undefined && (!Number.isSafeInteger(v[field]) || Number(v[field])<0 || Number(v[field])>63)) throw new Error('Media stream index must be an explicit input index in0..63')
  if (v.frames !== undefined) {
    if (!Array.isArray(v.frames) || !v.frames.length || v.frames.length > 8) throw new Error('Request 1..8 explicit frame times per inspection')
    frames = v.frames.map(raw => {
      const f = object(raw, ['time', 'crop'])
      let crop: MediaFrameSelector['crop']
      if (f.crop !== undefined) {
        const c = object(f.crop, ['x', 'y', 'width', 'height'])
        for (const key of ['x', 'y', 'width', 'height']) if (!Number.isSafeInteger(c[key]) || Number(c[key]) < (key === 'x' || key === 'y' ? 0 : 1) || Number(c[key]) > 16384) throw new Error('Invalid media crop rectangle')
        crop = c as unknown as NonNullable<MediaFrameSelector['crop']>
      }
      return { time: time(f.time), ...(crop ? { crop } : {}) }
    })
  }
  let audio: MediaInspectionRequest['audio']
  if (v.audio !== undefined) {
    const a = object(v.audio, ['start', 'end']), start = time(a.start), end = time(a.end)
    if (end <= start || end - start > 30) throw new Error('Request an explicit audio interval of at most 30 seconds')
    audio = { start, end }
  }
  return { project: v.project, checkpoint: v.checkpoint, path: v.path,
    ...(v.videoStream!==undefined?{videoStream:Number(v.videoStream)}:{}),...(v.audioStream!==undefined?{audioStream:Number(v.audioStream)}:{}),
    ...(frames ? { frames } : {}), ...(audio ? { audio } : {}) }
}
