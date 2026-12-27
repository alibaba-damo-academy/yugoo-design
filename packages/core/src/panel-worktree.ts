/** Shared live-file projection; no Host session, transport or Agent dependency. */
import { createHash } from 'node:crypto'
import type { DesignFilesStore } from './design-files.ts'
import type { DesignJournalValue } from './design-journal-payloads.ts'
import type { DesignSkill } from './types.ts'
import { appendArtifactEvidence,LARGE_ARTIFACT_IDENTITY_BYTES,MAX_EVIDENCE_BUNDLES,MAX_EVIDENCE_BUNDLE_BYTES,MAX_EVIDENCE_STATE_BYTES,type ArtifactEvidenceIdentity } from './design-evidence-fingerprint.ts'

export const WORKTREE_REVISION_PREFIX = 'worktree:'
const PANEL_WORKTREE_MAX_BUNDLES = MAX_EVIDENCE_BUNDLES
const PANEL_WORKTREE_MAX_BUNDLE_BYTES = MAX_EVIDENCE_BUNDLE_BYTES
const PANEL_WORKTREE_MAX_STATE_BYTES = MAX_EVIDENCE_STATE_BYTES

interface WorktreeFileDigest {
  readonly bytes: number
  readonly sha256: string
}

export interface WorktreeProjection {
  readonly kind: 'exact' | 'display'
  readonly displayErrors?: Readonly<Record<string, string>>
  /** Metadata versions for presentation invalidation only, never content evidence. */
  readonly fileVersions?: Readonly<Record<string, string>>
  readonly baseRevision: string
  readonly metadataFingerprint: string
  readonly revision: string
  /** Same observed worktree evidence, excluding system-derived experiences. */
  readonly evidenceRevision: string
  readonly design: Readonly<Record<string, DesignJournalValue>>
  readonly fileDigests: ReadonlyMap<string, WorktreeFileDigest>
  /** Per-file cache; a changed artifact does not require rereading every other artifact. */
  readonly fileCache?: ReadonlyMap<string, { stamp: string; digest: WorktreeFileDigest; text?: string }>
}

/** Overlay parseable canonical worktree files onto the last Published projection. */
async function projectWorktree(
  store: Pick<DesignFilesStore, 'listWorktreeFiles' | 'readWorktreeText' | 'readWorktreeBytes'> & Partial<Pick<DesignFilesStore, 'listDisplayFiles' | 'listDisplayInventory' | 'digestWorktreeFile' | 'supportsStreamingDigest' | 'evidenceIdentityForDigest'>>,
  published: Readonly<Record<string, DesignJournalValue>>,
  kitSkills: readonly DesignSkill[],
  baseRevision: string,
  previous?: WorktreeProjection,
  mode: 'exact' | 'display' = 'exact',
  signal?: AbortSignal,
): Promise<WorktreeProjection> {
  signal?.throwIfAborted()
  const inventory = mode === 'display' && store.listDisplayInventory ? await store.listDisplayInventory([...kitSkills.map(skill => skill.name), ...Object.keys(published)]) : undefined
  const worktreeFiles = inventory ? inventory.files : store.listDisplayFiles
    ? await store.listDisplayFiles([...kitSkills.map(skill => skill.name), ...Object.keys(published)])
    : await store.listWorktreeFiles()
  const metadataHash = createHash('sha256')
  for (const file of worktreeFiles) {
    metadataHash.update(file.path).update('\0')
      .update(String(file.size)).update('\0')
      .update(String(file.mtimeMs)).update('\0')
      .update(String(file.ctimeMs)).update('\0')
      .update(String(file.ino)).update('\0')
  }
  if (inventory?.incomplete) metadataHash.update(JSON.stringify(inventory.errors))
  const metadataFingerprint = metadataHash.digest('hex')
  if (previous?.kind === mode && previous.baseRevision === baseRevision && previous.metadataFingerprint === metadataFingerprint
    && !Object.keys(previous.displayErrors ?? {}).length) return previous
  const worktreePaths = worktreeFiles.map(file => file.path)
  const canonical = worktreePaths
    .filter((path) => {
      const parts = path.split('/')
      return parts.length === 2 && parts[0] !== '' && parts[1] === `${parts[0]}.json`
    })
    .sort()
  if (canonical.length > PANEL_WORKTREE_MAX_BUNDLES) {
    throw new Error(`design panel: worktree exceeds ${PANEL_WORKTREE_MAX_BUNDLES} Bundle states`)
  }
  const hash = createHash('sha256')
  const evidenceHash = createHash('sha256')
  // Older projects retain system-derived Scenario files here. Moving new
  // output to project-level scenarios/ did not turn those files into facts.
  const isEvidence = (path: string) => path !== '_experiences' && !path.startsWith('_experiences/')
  const design: Record<string, DesignJournalValue> = {}
  // Journal metadata describes the historical publication, not the currently
  // installed Kit. Preserve facts but always render with the pinned Kit's
  // current Panel declaration (including an explicit removal of panel.yaml).
  for (const skill of kitSkills) {
    const prior = published[skill.name]
    if (prior === undefined || !canonical.includes(`${skill.name}/${skill.name}.json`)) continue
    const panelYaml = skill.metadata?.panelYaml
    const skillManifest = skill.metadata?.skillManifest
    design[skill.name] = Object.freeze({
      state: prior.state,
      origin: prior.origin,
      ...(typeof panelYaml === 'string' ? { panelYaml } : {}),
      ...(typeof skillManifest === 'object' && skillManifest !== null && !Array.isArray(skillManifest)
        ? { skillManifest: skillManifest as Record<string, unknown> }
        : {}),
    })
  }
  const fileDigests = new Map<string, WorktreeFileDigest>()
  const fileCache = new Map<string, { stamp: string; digest: WorktreeFileDigest; text?: string }>()
  const stamps = new Map(worktreeFiles.map(file => [file.path, JSON.stringify([file.size, file.mtimeMs, file.ctimeMs, file.ino])]))
  const sizes = new Map(worktreeFiles.map(file => [file.path, file.size]))
  let totalBytes = 0
  const canonicalPaths = new Set(canonical)
  const displayErrors: Record<string, string> = { ...inventory?.errors }
  const fileVersions = Object.fromEntries(worktreeFiles.map(file => [file.path, `metadata:${stamps.get(file.path)}`]))
  for (const path of canonical) {
    signal?.throwIfAborted()
    try {
    if ((sizes.get(path) ?? 0) > PANEL_WORKTREE_MAX_BUNDLE_BYTES) throw new Error(`design panel: state too large: ${path}`)
    const stamp = stamps.get(path)!
    const cached = previous?.fileCache?.get(path)
    const text = cached?.stamp === stamp && cached.text !== undefined ? cached.text : await store.readWorktreeText(path, PANEL_WORKTREE_MAX_BUNDLE_BYTES, signal)
    if (text === undefined) continue
    const bytes = Buffer.byteLength(text, 'utf8')
    if (bytes > PANEL_WORKTREE_MAX_BUNDLE_BYTES) throw new Error(`design panel: state too large: ${path}`)
    totalBytes += bytes
    if (totalBytes > PANEL_WORKTREE_MAX_STATE_BYTES) {
      throw new Error(`design panel: worktree Bundle states exceed ${PANEL_WORKTREE_MAX_STATE_BYTES} bytes`)
    }
    hash.update(path).update('\0').update(text).update('\0')
    if (isEvidence(path)) evidenceHash.update(path).update('\0').update(text).update('\0')
    const digest = Object.freeze({ bytes, sha256: createHash('sha256').update(text).digest('hex') })
    fileDigests.set(path, digest)
    fileCache.set(path, { stamp, digest, text })
    try {
      const state = JSON.parse(text) as unknown
      if (typeof state !== 'object' || state === null || Array.isArray(state)) throw new Error('expected an object')
      const skill = path.slice(0, path.indexOf('/'))
      const prior = published[skill]
      const definition = kitSkills.find(entry => entry.name === skill)
      const metadata = definition?.metadata ?? design[skill]
      const panelYaml = metadata?.panelYaml
      const skillManifest = metadata?.skillManifest
      design[skill] = Object.freeze({
        state: state as Record<string, unknown>,
        origin: prior?.origin ?? 'agent',
        ...(typeof panelYaml === 'string' ? { panelYaml } : {}),
        ...(typeof skillManifest === 'object' && skillManifest !== null && !Array.isArray(skillManifest)
          ? { skillManifest: skillManifest as Record<string, unknown> }
          : {}),
      })
    } catch {
      // Let the client retain its last successful snapshot with an explicit read
      // failure. Never silently present old Published bytes as the current file.
      throw new Error(`design panel: current JSON is incomplete or invalid: ${path}`)
    }
    } catch (error) {
      if (mode !== 'display' || signal?.aborted) throw error
      delete design[path.split('/')[0]!]
      fileDigests.delete(path)
      fileCache.delete(path)
      displayErrors[path] = error instanceof Error ? error.message : String(error)
    }
  }
  // Artifact arrival and repair must also advance the polling identity even
  // when the Producer has not yet updated canonical JSON. This is what makes a
  // first-finished Worker artifact visible immediately. Attachment names are
  // content-addressed and immutable, so their paths suffice; ordinary design
  // artifacts include bytes so same-path repairs invalidate artifact readers.
  for (const path of worktreePaths) {
    signal?.throwIfAborted()
    if (canonicalPaths.has(path) || mode === 'display') continue
    if (path.includes('/attachments/')) {
      // Never load arbitrary upload bytes into the one-second polling path.
      hash.update(path).update('\0')
      if (isEvidence(path)) evidenceHash.update(path).update('\0')
      continue
    }
    const stamp = stamps.get(path)!
    const cached = previous?.fileCache?.get(path)
    let digest = cached?.stamp === stamp ? cached.digest : undefined
    if (digest === undefined) {
      if (store.digestWorktreeFile && store.supportsStreamingDigest !== false) digest = await store.digestWorktreeFile(path, signal)
      else {
        // Immutable/versioned readers retain their own bounded blob-read port.
        // Legacy/immutable adapters keep their operation budget. Large files
        // require a streaming capability rather than an unbounded fallback.
        const maxBytes = 64 * 1024 * 1024
        if ((sizes.get(path) ?? 0) > maxBytes) throw new Error(`design panel: streaming fingerprint required for ${path}`)
        const bytes = await store.readWorktreeBytes(path)
        if (bytes !== undefined && bytes.byteLength > maxBytes) throw new Error(`design panel: legacy artifact read exceeds ${maxBytes} bytes`)
        if (bytes !== undefined) digest = Object.freeze({ bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') })
      }
      if (digest === undefined) continue
    }
    // Private streamed object proofs support the immutable/live evidence fence.
    // Preserve the existing public projection/digest shape.
    digest = Object.freeze({ bytes: digest.bytes, sha256: digest.sha256 })
    // Only the compact digest enters the projection. Media storage is not a JSON
    // parsing budget; aggregate artifact bytes must not limit project capacity.
    const identity:ArtifactEvidenceIdentity|undefined=digest.bytes>LARGE_ARTIFACT_IDENTITY_BYTES
      ? await store.evidenceIdentityForDigest?.(path,digest,signal) : undefined
    const evidence=identity?{bytes:digest.bytes,identity}:digest
    appendArtifactEvidence(hash,path,evidence)
    if (isEvidence(path)) appendArtifactEvidence(evidenceHash,path,evidence)
    fileDigests.set(path, digest)
    fileCache.set(path, { stamp, digest })
  }
  if (mode === 'exact') {
    signal?.throwIfAborted()
    const after = store.listDisplayFiles ? await store.listDisplayFiles([...kitSkills.map(skill => skill.name), ...Object.keys(published)]) : await store.listWorktreeFiles()
    if (JSON.stringify(after) !== JSON.stringify(worktreeFiles)) throw new Error('design panel: worktree changed while fingerprinting; read it again after writing completes')
  }
  return Object.freeze({
    kind: mode,
    ...(mode === 'display' ? { fileVersions: Object.freeze(fileVersions), displayErrors: Object.freeze(displayErrors) } : {}),
    baseRevision,
    metadataFingerprint,
    revision: mode === 'display' ? `display:${metadataFingerprint}` : `${WORKTREE_REVISION_PREFIX}${hash.digest('hex')}`,
    evidenceRevision: mode === 'display' ? '' : `${WORKTREE_REVISION_PREFIX}${evidenceHash.digest('hex')}`,
    design: Object.freeze(design),
    fileDigests,
    fileCache,
  })
}

/** Exact content projection for execution, save and evidence authority. */
export function projectWorktreeDesign(...args: [store: Parameters<typeof projectWorktree>[0], published: Parameters<typeof projectWorktree>[1], kitSkills: Parameters<typeof projectWorktree>[2], baseRevision: string, previous?: WorktreeProjection, signal?: AbortSignal]): Promise<WorktreeProjection> {
  const [store, published, kitSkills, baseRevision, previous, signal] = args
  return projectWorktree(store, published, kitSkills, baseRevision, previous, 'exact', signal)
}

/** Presentation only: parses canonical records, inventories artifacts, reads no media bytes. */
export function projectWorktreeDisplay(...args: Parameters<typeof projectWorktreeDesign>): Promise<WorktreeProjection> {
  const [store, published, kitSkills, baseRevision, previous, signal] = args
  return projectWorktree(store, published, kitSkills, baseRevision, previous, 'display', signal)
}
