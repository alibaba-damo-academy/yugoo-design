import type { ComponentNode, EditorField, PanelManifest } from './dsl.ts'
import { fieldValuesOf, orderedRecordIds, pathGet, recordsAtPath, sectionBindingOf, type DesignData } from './record-state.ts'
import { referenceMatches } from './reference-graph.ts'

export interface RecordSelection { section: string; record: string }
export type ParentContextProjection = {
  active: false
  reason: 'count' | 'creation' | 'binding' | 'scope' | 'view' | 'filtered'
} | {
  active: true
  parent: RecordSelection
  children: { section: string; reference: EditorField; ids: readonly string[] }[]
  unlinked: RecordSelection[]
}

/** A presentation projection of the unfiltered draft, never a new owner or store. */
export function projectSingletonParent(manifest: PanelManifest, node: ComponentNode, data: DesignData, completeCollection = true): ParentContextProjection | undefined {
  const config = node.singleton_parent
  if (!config) return undefined
  if (!completeCollection) return { active: false, reason: 'filtered' }
  // Compact navigation is safe only when the existing canonical inspector
  // can expose the parent. Specialized readers must retain its tree entry.
  const detail = node.children ?? []
  if (!((detail.length === 1 || (detail.length === 2 && detail[1]?.component === 'record_preview'))
    && detail[0]?.component === 'record_inspector' && !detail[0].record_cards)) return { active: false, reason: 'view' }
  const definition = manifest.sections.find(section => section.id === config.source)
  if (!definition) return { active: false, reason: 'binding' }
  if (definition.add_mode !== 'none') return { active: false, reason: 'creation' }
  const parentBinding = sectionBindingOf(manifest, config.source)
  const raw = pathGet(data, parentBinding.recordsPath)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 1) return { active: false, reason: 'count' }
  const id = Object.keys(raw)[0]!
  const parent = recordsAtPath(data, parentBinding.recordsPath)[id]
  if (!parent) return { active: false, reason: 'binding' }
  const paths = new Set([parentBinding.recordsPath, ...config.children.map(child => sectionBindingOf(manifest, child.section).recordsPath)])
  // Other real collections keep their ordinary navigation; same-record editor
  // aliases are not an extra root or another child collection.
  if (node.sources?.some(source => !paths.has(sectionBindingOf(manifest, source).recordsPath))) return { active: false, reason: 'scope' }
  const children: Extract<ParentContextProjection, { active: true }>['children'] = []
  const unlinked: RecordSelection[] = []
  for (const source of node.sources ?? []) {
    const child = config.children.find(child => child.section === source)
    if (!child) continue
    const reference = manifest.fields.find(field => field.key === child.reference && field.applies_to?.includes(child.section))
    const targets = reference?.options_from_sections ?? (reference?.options_from_section ? [reference.options_from_section] : [])
    const read = (source: string) => recordsAtPath(data, sectionBindingOf(manifest, source).recordsPath)
    const matches = referenceMatches(targets, id, read)
    if (!reference || !['record_select', 'record_multi_select'].includes(reference.control)
      || matches.length !== 1 || matches[0] !== config.source) return { active: false, reason: 'binding' }
    const binding = sectionBindingOf(manifest, child.section)
    const records = recordsAtPath(data, binding.recordsPath)
    const order = binding.orderPath ? pathGet(data, binding.orderPath) : undefined
    const ids: string[] = []
    for (const record of orderedRecordIds(records, Array.isArray(order) ? order : undefined)) {
      const value = fieldValuesOf(records[record]!, binding.fieldsPath)[reference.key]
      const values = Array.isArray(value) ? value : [value]
      if (values.includes(id)) ids.push(record)
      else unlinked.push({ section: child.section, record })
    }
    children.push({ section: child.section, reference, ids })
  }
  return { active: true, parent: { section: config.source, record: id }, children, unlinked }
}
