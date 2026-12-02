/** Native SDK assembly and the registered Producer entry; no model or publication. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import { createScope } from '@deepseek-ai/dsh-scope'
import { Repository, Signature } from 'yugoo-design-git-native'
import DesignService from '../src/design-service.ts'
import { apply, producerPrompt, producerSystemPrompt } from '../src/dsh-design-execution-plugin.ts'
import { runDshProducerAgent } from '../src/dsh-producer-agent.ts'
import { executeNativeGit } from '../src/git-native.ts'
import { nativeGitOperation } from '../src/git-native-operation.ts'
import { DESIGN_FILES_UNBORN_REVISION } from '../src/design-files.ts'

const stopped = new Error('fixture: captured native Producer input before a model request')
const method = 'Keep the full domain method.\nPreserve customer quotations and require a reason for returned changes.'
const skill = {
  name: 'sample', version: '1.0', title: { en: 'Sample', zh: '示例' },
  label: { en: 'Sample', zh: '示例' }, description: 'Current project-owned example.',
  content: 'Selected Bundle professional method, including its evidence and repair duties.',
  execution: { mode: 'subagent', handoff: 'none' },
}
const kit = { name: 'project_kit', version: 'custom-1', runMode: 'interactive', mindset: method, skills: [skill], resources: {} }
const evidence = { allowed: [], unavailableOptional: [] }
const count = (text, part) => text.split(part).length - 1
const sectionText = assembly => assembly.sections.map(section => section.text).join('\n')
const snapshot = prompt => JSON.parse(prompt.split('<design_project_snapshot>\n')[1].split('\n</design_project_snapshot>')[0])

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'producer-invocation-context-'))
  const ctx = new Context()
  const scopes = []
  t.after(async () => {
    for (const scope of scopes.reverse()) await scope.dispose()
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(SystemPrompt, { persona: 'Invocation context fixture' })
  await ctx.plugin(Tools)
  ctx.provide('subprocess', {})
  const design = new DesignService(ctx, { stateRoot: join(root, 'state'), projectsRoot: join(root, 'projects'), hostInstanceId: 'producer-context-test' })
  const installed = { ...kit, mindset: 'Unrelated installed library method must not replace project content.' }
  design.kits.set(installed.name, { latestVersion: installed.version, versions: new Map([[installed.version, installed]]) })
  const events = []
  const parent = {
    options: {},
    session: { id: 'context-parent', header: { id: 'context-parent', cwd: root }, requestHeader: () => ({}), snapshotEvents: () => [...events] },
  }
  let scopeContext
  const scoped = agent => {
    const scope = createScope(scopeContext, agent)
    scopes.push(scope)
    agent.ctx = scope.ctx
    return scope
  }
  design.kitForAgent = agent => agent === parent ? kit : undefined
  const assemble = agent => agent.ctx.systemPrompt.assemble({ scope: agent, agent })
  let capture, beforeCapture
  const agents = {
    get: id => id === parent.session.id ? parent : undefined,
    async create(request) {
      let pending
      const child = {
        options: request.agentOptions,
        session: { id: request.sessionId, header: { id: request.sessionId, ...request.meta }, snapshotEvents: () => [], append() {} },
        followup(message) {
          pending = (async () => {
            await beforeCapture?.(child, message)
            capture = { child, prompt: message.content[0].text, assembly: await assemble(child) }
            throw stopped
          })()
        },
        whenIdle: () => pending,
        cancel() {},
      }
      const scope = scoped(child)
      await request.setup(child.ctx, child)
      return { agent: child, dispose: () => scope.dispose() }
    },
  }
  ctx.provide('agents', agents)
  await ctx.plugin({ inject: ['tools', 'systemPrompt', 'agents'], apply(inner) { scopeContext = inner } })
  scoped(parent)
  return { root, ctx, design, parent, events, assemble, scoped, agents, capture: () => capture,
    beforeCapture(callback) { beforeCapture = callback } }
}

test('native Producer assembly has the complete project Mindset once without main entry instructions leaking across scopes', async t => {
  const f = await fixture(t)
  const otherMain = { session: { id: 'unselected-main', header: {} } }
  f.scoped(otherMain)
  const mainBefore = sectionText(await f.assemble(f.parent))
  const unselectedBefore = sectionText(await f.assemble(otherMain))
  assert.match(mainBefore, /<active_design_mindset name="project_kit" version="custom-1" run_mode="interactive">/)
  assert.equal(count(mainBefore, method), 1)
  assert.match(unselectedBefore, /available_design_mindsets/)
  assert.match(unselectedBefore, /select_design_mindset/)
  const prompt = producerSystemPrompt(skill, evidence, f.root, false, {}, f.root, kit)
  await assert.rejects(runDshProducerAgent({
    mode: 'engage', parent: f.parent, label: 'Context fixture', designFilesRoot: f.root,
    workspace: {}, resources: {}, activity: { async observeTool() {} },
    allowedInheritedTools: [], systemPrompt: prompt, prompt: 'Continue only the selected Bundle.',
    handoff: 'none', signal: new AbortController().signal,
  }), error => error === stopped)
  const actual = sectionText(f.capture().assembly)
  assert.match(actual, /<active_design_mindset name="project_kit" version="custom-1" run_mode="interactive">/)
  assert.equal(count(actual, method), 1, 'project-owned professional Mindset survives exactly once')
  assert.equal(count(actual, skill.content), 1, 'complete selected Skill Body survives')
  assert.doesNotMatch(actual, /Unrelated installed library method|available_design_mindsets|select_design_mindset/)
  for (const name of ['design:progression', 'design:clarity-rubric']) {
    assert.equal(f.capture().assembly.sections.find(section => section.name === name)?.text ?? '', '', `${name} stays with the main role`)
  }
  assert.equal(sectionText(await f.assemble(f.parent)), mainBefore, 'Producer disposal preserves the selected main context')
  assert.equal(sectionText(await f.assemble(otherMain)), unselectedBefore, 'Producer override does not suppress another main entry')
  const inline = producerSystemPrompt({ ...skill, execution: { ...skill.execution, mode: 'main' } }, evidence, f.root, false, {}, f.root, kit)
  assert.equal(count(mainBefore + inline, method), 1, 'inline execution does not duplicate the main Mindset')
})

test('the registered controller passes its captured Git snapshot to a Producer and that snapshot works in the inherited native tool', async t => {
  const f = await fixture(t)
  const repo = Repository.init(f.root)
  const tree = repo.treebuilder(), signature = new Signature('Context fixture', 'fixture@invalid', new Date(1700000000000))
  tree.insert('facts.txt', repo.blob(Buffer.from('Saved Style and Functions facts.\n')), 0o100644)
  const checkpoint = repo.commit('HEAD', signature, signature, 'Published predecessor\n', repo.findTree(tree.write()), [])
  repo.free()
  const project = { projectId: '5a6c7c2f-19d8-4329-9ce6-805a4820c7e9', root: f.root, designFilesRoot: f.root, kit: { name: kit.name, version: kit.version } }
  const gitReceiver = {
    selectedProjectIdentityForAgent: async agent => agent === f.parent ? project : undefined,
    selectionForAgent: () => ({ projectId: project.projectId, revision: 1 }),
    assertProjectSelection(agent, id, revision) {
      assert.equal(agent, f.parent); assert.equal(id, project.projectId); assert.equal(revision, 1)
    },
    spawnAdapter: () => Object.assign(async () => assert.fail('No system Git in this read'), {
      native: request => executeNativeGit(request.cwd, nativeGitOperation(request.operation), request.signal),
    }),
    projects: { require: async () => project, status: async () => ({ lastCheckpoint: checkpoint, porcelain: '' }) },
  }
  f.design.queryDesignGit = (agent, args, signal) => DesignService.prototype.queryDesignGit.call(gitReceiver, agent, args, signal)
  const audits = []
  const store = {
    head: async () => checkpoint, listPathsAt: async () => [], readPublished: async () => undefined,
    auditInvocation: async (skill, audit) => { audits.push({ skill, audit }); return { commit: checkpoint } },
  }
  Object.assign(f.design, {
    requireKitForAgent: () => kit, projectForAgent: async () => project,
    designFilesForProject: async () => store,
    withProjectMutationFor: async (_agent, _project, operation) => operation(),
    readDesignJournal: async () => ({ records: [], snapshot: { advisories: [] } }),
    runtimeDriverFor: () => ({ producer: { producerTools: [], ownsPath: () => true } }),
    recordExecutionAttempt() {},
    renderDesignState: () => 'Saved Functions and Style remain current; only Data work remains.',
  })
  apply(f.ctx, { maxArtifactInputFiles: 10, maxArtifactInputPathBytes: 1024, maxArtifactInputFileBytes: 1024, maxArtifactInputTotalBytes: 10240 })
  const human = 'If Style is unfinished restore it once; after it succeeds continue Data. Preserve Functions.'
  const brief = `Style is already published at ${checkpoint}; only define Data now.`
  f.events.push({ type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { turn: 1, source: { kind: 'user' }, content: [{ type: 'text', text: human }] } })
  // Read and exercise the inherited tool while the child scope is alive.
  let gitResult
  f.beforeCapture(async (child, message) => {
    const pins = snapshot(message.content[0].text)
    gitResult = await child.ctx.tools.execute({ agent: child, name: 'design_git_read', callId: 'read-captured-snapshot', arguments: { action: 'list', ...pins }, signal: new AbortController().signal })
  })
  const result = await f.ctx.tools.get('run_design_skill', f.parent).execute({ name: skill.name, brief }, {
    agent: f.parent, rootCallId: 'context-call', signal: new AbortController().signal, concludeTurn() {},
  })
  assert.ok(f.capture(), JSON.stringify(result))
  assert.equal(audits.length, 1)
  assert.equal(audits[0].skill, skill.name)
  assert.equal(audits[0].audit.outcome, 'failed')
  assert.ok(audits[0].audit.diagnostics.some(message => message.includes(stopped.message)), 'the actual Producer error crosses the audit port')
  assert.deepEqual(snapshot(f.capture().prompt), { project: project.projectId, checkpoint })
  assert.equal(gitResult.isError, false, JSON.stringify(gitResult))
  assert.ok(JSON.stringify(gitResult).includes('facts.txt'), 'real repository contents were read with the supplied pins')
  assert.deepEqual(JSON.parse(f.capture().prompt.split('<current_user_request>\n')[1].split('\n</current_user_request>')[0]), [human])
  assert.ok(f.capture().prompt.includes(brief), 'caller predecessor receipt and remaining task stay intact')
  assert.match(f.capture().prompt, /edit only the current Bundle/)
})

test('engage and fresh resume retain exact snapshot context and an unborn project never advertises a fake commit', () => {
  const pin = { projectId: 'project-id', stateRevision: 'a'.repeat(40) }
  for (const mode of ['engage', 'resume']) {
    const actual = producerPrompt(mode, skill, { brief: 'Caller plan', currentUserInput: ['Current request'] }, pin)
    assert.deepEqual(snapshot(actual), { project: pin.projectId, checkpoint: pin.stateRevision })
    const unborn = producerPrompt(mode, skill, undefined, { ...pin, stateRevision: DESIGN_FILES_UNBORN_REVISION })
    assert.deepEqual(snapshot(unborn), { project: pin.projectId })
    assert.doesNotMatch(unborn, /"checkpoint"\s*:\s*"(?:unborn|HEAD)"/)
    assert.match(unborn, /no committed snapshot|no committed.*exists/i)
    if (mode === 'resume') assert.doesNotMatch(actual, /current_user_request|caller_task_plan|Current request|Caller plan/)
  }
})
