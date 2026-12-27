/** Read observations from the two existing project journal owners, never merge their revision domains. */
import { join } from 'node:path'
import { DesignJournalStorage } from './design-journal-storage.ts'
import { DesignAdvisoryJournal } from './design-advisory-journal.ts'
import { designProjectRecordsRoot } from './design-project-record-paths.ts'
import type { AdvisoryEvidenceBatch } from './advisory-evidence-reuse.ts'

export async function readProjectAdvisoryEvidence(projectRoot: string, projectId: string): Promise<readonly AdvisoryEvidenceBatch[]> {
  const root = designProjectRecordsRoot(projectRoot)
  const batches = await Promise.all([
    new DesignAdvisoryJournal(new DesignJournalStorage(join(root, 'journal'), {}, { projectRoot })).readEvidence(projectId),
    new DesignAdvisoryJournal(new DesignJournalStorage(join(root, 'reviews'), {}, { projectRoot })).readEvidence(`project:${projectId}`),
  ])
  // Rank each owner's recent observations first without comparing unrelated
  // numeric journal revisions. No domain is rewritten or copied.
  const ranked = batches.map(values => [...values].reverse())
  const result: AdvisoryEvidenceBatch[] = []
  for (let i = 0; i < Math.max(...ranked.map(values => values.length)); i++) {
    for (const values of ranked) if (values[i]?.projectId === projectId) result.push(values[i]!)
  }
  return result
}

/** Reuse current starting files for light/standard; thorough deliberately covers the selected project.
 * All profiles share only source ranges; the reader still revalidates current blobs and budgets. */
export function selectAdvisoryEvidenceForReview(batches: readonly AdvisoryEvidenceBatch[], options: {
  profile: string; depth: 'light' | 'standard' | 'thorough'; paths: readonly string[]
}): readonly AdvisoryEvidenceBatch[] {
  const selected = new Set(options.paths)
  return batches.map(batch => ({ ...batch,
    reads: options.depth === 'thorough' ? batch.reads : batch.reads.filter(read => selected.has(read.path)),
  })).filter(batch => batch.reads.length > 0)
}
