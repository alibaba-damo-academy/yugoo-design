import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DesignProjectManager } from '../../core/lib/index.js'
import { startCompanion } from '../src/server.mjs'
import { parse, stringify } from 'yaml'
import { staticFixture } from './static-fixture.mjs'
export const threadId = '00000000-0000-4000-8000-000000000001'
const sourceKitRoot = fileURLToPath(new URL('../../skills-web-app/', import.meta.url))

// The built stdio server and relocated plugin expose the same public MCP tools.
// Keep this list independent of registration so added and missing tools both fail.
export const expectedMcpTools = [
  'design_command', 'design_status', 'design_main_context', 'report_design_clarity',
  'design_git_read', 'design_revisit', 'design_experience', 'design_studio_customize',
  'design_list_panel_components', 'design_list_bundles', 'design_prepare_bundle',
  'design_submit_trial_input', 'design_prepare_auto_panel', 'design_submit_auto_panel',
  'design_knowledge_context', 'design_knowledge_status', 'design_refresh_knowledge',
  'design_query_knowledge', 'design_begin_main_bundle', 'design_finish_main_bundle',
  'design_register_run', 'design_focus_artifact', 'design_finish_run',
  'design_read_review_policy', 'design_update_review_policy', 'design_recheck_reviews',
  'design_prepare_review', 'design_prepare_reviews', 'design_read_review',
  'design_bind_review', 'design_bind_reviews', 'design_submit_review',
  'design_read_review_action', 'design_select_review_action', 'design_claim_action', 'design_settle_action',
].sort()

// Keep the source Kit's explicit mounts and actual Bundle files in task-owned
// editable paths. A focused project test can mount only its relevant Bundles.
export async function copyFixtureKit(root, bundleNames) {
  const kitRoot = join(root, 'kit')
  await mkdir(kitRoot)
  await cp(join(sourceKitRoot, 'kits/web_app/mindset.md'), join(kitRoot, 'mindset.md'))
  const manifestPath = join(sourceKitRoot, 'kits/web_app/kit.yaml')
  if (bundleNames) {
    const manifest = parse(await readFile(manifestPath, 'utf8'))
    const mounts = manifest.mounts.filter(mount => bundleNames.includes(mount.name))
    await writeFile(join(kitRoot, 'kit.yaml'), stringify({ ...manifest, mounts }))
    for (const mount of mounts) await cp(join(sourceKitRoot, 'bundles', mount.name), join(kitRoot, 'skills', mount.name), { recursive: true })
  } else {
    await cp(manifestPath, join(kitRoot, 'kit.yaml'))
    await cp(join(sourceKitRoot, 'bundles'), join(kitRoot, 'skills'), { recursive: true })
  }
  await writeFile(join(kitRoot, 'package.json'), JSON.stringify({ designSystem: { kit: {
    root: '.', mindset: 'mindset.md', manifest: 'kit.yaml', bundles: 'skills',
  } } }))
  return kitRoot
}

export async function fixture({ withTranscript = false, smartQuestionsMode = 'subagent', researchMode = 'subagent', serverOptions = {}, focusedKit = false } = {}) {
  // We own this new tree: supply physical roots to strict source/storage ports
  // even when the OS spells its temporary parent through a directory alias.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'design-companion-test-')))
  // Producer tests choose their topology explicitly, independently of the
  // shipped Smart Questions default. Never rewrite the shared source Kit.
  const kitRoot = await copyFixtureKit(root, focusedKit ? ['smart_questions', 'research'] : undefined)
  await writeFile(join(kitRoot, 'relations.yaml'), `schema_version: 1
relations:
  - type: web_app:corroborates
    meaning: supports
    direction: forward
    label: { zh: 佐证, en: Corroborates }
    description: { zh: A 的证据佐证 B, en: Evidence from A corroborates B }
`)
  const manifest = join(kitRoot, 'skills/smart_questions/skill.yaml')
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('  mode: main\n', `  mode: ${smartQuestionsMode}\n`))
  const researchManifest = join(kitRoot, 'skills/research/skill.yaml')
  await writeFile(researchManifest, (await readFile(researchManifest, 'utf8')).replace('  mode: main\n', `  mode: ${researchMode}\n`))
  const projectRoot = join(root, 'project')
  const kitVersion = parse((await readFile(join(kitRoot, 'mindset.md'), 'utf8')).split('---')[1]).version
  await new DesignProjectManager().create({ root: projectRoot, name: 'Companion fixture', knowledge: { provider: 'ladybug-wasm' }, kit: { name: 'web_app', version: String(kitVersion) } })
  const messages = []
  let rejectMessage = false
  const transcriptPath = withTranscript ? join(root, serverOptions.host === 'qwenwork' ? `${threadId}.jsonl` : 'native.jsonl') : undefined
  if (transcriptPath) await writeFile(transcriptPath, JSON.stringify(serverOptions.host === 'workbuddy'
    ? { type: 'message', id: 'before-design', role: 'user', sessionId: threadId, cwd: projectRoot,
      content: [{ type: 'input_text', text: 'Earlier native WorkBuddy history' }], timestamp: Date.now() }
    : serverOptions.host === 'qwenwork'
    ? { type: 'user', uuid: 'before-design', parentUuid: null, sessionId: threadId, cwd: projectRoot,
      message: { content: 'Earlier native QwenWork history' }, timestamp: new Date().toISOString() }
    : { type: 'session_meta', payload: { id: threadId, cwd: projectRoot } }) + '\n')
  const options = { ...await staticFixture(root), threadId, projectRoot, nativeCwd: projectRoot, kitRoot, transcriptPath, stateRoot: join(root, 'journal'),
    knowledgeAutoRefresh: false,
    knowledgeRuntime: async () => { throw new Error('Knowledge runtime disabled in non-KAG fixture') },
    embedding: { provider: 'disabled' }, connection: { ...(serverOptions.host === 'workbuddy' ? { host: 'workbuddy' } : {}), threadId, async send(text) {
    // This fixture rejects before appending/sending anything; unlike a lost
    // native receipt it can prove that explicit recovery will not duplicate.
    if (rejectMessage) throw Object.assign(new Error(typeof rejectMessage === 'string' ? rejectMessage : 'test transport disconnected'), { notSubmitted: true })
    messages.push(text)
    return { accepted: true, threadId }
  } } }
  const server = await startCompanion({...options,...serverOptions})
  return { root, options, server, messages, failNotification: value => { rejectMessage = value }, async close() {
    await server.close()
    await rm(root, { recursive: true, force: true })
  } }
}
