import { useEffect, useState } from 'react'
import type { RenderOptions } from './interpreter.ts'
import { panelText } from './panel-i18n.tsx'
import { NativeMediaPlayback, type MediaExcerpt } from './native-media-playback.tsx'
import { PanelContentState } from './panel-content-state.tsx'

/** Selection is view state. No media request is made until the user opens a file. */
export function ArtifactGallery({ paths, options, currentPath, excerpt }: { paths: readonly string[]; options?: RenderOptions; currentPath?: string; excerpt?: MediaExcerpt }) {
  const [localPath, setPath] = useState<string>()
  const path = currentPath ?? localPath
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ path?: string; loading?: boolean; text?: string; url?: string; mediaType?: string; error?: string }>({})
  const version = path ? options?.artifactFiles?.[path] : undefined
  useEffect(() => {
    const controller = new AbortController()
    if (!path || !paths.includes(path)) { setResult({}); return }
    const selected = path
    setResult({ path: selected, loading: true })
    void (async () => {
      if (!version) throw Error(panelText('galleryArtifactMissing', options?.locale))
      if (/\.(?:mp4|m4v|mov|webm|mp3|wav|ogg)$/iu.test(selected)) {
        if (!options?.resolveMediaArtifact) throw Error(panelText('mediaHostUnavailable', options?.locale))
        const media = await options.resolveMediaArtifact(selected, controller.signal)
        if (!media.found || !media.url || !media.mediaType) throw Error(panelText('galleryArtifactMissing', options?.locale))
        return { path: selected, url: media.url, mediaType: media.mediaType }
      }
      if (/\.(?:png|jpe?g|webp|pdf)$/iu.test(selected) && options?.readBinaryArtifact) {
        const binary = await options.readBinaryArtifact(selected)
        if (!binary.found) throw Error(panelText('galleryArtifactMissing', options?.locale))
        return { path: selected, url: `data:${binary.mediaType};base64,${binary.base64}`, mediaType: binary.mediaType }
      }
      // Unknown binaries never go through the UTF-8 reader.
      if (!/\.(?:txt|md|json|ya?ml|xml|bpmn|html?|svg|csv|log)$/iu.test(selected)) throw Error(panelText('mediaFormatUnavailable', options?.locale))
      const text = await options?.readArtifact?.(selected)
      if (!text?.found) throw Error(panelText('galleryArtifactUnreadable', options?.locale))
      return { path: selected, text: text.content }
    })().then(value => { if (!controller.signal.aborted) setResult(value) }, error => {
      if (!controller.signal.aborted) setResult({ path: selected, error: String(error.message ?? error) })
    })
    return () => controller.abort()
  }, [path, version, attempt, options?.resolveMediaArtifact, options?.readArtifact, options?.readBinaryArtifact, paths.join('\0')])
  const failPlayback = () => setResult(previous => previous.path === path && previous.url === result.url ? { ...previous, url: undefined, error: panelText('mediaPlaybackUnavailable', options?.locale) } : previous)
  const visible = result.path === path
  return <section className="dsh-design-artifact-gallery">
    {currentPath === undefined ? <div className="dsh-design-artifact-list">{paths.map(file => <button key={file} type="button" aria-pressed={path === file}
      onClick={() => { if (path === file) retry(value => value + 1); else setPath(file) }} disabled={options?.artifactFiles?.[file] === undefined}>{file.split('/').pop() ?? file}</button>)}</div> : null}
    {path && visible ? <div className="dsh-design-artifact-preview">
      <strong>{path}</strong>
      {result.loading ? <PanelContentState state="loading" message={panelText('refreshing', options?.locale)} />
        : result.error ? <PanelContentState state="error" message={result.error} />
          : result.url ? result.mediaType?.startsWith('video/') ? <NativeMediaPlayback key={result.url} url={result.url} kind='video' excerpt={excerpt} locale={options?.locale} onError={failPlayback}/>
            : result.mediaType?.startsWith('audio/') ? <NativeMediaPlayback key={result.url} url={result.url} kind='audio' excerpt={excerpt} locale={options?.locale} onError={failPlayback}/>
              : result.mediaType === 'application/pdf' ? <iframe src={result.url} title={path} /> : <img src={result.url} alt={path} loading="lazy" onError={failPlayback} />
            : <pre>{result.text ?? ''}</pre>}
    </div> : null}
  </section>
}
