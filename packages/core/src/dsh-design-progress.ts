/** Host-native progress is a projection of actual Design execution, not Design state. */
import { scopedDesignTool } from './dsh-subagent-backend.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-tools'
import { designSessionEvents, isDesignUserSource } from './dsh-session-events.ts'

type Todo = { content: string; status: 'pending' | 'in_progress' | 'completed' }
type ProjectionReader = { snapshot(session: Session, keys: readonly ['todos']): { values: { todos?: unknown } } }
type NativeTodoSession = { append(type: 'todo/write', data: { todos: Todo[] }): unknown }

export interface DshDesignProgressOptions {
  readonly invocationId: string
  readonly projectId: string
  /** A localized, useful task label. Native todo content must be unique. */
  readonly content: string
  readonly isCurrentProject?: () => boolean
}

export interface DshDesignProgressHandle {
  /** Current-turn ownership, including a settled item still displayed by the Host. */
  readonly active: boolean
  settle(result: { readonly kind: string }): void
  /** Release this invocation's ownership without changing the displayed list. */
  dispose(): void
}

interface Entry {
  readonly invocationId: string
  readonly content: string
  settled: boolean
  disposed: boolean
  status: Todo['status']
  handle: DshDesignProgressHandle
}

interface ProgressScope {
  readonly agent: Agent
  readonly session: Session
  readonly turn: number
  readonly projectId: string
  readonly directInputs: number
  readonly projections: ProjectionReader
  readonly isCurrentProject?: () => boolean
  readonly entries: Map<string, Entry>
  readonly remove: Array<() => void>
  disposed: boolean
}

const scopes = new WeakMap<Agent, ProgressScope>()
const inactive: DshDesignProgressHandle = Object.freeze({ active: false, settle() {}, dispose() {} })

function inputBoundary(session: Session): { turn: number | undefined; directInputs: number } {
  let turn: number | undefined
  let directInputs = 0
  if (typeof session.snapshotEvents !== 'function'
    && !Array.isArray((session as unknown as { events?: unknown }).events)) return { turn, directInputs }
  for (const event of designSessionEvents(session)) {
    if (event.type === 'turn/start') turn = event.seq
    else if (event.type === 'turn/end') turn = undefined
    else if ((event.type === 'user/message' && isDesignUserSource(event.data.source))
      || (event.type === 'agent/inbox/spliced'
        && event.data.inserted.some(message => isDesignUserSource(message.source)))) directInputs++
  }
  return { turn, directInputs }
}

function release(scope: ProgressScope): void {
  if (scope.disposed) return
  scope.disposed = true
  if (scopes.get(scope.agent) === scope) scopes.delete(scope.agent)
  const errors: unknown[] = []
  for (const remove of scope.remove.splice(0)) {
    try { remove() } catch (error) { errors.push(error) }
  }
  if (errors.length > 0) throw new AggregateError(errors, 'design progress: scope cleanup failed')
}

function releaseAfterFailure(scope: ProgressScope, error: unknown): never {
  try { release(scope) }
  catch (cleanupError) {
    throw new AggregateError([error, cleanupError], 'design progress: update and cleanup failed', { cause: error })
  }
  throw error
}

function current(scope: ProgressScope): boolean {
  if (scope.disposed) return false
  const boundary = inputBoundary(scope.session)
  if (scope.agent.session !== scope.session || boundary.turn !== scope.turn
    || boundary.directInputs !== scope.directInputs || scope.isCurrentProject?.() === false) {
    release(scope)
    return false
  }
  const list = todos(scope.projections, scope.session)
  if (list === undefined) { release(scope); return false }
  for (const entry of scope.entries.values()) {
    if (!list.some(item => item.content === entry.content)) entry.disposed = true
  }
  if ([...scope.entries.values()].every(entry => entry.disposed)) {
    release(scope)
    return false
  }
  return true
}

function todos(projections: ProjectionReader, session: Session): readonly Todo[] | undefined {
  const value = projections.snapshot(session, ['todos']).values.todos
  if (value === undefined) return undefined
  if (value === null) return []
  if (!Array.isArray(value) || value.some(item => !item || typeof item.content !== 'string'
    || !['pending', 'in_progress', 'completed'].includes(item.status))) {
    return undefined
  }
  return value as readonly Todo[]
}

function projectionReader(agent: Agent): ProjectionReader | undefined {
  if (typeof agent.ctx?.get !== 'function') return undefined
  const value = agent.ctx.get('sessionProjections')
  return value && typeof value.snapshot === 'function' ? value as unknown as ProjectionReader : undefined
}

function append(scope: ProgressScope, next: Todo[]): void {
  // todo/write is contributed by the optional Host todo plugin. Its public
  // event path does not require importing or installing that plugin in Core.
  const session = scope.session as unknown as NativeTodoSession
  session.append('todo/write', { todos: next })
}

/** Serial pre-close hook: an unfinished invocation must not look active after turn/end. */
function stop(scope: ProgressScope, turn: number): void {
  if (scope.disposed) return
  let releaseScope = true
  const warn = (error: unknown) => {
    // Optional display/diagnostic failures cannot veto the Host's turn close.
    try { scope.agent.ctx.logger?.warn(`design: native progress could not stop: ${String(error)}`) } catch {}
  }
  try {
    const start = designSessionEvents(scope.session).findLast(event => event.type === 'turn/start')
    if (start?.type !== 'turn/start' || start.seq !== scope.turn || start.data.turn !== turn) {
      releaseScope = false
      return
    }
    if (!current(scope)) return
    const before = todos(scope.projections, scope.session)
    if (before === undefined) return
    const active = new Set([...scope.entries.values()]
      .filter(entry => !entry.disposed && entry.status === 'in_progress').map(entry => entry.content))
    if (before.some(item => item.status === 'in_progress' && active.has(item.content))) {
      append(scope, before.map(item => item.status === 'in_progress' && active.has(item.content)
        ? { ...item, status: 'pending' } : { ...item }))
    }
  } catch (error) {
    warn(error)
  } finally {
    if (releaseScope) {
      try { release(scope) } catch (error) { warn(error) }
    }
  }
}

/** Whether this Agent still owns native Design progress in its current turn. */
export function hasDshDesignProgress(agent: Agent): boolean {
  const scope = scopes.get(agent)
  return scope !== undefined && current(scope)
}

/** Release an existing project/turn projection scope without editing its list. */
export function disposeDshDesignProgress(agent: Agent): void {
  const scope = scopes.get(agent)
  if (scope) release(scope)
}

/** Read capability only: this does not append progress or acquire a todo mask. */
export function supportsDshDesignProgress(agent: Agent): boolean {
  try {
    if (typeof agent.session?.append !== 'function' || inputBoundary(agent.session).turn === undefined) return false
    const projections = projectionReader(agent)
    return projections !== undefined && todos(projections, agent.session) !== undefined
  } catch {
    // This is only optional capability discovery during model assembly. Actual
    // progress mutations below report their failures to the invoking adapter.
    return false
  }
}

/**
 * Reflect one authorized invocation in the existing native todo list. Only a
 * registered projection and an open captured turn enable this adapter. A
 * settled item keeps its turn's model todo mask until the turn/input/project
 * boundary, so publication does not introduce a bookkeeping-only model step.
 */
function beginProgress(agent: Agent, options: DshDesignProgressOptions): DshDesignProgressHandle {
  const content = options.content.trim()
  if (!content || !options.invocationId.trim() || !options.projectId.trim()) {
    throw new Error('design progress: invocation, project and task content must be non-empty')
  }
  let scope = scopes.get(agent)
  if (scope && (!current(scope) || scope.projectId !== options.projectId)) {
    release(scope)
    scope = undefined
  }
  const session = agent.session
  if (typeof session.append !== 'function') return inactive
  const boundary = inputBoundary(session)
  if (boundary.turn === undefined || options.isCurrentProject?.() === false) return inactive
  const projections = scope?.projections ?? projectionReader(agent)
  if (!projections) return inactive
  const before = todos(projections, session)
  if (before === undefined) return inactive
  const existing = scope?.entries.get(options.invocationId)
  if (existing) return existing.handle
  const prior = scope === undefined ? undefined : [...scope.entries.values()].find(entry =>
    entry.content === content && entry.settled && !entry.disposed
    && before.some(item => item.content === content && item.status === entry.status))
  // Native todos have no ids: an existing label, including a user's identical
  // label, is never evidence that this invocation owns it.
  if (before.some(item => item.content === content) && prior === undefined) return inactive

  const created = scope === undefined
  scope ??= { agent, session, turn: boundary.turn, projectId: options.projectId,
    directInputs: boundary.directInputs, projections,
    ...(options.isCurrentProject === undefined ? {} : { isCurrentProject: options.isCurrentProject }),
    entries: new Map(), remove: [], disposed: false }
  const ownedScope = scope
  const entry: Entry = { invocationId: options.invocationId, content, settled: false, disposed: false,
    status: 'in_progress', handle: inactive }
  const handle: DshDesignProgressHandle = {
    get active() { return current(ownedScope) && !entry.disposed },
    settle(result) {
      try {
        if (entry.disposed || entry.settled || !current(ownedScope) || result.kind === 'in_progress') return
        const before = todos(ownedScope.projections, ownedScope.session)
        if (before === undefined) { release(ownedScope); return }
        // Preserve removal or renaming by another owner; do not recreate it.
        const index = before.findIndex(item => item.content === entry.content)
        if (index < 0 || before[index]?.status !== entry.status) {
          handle.dispose()
          return
        }
        const status = result.kind === 'completed' ? 'completed' : 'pending'
        if (before[index]?.status !== status) {
          append(ownedScope, before.map((item, at) => at === index ? { ...item, status } : { ...item }))
        }
        entry.status = status
        entry.settled = true
      } catch (error) {
        releaseAfterFailure(ownedScope, error)
      }
    },
    dispose() {
      if (entry.disposed) return
      entry.disposed = true
      if ([...ownedScope.entries.values()].every(item => item.disposed)) release(ownedScope)
    },
  }
  entry.handle = handle
  append(scope, prior === undefined
    ? [...before.map(item => ({ ...item })), { content, status: 'in_progress' }]
    : before.map(item => item.content === content ? { ...item, status: 'in_progress' } : { ...item }))
  if (prior) {
    prior.disposed = true
    scope.entries.delete(prior.invocationId)
  }
  scope.entries.set(options.invocationId, entry)
  if (created) {
    scopes.set(agent, scope)
    const tools = agent.ctx.get('tools')
    if (typeof tools?.restrict === 'function' && scopedDesignTool(agent, 'todo_write', tools) !== undefined) {
      scope.remove.push(tools.restrict({ deny: ['todo_write'] }))
    }
    scope.remove.push(agent.ctx.on('session/event', (changed, event) => {
      if (changed !== session) return
      // Never append reentrantly from session/event. Removing our own scope is
      // sufficient; the native projection owns its turn/start reset.
      if (event.type === 'turn/start' || event.type === 'turn/end'
        || (event.type === 'user/message' && isDesignUserSource(event.data.source))
        || (event.type === 'agent/inbox/spliced'
          && event.data.inserted.some(message => isDesignUserSource(message.source)))) release(ownedScope)
    }))
    scope.remove.push(agent.ctx.on('agent/turn-stopping', ({ agent: ending, turn }) => {
      if (ending === agent) stop(ownedScope, turn)
    }))
    scope.remove.push(agent.ctx.on('agent/inbox/inserted', ({ agent: receiving, message }) => {
      if (receiving === agent && isDesignUserSource(message.source)) release(ownedScope)
    }))
    scope.remove.push(agent.ctx.on('agent/disposed', ({ agent: ending }) => {
      if (ending === agent) release(ownedScope)
    }))
  }
  return handle
}

/** Begin mutation with transactional ownership cleanup; native list history stays intact. */
export function beginDshDesignProgress(agent: Agent, options: DshDesignProgressOptions): DshDesignProgressHandle {
  try { return beginProgress(agent, options) }
  catch (error) {
    const scope = scopes.get(agent)
    if (scope) releaseAfterFailure(scope, error)
    throw error
  }
}
