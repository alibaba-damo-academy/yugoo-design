import { isDesignUserSource } from './dsh-session-events.ts'
import { shareRead, type PendingRead } from './shared-read.ts'
import { panelChangeContext, recentHumanEvidence, activeDesignWork, livePublicationSibling, dshAdvisoryReviewIdentity } from './dsh-advisory-context.ts'
import { advisoryEvidenceReuseEnabled, type AdvisoryEvidenceReuseResult } from './advisory-evidence-reuse.ts'
/** Configurable DSH scheduler for independent background Design advisory profiles. */
import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import { renderAdvisoryReviewMemory } from './advisory-review-memory.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { designLiveConfigField, installDesignSettingsSection, readDesignConfigValue } from './dsh-settings-consumer.ts'
export { DESIGN_ADVISORY_SETTINGS_NAMESPACE } from './dsh-settings-consumer.ts'
import z from '@deepseek-ai/schemastery'
import type { default as DesignService, ReviewFeedbackReader } from './design-service.ts'
import type { AdvisoryReviewPublishPort } from './dsh-advisory.ts'
import { createDshAdvisoryAgent } from './dsh-advisory-agent.ts'
import { resolveMaxSuggestions, DEFAULT_MAX_SUGGESTIONS } from './advisory-inbox-policy.ts'
import {
  analyzeDshDesignAdvisory,
  type AdvisorySubagentPort,
} from './dsh-advisory-runner.ts'
import {
  OFFICIAL_ALIGNMENT_PROFILE,
  OFFICIAL_GROUNDING_PROFILE,
  OFFICIAL_REFLECTION_PROFILE,
  officialAdvisoryAttemptIds,
  officialAdvisoryProfile,
  type OfficialAdvisoryInput,
  type OfficialAdvisoryProfileId,
} from './official-advisory-profiles.ts'
import type { DesignAdvisoryRuntimeStatus, DesignAdvisoryRuntimeStatusProvider } from './advisory-runtime-status.ts'
import { advisoryKnowledgeModelContext, findAdvisoryRelatedSources, type AdvisoryRelatedSources, type AdvisoryDesignKnowledge, type AdvisoryKnowledgeSelection } from './advisory-knowledge.ts'
import { DEFAULT_DESIGN_REVIEW_POLICY, DesignReviewPublicationQueue, type DesignReviewQueueEntry, DesignContinuousReviewClock, parseDesignReviewPolicy, type DesignReviewPolicy } from './design-review-policy.ts'
import type { AdvisoryReviewFeedback } from './advisory-review-feedback.ts'
import { manualReviewPlan } from './design-advisory-journal.ts'
import type { DesignJournalRead } from './design-journal-storage.ts'

export interface Config {
  readonly provider?: string
  readonly debounceMs?: number
  /** Bound detached Knowledge preparation; includes identity, retrieval and final pin checks. */
  readonly knowledgeReadTimeoutMs?: number
  readonly profiles?: readonly OfficialAdvisoryProfileId[]
  readonly maxSuggestions?: number
}

interface ResolvedConfig {
  readonly provider: string
  readonly debounceMs: number
  readonly knowledgeReadTimeoutMs: number
  readonly profiles: readonly OfficialAdvisoryProfileId[]
  readonly maxSuggestions: number
}

export interface AdvisorySettings { maxSuggestions: number }

const maxSuggestionsField = z.number().step(1).min(1).max(10).default(DEFAULT_MAX_SUGGESTIONS)
export const AdvisorySettings: z<AdvisorySettings> = z.object({ maxSuggestions: maxSuggestionsField })
const DEFAULT_ADVISORY_CONFIG = {
  provider: 'spawn',
  debounceMs: DEFAULT_DESIGN_REVIEW_POLICY.autoMergeWindowMs,
  knowledgeReadTimeoutMs: 5_000,
  profiles: [OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE, OFFICIAL_ALIGNMENT_PROFILE],
}

/** The Host projects live fields from this plugin's own Config on current DSH. */
export const Config: z<Config> = z.object({
  provider: z.string().default(DEFAULT_ADVISORY_CONFIG.provider),
  debounceMs: z.number().default(DEFAULT_ADVISORY_CONFIG.debounceMs),
  knowledgeReadTimeoutMs: z.number().default(DEFAULT_ADVISORY_CONFIG.knowledgeReadTimeoutMs),
  // Profile ids arrive as JSON strings; resolveConfig retains the existing
  // official-profile validation and brands them at the domain boundary.
  profiles: z.array(z.string()).default(DEFAULT_ADVISORY_CONFIG.profiles),
  maxSuggestions: designLiveConfigField(maxSuggestionsField),
}) as unknown as z<Config>

interface PreparedReviewInput {
  readonly policy: DesignReviewPolicy
  readonly context: ReturnType<typeof recentHumanEvidence> & { readonly activeWork: ReturnType<typeof activeDesignWork> }
}

function captureReviewInput(agent: Agent, policy: DesignReviewPolicy): PreparedReviewInput {
  return Object.freeze({ policy: parseDesignReviewPolicy(policy), context: Object.freeze({
    ...recentHumanEvidence(agent), activeWork: activeDesignWork(agent),
  }) })
}

function sameReviewInput(left: PreparedReviewInput | undefined, right: PreparedReviewInput): boolean {
  return left !== undefined && (left.policy.depth ?? 'standard') === (right.policy.depth ?? 'standard')
    && left.context.userContext === right.context.userContext
    && left.context.activeWork?.skillName === right.context.activeWork?.skillName
    && left.context.activeWork?.brief === right.context.activeWork?.brief
}

type ReviewPublication = DesignReviewQueueEntry<{ readonly checkpoint: string; readonly journal: DesignJournalRead }>

// Only an explicit recheck owns a caller ID and frozen input. A clock cycle
// samples current policy and feedback at dispatch like other automatic work.
type PendingReview = { readonly revision: number } & (
  | { readonly kind: 'manual'; readonly requestId: string; readonly input: PreparedReviewInput }
  | { readonly kind: 'periodic'; readonly cycle: string }
  | ({ readonly kind: 'due' } & Pick<ReviewPublication, 'mergeable' | 'reuseUnchanged'>)
  | { readonly kind: 'notify' }
)

interface ScheduledLoop {
  readonly agentKey: string
  readonly agent: Agent
  readonly profile: OfficialAdvisoryProfileId
  latestRevision: number
  ready?: PendingReview
  waitingSibling?: string
  /** Only present between sampling attention and settling admission. */
  feedbackInvalidated?: boolean
  runningRevision?: number
  runningAttemptId?: string
  runningMergeable?: boolean
  runningInput?: PreparedReviewInput
  running: boolean
  phase: DesignAdvisoryRuntimeStatus['phase']
  lastError?: string
  lastPublished?: DesignAdvisoryRuntimeStatus['lastPublished']
  publishedSequence?: number
  timer?: ReturnType<typeof setTimeout>
  controller?: AbortController
  seenManualRequests?: Map<string, { readonly revision: number; readonly input: PreparedReviewInput; completed?: true }>
  publications?: DesignReviewPublicationQueue<{ readonly checkpoint: string; readonly journal: DesignJournalRead }>
  lastReviewAt?: number
}

interface KnowledgeWarmup {
  readonly revision: number
  readonly controller: AbortController
  value?: AdvisoryDesignKnowledge
}

function knowledgeMatchesReview(knowledge: AdvisoryDesignKnowledge | undefined, target: AdvisoryKnowledgeSelection): knowledge is AdvisoryDesignKnowledge {
  return knowledge?.project === target.project && knowledge.checkpoint === target.checkpoint
    && knowledge.graph.entities.every((node) => node.provenance.producer !== 'design-file-projection'
      || node.provenance.checkpoint === (knowledge.sourceCheckpoint ?? target.checkpoint))
}

export interface DshAdvisorySchedulerPorts {
  readonly design: Pick<DesignService,
    'refreshAdvisoryProjection' | 'setAdvisoryInboxLimit' | 'kitForAgent' | 'readDesignJournal' | 'projectForAgent'
    | 'recordAdvisoryReviewCompletion'>
    & AdvisoryReviewPublishPort
    & Partial<Pick<DesignService, 'advisoryDesignKnowledge' | 'advisoryPublicationChangedText' | 'queryStoredKnowledge' | 'publishReviewKnowledge' | 'readReviewPolicy' | 'reviewPublicationQueue' | 'reusableAdvisoryEvidence' | 'recordAdvisoryEvidence' | 'automaticReviewFeedback' | 'reviewPublicationUnchanged'>>
  readonly subagents: AdvisorySubagentPort
  warn(message: string): void
}

function resolveConfig(config: Config): ResolvedConfig {
  const provider = config.provider ?? DEFAULT_ADVISORY_CONFIG.provider
  if (typeof provider !== 'string' || provider.trim() === '') throw new Error('design advisory: provider must be non-empty text')
  const debounceMs = config.debounceMs ?? DEFAULT_ADVISORY_CONFIG.debounceMs
  if (!Number.isSafeInteger(debounceMs) || debounceMs < 0) throw new Error('design advisory: debounceMs must be a non-negative safe integer')
  const knowledgeReadTimeoutMs = config.knowledgeReadTimeoutMs ?? DEFAULT_ADVISORY_CONFIG.knowledgeReadTimeoutMs
  if (!Number.isSafeInteger(knowledgeReadTimeoutMs) || knowledgeReadTimeoutMs <= 0) {
    throw new Error('design advisory: knowledgeReadTimeoutMs must be a positive safe integer')
  }
  const profiles = config.profiles ?? DEFAULT_ADVISORY_CONFIG.profiles
  if (!Array.isArray(profiles) || profiles.length === 0 || new Set(profiles).size !== profiles.length) {
    throw new Error('design advisory: profiles must be a non-empty unique list')
  }
  for (const profile of profiles) officialAdvisoryProfile(profile)
  const maxSuggestions = resolveMaxSuggestions(readDesignConfigValue(config.maxSuggestions))
  return { provider, debounceMs, knowledgeReadTimeoutMs, profiles: Object.freeze([...profiles]), maxSuggestions }
}

// Kept host-neutral so companion and DSH use the same setting semantics.

/** Per-profile latest-wins loops; one loop never waits for or mutates another loop. */
export class DshAdvisoryScheduler {
  private readonly loops = new Map<string, ScheduledLoop>()
  private readonly statuses = new Map<string, DesignAdvisoryRuntimeStatus>()
  // The journal and its advice are shared by all conversations on a project.
  // Keep only in-flight work here. The journal alone decides later reuse.
  private readonly automaticReviews = new Map<string, Promise<boolean>>()
  private readonly knowledgeWarmups = new Map<string, KnowledgeWarmup>()
  private readonly knowledgeReads = new Map<string, PendingRead<AdvisoryDesignKnowledge | undefined>>()
  private readonly relatedReads = new Map<string, PendingRead<AdvisoryRelatedSources>>()
  private readonly evidenceReads = new Map<string, PendingRead<AdvisoryEvidenceReuseResult>>()
  private readonly ports: DshAdvisorySchedulerPorts
  private readonly config: ResolvedConfig
  private publicationSequence = 0
  private closed = false
  private feedbackCapacity: number
  private readonly reviewPolicies = new Map<string, DesignReviewPolicy>()
  private readonly selectionEpochs = new Map<string, number>()
  private readonly continuousClocks = new Map<string, DesignContinuousReviewClock>()

  async configureReviews(agent: Agent, value: DesignReviewPolicy): Promise<void> {
    await this.updateReviewQueues(agent, value)
  }

  /** Admit the exact post-publication fold, not a later read of the latest HEAD. */
  async notifyPublication(agent: Agent, journal: DesignJournalRead, policy: DesignReviewPolicy): Promise<void> {
    await this.updateReviewQueues(agent, policy, { publication: journal })
  }

  /** Reopen only durably pending work, never reconstruct retries from due status. */
  async resumePending(agent: Agent, policy: DesignReviewPolicy): Promise<void> {
    if (!this.ports.design.reviewPublicationQueue) return
    // Restoration first exposes the binding and later its Kit. Leave durable
    // targets untouched until the existing readiness notification can run them.
    if (policy.mode !== 'off' && this.ports.design.captureReviewScope?.(agent)() === false) return
    await this.updateReviewQueues(agent, policy, { resume: true })
  }

  private async updateReviewQueues(agent: Agent, value: DesignReviewPolicy,
    { publication, resume }: { publication?: DesignJournalRead; resume?: boolean } = {}): Promise<void> {
    if (this.closed) return
    const policy = parseDesignReviewPolicy(value)
    const agentKey = String(agent.id)
    const epoch=this.selectionEpochs.get(agentKey)??0
    this.reviewPolicies.set(agentKey, policy)
    let clock = this.continuousClocks.get(agentKey)
    if (!clock) {
      clock = new DesignContinuousReviewClock(async current => {
        const idle = () => current() && this.reviewPolicies.get(agentKey)?.mode === 'continuous'
          && ![...this.loops.values()].some(entry => entry.agentKey === agentKey && (entry.running || entry.ready || entry.publications?.size))
        if (!idle()) return
        const journal = await this.ports.design.readDesignJournal(agent)
        const change = journal.snapshot.latestDesignChange
        if (change?.commit && idle()) {
          this.enqueueAutomatic(agent, this.config.profiles, { kind: 'periodic', revision: change.journalRevision, cycle: randomUUID() })
        }
      }, error => this.ports.warn(`design advisory: periodic review unavailable: ${String(error).slice(0, 1000)}`))
      this.continuousClocks.set(agentKey, clock)
    }
    clock.configure(policy)
    const change = publication?.snapshot.latestDesignChange
    const target = publication && change?.commit ? { checkpoint: change.commit, journal: publication } : undefined
    const current = () => !this.closed && (this.selectionEpochs.get(agentKey) ?? 0) === epoch
    for (const profile of this.config.profiles) {
      if (!current()) return
      const key = this.loopKey(agentKey, profile)
      const update = (queue: NonNullable<ScheduledLoop['publications']>) => {
        queue.configure(policy)
        return { queue, admitted: !!target && queue.publish(target, Date.now()) }
      }
      // Apply policy and admission to the same durable snapshot. Recovery can
      // use that snapshot directly, without a second read of every profile.
      const { queue, admitted } = this.ports.design.reviewPublicationQueue
        ? await this.ports.design.reviewPublicationQueue(agent, profile, update)
        : update(this.loops.get(key)?.publications ?? new DesignReviewPublicationQueue(policy))
      if (!current()) return
      const existing = this.loops.get(key)
      if (existing) {
        existing.publications = queue
        if (policy.mode !== 'continuous' && existing.ready?.kind === 'periodic') {
          existing.ready = undefined
          if (!existing.running && !queue.size) {
            clearTimeout(existing.timer)
            existing.timer = undefined
            existing.phase = 'idle'
          }
        }
        if (policy.mode !== 'auto' || policy.autoMergeWindowMs === 0) existing.waitingSibling = undefined
      }
      const pending = queue.latest()
      // A duplicate publication can still wake retained work. Only admission
      // or explicit recovery may create a loop for a previously unseen queue.
      if (!pending || (!existing && !admitted && !resume)) continue
      const revision = pending.journal.snapshot.latestDesignChange!.journalRevision
      const entry: ScheduledLoop = existing ?? {
        agentKey, agent, profile, latestRevision: revision, running: false, phase: 'idle',
      }
      entry.publications = queue
      if (admitted) entry.waitingSibling = undefined
      entry.latestRevision = Math.max(entry.latestRevision, revision)
      this.loops.set(key, entry)
      this.schedule(key, entry, entry.ready && entry.ready.kind !== 'notify' ? 0 : queue.delay(Date.now()))
    }
    if (policy.mode !== 'off') {
      if (change?.commit) void this.startKnowledgeWarmup(agent, change.journalRevision)
      if (!publication && !resume) this.feedbackChanged(agent)
      this.refreshStatus(agentKey)
      return
    }
    for (const entry of this.loops.values()) {
      if (entry.agentKey !== agentKey || entry.ready?.kind === 'manual') continue
      if (entry.timer !== undefined) clearTimeout(entry.timer)
      entry.timer = undefined
      entry.ready = undefined
      if (!entry.running) entry.phase = 'idle'
    }
    // A running pass keeps its honest state; mode changes do not fake cancellation.
    this.refreshStatus(agentKey)
  }

  constructor(ports: DshAdvisorySchedulerPorts, config: Config) {
    this.ports = ports
    this.config = resolveConfig(config)
    this.feedbackCapacity = this.config.maxSuggestions
  }

  /** Update shared consumption capacity and re-evaluate existing deferred work. */
  setMaxSuggestions(value: number): void {
    this.feedbackCapacity = resolveMaxSuggestions(value)
    this.ports.design.setAdvisoryInboxLimit(this.feedbackCapacity)
    const agents = new Set([...this.loops.values()].map(entry => entry.agent))
    for (const agent of agents) this.feedbackChanged(agent)
    for (const agent of agents) void this.ports.design.refreshAdvisoryProjection(agent).catch(error => {
      this.ports.warn(`design advisory: failed to refresh inbox limit: ${String(error).slice(0, 1_000)}`)
    })
  }

  /** Wake existing targets on real input/disposition changes, without creating another review. */
  feedbackChanged(agent: Agent): void {
    this.wakePending(entry => entry.agentKey === String(agent.id))
  }

  inputRecorded(session: Agent['session']): void {
    this.wakePending(entry => entry.agent.session === session)
  }

  private wakePending(matches: (entry: ScheduledLoop) => boolean): void {
    if (this.closed) return
    for (const [key, entry] of this.loops) {
      if (!matches(entry)) continue
      if (entry.feedbackInvalidated !== undefined) entry.feedbackInvalidated = true
      else if (!entry.running && (entry.ready || entry.publications?.size)) this.schedule(key, entry, 0)
    }
  }

  /** Release only the queue waiting on this native result (or on the end of its turn). */
  siblingSettled(session: Agent['session'], callId?: string, pendingSave?: (agent: Agent) => Promise<void> | undefined): void {
    for (const [key, entry] of this.loops) {
      const sibling = entry.waitingSibling
      if (!sibling || entry.agent.session !== session || (callId !== undefined && sibling !== callId)) continue
      const wake = () => {
        if (this.closed || this.loops.get(key) !== entry || entry.waitingSibling !== sibling) return
        entry.waitingSibling = undefined
        this.schedule(key, entry, 0)
      }
      // The tool result can arrive while the sibling's saved journal fact is still entering the queue.
      const admission = pendingSave?.(entry.agent)
      if (admission) void admission.then(wake, wake)
      else wake()
    }
  }

  status(agent: Agent): DesignAdvisoryRuntimeStatus {
    return this.statuses.get(String(agent.id)) ?? Object.freeze({
      available: true,
      profiles: this.config.profiles,
      phase: 'idle',
    })
  }

  notify(agent: Agent, journalRevision: number, profiles?: readonly string[]): void {
    this.enqueueAutomatic(agent, profiles, { kind: 'notify', revision: journalRevision })
  }

  private enqueueAutomatic(agent: Agent, profiles: readonly string[] | undefined, request: Exclude<PendingReview, { kind: 'manual' }>): void {
    if (this.closed) return
    const agentKey = String(agent.id)
    if (this.reviewPolicies.get(agentKey)?.mode === 'off') return
    const { kind, revision: journalRevision } = request
    void this.startKnowledgeWarmup(agent, journalRevision, kind === 'periodic')
    // An explicit subset limits this fan-out; the default remains every
    // configured profile for callers that own the due judgement themselves.
    const selected = profiles === undefined
      ? this.config.profiles
      : this.config.profiles.filter((profile) => profiles.includes(profile))
    for (const profile of selected) {
      const key = this.loopKey(agentKey, profile)
      const entry: ScheduledLoop = this.loops.get(key) ?? {
        agentKey,
        agent,
        profile,
        latestRevision: journalRevision,
        running: false,
        phase: 'idle' as const,
      }
      entry.latestRevision = Math.max(entry.latestRevision, journalRevision)
      // An ordinary automatic trigger does not rewrite an explicit pending
      // user's captured target, scope, or request identity.
      if (entry.ready?.kind === 'manual') continue
      if (entry.ready && entry.ready.revision > journalRevision) continue
      if (entry.ready?.kind === 'due' && entry.ready.revision === journalRevision && kind === 'notify') continue
      entry.ready = request
      entry.lastError = undefined
      this.loops.set(key, entry)
      // Keep the active pinned pass finite; a newer publication is pending,
      // not a reason to repeatedly cancel and restart the reviewer.
      this.schedule(key, entry, kind === 'notify' ? undefined : 0)
    }
    this.refreshStatus(agentKey)
  }

  /**
   * Agent-initiated trigger for exactly the listed profiles at one journal
   * revision. Reuses the ordinary notify machinery, so every invariant holds:
   * per-profile single-flight, latest-wins coalescing, the debounce window as
   * an upper-bound storm guard, and revision pinning with stale discard.
   */
  requestReviews(agent: Agent, journalRevision: number, profiles: readonly string[], admittedPolicy?: DesignReviewPolicy): void {
    if (this.closed) throw new Error('design advisory: scheduler is disposed')
    if (this.reviewPolicies.get(String(agent.id))?.mode === 'off') throw new Error('design advisory: GRA disabled by user')
    const unknown = profiles.filter((profile) => !(this.config.profiles as readonly string[]).includes(profile))
    if (profiles.length === 0) throw new Error('design advisory: requestReviews requires at least one profile')
    if (unknown.length > 0) throw new Error(`design advisory: unknown profiles ${JSON.stringify(unknown)}`)
    this.enqueueAutomatic(agent, profiles, { kind: 'due', revision: journalRevision,
      ...DesignReviewPublicationQueue.admission(admittedPolicy) })
  }

  hasManualReview(agent: Agent, profile: string, requestId: string): boolean {
    const entry = this.loops.get(this.loopKey(String(agent.id), profile))
    return entry?.runningAttemptId === requestId
      || (entry?.ready?.kind === 'manual' && entry.ready.requestId === requestId)
  }

  /**
   * Schedule an explicit user-requested recheck, including an already reviewed
   * revision. The caller supplies a stable request identity; the journal owns
   * durable replay checks, while this loop joins concurrent same-profile work.
   */
  requestManualReviews(agent: Agent, journalRevision: number, profiles: readonly string[], requestId: string,
    preparedPolicy?: DesignReviewPolicy): readonly string[] {
    if (this.closed) throw new Error('design advisory: scheduler is disposed')
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/.test(requestId)) throw new Error('design advisory: invalid manual request id')
    if (profiles.length === 0) throw new Error('design advisory: manual request requires at least one profile')
    const unknown = profiles.filter((profile) => !(this.config.profiles as readonly string[]).includes(profile))
    if (unknown.length > 0) throw new Error(`design advisory: unknown profiles ${JSON.stringify(unknown)}`)
    const agentKey = String(agent.id)
    const scheduled: string[] = []
    for (const profile of this.config.profiles.filter((candidate) => profiles.includes(candidate))) {
      const key = this.loopKey(agentKey, profile)
      const entry: ScheduledLoop = this.loops.get(key) ?? {
        agentKey, agent, profile, latestRevision: journalRevision, running: false,
        phase: 'idle' as const,
      }
      const seen = entry.seenManualRequests ?? new Map<string, { readonly revision: number; readonly input: PreparedReviewInput; completed?: true }>()
      entry.seenManualRequests = seen
      const prior = seen.get(requestId)
      const pending = entry.ready?.kind === 'manual' ? entry.ready : undefined
      if (prior !== undefined) {
        if (prior.revision !== journalRevision) throw new Error('design advisory: manual request id cannot change target')
        if (prior.completed || pending?.requestId === requestId || entry.runningAttemptId === requestId) continue
      }
      const input = prior?.input ?? captureReviewInput(agent,
        preparedPolicy ?? this.reviewPolicies.get(agentKey) ?? DEFAULT_DESIGN_REVIEW_POLICY)
      // An active same-target pass satisfies this call for now, but it may
      // fail or be cancelled. Do not consume this request id without a new
      // scheduled attempt and a corresponding durable completion.
      if (entry.running && journalRevision === entry.runningRevision && sameReviewInput(entry.runningInput, input)) {
        // A manual request joined this exact pass. A later save may no longer replace it.
        entry.runningMergeable = false
        continue
      }
      if (journalRevision === pending?.revision && sameReviewInput(pending.input, input)) continue
      if (entry.running && journalRevision > (entry.runningRevision ?? entry.latestRevision)) {
        entry.controller?.abort(new Error('design advisory: a newer Design revision replaced the running review'))
      }
      // An unstarted replaced ID keeps its captured input and remains retryable;
      // only a real completion marks an ID completed in this bounded memory.
      seen.set(requestId, { revision: journalRevision, input })
      if (seen.size > 128) {
        const oldest = [...seen.keys()].find(id => id !== pending?.requestId && id !== entry.runningAttemptId && id !== requestId)
        if (oldest !== undefined) seen.delete(oldest)
      }
      entry.latestRevision = Math.max(entry.latestRevision, journalRevision)
      entry.ready = { kind: 'manual', revision: journalRevision, requestId, input }
      entry.lastError = undefined
      this.loops.set(key, entry)
      this.schedule(key, entry, 0)
      scheduled.push(profile)
    }
    if (scheduled.length > 0) {
      const otherProfileRunning = [...this.loops.values()].some((entry) => entry.agentKey === agentKey && entry.running)
      void this.startKnowledgeWarmup(agent, journalRevision, !otherProfileRunning)
    }
    this.refreshStatus(agentKey)
    return Object.freeze(scheduled)
  }

  reset(agent: Agent): void {
    const agentKey = String(agent.id)
    this.continuousClocks.get(agentKey)?.close()
    this.continuousClocks.delete(agentKey)
    this.selectionEpochs.set(agentKey,(this.selectionEpochs.get(agentKey)??0)+1)
    this.knowledgeWarmups.get(agentKey)?.controller.abort(new Error('Design Project selection changed'))
    this.knowledgeWarmups.delete(agentKey)
    this.reviewPolicies.delete(agentKey)
    for (const [key, entry] of this.loops) {
      if (entry.agentKey !== agentKey) continue
      if (entry.timer !== undefined) clearTimeout(entry.timer)
      entry.ready = undefined
      entry.controller?.abort(new Error('design advisory: Design Project selection changed'))
      this.loops.delete(key)
    }
    this.statuses.delete(agentKey)
  }

  dispose(): void {
    this.closed = true
    for (const clock of this.continuousClocks.values()) clock.close()
    this.continuousClocks.clear()
    for (const entry of this.knowledgeWarmups.values()) entry.controller.abort(new Error('Design advisory scheduler disposed'))
    this.knowledgeWarmups.clear()
    for (const entry of this.loops.values()) {
      if (entry.timer !== undefined) clearTimeout(entry.timer)
      entry.controller?.abort(new Error('design advisory scheduler disposed'))
    }
    this.loops.clear()
    this.statuses.clear()
  }

  private loopKey(agentKey: string, profile: string): string {
    return `${agentKey}\0${profile}`
  }

  /**
   * Warm the optional Knowledge snapshot once per Design revision. The main conversation
   * never awaits this work: Design Files at the pinned Git commit remain the
   * authority when Ladybug, projection, or local embedding is unavailable.
   */
  private async startKnowledgeWarmup(agent: Agent, revision: number, force = false): Promise<void> {
    if (!this.ports.design.advisoryDesignKnowledge || this.closed) return
    const agentKey = String(agent.id)
    const previous = this.knowledgeWarmups.get(agentKey)
    if (previous?.revision === revision && !force) return
    previous?.controller.abort(new Error('New Design revision'))
    const controller = new AbortController()
    const entry: KnowledgeWarmup = { revision, controller }
    this.knowledgeWarmups.set(agentKey, entry)
    try {
      const kit = this.ports.design.kitForAgent(agent)
      if (kit === undefined) return
      const journal = await this.ports.design.readDesignJournal(agent)
      const change = journal.snapshot.latestDesignChange
      const current = () => {
        const selected = this.ports.design.kitForAgent(agent)
        return !controller.signal.aborted && this.knowledgeWarmups.get(agentKey) === entry
          && selected?.name === kit.name && selected.version === kit.version
      }
      if (change?.journalRevision !== revision || change.commit === undefined
        || change.kit !== kit.name || change.version !== kit.version || !current()) return
      const project = await this.ports.design.projectForAgent(agent, controller.signal)
      if (!current()) return
      const target = { project: String(project.projectId), checkpoint: change.commit }
      await this.readKnowledge(agent, revision, target, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted && !this.closed && this.knowledgeWarmups.get(agentKey) === entry) {
        this.ports.warn(`Design Knowledge refresh unavailable: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** Warmup and admitted reviews own independent waits on the same provider
   * read. A newer warmup can withdraw without cancelling an older FIFO review. */
  private async readKnowledge(agent: Agent, revision: number, target: AdvisoryKnowledgeSelection,
    signal: AbortSignal, timeoutMs?: number): Promise<AdvisoryDesignKnowledge | 'timeout' | undefined> {
    signal.throwIfAborted()
    const agentKey = String(agent.id)
    const warmup = this.knowledgeWarmups.get(agentKey)
    if (warmup?.revision === revision && knowledgeMatchesReview(warmup.value, target)) return warmup.value
    const key = JSON.stringify(this.readIdentity(agent, revision, target))
    return shareRead(this.knowledgeReads, key, signal,
      shared => this.ports.design.advisoryDesignKnowledge!(agent, target, shared), {
        ...(timeoutMs === undefined ? {} : { timeout: { ms: timeoutMs, value: 'timeout' as const } }),
        ...(warmup?.revision === revision ? { publish: knowledge => {
          if (this.knowledgeWarmups.get(agentKey) === warmup && knowledgeMatchesReview(knowledge, target)) {
            warmup.value = knowledge
          }
        } } : {}),
      })
  }

  private readIdentity(agent: Agent, revision: number, target: AdvisoryKnowledgeSelection) {
    const agentKey = String(agent.id)
    return [agentKey, this.selectionEpochs.get(agentKey) ?? 0, revision, target.project, target.checkpoint]
  }

  private async drain(key: string, entry: ScheduledLoop): Promise<void> {
    if (this.closed || entry.running || this.loops.get(key)!==entry) return
    if (entry.waitingSibling && entry.ready?.kind !== 'manual' && entry.ready?.kind !== 'periodic') return
    entry.running = true
    // Explicit manual work has priority; otherwise consume immutable publication FIFO.
    let publication: ReviewPublication | undefined
    try {
      const explicitManual = () => entry.ready?.kind === 'manual'
      const current = () => !this.closed && this.loops.get(key) === entry
      let deferred: AdvisoryReviewFeedback | undefined
      const admit = (queue?: ScheduledLoop['publications'], readFeedback?: ReviewFeedbackReader) => {
        if (!current() || explicitManual()) return
        entry.publications = queue
        const take = (feedback?: AdvisoryReviewFeedback) => {
          if (!current() || explicitManual() || entry.feedbackInvalidated) return
          const now = Date.now()
          if (feedback && (feedback.waitForChange || (feedback.notBefore ?? now) > now)) {
            deferred = feedback
            return
          }
          if (entry.ready?.kind === 'periodic' || !queue) return
          const target = queue.dueMergeableTarget(now)
          entry.waitingSibling = target && livePublicationSibling(entry.agent, target.journal)
          if (!entry.waitingSibling) return queue.takeEntry(now)
        }
        if (!this.ports.design.automaticReviewFeedback) return take()
        entry.feedbackInvalidated = false
        const options = {
          policy: this.reviewPolicies.get(entry.agentKey) ?? DEFAULT_DESIGN_REVIEW_POLICY,
          maxSuggestions: this.feedbackCapacity, now: Date.now(),
          lastReviewAt: entry.lastReviewAt === undefined ? queue?.feedbackAnchorAt
            : Math.max(entry.lastReviewAt, queue?.feedbackAnchorAt ?? 0),
        }
        const feedback = readFeedback ? readFeedback(options) : this.ports.design.automaticReviewFeedback(entry.agent, options)
        // Standalone ports can resolve feedback asynchronously. The project
        // service evaluates it and takes the target in the same synchronous turn.
        return feedback instanceof Promise ? feedback.then(take) : take(feedback)
      }
      if (!explicitManual()) {
        publication = this.ports.design.reviewPublicationQueue
          ? await this.ports.design.reviewPublicationQueue(entry.agent, entry.profile, admit)
          : await admit(entry.publications)
      }
      // An event racing an unsettled wait belongs to this same pending item.
      // Once takeEntry has committed, never replay that publication.
      if (!publication && current() && !explicitManual() && (entry.ready || entry.publications?.size)
        && (deferred || entry.feedbackInvalidated)) {
        entry.running = false
        entry.phase = 'scheduled'
        if (entry.feedbackInvalidated) this.schedule(key, entry, 0)
        else if (deferred && !deferred.waitForChange) {
          const now = Date.now()
          this.schedule(key, entry, Math.max(entry.publications?.delay(now) ?? 0, (deferred.notBefore ?? now) - now, 0))
        }
        this.refreshStatus(entry.agentKey)
        return
      }
    } catch (error) {
      entry.running = false
      entry.phase = 'failed'
      entry.lastError = String(error).slice(0,1000)
      this.refreshStatus(entry.agentKey)
      return
    } finally {
      entry.feedbackInvalidated = undefined
    }
    if(this.closed||this.loops.get(key)!==entry){entry.running=false;return}
    if (entry.ready === undefined && publication === undefined) {
      entry.running=false
      if (!entry.publications?.size) {
        entry.phase = 'idle'
        this.refreshStatus(entry.agentKey)
      } else if (!entry.waitingSibling) this.schedule(key, entry, entry.publications.delay(Date.now()))
      return
    }
    // Stay `scheduled` through the pre-dispatch checks; only a genuinely
    // spawned reviewer subagent may present this profile as running.
    entry.lastError = undefined
    this.refreshStatus(entry.agentKey)
    const request = publication === undefined ? entry.ready : undefined
    const targetRevision = publication?.target.journal.snapshot.latestDesignChange?.journalRevision ?? request!.revision
    const attemptId = request?.kind === 'manual' ? request.requestId : undefined
    entry.runningRevision = targetRevision
    entry.runningAttemptId = attemptId
    entry.runningInput = request?.kind === 'manual' ? request.input : undefined
    if (publication === undefined) entry.ready = undefined
    const controller = new AbortController()
    entry.controller = controller
    entry.runningMergeable = publication?.mergeable ?? (request?.kind === 'due' && request.mergeable)
    const beforeStart = () => {
      // An admitted newer publication owns unstarted, mergeable work, whether
      // requested by the Agent or the subscription. Keep FIFO and started work.
      const latest = entry.publications?.latest()?.journal.snapshot.latestDesignChange
      if (entry.runningMergeable && entry.phase !== 'running' && latest && latest.journalRevision > targetRevision) {
        controller.abort(new Error('design advisory: newer publication superseded automatic input preparation'))
      }
      controller.signal.throwIfAborted()
    }
    let completionRecorded = false
    try {
      const published = await this.runProfile(entry.agent, entry.profile, targetRevision, controller.signal, () => {
        entry.phase = 'running'
        this.refreshStatus(entry.agentKey)
      }, request, () => { completionRecorded = true }, publication, beforeStart,
      input => { entry.runningInput = input })
      entry.phase = 'idle'
      entry.lastError = undefined
      if (published !== undefined) {
        entry.lastPublished = published
        entry.publishedSequence = ++this.publicationSequence
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = String(error).slice(0, 1_000)
        entry.phase = 'failed'
        entry.lastError = message
        this.ports.warn(`design advisory: ${entry.profile} analysis failed: ${message}`)
      }
    } finally {
      if (completionRecorded && !this.closed && this.loops.get(key) === entry) {
        const completedAt = Date.now()
        entry.lastReviewAt = completedAt
        entry.publications?.reviewed(completedAt)
        try {
          if (this.ports.design.reviewPublicationQueue) entry.publications = await this.ports.design.reviewPublicationQueue(
            entry.agent, entry.profile, queue => { queue.reviewed(completedAt); return queue })
        } catch (error) {
          this.ports.warn(`design advisory: review cadence persistence failed: ${String(error).slice(0, 1000)}`)
        }
      }
      // A completion fact owns consumption of the request ID. Failed,
      // cancelled, stale, or unstarted attempts retain their captured input
      // for an ordinary same-ID retry in this bounded Agent lifetime.
      if (attemptId !== undefined && completionRecorded) {
        const request = entry.seenManualRequests?.get(attemptId)
        if (request?.revision === targetRevision) request.completed = true
      }
      entry.running = false
      entry.controller = undefined
      entry.runningRevision = undefined
      entry.runningAttemptId = undefined
      entry.runningMergeable = undefined
      entry.runningInput = undefined
      if (this.closed||this.loops.get(key)!==entry) return
      if (entry.ready) this.schedule(key, entry, entry.ready.kind === 'notify' ? undefined : 0)
      else {
        if(this.ports.design.reviewPublicationQueue)entry.publications=await this.ports.design.reviewPublicationQueue(entry.agent,entry.profile,queue=>queue)
        if(this.closed||this.loops.get(key)!==entry)return
        if(entry.publications?.size)this.schedule(key,entry,entry.publications.delay(Date.now()))
      }
      this.refreshStatus(entry.agentKey)
    }
  }

  private schedule(key: string, entry: ScheduledLoop, delayMs?: number): void {
    if (entry.running) return
    if (entry.timer !== undefined) clearTimeout(entry.timer)
    entry.phase = 'scheduled'
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      void this.drain(key, entry).catch(error=>this.ports.warn(`design advisory: queue persistence failed: ${String(error).slice(0,1000)}`))
    }, Math.min(2_147_483_647, delayMs ?? this.reviewPolicies.get(entry.agentKey)?.autoMergeWindowMs ?? this.config.debounceMs))
  }

  private async runProfile(
    agent: Agent,
    profileId: OfficialAdvisoryProfileId,
    targetRevision: number,
    signal: AbortSignal,
    onStarted: () => void,
    request?: PendingReview,
    onCompleted?: () => void,
    publication?: ReviewPublication,
    beforeStart?: () => void,
    onPrepared?: (input: PreparedReviewInput) => void,
  ): Promise<DesignAdvisoryRuntimeStatus['lastPublished'] | undefined> {
    const current = this.ports.design.captureReviewScope?.(agent, signal) ?? (() => !signal.aborted)
    if (!current()) return undefined
    const preparedInput = request?.kind === 'manual' ? request.input : undefined
    const reviewPolicy = preparedInput?.policy
      ?? (this.ports.design.readReviewPolicy ? await this.ports.design.readReviewPolicy(agent, signal) : DEFAULT_DESIGN_REVIEW_POLICY)
    if (request?.kind !== 'manual') {
      const mode = reviewPolicy.mode
      if (mode === 'off' || (request?.kind === 'periodic' && mode !== 'continuous')) return undefined
    }
    const journal = publication?.target.journal ?? await this.ports.design.readDesignJournal(agent)
    const change = journal.snapshot.latestDesignChange
    if (change?.journalRevision !== targetRevision || change.commit === undefined) return undefined
    const project = await this.ports.design.projectForAgent(agent, signal, { checkpoint: change.commit, phase: 'admission' })
    if (!current()) return undefined
    const kit = this.ports.design.kitForAgent(agent)
    if (!kit || change.kit !== kit.name || change.version !== kit.version) return undefined
    const target = { project: String(project.projectId), checkpoint: change.commit }
    if (request?.kind === 'manual') {
      const plan = manualReviewPlan(journal, { revision: targetRevision, checkpoint: change.commit },
        target.project, kit, request.requestId, [profileId])
      if ('error' in plan) throw new Error(`design advisory: ${plan.error}`)
      if (!plan.pending.length) {
        for (const receipt of plan.repairs) await this.ports.design.recordAdvisoryReviewCompletion(agent, receipt, current)
        if (current()) onCompleted?.()
        return undefined
      }
    }
    const context = preparedInput?.context ?? { ...recentHumanEvidence(agent), activeWork: activeDesignWork(agent) }
    const userContextSummary = context.userContext
    const foregroundDesignWork = context.activeWork
    const panelChange = panelChangeContext(journal)
    const reviewIdentity = dshAdvisoryReviewIdentity(agent, profileId, reviewPolicy.depth, change.skill, Object.keys(journal.snapshot.design),
      { userContext: userContextSummary, activeWork: foregroundDesignWork }, panelChange)
    const key = request?.kind === 'manual' ? undefined : JSON.stringify([
      target.project, targetRevision, target.checkpoint, kit.name, kit.version, kit.relationVocabulary?.revision, reviewIdentity,
    ])
    const owner = key === undefined ? undefined : await this.claimAutomaticReview(key, signal)
    if (key !== undefined && !owner) return undefined
    let settled = false
    try {
      if (!current()) return undefined
      // A peer can finish between admission and ownership. Sample handling
      // memory once here for reusable passes. Only a receipt from the same
      // Design revision can update the pinned publication's evidence.
      const checkReuse = request ? request.kind === 'due' && request.reuseUnchanged : publication?.reuseUnchanged
      let memory: DesignJournalRead | undefined
      if (checkReuse && DesignReviewPublicationQueue.allowsEvidenceReuse(reviewPolicy) && this.ports.design.reviewPublicationUnchanged) {
        memory = await this.ports.design.readDesignJournal(agent)
        if (!current()) return undefined
        const latest = memory.snapshot.latestDesignChange
        const evidence = latest?.journalRevision === targetRevision && latest.commit === change.commit ? memory : journal
        if (await this.ports.design.reviewPublicationUnchanged(agent, {
          profile: profileId, checkpoint: change.commit, reviewIdentity, projectId: project.projectId,
          completion: evidence.snapshot.reviewCompletions.find(entry => entry.profile === profileId),
        }, signal) || !current()) return undefined
      }
      // A manual request cannot join a comparison which may skip dispatch.
      onPrepared?.({ policy: reviewPolicy, context })
      // Preparation stays in this detached review. Reuse a revision-scoped read
      // and allow its identity/retrieval/final-pin chain a bounded budget before
      // falling back; the main conversation never awaits this preparation.
      const warmed = this.knowledgeWarmups.get(String(agent.id))
      let reviewedKnowledge: AdvisoryDesignKnowledge | undefined
      // The actual read-path outcome, recorded for the durable completion fact.
      // Never inferred from availability: only a snapshot this run really
      // consumed counts as used; every miss names its concrete observed path —
      // a race the bounded read lost is `timeout`, while a read that answered
      // in time without a checkpoint-matched snapshot is `no-matching-snapshot`.
      let knowledgeFallbackReason: 'unavailable' | 'timeout' | 'read-error' | 'checkpoint-mismatch' | 'no-matching-snapshot' | undefined
      if (!this.ports.design.advisoryDesignKnowledge) knowledgeFallbackReason = 'unavailable'
      else {
        try {
          const knowledge = await this.readKnowledge(agent, targetRevision, target, signal, this.config.knowledgeReadTimeoutMs)
          if (signal.aborted) return undefined
          if (knowledge === 'timeout') knowledgeFallbackReason = knowledge
          else if (knowledgeMatchesReview(knowledge, target)) reviewedKnowledge = knowledge
          else knowledgeFallbackReason = knowledge === undefined ? 'no-matching-snapshot' : 'checkpoint-mismatch'
        } catch {
          // Current KAG is optional; pinned Design Files remain authoritative.
          knowledgeFallbackReason = 'read-error'
        }
      }
      let knowledgeContext: string | undefined
      if (reviewedKnowledge) {
        try { knowledgeContext = advisoryKnowledgeModelContext(reviewedKnowledge) }
        catch {
          reviewedKnowledge = undefined
          knowledgeFallbackReason = 'read-error'
        }
      }
      const compatible = async (): Promise<boolean> => {
        if (!current()) return false
        if (!publication) return this.isCurrent(agent, kit.name, kit.version, targetRevision)
        const currentKit = this.ports.design.kitForAgent(agent)
        return currentKit?.name === kit.name && currentKit.version === kit.version
      }
      if (!await compatible()) return undefined
      const relationVocabulary = kit.relationVocabulary
      const relationVocabularyRevision = relationVocabulary?.revision ?? 'legacy-unavailable'
      const suffix = profileId.split('/')[0]?.split('.').at(-1) ?? 'profile'
      // Distinct inputs can start against the same journal tail. Only an
      // explicit request or a clock tick already has an attempt identity.
      const identity = officialAdvisoryAttemptIds(profileId, targetRevision,
        request?.kind === 'manual' ? request.requestId : request?.kind === 'periodic' ? request : { automatic: randomUUID() })
      const input: OfficialAdvisoryInput = {
        schemaVersion: 1,
        runId: identity.runId,
        resultId: identity.resultId,
        pins: [
          { source: 'review-depth', revision: reviewPolicy.depth ?? 'standard' },
          { source: `kit:${kit.name}`, revision: kit.version },
          { source: 'relation-vocabulary', revision: relationVocabularyRevision },
          { source: 'design-project', revision: String(project.projectId) },
          { source: 'design-revision', revision: String(targetRevision) },
          { source: 'design-commit', revision: change.commit },
          ...(reviewedKnowledge === undefined
            ? [{ source: 'knowledge-fallback', revision: knowledgeFallbackReason ?? 'unavailable' }]
            : [{ source: 'design-knowledge-source', revision: reviewedKnowledge.sourceCheckpoint ?? change.commit }]),
        ],
        facetRefs: Object.keys(journal.snapshot.design),
        ...(reviewedKnowledge === undefined ? {} : { knowledgeDocumentRef: reviewedKnowledge.documentRef }),
        ...(userContextSummary === undefined ? {} : { userContextSummary }),
      }
      const startingPaths = [...new Set([change.skill, foregroundDesignWork?.skillName].filter((skill): skill is string => !!skill))]
        .map(skill => `design_files/${skill}/${skill}.json`)
      let relatedSources: AdvisoryRelatedSources | undefined
      const relatedDepth = reviewPolicy.depth ?? 'standard'
      if (relatedDepth !== 'thorough' && reviewedKnowledge && this.ports.design.queryStoredKnowledge) {
        try {
          // The pinned commit and owner also identify the Git comparison.
          // Share it with the graph traversal; each profile still owns its review.
          const snapshot = reviewedKnowledge
          const publicationSkill = relatedDepth === 'standard' && reviewPolicy.mode === 'auto' && publication !== undefined && !request
            ? change.skill : undefined
          const key = JSON.stringify([...this.readIdentity(agent, targetRevision, target), snapshot.sourceCheckpoint,
            snapshot.knowledgeRevision, snapshot.graph.generation, startingPaths, relatedDepth, publicationSkill])
          relatedSources = await shareRead(this.relatedReads, key, signal, async shared => {
            let changedText: readonly string[] = []
            if (publicationSkill !== undefined && this.ports.design.advisoryPublicationChangedText) {
              try {
                changedText = await this.ports.design.advisoryPublicationChangedText(agent, { ...target, skill: publicationSkill }, shared)
              } catch (error) {
                shared.throwIfAborted()
                this.ports.warn(`design advisory: publication changed-text unavailable; existing related-source discovery retained: ${String(error)}`)
              }
              shared.throwIfAborted()
            }
            return findAdvisoryRelatedSources(snapshot, startingPaths,
              args => this.ports.design.queryStoredKnowledge!(agent, args, shared), relatedDepth, changedText)
          })
          signal.throwIfAborted()
        } catch (error) {
          signal.throwIfAborted()
          this.ports.warn(`design advisory: related-source discovery unavailable; scoped original reads retained: ${String(error)}`)
        }
      }
      const evidencePaths = [...startingPaths, ...(relatedSources?.sources.map(source => source.path) ?? [])]
      let reusedEvidence: AdvisoryEvidenceReuseResult | undefined
      if (advisoryEvidenceReuseEnabled() && this.ports.design.reusableAdvisoryEvidence) {
        // History selects original ranges by depth and paths. Each reviewer
        // still prepares its own starting pages and records its own delivery.
        const key = JSON.stringify([...this.readIdentity(agent, targetRevision, target),
          kit.name, kit.version, relatedDepth, evidencePaths])
        try {
          reusedEvidence = await shareRead(this.evidenceReads, key, signal, shared =>
            this.ports.design.reusableAdvisoryEvidence!(agent, target.checkpoint, shared,
              { profile: profileId, depth: relatedDepth, paths: evidencePaths }))
          signal.throwIfAborted()
        } catch (error) {
          signal.throwIfAborted()
          this.ports.warn(`design advisory: original evidence reuse unavailable; ordinary reads retained: ${String(error)}`)
        }
      }
      beforeStart?.()
      // The graph can inform a review even when its source is read-only. Request
      // observations only for the same target and publisher that can consume them.
      const ownsWarmup = () => !!warmed && !this.closed && current() && !warmed.controller.signal.aborted
        && this.knowledgeWarmups.get(String(agent.id)) === warmed
      const publishReviewKnowledge = reviewedKnowledge && warmed?.revision === targetRevision
        && (reviewedKnowledge.sourceCheckpoint ?? change.commit) === change.commit
        ? this.ports.design.publishReviewKnowledge?.bind(this.ports.design) : undefined
      const outcome = await analyzeDshDesignAdvisory({
          beforeStart,
          reviewDepth: reviewPolicy.depth,
          latestChangedSkill: change.skill,
          panelChange,
          design: this.ports.design,
          parent: agent,
          provider: this.config.provider,
          profile: profileId,
          input,
          projectRoot: project.root,
          designFilesRoot: project.designFilesRoot,
          reviewCommit: change.commit,
          readEarlierContext: context.readEarlierContext,
          knowledgeContext,
          canReturnKnowledgeObservations: () => !!publishReviewKnowledge && ownsWarmup(),
          relatedSources,
          reusedEvidence,
          initialEvidencePaths: evidencePaths,
          handlingMemory: renderAdvisoryReviewMemory(
            (memory ?? await this.ports.design.readDesignJournal(agent)).snapshot.advisories,
            { pins: input.pins },
          ),
          relationVocabulary,
          foregroundDesignWork,
          signal,
          // The runner fires this only after the host subagent really started;
          // a rejected start never presents this profile as running.
          onStarted,
          stillCurrent: async () => {
            if (this.closed || !current()) return false
            const currentProject = await this.ports.design.projectForAgent(agent, signal)
            const currentVocabulary = this.ports.design.kitForAgent(agent)?.relationVocabulary
            return currentProject.projectId === project.projectId
              && (currentVocabulary?.revision ?? 'legacy-unavailable') === relationVocabularyRevision
              && await compatible()
          },
        }, this.ports.subagents, current)
      if (outcome.status !== 'produced' || !current()) return undefined
      const knowledgeUsed = reviewedKnowledge !== undefined && outcome.knowledgeUsed
      if (outcome.knowledgeError) this.ports.warn(`Design Knowledge observations discarded: ${outcome.knowledgeError}`)
      let published: DesignAdvisoryRuntimeStatus['lastPublished'] | undefined
      const included = await this.ports.design.publishAdvisoryReview(agent, outcome.advisory, current)
      if (included.length) published = { profile: outcome.advisory.profile, advisoryId: included.at(-1)! }
      if (!current()) return undefined
      // Durable completion evidence for due / latest-complete derivation, and
      // the only record that a produced empty-findings pass examined this exact
      // revision. Stale, failed, and aborted runs never reach this point. The
      // append settles after the advice is durable: a journal failure keeps the
      // published advisory authoritative and leaves the profile due again.
      try {
        const receipt = await this.ports.design.recordAdvisoryReviewCompletion(agent, {
          profile: profileId,
          reviewIdentity,
          ...(request?.kind === 'manual' ? { attemptId: request.requestId } : {}),
          designRevision: targetRevision,
          commit: change.commit,
          itemCount: outcome.advisory.advisories.length,
          knowledgeUsed,
          ...(knowledgeUsed ? { knowledgeSourceCheckpoint: reviewedKnowledge!.sourceCheckpoint ?? change.commit } : {}),
          ...(knowledgeUsed ? {} : { fallbackReason: reviewedKnowledge === undefined
            ? knowledgeFallbackReason ?? 'unavailable' : 'read-not-observed' }),
          kit: kit.name,
          kitVersion: kit.version,
          vocabularyRevision: relationVocabularyRevision,
        }, current)
        settled = receipt?.recorded || current()
        if (current()) onCompleted?.()
      } catch (error) {
        // A failed append leaves the profile due for a later explicit pass.
        settled = current()
        this.ports.warn(`design advisory: ${profileId} review completion not recorded: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!current()) return undefined
      if (outcome.evidenceReads?.length && this.ports.design.recordAdvisoryEvidence) {
        try { await this.ports.design.recordAdvisoryEvidence(agent, { projectId: String(project.projectId),
          sourceCheckpoint: change.commit, profile: profileId, depth: reviewPolicy.depth ?? 'standard',
          runId: identity.runId, reads: outcome.evidenceReads }, current) }
        catch (error) { this.ports.warn(`design advisory: source-read observations not recorded: ${String(error)}`) }
        if (!current()) return undefined
      }
      // Persist graph observations only after the user-visible advisory has
      // settled. This writeback is optional derived maintenance: a serialized
      // or wedged Ladybug operation must not hold the profile in `running` or
      // suppress its card. The revision warmup owns cancellation/fencing.
      if (publishReviewKnowledge && reviewedKnowledge && warmed
        && (outcome.knowledgeRelations?.length || outcome.knowledgeRetractions?.length)) {
        void Promise.resolve().then(async () => {
          // The freshness read belongs to the optional write, not to review completion.
          if (!ownsWarmup() || !await this.isCurrent(agent, kit.name, kit.version, targetRevision)) return
          if (!ownsWarmup()) return
          await publishReviewKnowledge(
            agent,
            reviewedKnowledge,
            suffix as 'grounding' | 'reflection' | 'alignment',
            outcome.knowledgeRelations ?? [],
            warmed.controller.signal,
            outcome.knowledgeRetractions,
            relationVocabulary,
          )
        }).catch(error => {
          if (ownsWarmup()) {
            this.ports.warn(`Design Knowledge observations not published: ${error instanceof Error ? error.message : String(error)}`)
          }
        })
      }
      return published
    } catch (error) {
      // A provider failure must not turn every joined trigger into a retry.
      settled ||= current()
      throw error
    } finally {
      if (key !== undefined && owner) {
        this.automaticReviews.delete(key)
        owner.resolve(settled)
      }
    }
  }

  /** Claim a real pass after the optional evidence-only shortcut. A stale
   * owner cannot cover a still-valid peer, e.g. a pinned publication. */
  private async claimAutomaticReview(key: string, signal: AbortSignal) {
    for (;;) {
      signal.throwIfAborted()
      const active = this.automaticReviews.get(key)
      if (!active) {
        const owner = Promise.withResolvers<boolean>()
        this.automaticReviews.set(key, owner.promise)
        return owner
      }
      const stop = Promise.withResolvers<boolean>()
      const cancel = () => stop.resolve(true)
      signal.addEventListener('abort', cancel, { once: true })
      try {
        if (await Promise.race([active, stop.promise])) return undefined
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    }
  }

  private async isCurrent(agent: Agent, kitName: string, kitVersion: string, designRevision: number): Promise<boolean> {
    const currentKit = this.ports.design.kitForAgent(agent)
    if (currentKit?.name !== kitName || currentKit.version !== kitVersion) return false
    const current = await this.ports.design.readDesignJournal(agent)
    return current.snapshot.latestDesignChange?.journalRevision === designRevision
  }

  private refreshStatus(agentKey: string): void {
    const loops = [...this.loops.values()].filter(entry => entry.agentKey === agentKey)
    if (loops.length === 0) {
      this.statuses.delete(agentKey)
      return
    }
    const phase: DesignAdvisoryRuntimeStatus['phase'] = loops.some(entry => entry.phase === 'running')
      ? 'running'
      : loops.some(entry => entry.phase === 'scheduled')
        ? 'scheduled'
        : loops.some(entry => entry.phase === 'failed')
          ? 'failed'
          : 'idle'
    const lastPublished = loops
      .filter(entry => entry.lastPublished !== undefined)
      .sort((left, right) => (right.publishedSequence ?? 0) - (left.publishedSequence ?? 0))[0]
      ?.lastPublished
    const lastError = loops.map(entry => entry.lastError).filter(value => value !== undefined).join('; ').slice(0, 1_000) || undefined
    const profileStatus = Object.freeze(loops.map(entry => Object.freeze({
      profile: entry.profile as string,
      phase: entry.phase,
      latestRevision: entry.latestRevision,
      ...(entry.lastError === undefined ? {} : { lastError: entry.lastError }),
    })))
    this.statuses.set(agentKey, Object.freeze({
      available: true,
      profiles: this.config.profiles,
      phase,
      ...(lastPublished === undefined ? {} : { lastPublished }),
      ...(lastError === undefined ? {} : { lastError }),
      profileStatus,
    }))
  }
}

export const inject = ['design']

export function apply(ctx: Context, config: Config = {}): void {
  const host = ctx as unknown as { design: DesignService }
  const scheduler = new DshAdvisoryScheduler({
    design: host.design,
    subagents: createDshAdvisoryAgent((parent, commit, signal) => host.design.advisoryEvidence(parent, commit, signal)),
    warn: (message) => { ctx.logger.warn(message) },
  }, config)
  const baseSettings: AdvisorySettings = Object.freeze({ maxSuggestions: resolveMaxSuggestions(readDesignConfigValue(config.maxSuggestions)) })
  let settings = (): AdvisorySettings => baseSettings
  scheduler.setMaxSuggestions(baseSettings.maxSuggestions)
  installDesignSettingsSection(ctx, AdvisorySettings, baseSettings, {
    setSource: current => { settings = current },
    onChange: () => { scheduler.setMaxSuggestions(settings().maxSuggestions) },
  })
  const unregisterStatus = host.design.registerAdvisoryRuntime(
    scheduler as DesignAdvisoryRuntimeStatusProvider<Agent>,
  )
  const admissions = new WeakMap<Agent, Promise<void>>()
  const selectionEpochs = new WeakMap<Agent, number>()
  const unregisterWorkspaceChanges = host.design.registerWorkspaceChangeListener((change) => {
    if (change.kind === 'selection-changed') {
      selectionEpochs.set(change.agent, (selectionEpochs.get(change.agent) ?? 0) + 1)
      scheduler.reset(change.agent)
    }
    if (change.kind === 'review-policy-changed') void scheduler.configureReviews(change.agent, change.policy).catch(error=>ctx.logger.warn(String(error)))
    if (change.kind === 'advisory-changed' || change.kind === 'foreground-input-changed') scheduler.feedbackChanged(change.agent)
    if (change.kind === 'design-changed' && change.publication) {
      const publication = change.publication
      const epoch = selectionEpochs.get(change.agent) ?? 0
      // Read only project policy; the immutable source fold was captured at settlement.
      const admit = (admissions.get(change.agent) ?? Promise.resolve()).then(async () => {
        const policy = await host.design.readReviewPolicy(change.agent)
        const current = await host.design.projectForAgent(change.agent)
        if ((selectionEpochs.get(change.agent) ?? 0) !== epoch || current.projectId !== change.projectId) return
        await scheduler.notifyPublication(change.agent, publication, policy)
      }).catch(error => ctx.logger.warn(`design advisory: publication admission failed: ${String(error).slice(0, 1000)}`))
      admissions.set(change.agent, admit)
    }
    if(change.kind==='selection-changed'||change.kind==='workspace-restored') {
      const epoch=selectionEpochs.get(change.agent)??0
      const resume=(admissions.get(change.agent)??Promise.resolve()).then(async()=>{
        if((selectionEpochs.get(change.agent)??0)!==epoch)return
        const policy=await host.design.readReviewPolicy(change.agent)
        if((selectionEpochs.get(change.agent)??0)!==epoch)return
        await scheduler.resumePending(change.agent,policy)
      }).catch(error=>ctx.logger.warn(`design advisory: pending recovery unavailable: ${String(error).slice(0,1000)}`))
      admissions.set(change.agent,resume)
    }
  })
  ctx.on('session/event', (session, event) => {
    // A claimed message can still be delayed or rejected. Foreground waits
    // use the session log, so wake only once the input is visible there.
    if (event.type === 'user/message' && isDesignUserSource(event.data.source)) scheduler.inputRecorded(session)
    if (event.type === 'tool/result') scheduler.siblingSettled(session, event.data.message.toolCallId, agent => admissions.get(agent))
    if (event.type === 'turn/end') scheduler.siblingSettled(session, undefined, agent => admissions.get(agent))
  })
  ctx.on('agent/turn-stopping', ({ agent }) => {
    host.design.finishForegroundReviewBatch(agent)
    scheduler.feedbackChanged(agent)
  })
  ctx.effect(() => () => {
    scheduler.dispose()
    unregisterWorkspaceChanges()
    unregisterStatus()
  })
}
