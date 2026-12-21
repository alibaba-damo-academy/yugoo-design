/**
 * Main-Agent mutation routing for managed Design Project data.
 *
 * The Host owns ordinary file permissions. Only actual targets in the selected
 * project's Design Files and system metadata use the Design save boundary.
 * Source, notes and project-local design_kit definitions remain ordinary Host
 * edits. Payload text and similarly named outside paths are never authority.
 */

import { posix, win32 } from 'node:path'
import type { DesignSkill } from './types.ts'

const HOST_MUTATION_TOOL_NAMES = new Set([
  'apply_patch',
  'edit',
  'write',
])

// The Design Files root is independently bound. Only metadata is project-relative.
const managedUnderProjectRoot = {
  directories: ['design_records', '.git', '.design-system'],
  files: ['project.json'],
} as const

/** Current descriptive routing facts; these grant no file capability. */
export interface DesignFileToolRouting {
  readonly projectRoot: string
  readonly designFilesRoot: string
  readonly workingDirectory?: string
  readonly bundles: readonly Pick<DesignSkill, 'name' | 'execution'>[]
  readonly activeBundle?: string
}

/** Available owner routes in the main Agent's logged file-routing context. */
export function renderDesignFileToolRouting(input: DesignFileToolRouting): string {
  // The canonical path already carries both the invocation name and its exact directory prefix.
  const executionMode: Record<'main' | 'subagent', string[]> = { main: [], subagent: [] }
  for (const { name, execution } of input.bundles) {
    executionMode[execution.mode ?? 'subagent'].push(`${name}/${name}.json`)
  }
  return `<design_file_routing>${JSON.stringify({
    projectRoot: input.projectRoot,
    designFilesRoot: input.designFilesRoot,
    hostWorkingDirectory: input.workingDirectory ?? null,
    managedUnderProjectRoot,
    executionMode,
    activeBundle: input.activeBundle ?? null,
  })}</design_file_routing>\n`
    + 'executionMode lists canonical paths relative to designFilesRoot. Each directory gives the Bundle name and its artifact prefix (including /). Prefixes identify owners only. These possible routes prove neither file existence nor required work. activeBundle records the owner at snapshot time.'
}

/** Inputs needed to classify one host-tool invocation. */
export interface DesignFileToolPolicyInput {
  /** Tool name presented by the host. */
  readonly name: string
  /** Parsed, losslessly logged tool arguments. */
  readonly arguments: unknown
  /** Absolute selected Design Project root. */
  readonly projectRoot: string
  /** Absolute selected Design Files root. */
  readonly designFilesRoot: string
  /** Whether the caller is a delegated Design worker. */
  readonly isSubagent: boolean
  /** Actual Host cwd used for relative file targets. */
  readonly workingDirectory?: string
  /** Host-resolved filesystem identities, in the same order as mutation targets. */
  readonly resolvedTargets?: readonly string[]
}

function patchText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return ['patch', 'input'].map(key => (value as Record<string, unknown>)[key])
      .filter((text): text is string => typeof text === 'string').join('\n')
  }
  return ''
}

/** Classify actual mutation targets before consulting any Design Project. */
export function designFileMutationTargets(input: Pick<DesignFileToolPolicyInput, 'name' | 'arguments'>): readonly string[] {
  if (!HOST_MUTATION_TOOL_NAMES.has(input.name)) return []
  if (input.name === 'apply_patch') {
    const patch = patchText(input.arguments)
    return [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)\r?$/gm)].map(match => match[1]!.trim())
  }
  if (!input.arguments || typeof input.arguments !== 'object' || Array.isArray(input.arguments)) return []
  return Object.entries(input.arguments).flatMap(([key, value]) =>
    ['file_path', 'filePath', 'path'].includes(key) && typeof value === 'string' ? [value] : [])
}

function absoluteTarget(path: string, cwd: string): string {
  // Resolve both the session cwd and the target in the Host's path dialect
  // before comparing paths. A share root must survive parent traversal.
  const windows = /^(?:[a-z]:[\\/]|[\\/]{2})/i
  if (windows.test(cwd) || windows.test(path)) {
    return win32.resolve(cwd, path).replaceAll('\\', '/').toLowerCase()
  }
  return posix.resolve(cwd, path.replaceAll('\\', '/'))
}

/** Actual Host mutation paths, for the existing filesystem-identity check. */
export function designFileMutationPaths(input: DesignFileToolPolicyInput): readonly string[] {
  return designFileMutationTargets(input).map(path => absoluteTarget(path, input.workingDirectory ?? input.projectRoot))
}

/**
 * Return the final denial reason for a Main-Agent host mutation call.
 *
 * Read-only inspection tools (read, glob, grep, and shell commands such as
 * `git status`, `git diff`, and `git log`) always continue.
 * @param input - one pending tool call and the selected project roots.
 * @returns a denial reason, or `undefined` when the call may continue.
 */
export function designFileToolDenial(input: DesignFileToolPolicyInput): string | undefined {
  if (input.isSubagent || !HOST_MUTATION_TOOL_NAMES.has(input.name)) return undefined
  const project = absoluteTarget(input.projectRoot, input.projectRoot)
  const managedRoots = [input.designFilesRoot, ...managedUnderProjectRoot.directories]
    .map(path => absoluteTarget(path, project))
  const metadata = managedUnderProjectRoot.files.map(path => absoluteTarget(path, project))
  const targets = [
    ...designFileMutationPaths(input),
    ...(input.resolvedTargets ?? []).map(path => absoluteTarget(path, project)),
  ]
  if (!targets.some(target => metadata.includes(target)
    || managedRoots.some(root => target === root || target.startsWith(root.endsWith('/') ? root : `${root}/`)))) return undefined
  return 'Design Files and managed project metadata change only through the Design System. For an authorized Design File revision, call run_design_skill for its owning Bundle. The Host transfers current-turn human input. Include relevant earlier decisions in supplement.earlier_decisions for new assignments. For a self-contained change pass only name and applicable routing parameters. Saved Panel edits count. This Host-native mutation is not an active Bundle-scoped edit; do not retry another Host writer or change cwd/permissions. Ordinary authorized Host edits to source, notes and design_kit definitions remain available.'
}
