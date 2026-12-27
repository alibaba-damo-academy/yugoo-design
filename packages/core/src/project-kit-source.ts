/** One editable, byte-complete Kit source per project. No local release catalog. */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { stringify } from 'yaml'
import { contentNodeFs, copyTree } from './content-store.ts'
import { loadDesignBundle, loadDesignKit, projectKitResource, type DesignKitLocation, type KitFsLike } from './kit-loader.ts'
import type { DesignKit } from './types.ts'
import { bundleDefinitionHash, captureProjectKitContentHash, compareContentVersions, projectKitContentHash } from './project-content.ts'
import { fileVersion } from './worktree-file-digest.ts'

export const DESIGN_PROJECT_KIT_DIRECTORY = 'design_kit'
export interface ProjectKitSource { readonly kit: DesignKit; readonly revision: string }
export type BaselineOrigin = 'installed' | 'imported' | 'project' | 'blank'
export type ProjectKitState = 'current' | 'locally-modified' | 'content-conflict' | 'update-available' | 'unverified'
export interface ProjectKitStatus {
  readonly state: ProjectKitState
  /** Absent until a format-2 source records what it was copied from. */
  readonly origin?: BaselineOrigin
  readonly recorded?: { readonly kitRevision: string; readonly definitionHash: string }
  readonly actual: { readonly kitRevision: string; readonly definitionHash: string }
  /** Mounted Bundles whose current files differ from the recorded baseline. */
  readonly changedBundles: readonly string[]
  readonly available?: { readonly name: string; readonly version: string; readonly definitionHash: string }
}
interface SourceLayoutV1 {
  format: 1
  kit: { sourceId: string; mindset: string; manifest: string; relations?: string }
  bundles: { name: string; sourceId: string }[]
}
/** Format 2 keeps format-1 fields and adds provenance identity only; it never pins the working copy. */
interface SourceLayoutV2 {
  format: 2
  kit: {
    sourceId: string; mindset: string; manifest: string; relations?: string
    name: string; version: string; revision: string; definitionHash: string
  }
  bundles: {
    name: string; sourceId: string; version: string; revision: string; definitionHash: string
  }[]
  baseline: { origin: BaselineOrigin; capturedAt: string; kitRevision: string; bundleRevisions: Record<string, string> }
}
type SourceLayout = SourceLayoutV1 | SourceLayoutV2
const identity = (name: string): string => {
  if (!/^[a-z][a-z0-9_]*$/u.test(name)) throw new Error('project Kit: invalid Bundle identity')
  return name
}
function originOf(sourceId: string): BaselineOrigin {
  if (sourceId === 'companion:explicit-kit' || sourceId.startsWith('installed:')) return 'installed'
  return 'imported'
}
function rootOf(projectRoot: string): string {
  if (!isAbsolute(projectRoot)) throw new Error('project Kit: absolute project root required')
  return join(projectRoot, DESIGN_PROJECT_KIT_DIRECTORY)
}
function localPath(root: string, path: string): string {
  const rel = relative(root, resolve(root, path))
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('../')) throw new Error('project Kit: source path escapes its root')
  return rel
}
async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
}
async function readLayout(root: string): Promise<SourceLayout> {
  const layout = JSON.parse(await readFile(join(root, 'source.json'), 'utf8')) as SourceLayout
  if (![1, 2].includes(layout.format) || !Array.isArray(layout.bundles) || typeof layout.kit?.sourceId !== 'string') throw new Error('project Kit: invalid source layout')
  if (layout.format === 2 && (typeof layout.kit.revision !== 'string' || typeof layout.kit.definitionHash !== 'string'
    || typeof layout.baseline?.capturedAt !== 'string' || typeof layout.baseline.bundleRevisions !== 'object')) throw new Error('project Kit: invalid source identity')
  return layout
}

/** Virtual S2 trees and real retained trees preserve the same complete bytes. */
async function copySource(fs: KitFsLike, source: string, target: string, checks: (() => Promise<void>)[]): Promise<void> {
  if (!fs.readBytes) {
    const before = await revisionOf(source)
    checks.push(async () => { if (before !== await revisionOf(source)) throw new Error('project Kit: source changed while copying; retry from current source') })
    return copyTree(source, target)
  }
  const budget = { bytes: 0, nodes: 0 }
  const walk = async (path: string, to: string, depth: number): Promise<void> => {
    if (++budget.nodes > 20000 || depth > 32) throw new Error('project Kit: source tree exceeds limits')
    if (await fs.isDirectory?.(path)) {
      await mkdir(to, { recursive: true })
      for (const name of (await fs.listDir(path)).sort()) {
        if (!name || name === '.' || name === '..' || /[\\/\u0000]/u.test(name)) throw new Error('project Kit: invalid resource path')
        await walk(join(path, name), join(to, name), depth + 1)
      }
    } else {
      const bytes = await fs.readBytes!(path)
      if (!bytes) throw new Error(`project Kit: missing source resource ${path}`)
      budget.bytes += bytes.byteLength
      if (budget.bytes > 128 * 1024 * 1024) throw new Error('project Kit: source bytes exceed limits')
      await writeFile(to, bytes, { flag: 'wx' })
    }
  }
  await walk(source, target, 0)
}

type VisitEntry = (rel: string, bytes?: Buffer) => void
function hashEntry(hash: ReturnType<typeof createHash>, rel: string, bytes?: Buffer) {
  if (bytes === undefined) hash.update(`directory\0${rel}\0`)
  else hash.update(`file\0${rel}\0${bytes.length}\0`).update(bytes)
}

/** Walk the entire current tree. Only display refreshes can compare file versions instead of contents. */
async function revisionOf(root: string, skipFiles: ReadonlySet<string> = new Set(), display = false, signal?: AbortSignal, visit?: VisitEntry): Promise<string> {
  const hash = createHash('sha256'), budget = { bytes: 0, nodes: 0 }
  const walk = async (path: string, rel: string): Promise<void> => {
    signal?.throwIfAborted()
    const stat = await lstat(path, { bigint: true })
    if (stat.isSymbolicLink()) throw new Error(`project Kit: symlink source is unsupported: ${rel}`)
    if (++budget.nodes > 20000 || rel.split('/').length > 32) throw new Error('project Kit: source tree exceeds limits')
    if (stat.isDirectory()) {
      hashEntry(hash, rel)
      visit?.(rel)
      for (const name of (await readdir(path)).sort()) await walk(join(path, name), rel ? `${rel}/${name}` : name)
    } else if (stat.isFile()) {
      if (skipFiles.has(rel)) return
      budget.bytes += Number(stat.size)
      if (budget.bytes > 128 * 1024 * 1024) throw new Error('project Kit: source bytes exceed limits')
      if (display && stat.ino && stat.ctimeNs) {
        hash.update(`version\0${rel}\0${fileVersion(stat)}\0`)
        return
      }
      const bytes = await readFile(path)
      hashEntry(hash, rel, bytes)
      visit?.(rel, bytes)
    } else throw new Error(`project Kit: unsupported source resource ${rel}`)
  }
  await walk(root, '')
  return hash.digest('hex')
}

/** Same copied content must fingerprint equally across projects; capture time is observation, not content. */
async function revisionOfProject(root: string, display = false, signal?: AbortSignal, visit?: VisitEntry): Promise<string> {
  const layout = JSON.parse(await readFile(join(root, 'source.json'), 'utf8')) as SourceLayout & { baseline?: { capturedAt?: unknown } }
  if (layout.baseline) delete layout.baseline.capturedAt
  return createHash('sha256').update(`layout\0${JSON.stringify(layout)}\0`)
    .update(`tree\0${await revisionOf(root, new Set(['source.json']), display, signal, visit)}`).digest('hex')
}

/** Existing but invalid source is diagnosed; a library fallback never hides edits. */
export async function loadProjectKit(projectRoot: string, previous?: ProjectKitSource, signal?: AbortSignal): Promise<ProjectKitSource> {
  const root = rootOf(projectRoot), revision = await revisionOfProject(root, false, signal)
  signal?.throwIfAborted()
  if (previous?.revision === revision && previous.kit.sourceRoot === join(root, 'kit')) return previous
  return loadVerifiedKit(root, await readLayout(root), revision, signal)
}

async function loadVerifiedKit(root: string, layout: SourceLayout, revision: string, signal?: AbortSignal, files?: Map<string, Buffer>): Promise<ProjectKitSource> {
  const fs: KitFsLike = files ? {
    ...contentNodeFs,
    readText: async path => files.get(path)?.toString('utf8') ?? contentNodeFs.readText(path),
    readResource: async path => {
      const bytes = files.get(path)
      return bytes ? projectKitResource(path, bytes) : contentNodeFs.readResource!(path)
    },
  } : contentNodeFs
  const kitRoot = join(root, 'kit')
  const kit = await loadDesignKit(fs, {
    rootDir: kitRoot, skillsDir: join(kitRoot, 'skills'),
    mindsetPath: resolve(kitRoot, localPath(kitRoot, layout.kit.mindset)),
    manifestPath: resolve(kitRoot, localPath(kitRoot, layout.kit.manifest)),
    ...(layout.kit.relations ? { relationsPath: resolve(kitRoot, localPath(kitRoot, layout.kit.relations)) } : {}),
  }, { sourceId: layout.kit.sourceId, current: true, resolveBundle: async pin => {
    const source = layout.bundles.find(item => item.name === pin.name)
    if (!source) throw new Error(`project Kit: missing mounted Bundle ${pin.name}`)
    return loadDesignBundle(fs, { rootDir: join(root, 'bundles', identity(source.name)), sourceId: source.sourceId, current: true }, { name: source.name })
  } })
  files?.clear() // Release the raw buffers before reading the tree again.
  if (revision !== await revisionOfProject(root, false, signal)) throw new Error('project Kit: source changed while loading; retry using the current files')
  captureProjectKitContentHash(kit)
  return { kit, revision }
}

/** Read-only observation for the Panel and upgrade planning; it never rewrites the working copy. */
export async function projectKitStatus(projectRoot: string, available?: DesignKit): Promise<ProjectKitStatus> {
  const root = rootOf(projectRoot)
  // Parse and compare the bytes of this observation only. The final whole-tree
  // read in loadVerifiedKit remains independent, including unmounted resources.
  const files = new Map<string, Buffer>()
  const parts = new Map<string, ReturnType<typeof createHash>>()
  const revision = await revisionOfProject(root, false, undefined, (rel, bytes) => {
    if (bytes) files.set(join(root, rel), bytes)
    const part = /^(kit|bundles\/[^/]+)(?:\/|$)/u.exec(rel)?.[1]
    if (!part) return
    if (rel === part) parts.set(part, createHash('sha256'))
    hashEntry(parts.get(part)!, rel.slice(part.length + 1), bytes)
  })
  const layout = await readLayout(root)
  const current = await loadVerifiedKit(root, layout, revision, undefined, files)
  // A case-insensitive volume may list a different spelling. Let the
  // filesystem resolve the original path on a miss, without folding names.
  const partRevision = (part: string) => parts.get(part)?.copy().digest('hex') ?? revisionOf(join(root, part))
  const actual = { kitRevision: await partRevision('kit'), definitionHash: projectKitContentHash(current.kit) }
  if (layout.format === 1) return { state: 'unverified', actual, changedBundles: [] }
  const changedBundles: string[] = []
  for (const bundle of layout.bundles) {
    if (await partRevision(`bundles/${identity(bundle.name)}`) !== bundle.revision) changedBundles.push(bundle.name)
  }
  const recorded = { kitRevision: layout.kit.revision, definitionHash: layout.kit.definitionHash }
  const local = actual.kitRevision !== recorded.kitRevision || actual.definitionHash !== recorded.definitionHash || changedBundles.length > 0
  const availableHash = available?.name === layout.kit.name ? projectKitContentHash(available) : undefined
  const update = availableHash !== undefined && availableHash !== recorded.definitionHash
  const newer = available !== undefined && compareContentVersions(String(available.version), layout.kit.version) > 0
  const state: ProjectKitState = local ? (update ? 'content-conflict' : 'locally-modified') : update ? (newer ? 'update-available' : 'content-conflict') : 'current'
  return { state, origin: layout.baseline.origin, recorded, actual, changedBundles,
    ...(availableHash !== undefined && available ? { available: { name: available.name, version: String(available.version), definitionHash: availableHash } } : {}) }
}

// Display hints live exactly as long as the parsed source. A changed inventory,
// any non-display consumer and all writes still go through byte verification.
const displayInventories = new WeakMap<ProjectKitSource, string>()

/** Initialize once from the actual selected/retained closure; later reads use project files. */
export async function ensureProjectKit(projectRoot: string, options: {
  readonly loadSource: () => Promise<DesignKit>
  readonly previous?: ProjectKitSource
  readonly displayOnly?: boolean
  readonly signal?: AbortSignal
}): Promise<ProjectKitSource> {
  const root = rootOf(projectRoot)
  if (await exists(root)) {
    const { previous } = options
    if (!options.displayOnly) return loadProjectKit(projectRoot, previous, options.signal)
    const inventory = await revisionOfProject(root, true)
    if (previous?.kit.sourceRoot === join(root, 'kit') && displayInventories.get(previous) === inventory) return previous
    const current = await loadProjectKit(projectRoot, previous)
    displayInventories.set(current, inventory)
    return current
  }
  if (!(await lstat(projectRoot)).isDirectory()) throw new Error('project Kit: project directory unavailable')
  const kit = await options.loadSource()
  if (!kit.sourceRoot || !kit.sourceId) throw new Error('project Kit: original complete Kit source is unavailable')
  const sourceFs = kit.sourceFs ?? contentNodeFs
  const location: DesignKitLocation = kit.sourceLocation ?? { rootDir: kit.sourceRoot, mindsetPath: join(kit.sourceRoot, 'mindset.md'), skillsDir: join(kit.sourceRoot, 'skills') }
  const staging = `${root}.tmp-${randomUUID()}`
  const kitRoot = join(staging, 'kit')
  const checks: (() => Promise<void>)[] = []
  const layout: SourceLayoutV2 = { format: 2, kit: { sourceId: kit.sourceId,
    mindset: localPath(location.rootDir, location.mindsetPath),
    manifest: localPath(location.rootDir, location.manifestPath ?? join(location.rootDir, 'kit.yaml')),
    ...(location.relationsPath ? { relations: localPath(location.rootDir, location.relationsPath) } : {}),
    name: kit.name, version: String(kit.version), revision: '', definitionHash: '',
  }, bundles: [], baseline: { origin: originOf(kit.sourceId), capturedAt: '', kitRevision: '', bundleRevisions: {} } }
  try {
    await mkdir(staging)
    const manifest = await sourceFs.readText(location.manifestPath ?? join(location.rootDir, 'kit.yaml'))
    if (manifest !== undefined) await copySource(sourceFs, location.rootDir, kitRoot, checks)
    else {
      // Legacy package adapters expose engineering alongside content. Retain its owned resources only.
      await mkdir(kitRoot)
      const engineering = new Set(['skills', 'node_modules', 'lib', 'dist', 'src', 'test', 'tests', 'scripts', '.git', '.cache', 'package.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'tsconfig.json', 'tsdown.config.ts'])
      for (const name of await sourceFs.listDir(location.rootDir)) {
        if (engineering.has(name) || ['mindset.md', 'kit.yaml', 'relations.yaml'].includes(name) || /^(smoke-|test-|preview-|compare-).*\.(mjs|html)$/u.test(name)) continue
        await copySource(sourceFs, join(location.rootDir, name), join(kitRoot, name), checks)
      }
      layout.kit.mindset = 'mindset.md'; layout.kit.manifest = 'kit.yaml'
      await writeFile(join(kitRoot, 'mindset.md'), kit.mindsetSource)
      const relations = await sourceFs.readText(location.relationsPath ?? join(location.rootDir, 'relations.yaml'))
      if (relations !== undefined) { layout.kit.relations = 'relations.yaml'; await writeFile(join(kitRoot, 'relations.yaml'), relations) }
      await writeFile(join(kitRoot, 'kit.yaml'), stringify({ version: 1, mounts: kit.skills.map(skill => ({ bindingKey: skill.name, name: skill.catalogName ?? skill.name, version: String(skill.version) })) }))
    }
    await mkdir(join(staging, 'bundles'))
    for (const skill of kit.skills) {
      const name = identity(skill.catalogName ?? skill.name)
      if (!skill.resourceRoot || !skill.sourceId) throw new Error(`project Kit: original complete Bundle source unavailable: ${name}`)
      await copySource(skill.sourceFs ?? contentNodeFs, skill.resourceRoot, join(staging, 'bundles', name), checks)
      layout.bundles.push({ name, sourceId: skill.sourceId, version: String(skill.version), revision: '', definitionHash: '' })
    }
    // Use the same loader over the whole staged source before making it visible.
    const verified = await loadDesignKit(contentNodeFs, { rootDir: kitRoot, skillsDir: join(kitRoot, 'skills'), mindsetPath: join(kitRoot, layout.kit.mindset), manifestPath: join(kitRoot, layout.kit.manifest), ...(layout.kit.relations ? { relationsPath: join(kitRoot, layout.kit.relations) } : {}) }, {
      sourceId: layout.kit.sourceId, current: true, resolveBundle: pin => {
        const source = layout.bundles.find(item => item.name === pin.name)
        return source ? loadDesignBundle(contentNodeFs, { rootDir: join(staging, 'bundles', source.name), sourceId: source.sourceId, current: true }, { name: source.name }) : Promise.resolve(undefined)
      },
    })
    for (const check of checks) await check()
    if (projectKitContentHash(verified) !== projectKitContentHash(kit)) throw new Error('project Kit: source changed while copying; retry from the current source')
    // Record the copied identity for later read-only comparison. The working copy remains editable.
    const staged = new Map(verified.skills.map(skill => [skill.catalogName ?? skill.name, skill]))
    layout.kit.name = verified.name
    layout.kit.version = String(verified.version)
    layout.kit.revision = await revisionOf(kitRoot)
    layout.kit.definitionHash = projectKitContentHash(verified)
    for (const bundle of layout.bundles) {
      const skill = staged.get(bundle.name)
      if (!skill) throw new Error(`project Kit: staged Bundle unavailable: ${bundle.name}`)
      bundle.version = String(skill.version)
      bundle.definitionHash = bundleDefinitionHash(skill)
      bundle.revision = await revisionOf(join(staging, 'bundles', identity(bundle.name)))
    }
    layout.baseline.capturedAt = new Date().toISOString()
    layout.baseline.kitRevision = layout.kit.revision
    layout.baseline.bundleRevisions = Object.fromEntries(layout.bundles.map(bundle => [bundle.name, bundle.revision]))
    await writeFile(join(staging, 'source.json'), JSON.stringify(layout, null, 2) + '\n')
    try { await rename(staging, root) } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
    }
  } finally { await rm(staging, { recursive: true, force: true }) }
  return loadProjectKit(projectRoot)
}

/** Capture actual bytes, including unmounted resources and project-only edits. */
export async function projectKitFiles(projectRoot: string, signal?: AbortSignal) {
  const root = rootOf(projectRoot)
  if (!await exists(root)) return undefined
  const files = new Map<string, Uint8Array>()
  const revision = await revisionOf(root, undefined, false, signal, (rel, bytes) => {
    if (bytes) files.set(`${DESIGN_PROJECT_KIT_DIRECTORY}/${rel}`, bytes)
  })
  return { files, revision }
}

/** Preserve edited shared Bundles when switching between Kits using the same
 * baseline. Different upstream bytes and a local edit need a real merge. */
export async function retainSharedBundles(projectRoot: string, staging: string) {
  const old = rootOf(projectRoot), next = rootOf(staging)
  const selected = await readLayout(next)
  let current: SourceLayout | undefined, changed = false
  for (const bundle of selected.bundles) {
    const name = identity(bundle.name)
    const source = join(old, 'bundles', name)
    if (!await exists(source)) continue
    const target = join(next, 'bundles', name)
    const actual = await revisionOf(source)
    if (actual === await revisionOf(target)) continue
    current ??= await readLayout(old)
    const baseline = current.format === 2 ? current.baseline.bundleRevisions[name] : undefined
    if (actual === baseline) continue
    if (selected.format !== 2 || !baseline || selected.baseline.bundleRevisions[name] !== baseline) {
      throw new Error(`project Kit: merge local and selected changes to design_kit/bundles/${name} before switching`)
    }
    await rm(target, { recursive: true })
    await copyTree(source, target)
    changed = true
  }
  return changed
}
