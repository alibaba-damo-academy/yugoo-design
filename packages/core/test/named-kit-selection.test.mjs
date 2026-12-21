import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDshTestRuntime } from './dsh-asar-test-loader.mjs'

const runtime = loadDshTestRuntime({ asar: process.env.DSH_TEST_ASAR, webAnchor: process.env.DSH_TEST_WEB_ANCHOR })
const { default: DesignService } = await import('../src/design-service.ts')
test.after(() => runtime.close())

const target = 'Task1 工单规则工作台'
function fixture(text, choices = [{ name: 'web_app', version: '1.3' }], installed = []) {
  const loads = [], writes = []
  const agent = { session: { header: {}, events: [] } }
  const project = { projectId: 'P' }
  const service = Object.assign(Object.create(DesignService.prototype), {
    conversationMutations: new WeakMap(),
    projectIdentityForAgent: async () => project, projectForAgent: async () => project, bindingKey: () => 'P', knowledgeLifecycleFor: () => ({}),
    currentSelection: async () => ({ projectId: project.projectId }), listKits: () => installed,
    currentKitSource: { list: async () => choices, load: async name => {
      loads.push(name)
      return choices.find(k => k.name === name) ?? installed.find(k => k.name === name)
        ?? choices.find(k => k.titles?.includes(name))
    } },
    serializeProjectMutation: (_, id, scope, work) => work(), prepareProjectKit: async (project, kit) => kit ?? project.kit,
    projects: { open: async () => project, setKitPin: async (_, pin) => { writes.push(pin.name); project.kit = pin; return project },
      snapshot: async () => ({ checkpoint: 'C', bundleStates: {} }) },
    bindings: { read: async () => ({ projectId: project.projectId }) }, appendJournalKit: async () => 1,
    snapshotValues: () => ({}), setActiveWorkspace() {}, notifyWorkspaceChange() {},
    requireKitForAgent: () => project.kit, resolveProjectKit: pin => pin,
  })
  function event(type, data) { agent.session.events.push({ seq: agent.session.events.length, type, data }) }
  function human(text) { event('user/message', { id: 'message-'+agent.session.events.length, source: { kind: 'user' }, content: [{type:'text',text}] }) }
  event('turn/start', { turn: 1 }); human(text)
  async function select(name, tool = 'select_design_mindset', fallbacks) {
    const id = 'call-'+agent.session.events.length
    const args = tool === 'design_command' ? { action:'kit',argument:name } : { name, ...(fallbacks ? {fallbacks} : {}) }
    event('tool/call', { callId:id, name:tool, arguments:JSON.stringify(args) })
    if (tool === 'design_command') {
      const reply = await service.executeProjectCommand(agent, 'kit '+name, new AbortController().signal, id)
      event('tool/result',{message:{toolCallId:id,content:[{type:'text',text:JSON.stringify(reply)}]}})
      if (reply.kind === 'error') throw Error(reply.text)
      return project.kit
    }
    try { return await service.selectProjectMindset(agent, name, undefined, id, fallbacks) }
    catch (error) {
      event('tool/result',{message:{toolCallId:id,isError:true,content:[{type:'text',text:String(error)}]}})
      throw error
    }
  }
  const chooseDirectly = name => service.executeProjectCommand(agent, 'kit '+name, new AbortController().signal)
  function reload() {
    agent.session = structuredClone(agent.session)
  }
  return {select,loads,writes,event,human,project,service,agent,choices,chooseDirectly,reload}
}
test('an unavailable Kit does not select a default or turn a notice into a fallback', async () => {
  for (const first of ['select_design_mindset','design_command']) {
    const f = fixture('请用本地已导入的 Kit「'+target+'」创建项目。')
    await assert.rejects(f.select(target, first), /named Kit unavailable/)
    f.event('user/message',{id:'notice',source:{kind:'runtime-context'},content:[{type:'text',text:'web_app'}]})
    await assert.rejects(f.select(target, 'select_design_mindset'), /named Kit unavailable/)
    assert.deepEqual(f.writes, [])
    assert.deepEqual(f.loads, [target, target])
  }
})
test('both Kit entry points can correct a truncated argument in the same direct input', async () => {
  for (const first of ['select_design_mindset', 'design_command']) {
    const f = fixture('使用已安装的Web App Kit', [], [{ name: 'web_app', version: '1.3', titles: ['Web App Kit'] }])
    await assert.rejects(f.select('Web App', first), /named Kit unavailable/)
    assert.deepEqual(f.writes, [])
    const second = first === 'design_command' ? 'select_design_mindset' : 'design_command'
    await f.select('web_app', second)
    assert.deepEqual(f.loads, ['Web App', 'web_app'])
    assert.deepEqual(f.writes, ['web_app'])
  }
})
test('a guessed name can be corrected within an open-choice request', async () => {
  const f = fixture('为这个工作台选择合适的 Kit。')
  await assert.rejects(f.select('guessed'), /named Kit unavailable/)
  await f.select('web_app')
  assert.deepEqual(f.writes,['web_app'])
})
test('a mention or exclusion alone never triggers an automatic substitute', async () => {
  const f = fixture('必须使用 缺失X，不要使用 web_app')
  await assert.rejects(f.select('缺失X'), /named Kit unavailable/)
  assert.deepEqual(f.loads, ['缺失X'])
  assert.deepEqual(f.writes,[])
})
test('a direct user selection can authorize a fallback even while the same model turn is open', async () => {
  const f = fixture('Use '+target)
  await assert.rejects(f.select(target), /named Kit unavailable/)
  const choice = await f.chooseDirectly('web_app')
  assert.equal(choice.kind,'success')
  assert.deepEqual(f.writes,['web_app'])
})
test('guessing a substring of the real title does not bind the wrong name to the user', async () => {
  for (const [utterance, guess, actual] of [['请选择「Task1 工单规则工作台 15134807」',target,target+' 15134807'], ['Use missing-X-v2.', 'missing-X','missing-X-v2']]) {
    const f = fixture(utterance,[{name:'local_exact',version:'1',titles:[actual]}])
    await assert.rejects(f.select(guess), /named Kit unavailable/)
    await f.select('local_exact')
    assert.deepEqual(f.writes,['local_exact'])
  }
})
test('the original missing title may resolve to its exact canonical id after the library is repaired', async () => {
  const f = fixture('Use '+target)
  await assert.rejects(f.select(target), /named Kit unavailable/)
  f.choices.push({name:'local_exact',version:'1',titles:[target]})
  await f.select('local_exact')
  assert.deepEqual(f.writes,['local_exact'])
})
test('a new direct user choice, another project, or a new turn does not inherit the refusal', async () => {
  for (const boundary of ['user','project','turn']) {
    const f = fixture('Use '+target)
    await assert.rejects(f.select(target), /named Kit unavailable/)
    if (boundary === 'user') f.human('改用 web_app')
    if (boundary === 'project') f.project.projectId = 'other'
    if (boundary === 'turn') { f.event('turn/end',{}); f.event('turn/start',{turn:2}); f.human('Now choose freely') }
    await f.select('web_app')
    assert.deepEqual(f.writes,['web_app'])
  }
})
test('an exact display title resolves to its catalog identity; a shorter substring is not a fallback', async () => {
  const choices = [{name:'local_1',version:'1',titles:[target]}, {name:'local_2',version:'1',titles:[target+' 15134807']}]
  const positive = fixture('Use '+target, choices)
  await positive.select(target)
  assert.deepEqual(positive.writes,['local_1'])
  const negative = fixture('Use web_app_extra')
  await assert.rejects(negative.select('web_app_extra'), /named Kit unavailable/)
  assert.deepEqual(negative.loads, ['web_app_extra'])
  assert.deepEqual(negative.writes,[])
})

test('one call tries explicit alternatives in order and stops at the first match', async () => {
  const f = fixture('用「'+target+'」，找不到就用「备选一」，其次「备选二」。', [{name:'local_2',version:'1',titles:['备选二']}])
  await f.select(target,'select_design_mindset',['备选一','备选二','web_app'])
  assert.deepEqual(f.loads,[target,'备选一','local_2'])
  assert.deepEqual(f.writes,['local_2'])
})
test('a present first choice does not inspect its fallbacks', async () => {
  const f = fixture('Use web_app, otherwise try emergency')
  await f.select('web_app','select_design_mindset',['emergency'])
  assert.deepEqual(f.loads,['web_app'])
})
test('open selection can use current catalog alternatives absent from the user wording', async () => {
  const f = fixture('找不到首选时请根据业务选择适用的网页设计套件')
  await assert.rejects(f.select('missing'), /named Kit unavailable/)
  assert.deepEqual(f.writes, [])
  await f.select('missing', 'select_design_mindset', ['missing', 'other', 'other', 'web_app'])
  assert.deepEqual(f.loads, ['missing', 'missing', 'other', 'web_app'])
  assert.deepEqual(f.writes, ['web_app'])
})
test('a later lookup never silently reuses an earlier fallback list', async () => {
  const f = fixture('Choose an appropriate alternative.', [])
  await assert.rejects(f.select('missing', 'select_design_mindset', ['web_app']), /named Kit unavailable/)
  f.choices.push({ name: 'web_app', version: '1.3' })
  await assert.rejects(f.select('missing'), /named Kit unavailable/)
  assert.deepEqual(f.loads, ['missing', 'web_app', 'missing'])
  assert.deepEqual(f.writes, [])
})
test('a declared alternative can be retried once it becomes available', async () => {
  const f = fixture('先用「'+target+'」，缺少时用「备选」。',[])
  await assert.rejects(f.select(target,'select_design_mindset',['备选']),/named Kit unavailable/)
  f.choices.push({name:'local_alt',version:'1',titles:['备选']})
  await f.select(target,'select_design_mindset',['备选'])
  assert.deepEqual(f.writes,['local_alt'])
})

test('only an explicit fallback is tried, independent of names in the message', async () => {
  const f=fixture('请用缺失X，不存在则用web_app。')
  await f.select('缺失X','select_design_mindset',['web_app'])
  assert.deepEqual(f.writes,['web_app'])
  const g=fixture('以前用过 web_app，这次请用缺失X。')
  await assert.rejects(g.select('缺失X'),/named Kit unavailable/)
  assert.deepEqual(g.loads,['缺失X'])
  assert.deepEqual(g.writes,[])
})

test('new reports the created project even when selection fails with an unrelated diagnostic', async () => {
  const {runDesignProjectCommand}=await import('../src/design-project-adapter.ts')
  const {partialProjectCreations}=await import('../src/named-kit-selection.ts')
  const events=[],trace=[]
  const project={projectId:'P',name:'Example',root:'/example'}
  const ctx={projects:{
    async create(){trace.push('create');return project},
    async snapshot(){return {checkpoint:'C',bundleStates:{}}}
  },conversation:{
    async select(){trace.push('open');return {revision:1}},
    async changeMindset(projectId,name){trace.push([projectId,name]);throw Error('library temporarily unavailable')}
  }}
  const args={action:'new',argument:'Example',kit:{name:target}}
  const result=await runDesignProjectCommand({verb:'new',argument:args.argument,kit:target},ctx)
  assert.equal(result.kind,'error');assert.equal(result.createdProjectId,'P')
  assert.deepEqual(trace,['create','open',['P',target]])
  function event(type,data){events.push({seq:events.length,type,data})}
  event('turn/start',{})
  event('user/message',{id:'input',source:{kind:'user'},content:[{type:'text',text:'请用「'+target+'」创建项目。'}]})
  event('tool/call',{name:'design_command',callId:'create',arguments:JSON.stringify(args)})
  event('tool/result',{message:{toolCallId:'create',content:[{type:'text',text:JSON.stringify(result)}]}})
  event('tool/call',{name:'select_design_mindset',callId:'next',arguments:JSON.stringify({name:'web_app'})})
  assert.deepEqual(partialProjectCreations({events: structuredClone(events)},'next'),
    [{ projectId: 'P', projectName: 'Example' }])
  const good={...ctx,conversation:{...ctx.conversation,async changeMindset(id,name){assert.equal(id,'P');assert.equal(name,target);return {kit:'web_app',version:'1.3',sourceRevision:2}}}}
  const selected=await runDesignProjectCommand({verb:'new',argument:'Positive',kit:target},good)
  assert.equal(selected.kind,'success');assert.match(selected.text,/web_app@1.3/);assert.equal(selected.sourceRevision,2)
  const duplicate={...ctx,projects:{...ctx.projects,async create(){throw Error('duplicate project')}}}
  await assert.rejects(runDesignProjectCommand({verb:'new',argument:'Example',kit:target},duplicate),/duplicate project/)
})

test('registered new keeps the created project across reload and same-turn Kit correction', async () => {
  const { registerServiceTools } = await import('../src/service-tools.ts')
  for (const fallback of [false, true]) {
    const f = fixture(fallback ? '首选不存在时可用合适的网页套件' : '使用已安装的Web App Kit', [],
      [{ name: 'web_app', version: '1.3', titles: ['Web App Kit'] }, { name: 'other', version: '1' }])
    let created = 0, tool
    f.project.name = 'Test'; f.project.root = '/test'
    f.service.projects.create = async () => { created++; return f.project }
    f.service.projects.require = async () => f.project
    f.service.bindings.bind = async () => ({ projectId: 'P', revision: 2 })
    f.service.requireKnowledgeRuntime = () => ({ defaultProvider: 'fixture' })
    f.service.knowledgeLifecycleFor = () => ({ prepare: async () => ({ finalize: async () => ({}), abort: async () => {} }) })
    registerServiceTools({ tools: { register(t) { if (t.name === 'design_command') tool = t } } }, f.service)
    const kit = { name: 'Web App', fallbacks: fallback ? ['web_app'] : [] }
    const args = { action: 'new', argument: 'Test', kit }
    const issue = async callId => {
      f.event('tool/call', { name: 'design_command', callId, arguments: JSON.stringify(args) })
      const result = await tool.execute(args, { agent: f.agent, signal: new AbortController().signal, callId })
      f.event('tool/result', { message: { toolCallId: callId, content: tool.output.render(args, result) } })
      return result
    }
    const result = await issue('new')
    assert.equal(result.kind, fallback ? 'success' : 'error')
    if (!fallback) {
      assert.equal(result.createdProjectId, 'P')
      assert.deepEqual(f.writes, [])
      f.reload()
      assert.match((await issue('retry')).text, /already created/)
      await f.select('web_app')
      assert.equal(f.project.projectId, result.createdProjectId)
    }
    assert.equal(created, 1)
    assert.deepEqual(f.loads, ['Web App', 'web_app'])
    assert.deepEqual(f.writes, ['web_app'])
    await assert.rejects(f.select('missing'), /named Kit unavailable/)
    assert.deepEqual(f.project.kit, { name: 'web_app', version: '1.3' })
    assert.deepEqual(f.writes, ['web_app'])
    f.human('请改用 other')
    await f.select('other')
    assert.deepEqual(f.project.kit, { name: 'other', version: '1' })
    assert.deepEqual(f.writes, ['web_app', 'other'])
  }
})

test('a partial creation keeps its registration for this input, across reloads and runtime notices', async () => {
  const f=fixture('用「'+target+'」创建项目。')
  const actions=[]
  const record={projectId:'P', name:'Example', root:'/example'}
  f.service.projects.list=async()=>[record]
  f.service.currentSelection=async()=>undefined
  f.service.projects.forget=async id=>{actions.push(['forget',id]);return record}
  f.service.projects.create=async name=>{actions.push(['create',name]);throw Error('registry reached')}
  f.service.requireKnowledgeRuntime=()=>({defaultProvider:'fixture'})
  function call(id,args){f.event('tool/call',{name:'design_command',callId:id,arguments:JSON.stringify(args)})}
  function partial(id,name,projectId,toolCallId=id){
    call(id,{action:'new',argument:name,kit:{name:target}})
    f.event('tool/result',{message:{toolCallId,content:[{type:'text',text:JSON.stringify({
      kind:'error',createdProjectId:projectId,text:'Kit lookup failed'
    })}]}})
  }
  async function command(action,argument,kit){
    const id='step-'+f.agent.session.events.length
    call(id,{action,argument,kit})
    return f.service.executeProjectCommand(f.agent,action+' '+argument,new AbortController().signal,id,kit)
  }
  partial('first','  Example  ','P')
  partial('second','Second','P2')
  partial('invalid','Unrelated','P3','other-id')
  partial('blank','Unrelated','  ')
  call('broken',{action:'new',argument:'Unrelated',kit:{name:target}})
  f.event('tool/result',{message:{toolCallId:'broken',content:[{type:'text',text:'{truncated'}]}})
  f.event('agent/inbox/spliced',{inserted:[{source:{kind:'system'},content:[{type:'text',text:'notice'}]}]})
  f.reload()
  for(const [action,argument,kit] of [['delete','Example'],['delete','P'],['delete','P2'],
    ['new','Example'],['new','Example',{name:'web_app'}],['new','Second',{name:target}]]){
    const result=await command(action,argument,kit)
    assert.equal(result.kind,'error')
    assert.match(result.text,/already created/)
  }
  assert.deepEqual(actions,[])
  await command('new','Unrelated')
  assert.deepEqual(actions,[['create','Unrelated']])
  f.human('现在请从列表移除 Example。')
  assert.equal((await command('delete','Example')).kind,'success')
  assert.deepEqual(actions.at(-1),['forget','P'])
})

test('an installed declared title selects its id without a local copy or a fallback', async () => {
  const installed = [{ name: 'support', version: '2', titles: ['客服套件', 'Support Kit'] }]
  const f = fixture('Use Support Kit.', [], installed)
  await f.select('Support Kit')
  assert.deepEqual(f.writes, ['support'])
  assert.deepEqual(f.loads, ['support'])
  assert.equal(f.project.kit.version, '2')
  assert.deepEqual(await f.service.listCurrentKits(), [{ name: 'support', version: '2' }],
    'selection titles do not rename the existing UI/catalog projection')
})

test('registered new accepts an installed title and subsequent selection preserves the same project Kit', async () => {
  const { registerServiceTools } = await import('../src/service-tools.ts')
  const f = fixture('Create a project using Support Kit.', [],
    [{ name: 'support', version: '2', titles: ['Support Kit'] }])
  let tool
  f.project.name = 'New support project'; f.project.root = '/new-support-project'
  f.service.projects.create = async () => f.project
  f.service.projects.require = async () => f.project
  f.service.bindings.bind = async () => ({ projectId: 'P', revision: 2 })
  f.service.requireKnowledgeRuntime = () => ({ defaultProvider: 'fixture' })
  f.service.knowledgeLifecycleFor = () => ({ prepare: async () => ({ finalize: async () => ({}), abort: async () => {} }) })
  registerServiceTools({ tools: { register(t) { if (t.name === 'design_command') tool = t } } }, f.service)
  const args = { action: 'new', argument: f.project.name, kit: { name: 'Support Kit' } }
  f.event('tool/call', { name: 'design_command', callId: 'new', arguments: JSON.stringify(args) })
  const result = await tool.execute(args, { agent: f.agent, signal: new AbortController().signal, callId: 'new' })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /\(P\)/)
  assert.match(result.text, /support@2/)
  assert.equal(f.project.kit.name, 'support')
  assert.deepEqual(f.loads, ['support'])
  await f.select('Support Kit')
  assert.equal(f.project.kit.name, 'support')
  assert.deepEqual(f.loads, ['support'], 'the project keeps its existing source')
})

test('later projects retain the installed title while local content and current renamed title win', async () => {
  const installed = [{ name: 'support', version: '2', titles: ['客服套件', 'Support Kit'] }]
  const f = fixture('Use Support Kit.', [], installed)
  await f.select('Support Kit')
  f.choices.push({ name: 'support', version: 'local', titles: ['support'], description: 'Saved local method' })
  const newProject = () => { f.project.projectId += '-next'; delete f.project.kit }
  newProject()
  await f.select('Support Kit')
  assert.equal(f.project.kit.version, 'local')
  f.choices[0].titles = ['Customer service']
  newProject()
  await f.select('Support Kit')
  assert.equal(f.project.kit.version, 'local')
  newProject()
  await f.select('Customer service')
  assert.equal(f.project.kit.version, 'local')
  assert.deepEqual(f.loads, ['support', 'support', 'support', 'support'])
  assert.deepEqual(await f.service.listCurrentKits(), [{ name: 'support', version: 'local', description: 'Saved local method' }])
  f.choices[0].titles = ['Service desk']
  newProject()
  await assert.rejects(f.select('Customer service'), /named Kit unavailable/,
    'renaming does not accumulate historical aliases')
})

test('repairing an installed title permits same-id recovery', async () => {
  const installed = [{ name: 'support', version: '2' }]
  const f = fixture('Use Support Kit.', [], installed)
  await assert.rejects(f.select('Support Kit'), /named Kit unavailable/)
  assert.deepEqual(f.writes, [])
  installed[0].titles = ['Support Kit', '客服套件']
  await f.select('客服套件')
  assert.deepEqual(f.writes, ['support'])
})

test('a changed lookup cannot pin another identity or fall through to a fallback', async () => {
  const f = fixture('Use Support Kit; otherwise use backup.',
    [{ name: 'support', version: '1', titles: ['Support Kit'] }, { name: 'backup', version: '1' }])
  f.service.currentKitSource.load = async name => {
    f.loads.push(name)
    return { name: 'other', version: '1', titles: ['support'] }
  }
  await assert.rejects(f.select('Support Kit', 'select_design_mindset', ['backup']), /changed while loading/)
  assert.deepEqual(f.writes, [])
  assert.deepEqual(f.loads, ['support'])
})

test('shared installed/local titles are ambiguous across ids, while exact ids take precedence', async () => {
  const f = fixture('Use Shared Kit.', [{ name: 'local', version: '1', titles: ['Shared Kit', 'installed'] }],
    [{ name: 'installed', version: '2', titles: ['Shared Kit'] }])
  await assert.rejects(f.select('Shared Kit', 'select_design_mindset', ['installed']), /more than one Kit/)
  assert.deepEqual(f.loads, [])
  assert.deepEqual(f.writes, [])
  await f.select('installed')
  assert.deepEqual(f.writes, ['installed'])
  assert.equal(f.project.kit.version, '2')
})
