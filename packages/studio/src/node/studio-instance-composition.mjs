/** Core-backed Studio adapters over trusted captures; no filesystem, installation or execution port. */
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { parseDocument, isMap, isSeq, isScalar, stringify } from 'yaml'
import { bundleDefinitionHash, composeDesignKitBundles, loadDesignBundle, loadDesignKit, parseFrontmatter, parseKitMounts, projectKitContentHash } from 'dsh-design-core'
import { STUDIO_SOURCE_MAX_BYTES, readStudioArchiveResource } from '../content-archive.ts'
import { finalizeStudioPanelPreview } from '../panel-preview.ts'

const MAX_TREE_BYTES = STUDIO_SOURCE_MAX_BYTES
const MAX_TREE_FILES = 4096
const MAX_CLOSURE_BYTES = 64 * 1024 * 1024
const MAX_CLOSURE_FILES = 16384
const pinOf = value => {
  if (!value || typeof value.name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value.name)
    || typeof value.version !== 'string' || !/^\d+\.\d+$/.test(value.version)) throw new Error('Studio composition requires exact content pins.')
  return { name: value.name, version: value.version }
}
const samePin = (a, b) => a.name === b.name
const sourceIdOf = value => {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error('Trusted Bundle source identity is required.')
  return value
}
const decode = bytes => {
  const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (value.includes('\0')) throw new Error('Studio definition text contains binary content.')
  return value
}
const entry = (path, content) => ({ path, base64: Buffer.from(content, 'utf8').toString('base64') })

/** The virtual filesystem never falls back to the host filesystem. */
function memorySource(entries, budget = { bytes: 0, files: 0 }) {
  if (!Array.isArray(entries) || entries.length > MAX_TREE_FILES) throw new Error('Studio source exceeds 4096 files.')
  const root = resolve('/studio-instance-memory', randomUUID()), files = new Map(), directories = new Set([''])
  let total = 0
  for (const item of entries) {
    const { path, base64 } = item ?? {}
    if (typeof path !== 'string' || !path || path.length > 1024 || /[\\:\u0000-\u001f\u007f]/u.test(path)
      || path.split('/').some(part => !part || ['.', '..', '.git', 'node_modules'].includes(part))
      || path.split('/').length > 32 || files.has(path) || typeof base64 !== 'string') throw new Error('Invalid or duplicate Studio source path.')
    const bytes = Buffer.from(base64, 'base64')
    if (bytes.toString('base64') !== base64) throw new Error('Studio source base64 is not canonical.')
    total += bytes.length
    if (total > MAX_TREE_BYTES) throw new Error('Studio source exceeds 64 MiB.')
    files.set(path, bytes)
    const parts = path.split('/')
    for (let count = 1; count < parts.length; count++) directories.add(parts.slice(0, count).join('/'))
  }
  if ([...files.keys()].some(path => directories.has(path))) throw new Error('Studio source file conflicts with a directory.')
  budget.bytes += total; budget.files += files.size
  if (budget.bytes > MAX_CLOSURE_BYTES || budget.files > MAX_CLOSURE_FILES) throw new Error('Studio composition exceeds its 64 MiB or 16384 file budget.')
  const keyOf = path => {
    const rel = relative(root, resolve(path))
    if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) throw new Error('Studio composition path escapes captured source.')
    return rel.split(sep).join('/')
  }
  const fs = {
    // Definitions stay text; resources retain their text/opaque projection and original bytes.
    async readText(path) { const bytes = files.get(keyOf(path)); return bytes === undefined ? undefined : bytes.toString('utf8') },
    async readBytes(path) { const bytes = files.get(keyOf(path)); return bytes === undefined ? undefined : Buffer.from(bytes) },
    async readResource(path) { const bytes = files.get(keyOf(path)); return bytes === undefined ? undefined : readStudioArchiveResource(path, bytes) },
    async listDir(path) {
      const key = keyOf(path), prefix = key ? `${key}/` : ''
      return [...new Set([...files.keys()].filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length).split('/')[0]))].sort()
    },
    async isDirectory(path) { return directories.has(keyOf(path)) },
    async realPath(path) { keyOf(path); return resolve(path) },
  }
  return { root, fs, entries: [...files].map(([path, bytes]) => ({ path, base64: bytes.toString('base64') })),
    text(path) { const bytes = files.get(path); if (bytes === undefined) throw new Error(`Missing Studio definition ${path}.`); return decode(bytes) } }
}

/** Edit only one top-level YAML scalar; comments and every other source byte survive. */
function scalarEdit(source, key, value, allowInsert = false) {
  const document = parseDocument(source)
  if (document.errors.length || !isMap(document.contents)) throw new Error('Studio requires one valid YAML mapping.')
  const node = document.get(key, true), encoded = JSON.stringify(value)
  if (node !== undefined) {
    if (!isScalar(node) || !node.range) throw new Error(`Studio cannot rewrite non-scalar ${key}.`)
    return source.slice(0, node.range[0]) + encoded + source.slice(node.range[1])
  }
  if (!allowInsert) throw new Error(`Missing required identity field ${key}.`)
  if (document.contents.flow) {
    const index = document.contents.range[0] + 1
    return source.slice(0, index) + `${key}: ${encoded}${document.contents.items.length ? ', ' : ''}` + source.slice(index)
  }
  const first = document.contents.items[0]?.key
  if (!first?.range) throw new Error('Studio cannot insert identity into an empty mapping.')
  const start = source.lastIndexOf('\n', first.range[0] - 1) + 1
  const indent = source.slice(start, first.range[0]), newline = source.includes('\r\n') ? '\r\n' : '\n'
  return source.slice(0, start) + `${indent}${key}: ${encoded}${newline}` + source.slice(start)
}

function projectRelationIdentifiers(source, from, to) {
  if (from === to || !source.trim()) return source
  const document = parseDocument(source)
  if (document.errors.length || !isMap(document.contents)) throw new Error('Studio cannot project malformed relations.yaml.')
  const relations = document.get('relations', true), edits = []
  const rebase = (node, separator) => {
    if (!isScalar(node) || typeof node.value !== 'string' || !node.range || !node.value.startsWith(`${from}${separator}`)) return
    edits.push({ start: node.range[0], end: node.range[1], value: JSON.stringify(to + node.value.slice(from.length)) })
  }
  if (isSeq(relations)) for (const relation of relations.items) {
    if (!isMap(relation)) continue
    for (const key of ['type', 'meaning', 'inverse']) rebase(relation.get(key, true), ':')
    for (const key of ['domain', 'range']) {
      const values = relation.get(key, true)
      if (isSeq(values)) for (const value of values.items) rebase(value, '/')
    }
  }
  // Replace only owned scalar spans; preserve comments, prose and unrelated bytes.
  for (const edit of edits.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.value + source.slice(edit.end)
  return source
}

function projectMindset(source, kit) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) throw new Error('Kit Mindset requires explicit YAML frontmatter.')
  let frontmatter = scalarEdit(match[1], 'name', kit.name)
  frontmatter = scalarEdit(frontmatter, 'version', kit.version)
  const frontStart = source.indexOf(match[1]), frontEnd = frontStart + match[1].length
  return source.slice(0, frontStart) + frontmatter + source.slice(frontEnd)
}

const engineering = new Set(['skills', 'node_modules', 'lib', 'dist', 'src', 'test', 'tests', 'scripts', '.git', '.cache', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'tsdown.config.ts'])

/** Keep installed nested Bundles with their Kit capture, outside the editable Kit files. */
export function captureStudioKitSources(kit, files) {
  if (!files.some(file => file.path.startsWith('skills/'))) return { files }
  const mounts = [], embedded = new Map()
  for (const skill of kit.skills) {
    const name = skill.catalogName ?? skill.name, version = String(skill.version)
    const path = skill.resourceRoot && kit.sourceRoot ? relative(kit.sourceRoot, skill.resourceRoot).split(sep).join('/') : `skills/${skill.name}`
    if (!path.startsWith('skills/') || embedded.has(name)) throw new Error('Ambiguous embedded Bundle source.')
    const prefix = path + '/'
    const captured = files.filter(file => file.path.startsWith(prefix)).map(file => ({ path: file.path.slice(prefix.length), base64: file.base64 }))
    mounts.push({ bindingKey: skill.name, name, version })
    embedded.set(name, { version, files: captured, sourceId: sourceIdOf(skill.sourceId ?? kit.sourceId) })
  }
  const owned = files.filter(file => !engineering.has(file.path.split('/')[0]))
  if (!owned.some(file => file.path === 'kit.yaml')) owned.push(entry('kit.yaml', stringify({ version: 1, mounts })))
  return { files: owned, resolveEmbedded(pin) {
    const selected = embedded.get(pin.name)
    if (selected?.version !== pin.version) throw new Error(`Missing embedded Bundle ${pin.name}@${pin.version}.`)
    return selected
  } }
}

/**
 * trusted.listBundles(): Promise<Pin[]>; trusted.captureBundle(pin): {files,sourceId};
 * trusted.captureKit(pin): {files,title?}. Captures are exact, host-selected sources.
 * composition.loadKit uses resolveBundle(pin) to read the retained mounted sources.
 * Optional trusted.preview overrides the default Core-backed retained-source preview.
 * Returned catalog/composition match createStudioInstances; there is no legacy-tree fallback.
 */
export function createStudioInstanceAdapters(trusted) {
  if (!trusted || !['listBundles', 'captureBundle', 'captureKit'].every(key => typeof trusted[key] === 'function')) throw new Error('Trusted independent catalog capture ports are required.')
  const loadBundle = async (files, sourceId, expected, budget) => {
    const source = memorySource(files, budget)
    for (const path of ['skill.yaml', 'SKILL.md', 'schema.yaml', 'validation.yaml']) source.text(path)
    const content = await loadDesignBundle(source.fs, { rootDir: source.root, sourceId: sourceIdOf(sourceId), current: true }, { name: pinOf(expected).name })
    return { source, content }
  }
  const compileKit = async ({ kit, kitFiles, mounts, resolveBundle }, onBundle) => {
    const expected = pinOf(kit), budget = { bytes: 0, files: 0 }, source = memorySource(kitFiles, budget)
    const declared = parseKitMounts(source.text('kit.yaml'))
    const selected = mounts.map(mount => ({ bindingKey: mount.bindingKey, ...pinOf(mount.bundle ?? mount) }))
    const membership = mounts => mounts.map(({ bindingKey, name }) => ({ bindingKey, name }))
    // Source versions are provenance; identity, runtime binding and order remain authoritative.
    if (JSON.stringify(membership(declared)) !== JSON.stringify(membership(selected))) throw new Error('Selected mounts differ from authoritative kit.yaml.')
    const loaded = await loadDesignKit(source.fs, source.root, { sourceId: `local:kit:${expected.name}`, current: true, resolveBundle: async pin => {
      if (!declared.some(mount => samePin(mount, pin))) throw new Error('Core requested an undeclared Bundle.')
      const capture = await resolveBundle(pin)
      if (!capture) throw new Error(`Missing exact Bundle ${pin.name}@${pin.version}.`)
      const resolved = await loadBundle(capture.files, capture.sourceId, pin, budget)
      onBundle?.(pin, resolved)
      return resolved.content
    } })
    if (!samePin({ name: loaded.name, version: String(loaded.version) }, expected)) throw new Error('Kit source identity differs from its exact pin.')
    return loaded
  }
  const captureKit = async (value, onBundle) => {
    const kit = pinOf(value), raw = await trusted.captureKit(kit), source = memorySource(raw.files)
    if (source.entries.some(file => file.path.startsWith('skills/'))) throw new Error('Kit capture must not contain embedded Bundle trees.')
    const mounts = parseKitMounts(source.text('kit.yaml'))
    const compiled = await compileKit({ kit, kitFiles: source.entries, mounts, resolveBundle: raw.resolveEmbedded ?? (pin => trusted.captureBundle(pin)) }, onBundle)
    return { raw, source, mounts, compiled }
  }
  const captureBundle = async value => {
    const pin = pinOf(value), raw = await trusted.captureBundle(pin)
    return loadBundle(raw.files, raw.sourceId, pin)
  }
  const oversizedPanel = files => Array.isArray(files) && files.some(file => file.path === 'panel.yaml' && typeof file.base64 === 'string' && Buffer.byteLength(file.base64, 'base64') > 1_048_576)
  const panelText = source => source.entries.some(file => file.path === 'panel.yaml') ? source.text('panel.yaml') : undefined
  const previewFailure = (code, message, panelSource) => ({ ...(panelSource === undefined ? {} : { panelSource }), diagnostics: [{ code, message }] })
  // Retain the selected compiled Bundle only for this call. Catalog source errors
  // still reach the Host, while sample and Panel errors keep preview diagnostics.
  const previewInstalled = async ({ kit, bundle, revision, sampleSource }) => {
    bundle = pinOf(bundle)
    let selected
    if (kit) {
      kit = pinOf(kit)
      await captureKit(kit, (pin, loaded) => { if (samePin(pin, bundle)) selected = loaded })
      if (!selected) return previewFailure('preview.bundle_pin', 'Select an exact mounted Bundle.')
    } else selected = await captureBundle(bundle)
    if (oversizedPanel(selected.source.entries)) return previewFailure('preview.size', 'Panel source is limited to 1 MiB.')
    return previewLoaded({ kit, bundle, revision, sampleSource }, selected.source, selected.content.skill)
  }
  const previewRetained = async input => {
    let panelSource
    const failure = (code, message) => previewFailure(code, message, panelSource)
    if (!input || !['kit', 'bundle'].includes(input.kind) || !Number.isSafeInteger(input.revision) || input.revision < 0) {
      return failure('preview.request', 'Select a retained Kit or Bundle and a non-negative revision.')
    }
    // Capture all caller-owned scalars and source entries before the first await.
    const { kind, revision, sampleSource, runtimeName, sourceId } = input
    let bundle, kit, kitFiles, bundleFiles, mounts
    const resolveBundle = input.resolveBundle
    try {
      bundle = pinOf(input.bundle)
      if (kind === 'kit') {
        kit = pinOf(input.kit); kitFiles = structuredClone(input.kitFiles); mounts = structuredClone(input.mounts)
        if (!Array.isArray(mounts) || !mounts.some(mount => samePin(mount.bundle ?? mount, bundle))) return failure('preview.bundle_pin', 'Select an exact mounted Bundle.')
        if (typeof resolveBundle !== 'function') return failure('preview.request', 'Kit preview requires its retained Bundle resolver.')
      } else {
        if (input.kit !== undefined) return failure('preview.request', 'A standalone Bundle preview cannot claim a Kit context.')
        bundleFiles = structuredClone(input.bundleFiles)
      }
      let compiled, retained
      if (kind === 'bundle') {
        if (oversizedPanel(bundleFiles)) return failure('preview.size', 'Panel source is limited to 1 MiB.')
        retained = await loadBundle(bundleFiles, sourceId, bundle)
        panelSource = panelText(retained.source)
        compiled = retained.content.skill
        if (runtimeName !== undefined && compiled.name !== runtimeName) return failure('preview.bundle_pin', 'The retained runtime name does not match the selected Bundle.')
      } else {
        const requested = parseKitMounts(memorySource(kitFiles).text('kit.yaml')).find(mount => mount.name === bundle.name)
        if (!requested) return failure('preview.bundle_pin', 'The Bundle is outside the Kit declaration.')
        const captured = await resolveBundle(requested)
        if (!captured) return failure('preview.bundle_pin', 'The retained Bundle source is missing.')
        const selected = { files: structuredClone(captured.files), sourceId: captured.sourceId }
        if (oversizedPanel(selected.files)) return failure('preview.size', 'Panel source is limited to 1 MiB.')
        retained = { source: memorySource(selected.files) }
        panelSource = panelText(retained.source)
        const loaded = await compileKit({ kit, kitFiles, mounts, resolveBundle: pin => samePin(pin, bundle) ? Promise.resolve(selected) : resolveBundle(pin) })
        compiled = loaded.skills.find(skill => (skill.catalogName ?? skill.name) === bundle.name)
      }
      return previewLoaded({ kit, bundle, revision, sampleSource }, retained.source, compiled, panelSource)
    } catch (error) { return failure('preview.definition', error instanceof Error ? error.message : String(error)) }
  }
  const previewLoaded = ({ kit, bundle, revision, sampleSource }, source, compiled, panelSource) => {
    const failure = (code, message) => previewFailure(code, message, panelSource)
    try {
      panelSource ??= panelText(source)
      if (!compiled) return failure('preview.bundle_pin', 'The source does not match the selected Bundle version.')
      if (typeof compiled.metadata?.panelYaml !== 'string') return failure('preview.not_declarative', 'Only an existing declarative Panel can be previewed.')
      let sample = sampleSource
      if (sample === undefined) {
        const example = source.entries.find(file => file.path === 'reference/preview.json')
        if (example) sample = source.text(example.path)
        else if (compiled.metadata.panelManifest?.initial_values !== undefined) sample = JSON.stringify(compiled.metadata.panelManifest.initial_values)
        else return failure('preview.sample_missing', 'Add reference/preview.json, Panel initial_values, or explicit isolated sample JSON.')
      }
      return finalizeStudioPanelPreview({ compiled, bundle: { ...bundle, version: String(compiled.version) }, ...(kit === undefined ? {} : { kit }), revision, sampleSource: sample, panelSource,
        readSampleResource: path => source.entries.some(file => file.path === path) ? source.text(path) : undefined })
    } catch (error) { return failure('preview.definition', error instanceof Error ? error.message : String(error)) }
  }
  const catalog = {
    async listBundles() {
      const pins = await trusted.listBundles()
      if (!Array.isArray(pins) || pins.length > 1024) throw new Error('Studio catalog exceeds 1024 Bundle pins.')
      const seen = new Set(), result = []
      for (const value of pins) {
        const pin = pinOf(value), key = `${pin.name}@${pin.version}`
        if (seen.has(key)) throw new Error(`Ambiguous exact Bundle ${key}.`)
        seen.add(key)
        // Discovery uses metadata already loaded by the owning catalog. Source
        // capture/compilation belongs only to the selected operation below.
        if (!value.title || typeof value.title.zh !== 'string' || typeof value.title.en !== 'string'
          || typeof value.runtimeName !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value.runtimeName)
          || (value.description !== undefined && typeof value.description !== 'string')
          || (value.displayDescription !== undefined && (!value.displayDescription || typeof value.displayDescription.zh !== 'string'
            || typeof value.displayDescription.en !== 'string'))) throw new Error('Trusted Bundle catalog metadata is missing or invalid.')
        result.push({ ...pin, title: { ...value.title }, runtimeName: value.runtimeName,
          ...(value.description === undefined ? {} : { description: value.description }),
          ...(value.displayDescription === undefined ? {} : { displayDescription: { ...value.displayDescription } }),
        })
      }
      return result
    },
    async captureBundle(value) {
      const { source, content } = await captureBundle(value)
      return { files: source.entries, sourceId: content.sourceId, definitionHash: bundleDefinitionHash(content.skill),
        title: { ...content.skill.title }, runtimeName: content.skill.name,
        ...(typeof content.skill.description === 'string' ? { description: content.skill.description } : {}),
        ...(content.skill.pickerDescription ? { displayDescription: { ...content.skill.pickerDescription } } : {}),
      }
    },
    async captureKit(value) {
      const { raw, source, mounts, compiled } = await captureKit(value)
      // A trusted caller may supply existing localized picker copy. Do not invent a new title authority.
      return { files: source.entries, mounts, definitionHash: projectKitContentHash(compiled),
        ...(raw.resolveEmbedded ? { resolveEmbedded: raw.resolveEmbedded } : {}),
        ...(raw.title === undefined ? {} : { title: raw.title }) }
    },
  }
  const composition = {
    previewInstalled,
    loadKit: compileKit,
    async composeProjectKit(installed, replacements) {
      const budget = { bytes: 0, files: 0 }, bundles = []
      for (const { files, sourceId, bundle } of replacements) {
        bundles.push((await loadBundle(files, sourceId, bundle, budget)).content)
      }
      return composeDesignKitBundles(installed, bundles)
    },
    async forkBundle({ files, from, to, runtimeName }) {
      from = pinOf(from); to = pinOf(to)
      if (to.name === from.name || to.version !== from.version) throw new Error('A fork requires a new catalog identity and preserves its source version.')
      const before = await loadBundle(files, `studio:fork-source:${from.name}`, from)
      if (before.content.skill.name !== runtimeName) throw new Error('Fork runtime name does not match its retained source.')
      const presentation = before.content.skill.metadata?.skillManifest?.presentation
      if (presentation?.mode === 'native' || (presentation?.mode === 'auto' && presentation.renderer && !before.content.skill.metadata?.panelYaml)) {
        throw new Error('Native-only Bundles cannot be forked: the new identity has no trusted native renderer authority.')
      }
      const manifest = scalarEdit(before.source.text('skill.yaml'), 'identity', to.name, true)
      const next = before.source.entries.map(file => file.path === 'skill.yaml' ? entry(file.path, manifest) : file)
      const after = await loadBundle(next, `local:bundle:${to.name}`, to)
      if (after.content.skill.name !== runtimeName || after.content.skill.content !== before.content.skill.content) throw new Error('A fork cannot alter the runtime name or Bundle method.')
      return next
    },
    async projectMounts({ kit, kitFiles, mounts, allowEmptyDraft = false }) {
      kit = pinOf(kit)
      const declaration = stringify({ version: 1, mounts: mounts.map(mount => ({ bindingKey: mount.bindingKey, ...pinOf(mount) })) })
      if (!allowEmptyDraft || mounts.length !== 0) parseKitMounts(declaration)
      const source = memorySource(kitFiles)
      const originalMindset = source.text('mindset.md')
      let mindset
      try {
        mindset = projectMindset(originalMindset, kit)
      } catch (error) {
        if (!allowEmptyDraft) throw error
        // The mount owner can save its declaration before an imported method has
        // valid frontmatter. Keep the unfinished method; readiness reports it.
        const files = composition.projectSourceIdentity({ kind: 'kit', files: source.entries, identity: kit })
        return [...files.filter(file => file.path !== 'kit.yaml'), entry('kit.yaml', declaration)]
      }
      const originalName = String(parseFrontmatter(originalMindset, 'mindset.md').meta.name)
      const files = source.entries.filter(file => !['kit.yaml', 'mindset.md'].includes(file.path)).map(file => {
        if (file.path !== 'relations.yaml' || originalName === kit.name) return file
        source.text(file.path) // Retain strict UTF-8 validation before reading exact scalar spans, including a BOM.
        const text = Buffer.from(file.base64, 'base64').toString('utf8')
        const projected = projectRelationIdentifiers(text, originalName, kit.name)
        return projected === text ? file : entry(file.path, projected)
      })
      return [...files, entry('mindset.md', mindset), entry('kit.yaml', declaration)]
    },
    // Source import projects catalog identity without requiring an executable definition.
    // Malformed authoring documents remain byte-preserved and appear in readiness diagnostics.
    projectSourceIdentity({ kind, files, identity }) {
      const source = memorySource(files)
      if (kind === 'bundle') {
        return source.entries.map(file => {
          if (file.path !== 'skill.yaml') return file
          try { return entry(file.path, scalarEdit(source.text(file.path), 'identity', identity.name, true)) }
          catch { return file }
        })
      }
      let originalName
      const projected = source.entries.map(file => {
        if (file.path !== 'mindset.md') return file
        try {
          const text = source.text(file.path), match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
          if (!match) return file
          originalName = parseFrontmatter(text, 'mindset.md').meta.name
          let frontmatter = scalarEdit(match[1], 'name', identity.name, true)
          frontmatter = scalarEdit(frontmatter, 'version', identity.version, true)
          const start = text.indexOf(match[1])
          return entry(file.path, text.slice(0, start) + frontmatter + text.slice(start + match[1].length))
        } catch { return file }
      })
      return projected.map(file => {
        if (file.path !== 'relations.yaml' || typeof originalName !== 'string' || originalName === identity.name) return file
        try { return entry(file.path, projectRelationIdentifiers(source.text(file.path), originalName, identity.name)) }
        catch { return file }
      })
    },
    async validateBundle({ bundle, bundleFiles, sourceId, runtimeName }) {
      const { content } = await loadBundle(bundleFiles, sourceId, bundle)
      if (content.skill.name !== runtimeName) throw new Error('Bundle runtime name differs from the retained method.')
    },
    async validateKit(input) { await compileKit(input) },
    preview: typeof trusted.preview === 'function' ? input => trusted.preview(input) : previewRetained,
  }
  return { catalog, composition }
}
