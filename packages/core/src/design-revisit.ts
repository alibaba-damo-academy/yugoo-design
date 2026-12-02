/** Explicit user revisit agreements in the existing project-owned Journal. */
import { isDeepStrictEqual } from 'node:util'
import type { DesignJournalRecord } from './design-journal.ts'
import type { DesignJournalRead, DesignJournalStorage } from './design-journal-storage.ts'

/** Project scope, deliberately independent of the current Host or conversation. */
export const DESIGN_REVISIT_JOURNAL = 'project-revisit'

export const DESIGN_REVISIT_DESCRIPTION = 'Read, remember or resolve explicit user agreements to revisit a project matter. Reuse a stable agreement id and preserve the user intent, source and any revisit condition. Read existing agreements before changing one. Optional unanswered questions never create agreements automatically. Remembering does not answer a question, accept a suggestion or authorize another Bundle. Resolve only the matter actually settled, using that agreement journalRevision as expectedRevision; do not batch-complete other matters. No timers or automatic execution.'

export interface DesignRevisitAgreement {
  readonly id: string
  readonly subject: string
  readonly userIntent: string
  readonly source: string
  readonly revisitWhen?: string
  readonly references?: readonly string[]
}

export interface DesignRevisitEntry extends DesignRevisitAgreement {
  readonly journalRevision: number
}

export type DesignRevisitChange =
  | { readonly action: 'remember'; readonly agreement: DesignRevisitAgreement }
  | { readonly action: 'resolve'; readonly id: string; readonly expectedRevision: number; readonly resolution: string }

export interface DesignRevisitState {
  readonly revision: number
  readonly agreements: readonly DesignRevisitEntry[]
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('design revisit: expected an object')
  return value as Record<string, unknown>
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`design revisit: ${field} must be non-empty text`)
  return value
}

function fields(value: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`design revisit: unknown field ${JSON.stringify(key)}`)
}

/** Parse the explicit agreement, never infer it from a Bundle's empty fields. */
export function parseDesignRevisitAgreement(value: unknown): DesignRevisitAgreement {
  const entry = object(value)
  fields(entry, ['id', 'subject', 'userIntent', 'source', 'revisitWhen', 'references'])
  if (entry.references !== undefined && (!Array.isArray(entry.references)
    || !entry.references.every(reference => typeof reference === 'string' && reference.trim() !== ''))) {
    throw new Error('design revisit: references must be an array of non-empty text')
  }
  return Object.freeze({
    id: text(entry.id, 'id'), subject: text(entry.subject, 'subject'),
    userIntent: text(entry.userIntent, 'userIntent'), source: text(entry.source, 'source'),
    ...(entry.revisitWhen === undefined ? {} : { revisitWhen: text(entry.revisitWhen, 'revisitWhen') }),
    ...(entry.references === undefined ? {} : { references: Object.freeze([...(entry.references as string[])]) }),
  })
}

export function parseDesignRevisitChange(value: unknown): DesignRevisitChange {
  const change = object(value)
  if (change.action === 'remember') {
    fields(change, ['action', 'agreement'])
    return Object.freeze({ action: 'remember', agreement: parseDesignRevisitAgreement(change.agreement) })
  }
  if (change.action !== 'resolve') throw new Error('design revisit: action must be remember or resolve')
  fields(change, ['action', 'id', 'expectedRevision', 'resolution'])
  if (!Number.isSafeInteger(change.expectedRevision) || (change.expectedRevision as number) < 1) {
    throw new Error('design revisit: expectedRevision must identify the saved agreement revision')
  }
  return Object.freeze({ action: 'resolve', id: text(change.id, 'id'), expectedRevision: change.expectedRevision as number,
    resolution: text(change.resolution, 'resolution') })
}

/** A projection of the existing facts, not a second mutable pending list. */
export function projectDesignRevisitAgreements(records: readonly DesignJournalRecord[]): readonly DesignRevisitEntry[] {
  const agreements = new Map<string, DesignRevisitEntry>()
  for (const record of records) {
    if (record.type !== 'design/revisit-changed') continue
    const change = record.data
    if (change.action === 'remember') {
      agreements.set(change.agreement.id, Object.freeze({ ...change.agreement, journalRevision: record.revision }))
    } else {
      if (agreements.get(change.id)?.journalRevision !== change.expectedRevision) {
        throw new Error('design revisit: resolution does not match its saved agreement')
      }
      agreements.delete(change.id)
    }
  }
  return Object.freeze([...agreements.values()])
}

function state(read: DesignJournalRead): DesignRevisitState {
  return Object.freeze({ revision: read.revision, agreements: projectDesignRevisitAgreements(read.records) })
}

/** Use the caller's existing project Journal and mutation lane; add no lock or retry. */
export class DesignRevisitJournal {
  private readonly journal: Pick<DesignJournalStorage, 'read' | 'atomicMutate'>

  constructor(journal: Pick<DesignJournalStorage, 'read' | 'atomicMutate'>) {
    this.journal = journal
  }

  async read(): Promise<DesignRevisitState> {
    return state(await this.journal.read(DESIGN_REVISIT_JOURNAL))
  }

  async remember(value: unknown): Promise<DesignRevisitState> {
    const agreement = parseDesignRevisitAgreement(value)
    const mutation = await this.journal.atomicMutate(DESIGN_REVISIT_JOURNAL, current => {
      const existing = projectDesignRevisitAgreements(current.records).find(entry => entry.id === agreement.id)
      if (existing !== undefined) {
        const { journalRevision: _, ...saved } = existing
        if (isDeepStrictEqual(saved, agreement)) return undefined
      }
      return { type: 'design/revisit-changed', data: { action: 'remember', agreement } }
    })
    return state(mutation.read)
  }

  async resolve(value: unknown): Promise<DesignRevisitState> {
    const change = parseDesignRevisitChange({ ...object(value), action: 'resolve' })
    if (change.action !== 'resolve') throw new Error('design revisit: expected a resolution')
    const mutation = await this.journal.atomicMutate(DESIGN_REVISIT_JOURNAL, current => {
      const existing = projectDesignRevisitAgreements(current.records).find(entry => entry.id === change.id)
      if (existing === undefined) {
        const prior = current.records.findLast(record => record.type === 'design/revisit-changed'
          && (record.data.action === 'remember' ? record.data.agreement.id : record.data.id) === change.id)
        if (prior?.type === 'design/revisit-changed' && isDeepStrictEqual(prior.data, change)) return undefined
        throw new Error('design revisit: no current agreement with this id')
      }
      if (existing.journalRevision !== change.expectedRevision) throw new Error('design revisit: the agreement changed; read its current intent before resolving it')
      return { type: 'design/revisit-changed', data: change }
    })
    return state(mutation.read)
  }
}
