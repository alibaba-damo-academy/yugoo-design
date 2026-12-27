/** Local Studio working-copy identity and read-only freshness; no stored source is changed. */
import { createHash } from 'node:crypto'
import type { BaselineOrigin } from './project-kit-source.ts'

/** One captured source identity: name/version are intent, revision is the exact captured bytes. */
export interface LocalContentIdentity {
  readonly name: string
  readonly version: string
  readonly revision: string
  readonly definitionHash?: string
  readonly sourceId?: string
}

export interface LocalKitBaseline {
  readonly origin: BaselineOrigin
  readonly capturedAt: string
  /** The working snapshot created from this baseline; a later snapshot means a local save. */
  readonly snapshot: string
  readonly kit?: LocalContentIdentity
  readonly bundle?: LocalContentIdentity
  readonly bundles?: readonly LocalContentIdentity[]
}

export interface LocalKitClosure {
  readonly kit?: LocalContentIdentity
  readonly bundle?: LocalContentIdentity
  readonly bundles?: readonly LocalContentIdentity[]
}

export type LocalKitState = 'fresh' | 'update-available' | 'diverged' | 'unverified' | 'orphaned'

export interface LocalKitFreshness {
  readonly state: LocalKitState
  readonly changedBundles: readonly string[]
  readonly available?: LocalKitClosure
  readonly error?: string
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0

function validIdentity(value: unknown): value is LocalContentIdentity {
  return !!value && typeof value === 'object'
    && text((value as LocalContentIdentity).name) && text((value as LocalContentIdentity).version)
    && text((value as LocalContentIdentity).revision)
    && ((value as LocalContentIdentity).definitionHash === undefined || text((value as LocalContentIdentity).definitionHash))
}

function validBaseline(value: unknown): value is LocalKitBaseline {
  if (!value || typeof value !== 'object') return false
  const baseline = value as LocalKitBaseline
  if (!text(baseline.snapshot) || !text(baseline.capturedAt)) return false
  if (baseline.kit !== undefined && !validIdentity(baseline.kit)) return false
  if (baseline.bundle !== undefined && !validIdentity(baseline.bundle)) return false
  if (baseline.bundles !== undefined && (!Array.isArray(baseline.bundles) || !baseline.bundles.every(validIdentity))) return false
  return [baseline.kit, baseline.bundle].filter(Boolean).length === 1
}

function validClosure(value: unknown): value is LocalKitClosure {
  if (!value || typeof value !== 'object') return false
  const closure = value as LocalKitClosure
  if (closure.kit !== undefined && !validIdentity(closure.kit)) return false
  if (closure.bundle !== undefined && !validIdentity(closure.bundle)) return false
  if (closure.bundles !== undefined && (!Array.isArray(closure.bundles) || !closure.bundles.every(validIdentity))) return false
  return true
}

function changed(recorded: LocalContentIdentity, current: LocalContentIdentity | undefined): boolean {
  if (!current || recorded.name !== current.name) return true
  if (recorded.revision !== current.revision) return true
  return recorded.definitionHash !== undefined && current.definitionHash !== undefined
    && recorded.definitionHash !== current.definitionHash
}

/**
 * Revision of captured source files (never a release pin). It answers whether the bytes a
 * working copy or an installed closure would copy are the same, including binary resources.
 * Directories are implied by file paths, so empty-directory-only changes are not represented.
 */
export function contentCaptureRevision(entries: readonly { readonly path: string; readonly base64: string }[]): string {
  const hash = createHash('sha256'), seen = new Set<string>()
  for (const entry of [...entries].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)) {
    if (!text(entry.path) || seen.has(entry.path)) throw new Error('local content: invalid or duplicate captured path')
    seen.add(entry.path)
    const bytes = Buffer.from(entry.base64, 'base64')
    hash.update(`file\0${entry.path}\0${bytes.length}\0`).update(bytes)
  }
  return hash.digest('hex')
}

/**
 * Compare one persisted working copy with the installed closure it came from.
 * Order matters: local saves and unresolved provenance are never reported as an available update.
 */
export function localKitFreshness(input: {
  readonly baseSnapshot: string
  readonly baseline?: LocalKitBaseline | undefined
  readonly available?: LocalKitClosure | null | undefined
}): LocalKitFreshness {
  const { baseSnapshot, baseline, available } = input
  if (!validBaseline(baseline)) return { state: 'unverified', changedBundles: [] }
  if (baseSnapshot !== baseline.snapshot) return { state: 'diverged', changedBundles: [] }
  if (available === null) return { state: 'orphaned', changedBundles: [] }
  if (available === undefined) return { state: 'unverified', changedBundles: [] }
  if (!validClosure(available)) return { state: 'unverified', changedBundles: [] }
  const changedBundles: string[] = []
  let update: boolean
  if (baseline.bundle) {
    const current = available.bundle
    update = changed(baseline.bundle, current)
    if (update && current) changedBundles.push(current.name)
  } else {
    const recorded = new Map((baseline.bundles ?? []).map(bundle => [bundle.name, bundle]))
    const currentBundles = available.bundles ?? []
    for (const bundle of baseline.bundles ?? []) {
      const current = currentBundles.find(item => item.name === bundle.name)
      if (changed(bundle, current)) changedBundles.push(bundle.name)
    }
    for (const bundle of currentBundles) if (!recorded.has(bundle.name)) changedBundles.push(bundle.name)
    update = changed(baseline.kit!, available.kit) || changedBundles.length > 0
  }
  return { state: update ? 'update-available' : 'fresh', changedBundles: [...new Set(changedBundles)].sort(), available }
}
