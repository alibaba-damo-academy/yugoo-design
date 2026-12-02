/** Native DSH review inputs shared by dispatch and its read-only freshness projection. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createHash } from 'node:crypto'
import { designSessionEvents } from './dsh-session-events.ts'
import { latestDirectHumanText } from './design-locale.ts'
import { activeMainBundleWork } from './dsh-main-bundle.ts'
import type { ForegroundDesignWork } from './dsh-advisory-runner.ts'
import { officialAdvisoryProfile, type OfficialAdvisoryProfileId } from './official-advisory-profiles.ts'
import { designReviewDepth, renderDesignReviewDepth, type DesignReviewDepth } from './design-review-depth.ts'

export function recentHumanContext(agent: Agent): string | undefined {
  return latestDirectHumanText(designSessionEvents(agent.session))
}

/** Best-effort description of an attached Design skill whose tool result has not landed yet. */
export function activeDesignWork(agent: Agent): ForegroundDesignWork | undefined {
  if (agent.status !== 'running') return undefined
  const main = activeMainBundleWork(agent)
  if (main !== undefined) return main
  const events = designSessionEvents(agent.session)
  const settled = new Set<string>()
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    const record = event as {
      readonly type?: unknown
      readonly data?: { readonly message?: { readonly source?: { readonly callId?: unknown } } }
    }
    const callId = record.data?.message?.source?.callId
    if (record.type === 'tool/result' && typeof callId === 'string') settled.add(callId)
  }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === null || typeof event !== 'object') continue
    const record = event as {
      readonly type?: unknown
      readonly data?: { readonly callId?: unknown; readonly name?: unknown; readonly arguments?: unknown }
    }
    if (record.type !== 'tool/call' || record.data?.name !== 'run_design_skill'
      || typeof record.data.callId !== 'string' || settled.has(record.data.callId)) continue
    if (typeof record.data.arguments !== 'string') return undefined
    try {
      const parsed = JSON.parse(record.data.arguments) as unknown
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
      const args = parsed as { readonly name?: unknown; readonly brief?: unknown }
      if (typeof args.name !== 'string' || args.name.trim() === '') return undefined
      const brief = typeof args.brief === 'string' && args.brief.trim() !== ''
        ? args.brief.trim().slice(0, 8_192)
        : undefined
      return Object.freeze({ skillName: args.name, ...(brief === undefined ? {} : { brief }) })
    } catch {
      return undefined
    }
  }
  return undefined
}

/** Audit checkpoints are excluded; source equivalence is proved separately by the project store. */
export function dshAdvisoryReviewIdentity(agent: Agent, profile: string, depth: DesignReviewDepth | undefined,
  latestChangedSkill: string, facetRefs: readonly string[], context = { userContext: recentHumanContext(agent), activeWork: activeDesignWork(agent) }): string {
  const contract = officialAdvisoryProfile(profile as OfficialAdvisoryProfileId, { facetRefs })
  return createHash('sha256').update(JSON.stringify({ method: 'scoped-investigation-v2', profile,
    prompt: contract.prompt, schema: contract.outputSchema, depth: designReviewDepth(depth), scope: renderDesignReviewDepth(designReviewDepth(depth)),
    ...context, latestChangedSkill,
  })).digest('hex')
}
