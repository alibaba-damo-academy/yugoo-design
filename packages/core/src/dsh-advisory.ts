/** DeepSeek Harness adapter for non-waking Design System advice. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createYugooDesignMessage } from './dsh-message-source.ts'
import type { DesignJournalAdvisoryEntry } from './design-journal.ts'
import {
  renderDesignAdvisoryReminder,
  type AdvisoryDeliveryPort,
  type DesignAdvisory,
  type DesignAdvisoryReview,
} from './design-advisory.ts'

/** Durable advisory publication surface owned by the Design System seam. */
export interface AdvisoryPublishPort {
  /**
   * Persist one advisory for the agent's conversation before any notice is
   * delivered. False means no current publication. Older ports resolve
   * without a receipt and reject on failure.
   * @param agent - owning main Agent whose session scopes the publication.
   * @param advisory - trusted bounded advisory.
   */
  publishAdvisory(agent: Agent, advisory: DesignAdvisory, current?: () => boolean): Promise<void | boolean>
  captureReviewScope?(agent: Agent, signal?: AbortSignal, pins?: DesignAdvisory['inputs']): () => boolean
}

/** One analysis is durable before any of its independent notices are delivered. */
export interface AdvisoryReviewPublishPort {
  publishAdvisoryReview(agent: Agent, review: DesignAdvisoryReview, current?: () => boolean): Promise<readonly string[]>
  captureReviewScope?(agent: Agent, signal?: AbortSignal, pins?: DesignAdvisory['inputs']): () => boolean
}

/**
 * DSH delivery uses the ordinary Agent inject path: the spliced inbox notice
 * is a built-in `agent/inbox/spliced` event the host already understands, and
 * a running Agent may consume it at a later step without being woken.
 */
export const DSH_ADVISORY_DELIVERY: AdvisoryDeliveryPort<Agent> = Object.freeze({
  injectNextBoundary(agent: Agent, advisory: DesignAdvisory): void {
    agent.inject(createYugooDesignMessage({
      content: [{ type: 'text', text: renderDesignAdvisoryReminder(advisory) }],
      notice: `design ${advisory.kind}: ${advisory.id}`,
    }))
  },
})

/**
 * Publish one DSH advisory through the durable port, then the Agent's
 * non-waking inbox notice path. The notice is injected only after the port's
 * publication resolves; a rejected publication fails loud and never injects.
 * @param port - durable advisory publication surface.
 * @param agent - owning main Agent and Session.
 * @param advisory - trusted bounded advisory.
 */
export async function publishDshDesignAdvisory(
  port: AdvisoryPublishPort,
  agent: Agent,
  advisory: DesignAdvisory,
): Promise<void> {
  await deliverCurrentAdvisory(port, agent, advisory, port.captureReviewScope?.(agent, undefined, advisory.inputs))
}

/** Keep the initiating review's scope through persistence and inbox delivery. */
export async function deliverCurrentAdvisory(
  port: AdvisoryPublishPort,
  agent: Agent,
  advisory: DesignAdvisory,
  current?: () => boolean,
): Promise<boolean> {
  if (current && !current()) return false
  const included = await port.publishAdvisory(agent, advisory, current)
  if (included === false || (current && !current())) return false
  await DSH_ADVISORY_DELIVERY.injectNextBoundary(agent, advisory)
  return true
}

function escapeReminderText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

/**
 * Render the durable unresolved advisory projection for the main Agent.
 * @param advisories - current bounded advisories in review priority order.
 * @param statuses - dispositions from the same Journal snapshot; standalone notices default to pending.
 * @param staleCount - unresolved inbox entries excluded from routing because their inputs changed.
 * @returns source-attributed model context for one natural Agent boundary.
 */
export function renderDshDesignAdvisorySetReminder(
  advisories: readonly DesignAdvisory[],
  statuses: ReadonlyMap<string, DesignJournalAdvisoryEntry['status']> = new Map(),
  staleCount = 0,
): string {
  const statusOf = (advisory: DesignAdvisory) => statuses.get(advisory.id) ?? 'pending'
  const actionable = advisories.filter(advisory => advisory.attention === 'human-review' && statusOf(advisory) === 'pending')
  const stale = staleCount > 0 ? ` stale="${staleCount}"` : ''
  const lines = [
    `<design-advisory-set count="${advisories.length + staleCount}" actionable="${actionable.length}"${stale}>`,
    'Panel outstanding total = count, including stale items. Recommendation candidates = actionable only. G/R/A publish independently.',
  ]
  if (staleCount > 0) {
    lines.push('Stale items remain in the inbox pending revalidation. Their details are withheld.')
  }
  for (const advisory of advisories) {
    lines.push(`- [${escapeReminderText(advisory.id)}] [${escapeReminderText(advisory.profile)}] [${statusOf(advisory)}] ${escapeReminderText(advisory.summary)}`)
  }
  if (actionable.length > 0) {
    lines.push(`After the current Bundle completes, reviewing these ${actionable.length} pending advisory item(s) may be a candidate alongside current gaps, project reminders and scenes, according to the user’s goal. No source has a reserved option. While the current Bundle awaits a handoff, this context does not trigger next-step recommendations; a direct user instruction may still change direction. A review option only opens the current cards; it does not accept advice or run a Bundle. Merging the same matter and action across sources preserves their references and exact action-receipt pairings, not combined authorization.`)
  }
  if (advisories.some(advisory => statusOf(advisory) === 'deferred')) {
    lines.push('Deferred advice remains unresolved and available, but the user chose to handle it later. Do not repeat deferred advice unless the user asks to revisit it or materially new evidence makes it relevant.')
  }
  lines.push('Advice remains non-authoritative until the user explicitly accepts it.', '</design-advisory-set>')
  return lines.join('\n')
}
