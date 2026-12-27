/** UI inventory, not publication inventory: confined to design_files output folders. */
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveConfinedFilePath } from './confined-fs.ts'
import type { GitWorkingFile } from './git.ts'

async function inventory(root: string, bundles: readonly string[], tolerant: boolean) {
  const errors: Record<string, string> = {}
  let incomplete = false
  const files: GitWorkingFile[] = []
  let entries = 0
  const pending: { path: string; depth: number }[] = []
  const enqueue = (path: string, depth: number) => {
    if (++entries > 10000 || depth > 24) {
      if (!tolerant) throw new Error('design panel: display inventory limit exceeded')
      incomplete = true
      errors[path.split('/')[0]!] = 'Artifact directory listing is incomplete; some files are not shown. Design records remain available.'
      return
    }
    pending.push({ path, depth })
  }
  const walk = async (path: string, depth: number): Promise<void> => {
    // Validate ancestors again before each read, including a replaced output root.
    const absolute = join(root, path)
    let info
    try { info = await lstat(absolute) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error }
    if (info.isSymbolicLink()) throw new Error(`design panel: symbolic link is not a display file: ${path}`)
    if (info.isDirectory()) {
      await resolveConfinedFilePath(root, `${path}/.display-inventory-probe`)
      let names: string[]
      try { names = await readdir(absolute) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error }
      for (const name of names.sort((a, b) => a === `${path.split('/')[0]}.json` ? -1 : b === `${path.split('/')[0]}.json` ? 1 : a.localeCompare(b))) {
        // Do not blanket-exclude vendor/tmp/hidden assets: they can be referenced
        // Bundle artifacts. Only reserved infrastructure directories are skipped.
        if (name === '.git' || name === 'node_modules' || name === '.DS_Store' || name === 'Thumbs.db' || tolerant && depth === 0 && name === `${path}.json`) continue
        enqueue(`${path}/${name}`, depth + 1)
      }
    } else if (info.isFile()) {
      await resolveConfinedFilePath(root, path)
      files.push(Object.freeze({ path, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, ino: info.ino }))
    } else throw new Error(`design panel: unsupported display entry: ${path}`)
  }
  await resolveConfinedFilePath(root, '.display-inventory-probe')
  // Preserve other Bundle outputs (including uncommitted first artifacts and
  // evidence from a no-longer-installed Bundle), but never scan the repository.
  const outputNames = (await readdir(root, { withFileTypes: true }))
    .filter(entry => !entry.name.startsWith('.') && entry.name !== 'node_modules')
    .filter(entry => entry.isDirectory() || entry.isSymbolicLink()).map(entry => entry.name)
  for (const name of [...new Set([...bundles, ...outputNames])].sort()) {
    if (!/^[A-Za-z0-9_-]+$/.test(name)) {
      if (!tolerant) throw new Error('design panel: invalid Bundle output directory')
      incomplete = true; errors[name] = 'Invalid Bundle output directory.'; continue
    }
    // Canonical records have a separate, bounded parsing path. One Bundle's
    // artifact directory cannot spend the inventory budget of another's JSON.
    if (tolerant) {
      try { await walk(`${name}/${name}.json`, 1) }
      catch (error) { incomplete = true; errors[`${name}/${name}.json`] = error instanceof Error ? error.message : String(error) }
    }
    enqueue(name, 0)
  }
  // Bound the whole traversal, not each recursive directory. Keep every path
  // confinement check fresh; this is concurrency, not a stale directory cache.
  while (pending.length > 0) {
    const results = await Promise.allSettled(pending.splice(0, 8).map(async ({ path, depth }) => {
      try { await walk(path, depth) }
      catch (error) {
        if (!tolerant) throw error
        incomplete = true
        errors[path] = error instanceof Error ? error.message : String(error)
      }
    }))
    const failure = results.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }
  return { files: Object.freeze(files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)), errors: Object.freeze(errors), incomplete }
}

/** Exact inventory fails closed; it never certifies a partial source set. */
export async function listDisplayFiles(root: string, bundles: readonly string[]): Promise<readonly GitWorkingFile[]> {
  return (await inventory(root, bundles, false)).files
}

/** Presentation keeps readable records when a separate artifact entry is unavailable. */
export async function listDisplayInventory(root: string, bundles: readonly string[]) {
  return inventory(root, bundles, true)
}
