/** DSH adapter for one host-neutral official Design advisory analysis. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { ObjectJsonSchema, ToolRestriction } from '@deepseek-ai/dsh-tools'
import type { AdvisoryEvidenceReadReceipt, reuseAdvisoryEvidence } from './advisory-evidence-reuse.ts'
import type { AdvisoryEvidence } from './advisory-evidence.ts'
import { renderAdvisoryRelatedSources, type AdvisoryRelatedSources } from './advisory-knowledge.ts'
import type { DesignAdvisory } from './design-advisory.ts'
import { knowledgeReviewSchema, knowledgeReviewGuidance, splitKnowledgeReviewResult, type KnowledgeReviewObservation, type KnowledgeReviewRetraction } from './design-knowledge-review.ts'
import type { CompiledDesignRelationVocabulary } from './design-relation-vocabulary.ts'
import { KNOWLEDGE_AGENTIC_GUIDANCE } from './design-knowledge-query.ts'
import { publishDshDesignAdvisory, type AdvisoryPublishPort } from './dsh-advisory.ts'
import { designReviewDepth, renderDesignReviewDepth, type DesignReviewDepth, type DesignReviewTarget } from './design-review-depth.ts'
import {
  officialAdvisoryProfile,
  type OfficialAdvisoryInput,
  type OfficialAdvisoryProfileId,
} from './official-advisory-profiles.ts'

/** Public DSH one-shot subagent operation used by advisory analysis. */
export interface AdvisorySubagentPort {
  start(provider: string, request: {
    readonly parent: Agent
    readonly signal: AbortSignal
    readonly prompt: ContentBlock[]
    readonly label?: string
    readonly maxDepth?: number
    readonly outputSchema: ObjectJsonSchema
    /** Trusted local validation before structured capture; throws on invalid advice. */
    readonly validateOutput?: (value: unknown) => void
    /** Bind the final input and capture contract to the child's one immutable evidence capture. */
    readonly prepareEvidence?: (evidence: AdvisoryEvidence) => {
      readonly prompt: ContentBlock[]
      readonly outputSchema: ObjectJsonSchema
      readonly validateOutput?: (value: unknown) => void
    }
    /** Reviews inherit the parent route and expose only their bound read tools. */
    readonly agentOptions?: never
    readonly persona?: never
    readonly toolFilter?: ToolRestriction
    readonly reviewCommit: string
    readonly knowledgeContext?: string
    /** Opt in to complete small original facts from the same immutable reader. */
    readonly includeSmallSnapshot?: boolean
    readonly priorityTargets?: readonly DesignReviewTarget[]
    readonly reusedEvidence?: Awaited<ReturnType<typeof reuseAdvisoryEvidence>>
  }): Promise<{
    /** Actual native child Session id, usable as assessment provenance. */
    readonly id: Agent['id']
    readonly result: Promise<{
      readonly stopReason: string
      readonly structured?: unknown
      /** Native input delivery or a successful pinned Knowledge tool result. */
      readonly knowledgeUsed?: boolean
      readonly evidenceReads?: readonly AdvisoryEvidenceReadReceipt[]
    }>
    dispose(): Promise<void>
  }>
}

/** Observed foreground work; only its saved evidence belongs to a review run. */
export interface ForegroundDesignWork {
  readonly skillName: string
  readonly brief?: string
}

/** JSON Schema accepted by the installed DSH subagent service. */
type DshOutputSchema = ObjectJsonSchema

/** One pinned official advisory invocation. */
export interface DshAdvisoryRunRequest {
  readonly reviewDepth?: DesignReviewDepth
  readonly latestChangedSkill?: string
  readonly design: Pick<AdvisoryPublishPort, 'publishAdvisory'>
  readonly parent: Agent
  readonly provider: string
  readonly profile: OfficialAdvisoryProfileId
  readonly input: OfficialAdvisoryInput
  /** Selected Design Project Git repository inspected by the review Agent. */
  readonly projectRoot: string
  /** Authoritative current Design Files tree inside the selected project. */
  readonly designFilesRoot: string
  /** Published Git checkpoint matching the pinned DesignJournal revision. */
  readonly reviewCommit: string
  /** Same stored graph used by other consumers, not an independent Agent graph. */
  readonly knowledgeContext?: string
  readonly relatedSources?: AdvisoryRelatedSources
  readonly handlingMemory?: string
  readonly reusedEvidence?: Awaited<ReturnType<typeof reuseAdvisoryEvidence>>
  /** Exact selected Kit vocabulary used by both the Agent schema and writeback. */
  readonly relationVocabulary?: CompiledDesignRelationVocabulary
  /** Transient observed targets, not an exclusion list or Design evidence. */
  readonly foregroundDesignWork?: ForegroundDesignWork
  readonly signal: AbortSignal
  /**
   * Invoked exactly once after the reviewer subagent really started (the host
   * read-only port established the actual native child). Admission or a reserved
   * activation id alone is insufficient. A rejected start never fires it, so a
   * caller may only present the profile as running from this point.
   */
  readonly onStarted?: () => void
  /** Recheck exact input revisions after the child settles. */
  stillCurrent(input: OfficialAdvisoryInput): boolean | Promise<boolean>
}

/** Outcome of one non-blocking advisory analysis. */
export type DshAdvisoryRunOutcome =
  | { readonly status: 'published'; readonly advisory: DesignAdvisory }
  | { readonly status: 'stale' }

/** Parsed current advice before the caller chooses the current review set. */
export type DshAdvisoryAnalysisOutcome =
  | { readonly status: 'produced'; readonly advisory: DesignAdvisory; readonly knowledgeUsed: boolean; readonly evidenceReads?: readonly AdvisoryEvidenceReadReceipt[]; readonly knowledgeRelations?: readonly KnowledgeReviewObservation[]; readonly knowledgeRetractions?: readonly KnowledgeReviewRetraction[]; readonly knowledgeError?: string }
  | { readonly status: 'stale' }

const ADVISORY_INVESTIGATION_STRATEGY = [
  'Investigate the current Design Project yourself instead of assuming that the prompt contains its files.',
  'The published Git commit named below is the complete review authority. Never use live worktree file content as Design evidence.',
  'Use list, read and literal grep for files in that commit. Use read_skill_resource with an exact manifest-listed Bundle binding and path for its method/schema. These resources explain representation, not new requirements. Missing resources are explicit diagnostics; never search the filesystem or substitute another version. Start from the relevant files and follow references only as needed; do not read every file by default.',
  'Never run a command that writes files, changes Git state, installs software, starts background work, or modifies the Design Project.',
  'A Design State summary or Knowledge index from the same published commit may be used when present, but neither is required and every finding must be verified against Design Files in that commit.',
  'Cite the project-relative files that support each emitted item. Return an empty result when the profile-specific threshold is not met.',
].join(' ')

/**
 * Run one official analysis on the host's subagent plane without publishing it.
 * The request deliberately omits `agentOptions`, so DSH applies its public
 * parent-to-child model route and the deployment's existing credential plane.
 * @param request - exact parent, profile, input pins, and selected project paths.
 * @param subagents - DSH one-shot subagent capability.
 * @returns produced current advice or a stale outcome after post-run pin checks.
 */
export async function analyzeDshDesignAdvisory(
  request: DshAdvisoryRunRequest,
  subagents: AdvisorySubagentPort,
): Promise<DshAdvisoryAnalysisOutcome> {
  const definition = officialAdvisoryProfile(request.profile)
  const depth = designReviewDepth(request.reviewDepth)
  let input = definition.parseInput(request.input)
  let profile = officialAdvisoryProfile(request.profile, input)
  const parseOutput = (value: unknown) => {
    if (request.knowledgeContext && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const { knowledgeRelations: _extension, knowledgeRetractions: _retractions, ...advisory } = value as Record<string, unknown>
      value = advisory
    }
    // Optional graph observations have their own validation/error ownership.
    return profile.parseOutput(value)
  }
  const prepared = () => ({
    outputSchema: (request.knowledgeContext ? knowledgeReviewSchema(profile.outputSchema, request.relationVocabulary) : profile.outputSchema) as unknown as DshOutputSchema,
    // Host schemas cannot express length limits. Reuse the owning parser while
    // the same child can still correct an invalid structured submission.
    validateOutput: (value: unknown) => { parseOutput(value) },
    prompt: [{
      type: 'text' as const,
      text: [
        profile.prompt,
        renderDesignReviewDepth(depth),
        request.handlingMemory ?? '',
        ...(request.relatedSources ? [renderAdvisoryRelatedSources(request.relatedSources)] : []),
        'Files under scenarios/ are derived demonstrations, not authoritative design evidence. Do not use their assumptions or rendered content as new requirements or findings; inspect the original owning Bundle files instead.',
        '',
        `Investigation strategy: ${ADVISORY_INVESTIGATION_STRATEGY}`,
        '',
        'Language: Write every natural-language output field in the same primary natural language as Pinned input.userContextSummary. If userContextSummary is absent, use the dominant natural language in the files you inspect. Keep identifiers, enum values, references, and schema keys unchanged.',
        '',
        'Pinned input:',
        JSON.stringify(input),
        '',
        'Design Project:',
        `Git repository root: ${JSON.stringify(request.projectRoot)}`,
        `Design Files root: ${JSON.stringify(request.designFilesRoot)}`,
        `Published review commit: ${JSON.stringify(request.reviewCommit)}`,
        ...(request.knowledgeContext ? ['Stored Design KAG (bounded retrieval; candidate relationships are not confirmed facts):', request.knowledgeContext, knowledgeReviewGuidance(request.relationVocabulary), KNOWLEDGE_AGENTIC_GUIDANCE,
          'Use design_query_knowledge for additional pages, exact endpoint IDs or text searches. Always pass project and checkpoint from this context, and pass knowledgeRevision as revision. Keep that revision for every read; do not switch to a newer graph mid-review. This tool is read-only; output validated graph observations through knowledgeRelations, never a write tool.'] : []),
        ...(request.foregroundDesignWork === undefined ? [] : [
          '',
          'Observed foreground Design work (not an exclusion list or Design evidence):',
          JSON.stringify(request.foregroundDesignWork),
          'This only explains what is being produced concurrently. Investigate relevant saved evidence in the published commit according to the selected depth, while ignoring newer worktree content. Do not skip an entire Bundle because an Agent is active, or treat unfinished work as missing completed output.',
        ]),
      ].join('\n'),
    }],
  })
  const run = await subagents.start(request.provider, {
    priorityTargets: [
      ...(request.latestChangedSkill ? [{ skill: request.latestChangedSkill }] : []),
      ...(request.foregroundDesignWork ? [{ skill: request.foregroundDesignWork.skillName }] : []),
    ],
    reviewCommit: request.reviewCommit,
    ...(request.reusedEvidence === undefined ? {} : { reusedEvidence: request.reusedEvidence }),
    ...(request.knowledgeContext === undefined ? {} : { knowledgeContext: request.knowledgeContext }),
    label: `Design ${request.profile}`,
    parent: request.parent,
    signal: request.signal,
    toolFilter: { allow: [] },
    ...prepared(),
    prepareEvidence(evidence) {
      const { manifest } = evidence
      const kit = manifest.kit as { name?: unknown; version?: unknown } | undefined
      if (manifest.checkpoint !== request.reviewCommit || input.pins.some(pin =>
        pin.source === 'design-commit' && pin.revision !== manifest.checkpoint
        || pin.source === 'design-project' && pin.revision !== manifest.project
        || pin.source.startsWith('kit:') && (pin.source !== `kit:${kit?.name}` || pin.revision !== kit?.version))) {
        throw new Error('design advisory: immutable evidence project/checkpoint/Kit pins mismatch')
      }
      if (!Array.isArray(manifest.facetRefs)) throw new Error('design advisory: immutable evidence owner bindings unavailable')
      input = definition.parseInput({ ...input, facetRefs: manifest.facetRefs })
      profile = officialAdvisoryProfile(request.profile, input)
      return prepared()
    },
  })
  // The reviewer subagent genuinely exists from this point only; a rejected
  // start must never surface a running phase.
  request.onStarted?.()
  try {
    const result = await run.result
    request.signal.throwIfAborted()
    if (result.stopReason !== 'completed' || result.structured === undefined) {
      throw new Error(`design advisory: subagent ended with ${JSON.stringify(result.stopReason)} without a structured result`)
    }
    // The original profile remains authoritative for advice validity. An invalid
    // optional graph extension cannot discard an otherwise valid recommendation.
    const output = parseOutput(result.structured)
    let split: ReturnType<typeof splitKnowledgeReviewResult> | undefined, knowledgeError: string | undefined
    if (request.knowledgeContext) {
      try { split = splitKnowledgeReviewResult(result.structured) }
      catch (error) { knowledgeError = String(error).slice(0, 1000) }
    }
    if (!await request.stillCurrent(input)) return { status: 'stale' }
    const advisory = profile.project(input, output)
    return { status: 'produced', advisory, knowledgeUsed: result.knowledgeUsed === true,
      ...(result.evidenceReads === undefined ? {} : { evidenceReads: result.evidenceReads }),
      ...(split ? { knowledgeRelations: split.observations, knowledgeRetractions:split.retractions } : {}), ...(knowledgeError ? { knowledgeError } : {}) }
  } finally {
    await run.dispose()
  }
}

/**
 * Analyze and immediately publish one advisory.
 * Independent schedulers may use `analyzeDshDesignAdvisory` and publish the
 * produced result without waiting for any sibling profile.
 * @param request - exact parent, profile, input pins, and selected project paths.
 * @param subagents - DSH one-shot subagent capability.
 * @returns a published advisory or a stale outcome.
 */
export async function runDshDesignAdvisory(
  request: DshAdvisoryRunRequest,
  subagents: AdvisorySubagentPort,
): Promise<DshAdvisoryRunOutcome> {
  const outcome = await analyzeDshDesignAdvisory(request, subagents)
  if (outcome.status === 'stale') return outcome
  await publishDshDesignAdvisory(request.design, request.parent, outcome.advisory)
  return { status: 'published', advisory: outcome.advisory }
}
