/** Native SDK assembly and the registered Producer entry; no model or publication. */
import test from 'node:test'
import { installNativeTools } from './dsh-asar-test-loader.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt, { renderContextSections } from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import { createScope } from '@deepseek-ai/dsh-scope'
import { Repository, Signature } from 'yugoo-design-git-native'
import DesignService from '../src/design-service.ts'
import { apply, producerPrompt, producerSystemPrompt } from '../src/dsh-design-execution-plugin.ts'
import { runDshProducerAgent } from '../src/dsh-producer-agent.ts'
import { executeNativeGit } from '../src/git-native.ts'
import { nativeGitOperation } from '../src/git-native-operation.ts'
import { DESIGN_FILES_UNBORN_REVISION } from '../src/design-files.ts'
import { registerDshProducerDesignTools } from '../src/dsh-producer-design-tools.ts'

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
  await installNativeTools(ctx)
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
  assert.match(prompt, /When prompt is optional, omit it to give the Worker the original task/)
  assert.doesNotMatch(prompt, /artifact_file, and a complete prompt/)
  assert.match(prompt, /The Worker inspects the original and chooses the edits/)
  assert.doesNotMatch(prompt, /Read existing state and artifacts before deciding/)
  const readEarlierContext = () => JSON.stringify(['Only the assigned decision.'])
  f.beforeCapture(async child => {
    const tool = child.ctx.tools.get('read_design_context', child)
    const page = await tool.execute({}, { signal: new AbortController().signal })
    assert.equal(JSON.parse(page.content).content, readEarlierContext())
    assert.ok(!f.parent.ctx.tools.get('read_design_context', f.parent))
  })
  await assert.rejects(runDshProducerAgent({
    mode: 'engage', parent: f.parent, label: 'Context fixture', designFilesRoot: f.root,
    workspace: {}, resources: { readEarlierContext }, activity: { async observeTool() {} },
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

test('an explicitly assigned Worker settles before the first Producer model step without replacing its method', async t => {
  const f = await fixture(t), order = []
  const receipt = { artifact_kind: 'prototype', artifact_id: 'P1', artifact_file: 'sample/P1.html', status: 'completed',
    artifact: { path: 'sample/P1.html', sha256: 'a'.repeat(64), bytes: 42, attempt: 'worker-attempt' } }
  f.beforeCapture(async (_child, message) => {
    order.push('producer-first-step')
    assert.ok(message.content[0].text.includes(JSON.stringify(receipt)))
  })
  await assert.rejects(runDshProducerAgent({
    mode: 'engage', parent: f.parent, label: 'Explicit Worker fixture', designFilesRoot: f.root,
    workspace: {}, resources: {}, activity: { async observeTool() {} }, allowedInheritedTools: [],
    systemPrompt: producerSystemPrompt(skill, evidence, f.root, false, {}, f.root, kit),
    prompt: 'Original human request plus caller plan.', handoff: 'none', signal: new AbortController().signal,
    delegation: {
      install() {}, settlementDiagnostics: () => [],
      async startAssigned(producer) {
        assert.equal(f.capture(), undefined, 'no Producer request precedes its assigned Worker')
        assert.ok(producer.ctx.tools.get('read_design_file', producer), 'normal executor tools are already installed')
        order.push('worker-settled')
        return receipt
      },
    },
  }), error => error === stopped)
  assert.deepEqual(order, ['worker-settled', 'producer-first-step'])
  assert.ok(f.capture().prompt.startsWith('Original human request plus caller plan.'))
  assert.equal(count(sectionText(f.capture().assembly), skill.content), 1)
  assert.equal(count(sectionText(f.capture().assembly), method), 1)
})

test('cancelling the initial Worker cannot start a later Producer model request', async t => {
  const f = await fixture(t), controller = new AbortController()
  await assert.rejects(runDshProducerAgent({
    mode: 'engage', parent: f.parent, label: 'Cancelled assigned Worker', designFilesRoot: f.root,
    workspace: {}, resources: {}, activity: { async observeTool() {} }, allowedInheritedTools: [],
    systemPrompt: producerSystemPrompt(skill, evidence), prompt: 'Preserve the requested task.',
    handoff: 'none', signal: controller.signal,
    delegation: { install() {}, settlementDiagnostics: () => [], async startAssigned() { controller.abort(); controller.signal.throwIfAborted() } },
  }), /abort/i)
  assert.equal(f.capture(), undefined)
})

for (const reconstruct of [false, true]) test(`explicit Worker and file scope survive native Producer assembly (${reconstruct ? 'reconstruction' : 'forward'})`, async t => {
  const f = await fixture(t)
  const user = '请把 PG-003.html 交给一个文件 Worker 修改，再由负责人校验保存。只改这一个 HTML，保留已有内容和其他文件。'
  const currentSkill = { ...skill, metadata: { schemaYaml: 'type: object\n', validationYaml: 'skill: sample\nrules: []\n' } }
  const resources = { 'sample/reference/artifact-contract.md': 'Existing shared file and validation contract.' }
  const systemPrompt = producerSystemPrompt(currentSkill, evidence, f.root, reconstruct, resources, f.root, kit)
  const prompt = producerPrompt('engage', currentSkill, {
    currentUserInput: [user], brief: 'Revise PG-003.html only.', ...(reconstruct ? { reconstruct: true, reconstructionSourceRoot: f.root } : {}),
  }, { projectId: 'project-id', stateRevision: 'a'.repeat(40) })
  await assert.rejects(runDshProducerAgent({
    mode: 'engage', parent: f.parent, label: 'Explicit Worker scope fixture', designFilesRoot: f.root,
    workspace: {}, resources, activity: { async observeTool() {} }, allowedInheritedTools: [],
    systemPrompt, prompt, handoff: 'none', signal: new AbortController().signal,
  }), error => error === stopped)
  const actual = sectionText(f.capture().assembly)
  assert.ok(f.capture().prompt.includes(JSON.stringify([user])), 'the original instruction survives an incomplete caller brief')
  assert.match(actual, /Honor the user's explicit delegation and file scope/)
  assert.match(actual, /requested Worker.*design_delegate before serial focus/)
  assert.match(actual, /report.*main conversation.*instead of silently changing the requested execution/)
  assert.match(actual, /scoped revision.*preserve other files and existing content/)
  assert.match(actual, /For failed, cancelled, or not-started items, take over each artifact/)
  assert.doesNotMatch(actual, /Optional nested workers are acceleration only|must be able to finish without delegation/)
  assert.equal(count(actual, method), 1, 'the complete professional Kit method remains')
  if (reconstruct) assert.match(actual, /reference\/artifact-contract\.md/)
  else assert.equal(count(actual, skill.content), 1, 'the full selected domain method remains')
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
    head: async () => checkpoint, listPathsAt: async () => [], readPublishedSnapshot: async () => ({ checkpoint }),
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
    assert.match(child.ctx.tools.get('edit', child).description, /Bound Bundle "sample": canonical state "sample\/sample\.json"; only its declared owned artifacts in "sample\/"/)
    const pins = snapshot(message.content[0].text)
    gitResult = await child.ctx.tools.execute({ agent: child, name: 'design_git_read', callId: 'read-captured-snapshot', arguments: { action: 'list', ...pins }, signal: new AbortController().signal })
  })
  const result = await f.ctx.tools.get('run_design_skill', f.parent).execute({ name: skill.name, missing_context: brief }, {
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
  assert.match(f.capture().prompt, /<\/project_design_context>\nCurrent human text[\s\S]*?<\/current_user_request>\n<caller_task_plan>/)
  assert.match(f.capture().prompt, /<\/caller_task_plan>\nUser instructions and explicit limits override the caller plan[\s\S]*?only within sample\//)
  assert.match(f.capture().prompt, /edit only the current Bundle/)
  assert.match(f.capture().prompt, /caller tracks the whole request/)
  assert.doesNotMatch(f.capture().prompt, /Preserve the full requested outcomes/)
})

test('an admitted new Bundle supersedes a must-edit wait at the real controller start, while an invalid name does not', async t => {
  const f = await fixture(t), project = { projectId: '5a6c7c2f-19d8-4329-9ce6-805a4820c7e9', root: f.root,
    designFilesRoot: f.root, kit: { name: kit.name, version: kit.version } }
  Object.assign(f.design, {
    selectionForAgent: () => ({ projectId: project.projectId, revision: 1 }),
    requireKitForAgent: () => kit, projectForAgent: async () => project,
    designFilesForProject: async () => ({ head: async () => 'a'.repeat(40), listPathsAt: async () => [],
      readPublishedSnapshot: async () => ({ checkpoint: 'a'.repeat(40) }), auditInvocation: async () => ({ commit: 'a'.repeat(40) }) }),
    withProjectMutationFor: async (_agent, _project, operation) => operation(),
    readDesignJournal: async () => ({ records: [], snapshot: { advisories: [] } }),
    runtimeDriverFor: () => ({ producer: { producerTools: [], ownsPath: () => true } }),
    recordExecutionAttempt() {}, renderDesignState: () => 'The user chose another task.',
    consumeExecutionHandoff() { assert.fail('starting new work cannot consume the older handoff') },
  })
  f.design.observeForegroundExecution(f.parent, 0, 'old-questions')({ kind: 'await_user', gate: {
    kind: 'must_edit', invocationId: 'old-questions', pin: { invocationId: 'old-questions',
      projectId: project.projectId, kitName: kit.name, kitVersion: kit.version, skillName: 'questions',
      bundleVersion: '1.0', stateRevision: 'a'.repeat(40) },
  } })
  f.events.push({ type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { turn: 1, source: { kind: 'user' }, content: [{ type: 'text', text: 'Leave the old questions pending and do Sample now.' }] } })
  assert.equal(f.design.foregroundAwaitingInput(f.parent), true)
  apply(f.ctx, { maxArtifactInputFiles: 10, maxArtifactInputPathBytes: 1024, maxArtifactInputFileBytes: 1024, maxArtifactInputTotalBytes: 10240 })
  const invoke = (name, rootCallId) => f.ctx.tools.get('run_design_skill', f.parent).execute({ name, brief: 'Do the requested new task.' }, {
    agent: f.parent, rootCallId, signal: new AbortController().signal, concludeTurn() {},
  })
  await invoke('unknown', 'invalid-new-task')
  assert.equal(f.design.foregroundAwaitingInput(f.parent), true)
  let reachedProducer = false
  f.beforeCapture(() => {
    reachedProducer = true
    assert.equal(f.design.foregroundAwaitingInput(f.parent), false, 'real admitted execution replaced only the old observation')
  })
  const result = await invoke(skill.name, 'valid-new-task')
  assert.equal(reachedProducer, true, 'the registered controller reached native child preparation without a model: ' + JSON.stringify(result))
  assert.equal(f.design.foregroundAwaitingInput(f.parent), false, 'pre-model fixture failure cannot resurrect the old observation')
})

test('an existing Worker reference satisfies integration on engage and resume without authorizing extra edits', () => {
  for (const mode of ['engage', 'resume']) {
    const actual = producerPrompt(mode, skill, { brief: 'Revise only the existing artifact.' })
    assert.match(actual, /existing exact reference with unchanged bindings already integrates/)
    assert.match(actual, /artifact-only edits, leave canonical JSON and other files unchanged/)
    assert.match(actual, /repair references only within authorized scope.*rejects unreferenced receipt paths/)
    assert.doesNotMatch(actual, /integrate each successful receipt path into canonical/)
  }
})

test('engage and fresh resume retain exact snapshot context and an unborn project never advertises a fake commit', () => {
  const pin = { projectId: 'project-id', stateRevision: 'a'.repeat(40) }
  for (const mode of ['engage', 'resume']) {
    const actual = producerPrompt(mode, skill, { brief: 'Caller plan', currentUserInput: ['Current request'] }, pin)
    assert.match(actual, /design_publish directly.*validates before saving/)
    assert.match(actual, /invalid.*repair.*retry/)
    assert.match(actual, /required checks/)
    assert.deepEqual(snapshot(actual), { project: pin.projectId, checkpoint: pin.stateRevision })
    const unborn = producerPrompt(mode, skill, undefined, { ...pin, stateRevision: DESIGN_FILES_UNBORN_REVISION })
    assert.deepEqual(snapshot(unborn), { project: pin.projectId })
    assert.doesNotMatch(unborn, /"checkpoint"\s*:\s*"(?:unborn|HEAD)"/)
    assert.match(unborn, /no committed snapshot|no committed.*exists/i)
    if (mode === 'resume') assert.doesNotMatch(actual, /current_user_request|caller_task_plan|Current request|Caller plan/)
  }
})

test('inline resume starts with the accepted working copy, without replaying the earlier assignment', () => {
  const main = { ...skill, execution: { mode: 'main', handoff: 'user_continue' } }
  const currentDesignState = '{"limits":["revised in the panel"]}'
  const pin = { projectId: 'project-id', stateRevision: 'b'.repeat(40) }
  const resume = producerPrompt('resume', main, {
    currentDesignState, userContext: 'old context', currentUserInput: ['old request'], brief: 'old plan',
  }, pin)
  assert.equal(resume.split(currentDesignState).length, 2)
  assert.ok(resume.includes('<current_bundle_state>\n' + currentDesignState + '\n</current_bundle_state>'))
  assert.ok(resume.includes(pin.stateRevision))
  assert.doesNotMatch(resume, /old context|old request|old plan/)
  assert.doesNotMatch(producerPrompt('resume', main, undefined, pin), /<current_bundle_state>/)
})

test('an isolated Producer reads its working copy without an extra published owner JSON block', () => {
  const child = skill
  const main = { ...skill, execution: { ...skill.execution, mode: 'main' } }
  const input = { currentDesignState: '{"title":"published owner fact"}', userContext: 'Related design facts.',
    currentUserInput: ['User choice.'], brief: 'Edit the requested field.' }
  const pin = { projectId: 'project-id', stateRevision: 'a'.repeat(40) }
  assert.doesNotMatch(producerPrompt('engage', main, {}, pin), /<current_bundle_state>/)
  assert.match(producerSystemPrompt(main, evidence), /initial <current_bundle_state>.*bound working copy.*incomplete.*read_design_file/)
  for (const currentDesignState of [input.currentDesignState, '{}']) {
    const engage = producerPrompt('engage', child, { ...input, currentDesignState }, pin)
    assert.equal(engage.includes('<current_bundle_state>'), false, 'child should read current owner state from its working copy')
    assert.ok(!engage.includes('published owner fact'))
    for (const value of [input.userContext, input.currentUserInput[0], input.brief, pin.stateRevision]) assert.ok(engage.includes(value))
    assert.ok(producerPrompt('engage', main, { ...input, currentDesignState }, pin).includes('<current_bundle_state>\n' + currentDesignState + '\n'))
    const resume = producerPrompt('resume', child, { ...input, currentDesignState }, pin)
    assert.ok(!resume.includes('<current_bundle_state>') && resume.includes(pin.stateRevision))
  }
  assert.ok(producerSystemPrompt(child, evidence).includes('read_design_file({"path":"sample/sample.json"})'))
})

for (const changed of [false, true]) test(`main engagement reuses a visible summary only with matching saved evidence (changed=${changed})`, async t => {
  const f = await fixture(t)
  const main = { ...skill, execution: { mode: 'main', handoff: 'none' } }
  const prior = { ...skill, name: 'inventory', metadata: {
    skillManifest: { presentation: { mode: 'declarative' } },
    rendererManifest: { collections: [{ source: 'items', title: 'Items', fields: ['condition'] }] },
  } }
  const active = { ...kit, skills: [prior, main] }
  const checkpoint = 'd'.repeat(40)
  const project = { projectId: '5a6c7c2f-19d8-4329-9ce6-805a4820c7e9', root: f.root, designFilesRoot: f.root,
    kit: { name: kit.name, version: kit.version } }
  const state = { items: { X: { condition: 'Return reserved seats after cancellation.', actions: ['Release reservation.'] } } }
  Object.assign(f.design, {
    kitForAgent: () => active, requireKitForAgent: () => active, projectForAgent: async () => project,
    designFilesForProject: async () => ({ head: async () => checkpoint, listPathsAt: async () => [],
      readCurrentBytes: async () => Buffer.from('{"draft":"Local working copy"}'),
      readPublishedSnapshot: async () => ({ checkpoint }), auditInvocation: async () => ({ commit: checkpoint }) }),
    withProjectMutationFor: async (_agent, _project, operation) => operation(),
    readDesignJournal: async () => ({ records: [], snapshot: { advisories: [] } }),
    runtimeDriverFor: () => ({ producer: { producerTools: [], ownsPath: () => true } }),
    recordExecutionAttempt() {},
  })
  f.design.setActiveWorkspace(f.parent, { project, checkpoint, binding: { projectId: project.projectId, revision: 1 },
    values: { inventory: { state } }, savedFields: { skill: prior.name, paths: ['/items/X/condition'], checkpoint } })
  apply(f.ctx, { maxArtifactInputFiles: 10, maxArtifactInputPathBytes: 1024, maxArtifactInputFileBytes: 1024, maxArtifactInputTotalBytes: 10240 })
  const section = renderContextSections(await f.assemble(f.parent)).find(s => s.name === 'design:state')
  const base = f.design.renderDesignState(f.parent)
  assert.ok(base.includes(state.items.X.condition) && !base.includes('Release reservation.'))
  assert.ok(section.text.startsWith(base) && section.text.includes('Release reservation.'))
  if (changed) section.text = section.text.replace('Release reservation.', 'Hold reservation.')
  const human = 'Now describe what the customer sees.'
  f.events.push({ seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { turn: 1, source: { kind: 'user' }, content: [{ type: 'text', text: human }] } },
    { seq: 3, type: 'user/message', surfaceOp: 'append', data: { turn: 1, content: [{ type: 'text', text: section.text }],
      source: { kind: 'runtime-context', form: 'snapshot', sections: [section] } } })
  f.parent.session.surface = { nodes: [2, 3] }
  const controller = new AbortController()
  try {
    const result = await f.ctx.tools.get('run_design_skill', f.parent).execute({ name: main.name }, {
      agent: f.parent, rootCallId: 'inline-entry', signal: controller.signal, concludeTurn() {},
    })
    const text = result.summary
    assert.equal(result.kind, 'in_progress', JSON.stringify(result).slice(0, 360))
    assert.ok(text.includes('<design_project_snapshot>') && !text.includes(human), text.slice(0, 270))
    assert.match(text, /original user text and native answers/)
    assert.match(text, /Local working copy/)
    if (changed) {
      assert.ok(text.includes(base) && text.includes('Release reservation.'))
      assert.doesNotMatch(text, /Hold reservation/)
    } else {
      assert.doesNotMatch(text, /<project_design_context>|Return reserved seats|Release reservation/)
    }
  } finally {
    controller.abort()
  }
})

test('inline assignments reuse only the exact ordered user input and matched answers on the active surface', () => {
  const main = { ...skill, execution: { mode: 'main' } }
  const answer = { kind: 'question-answer', questionId: 'who', question: 'Who decides?', selected: ['Owner'], custom: '  Keep this.  ' }
  const input = { currentUserInput: ['Revise the policy', answer, 'Later correction'], brief: 'Separate plan' }
  const user = (seq, text) => ({ seq, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
  const call = { type: 'tool-call', name: 'ask_user_question', id: 'q', arguments: JSON.stringify({
    questions: [{ id: 'who', question: answer.question }],
  }) }
  const events = [
    { seq: 1, type: 'turn/start' }, user(2, input.currentUserInput[0]),
    { seq: 3, type: 'assistant/message', data: { message: { content: [call] } } },
    { seq: 4, type: 'tool/result', data: { message: { toolCallId: 'q', content: [{ type: 'text',
      text: JSON.stringify({ answers: [{ id: 'who', selected: answer.selected, custom: answer.custom }] }) }] } } },
    user(5, input.currentUserInput[2]),
  ]
  const show = (nodes = [2, 3, 4, 5], owner = main, history = events) =>
    producerPrompt('engage', owner, input, undefined, { surface: { nodes }, snapshotEvents: () => history })
  assert.doesNotMatch(show(), /current_user_request|Keep this|Revise the policy/)
  assert.match(show(), /Separate plan/)
  for (const replay of [show(undefined, skill), show([2, 4, 5]), show([2, 3, 5]), show([2, 3, 4]),
    show([5, 2, 3, 4]), show(undefined, main, [...events.slice(0, 4), user(5, 'Later')]),
    show(undefined, main, [...events, { seq: 6, type: 'turn/end' }])]) {
    assert.ok(replay.includes(JSON.stringify(input.currentUserInput)))
  }
})

test('inline execution omits only a complete project summary already visible to this Agent', () => {
  const main = { ...skill, execution: { ...skill.execution, mode: 'main' } }
  const state = '### sample\n- Original commitments and changes'
  const input = { currentDesignState: '{"field":"original"}', userContext: state,
    currentUserInput: ['Keep all other wording.'], brief: 'Update this one field.' }
  const pin = { projectId: 'project-id', stateRevision: 'b'.repeat(40) }
  const entry = (seq, value, text = value, kind = 'runtime-context') => ({
    seq, type: 'user/message', surfaceOp: 'append', data: { content: [{ type: 'text', text }],
      source: { kind, form: 'snapshot', sections: [{ name: 'design:state', text: value }] } },
  })
  const show = (events, nodes = [1], owner = main) => producerPrompt('engage', owner, input, pin, {
    surface: { nodes }, snapshotEvents: () => events,
  })
  const full = entry(1, state + '\n<design_file_routing>{}</design_file_routing>')
  for (const result of [show([full]), show([entry(1, state)])]) {
    assert.ok(!result.includes(state))
    for (const value of [input.currentDesignState, input.currentUserInput[0], input.brief, pin.stateRevision]) {
      assert.ok(result.includes(value))
    }
  }
  for (const fallback of [show([full], []), show([full], [1], skill), show([entry(1, state, 'clipped')]),
    show([entry(1, state, state, 'user')]), show([entry(1, state + ' changed')]),
    show([full, entry(2, 'newer state')], [1, 2]), show([full, entry(2, 'unknown', 'unknown', 'runtime-context')], [1, 2])]) {
    assert.ok(fallback.includes(state))
  }
})

test('current Design context routes a selected root without changing Host schemas, arguments or ordinary writes', async t => {
  const f = await fixture(t), calls = []
  const sibling = { session: { id: 'routing-sibling', header: { cwd: f.root } } }
  f.scoped(sibling)
  const definitions = ['edit', 'write', 'apply_patch'].map(name => defineTool({
    name, description: `Original Host ${name} description.`,
    parameters: { file_path: { type: 'string', required: true }, content: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', required: true } } }, render: () => [] },
    async execute(args) { calls.push({ name, args }); await writeFile(args.file_path, args.content); return { path: args.file_path } },
  }))
  for (const definition of definitions) f.ctx.tools.register(definition)
  apply(f.ctx, { maxArtifactInputFiles: 10, maxArtifactInputPathBytes: 1024, maxArtifactInputFileBytes: 1024, maxArtifactInputTotalBytes: 10240 })
  const originalSchemas = f.ctx.tools.schemas(f.parent)
  const before = await f.assemble(f.parent)
  const initialWriter = before.tools.find(tool => tool.name === 'write')
  assert.equal(initialWriter.description, definitions[1].description, 'a Kit alone is not a project binding')

  const project = { projectId: '5a6c7c2f-19d8-4329-9ce6-805a4820c7e9', root: join(f.root, 'saved project'), designFilesRoot: join(f.root, 'saved project/design_files') }
  await mkdir(project.designFilesRoot, { recursive: true })
  f.design.setActiveWorkspace(f.parent, { project, binding: { projectId: project.projectId, revision: 1 }, values: {} })
  f.design.projects.contentRecoveryLocation = async id => {
    assert.equal(id, project.projectId)
    return { projectId: id, root: project.root, stateRoot: join(f.root, 'state') }
  }
  const summary = '### sample\n- Saved requirement {{literal}}'
  f.design.renderDesignState = agent => agent === f.parent ? summary : ''
  const actual = await f.assemble(f.parent)
  const contexts = renderContextSections(actual)
  const route = contexts.findIndex(entry => entry.name === 'design:file-routing')
  const state = contexts.findIndex(entry => entry.name === 'design:state')
  assert.ok(route >= 0 && route < state, 'write routes are separate from and precede the saved facts')
  assert.equal(contexts[state].text, summary)
  assert.equal(contexts.filter(entry => entry.text.includes('<design_file_routing>')).length, 1)
  const context = contexts[route].text
  assert.match(sectionText(actual), /run_design_skill/)
  assert.ok(context.includes(project.designFilesRoot))
  assert.match(context, /design_file_routing/)
  assert.doesNotMatch(context, /You are coordinating|delegate before reading|read_design_file before editing/)

  const revisionTool = actual.tools.find(tool => tool.name === 'run_design_skill')
  const scope = revisionTool.parameters.properties.user_request_scope
  assert.deepEqual(scope.enum, ['multiple_bundles', 'one_bundle_only'])
  assert.ok(!('only_this_bundle' in revisionTool.parameters.properties))
  assert.ok(!revisionTool.parameters.required.includes('user_request_scope'))
  assert.match(scope.description, /scheduling hint, not authorization/)
  const { supplement, revise_pending: revise } = revisionTool.parameters.properties
  assert.deepEqual(revisionTool.parameters.required, ['name'])
  assert.ok(!('brief' in revisionTool.parameters.properties))
  assert.equal(supplement.type, 'object')
  assert.equal(supplement.additionalProperties, false)
  assert.equal(revise.type, 'boolean')
  assert.match(revisionTool.description, /Host delivers current-turn human text and answers.*bounded prior Design context.*no authority.*self-contained.*only name/)
  assert.match(revisionTool.description, /unchanged plan.*action without supplement/)
  assert.match(revisionTool.description, /new assignment or revised plan.*supplement.earlier_decisions/)
  assert.doesNotMatch(revisionTool.parameters.properties.file_worker.description, /missing_context/)
  assert.match(supplement.description, /absent from current-turn human input.*claimed findings.*Prior context is bounded/)
  assert.match(supplement.properties.earlier_decisions.description, /exact values or user limits from earlier turns/)
  assert.match(supplement.properties.earlier_decisions.description, /preserve their wording.*deferral from exclusion/)
  assert.match(supplement.properties.coordination.description, /division of work.*remaining repairs/)
  assert.match(supplement.properties.evidence.description, /reconstruction.*focused source paths.*unknowns or contradictions/i)
  assert.match(revise.description, /pending user-continue plan.*must_edit.*authorization.*exact action route alone/)
  assert.doesNotMatch(revisionTool.description, /state the requested .* in the brief/i)
  assert.doesNotMatch(revisionTool.description, /never a completion prerequisite|optional main-Agent clarity/i)
  assert.match(revisionTool.description, /known owners delegate before reading.*saved receipts/)
  assert.match(revisionTool.description, /across Bundles.*multiple_bundles.*Each name selects its own part/)
  assert.match(revisionTool.description, /in_progress.*design_publish before calling another skill/,
    'an in-session method suspends ordinary dispatch until it settles')
  assert.match(revisionTool.description, /including a single note or wording correction/,
    'the owning tool explains that a small saved-field correction is a Design revision before any Bundle starts')
  assert.match(revisionTool.description, /preserve the other saved content/,
    'bounded revision does not imply redesigning unrelated saved facts')
  for (const definition of definitions) {
    const schema = actual.tools.find(tool => tool.name === definition.name)
    assert.deepEqual(schema, originalSchemas.find(tool => tool.name === definition.name), 'Host schemas remain owned by the native executor')
    assert.equal(f.parent.ctx.tools.get(definition.name, f.parent), definition, 'the real Host definition and executor remain intact')
  }
  assert.deepEqual(f.ctx.tools.schemas(f.parent), originalSchemas, 'assembly does not mutate the registry or future schema clones')
  assert.deepEqual((await f.assemble(sibling)).tools, before.tools, 'another main conversation has no selected Design route')
  assert.equal((await f.ctx.systemPrompt.assemble({})).tools.find(tool => tool.name === 'write').description,
    definitions[1].description, 'the global Host view is not changed')
  assert.equal(f.parent.session.header.cwd, f.root)

  const notes = join(project.root, 'notes.md'), args = { file_path: notes, content: 'Ordinary authorized Host notes.' }
  const result = await f.ctx.tools.execute({ name: 'write', arguments: args, agent: f.parent, callId: 'ordinary-host-notes', signal: new AbortController().signal })
  assert.equal(result.isError, false, JSON.stringify(result))
  assert.deepEqual(calls, [{ name: 'write', args }], 'native arguments reach the original executor unchanged')
  assert.equal(await readFile(notes, 'utf8'), args.content)
  const managed = await f.ctx.tools.execute({ name: 'write', arguments: { file_path: join(project.designFilesRoot, 'sample/sample.json'), content: '{}' }, agent: f.parent, callId: 'denied-managed-write', signal: new AbortController().signal })
  assert.equal(managed.isError, true, 'routing does not turn a refused Host write into success')
  assert.equal(calls.length, 1, 'the managed write never reaches the generic writer')
  const next = { ...project, projectId: '5a6c7c2f-19d8-4329-9ce6-805a4820c7ea', root: join(f.root, 'other saved project'), designFilesRoot: join(f.root, 'other saved project/design_files') }
  f.design.setActiveWorkspace(f.parent, { project: next, binding: { projectId: next.projectId, revision: 2 }, values: {} })
  const switched = (await f.assemble(f.parent)).contexts.find(entry => entry.name === 'design:file-routing').text
  assert.ok(switched.includes(next.designFilesRoot))
  assert.ok(!switched.includes(project.designFilesRoot), 'project switching never retains a previous root in the model tool contract')
})

test('one current file route survives hidden Host schemas and scoped writes retain their capability until disposal', async t => {
  const f = await fixture(t)
  const native = defineTool({ name: 'edit', description: 'Original Host editor.',
    parameters: { file_path: { type: 'string', required: true }, old_string: { type: 'string', required: true }, new_string: { type: 'string', required: true } },
    output: { schema: { type: 'null' }, render: () => [] }, async execute() { assert.fail('scoped edit must not dispatch the inherited Host editor') } })
  f.ctx.tools.register(native)
  const project = { projectId: 'scoped-routing-project', root: join(f.root, 'selected'), designFilesRoot: join(f.root, 'selected/design_files') }
  await mkdir(join(project.designFilesRoot, 'sample'), { recursive: true })
  const canonical = join(project.designFilesRoot, 'sample/sample.json')
  await writeFile(canonical, 'before')
  f.design.setActiveWorkspace(f.parent, { project, binding: { projectId: project.projectId, revision: 1 }, values: {} })
  const routing = assembly => {
    const text = assembly.contexts.find(context => context.name === 'design:file-routing').text
    return JSON.parse(text.match(/<design_file_routing>([\s\S]*?)<\/design_file_routing>/)?.[1] ?? 'null')
  }
  const state = routing(await f.assemble(f.parent))
  assert.ok(state, 'the current routing context carries the selected binding')
  assert.equal(state.projectRoot, project.root)
  assert.equal(state.designFilesRoot, project.designFilesRoot)
  assert.deepEqual(state.managedUnderProjectRoot, { directories: ['design_records', '.git', '.design-system'], files: ['project.json'] })
  assert.deepEqual(state.executionMode, { main: [], subagent: ['sample/sample.json'] })
  assert.ok(!Object.values(state.executionMode).flat().some(file => file.includes('project.json')), 'metadata is not falsely assigned to a Bundle')
  const initialKit = f.design.kitForAgent
  const inline = { ...skill, name: 'survey', execution: { ...skill.execution, mode: 'main' } }
  f.design.kitForAgent = agent => agent === f.parent ? { ...kit, skills: [skill, inline] } : undefined
  const mixed = await f.assemble(f.parent)
  assert.match(sectionText(mixed), /known artifact_file.*file_worker first.*Worker inspects/)
  assert.deepEqual(routing(mixed).executionMode, { main: ['survey/survey.json'], subagent: ['sample/sample.json'] })
  assert.match(sectionText(mixed), /executionMode.*main.*only tool call.*response/)
  f.design.kitForAgent = initialKit
  assert.deepEqual(routing(await f.assemble(f.parent)), state, 'the main-mode marker follows the current project Kit')
  const lift = f.parent.ctx.tools.restrict({ deny: ['edit'] })
  assert.equal((await f.assemble(f.parent)).tools.some(tool => tool.name === 'edit'), false)
  assert.deepEqual(routing(await f.assemble(f.parent)), state, 'the route is independent of native leaf schema visibility')
  lift()

  const fiber = f.parent.ctx.plugin({ inject: ['tools'], apply(ctx) {
    registerDshProducerDesignTools(ctx, {
      writeScope: { bundle: 'sample', canonicalFile: 'sample/sample.json', artifactPrefix: 'sample/' },
      async edit(path, oldText, newText) {
        assert.equal(path, 'sample/sample.json')
        const current = await readFile(canonical, 'utf8'); assert.equal(current, oldText)
        await writeFile(canonical, newText); return { replacements: 1 }
      },
    }, {}, 'none', {}, undefined, undefined, [], undefined, async () => 'settled')
  } })
  await fiber
  try {
    const running = await f.assemble(f.parent)
    assert.match(running.tools.find(t => t.name === 'design_publish').description, /Active main Bundle "sample".*read_design_file before editing.*declared owned artifacts only/)
    assert.deepEqual(routing(running), state)
    const definition = f.parent.ctx.tools.get('edit', f.parent)
    const schema = (await f.assemble(f.parent)).tools.find(tool => tool.name === 'edit')
    assert.equal(schema.description, definition.description, 'scoped identity is never annotated as a generic Host writer')
    assert.deepEqual(Object.keys(schema.parameters.properties), ['path', 'old_text', 'new_text', 'replace_all'])
    assert.match(schema.description, /saved replacement count.*unresolved matches.*required validation/)
    assert.match(schema.parameters.properties.old_text.description, /shortest exact.*punctuation/)
    assert.match(schema.parameters.properties.replace_all.description, /every match in this file is requested/)
    f.design.projects.require = async () => assert.fail('already bound scoped edit bypasses the ordinary Host guard project probe')
    const result = await f.ctx.tools.execute({ name: 'edit', arguments: { path: 'sample/sample.json', old_text: 'before', new_text: 'after' }, agent: f.parent, callId: 'scoped-edit', signal: new AbortController().signal })
    assert.equal(result.isError, false, JSON.stringify(result))
    assert.equal(await readFile(canonical, 'utf8'), 'after')
  } finally { await fiber.dispose() }
  assert.equal(f.parent.ctx.tools.get('edit', f.parent), native)
  assert.equal((await f.assemble(f.parent)).tools.find(tool => tool.name === 'edit').description, native.description)
  f.design.activeWorkspaces.delete(f.parent)
  assert.equal((await f.assemble(f.parent)).tools.find(tool => tool.name === 'edit').description, native.description, 'closing selection removes stale routing')
  assert.equal(routing(await f.assemble(f.parent)), null)
})

test('publication locates changes within saved text without replaying the field or treating arrays as identities', async () => {
  const { producerPublicationBase } = await import('../src/dsh-design-execution-plugin.ts')
  const before = {
    scope: { 'key/1': 'saved', other: 'keep', 'a~b': 'A🧁B', middle: 'a1234b', shorten: 'hello world' },
    hidden: 1, remove: true, list: ['one', 'two'],
  }
  const base = producerPublicationBase({
    readTextAt: async () => JSON.stringify(before), listPathsAt: async () => [],
  }, 'facts', new AbortController().signal)
  await base.read('old')
  const diff = base.changedFields({
    scope: { 'key/1': 'saved🙂新增', other: 'new keep', 'a~b': 'A🧉B', middle: 'a9235b', shorten: 'hello' },
    hidden: 1, list: ['two', 'one'], extra: 4,
  })
  assert.deepEqual(diff.paths, ['/scope/key~11','/scope/other','/scope/a~0b','/scope/middle','/scope/shorten','/remove','/list','/extra'])
  assert.deepEqual(diff.changes, ['appended last 3 characters', 'prepended first 4 characters',
    'change within characters 2–2','change within characters 2–5','deletion after 5 characters','removed','changed','added'])
})

test('publication reuses immutable owner input and paths within one Producer attempt', async () => {
  const { producerPublicationBase } = await import('../src/dsh-design-execution-plugin.ts')
  const calls = []
  let fail = true
  const store = {
    async readTextAt(rev, path) {
      assert.equal(path, 'pages/pages.json')
      calls.push('read ' + rev)
      return rev === 'new' ? undefined : JSON.stringify({ page: { 'a/b~': ['old'] } })
    },
    async listPathsAt(rev) {
      calls.push('list ' + rev)
      if (fail) { fail = false; throw new Error('unavailable') }
      return ['pages/pages.json']
    },
  }
  const controller = new AbortController()
  const base = producerPublicationBase(store, 'pages', controller.signal)
  await assert.rejects(base.read('one'), /unavailable/)
  const first = await base.read('one')
  first.previousState.page['a/b~'].push('mutation')
  assert.deepEqual((await base.read('one')).previousState.page['a/b~'], ['old'])
  assert.deepEqual(base.changedFields({ page: { 'a/b~': ['new'] } }).paths, ['/page/a~1b~0'])
  assert.deepEqual(base.changedFields({ page: { 'a/b~': ['old'] } }).paths, [])
  assert.equal(base.changedFields(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i, i]))).paths.length, 12)
  assert.deepEqual((await base.read('new')).previousState, {})
  assert.deepEqual(base.changedFields({ title: 'initial creation' }).paths, [])
  controller.abort()
  await assert.rejects(base.read('new'), { name: 'AbortError' })
  assert.deepEqual(calls, ['read one', 'list one', 'read one', 'list one', 'read new', 'list new'])
})

test('file routing discloses each complete path once and preserves exact owner prefixes and placement', async () => {
  const { renderDesignFileToolRouting } = await import('../src/design-file-tool-policy.ts')
  const bundles = [
    { name: 'a.b', execution: { handoff: 'none' } },
    { name: 'a', execution: { mode: 'main', handoff: 'none' } },
    { name: 'a-2', execution: skill.execution },
  ]
  const text = renderDesignFileToolRouting({ projectRoot: '/p', designFilesRoot: '/p/files', bundles })
  const routing = JSON.parse(text.split('<design_file_routing>')[1].split('</design_file_routing>')[0])
  assert.deepEqual(routing.executionMode, { main: ['a/a.json'], subagent: ['a.b/a.b.json', 'a-2/a-2.json'] })
  assert.match(text, /canonical.*relative to designFilesRoot/i)
  assert.match(text, /directory.*Bundle name.*artifact prefix/i)
  assert.match(text, /Prefixes identify owners only/)
  for (const [mode, paths] of Object.entries(routing.executionMode)) {
    for (const path of paths) {
      assert.equal(count(text, path), 1)
      const name = path.split('/')[0]
      const owner = bundles.find(bundle => bundle.name === name)
      assert.equal(path, `${owner.name}/${owner.name}.json`)
      assert.equal(mode, owner.execution.mode ?? 'subagent')
    }
  }
})

test('the routing snapshot discloses each root once and locates the same protected metadata as the Host', async () => {
  const { renderDesignFileToolRouting, designFileToolDenial } = await import('../src/design-file-tool-policy.ts')
  for (const designFilesRoot of ['/chosen/design_files', '/custom/results']) {
    const input = { projectRoot: '/chosen', designFilesRoot, workingDirectory: '/app', bundles: [] }
    const text = renderDesignFileToolRouting(input)
    const route = JSON.parse(text.split('<design_file_routing>')[1].split('</design_file_routing>')[0])
    assert.equal(count(text, input.projectRoot), designFilesRoot.startsWith('/chosen/') ? 2 : 1)
    assert.equal(count(text, designFilesRoot), 1)
    assert.equal(route.hostWorkingDirectory, '/app')
    const metadata = route.managedUnderProjectRoot
    const denied = path => designFileToolDenial({ ...input, name: 'write', isSubagent: false, arguments: { path } })
    for (const dir of [route.designFilesRoot, ...metadata.directories.map(name => join(route.projectRoot, name))]) {
      assert.ok(denied(join(dir, 'entry')))
      assert.equal(denied(join(dir + '-copy', 'entry')), undefined)
    }
    for (const file of metadata.files) {
      assert.ok(denied(join(route.projectRoot, file)))
      assert.equal(denied(join(route.hostWorkingDirectory, file)), undefined)
    }
  }
})

test('file routing records historical ownership without issuing stale role commands', async () => {
  const { renderDesignFileToolRouting } = await import('../src/design-file-tool-policy.ts')
  const input = { projectRoot: '/project', designFilesRoot: '/project/design_files', bundles: ['a', 'b'].map(name => ({ name, execution: skill.execution })) }
  const route = renderDesignFileToolRouting(input)
  const active = renderDesignFileToolRouting({ ...input, activeBundle: 'a' })
  assert.match(active, /"activeBundle":"a"/)
  assert.equal(active.replace('"activeBundle":"a"', '"activeBundle":null'), route)
  assert.match(route, /owner at snapshot time/)
  assert.match(route, /possible routes.*neither file existence nor required work/)
  assert.doesNotMatch(route, /file_worker first|call it first|counts from saved receipts|summaries may omit nested fields/i)
  assert.doesNotMatch(route, /delegate before reading|read_design_file before editing|You are coordinating/)
})
