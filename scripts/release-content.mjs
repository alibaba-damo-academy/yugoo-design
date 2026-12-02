/**
 * Release-layer content identity for the Kits and Bundles a product installs.
 *
 * The product version expresses compatibility intent; a content revision expresses the
 * exact authored bytes. The reviewed lock in release/content-lock.json pins the identity
 * that the current product version is allowed to install, so rebuilding the same version
 * with different content fails before an archive is produced.
 *
 * Revisions reuse the Core captured-content framing (`contentCaptureRevision`). Generated
 * executable scripts, license material and build-source notices have their own build
 * evidence and license inventory, so they are excluded here: this identity answers whether
 * the authored design content changed, not whether the toolchain reproduced the same binaries.
 */
import { createHash } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { parse } from 'yaml'
import { contentCaptureRevision } from '../packages/core/src/local-kit-content.ts'

const EXCLUDED_DIRECTORIES = new Set(['scripts', 'licenses', 'source-materials'])
const EXCLUDED_FILES = new Set(['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md', 'SOURCE.json', 'BUILD-SOURCE.json'])
const HEX = /^[a-f0-9]{64}$/

const portable = path => path.split(sep).join('/')
const sortedNames = names => [...names].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
const included = path => {
  const parts = portable(path).split('/')
  if (EXCLUDED_FILES.has(parts.at(-1))) return false
  return !parts.slice(0, -1).some(part => EXCLUDED_DIRECTORIES.has(part))
}

async function captureTree(root) {
  const entries = []
  const visit = async directory => {
    for (const name of (await readdir(directory)).sort()) {
      const path = join(directory, name), info = await lstat(path)
      if (info.isSymbolicLink()) throw new Error(`Release content symlink rejected: ${portable(relative(root, path))}`)
      if (info.isDirectory()) { await visit(path); continue }
      if (!info.isFile()) throw new Error(`Release content requires regular files: ${portable(relative(root, path))}`)
      if (!included(portable(relative(root, path)))) continue
      entries.push({ path: portable(relative(root, path)), base64: (await readFile(path)).toString('base64') })
    }
  }
  await visit(root)
  return entries
}

function frontmatter(source, label) {
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)
  if (!match) throw new Error(`${label} requires explicit YAML frontmatter.`)
  const meta = parse(match[1])
  if (!meta || typeof meta !== 'object') throw new Error(`${label} frontmatter must be a mapping.`)
  return meta
}

function catalogVersion(value, label) {
  const version = String(value?.version ?? '')
  if (!/^\d+\.\d+$/.test(version)) throw new Error(`${label} requires an exact two-part version.`)
  return version
}

async function contentDirectories(root, kind) {
  const directory = join(root, kind)
  let names
  try { names = await readdir(directory) } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const result = []
  for (const name of sortedNames(names)) {
    const path = join(directory, name), info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Release content ${kind}/${name} must be a directory.`)
    result.push({ name, path })
  }
  return result
}

async function bundleIdentity({ name, path }) {
  const manifest = parse(await readFile(join(path, 'skill.yaml'), 'utf8'))
  if (!manifest || typeof manifest !== 'object') throw new Error(`Bundle ${name} requires skill.yaml.`)
  if (manifest.name !== undefined && manifest.name !== name) throw new Error(`Bundle ${name} identity differs from its directory.`)
  return { name, version: catalogVersion(manifest, `Bundle ${name}`), entries: await captureTree(path) }
}

async function kitIdentity({ name, path }) {
  const meta = frontmatter(await readFile(join(path, 'mindset.md'), 'utf8'), `Kit ${name} mindset.md`)
  if (meta.name !== undefined && meta.name !== name) throw new Error(`Kit ${name} identity differs from its directory.`)
  const declaration = parse(await readFile(join(path, 'kit.yaml'), 'utf8'))
  if (!declaration || typeof declaration !== 'object' || !Array.isArray(declaration.mounts)) throw new Error(`Kit ${name} requires kit.yaml mounts.`)
  const mounts = declaration.mounts.map((mount, index) => {
    if (!mount || typeof mount !== 'object' || typeof mount.name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(mount.name)) {
      throw new Error(`Kit ${name} mount ${index} requires a Bundle name.`)
    }
    const version = String(mount.version ?? '')
    if (!/^\d+\.\d+$/.test(version)) throw new Error(`Kit ${name} mount ${mount.name} requires an exact version.`)
    return { bindingKey: typeof mount.bindingKey === 'string' ? mount.bindingKey : mount.name, name: mount.name, version }
  })
  return { name, version: catalogVersion(meta, `Kit ${name}`), entries: await captureTree(path), mounts }
}

/** Semantic definitions come from the existing Core loaders, never a third hash definition. */
async function coreDefinitionHashes(root, bundles, kits) {
  let core
  try { core = await import('../packages/core/lib/index.js') } catch {
    throw new Error('Release content identity requires the built dsh-design-core lib; build that package first.')
  }
  const bundleHashes = new Map()
  const loadBundle = async (name, version) => {
    const key = `${name}@${version}`
    if (!bundleHashes.has(key)) {
      const loaded = await core.loadDesignBundle(core.contentNodeFs,
        { rootDir: join(root, 'bundles', name), sourceId: `release:bundle:${name}` }, { name, version })
      bundleHashes.set(key, core.bundleDefinitionHash(loaded.skill))
    }
    return bundleHashes.get(key)
  }
  for (const bundle of bundles) bundle.definitionHash = await loadBundle(bundle.name, bundle.version)
  for (const kit of kits) {
    const loaded = await core.loadDesignKit(core.contentNodeFs, join(root, 'kits', kit.name), {
      sourceId: `release:kit:${kit.name}`, current: true,
      resolveBundle: pin => core.loadDesignBundle(core.contentNodeFs,
        { rootDir: join(root, 'bundles', pin.name), sourceId: `release:bundle:${pin.name}` }, pin),
    })
    kit.definitionHash = core.projectKitContentHash(loaded)
  }
}

function identityBlock(item, bundles) {
  return {
    version: item.version,
    revision: contentCaptureRevision(item.entries),
    ...(typeof item.definitionHash === 'string' ? { definitionHash: item.definitionHash } : {}),
    ...(bundles === undefined ? {} : { bundles }),
  }
}

function sha256(value) { return createHash('sha256').update(value).digest('hex') }
const sortedRecord = entries => Object.fromEntries(sortedNames(entries.map(entry => entry[0])).map(name => [name, entries.find(entry => entry[0] === name)[1]]))

// Core definition hashes describe executable loader input, including generated
// scripts. Keep them for diagnostics, but pin only authored content here so a
// normal build of the reviewed source has the same release identity.
const authoredIdentities = items => Object.fromEntries(Object.entries(items)
  .map(([name, { definitionHash: _runtimeDefinition, ...authored }]) => [name, authored]))

/**
 * Capture the exact content identity of a payload tree containing kits/ and bundles/.
 * `definitionHash` may be injected by focused tests; production callers use the default.
 */
export async function captureReleaseContent(root, { definitionHash = coreDefinitionHashes } = {}) {
  root = resolve(root)
  const bundleEntries = await Promise.all((await contentDirectories(root, 'bundles')).map(bundleIdentity))
  const kitEntries = await Promise.all((await contentDirectories(root, 'kits')).map(kitIdentity))
  await definitionHash(root, bundleEntries, kitEntries)
  const bundles = sortedRecord(bundleEntries.map(bundle => [bundle.name, identityBlock(bundle)]))
  const kits = sortedRecord(kitEntries.map(kit => [kit.name, identityBlock(kit, sortedNames(kit.mounts.map(mount => mount.name)))]))
  const content = { schemaVersion: 1, bundles, kits }
  return { content, contentRevision: sha256(JSON.stringify({ schemaVersion: 1,
    bundles: authoredIdentities(bundles), kits: authoredIdentities(kits) })) }
}

/** The reviewed subset a lock needs: it must not duplicate install content. */
export function releaseContentLock({ content, contentRevision }, productVersion) {
  const pick = items => sortedRecord(Object.entries(items).map(([name, item]) => [name, { version: item.version, revision: item.revision }]))
  return { schemaVersion: 1, productVersion, contentRevision, kits: pick(content.kits), bundles: pick(content.bundles) }
}

function validateLock(lock) {
  if (!lock || lock.schemaVersion !== 1 || typeof lock.productVersion !== 'string'
    || !HEX.test(String(lock.contentRevision ?? ''))
    || !lock.kits || typeof lock.kits !== 'object' || !lock.bundles || typeof lock.bundles !== 'object') {
    throw new Error('release/content-lock.json is malformed.')
  }
  for (const group of [lock.kits, lock.bundles]) {
    for (const [name, item] of Object.entries(group)) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name) || !item || typeof item.version !== 'string' || !HEX.test(String(item.revision ?? ''))) {
        throw new Error(`release/content-lock.json has an invalid entry for ${name}.`)
      }
    }
  }
}

function differences(locked, current) {
  const changes = []
  for (const name of new Set([...Object.keys(locked), ...Object.keys(current)])) {
    const before = locked[name], after = current[name]
    if (!before) { changes.push(`${name} added`); continue }
    if (!after) { changes.push(`${name} removed`); continue }
    if (before.version !== after.version) changes.push(`${name} version ${before.version} -> ${after.version}`)
    if (before.revision !== after.revision) changes.push(`${name} revision ${before.revision.slice(0, 12)} -> ${after.revision.slice(0, 12)}`)
  }
  return changes
}

/**
 * Reject same-version content replacement. The lock is updated deliberately with a
 * version bump, not regenerated to make an unexpected build pass.
 */
export function assertReleaseContent(lock, { content, contentRevision }, version) {
  validateLock(lock)
  if (lock.productVersion !== version) {
    throw new Error(`Release content lock is for product ${lock.productVersion}; regenerate release/content-lock.json for ${version}.`)
  }
  if (lock.contentRevision === contentRevision) return
  const changes = [...differences(lock.kits, content.kits).map(change => `Kit ${change}`),
    ...differences(lock.bundles, content.bundles).map(change => `Bundle ${change}`)]
  throw new Error(`Release content changed at product version ${version}: ${changes.join('; ') || 'contentRevision differs'}. Bump the affected Bundle/Kit versions and update release/content-lock.json; do not replace content within one version.`)
}

const usage = 'Usage: node scripts/release-content.mjs --write|--check --source <content-root> --version <product-version>'
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const args = process.argv.slice(2), option = name => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1] }
  const mode = args[0]
  if (!['--write', '--check'].includes(mode) || !option('--source') || !option('--version')) throw new Error(usage)
  const identity = await captureReleaseContent(option('--source'))
  const lockFile = new URL('../release/content-lock.json', import.meta.url)
  if (mode === '--write') {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(lockFile, JSON.stringify(releaseContentLock(identity, option('--version')), null, 2) + '\n')
    console.log(JSON.stringify({ wrote: 'release/content-lock.json', contentRevision: identity.contentRevision }))
  } else {
    assertReleaseContent(JSON.parse(await readFile(lockFile, 'utf8')), identity, option('--version'))
    console.log(JSON.stringify({ checked: 'release/content-lock.json', contentRevision: identity.contentRevision }))
  }
}
