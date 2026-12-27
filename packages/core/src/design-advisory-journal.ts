/**
 * Host-neutral durable advisory repository over one DesignJournalStorage.
 *
 * Individual publications, human decisions, and execution receipts persist as
 * journal facts, so restarts restore the exact review state. Historical audit
 * set facts remain readable through the journal fold but have no live writer.
 * Nothing here writes Design Files or grants authority to apply advice.
 */
import type { DesignChangedPayload, DesignKit } from './types.ts'
import { isDeepStrictEqual } from 'node:util'
import { locateDesignSourceValue } from './design-source-reference.ts'
import { createHash, randomUUID } from 'node:crypto'
import { DesignAdvisoryId, REVIEW_HOST_KIND, officialAdvisoryAttemptIds, parseDesignAdvisory, parseDesignAdvisoryReview, type DesignAdvisoryDecision, type DesignAdvisoryReview } from './design-advisory.ts'
import { DesignExecutionInvocationId } from './design-execution-runtime.ts'
import {
  parseAdvisoryReviewCompletion,
  parseDesignJournalFact,
  parseDesignJournalAdvisorySelection,
  type DesignAdvisoryActionState,
  type DesignAdvisoryActionTarget,
  type DesignAdvisoryExecutionState,
  type DesignAdvisorySelectionKind,
  type DesignJournalAdvisoryActionEntry,
  type DesignJournalAdvisoryEntry,
  type DesignJournalAdvisoryReviewCompletion,
  type DesignJournalAdvisoryReviewCompletionEntry,
} from './design-journal.ts'
import type { DesignJournalMutator, DesignJournalRead, DesignJournalStorage } from './design-journal-storage.ts'
import { advisoryItemActionKey, suppressRepeatedAdvisoryItems } from './advisory-review-memory.ts'
import { parseAdvisoryEvidenceBatch, type AdvisoryEvidenceBatch } from './advisory-evidence-reuse.ts'

/** Model-facing read, not a publication or acceptance. Keep stored advice intact. */
export function projectAdvisoryActionRead(entry: DesignJournalAdvisoryEntry) {
  const { advisory, ...disposition } = entry
  if (entry.status === 'accepted' && advisory.schemaVersion === 2
    && advisory.actionSpec.kind === 'review-choice') {
    const { profile } = advisory.actionSpec
    let instruction = entry.selection
      ? 'Keep the recorded selection. Do not select again or repeat an answered question.'
      : `For ${profile}, choose bundle, ${REVIEW_HOST_KIND[profile]} or no-action after revalidating the need.`
    if (profile === 'alignment') {
      instruction += ' Combine current evidence to rule out apparent conflicts. '
        + (entry.selection ? '' : 'If already answered, choose no-action unless the user explicitly reopens the decision. ')
        + 'Ask only about the remaining trade-off. Check every option and recommendation against all settled constraints.'
    }
    // Keep the choice and its receipt ahead of potentially long findings.
    return { instruction, entry: { ...disposition, advisory } }
  }
  // Legacy v1 entries use their execution state as status after acceptance.
  if (entry.status !== 'pending' && entry.status !== 'deferred'
    && entry.status !== 'rejected' && entry.status !== 'invalidated') return { entry: { ...disposition, advisory } }
  const { acceptanceInstruction: _acceptanceInstruction, ...findings } = advisory
  return {
    entry: { ...disposition, advisory: findings },
    instruction: `This advisory is ${entry.status}. Reading it does not accept it or initiate its proposed follow-up. Respond to the current user request without treating this advisory as an accepted task.`,
  }
}

/**
 * Resolve a caller's request from one durable snapshot. Validate the whole
 * group before writing any repairs. The same check at dispatch handles a
 * publication that became durable while the caller was awaiting admission.
 */
export function manualReviewPlan(journal: DesignJournalRead, target: { revision: number; checkpoint: string },
  projectId: string, kit: Pick<DesignKit, 'name' | 'version'>, requestId: string, profiles: readonly string[],
): { error: 'request-id-target-mismatch' | 'published-attempt-pin-mismatch' }
  | { repairs: DesignJournalAdvisoryReviewCompletion[]; pending: string[] } {
  const completed = new Set<string>()
  for (const record of journal.records) {
    if (record.type !== 'design/advisory-review-completed' || record.data.attemptId !== requestId) continue
    if (record.data.designRevision !== target.revision || record.data.commit !== target.checkpoint) {
      return { error: 'request-id-target-mismatch' }
    }
    completed.add(record.data.profile)
  }
  // Publication alone binds a request across versions, even after a crash.
  const publications = journal.snapshot.advisories ?? []
  for (const advisory of [...publications.map(entry => entry.advisory), ...(journal.snapshot.advisoryPublications ?? [])]) {
    const revision = Number(advisory.inputs.find(pin => pin.source === 'design-revision')?.revision)
    if (revision !== target.revision && Number.isSafeInteger(revision)
      && advisory.id === officialAdvisoryAttemptIds(advisory.profile, revision, requestId).advisoryId) {
      return { error: 'request-id-target-mismatch' }
    }
  }
  const repairs: DesignJournalAdvisoryReviewCompletion[] = [], pending: string[] = []
  for (const profile of profiles) {
    if (completed.has(profile)) continue
    const { advisoryId } = officialAdvisoryAttemptIds(profile, target.revision, requestId)
    const batch = journal.snapshot.advisoryPublications?.find(entry => entry.id === advisoryId)
    const existing = batch ?? publications.find(entry => entry.advisory.id === advisoryId)?.advisory
    if (!existing) {
      pending.push(profile)
      continue
    }
    const pin = (source: string) => existing.inputs.find(entry => entry.source === source)?.revision
    const kitPin = existing.inputs.find(entry => entry.source.startsWith('kit:'))
    const fallback = pin('knowledge-fallback')
    if (existing.profile !== profile || pin('design-revision') !== String(target.revision)
      || pin('design-commit') !== target.checkpoint || pin('design-project') !== projectId
      || kitPin?.source !== `kit:${kit.name}` || kitPin.revision !== kit.version
      || (pin('design-knowledge-source') === undefined && fallback === undefined)) {
      return { error: 'published-attempt-pin-mismatch' }
    }
    repairs.push({
      profile, attemptId: requestId, designRevision: target.revision, commit: target.checkpoint,
      itemCount: 'itemCount' in existing ? existing.itemCount : existing.items.length, kit: kit.name, kitVersion: kit.version,
      vocabularyRevision: pin('relation-vocabulary') ?? 'legacy-unavailable',
      // Source pins prove snapshot identity but cannot prove consumption.
      knowledgeUsed: false, fallbackReason: fallback ?? 'usage-not-observed',
    })
  }
  return { repairs, pending }
}

/** Compare the cited evidence inside the same atomic publication read. A change
 * retires this late result from the inbox, never an earlier human disposition. */
function historicalFindings(review: DesignAdvisoryReview, current: DesignJournalRead): Set<string> {
  const ids = new Set<string>()
  const pin = (source: string) => review.inputs.find(item => item.source === source)?.revision
  const revision = Number(pin('design-revision'))
  const anchor = current.records[revision - 1]
  if (!review.advisories.length
    || !anchor || anchor.type !== 'design/changed' || String(anchor.revision) !== pin('design-revision')
    || !anchor.data.commit || anchor.data.commit !== pin('design-commit')
    || pin('kit:' + anchor.data.kit) !== anchor.data.version
    || revision === current.snapshot.latestDesignChange?.journalRevision) return ids

  const before = new Map<string, DesignChangedPayload>(), after = new Map<string, DesignChangedPayload>()
  for (const record of current.records) {
    if (record.type === 'design/kit-selected') {
      if (record.revision > revision) return ids
      before.clear()
    }
    if (record.type !== 'design/changed') continue
    const target = record.revision <= revision ? before : after
    target.set(record.data.skill, record.data)
  }
  const committed = (change?: DesignChangedPayload) => change?.commit && change.execution?.stateStatus !== 'pending'
    && change.kit === anchor.data.kit && change.version === anchor.data.version
  const changed = (reference: string) => {
    // A leading source locator may be followed by notes. Never interpret the
    // notes, a file name alone or an array position as a record identity.
    const match = /^(?:design_files\/)?([^/\s]+)\/\1\.json#(\/[^\s]+)(?:\s|$)/u.exec(reference)
    if (!match) return false
    const old = before.get(match[1]!), latest = after.get(match[1]!)
    if (!old || !latest || !committed(old) || !committed(latest) || old.commit === latest.commit) return false
    try {
      const a = locateDesignSourceValue(old.state, match[2]!)
      const b = locateDesignSourceValue(latest.state, match[2]!)
      return a.found && b.found && !a.positional && !b.positional && !isDeepStrictEqual(a.value, b.value)
    } catch { return false } // An unresolvable locator cannot prove change.
  }
  for (const child of review.advisories) {
    if (child.items[0]!.references.some(changed)) ids.add(child.id)
  }
  return ids
}

/** Canonical advisory JSON used to detect conflicting republishes. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
}

/** Strictly parse one human disposition at the repository boundary. */
function parseDecision(value: unknown): { readonly advisoryId: DesignAdvisoryId; readonly decision: DesignAdvisoryDecision } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('design advisory journal: decision must be a plain object')
  }
  const record = value as Record<string, unknown>
  const fields = Object.keys(record)
  if (fields.length !== 2 || !fields.includes('advisoryId') || !fields.includes('decision')) {
    throw new Error('design advisory journal: decision requires exactly advisoryId and decision')
  }
  if (typeof record.advisoryId !== 'string') throw new Error('design advisory journal: advisoryId must be text')
  if (record.decision !== 'accepted' && record.decision !== 'rejected' && record.decision !== 'deferred') {
    throw new Error('design advisory journal: decision must be accepted, rejected, or deferred')
  }
  return Object.freeze({ advisoryId: DesignAdvisoryId(record.advisoryId), decision: record.decision })
}

/** Trusted action target resolved from one v2 actionSpec against an exact Kit. */
export interface ResolvedDesignAdvisoryAction {
  readonly actionId: string
  readonly target: DesignAdvisoryActionTarget
}

/** Caller-selected follow-up; the Host validates current pins before this API. */
export interface DesignAdvisorySelectionRequest {
  readonly advisoryId: DesignAdvisoryId
  readonly acceptanceReceiptId: string
  readonly kind: DesignAdvisorySelectionKind
  readonly reason: string
  readonly expectedJournalRevision?: number
}

/** Result of atomically claiming one action receipt attempt. */
export interface DesignAdvisoryActionClaim {
  readonly claimed: boolean
  readonly advisoryId: DesignAdvisoryId
  readonly action: DesignJournalAdvisoryActionEntry
  readonly attemptId: string
  readonly effectiveInvocationId: DesignExecutionInvocationId
}

/**
 * Async advisory repository keyed by the journal's opaque conversation
 * identity. All operations serialize per conversation inside the underlying
 * storage queue, and every read model comes from the strict journal fold.
 */
export class DesignAdvisoryJournal {
  private readonly storage: DesignJournalStorage

  /**
   * Bind the repository to one trusted journal storage.
   * @param storage - durable per-conversation design journal owner.
   */
  constructor(storage: DesignJournalStorage) {
    this.storage = storage
  }

  /**
   * Persist one advisory publication for a conversation.
   * The duplicate-id comparison and the append run as one atomic
   * per-conversation operation. Republishing an id with identical content
   * appends nothing; different content for the same id fails loud.
   * @param conversation - opaque caller-owned conversation identity.
   * @param advisory - untrusted advisory value validated before persistence.
   * @returns frozen entries in publication order after the operation.
   */
  async publish(conversation: string, advisory: unknown): Promise<readonly DesignJournalAdvisoryEntry[]> {
    return (await this.publishReview(conversation, advisory)).snapshot.advisories
  }

  /** Check a review's binding at the storage decision, after the queued read.
   * Once accepted here, the fact belongs to this journal even if delivery stops. */
  private mutateReview(conversation: string, current: (() => boolean) | undefined, decide: DesignJournalMutator) {
    return this.storage.atomicMutate(conversation, read => current && !current() ? undefined : decide(read))
  }

  /** Return the post-decision fold so a publisher need not race a later read. */
  async publishReview(conversation: string, advisory: unknown, scope?: () => boolean): Promise<DesignJournalRead> {
    const parsed = parseDesignAdvisory(advisory)
    const { read } = await this.mutateReview(conversation, scope, current => {
      const existing = current.snapshot.advisories.find((entry) => entry.advisory.id === parsed.id)
      if (existing !== undefined) {
        if (canonical(existing.advisory) !== canonical(parsed)) {
          throw new Error(`design advisory journal: id ${JSON.stringify(parsed.id)} was republished with different content`)
        }
        return undefined
      }
      const filtered = suppressRepeatedAdvisoryItems(parsed, current.snapshot.advisories)
      if (parsed.items.length > 0 && filtered.items.length === 0) return undefined
      return { type: 'design/advisory-published', data: filtered }
    })
    return read
  }

  /** Publish one complete analysis atomically, including its independent decisions.
   * Replay compares the original result before filtering, so a changed human
   * disposition cannot turn a retry into another publication. */
  async publishAnalysis(conversation: string, value: unknown, scope?: () => boolean): Promise<DesignJournalRead> {
    const review = parseDesignAdvisoryReview(value)
    const fingerprint = createHash('sha256').update(canonical(review)).digest('hex')
    const { read } = await this.mutateReview(conversation, scope, current => {
      const previous = current.snapshot.advisoryPublications?.find(entry => entry.id === review.id)
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new Error('design advisory journal: review id was republished with different content')
        return undefined
      }
      // An upgrade may retry a result whose old aggregate publication reached
      // disk before its completion receipt. Preserve that exact old decision;
      // do not split or re-publish historical cards during recovery.
      const legacy = current.snapshot.advisories.find(entry => entry.advisory.id === review.id)?.advisory
      if (legacy) {
        const same = legacy.schemaVersion === 2 && legacy.profile === review.profile
          && legacy.resultRef === review.resultRef && canonical(legacy.inputs) === canonical(review.inputs)
          && legacy.items.length === review.advisories.length && review.advisories.every(child => {
            const item = legacy.items.find(item => item.id === child.items[0]!.id)
            return item && child.kind === legacy.kind && canonical(item) === canonical(child.items[0])
              && advisoryItemActionKey(legacy, item) === advisoryItemActionKey(child, child.items[0]!)
          })
        if (!same) throw new Error('design advisory journal: legacy review id was republished with different content')
        return undefined
      }
      const historical = historicalFindings(review, current)
      const entries = [...current.snapshot.advisories]
      const advisories = review.advisories.filter(advisory => {
        if (entries.some(entry => entry.advisory.id === advisory.id)
          || current.snapshot.advisoryPublications?.some(entry => entry.id === advisory.id || entry.historicalOnlyIds?.includes(advisory.id))) {
          throw new Error('design advisory journal: independent advisory id already published')
        }
        if (historical.has(advisory.id)) return true
        if (suppressRepeatedAdvisoryItems(advisory, entries).items.length === 0) return false
        entries.push({ advisory, status: 'pending', publicationId: review.id })
        return true
      })
      return { type: 'design/advisory-review-published', data: { ...review,
        advisories, fingerprint, itemCount: review.advisories.length,
        ...(historical.size ? { historicalOnlyIds: [...historical] } : {}) } }
    })
    return read
  }

  /**
   * Persist one explicit human disposition for a conversation advisory.
   * Validation and the append run as one atomic per-conversation operation.
   * Repeating the recorded terminal decision appends nothing; deciding an
   * unknown or next-boundary advisory, or changing a terminal decision,
   * fails loud.
   * @param conversation - opaque caller-owned conversation identity.
   * @param decision - untrusted disposition validated before persistence.
   * @returns frozen entries in publication order after the operation.
   */
  async decide(
    conversation: string,
    decision: unknown,
    resolvedActions: readonly ResolvedDesignAdvisoryAction[] = [],
  ): Promise<readonly DesignJournalAdvisoryEntry[]> {
    const parsed = parseDecision(decision)
    const receiptId = randomUUID()
    const { read } = await this.storage.atomicMutate(conversation, (current) => {
      const entry = current.snapshot.advisories.find((candidate) => candidate.advisory.id === parsed.advisoryId)
      if (entry === undefined) {
        throw new Error(`design advisory journal: decision references unknown advisory ${JSON.stringify(parsed.advisoryId)}`)
      }
      if (entry.advisory.attention !== 'human-review') {
        throw new Error(`design advisory journal: next-boundary advisory ${JSON.stringify(parsed.advisoryId)} cannot receive a decision`)
      }
      if (parsed.decision === 'accepted') {
        if (entry.acceptanceReceiptId !== undefined) return undefined
        if (entry.status === 'rejected' || entry.status === 'invalidated' || entry.status === 'completed') {
          throw new Error(`design advisory journal: disposed advisory ${JSON.stringify(parsed.advisoryId)} cannot be accepted`)
        }
        if (entry.advisory.schemaVersion === 2) {
          return {
            type: 'design/advisory-accepted',
            data: {
              advisoryId: parsed.advisoryId,
              acceptanceReceiptId: receiptId,
              actions: resolvedActions.map(action => ({ ...action, receiptId: randomUUID() })),
            },
          }
        }
        if (resolvedActions.length > 0) {
          throw new Error(`design advisory journal: legacy advisory ${JSON.stringify(parsed.advisoryId)} cannot resolve action receipts`)
        }
        return { type: 'design/advisory-execution', data: { advisoryId: parsed.advisoryId, receiptId, state: 'accepted' } }
      }
      if (entry.status === 'accepted' || entry.status === 'queued' || entry.status === 'running'
        || entry.status === 'failed' || entry.status === 'needs-user-input' || entry.status === 'completed'
        || entry.status === 'invalidated' || entry.status === 'rejected') {
        if (entry.status === parsed.decision) return undefined
        throw new Error(`design advisory journal: terminal decision for ${JSON.stringify(parsed.advisoryId)} cannot change`)
      }
      return { type: 'design/advisory-decided', data: parsed }
    })
    return read.snapshot.advisories
  }

  /**
   * Atomically select one accepted review follow-up. Discovery declarations are
   * not an allowlist. The trusted Host resolves current exact Bundle pins; this
   * repository binds the choice to the immutable acceptance and entity scope.
   * Identical replay appends nothing, and a recorded choice cannot be replaced.
   */
  async selectReviewAction(
    conversation: string,
    request: DesignAdvisorySelectionRequest,
    resolvedAction?: ResolvedDesignAdvisoryAction,
  ): Promise<DesignJournalAdvisoryEntry> {
    const { expectedJournalRevision, ...selection } = request
    if (expectedJournalRevision !== undefined && (!Number.isSafeInteger(expectedJournalRevision) || expectedJournalRevision < 0)) {
      throw new Error('design advisory journal: expectedJournalRevision must be a non-negative safe integer')
    }
    const parsed = parseDesignJournalAdvisorySelection({
      ...selection,
      actions: resolvedAction === undefined ? [] : [{ ...resolvedAction, receiptId: randomUUID() }],
    })
    const { read } = await this.storage.atomicMutate(conversation, current => {
      const entry = current.snapshot.advisories.find(candidate => candidate.advisory.id === parsed.advisoryId)
      if (entry?.selection !== undefined) {
        if (entry.status !== 'accepted') throw new Error('design advisory journal: disposed selection cannot be reused')
        const prior = entry.selection
        const stripReceipt = (actions: readonly { readonly actionId: string; readonly target: DesignAdvisoryActionTarget }[]) =>
          actions.map(action => ({ actionId: action.actionId, target: action.target }))
        if (prior.acceptanceReceiptId !== parsed.acceptanceReceiptId || prior.kind !== parsed.kind
          || prior.reason !== parsed.reason || canonical(stripReceipt(prior.actions)) !== canonical(stripReceipt(parsed.actions))) {
          throw new Error('design advisory journal: selected advisory cannot change choice or target')
        }
        return undefined
      }
      // The read binds this acceptance and the Design inputs. Other cards and
      // background review receipts can advance the log without changing either.
      if (expectedJournalRevision !== undefined && (expectedJournalRevision > current.revision
        || current.records.slice(expectedJournalRevision).some(record =>
          record.type === 'design/changed' || record.type === 'design/kit-selected'
          || ('advisoryId' in record.data && record.data.advisoryId === parsed.advisoryId)
          || (record.type === 'design/advisory-set-published'
            && record.data.invalidations.some(item => item.advisoryId === parsed.advisoryId))))) {
        throw new Error(`design advisory journal: journal revision changed before selection (expected ${expectedJournalRevision}, current ${current.snapshot.revision}). Call design_read_review_action for this advisory again, revalidate, and copy its top-level revision (DesignJournal), not the advisory's design-revision; waiting or retrying the same stale value cannot resolve this conflict.`)
      }
      return { type: 'design/advisory-action-selected', data: parsed }
    })
    const entry = read.snapshot.advisories.find(candidate => candidate.advisory.id === parsed.advisoryId)
    if (entry === undefined) throw new Error('design advisory journal: selected advisory disappeared')
    return entry
  }

  /**
   * Persist one completed advisory review pass for a conversation. An empty
   * findings list is a real completion and is recorded like any other; failed,
   * cancelled, or stale runs must never reach this method. Repeating an
   * identical completion appends nothing; a different pass for the same
   * profile appends and the fold's latest-wins read model supersedes the
   * previous one.
   * @param conversation - opaque caller-owned conversation identity.
   * @param completion - untrusted completion validated before persistence.
   * @returns whether a fact was appended, plus the exact post-operation
   *   completion entry for the profile.
   */
  async recordReviewCompletion(
    conversation: string,
    completion: unknown,
    scope?: () => boolean,
  ): Promise<{ readonly recorded: boolean; readonly entry: DesignJournalAdvisoryReviewCompletionEntry | undefined }> {
    const parsed = parseAdvisoryReviewCompletion(completion)
    const mutation = await this.mutateReview(conversation, scope, (current) => {
      if (parsed.attemptId !== undefined) {
        const prior = current.records.find((record) => {
          if (record.type !== 'design/advisory-review-completed') return false
          return record.data.attemptId === parsed.attemptId && record.data.profile === parsed.profile
        })
        if (prior !== undefined) {
          if (prior.type !== 'design/advisory-review-completed') throw new Error('design advisory journal: invalid completion identity')
          if (prior.data.designRevision !== parsed.designRevision || prior.data.commit !== parsed.commit) {
            throw new Error(`design advisory journal: request ${JSON.stringify(parsed.attemptId)} cannot change target`)
          }
          return undefined
        }
      }
      const existing = current.snapshot.reviewCompletions.find((entry) => entry.profile === parsed.profile)
      if (existing !== undefined) {
        // A late pass for an older Design revision appends nothing: the newer
        // completion remains the profile's read-model truth.
        if (existing.designRevision > parsed.designRevision) return undefined
        const { journalRevision: _existingRevision, ...existingCompletion } = existing
        // Equal results are idempotent only within one uninterrupted pass.
        // A publication in between can still acquire its missing receipt.
        // Keep the newer pass (even empty) ordered after that publication.
        if (canonical(existingCompletion) === canonical(parsed)
          && !current.snapshot.advisories.some(({ advisory, publishedRevision }) =>
            publishedRevision !== undefined && publishedRevision > existing.journalRevision && advisory.profile === parsed.profile
            && advisory.inputs.some(pin => pin.source === 'design-revision' && pin.revision === String(parsed.designRevision)))
          && !current.snapshot.advisoryPublications?.some(publication => publication.journalRevision > existing.journalRevision
            && publication.profile === parsed.profile && publication.inputs.some(pin =>
              pin.source === 'design-revision' && pin.revision === String(parsed.designRevision)))) {
          return undefined
        }
      }
      return { type: 'design/advisory-review-completed', data: parsed }
    })
    const entry = mutation.read.snapshot.reviewCompletions.find((candidate) => candidate.profile === parsed.profile)
    return { recorded: mutation.changed, entry }
  }

  /** Append delivered-source observations once, without changing review state. */
  async recordEvidence(
    conversation: string,
    evidence: unknown,
    scope?: () => boolean,
  ): Promise<{ readonly recorded: boolean; readonly batch: AdvisoryEvidenceBatch }> {
    const batch = parseAdvisoryEvidenceBatch(evidence)
    const mutation = await this.mutateReview(conversation, scope, current => {
      const prior = current.records.find(record => record.type === 'design/advisory-evidence-observed'
        && record.data.projectId === batch.projectId && record.data.profile === batch.profile && record.data.runId === batch.runId)
      if (prior?.type === 'design/advisory-evidence-observed') {
        if (canonical(prior.data) !== canonical(batch)) {
          throw new Error('design advisory journal: evidence run cannot change its observed input')
        }
        return undefined
      }
      return { type: 'design/advisory-evidence-observed', data: batch }
    })
    return { recorded: mutation.changed, batch }
  }

  /** Read original-source observations; no completion or coverage is inferred. */
  async readEvidence(conversation: string): Promise<readonly AdvisoryEvidenceBatch[]> {
    const read = await this.storage.read(conversation)
    return Object.freeze(read.records.flatMap(record => record.type === 'design/advisory-evidence-observed' ? [record.data] : []))
  }

  /** Advance one accepted receipt with compare-and-set lifecycle semantics. */
  async advanceExecution(
    conversation: string,
    value: { readonly advisoryId: DesignAdvisoryId; readonly receiptId: string; readonly state: Exclude<DesignAdvisoryExecutionState, 'accepted'> },
  ): Promise<readonly DesignJournalAdvisoryEntry[]> {
    void conversation
    void value
    throw new Error('design advisory journal: legacy acceptance receipts are disposition evidence, not tool authority')
  }

  /** Atomically claim an accepted receipt for one executor. */
  async claimExecution(conversation: string, receiptId: string): Promise<{ readonly claimed: boolean; readonly entry: DesignJournalAdvisoryEntry }> {
    void conversation
    void receiptId
    throw new Error('design advisory journal: legacy acceptance receipts are disposition evidence, not tool authority')
  }

  /**
   * Atomically claim a new attempt for one exact v2 action receipt.
   * `allowOrphanedRunning` is process-owner evidence supplied by DesignService;
   * the journal still CASes the exact persisted attempt before replacement.
   */
  async claimActionExecution(
    conversation: string,
    request: {
      readonly receiptId: string
      readonly proposedInvocationId: DesignExecutionInvocationId
      readonly allowOrphanedRunning?: boolean
    },
  ): Promise<DesignAdvisoryActionClaim> {
    const nextAttemptId = randomUUID()
    let advisoryId: DesignAdvisoryId | undefined
    const mutation = await this.storage.atomicMutate(conversation, (current) => {
      const entry = current.snapshot.advisories.find(candidate => candidate.actionReceipts?.some(action => action.receiptId === request.receiptId))
      const action = entry?.actionReceipts?.find(candidate => candidate.receiptId === request.receiptId)
      if (entry === undefined || action === undefined) {
        throw new Error(`design advisory journal: unknown action receipt ${JSON.stringify(request.receiptId)}`)
      }
      advisoryId = entry.advisory.id
      if (action.state === 'completed') return undefined
      if (action.state === 'running' && request.allowOrphanedRunning !== true) return undefined
      const logicalInvocationId = action.logicalInvocationId ?? request.proposedInvocationId
      return {
        type: 'design/advisory-action-attempt',
        data: {
          advisoryId,
          receiptId: request.receiptId,
          attemptId: nextAttemptId,
          logicalInvocationId,
          state: 'running',
          ...(action.state === 'running' ? { supersedesAttemptId: action.attemptId } : {}),
        },
      }
    })
    const entry = mutation.read.snapshot.advisories.find(candidate => candidate.advisory.id === advisoryId)
    const action = entry?.actionReceipts?.find(candidate => candidate.receiptId === request.receiptId)
    if (entry === undefined || action?.attemptId === undefined || action.logicalInvocationId === undefined) {
      throw new Error(`design advisory journal: action receipt ${JSON.stringify(request.receiptId)} disappeared`)
    }
    return Object.freeze({
      claimed: mutation.changed,
      advisoryId: entry.advisory.id,
      action,
      attemptId: action.attemptId,
      effectiveInvocationId: action.logicalInvocationId,
    })
  }

  /** Settle the exact current attempt; repeated identical settlement is idempotent. */
  async settleActionExecution(
    conversation: string,
    request: {
      readonly receiptId: string
      readonly attemptId: string
      readonly state: Exclude<DesignAdvisoryActionState, 'ready' | 'running'>
    },
  ): Promise<DesignJournalAdvisoryActionEntry> {
    let advisoryId: DesignAdvisoryId | undefined
    const mutation = await this.storage.atomicMutate(conversation, (current) => {
      const entry = current.snapshot.advisories.find(candidate => candidate.actionReceipts?.some(action => action.receiptId === request.receiptId))
      const action = entry?.actionReceipts?.find(candidate => candidate.receiptId === request.receiptId)
      if (entry === undefined || action === undefined) {
        throw new Error(`design advisory journal: unknown action receipt ${JSON.stringify(request.receiptId)}`)
      }
      advisoryId = entry.advisory.id
      if (action.attemptId !== request.attemptId || action.logicalInvocationId === undefined) {
        throw new Error(`design advisory journal: action settlement does not own current attempt ${JSON.stringify(request.attemptId)}`)
      }
      if (action.state === request.state) return undefined
      return {
        type: 'design/advisory-action-attempt',
        data: {
          advisoryId,
          receiptId: request.receiptId,
          attemptId: request.attemptId,
          logicalInvocationId: action.logicalInvocationId,
          state: request.state,
        },
      }
    })
    const entry = mutation.read.snapshot.advisories.find(candidate => candidate.advisory.id === advisoryId)
    const action = entry?.actionReceipts?.find(candidate => candidate.receiptId === request.receiptId)
    if (action === undefined) throw new Error(`design advisory journal: action receipt ${JSON.stringify(request.receiptId)} disappeared`)
    return action
  }

  /**
   * List one conversation's advisories and dispositions.
   * @param conversation - opaque caller-owned conversation identity.
   * @returns frozen entries in publication order at the latest revision.
   */
  async list(conversation: string): Promise<readonly DesignJournalAdvisoryEntry[]> {
    return (await this.storage.read(conversation)).snapshot.advisories
  }

  /**
   * Subscribe to persisted advisory changes for one conversation.
   * @param conversation - opaque caller-owned conversation identity.
   * @param listener - callback receiving entries after each persisted append.
   * @returns a disposer for this listener.
   */
  subscribe(conversation: string, listener: (entries: readonly DesignJournalAdvisoryEntry[]) => void): () => void {
    return this.storage.subscribe(conversation, (value) => listener(value.snapshot.advisories))
  }
}
