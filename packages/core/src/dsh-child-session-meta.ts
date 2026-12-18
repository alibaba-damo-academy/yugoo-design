/** Metadata for plugin-owned children that do not inherit a seeded transcript. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import { childSessionMeta } from '@deepseek-ai/dsh-subagent'

// Only parent and depth have stable meanings. The next argument changed
// from a seed marker to a preset override. Leave it unset on every Host
// so the Host resolves its own preset and advertises its header shape.
const freshChildMeta = childSessionMeta as (parent: Agent, depth: number) => ReturnType<typeof childSessionMeta>

export function normalizeUnseededChildSessionMeta(
  meta: ReturnType<typeof childSessionMeta>,
): ReturnType<typeof childSessionMeta> {
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new Error('design: host child metadata must be an object')
  }
  const fields = meta as unknown as Record<string, unknown>
  if (Object.hasOwn(fields, 'seedLength')) {
    throw new Error('design: unseeded child metadata must not contain seedLength')
  }
  if (!Object.hasOwn(fields, 'isSeeded')) return { ...meta }
  if (fields.isSeeded !== undefined && fields.isSeeded !== false && fields.isSeeded !== 0) {
    throw new Error('design: host child metadata does not describe an unseeded session')
  }
  const normalized = { ...meta, isSeeded: false }
  return normalized
}

export function designUnseededChildSessionMeta(parent: Agent, depth: number) {
  return normalizeUnseededChildSessionMeta(freshChildMeta(parent, depth))
}
