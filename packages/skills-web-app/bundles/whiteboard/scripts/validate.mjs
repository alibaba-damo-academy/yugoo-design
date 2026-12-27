import { readFile, realpath } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { resolve, relative, isAbsolute } from 'node:path'
import { validateIndex, validateScene } from './scene.mjs'
import { inspectTextGeometry } from './text-geometry.mjs'

const indexPath = 'whiteboard/whiteboard.json'
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
class InputError extends Error {
  constructor(message, details = {}) { super(message); this.details = details }
}

function stdinFiles() {
  if (process.stdin.isTTY) throw new InputError('Usage: node validate.mjs DESIGN_FILES_ROOT (or structured file input on stdin)')
  const raw = readFileSync(0, 'utf8')
  const boundary = raw.indexOf('\n')
  let context
  try { context = JSON.parse(raw.slice(0, boundary)) } catch {}
  if (boundary < 0 || !object(context) || !object(context.script_io)) {
    throw new InputError('Use input_file whiteboard/whiteboard.json with input_context and input_files for its scene files')
  }
  if (context.script_io.input_file !== indexPath || context.script_io.output_file != null) {
    throw new InputError('Validation requires input_file whiteboard/whiteboard.json and no output_file')
  }
  const files = context.input_files ?? {}
  if (!object(files)) throw new InputError('input_files must contain the current scene files and their image attachments')
  return {
    fileInput: true,
    read: async path => {
      if (path === indexPath) return raw.slice(boundary + 1)
      if (!Object.hasOwn(files, path) || typeof files[path] !== 'string') {
        throw new InputError(`Missing authoritative input_files text: ${path}`)
      }
      return files[path]
    },
    readAttachment: async path => {
      const file = files[path]
      if (!object(file) || file.encoding !== 'base64' || typeof file.content !== 'string') return undefined
      const bytes = Buffer.from(file.content, 'base64')
      return bytes.toString('base64') === file.content ? bytes : undefined
    },
  }
}

async function directoryFiles() {
  if (process.argv.length !== 3) throw new Error('Usage: node validate.mjs DESIGN_FILES_ROOT (or structured file input on stdin)')
  const root = await realpath(resolve(process.argv[2]))
  return { fileInput: false, read: async path => {
    const full = await realpath(resolve(root, path))
    const rel = relative(root, full)
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Artifact escapes Design Files')
    return readFile(full)
  } }
}

try {
  const { read, readAttachment = read, fileInput } = process.argv.length === 2 ? stdinFiles() : await directoryFiles()
  const state = validateIndex(JSON.parse(await read(indexPath)))
  const geometryWarnings = []
  const attachments = new Set()
  for (const id of state.board_order) {
    const scene = validateScene(JSON.parse(await read(state.boards[id].artifact_file)))
    for (const file of Object.values(scene.files)) attachments.add(file.path)
    geometryWarnings.push(...inspectTextGeometry(scene).map(warning => ({ boardId: id, ...warning })))
  }
  const unverifiedAttachments = []
  for (const path of attachments) {
    const bytes = await readAttachment(path)
    if (bytes === undefined) unverifiedAttachments.push(path)
    else if (bytes.length === 0) throw new Error(`Empty image: ${path}`)
  }
  if (fileInput && unverifiedAttachments.length !== 0) {
    throw new InputError('Missing authoritative binary attachments in input_files', {
      sceneStructureValid: true, boards: state.board_order.length,
      unverifiedAttachments,
      ...(geometryWarnings.length ? { geometryWarnings } : {}),
    })
  }
  console.log(JSON.stringify({ valid: true, boards: state.board_order.length,
    ...(geometryWarnings.length ? { geometryWarnings } : {}) }))
} catch (error) {
  console.log(JSON.stringify({ valid: false, ...(error instanceof InputError ? { kind: 'input_error', ...error.details } : {}), error: error.message }))
  process.exitCode = error instanceof InputError ? 2 : 1
}
