import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { questionSchemaYaml as schemaYaml, questionState as state } from './fixtures/declarative-question.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { register } = await import('tsx/esm/api')
register()
const { DesignPanelRemote } = await import('../src/panel-remote.ts')
const { AutoPanelJobs } = await import('../src/auto-panel-jobs.ts')
const { AutoPanelReconcileFence } = await import('../src/auto-panel-reconcile-fence.ts')
const { readAutoPanelCache } = await import('../src/auto-panel-cache.ts')
const { parseSchemaYaml } = await import('../src/schema.ts')
const { basicGenericManifest } = await import('../src/auto-panel-generation.ts')

const components = [{ id: 'root', component: 'DesignPanel', manifest: basicGenericManifest({ schema: parseSchemaYaml(schemaYaml), state }) }]

async function reconcile({ onGenerate, onRead } = {}) {
  const stateRoot = await mkdtemp(join(tmpdir(), 'auto-panel-remote-'))
  const remote = Object.create(DesignPanelRemote.prototype)
  remote.autoPanelJobs = new AutoPanelJobs()
  remote.autoPanelReconcileFence = new AutoPanelReconcileFence()
  try {
    const project = { projectId: 'test-project', root: stateRoot, stateRoot }
    const skill = { name: 'questions_fixture', version: '0.1', metadata: { skillManifest: { presentation: { mode: 'auto' } }, schemaYaml } }
    const kit = { name: 'test_catalog', version: '0.1', skills: [skill] }
    const workspace = { projectId: project.projectId, projectPath: project.root, worktreeRevision: 'worktree:r1',
      access: { mode: 'writable', kit: { name: kit.name, version: kit.version } }, design: { questions_fixture: { state } } }
    const counts = { extraKitReads: 0, workspaceReads: 0, modelCalls: 0 }
    let revision = 1, sequence = 0
    const event = kind => remote.autoPanelReconcileFence.event(agent.id, ++sequence, kind)
    const rebind = () => { revision++; event('selection-changed') }
    const processEvent = async kind => {
      const owner = event(kind)
      await remote.reconcileAutoPanels(agent, sequence, owner)
    }
    const agent = { id: 'agent-a', options: { provider: 'mock', model: 'mock-model' }, session: { id: 'agent-a', requestHeader: () => undefined },
      ctx: { llm: { async *stream() {
        counts.modelCalls++
        const data = (await onGenerate?.(counts.modelCalls, rebind, processEvent)) ?? components
        yield { type: 'text-delta', index: 0, text: JSON.stringify(data) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } } },
    }
    remote.design = {
      selectedProjectForAgent: async () => { counts.extraKitReads++; return project },
      selectedProjectBindingForAgent: async () => ({ project, revision }),
      assertProjectSelection: (_agent, id, expected) => {
        assert.equal(id, project.projectId)
        if (expected !== undefined) assert.equal(expected, revision)
      },
      requireKitForAgent: () => kit,
    }
    remote.readWorkspace = async () => {
      counts.workspaceReads++
      return onRead?.(counts.workspaceReads, workspace, rebind) ?? workspace
    }
    await processEvent('workspace-restored')
    const status = () => remote.autoPanelJobs.status('test-project:questions_fixture')?.phase
    for (let i = 0; i < 100 && ['running', 'queued'].includes(status()); i++) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const cached = await readAutoPanelCache(stateRoot, { kit: kit.name, kitVersion: kit.version, bundle: skill.name, bundleVersion: skill.version,
      schema: parseSchemaYaml(schemaYaml), state })
    return { ...counts, phase: status(), cache: cached.status }
  } finally {
    remote.autoPanelJobs.dispose()
    remote.autoPanelReconcileFence.dispose()
    await rm(stateRoot, { recursive: true, force: true })
  }
}

test('DSH Remote reconciles an auto Panel with one Kit preparation per workspace read', async () => {
  assert.deepEqual(await reconcile(), { modelCalls: 1, workspaceReads: 2, extraKitReads: 0, phase: 'ready', cache: 'ready' })
})

test('knowledge readiness and unchanged design events do not restart a running target', async () => {
  const result = await reconcile({ onGenerate: async (attempt, _rebind, notify) => {
    if (attempt === 1) {
      await notify('workspace-restored')
      await notify('design-changed')
    }
    return components
  } })
  assert.deepEqual(result, { modelCalls: 1, workspaceReads: 4, extraKitReads: 0, phase: 'ready', cache: 'ready' })
})

test('publication rejects another project even when all Panel inputs match', async () => {
  for (const changed of [{ projectId: 'other' }, { projectPath: '/elsewhere' }]) {
    const result = await reconcile({ onRead: (n, workspace) => n === 2 ? { ...workspace, ...changed } : workspace })
    assert.equal(result.cache, 'missing')
    assert.equal(result.phase, 'failed')
    assert.equal(result.modelCalls, 1)
  }
})

test('a closed and reopened binding cannot publish old work or start a repair', async () => {
  const interrupted = await reconcile({ onGenerate: (attempt, rebind) => {
    if (attempt === 1) { rebind(); return {} }
  } })
  assert.equal(interrupted.modelCalls, 1)
  assert.equal(interrupted.cache, 'missing')
  const stale = await reconcile({ onRead: (n, workspace, rebind) => {
    if (n === 2) rebind()
    return workspace
  } })
  assert.equal(stale.cache, 'missing')
  const repaired = await reconcile({ onGenerate: attempt => attempt === 1 ? {} : components })
  assert.equal(repaired.modelCalls, 2)
  assert.equal(repaired.cache, 'ready')
})
