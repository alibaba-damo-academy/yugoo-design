/** Trusted cross-owner adapter. Projections never become save payloads. */
import { relatedRecordNode, relatedIdentityFields, relatedRecordBindingIssues, type PanelManifest } from './dsl.ts'
import { applyDesignEditToDraft, fieldValuesOf, recordsAtPath, sectionBindingOf, type DesignData, type DesignEdit } from './record-state.ts'
import type { BeforeSaveRegistration } from './client/panels/shared.ts'

export interface RelatedOwner {
  manifest: PanelManifest
  /** Loaded declaration only; not a draft/HEAD freshness fence. */
  definition: string
  draft: DesignData
  unavailable?: string
  dirty: boolean
}
export interface RelatedRecordContext {
  sourceOwner: string
  sourceDefinition: string
  sourceSection: string
  targetOwner: string
  nodeId: string
  parent: string
  candidate: string
  targetDefinition: string
}
export interface RelatedOwnerPort {
  get: (owner: string) => RelatedOwner | undefined
  edit: (context: RelatedRecordContext, edit: DesignEdit) => void
  registerBeforeSave: (owner: string, flush: () => Promise<void>, discard?: () => void) => BeforeSaveRegistration
}
export function createRelatedOwnerPort(host: Omit<RelatedOwnerPort, 'edit'> & {
  current: () => boolean
  locked: () => boolean
  write: (owner: string, draft: DesignData) => void
}): RelatedOwnerPort {
  return {
    get: host.get,
    registerBeforeSave: host.registerBeforeSave,
    edit(context, edit) {
      if (!host.current() || host.locked()) throw Error('This associated editor is no longer writable.')
      const source = host.get(context.sourceOwner)
      const node = source && relatedRecordNode(source.manifest.ui, context.nodeId)
      const ref = node?.related
      const target = ref && host.get(ref.panel_type)
      if (!source || !node || !ref || !target || node.source !== context.sourceSection || ref.panel_type !== context.targetOwner
        || source.definition !== context.sourceDefinition
        || target.definition !== context.targetDefinition || relatedRecordBindingIssues(context.sourceOwner, node, target.manifest).length)
        throw Error('The associated owner definition changed. Reopen this view.')
      if (target.unavailable) throw Error(target.unavailable)
      if (edit.section !== ref.section_id || edit.record !== context.candidate || !ref.editable_fields.includes(edit.field))
        throw Error('This field is outside the associated editing scope.')
      const parentBinding = sectionBindingOf(source.manifest, node.source!)
      const binding = sectionBindingOf(target.manifest, ref.section_id)
      const parents = recordsAtPath(source.draft, parentBinding.recordsPath)
      const candidates = recordsAtPath(target.draft, binding.recordsPath)
      if (!Object.hasOwn(parents, context.parent) || !Object.hasOwn(candidates, context.candidate))
        throw Error('The associated record is no longer present.')
      const before = fieldValuesOf(candidates[context.candidate]!, binding.fieldsPath)
      if (before[ref.reference_field] !== context.parent) throw Error('The record no longer belongs to this parent.')
      const next = applyDesignEditToDraft(target.draft, target.manifest, edit)
      const after = fieldValuesOf(recordsAtPath(next as DesignData, binding.recordsPath)[context.candidate]!, binding.fieldsPath)
      const protectedFields = new Set([ref.reference_field, ...relatedIdentityFields(target.manifest, ref.section_id), ...(ref.media_field ? [ref.media_field] : []),
        ...target.manifest.fields.filter(field => field.applies_to?.includes(ref.section_id) && field.control === 'artifact_ref').map(field => field.key)])
      for (const field of protectedFields) if (JSON.stringify(before[field]) !== JSON.stringify(after[field]))
        throw Error('This change would alter the association, identity or media. The draft is preserved.')
      host.write(ref.panel_type, next as DesignData)
    },
  }
}

/** References resolve only inside the actual target owner's indexed artifacts. */
export function relatedMediaPath(owner: string, value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || /[\\\u0000-\u001f?#%]/u.test(value)) return undefined
  const path = value.startsWith(`${owner}/artifacts/`) ? value : `${owner}/artifacts/${value}`
  if (!path.startsWith(`${owner}/artifacts/`) || path.split('/').some(part => !part || part === '.' || part === '..')) return undefined
  return path
}
