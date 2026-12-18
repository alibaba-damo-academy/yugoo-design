/** Adapt the current Session Controller selection to the root-scoped Design Panel. */
import type { Context } from '@deepseek-ai/cordis'

/** Public Host desktop carrier; project roots always come from the selected workspace. */
export interface PanelProjectFolderRemote {
  canOpenWorkspacePath?: () => Promise<{ ok: true; value: boolean } | { ok: false; error: { message?: string } }>
  openWorkspacePath?: (request: { path: string }) => Promise<{ ok: true; value: unknown } | { ok: false; error: { message?: string } }>
}

export interface PanelDesktopFilesRemote {
  canOpen?: PanelProjectFolderRemote['canOpenWorkspacePath']
  open?: PanelProjectFolderRemote['openWorkspacePath']
}

/** Adapt the existing native opener without shell commands or another path authority. */
export function createPanelProjectFolderActions(
  session: PanelProjectFolderRemote | undefined,
  getDesktopFiles?: () => PanelDesktopFilesRemote | undefined,
): {
  canOpenProjectFolder?: () => Promise<boolean>
  openProjectFolder?: (path: string) => Promise<void>
} {
  if (!getDesktopFiles && !(session?.canOpenWorkspacePath && session.openWorkspacePath)) return {}
  // Resolve at use time and bind both operations to the same Host service.
  // Absence permits the legacy path. A refusal never does.
  const availableOpener = async () => {
    const desktop = getDesktopFiles?.()
    const remote = desktop ?? session
    const available = desktop ? desktop.canOpen : session?.canOpenWorkspacePath
    const open = desktop ? desktop.open : session?.openWorkspacePath
    if (!available || !open) return
    const result = await available.call(remote)
    if (result.ok && result.value === true) return open.bind(remote)
  }
  return {
    canOpenProjectFolder: async () => (await availableOpener()) !== undefined,
    openProjectFolder: async path => {
      const open = path.trim() && await availableOpener()
      if (!open) throw new Error('The Host cannot open this project folder.')
      const result = await open({ path })
      if (!result.ok) throw new Error(result.error.message ?? 'The Host could not open this project folder.')
    },
  }
}

/** Bare observable consumed by the Panel client without exposing Cordis to components. */
export interface CurrentPanelSessionSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** Current-session facts consumed by the dock and its header/composer entries. */
export interface PanelSessionInfo {
  readonly sessionId: string | undefined
  readonly hooks?: {
    readonly session?: CurrentPanelSessionSource<unknown>
  }
  readonly projections?: {
    faceOf(key: string): CurrentPanelSessionSource<unknown>
  }
}

/** Session Controller read/control surface consumed by the Panel apply layer. */
export interface PanelSessions {
  readonly list: CurrentPanelSessionSource<{ readonly current?: string }>
  binding(id: string): PanelSessionBinding | undefined
}

/** The Host owns the input model, draft and caret restoration. */
export interface PanelInputResolver {
  for(scope: unknown): { focus(): void }
}

/** Read the optional native capability through Cordis, then resolve its retained session. */
export function panelComposerFocus(sessions: Pick<PanelSessions, 'binding'>, host: Pick<Context, 'get'>, sessionId: string): (() => void) | undefined {
  // Property access requires an injected service even with optional chaining.
  // get() is the Host's public optional read and excludes inactive providers.
  const input = (host.get('conversation') as { input?: PanelInputResolver } | undefined)?.input
  const scope = sessions.binding(sessionId)?.ctx
  return input && scope !== undefined ? () => input.for(scope).focus() : undefined
}

/** The host UI owns selection separately from the Session catalog in DSH 0.2. */
export interface PanelCurrentSessionBinding {
  readonly props: { readonly sessionId?: string }
}

/** Identity-stable binding for one selected DSH Session. */
export interface PanelSessionBinding {
  /** Opaque retained Host scope, consumed only by native Host capabilities. */
  readonly ctx?: unknown
  readonly session: CurrentPanelSessionSource<unknown> & {
    readonly projections: {
      faceOf(key: string): CurrentPanelSessionSource<unknown>
    }
    prompt(
      content: Array<{ type: 'text'; text: string }>,
      mode: 'queue' | 'steer',
    ): Promise<{ ok: true; value: { accepted: true } } | { ok: false; error: { code?: string; message?: string } }>
  }
}

/** Active source plus the Session-list subscription owned by the Panel fiber. */
export interface PanelSessionAdapter {
  readonly source: CurrentPanelSessionSource<PanelSessionInfo>
  dispose(): void
}

/**
 * Project the Session Controller's selected id and identity-stable binding into
 * the coarse source needed by the root-scoped Design dock.
 * @param sessions - current DSH Session Controller service.
 * @returns observable current-session projection and its disposer.
 */
export function createPanelSessionAdapter(
  sessions: PanelSessions,
  current?: CurrentPanelSessionSource<PanelCurrentSessionBinding>,
): PanelSessionAdapter {
  const listeners = new Set<() => void>()
  let sessionId: string | undefined
  let binding: PanelSessionBinding | undefined
  let snapshot: PanelSessionInfo = { sessionId: undefined }

  const reconcile = (): boolean => {
    const nextSessionId = current === undefined
      ? sessions.list.getSnapshot().current
      : current.getSnapshot().props.sessionId
    const nextBinding = nextSessionId === undefined ? undefined : sessions.binding(nextSessionId)
    if (nextSessionId === sessionId && nextBinding === binding) return false
    sessionId = nextSessionId
    binding = nextBinding
    snapshot = nextBinding === undefined
      ? { sessionId: nextSessionId }
      : {
          sessionId: nextSessionId,
          hooks: { session: nextBinding.session },
          projections: nextBinding.session.projections,
        }
    return true
  }

  reconcile()
  const publish = () => {
    if (!reconcile()) return
    for (const listener of listeners) listener()
  }
  const disposeList = sessions.list.subscribe(publish)
  const disposeCurrent = current?.subscribe(publish)
  return {
    source: {
      getSnapshot: () => {
        reconcile()
        return snapshot
      },
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    dispose: () => {
      disposeList()
      disposeCurrent?.()
      listeners.clear()
    },
  }
}
