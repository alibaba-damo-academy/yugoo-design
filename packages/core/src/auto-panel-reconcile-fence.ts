export interface AutoPanelOwner {
  readonly id: string
  readonly signal: AbortSignal
}

/** Event order guards discovery. Only a binding change invalidates work already running. */
export class AutoPanelReconcileFence {
  private readonly latest = new Map<string, number>()
  private readonly agents = new Map<string, { sequence: number; id: string; controller: AbortController }>()

  event(agentId: string, sequence: number, kind: 'selection-changed' | 'workspace-restored' | 'design-changed'): AutoPanelOwner {
    // Restoration and knowledge readiness can notify twice for one binding.
    const selectionChanged = kind === 'selection-changed'
    const previous = this.agents.get(agentId)
    if (selectionChanged) previous?.controller.abort()
    const owner = previous && !selectionChanged ? previous : { id: `${agentId}:${sequence}`, controller: new AbortController() }
    this.agents.set(agentId, { ...owner, sequence })
    return { id: owner.id, signal: owner.controller.signal }
  }

  currentAgent(agentId: string, sequence: number): boolean {
    return this.agents.get(agentId)?.sequence === sequence
  }

  begin(projectId: string, sequence: number): boolean {
    if (sequence < (this.latest.get(projectId) ?? 0)) return false
    this.latest.set(projectId, sequence)
    return true
  }

  current(projectId: string, sequence: number): boolean {
    return this.latest.get(projectId) === sequence
  }

  dispose(): void {
    for (const { controller } of this.agents.values()) controller.abort()
    this.latest.clear()
    this.agents.clear()
  }
}
