import { useCallback, useMemo, useRef } from 'react'
import { parse, serialize, type DefaultTreeAdapterMap } from 'parse5'
import type { SkillPanelProps } from './shared.ts'
import type { BinaryArtifactRead } from './shared.ts'
import type { RenderOptions } from '../../interpreter.ts'
import { usePanelI18n } from '../../panel-i18n.tsx'
import { useTextArtifactContents, type TextArtifactEntry } from './artifact-text-hydration.ts'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']
// Match the existing binary RPC's supported lower-case extensions.
const IMAGE_EXTENSION = /\.(?:png|jpe?g|webp)$/u

/** Resolve only relative image references, without allowing traversal above Design Files. */
export function projectImagePath(htmlPath: string, source: string, rootDepth = 0): string | undefined {
  let relative: string
  try { relative = decodeURIComponent(source.split(/[?#]/u)[0] ?? '') } catch { return undefined }
  if (!relative || /^[\/\\]/u.test(relative) || /[:\\\u0000-\u001f]/u.test(relative)) return undefined
  const parts = htmlPath.split('/').slice(0, -1)
  for (const part of relative.split('/')) {
    if (part === '..') { if (parts.length <= rootDepth) return undefined; parts.pop() }
    else if (part !== '.' && part !== '') parts.push(part)
  }
  const path = parts.join('/')
  return IMAGE_EXTENSION.test(path) ? path : undefined
}

/** Static references stay inside the HTML artifact's own Bundle namespace. */
export function bundleImagePath(htmlPath: string, source: string): string | undefined {
  if (!htmlPath.includes('/') || /[\\:\u0000-\u001f\u007f]/u.test(htmlPath)
    || htmlPath.split('/').some(part => !part || part === '.' || part === '..')) return
  const file = projectImagePath(htmlPath, source, 1)
  return file && !/[\u007f]/u.test(file) ? file : undefined
}

/** Same operation limit as the existing binary ports; never a project limit. */
const STATIC_IMAGE_FILE_BYTES = 10 * 1024 * 1024
/** Data-URL text written into one preview, counting repeated img occurrences. */
export const STATIC_IMAGE_URL_TEXT_BYTES = 32 * 1024 * 1024

/** Container/transport checks, not a claim that an image's pixels decode. */
export function staticImageDataUrl(path: string, result: BinaryArtifactRead): string | undefined {
  const expected = /\.png$/u.test(path) ? 'image/png' : /\.jpe?g$/u.test(path) ? 'image/jpeg'
    : /\.webp$/u.test(path) ? 'image/webp' : undefined
  const { base64, byteLength } = result
  if (!result.found || !expected || result.mediaType !== expected || !Number.isSafeInteger(byteLength)
    || byteLength <= 0 || byteLength > STATIC_IMAGE_FILE_BYTES || base64.length % 4 !== 0
    || base64.length > Math.ceil(STATIC_IMAGE_FILE_BYTES / 3) * 4
    || /[^A-Za-z0-9+/=]/u.test(base64)) return
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  if (base64.indexOf('=') !== -1 && base64.indexOf('=') !== base64.length - padding
    || base64.length / 4 * 3 - padding !== byteLength) return
  let header: string
  try { header = atob(base64.slice(0, 48)) } catch { return }
  const has = (...bytes: number[]) => bytes.every((byte, index) => header.charCodeAt(index) === byte)
  const valid = expected === 'image/png' ? has(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    : expected === 'image/jpeg' ? has(0xff, 0xd8, 0xff)
      : header.length >= 12 && header.slice(0, 4) === 'RIFF' && header.slice(8, 12) === 'WEBP'
  return valid ? `data:${expected};base64,${base64}` : undefined
}

function images(node: Node): Element[] {
  const own = 'tagName' in node && node.tagName === 'img' ? [node as Element] : []
  return 'childNodes' in node ? own.concat(node.childNodes.flatMap(images)) : own
}

/** Parse without browser resource execution; only the preview projection is changed. */
export function prepareHtmlImages(path: string, html: string, options?: { sameBundle?: boolean }) {
  const doc = parse(html)
  const refs = images(doc).flatMap(element => {
    const src = element.attrs.find(attr => attr.name === 'src')
    const file = src === undefined ? undefined : (options?.sameBundle ? bundleImagePath : projectImagePath)(path, src.value)
    const originalAlt = element.attrs.find(attr => attr.name === 'alt')?.value
    return src === undefined || file === undefined ? [] : [{ element, src, file, originalAlt }]
  })
  const uses = new Map<string, number>()
  for (const { file } of refs) uses.set(file, (uses.get(file) ?? 0) + 1)
  let previous: readonly (string | null | undefined)[] | undefined
  let previousLabels = ''
  let rendered = html
  return {
    paths: [...new Set(refs.map(ref => ref.file))],
    uses,
    render(contents: Readonly<Record<string, string | null>>, labels?: { loading: string; unavailable: string }): string {
      if (refs.length === 0) return html
      const values = refs.map(ref => contents[ref.file])
      const labelKey = JSON.stringify(labels)
      if (previous !== undefined && labelKey === previousLabels && values.every((value, index) => value === previous![index])) return rendered
      previous = values
      previousLabels = labelKey
      for (const { element, src, file, originalAlt } of refs) {
        src.value = contents[file] ?? ''
        // Select the ordinary fallback for this static image projection.
        element.attrs = element.attrs.filter(attr => attr.name !== 'srcset' && attr.name !== 'data-design-missing-image')
        if (!contents[file]) element.attrs.push({ name: 'data-design-missing-image', value: file })
        if (labels) {
          element.attrs = element.attrs.filter(attr => attr.name !== 'alt')
          const alt = contents[file] ? originalAlt : `${originalAlt ?? file.split('/').at(-1)} — ${contents[file] === null ? labels.unavailable : labels.loading}`
          if (alt !== undefined) element.attrs.push({ name: 'alt', value: alt })
        }
      }
      rendered = serialize(doc)
      return rendered
    },
  }
}

/**
 * Images hydrate independently from valid HTML using the existing file hook.
 * No image miss can make a readable Page unavailable; hashes, cancellation,
 * deduplication and bounded retries are owned by the shared hydration mechanism.
 */
export function useHtmlImageContents(
  entries: readonly TextArtifactEntry[],
  htmls: Readonly<Record<string, string | null>>,
  readBinary: SkillPanelProps['readBinaryArtifact'],
  originalState: unknown,
  files?: Readonly<Record<string, string>>,
  staticDocument?: { loading: string; unavailable: string; refreshKey?: string },
): Readonly<Record<string, string | null>> {
  const projections = useRef(new Map<string, {
    path: string; html: string; sameBundle: boolean; projection: ReturnType<typeof prepareHtmlImages>
  }>())
  const active = new Set(entries.map(entry => entry.id))
  for (const id of projections.current.keys()) if (!active.has(id)) projections.current.delete(id)
  for (const { id, path } of entries) {
    const html = htmls[id]
    if (typeof html !== 'string') { projections.current.delete(id); continue }
    const previous = projections.current.get(id)
    if (previous?.path !== path || previous.html !== html || previous.sameBundle !== !!staticDocument) {
      projections.current.set(id, { path, html, sameBundle: !!staticDocument, projection: prepareHtmlImages(path, html, { sameBundle: !!staticDocument }) })
    }
  }
  const paths = [...new Set([...projections.current.values()].flatMap(value => value.projection.paths))]
  const uses = new Map<string, number>()
  for (const { projection } of projections.current.values()) for (const [file, count] of projection.uses) uses.set(file, (uses.get(file) ?? 0) + count)
  const policyKey = staticDocument ? JSON.stringify([staticDocument.refreshKey, paths.map(path => [path, uses.get(path)])]) : undefined
  // This is a per-projection text budget and a serial adapter only. The existing
  // text hook remains the single owner of caching, retries and cancellation.
  const budget = useMemo(() => ({ charges: new Map<string, { version?: string; cost: number }>(), tail: Promise.resolve() }), [readBinary, policyKey])
  const latestFiles = useRef(files)
  latestFiles.current = files
  const confined = !!staticDocument
  const read = useCallback(async (path: string, signal?: AbortSignal) => {
    const version = latestFiles.current?.[path]
    const currentCharge = () => { const value = budget.charges.get(path); return value?.version === version ? value?.cost ?? 0 : 0 }
    const currentTotal = () => [...budget.charges].reduce((sum, [file, value]) => sum + (value.version === latestFiles.current?.[file] ? value.cost : 0), 0)
    if (confined && !currentCharge() && currentTotal() >= STATIC_IMAGE_URL_TEXT_BYTES) return { found: false, content: '', retryable: false }
    const result = await readBinary(path)
    if (signal?.aborted || confined && version !== latestFiles.current?.[path]) return { found: false, content: '' }
    if (confined) {
      if (!result.found) return { found: false, content: '' }
      const content = staticImageDataUrl(path, result)
      if (!content) return { found: false, content: '', retryable: false }
      const cost = content.length * (uses.get(path) ?? 1)
      const total = currentTotal() - currentCharge() + cost
      if (total > STATIC_IMAGE_URL_TEXT_BYTES) return { found: false, content: '', retryable: false }
      budget.charges.set(path, { version, cost })
      return { found: true, content }
    }
    return result.found && ['image/png', 'image/jpeg', 'image/webp'].includes(result.mediaType)
      ? { found: true, content: `data:${result.mediaType};base64,${result.base64}` }
      : { found: false, content: '' }
  // The use counts are captured by policyKey; unrelated inventory polling must
  // not restart a reader or a valid image.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readBinary, confined, budget])
  const readSerial = useCallback((path: string, signal: AbortSignal) => {
    const next = budget.tail.then(() => signal.aborted ? { found: false, content: '' } : read(path, signal))
    budget.tail = next.then(() => {}, () => {})
    return next
  }, [budget, read])
  const data = useTextArtifactContents(paths.map(path => ({ id: path, path })), read, originalState, files, confined ? readSerial : undefined)
  return Object.fromEntries(Object.entries(htmls).map(([id, html]) =>
    [id, projections.current.get(id)?.projection.render(data, staticDocument) ?? html]))
}

const NO_FILES: Readonly<Record<string, string>> = Object.freeze({})
const NO_BINARY: SkillPanelProps['readBinaryArtifact'] = async () => ({ found: false, mediaType: 'image/png', base64: '', byteLength: 0 })

/** Same static HTML adapter for record references, documents and report readers. */
export function useStaticHtmlImages(path: string | undefined, html: string | undefined, options?: RenderOptions, refresh?: unknown): string | undefined {
  const { t } = usePanelI18n()
  const allowed = !!path && (!options?.skill || path.startsWith(`${options.skill}/`))
  const contents = useHtmlImageContents(path && html !== undefined ? [{ id: 'static', path }] : [],
    html === undefined ? {} : { static: html }, options?.readBinaryArtifact ?? NO_BINARY,
    [options?.sourceRevision, options?.collapseToken, refresh],
    allowed && options?.readBinaryArtifact ? options.artifactFiles ?? NO_FILES : NO_FILES,
    { loading: t('artifactReading'), unavailable: t('artifactNotReadable'), refreshKey: JSON.stringify([options?.collapseToken, refresh]) })
  return typeof contents.static === 'string' ? contents.static : html
}
