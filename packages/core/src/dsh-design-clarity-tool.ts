/**
 * The structured `report_design_clarity` tool: the sole clarity assessment
 * authority, replacing the retired hidden XML/Markdown pipeline.
 *
 * The main Agent reports or corrects an assessment through an ordinary tool;
 * the host resolves the selected Kit and preserves only actual call metadata, persisting it as
 * the project clarity.json authority with a DesignJournal audit fact, and
 * emits the ordinary logged `tool/result`.
 * The tool never writes Design Files,
 * never selects a Bundle, and never asks questions.
 */
import type { Context } from '@deepseek-ai/cordis'
import { projectKitContentHash } from './project-content.ts'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  DESIGN_CLARITY_META_KIND,
  DESIGN_CLARITY_META_VERSION,
  DESIGN_CLARITY_TEXT_LIMITS,
  designClarityDigest,
} from './design-clarity-report.ts'
import { nodeFs, requireAgent } from './service-tools.ts'
import type { DesignClarityDigest, DesignClarityDimensionInput, DesignClarityReportedPayload } from './types.ts'
import type DesignService from './design-service.ts'
import { DESIGN_CLARITY_FOLLOW_UP_GUIDANCE } from './design-clarity-context.ts'

/** Dimension parameter spec shared by U, S, and T. */
const DIMENSION_PARAMETER = {
  type: 'object',
  additionalProperties: false,
  required: true,
  properties: {
    evidence: { type: 'string', required: true, description: 'Cite record IDs. Paraphrase findings without quoting source text.' },
    score: { type: 'integer', required: true },
  },
} as const

/** Output value: the complete validated report with host-filled identity. */
const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    digest: { type: 'string', required: true },
    turn: { type: 'integer' },
    callId: { type: 'string' },
    kit: { type: 'string', required: true },
    version: { type: 'string', required: true },
    origin: { type: 'string', required: true },
    scopeDigest: { type: 'string' },
    kitContentHash: { type: 'string', required: true },
    summary: { type: 'string', required: true },
    u: {
      type: 'object',
      additionalProperties: false,
      required: true,
      properties: {
        score: { type: 'integer', required: true },
        evidence: { type: 'string', required: true },
      },
    },
    s: {
      type: 'object',
      additionalProperties: false,
      required: true,
      properties: {
        score: { type: 'integer', required: true },
        evidence: { type: 'string', required: true },
      },
    },
    t: {
      type: 'object',
      additionalProperties: false,
      required: true,
      properties: {
        score: { type: 'integer', required: true },
        evidence: { type: 'string', required: true },
      },
    },
    nextGap: { type: 'string' },
  },
} as const

function boundedText(field: string, value: string, maxBytes: number): void {
  if (value.trim() === '') throw new Error(`report_design_clarity ${field}: must be non-empty text`)
  if (Buffer.byteLength(value, 'utf8') > maxBytes) {
    throw new Error(`report_design_clarity ${field}: exceeds ${maxBytes} UTF-8 bytes`)
  }
}

function validateDimension(field: string, dimension: DesignClarityDimensionInput): void {
  if (!Number.isInteger(dimension.score) || dimension.score < 0 || dimension.score > 100) {
    throw new Error(`report_design_clarity ${field}.score: expected an integer from 0 to 100`)
  }
  boundedText(`${field}.evidence`, dimension.evidence, DESIGN_CLARITY_TEXT_LIMITS.evidenceMaxBytes)
}

/**
 * Register the ordinary `report_design_clarity` tool without native-log claims.
 * @param ctx - composing DSH context carrying the public Tool registry.
 * @param design - the design seam owning Kit resolution and the journal.
 */
export function registerDesignClarityTool(ctx: Context, design: DesignService): void {
  ctx.tools.register(defineTool({
    name: 'report_design_clarity',
    description: 'Assess the saved Design as a whole. Host binds evidence. Each of u and t uses {"evidence":"ID and finding","score":80} with an evidence-based integer 0–100. For s use a list of comparisons as evidence before scoring. Write evidence, summary and nextGap as nonempty text up to 64 KiB UTF-8 each, including the combined evidence of each dimension. Escape embedded double quotes in JSON strings. Same-turn corrections allowed. No model call.',
    parameters: {
      input: {
        type: 'object',
        additionalProperties: false,
        description: 'Legacy explicit evidence pins, only needed when no native request binding is available. Ordinary native calls omit this field; do not retype the Kit hash. If supplied, these pins must still match both the native binding (when present) and current saved evidence.',
        properties: {
          projectId: { type: 'string', required: true },
          selectionRevision: { type: 'integer' },
          assessedCheckpoint: { type: 'string', required: true },
          kitContentHash: { type: 'string', required: true },
          scopeDigest: { type: 'string' },
        },
      },
      u: { ...DIMENSION_PARAMETER, description: 'Identify the intended results of the design for its users, starting with new or revised commitments. Who should get what under which conditions? Distinguish agreed scope from assumptions, undecided options and limits on editing.' },
      s: {
        ...DIMENSION_PARAMETER,
        description: 'Trace each result from U. A required versus optional mismatch is a conflict. Record conflicts and missing or unverified coverage in s.evidence before scoring.',
        properties: {
          ...DIMENSION_PARAMETER.properties,
          evidence: {
            required: true,
            description: DIMENSION_PARAMETER.properties.evidence.description + ' Compare obligations with responsible records in complete sentences in the conversation language.',
            oneOf: [
              {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    designObligation: { type: 'string', required: true, description: 'One required result, constraint or relationship and its source under the agreed conditions. Separate independent effects.' },
                    responsibleBehavior: { type: 'string', required: true, description: 'Trace trigger, actor and actual effect through the final action or handoff. Separate how an action runs from whether it runs. Check optional actions’ internal requirements when chosen. An edit receipt proves only a file change.' },
                    coverageFinding: { type: 'string', required: true, description: 'For self-contained decisions cite the definition. For each required effect name the action that ensures it. If the path can end without delivery or delegation, report an omission despite any rule reference. Report conflicts. With incomplete evidence, state what is unverified.' },
                  },
                },
              },
              { type: 'string', description: 'Legacy narrative evidence.' },
            ],
          },
        },
      },
      t: { ...DIMENSION_PARAMETER, description: 'For those same results, boundaries and constraints, state which observable checks exist and what remains unverified. Use the active Kit and agreed scope. Any owning record can supply a criterion.' },
      summary: {
        type: 'string',
        required: true,
        description: 'Summarize u, s and t findings, including gaps, without quoting or recapping the edit.',
      },
      nextGap: {
        type: 'string',
        description: 'Optional. Select the main gap already identified in u, s or t. Omit when none. Observation only, never a command or authorization.',
      },
    },
    output: {
      schema: RESULT_SCHEMA,
      render: (_args, value) => {
        const weighted = Math.round(value.u.score * 0.4 + value.s.score * 0.4 + value.t.score * 0.2)
        const lines = [
          `Design clarity recorded: weighted score ${weighted} (U=${value.u.score}, S=${value.s.score}, T=${value.t.score}).`,
          `Assessment observation: ${JSON.stringify(value.summary)}`,
        ]
        if (value.nextGap !== undefined) lines.push(`Remaining gap observation: ${JSON.stringify(value.nextGap)}`)
        lines.push(DESIGN_CLARITY_FOLLOW_UP_GUIDANCE)
        return [{ type: 'text', text: lines.join('\n') }]
      },
      presentationMeta: (_args, value) => ({
        kind: DESIGN_CLARITY_META_KIND,
        v: DESIGN_CLARITY_META_VERSION,
        digest: value.digest,
        ...(value.turn === undefined ? {} : { turn: value.turn }),
        ...(value.callId === undefined ? {} : { callId: value.callId }),
        kit: value.kit,
        version: value.version,
        origin: value.origin,
        ...(value.scopeDigest === undefined ? {} : { scopeDigest: value.scopeDigest }),
        kitContentHash: value.kitContentHash,
        summary: value.summary,
        u: { score: value.u.score, evidence: value.u.evidence },
        s: { score: value.s.score, evidence: value.s.evidence },
        t: { score: value.t.score, evidence: value.t.evidence },
        ...(value.nextGap === undefined ? {} : { nextGap: value.nextGap }),
      }),
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      if (agent.session.header.origin === 'subagent') {
        throw new Error('report_design_clarity is unavailable to subagents')
      }
      boundedText('summary', args.summary, DESIGN_CLARITY_TEXT_LIMITS.summaryMaxBytes)
      validateDimension('u', args.u)
      // The native input separates evidence from judgment. Keep one textual
      // authority for validation, hashing, persistence and existing readers.
      const evidence = args.s.evidence
      const s = {
        score: args.s.score,
        evidence: typeof evidence === 'string' ? evidence : evidence.map(({ designObligation, responsibleBehavior, coverageFinding }) => {
          const parts = [designObligation, responsibleBehavior, coverageFinding]
          for (const part of parts) boundedText('s.evidence', part, DESIGN_CLARITY_TEXT_LIMITS.evidenceMaxBytes)
          return parts.join(' ')
        }).join('\n'),
      }
      validateDimension('s', s)
      validateDimension('t', args.t)
      if (args.nextGap !== undefined) boundedText('nextGap', args.nextGap, DESIGN_CLARITY_TEXT_LIMITS.nextGapMaxBytes)
      const boundInput = design.clarityInputForExecution(exec)
      if (boundInput && args.input && (args.input.projectId !== boundInput.projectId
        || args.input.kitContentHash !== boundInput.kitContentHash
        || (args.input.selectionRevision !== undefined && args.input.selectionRevision !== boundInput.selectionRevision))) {
        throw new Error('report_design_clarity: explicit input differs from this native request evidence')
      }
      const input = boundInput ?? args.input
      if (!input) throw new Error('report_design_clarity: no native request evidence; use complete explicit input or reassess in the next native request')
      const project = await design.selectedProjectForAgent(agent, exec.signal)
      if (project === undefined) throw new Error('report_design_clarity: no selected Design Project')
      const kit = design.requireKitForAgent(agent)
      const kitContentHash = projectKitContentHash(kit)
      const files = await design.designFilesForProject(agent, project.projectId, nodeFs, exec.signal)
      const assessedCheckpoint = await files.head(exec.signal)
      if (assessedCheckpoint === undefined) throw new Error('report_design_clarity: a committed Design checkpoint is required')
      if (input.projectId !== project.projectId
        || input.kitContentHash !== kitContentHash
        || !await files.sameDesignEvidenceAt(input.assessedCheckpoint, assessedCheckpoint, exec.signal)
        || (boundInput && args.input && args.input.assessedCheckpoint !== input.assessedCheckpoint
          && !await files.sameDesignEvidenceAt(args.input.assessedCheckpoint, assessedCheckpoint, exec.signal))) {
        throw new Error('report_design_clarity: assessed project, Kit or saved Design evidence is no longer current')
      }
      design.assertProjectSelection(agent, project.projectId, input.selectionRevision)
        const digest: DesignClarityDigest = designClarityDigest(
          {
            summary: args.summary,
            u: args.u,
            s,
            t: args.t,
            ...(args.nextGap === undefined ? {} : { nextGap: args.nextGap }),
          },
          kit.name,
          kit.version,
        )
        const report: DesignClarityReportedPayload = Object.freeze({
          origin: 'main-agent',
          kitContentHash,
          digest,
          ...(exec.callId === undefined ? {} : { callId: String(exec.callId) }),
          kit: kit.name,
          version: kit.version,
          summary: args.summary,
          u: Object.freeze({ ...args.u }),
          s: Object.freeze(s),
          t: Object.freeze({ ...args.t }),
          ...(args.nextGap === undefined ? {} : { nextGap: args.nextGap }),
        })
        await design.reportClarity(agent, report, { expectedProjectId: project.projectId,
          expectedSelectionRevision: input.selectionRevision, assessedCheckpoint: input.assessedCheckpoint, signal: exec.signal })
        return {
          digest: String(report.digest),
          ...(report.callId === undefined ? {} : { callId: report.callId }),
          kit: report.kit,
          version: String(report.version),
          origin: 'main-agent',
          kitContentHash,
          summary: report.summary,
          u: { score: report.u.score, evidence: report.u.evidence },
          s: { score: report.s.score, evidence: report.s.evidence },
          t: { score: report.t.score, evidence: report.t.evidence },
          ...(report.nextGap === undefined ? {} : { nextGap: report.nextGap }),
        }
    },
    presentCall(args) {
      return {
        card: 'generic',
        title: 'Report design clarity',
        kind: 'other',
        rawInput: args.summary,
      }
    },
  }))
}
