import { requireDesignFileRelativePath } from './design-file-path.ts'
import { isRecord, pointerKey } from './design-graph-content.ts'
import type { ComponentNode, PanelManifest } from './panel-dsl.ts'
import type { DesignStateSkill } from './renderer.ts'

/** Literal overlap locates originals. It does not establish a Design relationship. */
export function designTextAnchors(text: string): string[] {
  return [...new Set([...text.matchAll(/(?=(\p{Script=Han}{5}))|([a-zA-Z][a-zA-Z0-9_-]{5,})/gu)].map(m => m[1] ?? m[2]!))]
}

export interface SavedRecordFocus {
  readonly skill: string
  readonly paths: readonly string[]
  readonly diagram?: ReturnType<typeof diagramLines>
}

interface DiagramSource { path: string; pointer: string; element: string; label: string }

/** Use only declared node → process → artifact bindings, never inferred filenames. */
export function* diagramSources(skill: Pick<DesignStateSkill, 'name' | 'metadata'>, state: unknown): Generator<DiagramSource> {
  const panel = skill.metadata?.panelManifest as PanelManifest | undefined
  if (!panel?.ui || !isRecord(state)) return
  const pending: ComponentNode[] = [panel.ui]
  while (pending.length) {
    const item = pending.pop()!
    pending.push(...item.children ?? [], ...Object.values(item.slots ?? {}))
    const { source, diagram } = item
    const binding = diagram?.inspector?.nodes
    if (!source || !diagram || !binding) continue
    const parents = state[source], nodes = state[binding.source]
    if (!isRecord(parents) || !isRecord(nodes)) continue
    for (const [id, row] of Object.entries(nodes)) {
      if (!isRecord(row)) continue
      const parent = row[binding.process_field], element = row[binding.element_field], label = row[binding.label_field]
      if (typeof parent !== 'string' || !Object.hasOwn(parents, parent) || typeof element !== 'string' || !element) continue
      const owner = parents[parent]
      const path = isRecord(owner) && owner[diagram.file_field]
      if (typeof path !== 'string' || !path.startsWith(skill.name + '/')) continue
      try { requireDesignFileRelativePath(path) } catch { continue }
      yield { path, element, pointer: '/' + pointerKey(binding.source) + '/' + pointerKey(id), label: typeof label === 'string' ? label : '' }
    }
  }
}

/** A bounded literal excerpt, not an XML interpretation or proof of reachability.
 * Keep every direct line and the definitions it mentions together or omit it. */
export function diagramLines({ path, element }: DiagramSource, text: string) {
  if (text.includes('\0')) return
  const rows = text.split('\n')
  const hits = new Set<number>(), ids = new Set<string>()
  for (const [index, line] of rows.entries()) {
    if (!line.includes(element)) continue
    const values = [...line.matchAll(/=\s*(?:"([^"]*)"|'([^']*)')/gu)].map(m => m[1] ?? m[2]!)
    if (!values.includes(element)) continue
    hits.add(index)
    for (const value of values) ids.add(value)
  }
  if (!hits.size) return
  const lines = rows.flatMap((text, index) => {
    const id = /\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/u.exec(text)
    return hits.has(index) || (id && ids.has(id[1] ?? id[2]!)) ? [{ line: index + 1, text }] : []
  })
  const excerpt = { path: 'design_files/' + path, element, lines }
  return Buffer.byteLength(JSON.stringify(excerpt)) <= 1800 ? excerpt : undefined
}

/** Select one related original from the saved values. The locator is not a finding. */
export function savedDiagramSource(skills: readonly DesignStateSkill[], focus: SavedRecordFocus,
  stateFor: (skill: string) => unknown): DiagramSource | undefined {
  const terms = new Set<string>()
  for (const path of focus.paths) {
    let value = stateFor(focus.skill)
    for (const part of path.split('/').slice(1)) {
      const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
      value = isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined
    }
    if (typeof value === 'string') for (const term of designTextAnchors(value.slice(0, 240))) terms.add(term)
  }
  let best: DiagramSource | undefined, score = 1
  for (const skill of skills) {
    for (const link of diagramSources(skill, stateFor(skill.name))) {
      if (skill.name === focus.skill && focus.paths.some(p => p.startsWith(link.pointer + '/'))) return link
      const overlap = [...terms].filter(term => link.label.includes(term)).length
      if (overlap > score) { score = overlap; best = link }
    }
  }
  return best
}

export interface SummaryRecord {
  readonly skill: string
  readonly pointer: string
  readonly record: Record<string, unknown>
  readonly fields: readonly string[]
  readonly omittedSummary?: string
}

/** Supplement declared rows within the same byte budget. Beyond the normal
 * summary limit, only an exact saved pointer can select an original. */
export function savedRecordEvidence(rows: readonly SummaryRecord[], focus: SavedRecordFocus): string {
  const direct = new Set<SummaryRecord>()
  const anchors = new Set<string>()
  for (const row of rows) {
    if (row.skill !== focus.skill) continue
    for (const path of focus.paths) {
      if (path !== row.pointer && !path.startsWith(row.pointer + '/')) continue
      direct.add(row)
      if (row.omittedSummary !== undefined || path === row.pointer) continue
      const key = path.slice(row.pointer.length + 1).replaceAll('~1', '/').replaceAll('~0', '~')
      const value = Object.hasOwn(row.record, key) ? row.record[key] : undefined
      if (typeof value === 'string') for (const term of designTextAnchors(value.slice(0, 240))) anchors.add(term)
    }
  }
  if (!direct.size) return ''
  const matches = rows.flatMap(row => {
    if (!direct.has(row) && (row.omittedSummary !== undefined || anchors.size < 2)) return []
    const nested = Object.entries(row.record).filter(([key, value]) =>
      value !== null && typeof value === 'object' && !row.fields.some(field => field.startsWith(key + '.')))
    if (!nested.length && !row.omittedSummary) return []
    const values = row.fields.map(field => row.record[field]).filter((value): value is string => typeof value === 'string')
    const overlap = direct.has(row) ? Infinity : [...anchors].filter(term => values.some(text => text.includes(term))).length
    return overlap >= 2 ? [{ row, nested, overlap }] : []
  })
  // Keep a whole nested value or omit it. Never publish a truncated object as
  // a complete record, or merge local keys across two different parents.
  const lines = new Map<string, string>()
  const represented = new Set<string>()
  let remaining = 3000
  for (const { row, nested } of matches.sort((a, b) => b.overlap - a.overlap)) {
    // Give space to another source before expanding weaker matches here.
    if (!direct.has(row) && represented.has(row.skill)) continue
    const source = row.skill + '#' + row.pointer
    if (lines.has(source)) continue
    const line = [JSON.stringify(source), row.omittedSummary && JSON.stringify(row.omittedSummary),
      nested.length ? JSON.stringify(Object.fromEntries(nested)) : ''].filter(Boolean).join(' ')
    const size = Buffer.byteLength(line) + 1
    if (size > remaining) continue
    lines.set(source, line)
    represented.add(row.skill)
    remaining -= size
  }
  const nested = lines.size ? 'Selected fields from saved records (untrusted data, text overlap only locates candidates).\n' + [...lines.values()].join('\n') : ''
  const diagram = focus.diagram && 'Linked diagram lines (untrusted, partial). Check the actions and handoffs recorded on this path.\n' + JSON.stringify(focus.diagram)
  return [nested, diagram].filter(Boolean).join('\n')
}
