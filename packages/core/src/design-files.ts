/** Atomic persistence for the session-owned Design Files repository. */
import { snapshotJsonValue } from './json-value.ts'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { listDisplayFiles, listDisplayInventory } from './display-files.ts'
import type { WorktreeFileDigest } from './worktree-file-digest.ts'
import { gitArtifactEvidenceIdentity,type ArtifactEvidenceIdentity } from './design-evidence-fingerprint.ts'
import { requireDesignFileRelativePath } from './design-file-path.ts'
export { requireDesignFileRelativePath } from './design-file-path.ts'
import type { GitCommitReceipt, GitHistoryEntry, GitVersioning, GitWorkingFile } from './git.ts'
import {
  readConfinedBytes,
  readConfinedText,
  removeConfinedFile,
  writeConfinedBytes,
  writeConfinedText,
  type ConfinedTextFs,
  resolveConfinedFilePath,
} from './confined-fs.ts'

/** Minimal filesystem contract adapted from `ctx.fs`. */
export interface FsLike extends ConfinedTextFs {}

/** State revision used before a Design Files repository has its first commit. */
export const DESIGN_FILES_UNBORN_REVISION = 'unborn'

/** Project authority applied around every Design Files operation. */
export interface DesignFilesAccess {
  /** Revalidate one read against the currently selected, usable project. */
  read<T>(operation: () => Promise<T>): Promise<T>
  /** Serialize and revalidate one complete write, including Journal settlement. */
  mutate<T>(operation: () => Promise<T>): Promise<T>
}

const UNRESTRICTED_DESIGN_FILES_ACCESS: DesignFilesAccess = {
  read: operation => operation(),
  mutate: operation => operation(),
}

/** Write-time schema validation result. */
export type SchemaValidation = { ok: true } | { ok: false; error: string }

/** Validates a candidate before it is persisted. */
export type SchemaValidator = (state: unknown) => SchemaValidation

/** One committed write presented for plugin-owned Journal settlement. */
export interface DesignWriteEvent {
  /** Only for exact Panel retries. A historical save still owns this Bundle,
   * but a different design is now the project-wide review target. */
  readonly panelReplay?: 'current' | 'historical'
  readonly state: Record<string, unknown>
  readonly commit?: string
}

/** Compare actual file contents across text/byte views, without copying binary attachments. */
export function sameFile(a: string | Uint8Array | undefined, b: string | Uint8Array | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  const bytes = typeof a === 'string' ? Buffer.from(a) : Buffer.from(a.buffer, a.byteOffset, a.byteLength)
  return bytes.equals(typeof b === 'string' ? Buffer.from(b) : b)
}

function matchesState(text: string, state: unknown): boolean {
  try { return isDeepStrictEqual(JSON.parse(text), state) }
  catch { return false }
}

/** Atomic write inputs. */
export interface DesignWriteOptions {
  readonly origin: 'agent' | 'panel'
  /** Optional original canonical state; null explicitly means the file was absent. */
  readonly before?: unknown
  /** Published revision from which the Panel started editing attachments. */
  readonly beforeCheckpoint?: string
  readonly validate?: SchemaValidator
  readonly signal?: AbortSignal
  /** Exact JSON already authored on disk. It must encode the validated state. */
  readonly canonicalText?: string
  /** The server's existing read for this save, never a browser-supplied draft. */
  readonly panelBase?: Readonly<{ skill: string; checkpoint: string | undefined; text: string | undefined }>
  /** Artifact paths relative to the Design Files root. */
  readonly artifacts?: Readonly<Record<string, string | Uint8Array>>
  /** Complete artifact set owned by this Bundle after the write. */
  readonly ownedArtifacts?: readonly string[]
  /** Write the exact prepared publication bytes into the filesystem worktree before commit. */
  readonly syncPreparedBytesToWorktree?: boolean
  /** Preimages for a trusted transformation. Only its changed paths need write-back. */
  readonly worktreeSource?: ReadonlyMap<string, string | Uint8Array>
  /** Exact Published base the prepared write was validated against. */
  readonly expectedHead?: string
  /** Minimal execution authority stored in the Published Git commit itself. */
  readonly publication?: DesignPublishedExecution
  /** Non-execution event recorded once even when its file tree is unchanged. */
  readonly audit?: Readonly<{
    eventId: string
    kind: 'panel-save'
  }>
  /**
   * Awaited plugin Journal settlement after the file commit. A rejection is
   * surfaced as `DesignWriteSettlementError`; the committed files remain.
   */
  readonly settleEvent: (event: DesignWriteEvent) => Promise<void>
}

/** One terminal invocation audit, independent of Design validity or progress. */
export interface DesignInvocationAudit {
  readonly eventId: string
  readonly outcome: 'failed' | 'cancelled' | 'no-progress'
  /** Concrete diagnostics already reported by this invocation, not inferred causes. */
  readonly diagnostics?: readonly string[]
}

/** Result of recording the exact current Bundle filesystem fact. */
export interface DesignInvocationAuditResult {
  readonly commit: string
  readonly change: 'changed' | 'unchanged'
  readonly indexMaintenance?: GitCommitReceipt['indexMaintenance']
}

/** Latest recorded Bundle execution, distinct from its saved artifact state. */
export interface DesignInvocationOutcomeRead {
  readonly commit: string
  readonly invocationId: string
  readonly outcome: 'complete' | 'pause' | 'failed' | 'cancelled' | 'no-progress'
  readonly diagnostics?: readonly string[]
}

/** Restart-safe Producer execution authority carried by a Published commit. */
export interface DesignPublishedExecution {
  readonly skill: string
  readonly bundleVersion: string
  readonly invocationId: string
  readonly stateStatus: 'pending' | 'complete'
  readonly handoff: 'none' | 'must_edit' | 'user_continue'
  /** Invocation outcome is audit metadata and never controls Git cadence. */
  readonly outcome?: 'complete' | 'pause' | 'failed' | 'cancelled' | 'no-progress'
  /** Whether this audit commit changes the Design Files tree. */
  readonly change?: 'changed' | 'unchanged'
}

const EXECUTION_TRAILER = 'DSH-Design-Execution: '
const SKILL_TRAILER = 'DSH-Design-Skill: '
const EVENT_TRAILER = 'DSH-Design-Event: '
const INVOCATION_DIAGNOSTICS_TRAILER = 'DSH-Design-Invocation-Diagnostics: '

function invocationDiagnostics(lines: readonly string[], eventId: string): readonly string[] | undefined {
  for (const line of [...lines].reverse()) {
    if (!line.startsWith(INVOCATION_DIAGNOSTICS_TRAILER)) continue
    try {
      const value = JSON.parse(Buffer.from(line.slice(INVOCATION_DIAGNOSTICS_TRAILER.length), 'base64url').toString('utf8'))
      if (value?.eventId === eventId && Array.isArray(value.diagnostics)
        && value.diagnostics.every((item: unknown) => typeof item === 'string')) return Object.freeze([...value.diagnostics])
    } catch { /* Optional detail cannot invalidate a recorded terminal outcome. */ }
  }
  return undefined
}

function publishedSkillMarker(skill: string): string {
  return `${SKILL_TRAILER}${JSON.stringify(skill)}`
}

function parsePublishedExecution(value: unknown): DesignPublishedExecution | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (Object.keys(record).some(key => !['skill', 'bundleVersion', 'invocationId', 'stateStatus', 'handoff', 'outcome', 'change'].includes(key))
    || typeof record.skill !== 'string' || record.skill === ''
    || typeof record.bundleVersion !== 'string' || record.bundleVersion === ''
    || typeof record.invocationId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(record.invocationId)
    || (record.stateStatus !== 'pending' && record.stateStatus !== 'complete')
    || (record.handoff !== 'none' && record.handoff !== 'must_edit' && record.handoff !== 'user_continue')
    || (record.outcome !== undefined && !['complete', 'pause', 'failed', 'cancelled', 'no-progress'].includes(String(record.outcome)))
    || (record.change !== undefined && record.change !== 'changed' && record.change !== 'unchanged')) return undefined
  return Object.freeze({
    skill: record.skill,
    bundleVersion: record.bundleVersion,
    invocationId: record.invocationId,
    stateStatus: record.stateStatus,
    handoff: record.handoff,
    ...(record.outcome === undefined ? {} : { outcome: record.outcome as NonNullable<DesignPublishedExecution['outcome']> }),
    ...(record.change === undefined ? {} : { change: record.change as NonNullable<DesignPublishedExecution['change']> }),
  })
}

/** Decode only exact Bundle audit/publication trailers; prose is not settlement. */
function invocationOutcomeFromMessage(message: string, skill: string, commit: string): DesignInvocationOutcomeRead | undefined {
  const lines = message.trimEnd().split(/\r?\n/u)
  if (!lines.includes(publishedSkillMarker(skill))) return undefined
  for (const line of [...lines].reverse()) {
    if (!line.startsWith(EVENT_TRAILER)) continue
    try {
      const value = JSON.parse(Buffer.from(line.slice(EVENT_TRAILER.length), 'base64url').toString('utf8'))
      if (value?.kind === 'invocation' && typeof value.eventId === 'string'
        && /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(value.eventId)
        && ['failed', 'cancelled', 'no-progress'].includes(value.outcome)) {
        const diagnostics = invocationDiagnostics(lines, value.eventId)
        return Object.freeze({ commit, invocationId: value.eventId, outcome: value.outcome,
          ...(diagnostics === undefined ? {} : { diagnostics }) })
      }
    } catch { /* An unrelated or invalid trailer is not an invocation fact. */ }
  }
  const trailer = [...lines].reverse().find(line => line.startsWith(EXECUTION_TRAILER))
  if (trailer === undefined) return undefined
  try {
    const execution = parsePublishedExecution(JSON.parse(Buffer.from(trailer.slice(EXECUTION_TRAILER.length), 'base64url').toString('utf8')))
    if (execution?.skill === skill) return Object.freeze({ commit, invocationId: execution.invocationId,
      outcome: execution.outcome ?? (execution.stateStatus === 'complete' ? 'complete' : 'pause') })
  } catch { /* No valid publication authority at this commit. */ }
  return undefined
}

/** Atomic write outcome. */
export interface DesignWriteResult extends DesignWriteEvent {
  readonly diff: string
  /** An exact Panel retry can acknowledge an older save without owning the current Bundle. */
  readonly superseded?: true
  readonly indexMaintenance?: GitCommitReceipt['indexMaintenance']
  readonly recovery?: {
    readonly stage: 'journal' | 'diff'
    readonly state: 'pending'
    readonly message: string
  }
}

/** A Journal settlement or diff projection failed after its Design Files commit landed. */
export class DesignWriteSettlementError extends Error {
  readonly result: DesignWriteResult

  /**
   * Preserve the committed write receipt for explicit recovery.
   * @param result - committed state and checkpoint; diff may still be unavailable.
   * @param cause - post-commit follow-up failure.
   * @param stage - the follow-up that needs exact-event recovery.
   */
  constructor(result: DesignWriteResult, cause: unknown, stage: 'journal' | 'diff' = 'journal') {
    super(`design write committed, but ${stage === 'journal' ? 'plugin Journal settlement' : 'committed diff projection'} failed; retry the same event without changing files or Git configuration`, { cause })
    this.name = 'DesignWriteSettlementError'
    this.result = { ...result, recovery: { stage, state: 'pending', message: String(cause instanceof Error ? cause.message : cause).slice(0, 2048) } }
  }
}

function requireSkillName(skill: string): void {
  if (skill === '' || skill === '.' || skill === '..' || skill === '.git' || skill.includes('/') || skill.includes('\\') || skill.includes('\0')) {
    throw new Error(`invalid Design File skill ${JSON.stringify(skill)}`)
  }
}

/** Reads and atomically writes per-Bundle Design Files. */
export class DesignFilesStore {
  private readonly fs: FsLike
  private readonly git: GitVersioning
  private readonly rootDir: string
  private readonly access: DesignFilesAccess
  private readonly artifactProofs = new Map<string, { gitBlobSha1?:string;gitBlobSha256?:string }>()
  private objectFormat?:Promise<'sha1'|'sha256'>

  constructor(
    fs: FsLike,
    git: GitVersioning,
    rootDir: string,
    access: DesignFilesAccess = UNRESTRICTED_DESIGN_FILES_ACCESS,
  ) {
    this.fs = fs
    this.git = git
    this.rootDir = rootDir
    this.access = access
  }

  /** Project files share the same repository, mutation lane and selection checks. */
  projectFiles(): DesignFilesStore {
    return new DesignFilesStore(this.fs, this.git.projectFiles(), this.git.projectRoot, this.access)
  }

  get projectRoot(): string { return this.git.projectRoot }

  /** Absolute canonical JSON path for one Bundle. */
  pathFor(skill: string): string {
    return `${this.folderFor(skill)}/${skill}.json`
  }

  /** Absolute owning folder for one Bundle. */
  folderFor(skill: string): string {
    requireSkillName(skill)
    return `${this.rootDir}/${skill}`
  }

  /** Read the committed changes since a baseline. */
  diffSince(baseline?: string): Promise<string> {
    return this.access.read(() => this.git.diffSince(baseline))
  }

  /** Read one exact transaction's Design Files diff, including empty audit commits. */
  diffCommit(commit: string, signal?: AbortSignal): Promise<string> {
    return this.access.read(() => this.git.diffCommit(commit, signal))
  }

  /** Prior successful audit permits retry lookup; write() still verifies exact bytes. */
  hasPanelSaveAudit(skill: string, eventId: string, signal?: AbortSignal): Promise<boolean> {
    requireSkillName(skill)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(eventId)) {
      throw new Error('design panel save: invalid audit event ID')
    }
    return this.access.read(async () => {
      const head = await this.git.head(signal)
      if (head === undefined) return false
      const marker = `${EVENT_TRAILER}${Buffer.from(JSON.stringify({ eventId, kind: 'panel-save' }), 'utf8').toString('base64url')}`
      const commit = await this.git.latestCommitWithMessage(head, marker, signal)
      if (commit === undefined) return false
      const lines = (await this.git.commitMessageAt(commit, signal)).split(/\r?\n/u)
      return lines.includes(marker) && lines.includes(publishedSkillMarker(skill))
    })
  }

  /** Read the exact committed diff between two revisions, optionally for one path. */
  diffBetween(from: string, to: string, path?: string, signal?: AbortSignal): Promise<string> {
    if (path !== undefined) requireDesignFileRelativePath(path)
    return this.access.read(() => this.git.diffBetween(from, to, path, signal))
  }

  /** Read bounded newest-first Design Files history, optionally for one path. */
  history(limit: number, path?: string, signal?: AbortSignal): Promise<readonly GitHistoryEntry[]> {
    if (path !== undefined) requireDesignFileRelativePath(path)
    return this.access.read(() => this.git.history(limit, path, signal))
  }

  /** Resolve the latest committed Design Files revision, or undefined for an unborn repository. */
  head(signal?: AbortSignal): Promise<string | undefined> {
    return this.access.read(() => this.git.head(signal))
  }

  /** Verify that an exact revision belongs to the current Published ancestry. */
  isAncestor(ancestor: string, descendant: string, signal?: AbortSignal): Promise<boolean> {
    return this.access.read(() => this.git.isAncestor(ancestor, descendant, signal))
  }

  /** Read one file at an exact committed revision, or undefined when absent there. */
  readTextAt(commit: string, relativePath: string, signal?: AbortSignal): Promise<string | undefined> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(() => this.git.readTextAt(commit, relativePath, signal))
  }

  /** List every file path at one exact committed revision. */
  listPathsAt(commit: string, signal?: AbortSignal): Promise<readonly string[]> {
    return this.access.read(() => this.git.listPathsAt(commit, signal))
  }

  /** Product evidence identity; the actual commit remains the audit/snapshot pin. */
  designEvidenceRevisionAt(commit: string, signal?: AbortSignal): Promise<string> {
    return this.access.read(() => this.git.designEvidenceRevisionAt(commit, signal))
  }


  async sameDesignEvidenceAt(left: string, right: string, signal?: AbortSignal): Promise<boolean> {
    try {
      if (left === right) {
        await this.designEvidenceRevisionAt(left, signal) // Even identical pins must still exist.
        return true
      }
      const [a, b] = await Promise.all([this.designEvidenceRevisionAt(left, signal), this.designEvidenceRevisionAt(right, signal)])
      return a === b
    } catch {
      signal?.throwIfAborted()
      // Missing historical objects cannot prove equivalence. Do not rebase an
      // old assessment or invent evidence to repair it.
      return false
    }
  }

  /** List files currently present in the filesystem worktree. */
  listWorktreePaths(signal?: AbortSignal): Promise<readonly string[]> {
    return this.access.read(async () => Object.freeze((await this.git.listWorkingFiles(signal)).map(file => file.path)))
  }

  /** Read cheap metadata for worktree cache invalidation without loading bytes. */
  listWorktreeFiles(signal?: AbortSignal): Promise<readonly GitWorkingFile[]> {
    return this.access.read(() => this.git.listWorkingFiles(signal))
  }

  /** Bounded filesystem inventory for display, independent of the Git index. */
  listDisplayFiles(bundles: readonly string[]): Promise<readonly GitWorkingFile[]> {
    return this.access.read(() => listDisplayFiles(this.rootDir, bundles))
  }

  listDisplayInventory(bundles: readonly string[]) {
    return this.access.read(() => listDisplayInventory(this.rootDir, bundles))
  }

  /** Display hint only; saves and execution must continue to use head(). */
  pollHead(signal?: AbortSignal): Promise<string | undefined> {
    return this.access.read(() => this.git.pollHead(signal))
  }

  /** Read UTF-8 content from the filesystem worktree. */
  readWorktreeText(relativePath: string, maxBytes?: number, signal?: AbortSignal): Promise<string | undefined> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(async () => {
      signal?.throwIfAborted()
      if (maxBytes !== undefined && this.fs.readBytesBounded) {
        const path = await resolveConfinedFilePath(this.rootDir, relativePath)
        const bytes = await this.fs.readBytesBounded(path, maxBytes, signal)
        await resolveConfinedFilePath(this.rootDir, relativePath)
        return bytes === undefined ? undefined : Buffer.from(bytes).toString('utf8')
      }
      return readConfinedText(this.fs, this.rootDir, relativePath)
    })
  }

  /** Read byte-exact content from the filesystem worktree. */
  readWorktreeBytes(relativePath: string, maxBytes?: number, signal?: AbortSignal): Promise<Uint8Array | undefined> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(async () => {
      signal?.throwIfAborted()
      if (maxBytes !== undefined && this.fs.readBytesBounded) {
        const path = await resolveConfinedFilePath(this.rootDir, relativePath)
        const bytes = await this.fs.readBytesBounded(path, maxBytes, signal)
        await resolveConfinedFilePath(this.rootDir, relativePath)
        return bytes
      }
      if (maxBytes !== undefined) throw new Error('bounded Design File reads require readBytesBounded')
      if (this.fs.readBytes === undefined) throw new Error('binary Design File reads require readBytes')
      const content = await readConfinedBytes({ readBytes: this.fs.readBytes }, this.rootDir, relativePath)
      return content === undefined ? undefined : Uint8Array.from(content)
    })
  }

  /** Fingerprint a live regular file with bounded memory under the same project read authority. */
  digestWorktreeFile(relativePath: string, signal?: AbortSignal): Promise<WorktreeFileDigest | undefined> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(async () => {
      if (!this.fs.digestFile) throw new Error('streaming Design File fingerprints require digestFile')
      const path = await resolveConfinedFilePath(this.rootDir, relativePath)
      const digest = await (this.fs.fingerprintFile ? this.fs.fingerprintFile(path, signal) : this.fs.digestFile(path, signal))
      await resolveConfinedFilePath(this.rootDir, relativePath)
      const proof = digest as { gitBlobSha1?: string; gitBlobSha256?: string } | undefined
      if(digest&&proof&&(proof.gitBlobSha1||proof.gitBlobSha256)){
        if(this.artifactProofs.size>=1024)this.artifactProofs.delete(this.artifactProofs.keys().next().value!)
        this.artifactProofs.set(`${digest.bytes}:${digest.sha256}`,proof)
      }
      return digest ? { bytes:digest.bytes,sha256:digest.sha256 } : undefined
    })
  }

  get supportsStreamingDigest(): boolean { return typeof this.fs.digestFile === 'function' }

  /** Private evidence identity port; Panel content digest DTOs stay unchanged. */
  evidenceIdentityForDigest(relativePath:string,digest:WorktreeFileDigest,signal?:AbortSignal):Promise<ArtifactEvidenceIdentity|undefined>{
    requireDesignFileRelativePath(relativePath)
    return this.access.read(async()=>{
      signal?.throwIfAborted()
      let proof=this.artifactProofs.get(`${digest.bytes}:${digest.sha256}`)
      if(!proof&&this.fs.fingerprintFile){
        const path=await resolveConfinedFilePath(this.rootDir,relativePath)
        const reread=await this.fs.fingerprintFile(path,signal)
        await resolveConfinedFilePath(this.rootDir,relativePath)
        if(!reread||reread.bytes!==digest.bytes||reread.sha256!==digest.sha256)throw new Error('Artifact changed while verifying its evidence identity')
        proof=reread
        if(this.artifactProofs.size>=1024)this.artifactProofs.delete(this.artifactProofs.keys().next().value!)
        this.artifactProofs.set(`${digest.bytes}:${digest.sha256}`,proof)
      }
      if(!proof)return undefined // legacy adapters retain their existing identity
      const pending=this.objectFormat??=this.git.objectFormat(signal)
      let format:'sha1'|'sha256'
      try{format=await pending}catch(error){if(this.objectFormat===pending)this.objectFormat=undefined;throw error}
      signal?.throwIfAborted()
      const oid=format==='sha1'?proof.gitBlobSha1:proof.gitBlobSha256
      if(!oid)throw new Error('Large artifact Git identity unavailable from this filesystem adapter')
      return gitArtifactEvidenceIdentity(oid)
    })
  }

  blobInfoAt(commit: string, relativePath: string, signal?: AbortSignal): Promise<{ oid: string; size: number } | undefined> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(() => this.git.blobInfoAt(commit, relativePath, signal))
  }

  /** Write one UTF-8 Producer mutation to the filesystem worktree. */
  writeWorktreeText(relativePath: string, content: string): Promise<void> {
    requireDesignFileRelativePath(relativePath)
    return this.access.mutate(() => writeConfinedText(this.fs, this.rootDir, relativePath, content))
  }

  /** Write one byte-exact Producer mutation to the filesystem worktree. */
  writeWorktreeBytes(relativePath: string, content: Uint8Array): Promise<void> {
    requireDesignFileRelativePath(relativePath)
    return this.access.mutate(async () => {
      if (this.fs.writeBytes === undefined) throw new Error('binary Design File writes require writeBytes')
      await writeConfinedBytes({ writeBytes: this.fs.writeBytes, ensureDir: this.fs.ensureDir }, this.rootDir, relativePath, content)
    })
  }

  /** Remove one Producer-owned file from the filesystem worktree. */
  removeWorktreeFile(relativePath: string): Promise<void> {
    requireDesignFileRelativePath(relativePath)
    return this.access.mutate(async () => {
      if (this.fs.removeFile === undefined) throw new Error('Design File worktree removal requires removeFile')
      const existing = this.fs.readBytes === undefined
        ? await readConfinedText(this.fs, this.rootDir, relativePath)
        : await readConfinedBytes({ readBytes: this.fs.readBytes }, this.rootDir, relativePath)
      if (existing === undefined) return
      await removeConfinedFile({ removeFile: this.fs.removeFile }, this.rootDir, relativePath)
    })
  }

  /** Read one byte-exact file from an exact published revision. */
  readCurrentBytes(commit: string, relativePath: string, signal?: AbortSignal): Promise<Uint8Array | undefined> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(() => this.git.readBytesAt(commit, relativePath, signal))
  }

  /** Read bounded byte-exact content from an exact published revision. */
  readBytesAt(commit: string, relativePath: string, signal?: AbortSignal, maxBytes?: number): Promise<Uint8Array | undefined> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(() => this.git.readBytesAt(commit, relativePath, signal, maxBytes))
  }

  /** Read restart-safe Producer execution authority from an exact Published commit. */
  async readPublishedExecutionAt(commit: string, signal?: AbortSignal): Promise<DesignPublishedExecution | undefined> {
    return this.access.read(async () => {
      const message = await this.git.commitMessageAt(commit, signal)
      const trailer = message.trimEnd().split('\n').reverse().find(line => line.startsWith(EXECUTION_TRAILER))
      if (trailer === undefined) return undefined
      try {
        return parsePublishedExecution(JSON.parse(Buffer.from(trailer.slice(EXECUTION_TRAILER.length), 'base64url').toString('utf8')))
      } catch {
        return undefined
      }
    })
  }

  /** Only Panel handoffs can ignore another Bundle's files. A Journal
   * recovery also updates the latest project change and review target. */
  async isCurrentPublicationAt(
    commit: string, head: string, skill: string, signal?: AbortSignal, scope: 'project' | 'handoff' = 'project',
  ): Promise<boolean> {
    requireSkillName(skill)
    if (!await this.hasPublishedStateAt(commit, skill, signal)) return false
    if (commit === head) return true
    if (!await this.isAncestor(commit, head, signal)) return false
    const latest = await this.access.read(() => this.git.latestCommitWithMessage(head, publishedSkillMarker(skill), signal))
    // Legacy unmarked saves may follow the last marked Bundle commit.
    if (latest && latest !== commit && !await this.isAncestor(latest, commit, signal)) return false
    // Failed reads must leave recovery retryable, never prove supersession.
    return this.access.read(async () => {
      const evidence = (pin: string) => this.git.designEvidenceRevisionAt(pin, signal, scope === 'handoff' ? skill : undefined)
      return await evidence(commit) === await evidence(head)
    })
  }

  /** A retry or delayed callback may still own its Bundle after another
   * Bundle advanced the project. Read failures are not evidence of a change. */
  async panelSavePositionAt(
    commit: string, head: string | undefined, skill: string, signal?: AbortSignal,
  ): Promise<'current' | 'historical' | 'superseded'> {
    if (commit === head) return 'current'
    if (!head || !await this.isCurrentPublicationAt(commit, head, skill, signal, 'handoff')) return 'superseded'
    const original = await this.designEvidenceRevisionAt(commit, signal)
    return original === await this.designEvidenceRevisionAt(head, signal) ? 'current' : 'historical'
  }

  /** Panel saves have one parent. Read unfiltered history so even a
   * publication with identical content remains visible across a Journal gap. */
  async panelParentAt(commit: string, signal?: AbortSignal): Promise<string | undefined> {
    return this.access.read(async () => {
      const [parent] = await this.git.projectFiles().historyAt(commit, 1, undefined, signal, 1)
      return parent?.commit
    })
  }

  /** A recovered repository may retain Journal pins whose canonical blob is absent. */
  async hasPublishedStateAt(commit: string, skill: string, signal?: AbortSignal): Promise<boolean> {
    requireSkillName(skill)
    // Entry lookup reports missing commits/files without failing a save scope.
    return this.access.read(async () => (await this.git.blobOidAt(commit, `${skill}/${skill}.json`, signal)) !== undefined)
  }

  /**
   * Resolve the newest reachable execution publication for one Bundle, but
   * only while that publication's canonical blob is still current at HEAD.
   */
  async readLatestPublishedExecutionForSkillAt(
    head: string,
    skill: string,
    signal?: AbortSignal,
  ): Promise<Readonly<{ readonly commit: string; readonly execution: DesignPublishedExecution }> | undefined> {
    requireSkillName(skill)
    return this.access.read(async () => {
      const commit = await this.git.latestCommitWithMessage(head, publishedSkillMarker(skill), signal)
      if (commit === undefined) return undefined
      const message = await this.git.commitMessageAt(commit, signal)
      const trailer = message.trimEnd().split('\n').reverse().find(line => line.startsWith(EXECUTION_TRAILER))
      if (trailer === undefined) return undefined
      let execution: DesignPublishedExecution | undefined
      try {
        execution = parsePublishedExecution(JSON.parse(Buffer.from(trailer.slice(EXECUTION_TRAILER.length), 'base64url').toString('utf8')))
      } catch {
        return undefined
      }
      if (execution === undefined || execution.skill !== skill) return undefined
      const canonicalPath = `${skill}/${skill}.json`
      const publishedBlob = await this.git.blobOidAt(commit, canonicalPath, signal)
      const currentBlob = await this.git.blobOidAt(head, canonicalPath, signal)
      if (publishedBlob === undefined || publishedBlob !== currentBlob) return undefined
      return Object.freeze({ commit, execution })
    })
  }

  /**
   * Read the latest execution/audit for one Bundle or one of its invocations.
   * An interrupted binding may predate a later execution. Panel-only saves do
   * not settle an invocation, and empty failure commits remain observable.
   * The existing marker index skips newer unrelated history; older metadata
   * is traversed in bounded pages, without loading any native transcript.
   */
  async readLatestInvocationOutcomeForSkillAt(
    head: string,
    target: string | Pick<DesignPublishedExecution, 'skill' | 'invocationId'>,
    signal?: AbortSignal,
  ): Promise<DesignInvocationOutcomeRead | undefined> {
    const skill = typeof target === 'string' ? target : target.skill
    requireSkillName(skill)
    return this.access.read(async () => {
      const marker = publishedSkillMarker(skill)
      const latest = await this.git.latestCommitWithMessage(head, marker, signal)
      if (latest === undefined) return undefined
      const read = async (commit: string) => {
        const fact = invocationOutcomeFromMessage(await this.git.commitMessageAt(commit, signal), skill, commit)
        return typeof target === 'string' || fact?.invocationId === target.invocationId ? fact : undefined
      }
      const current = await read(latest)
      if (current !== undefined) return current
      for (let offset = 1; ; offset += 32) {
        // Path-filtered history drops unchanged terminal audit commits.
        const page = await this.git.projectFiles().historyAt(latest, 32, undefined, signal, offset, marker)
        for (const entry of page) {
          signal?.throwIfAborted()
          const outcome = await read(entry.commit)
          if (outcome !== undefined) return outcome
        }
        if (page.length < 32) return undefined
      }
    })
  }

  /** Compare one committed file across two exact revisions. */
  async samePublishedFileAt(left: string, right: string, relativePath: string, signal?: AbortSignal): Promise<boolean> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(async () => {
      const leftBlob = await this.git.blobOidAt(left, relativePath, signal)
      const rightBlob = await this.git.blobOidAt(right, relativePath, signal)
      return leftBlob !== undefined && leftBlob === rightBlob
    })
  }

  /** Compare bytes with a committed blob without treating mutable worktree bytes as authority. */
  matchesBytesAt(commit: string, relativePath: string, content: Uint8Array, signal?: AbortSignal): Promise<boolean> {
    requireDesignFileRelativePath(relativePath)
    return this.access.read(async () => {
      const actual = await this.git.blobOidAt(commit, relativePath, signal)
      if (actual === undefined) return false
      const bytes = Buffer.from(content)
      const expected = createHash(await this.git.objectFormat(signal))
        .update(`blob ${bytes.length}\0`)
        .update(bytes)
        .digest('hex')
      return actual === expected
    })
  }

  /** Reject non-transactional changes in the Design Files worktree. */
  assertCleanWorktree(signal?: AbortSignal): Promise<void> {
    return this.access.read(() => this.git.assertCleanWorktree(signal))
  }

  /** Read one Bundle's canonical JSON, or undefined when absent. */
  async read(skill: string): Promise<unknown | undefined> {
    requireSkillName(skill)
    return this.access.read(async () => {
      const text = await readConfinedText(this.fs, this.rootDir, `${skill}/${skill}.json`)
      if (text === undefined || text === '') return undefined
      return JSON.parse(text) as unknown
    })
  }

  /** Read one Bundle from the latest validated/published Git revision. */
  async readPublished(skill: string, signal?: AbortSignal): Promise<unknown | undefined> {
    return (await this.readPublishedSnapshot(skill, signal)).state
  }

  /** Read one canonical state and its exact checkpoint together, without caching HEAD. */
  async readPublishedSnapshot(skill: string, signal?: AbortSignal): Promise<Readonly<{
    skill: string
    checkpoint: string | undefined
    text: string | undefined
    state: unknown | undefined
  }>> {
    requireSkillName(skill)
    return this.access.read(async () => {
      const checkpoint = await this.git.head(signal)
      const text = checkpoint === undefined ? undefined : await this.git.readTextAt(checkpoint, `${skill}/${skill}.json`, signal)
      return Object.freeze({ skill, checkpoint, text, state: text === undefined || text === '' ? undefined : JSON.parse(text) as unknown })
    })
  }

  /**
   * Validate and snapshot all inputs, atomically commit canonical JSON and
   * explicit artifacts, then await plugin Journal settlement. File or Git
   * failures roll back. Journal failures remain visible without rolling back
   * the already committed Design Files checkpoint.
   */
  async write(skill: string, state: unknown, options: DesignWriteOptions): Promise<DesignWriteResult> {
    let frozenOptions = options
    if (Object.hasOwn(options, 'before')) {
      const before = snapshotJsonValue(options.before)
      if (before !== null && (typeof before !== 'object' || Array.isArray(before))) {
        throw new Error('design panel: original canonical state must be a JSON object or null')
      }
      frozenOptions = { ...options, before }
    }
    return this.access.mutate(() => this.writeAuthorized(skill, state, frozenOptions))
  }

  /** Commit only system-derived experience files; no Bundle state or Journal event. */
  async commitExperienceFiles(id: string, files: Readonly<Record<string, string | Uint8Array>>, signal?: AbortSignal): Promise<string | undefined> {
    if (!/^[A-Za-z0-9_-]{1,80}$/u.test(id)) throw new Error('Invalid experience ID')
    const prefix = `scenarios/${id}/`
    const contents = new Map(Object.entries(files))
    if (!contents.has(`${prefix}view.json`)) throw new Error('Experience publication needs its view index')
    for (const [path, value] of contents) {
      requireDesignFileRelativePath(path)
      if (!path.startsWith(prefix) || (typeof value !== 'string' && !(value instanceof Uint8Array))) throw new Error('Experience publication cannot change other files')
    }
    return this.access.mutate(async () => {
      const head = await this.git.head(signal)
      if (!this.fs.readBytes || !this.fs.writeBytes) throw new Error('Experience publication needs binary file support')
      const byteFs = { readBytes: this.fs.readBytes, writeBytes: this.fs.writeBytes, ensureDir: this.fs.ensureDir }
      const before = new Map<string, Uint8Array | undefined>()
      for (const path of contents.keys()) before.set(path, await readConfinedBytes(byteFs, this.rootDir, path))
      try {
        for (const [path, content] of contents) await writeConfinedBytes(byteFs, this.rootDir, path, typeof content === 'string' ? Buffer.from(content) : content)
        return await this.git.commitExact(`experience(${id}): refresh derived view`, contents, head, signal)
      } catch (error) {
        for (const [path, content] of before) {
          if (content === undefined) {
            if (this.fs.removeFile) await removeConfinedFile({ removeFile: this.fs.removeFile }, this.rootDir, path)
          } else await writeConfinedBytes(byteFs, this.rootDir, path, content)
        }
        throw error
      }
    })
  }

  /**
   * Commit the exact current Bundle worktree after an invocation that could not
   * publish valid Design state. This deliberately performs no Design schema
   * validation: Git records the filesystem fact so a later Producer can inspect
   * and repair it. The stable event id makes a repeated terminal callback
   * idempotent.
   */
  async auditInvocation(
    skill: string,
    audit: DesignInvocationAudit,
    signal?: AbortSignal,
  ): Promise<DesignInvocationAuditResult> {
    requireSkillName(skill)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(audit.eventId)
      || !['failed', 'cancelled', 'no-progress'].includes(audit.outcome)
      || (audit.diagnostics !== undefined && (!Array.isArray(audit.diagnostics) || audit.diagnostics.some(item => typeof item !== 'string')))) {
      throw new Error(`design invocation audit rejected for ${JSON.stringify(skill)}: invalid metadata`)
    }
    const diagnostics = audit.diagnostics === undefined ? undefined : [...audit.diagnostics]
    return this.access.mutate(async () => {
      const metadata = Object.freeze({ eventId: audit.eventId, kind: 'invocation', outcome: audit.outcome })
      const marker = `${EVENT_TRAILER}${Buffer.from(JSON.stringify(metadata), 'utf8').toString('base64url')}`
      const head = await this.git.head(signal)
      if (head !== undefined) {
        const prior = await this.git.latestCommitWithMessage(head, marker, signal)
        if (prior !== undefined) {
          return Object.freeze({ commit: prior, change: 'unchanged' as const })
        }
      }
      const prefix = `${skill}/`
      const tracked = head === undefined ? [] : (await this.git.listPathsAt(head, signal)).filter(path => path.startsWith(prefix))
      const present = (await this.git.listWorkingPaths(signal)).filter(path => path.startsWith(prefix))
      const paths = [...new Set([...tracked, ...present])].sort()
      const frozen = new Map<string, string | Uint8Array | undefined>()
      for (const path of paths) {
        const content = this.fs.readBytes === undefined
          ? await readConfinedText(this.fs, this.rootDir, path)
          : await readConfinedBytes({ readBytes: this.fs.readBytes }, this.rootDir, path)
        frozen.set(path, content === undefined
          ? undefined
          : typeof content === 'string' ? content : Uint8Array.from(content))
      }
      const detail = diagnostics === undefined ? '' : `\n${INVOCATION_DIAGNOSTICS_TRAILER}${Buffer.from(JSON.stringify({ eventId: audit.eventId, diagnostics }), 'utf8').toString('base64url')}`
      const message = `design(${skill}): agent ${audit.outcome}\n\n${publishedSkillMarker(skill)}\n${marker}${detail}`
      const receipt = await this.git.commitExactReceipt(message, frozen, head, signal, true)
      const commit = receipt.commit
      if (commit === undefined) throw new Error('design invocation audit: forced commit returned no revision')
      return Object.freeze({ commit, change: receipt.change!, ...(receipt.indexMaintenance === undefined ? {} : { indexMaintenance: receipt.indexMaintenance }) })
    })
  }

  private async writeAuthorized(skill: string, state: unknown, options: DesignWriteOptions): Promise<DesignWriteResult> {
    requireSkillName(skill)
    const snapshot = snapshotJsonValue(state)
    if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
      throw new Error(`design write rejected for ${JSON.stringify(skill)}: state is not losslessly JSON-serializable as an object`)
    }
    if (options.validate !== undefined) {
      const validation = options.validate(snapshot)
      if (!validation.ok) throw new Error(`design write rejected for ${JSON.stringify(skill)}: ${validation.error}`)
    }

    const stateSnapshot = snapshot as Record<string, unknown>
    const canonicalPath = `${skill}/${skill}.json`
    const { canonicalText } = options
    if (canonicalText !== undefined && !isDeepStrictEqual(JSON.parse(canonicalText), stateSnapshot)) {
      throw new Error(`design write rejected for ${JSON.stringify(skill)}: canonical text differs from validated state`)
    }
    const contents = new Map<string, string | Uint8Array>([[canonicalPath, canonicalText ?? `${JSON.stringify(stateSnapshot, null, 2)}\n`]])
    for (const [path, content] of Object.entries(options.artifacts ?? {})) {
      requireDesignFileRelativePath(path)
      if (!path.startsWith(`${skill}/`)) throw new Error(`artifact ${JSON.stringify(path)} is outside Bundle folder ${JSON.stringify(skill)}`)
      if (path === canonicalPath) throw new Error(`artifact path conflicts with canonical Design File: ${path}`)
      if (typeof content !== 'string' && !(content instanceof Uint8Array)) {
        throw new Error(`artifact ${JSON.stringify(path)} must contain text or bytes`)
      }
      contents.set(path, typeof content === 'string' ? content : Uint8Array.from(content))
    }

    const ownedArtifacts = options.ownedArtifacts === undefined
      ? undefined
      : new Set(options.ownedArtifacts)
    if (ownedArtifacts !== undefined) {
      if (ownedArtifacts.size !== options.ownedArtifacts?.length) {
        throw new Error(`design write rejected for ${JSON.stringify(skill)}: owned artifact paths must be unique`)
      }
      for (const path of ownedArtifacts) {
        requireDesignFileRelativePath(path)
        if (!path.startsWith(`${skill}/`)) throw new Error(`owned artifact ${JSON.stringify(path)} is outside Bundle folder ${JSON.stringify(skill)}`)
        if (path === canonicalPath) throw new Error(`owned artifact set must not include canonical Design File: ${path}`)
      }
      for (const path of Object.keys(options.artifacts ?? {})) {
        if (!ownedArtifacts.has(path)) {
          throw new Error(`artifact ${JSON.stringify(path)} is absent from the complete owned artifact set`)
        }
      }
    }

    const containsBytes = [...contents.values()].some((content) => content instanceof Uint8Array)
    const usesByteFs = this.fs.readBytes !== undefined && this.fs.writeBytes !== undefined
    if (containsBytes && !usesByteFs) {
      throw new Error('binary Design File artifacts require readBytes and writeBytes filesystem methods')
    }

    const head = await this.git.head(options.signal)
    const audit = options.audit
    const publication = options.publication === undefined ? undefined : parsePublishedExecution(options.publication)
    if (options.publication !== undefined && publication === undefined) {
      throw new Error(`design write rejected for ${JSON.stringify(skill)}: publication metadata is invalid`)
    }
    if (publication !== undefined && publication.skill !== skill) {
      throw new Error(`design write rejected for ${JSON.stringify(skill)}: publication skill does not match`)
    }
    if (audit !== undefined && (audit.kind !== 'panel-save' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(audit.eventId))) {
      throw new Error(`design write rejected for ${JSON.stringify(skill)}: audit metadata is invalid`)
    }
    if (publication !== undefined && audit !== undefined) {
      throw new Error(`design write rejected for ${JSON.stringify(skill)}: publication and audit metadata are mutually exclusive`)
    }
    const marker = audit !== undefined
      ? EVENT_TRAILER + Buffer.from(JSON.stringify(audit), 'utf8').toString('base64url')
      : publication !== undefined
        ? EXECUTION_TRAILER + Buffer.from(JSON.stringify(publication), 'utf8').toString('base64url')
        : undefined
    const prior = head !== undefined && marker !== undefined
      ? await this.git.latestCommitWithMessage(head, marker, options.signal) : undefined
    const panelValue = options.origin === 'panel' && canonicalText === undefined
    if (prior !== undefined) {
      const label = audit !== undefined ? 'audit event' : 'publication invocation'
      for (const [path, expected] of contents) {
        const actual = await this.git.readBytesAt(prior, path, options.signal)
        // The original audit owns its spelling, even after a later edit.
        if (panelValue && path === canonicalPath && actual && matchesState(Buffer.from(actual).toString('utf8'), stateSnapshot)) continue
        if (!sameFile(expected, actual)) {
          throw new Error(`design write rejected for ${JSON.stringify(skill)}: ${label} id was reused with different bytes at ${JSON.stringify(path)}`)
        }
      }
      if (ownedArtifacts !== undefined) {
        const committedArtifacts = (await this.git.listPathsAt(prior, options.signal))
          .filter(path => path.startsWith(`${skill}/`) && path !== canonicalPath).sort()
        if (JSON.stringify(committedArtifacts) !== JSON.stringify([...ownedArtifacts].sort())) {
          throw new Error(`design write rejected for ${JSON.stringify(skill)}: ${label} id was reused with a different artifact set`)
        }
      }
      // A superseded Panel retry only acknowledges the old save. Replaying
      // its event or diff would attribute that edit to a newer pending task.
      const original = { state: stateSnapshot, commit: prior, diff: '' }
      if (!audit || !head) return this.settleCommitted(original, options)
      const panelReplay = await this.panelSavePositionAt(prior, head, skill, options.signal)
      return panelReplay === 'superseded' ? { ...original, superseded: true } : this.settleCommitted({ ...original, panelReplay }, options)
    }
    // Retain unchanged JSON so formatting alone cannot release must_edit.
    if (panelValue && head !== undefined) {
      const base = options.panelBase
      const text = base?.skill === skill && base.checkpoint === head
        ? base.text : await this.git.readTextAt(head, canonicalPath, options.signal)
      if (text !== undefined && matchesState(text, stateSnapshot)) contents.set(canonicalPath, text)
    }
    // Compare only this Bundle's current worktree, after exact event replay and
    // before any canonical or artifact mutation. Unrelated commits do not fence
    // a Panel edit; a Native edit must never be silently overwritten.
    if (Object.hasOwn(options, 'before')) {
      const text = await readConfinedText(this.fs, this.rootDir, canonicalPath)
      const absent = text === undefined || text === ''
      const matches = options.before === null ? absent : !absent && matchesState(text, options.before)
      const conflict = () => Object.assign(new Error('PANEL_SAVE_CONFLICT: Design data changed after this Panel draft was opened. Your draft has not been saved.'), {
        code: 'PANEL_SAVE_CONFLICT',
      })
      if (!matches) throw conflict()
      // Canvas edits may leave the JSON index identical. Compare only the
      // blobs this draft replaces, and only after an intervening publication.
      const base = options.beforeCheckpoint
      if (base && head && base !== head) {
        for (const path of Object.keys(options.artifacts ?? {})) {
          if (await this.git.blobOidAt(base, path, options.signal) !== await this.git.blobOidAt(head, path, options.signal)) throw conflict()
        }
      }
    }
    // The original baseline fences a new publication. An exact replay instead
    // reconciles the already committed event above, without writing again.
    if (options.expectedHead !== undefined && head !== options.expectedHead
      && (!head || !await this.sameDesignEvidenceAt(options.expectedHead, head, options.signal))) {
      throw new Error(`design write rejected for ${JSON.stringify(skill)}: publication revision is stale; expected ${JSON.stringify(options.expectedHead)}, latest is ${JSON.stringify(head)}`)
    }
    const deletions = ownedArtifacts === undefined || head === undefined
      ? []
      : (await this.git.listPathsAt(head, options.signal)).filter(path => (
          path.startsWith(`${skill}/`)
          && path !== canonicalPath
          && !ownedArtifacts.has(path)
        ))
    const paths = [...new Set([...contents.keys(), ...deletions])].sort()
    if (options.syncPreparedBytesToWorktree !== false) {
      const source = options.worktreeSource
      const targets = source ? paths.filter(path => !sameFile(source.get(path), contents.get(path))) : paths
      const current = (path: string) => usesByteFs
        ? readConfinedBytes({ readBytes: this.fs.readBytes as NonNullable<FsLike['readBytes']> }, this.rootDir, path)
        : readConfinedText(this.fs, this.rootDir, path)
      // Check every derived target before changing any, including newly created files.
      if (source) for (const path of targets) {
        // A verified file removed by this write cannot already contain a child.
        // Checking the child on disk would try to traverse the file as a directory.
        if (!source.has(path) && deletions.some(file => source.has(file) && path.startsWith(`${file}/`))) continue
        if (!sameFile(source.get(path), await current(path))) {
          throw new Error(`design write rejected: ${path} changed during preparation. Retry with the current files.`)
        }
      }
      if (!this.fs.removeFile && targets.some(path => !contents.has(path))) {
        throw new Error('complete owned artifact writes require filesystem file removal')
      }
      for (const path of targets) {
        if (!contents.has(path) && (source || await current(path) !== undefined)) {
          await removeConfinedFile(
            { removeFile: this.fs.removeFile as NonNullable<FsLike['removeFile']> },
            this.rootDir,
            path,
          )
        }
      }
      for (const path of targets) {
        if (!contents.has(path)) continue
        const content = contents.get(path) as string | Uint8Array
        if (typeof content === 'string') await writeConfinedText(this.fs, this.rootDir, path, content)
        else await writeConfinedBytes({
          writeBytes: this.fs.writeBytes as NonNullable<FsLike['writeBytes']>,
          ensureDir: this.fs.ensureDir,
        }, this.rootDir, path, content)
      }
    }
    const frozen = new Map<string, string | Uint8Array | undefined>()
    for (const path of paths) frozen.set(path, contents.get(path))
    const auditLabel = publication?.outcome ?? 'update'
    const noChange = publication?.change === 'unchanged' ? ' (no file changes)' : ''
    const message = audit !== undefined
      ? `design(${skill}): panel save\n\n${publishedSkillMarker(skill)}\n${marker}`
      : publication === undefined
        ? `design(${skill}): ${options.origin} update`
      : `design(${skill}): ${options.origin} ${auditLabel}${noChange}\n\n${publishedSkillMarker(skill)}\n${marker}`
    const receipt = await this.git.commitExactReceipt(message, frozen, head, options.signal, publication !== undefined || audit !== undefined)
    const commit = receipt.commit
    const event: DesignWriteEvent = commit === undefined ? { state: stateSnapshot } : { state: stateSnapshot, commit }
    return this.settleCommitted({ ...event, diff: '', ...(receipt.indexMaintenance === undefined ? {} : { indexMaintenance: receipt.indexMaintenance }) }, options)
  }

  /** Once committed, every fallible follow-up preserves the exact receipt for recovery. */
  private async settleCommitted(result: DesignWriteResult, options: DesignWriteOptions): Promise<DesignWriteResult> {
    try {
      await options.settleEvent(result)
    } catch (error) {
      throw new DesignWriteSettlementError(result, error)
    }
    try {
      return { ...result, diff: result.commit === undefined ? '' : await this.git.diffCommit(result.commit, options.signal) }
    } catch (error) {
      throw new DesignWriteSettlementError(result, error, 'diff')
    }
  }
}
