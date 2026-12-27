import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { sidebarIcon } from './sidebar-icon.tsx'
import type { ComponentNode } from './dsl.ts'
import type { DesignData, RenderOptions } from './interpreter.ts'
import { PanelRecordHeader, PanelWorkspace, PanelWorkspaceSidebar, PanelWorkspaceChoice } from './panel-workspace.tsx'
import { LivePreview, type PreviewViewportMode } from './live-preview.tsx'
import { PanelSelect } from './panel-select.tsx'
import { previewVariables, previewValue, previewRecord, inlinePreviewStylesheet } from './preview-tokens.ts'
import { confinedEditableArtifact } from './text-artifact-edit.ts'
import { useHtmlImageContents } from './client/panels/artifact-html-images.ts'
import { usePanelI18n } from './panel-i18n.tsx'
import { PanelContentState } from './panel-content-state.tsx'

const missingImage = async () => ({ found: false, mediaType: 'image/png' as const, base64: '', byteLength: 0 })

/** A Bundle supplies only data bindings. This component owns safe preview
 * transport and composition, never the product's palettes or field names. */
export function PreviewWorkspace({ node, data, options, children }: {
  node: ComponentNode; data: DesignData; options?: RenderOptions; children?: ReactNode
}) {
  const config = node.live_preview!, { t } = usePanelI18n()
  const record = previewRecord(data, config), inline = config.adjustments === 'inline'
  const raw = previewValue(record, config.file_path)
  const path = typeof raw === 'string' && options?.skill && confinedEditableArtifact(raw, options.skill) && /\.html?$/i.test(raw) ? raw : undefined
  const stylesheet = config.stylesheet && options?.skill && confinedEditableArtifact(config.stylesheet, options.skill) ? config.stylesheet : undefined
  const titleValue = config.title_path && previewValue(record, config.title_path)
  const title = typeof titleValue === 'string' && titleValue ? titleValue : node.title ?? t('preview')
  const description = config.description_path && previewValue(record, config.description_path)
  const [reload, setReload] = useState(0), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState<{ path: string; html: string; hasContent: boolean }>()
  const [tuning, setTuning] = useState(false)
  const [viewportMode, setViewportMode] = useState<PreviewViewportMode>('fit-width')
  const [original, setOriginal] = useState<Record<string, unknown>>()
  // Capture once per mounted workspace; later save echoes must not replace the
  // initial palette with a user-selected preset. Do not manufacture absent data.
  useEffect(() => {
    if (original || !(config.restore_paths ?? []).some(binding => previewValue(data, binding) !== undefined)) return
    setOriginal(Object.fromEntries((config.restore_paths ?? []).map(binding => [binding, structuredClone(previewValue(data, binding))])))
  }, [data, config.restore_paths, original])
  const generation = path ? options?.artifactFiles?.[path] : undefined
  const cssGeneration = stylesheet ? options?.artifactFiles?.[stylesheet] : undefined
  useEffect(() => {
    let live = true
    setFailed(false)
    if (!path || !options?.readArtifact) { setLoaded(undefined); setBusy(false); return }
    setBusy(true)
    void Promise.all([options.readArtifact(path), stylesheet ? options.readArtifact(stylesheet) : Promise.resolve({ found: false, content: '' })]).then(([html, css]) => {
      if (!live) return
      if (html.found) setLoaded({ path, hasContent: html.content.trim() !== '',
        html: css.found ? inlinePreviewStylesheet(html.content, css.content) : html.content })
      else { setLoaded(undefined); setFailed(true) }
    }).catch(() => { if (live) { setLoaded(undefined); setFailed(true) } }).finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [path, stylesheet, generation, cssGeneration, options?.readArtifact, options?.sourceRevision, options?.collapseToken, reload])
  // Additional image artifacts stay inside the owning Bundle. The host remains
  // the authority for file reads; an HTML reference grants no cross-Bundle access.
  const readBinary = useCallback<NonNullable<RenderOptions['readBinaryArtifact']>>(async file =>
    options?.skill && confinedEditableArtifact(file, options.skill) && options.readBinaryArtifact ? options.readBinaryArtifact(file) : missingImage(),
  [options?.skill, options?.readBinaryArtifact])
  const contents = useHtmlImageContents(path ? [{ id: 'preview', path }] : [],
    { preview: path && loaded?.path === path ? loaded.html : null }, readBinary, options?.collapseToken, options?.artifactFiles)
  // Judge the source before CSS/image transport adds its own markup.
  const hasContent = loaded?.path === path && loaded?.hasContent === true
  const editable = options?.editable === true && Boolean(options.onPanelUpdate)
  useEffect(() => { if (!editable) setTuning(false) }, [editable])
  const apply = (values: Record<string, unknown>) => { if (editable) options?.onPanelUpdate?.(structuredClone(values)) }
  const swatches = (values: Record<string, unknown>) => <span className="dsh-preview-swatches" aria-hidden="true">{(config.swatch_paths ?? []).map(binding =>
    <i key={binding} style={{ backgroundColor: typeof values[binding] === 'string' ? values[binding] as string : 'transparent' }} />)}</span>
  const presets = <PanelWorkspaceSidebar icon={sidebarIcon(node.sidebar_icon)} title={node.title ?? t('previewPresets')}>
    {original ? <PanelWorkspaceChoice title={t('previewOriginal')} disabled={!editable} onChoose={() => apply(original)} /> : null}
    {(config.presets ?? []).map(preset => {
      const selected = Object.entries(preset.values).every(([binding, value]) => previewValue(data, binding) === value)
      return <PanelWorkspaceChoice key={preset.id} title={preset.title} description={preset.description} selected={selected} disabled={!editable} onChoose={() => apply(preset.values)}>
        {swatches(preset.values)}
      </PanelWorkspaceChoice>
    })}
  </PanelWorkspaceSidebar>
  const selectedPreset = (config.presets ?? []).find(preset => Object.entries(preset.values).every(([binding, value]) => previewValue(data, binding) === value))
  const content = <>
    <PanelRecordHeader placement="workspace" className="dsh-preview-toolbar"><strong>{title}</strong>
      <PanelSelect aria-label={t('previewSize')} value={viewportMode} disabled={!hasContent}
        options={[{ value: 'fit-width', label: t('fitWidth') }, { value: 'actual-size', label: t('previewActualSize') }]}
        onValueChange={value => setViewportMode(value as PreviewViewportMode)} />
      <button type="button" disabled={!path || busy} onClick={() => setReload(value => value + 1)}>{busy ? t('refreshing') : t('refresh')}</button>
      {!inline && options?.onPanelUpdate ? <button type="button" disabled={!editable} aria-expanded={editable && tuning} onClick={() => setTuning(value => !value)}>{t('previewAdjust')}</button> : null}
    </PanelRecordHeader>
    {typeof description === 'string' && description ? <p className="dsh-preview-description">{description}</p> : null}
    <div className="dsh-preview-main" aria-busy={busy}>
      {hasContent && contents.preview ? <LivePreview html={contents.preview} variables={previewVariables(data, config.tokens)} title={title} designWidth={config.design_width} viewportMode={viewportMode} />
        : <PanelContentState kind="preview" state={raw && !path || failed ? 'error' : busy ? 'loading' : path && !options?.readArtifact ? 'unavailable' : 'empty'}
          message={raw && !path ? t('invalidDocumentPath') : failed || path && !options?.readArtifact ? t('documentUnavailable') : busy ? t('refreshing') : node.description ?? t('emptyContent')} />}
      {inline || editable && tuning ? <aside className="dsh-preview-adjustments" data-layout={inline ? 'inline' : undefined} aria-label={t('previewAdjust')}>
        <header><strong>{t('previewAdjust')}</strong>{!inline ? <button type="button" onClick={() => setTuning(false)}>{t('close')}</button> : null}</header>
        <div>{inline && (config.presets?.length || original) ? <div className="dsh-preview-preset-control">
          {config.presets?.length ? <PanelSelect aria-label={t('previewPresets')} placeholder={t('previewChoosePreset')} value={selectedPreset?.id ?? ''} disabled={!editable}
            options={config.presets.map(preset => ({ value: preset.id, label: preset.title,
              swatches: (config.swatch_paths ?? []).map(binding => typeof preset.values[binding] === 'string' ? preset.values[binding] as string : 'transparent') }))}
            onValueChange={id => { const preset = config.presets?.find(item => item.id === id); if (preset) apply(preset.values) }} /> : null}
          {original ? <button type="button" title={t('previewOriginal')} disabled={!editable} onClick={() => apply(original)}>{t('previewReset')}</button> : null}
        </div> : null}{children}</div>
        <footer><p>{t('previewRegenerateHint')}</p>{options?.onSaveAndContinue ? <button type="button" disabled={!editable} onClick={options.onSaveAndContinue}>{t('previewRegenerate')}</button> : null}</footer>
      </aside> : null}
    </div>
  </>
  return <div className="dsh-preview-workspace" data-adjustments={inline ? 'inline' : undefined}>{inline ? content : <PanelWorkspace guidance={node.guidance} autoSaveId={`preview:${node.id}`} sidebar={presets}>{content}</PanelWorkspace>}</div>
}
