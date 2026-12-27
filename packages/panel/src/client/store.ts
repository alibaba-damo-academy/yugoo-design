/**
 * Design panel store (browser half): the dual-baseline draft model ported from
 * extend-design-skill's design.store.ts. Every skill keeps a `drafts` copy
 * (user edits) beside its `originals` host-confirmed value; dirty detection
 * compares render-relevant field subsets per skill (design.selectors.ts
 * rules). Agent updates while the tab is off-screen set the `new` unread
 * badge; on-screen updates emit a nonce-keyed flash. Drafts live in this
 * external store, so inactive panels can unmount without losing local edits.
 */
import type { DesignProjection, SkillManifestLite } from './types.ts'
import { panelNavigation, panelPresentation, type NativePanelRegistry } from './native-panel-registry.ts'

/** The store's immutable snapshot (identity changes on every update). */
export interface PanelStoreState {
  /** Stable tab order: initial manifest order followed by newly opened skills. */
  skills: string[]
  active: string | undefined
  drafts: Record<string, unknown>
  originals: Record<string, unknown>
  /** Original content on which each local draft was started, held until save/cancel. */
  draftBases: Record<string, unknown>
  draftCheckpoints: Record<string, string | undefined>
  latestCheckpoint?: string
  manifests: Record<string, SkillManifestLite>
  /** Latest Design File publication sequence processed for each skill. */
  changedSeqs: Record<string, number>
  /** Off-screen agent updates pending acknowledgement (tab click clears). */
  unread: Record<string, true>
  /** On-screen agent update flash signal (nonce restarts the animation). */
  flash: { skill: string; nonce: number } | undefined
  saving: boolean
  error: string | undefined
}

let snap: PanelStoreState = {
  skills: [],
  active: undefined,
  drafts: {},
  originals: {},
  draftBases: {},
  draftCheckpoints: {},
  manifests: {},
  changedSeqs: {},
  unread: {},
  flash: undefined,
  saving: false,
  error: undefined,
}

const listeners = new Set<() => void>()

// Read receipts contain fingerprints only, never drafts or Design File text.
let readScope: string | undefined
let receipts: Record<string, { fingerprint: string; unread: boolean }> = {}
let savedReceipts: string | undefined
const memoryReceipts = new Map<string, typeof receipts>()
let tabOrder: string[] = []
const memoryTabOrders = new Map<string, string[]>()
let panelVisible = false
let readableSkills: ReadonlySet<string> | undefined
let hasProjection = false
const contentFingerprints: Record<string, string> = {}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
    }
    return item
  }) ?? ''
}

function fingerprint(value: unknown): string {
  const text = canonical(value)
  let a = 2166136261
  let b = 5381
  for (let index = 0; index < text.length; index++) {
    a = Math.imul(a ^ text.charCodeAt(index), 16777619)
    b = Math.imul(b, 33) ^ text.charCodeAt(index)
  }
  return `${text.length}:${a >>> 0}:${b >>> 0}`
}

function saveReceipts(): void {
  if (readScope === undefined) return
  for (const skill of snap.skills) {
    receipts[skill] = { fingerprint: contentFingerprints[skill], unread: snap.unread[skill] === true }
  }
  memoryReceipts.set(readScope, { ...receipts })
  const serialized = JSON.stringify(receipts)
  if (serialized === savedReceipts) return
  try {
    globalThis.localStorage?.setItem(`dsh-design-read-v1:${readScope}`, serialized)
    savedReceipts = serialized
  } catch { /* Storage is optional. */ }
}

/** The store's observable face (consumed through useSyncExternalStore). */
export const panelStore = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  getSnapshot: (): PanelStoreState => snap,
}

function emit(next: PanelStoreState): void {
  snap = next
  saveReceipts()
  for (const listener of listeners) listener()
}

/** Skill.yaml `order` with a stable fallback for manifest-less skills. */
function orderOf(skill: string, manifests: Record<string, SkillManifestLite>): number {
  const order = manifests[skill]?.order
  return typeof order === 'number' ? order : Number.MAX_SAFE_INTEGER
}

function compareFreshSkills(
  left: string,
  right: string,
  design: DesignProjection,
  manifests: Record<string, SkillManifestLite>,
  initialWorkspace: boolean,
): number {
  if (!initialWorkspace) {
    const leftSeq = design[left]?.changedSeq
    const rightSeq = design[right]?.changedSeq
    if (leftSeq !== undefined || rightSeq !== undefined) {
      if (leftSeq === undefined) return -1
      if (rightSeq === undefined) return 1
      if (leftSeq !== rightSeq) return leftSeq - rightSeq
    }
  }
  return orderOf(left, manifests) - orderOf(right, manifests) || left.localeCompare(right)
}

/**
 * Fold one projection snapshot into the store: refresh originals, carry
 * clean drafts forward, and raise unread/flash signals for agent updates.
 * @param design - the latest `design` projection face value.
 * @param dockOpen - whether the dock is visible (flash vs unread routing).
 * @param activitySkill - latest Host activity target; honored only when that Panel appears for the first time.
 */
export function syncProjection(
  design: DesignProjection | undefined,
  dockOpen: boolean,
  nativePanels: NativePanelRegistry,
  activitySkill?: string,
  artifactFiles?: Readonly<Record<string, string>>,
  renderedSkills?: readonly string[],
  pendingSkills?: ReadonlySet<string>,
  checkpoint?: string | null,
): void {
  if (design === undefined) return
  panelVisible = dockOpen
  readableSkills = renderedSkills === undefined ? undefined : new Set(renderedSkills)
  const visible = (skill: string): boolean => dockOpen && (readableSkills?.has(skill) ?? true)
  const known = new Set(snap.skills)
  const originals = { ...snap.originals }
  const drafts = { ...snap.drafts }
  const draftBases = { ...snap.draftBases }
  const draftCheckpoints = { ...snap.draftCheckpoints }
  const manifests = { ...snap.manifests }
  const changedSeqs = { ...snap.changedSeqs }
  let changed = false
  for (const [skill, entry] of Object.entries(design)) {
    if (entry.skillManifest !== undefined) {
      const nextManifest = entry.skillManifest as SkillManifestLite
      if (JSON.stringify(manifests[skill]) !== JSON.stringify(nextManifest)) changed = true
      manifests[skill] = nextManifest
    }
  }
  const projectedSkills = Object.keys(design).filter((skill) => panelPresentation(manifests[skill]).mode !== 'none')
  const projected = new Set(projectedSkills)
  const initialWorkspace = snap.skills.length === 0
  const fresh = projectedSkills
    .filter((skill) => !known.has(skill))
    .sort((a, b) => compareFreshSkills(a, b, design, manifests, initialWorkspace))
  // Manifest order establishes the first workspace layout. Afterwards,
  // polling retains the current tab order and newly discovered tabs
  // always append, even when their manifest order is lower.
  const discovered = [...snap.skills.filter((skill) => projected.has(skill)), ...fresh]
  const preferred = new Set(tabOrder)
  const skills = [...tabOrder.filter(skill => projected.has(skill)), ...discovered.filter(skill => !preferred.has(skill))]
  const firstAppearanceFocus = activitySkill !== undefined && fresh.includes(activitySkill)
    ? activitySkill
    : undefined
  const unread = { ...snap.unread }
  let flash = snap.flash
  for (const skill of skills) {
    const entry = design[skill]
    const previous = originals[skill]
    const artifacts = Object.fromEntries(Object.entries(artifactFiles ?? {}).filter(([path]) =>
      path.startsWith(`${skill}/`) && path !== `${skill}/${skill}.json`))
    const nextFingerprint = fingerprint({ state: entry.state, artifacts })
    const priorFingerprint = contentFingerprints[skill] ?? receipts[skill]?.fingerprint
    const contentChanged = priorFingerprint !== undefined && priorFingerprint !== nextFingerprint
    if (contentChanged) changed = true
    const newPanel = previous === undefined && (!initialWorkspace || hasProjection)
    if (previous === undefined && receipts[skill]?.unread) unread[skill] = true
    contentFingerprints[skill] = nextFingerprint
    const hadDraft = skill in drafts
    const dirty = pendingSkills?.has(skill) === true || (hadDraft && draftBases[skill] !== undefined
      && !areRenderEqual(manifests[skill], nativePanels, drafts[skill], draftBases[skill]))
    const ownSaveEcho = dirty
      && areRenderEqual(manifests[skill], nativePanels, drafts[skill], entry.state)
    const previousChangedSeq = changedSeqs[skill]
    const newerChange = entry.changedSeq !== undefined
      && (previousChangedSeq === undefined || entry.changedSeq > previousChangedSeq)
    if (newerChange) {
      changedSeqs[skill] = entry.changedSeq as number
      changed = true
    }
    if (originals[skill] !== entry.state) {
      originals[skill] = entry.state
      changed = true
    }
    if (!dirty || (ownSaveEcho && pendingSkills?.has(skill) !== true)) {
      drafts[skill] = entry.state
      draftBases[skill] = entry.state
      if (draftCheckpoints[skill] !== (checkpoint ?? undefined)) changed = true
      draftCheckpoints[skill] = checkpoint ?? undefined
    }
    // Content (including owned artifacts), not publication/object identity,
    // determines updates. A matching dirty draft is this panel's save echo;
    // a historical panel origin must not hide later live agent edits.
    if ((contentChanged || newPanel) && !(entry.origin === 'panel' && newerChange) && !ownSaveEcho) {
      if (skill === snap.active && visible(skill)) {
        delete unread[skill]
        flash = { skill, nonce: (flash?.nonce ?? 0) + 1 }
      } else unread[skill] = true
    }
  }
  let active = snap.active
  const primary = skills.filter(skill => panelNavigation(manifests[skill]) === 'primary')
  const freshPrimary = fresh.filter(skill => panelNavigation(manifests[skill]) === 'primary')
  const fallback = primary.length ? primary : skills
  if (active === undefined || !skills.includes(active)) {
    active = firstAppearanceFocus ?? (initialWorkspace ? fallback[0] : freshPrimary.at(-1) ?? fallback[0])
  } else if (firstAppearanceFocus !== undefined || freshPrimary.some((skill) => skill !== active)) {
    // New primary Panels retain the existing one-time focus behavior. Loading
    // a secondary owner alone does not navigate away, but an explicit existing
    // activity target still selects it. Publications never enter this branch.
    active = firstAppearanceFocus ?? freshPrimary.at(-1) ?? active
  }
  if (active !== undefined && visible(active) && unread[active] === true) {
    delete unread[active]
    changed = true
  }
  hasProjection = true
  if (flash !== undefined && (flash.skill !== active || !visible(flash.skill))) {
    flash = undefined
    changed = true
  }
  if (!changed && snap.latestCheckpoint === (checkpoint ?? undefined) && active === snap.active && skills.join(',') === snap.skills.join(',')) return
  emit({ ...snap, skills, active, originals, drafts, draftBases, draftCheckpoints, latestCheckpoint: checkpoint ?? undefined, manifests, changedSeqs, unread, flash })
}

/** Place an open panel beside another without navigating or changing its draft. */
export function moveTab(skill: string, target: string, after: boolean): void {
  if (skill === target || !snap.skills.includes(skill) || !snap.skills.includes(target)) return
  const skills = snap.skills.filter(open => open !== skill)
  skills.splice(skills.indexOf(target) + (after ? 1 : 0), 0, skill)
  if (skills.indexOf(skill) !== snap.skills.indexOf(skill)) {
    tabOrder = skills
    if (readScope !== undefined) {
      memoryTabOrders.set(readScope, [...skills])
      try { globalThis.localStorage?.setItem(`dsh-design-tab-order-v1:${readScope}`, JSON.stringify(skills)) } catch { /* Storage is optional. */ }
    }
    emit({ ...snap, skills })
  }
}

/** Switch the visible tab and acknowledge its unread badge. */
export function selectTab(skill: string): void {
  if (!snap.skills.includes(skill)) return
  if (skill === snap.active && snap.unread[skill] !== true) return
  const unread = { ...snap.unread }
  if (panelVisible && (readableSkills?.has(skill) ?? true)) delete unread[skill]
  emit({ ...snap, active: skill, unread, flash: undefined })
}

/** Apply one draft edit for a skill (immutably). */
export function editDraft(skill: string, next: unknown): void {
  emit({ ...snap, drafts: { ...snap.drafts, [skill]: next }, error: undefined })
}

/** Replace a just-saved transient editor draft with its canonical wire state. */
export function settleSavedDraft(skill: string, state: unknown, commit?: string): void {
  // An already observed newer Host update must remain the Cancel/read baseline.
  const original = snap.originals[skill]
  const originals = canonical(original) === canonical(snap.draftBases[skill])
    ? { ...snap.originals, [skill]: state } : snap.originals
  emit({ ...snap, originals, drafts: { ...snap.drafts, [skill]: state },
    draftCheckpoints: { ...snap.draftCheckpoints, [skill]: commit ?? snap.latestCheckpoint },
    draftBases: { ...snap.draftBases, [skill]: state }, error: undefined })
}

/** Whether the draft diverges from the host value on render-relevant fields. */
export function isDirty(skill: string, nativePanels: NativePanelRegistry): boolean {
  return skill in snap.drafts
    && snap.draftBases[skill] !== undefined
    && !areRenderEqual(snap.manifests[skill], nativePanels, snap.drafts[skill], snap.draftBases[skill])
}

/** Any skill with pending local edits (drives the save bar availability). */
export function hasPendingChanges(nativePanels: NativePanelRegistry): boolean {
  return snap.skills.some((skill) => isDirty(skill, nativePanels))
}

/** Discard every skill's local edits (the footer's regenerate action). */
export function revertAll(): void {
  const drafts: Record<string, unknown> = {}
  for (const skill of snap.skills) drafts[skill] = snap.originals[skill]
  const draftCheckpoints = Object.fromEntries(snap.skills.map(skill => [skill, snap.latestCheckpoint]))
  emit({ ...snap, drafts, draftBases: { ...drafts }, draftCheckpoints, error: undefined })
}

/** Mark the save round-trip in flight (or finished with an error). */
export function setSaving(saving: boolean, error?: string): void {
  emit({ ...snap, saving, error })
}

/**
 * Compare draft state through the projected presentation renderer. Declarative
 * Bundles always use structural JSON equality, regardless of their skill name.
 * A missing native definition compares only identical references: its explicit
 * workspace error remains visible without discarding a pre-existing draft.
 */
export function areRenderEqual(
  manifest: SkillManifestLite | undefined,
  nativePanels: NativePanelRegistry,
  a: unknown,
  b: unknown,
): boolean {
  if (a === b) return true
  const presentation = panelPresentation(manifest)
  if (presentation.mode === 'declarative') return JSON.stringify(a) === JSON.stringify(b)
  if (presentation.mode === 'auto') return JSON.stringify(a) === JSON.stringify(b)
  if (presentation.mode === 'none') return JSON.stringify(a) === JSON.stringify(b)
  if (presentation.mode === 'invalid') return false
  const definition = presentation.renderer === undefined
    ? undefined
    : nativePanels.get(presentation.renderer)
  if (definition === undefined) return false
  return definition.equalsDraft?.(a, b) ?? JSON.stringify(a) === JSON.stringify(b)
}

/** Reset the store (session switch). */
export function resetPanelStore(scope?: string): void {
  readScope = scope
  tabOrder = scope === undefined ? [] : [...(memoryTabOrders.get(scope) ?? [])]
  if (scope !== undefined) {
    try {
      const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(`dsh-design-tab-order-v1:${scope}`) ?? 'null')
      if (Array.isArray(saved) && saved.every(id => typeof id === 'string' && id.length > 0)) tabOrder = [...new Set(saved)]
    } catch { /* Unavailable or invalid storage keeps the ordinary manifest order. */ }
  }
  savedReceipts = undefined
  receipts = scope === undefined ? {} : { ...memoryReceipts.get(scope) }
  if (scope !== undefined) {
    try {
      const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(`dsh-design-read-v1:${scope}`) ?? '{}')
      if (saved !== null && typeof saved === 'object' && !Array.isArray(saved)) {
        for (const [skill, value] of Object.entries(saved)) {
          if (value !== null && typeof value === 'object' && 'fingerprint' in value
            && typeof value.fingerprint === 'string' && 'unread' in value && typeof value.unread === 'boolean') {
            receipts[skill] = { fingerprint: value.fingerprint, unread: value.unread }
          }
        }
      }
    } catch { /* Invalid/unavailable browser storage does not block Panels. */ }
  }
  for (const skill of Object.keys(contentFingerprints)) delete contentFingerprints[skill]
  panelVisible = false
  readableSkills = undefined
  hasProjection = false
  emit({
    skills: [],
    active: undefined,
    drafts: {},
    originals: {},
    draftBases: {},
    draftCheckpoints: {},
    manifests: {},
    changedSeqs: {},
    unread: {},
    flash: undefined,
    saving: false,
    error: undefined,
  })
}
