/** Project explicitly authored cross-collection parents without changing facts.
 * Ambiguous, missing and cyclic parents stay visible as roots for repair. */
export interface HierarchyRecord { section: string; id: string; parent: unknown }
export const hierarchyKey = (record: Pick<HierarchyRecord, 'section' | 'id'>): string => JSON.stringify([record.section, record.id])
export function projectRecordHierarchy(entries: readonly HierarchyRecord[]) {
  const byId = new Map<string, HierarchyRecord[]>()
  for (const entry of entries) byId.set(entry.id, [...(byId.get(entry.id) ?? []), entry])
  const parents = new Map<string, string>()
  const issues = new Map<string, 'ambiguous' | 'missing' | 'cycle'>()
  for (const entry of entries) {
    if (typeof entry.parent !== 'string' || !entry.parent) continue
    const key = hierarchyKey(entry), matches = byId.get(entry.parent) ?? []
    if (matches.length !== 1) { issues.set(key, matches.length ? 'ambiguous' : 'missing'); continue }
    parents.set(key, hierarchyKey(matches[0]!))
  }
  for (const entry of entries) {
    const key = hierarchyKey(entry), seen = new Set<string>([key])
    let parent = parents.get(key)
    while (parent) {
      if (seen.has(parent)) { issues.set(key, 'cycle'); break }
      seen.add(parent); parent = parents.get(parent)
    }
  }
  for (const key of issues.keys()) parents.delete(key)
  const children = new Map<string, HierarchyRecord[]>()
  for (const entry of entries) {
    const parent = parents.get(hierarchyKey(entry))
    if (parent) children.set(parent, [...(children.get(parent) ?? []), entry])
  }
  return { parents, children, issues, roots: entries.filter(entry => !parents.has(hierarchyKey(entry))) }
}

/** Remove independent navigation records; order and logical parentage stay separate. */
export function removeHierarchyItem<T extends Record<string, unknown>>(records: Record<string, T>, order: readonly string[],
  parentField: string | undefined, id: string, includeChildren: boolean) {
  const descendants = new Set<string>()
  if (parentField) {
    const visit = [id]
    while (visit.length) {
      const parent = visit.pop()!
      for (const [key, value] of Object.entries(records)) {
        if (key !== id && !descendants.has(key) && value[parentField] === parent) { descendants.add(key); visit.push(key) }
      }
    }
  }
  const removed = new Set(includeChildren ? [id, ...descendants] : [id])
  const next = Object.fromEntries(Object.entries(records).filter(([key]) => !removed.has(key)).map(([key, value]) => {
    if (!includeChildren && parentField && value[parentField] === id) {
      const promoted: Record<string, unknown> = { ...value }, parent = records[id]?.[parentField]
      if (typeof parent === 'string' && parent !== key && Object.hasOwn(records, parent) && !removed.has(parent)) promoted[parentField] = parent
      else delete promoted[parentField]
      return [key, promoted]
    }
    return [key, value]
  })) as Record<string, T>
  return { records: next, order: order.filter(key => !removed.has(key)), removed, descendants }
}
