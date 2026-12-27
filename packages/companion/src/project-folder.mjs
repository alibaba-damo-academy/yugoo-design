// The RPC carries a project ID only. The third argument is a server-side test seam.
const openingBoundFolders = new WeakSet()
export async function openBoundProjectFolder(project, params, io = {}) {
  const id = project?.project?.metadata?.id
  const root = project?.project?.root
  if (!params || typeof params !== 'object' || Array.isArray(params) ||
      Object.keys(params).length !== 1 || !Object.hasOwn(params, 'projectId') ||
      typeof id !== 'string' || !id.trim() || params.projectId !== id) {
    throw new Error('Invalid project folder request.')
  }
  const platform = io.platform ?? process.platform
  if (platform !== 'darwin' && platform !== 'linux') throw new Error('Folder opening is unavailable on this desktop.')
  if (openingBoundFolders.has(project)) throw new Error('Project folder is already opening.')
  openingBoundFolders.add(project)
  try {
    const { posix } = await import('node:path')
    const fs = io.fs ?? await import('node:fs/promises')
    // Reject links, root aliases and bundles before asking any desktop to open them.
    if (typeof root !== 'string' || !posix.isAbsolute(root) || root === '/' ||
        posix.resolve(root) !== root || /[\x00-\x1f\x7f]/.test(root) ||
        /\.(?:app|bundle|pkg|mpkg|plugin|workflow|scptd|prefpane|kext|appex|xpc|action|service|framework)\s*(?:\/|$)/i.test(root) ||
        await fs.realpath(root) !== root || !(await fs.lstat(root)).isDirectory()) throw new Error()
    const current = await project.refreshIdentity(true)
    if (current?.metadata?.id !== id || current.root !== root ||
        project.project.metadata.id !== id || project.project.root !== root) throw new Error()
    const run = io.run ?? (await import('node:util')).promisify((await import('node:child_process')).execFile)
    const directory = root + '/'
    const options = { shell:false, timeout:10000, maxBuffer:65536 }
    if (platform === 'darwin') {
      await run('/usr/bin/open', ['-a', '/System/Library/CoreServices/Finder.app', '--', directory], options)
    } else {
      await run('/usr/bin/gio', ['open', '--', directory], options)
    }
    return { opened:true }
  } catch {
    // Do not expose OS errors, command lines, native paths or project metadata.
    throw new Error('Could not open the bound project folder.')
  } finally {
    openingBoundFolders.delete(project)
  }
}
