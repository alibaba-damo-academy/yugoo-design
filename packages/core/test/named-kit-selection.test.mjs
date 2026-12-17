import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDshTestRuntime } from './dsh-asar-test-loader.mjs'

const runtime = loadDshTestRuntime({ asar: process.env.DSH_TEST_ASAR, webAnchor: process.env.DSH_TEST_WEB_ANCHOR })
const { default: DesignService } = await import('../src/design-service.ts')
const { NamedKitSelection } = await import('../src/named-kit-selection.ts')
test.after(() => runtime.close())

const target = 'Task1 工单规则工作台'
function fixture(text, choices = [{ name: 'web_app', version: '1.3' }]) {
  const events = [], loads = [], writes = []
  const agent = { session: { header: {}, events } }
  const project = { projectId: 'P' }
  const service = Object.assign(Object.create(DesignService.prototype), {
    namedKitSelection: new NamedKitSelection(), conversationMutations: new WeakMap(),
    projectForAgent: async () => project, bindingKey: () => 'P', knowledgeLifecycleFor: () => ({}),
    currentSelection: async () => ({ projectId: project.projectId }), listKits: () => [],
    currentKitSource: { list: async () => choices, load: async name => { loads.push(name); return choices.find(k => k.name === name) ?? choices.find(k => k.titles?.includes(name)) } },
    serializeProjectMutation: (_, id, scope, work) => work(), prepareProjectKit: async (_, kit) => kit,
    projects: { open: async () => project, setKitPin: async (_, pin) => { writes.push(pin.name); project.kit = pin; return project },
      snapshot: async () => ({ checkpoint: 'C', bundleStates: {} }) },
    bindings: { read: async () => ({ projectId: project.projectId }) }, appendJournalKit: async () => 1,
    snapshotValues: () => ({}), setActiveWorkspace() {}, notifyWorkspaceChange() {},
    requireKitForAgent: () => project.kit, resolveProjectKit: pin => pin,
  })
  function event(type, data) { events.push({ seq: events.length, type, data }) }
  function human(text) { event('user/message', { id: 'message-'+events.length, source: { kind: 'user' }, content: [{type:'text',text}] }) }
  event('turn/start', { turn: 1 }); human(text)
  async function select(name, tool = 'select_design_mindset', fallbacks) {
    const id = 'call-'+events.length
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
  return {select,loads,writes,event,human,project,service,agent,choices,chooseDirectly}
}
test('the same human request cannot substitute an unmentioned Kit through either model entry', async () => {
  for (const first of ['select_design_mindset','design_command']) {
    const f = fixture('请用本地已导入的 Kit「'+target+'」创建项目。')
    await assert.rejects(f.select(target, first), /named Kit unavailable/)
    f.event('user/message',{id:'notice',source:{kind:'runtime-context'},content:[{type:'text',text:'web_app'}]})
    f.service.namedKitSelection = new NamedKitSelection() // recover the original typed result from this session
    const second = first === 'design_command' ? 'select_design_mindset' : 'design_command'
    await assert.rejects(f.select('web_app', second), /was unavailable/)
    assert.deepEqual(f.writes, [])
    assert.deepEqual(f.loads, [target])
  }
})
test('a guessed name can be corrected within an open-choice request', async () => {
  const f = fixture('为这个工作台选择合适的 Kit。')
  await assert.rejects(f.select('guessed'), /unknown mindset/)
  await f.select('web_app')
  assert.deepEqual(f.writes,['web_app'])
})
test('mentioning or excluding a different Kit cannot authorize the model to apply it after failure', async () => {
  const f = fixture('必须使用 缺失X，不要使用 web_app')
  await assert.rejects(f.select('缺失X'), /named Kit unavailable/)
  await assert.rejects(f.select('web_app'), /was unavailable/)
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
    await assert.rejects(f.select(guess), /unknown mindset/)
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
  await assert.rejects(negative.select('web_app'), /was unavailable/)
  assert.deepEqual(negative.writes,[])
})

test('one call tries only user-specified alternatives, in the order committed before lookup', async () => {
  const f = fixture('用「'+target+'」，找不到就用「备选一」，其次「备选二」。', [{name:'local_2',version:'1',titles:['备选二']}])
  await f.select(target,'select_design_mindset',['备选一','备选二','web_app'])
  assert.deepEqual(f.loads,[target,'备选一','备选二'])
  assert.deepEqual(f.writes,['local_2'])
})
test('a present first choice does not inspect its fallbacks', async () => {
  const f = fixture('Use web_app, otherwise try emergency')
  await f.select('web_app','select_design_mindset',['emergency'])
  assert.deepEqual(f.loads,['web_app'])
})
test('an omitted or unmentioned fallback cannot be added after the first failed call', async () => {
  const f = fixture('必须使用 缺失X，不要使用 web_app')
  await assert.rejects(f.select('缺失X'), /named Kit unavailable/)
  await assert.rejects(f.select('缺失X','select_design_mindset',['web_app']),/was unavailable/)
  assert.deepEqual(f.writes,[])
  const g = fixture('Use '+target)
  await assert.rejects(g.select(target,'select_design_mindset',['web_app']), /named Kit unavailable/)
  assert.deepEqual(g.loads,[target])
})
test('after a restart the original plan can be retried once a declared alternative becomes available', async () => {
  const f = fixture('先用「'+target+'」，缺少时用「备选」。',[])
  await assert.rejects(f.select(target,'select_design_mindset',['备选']),/named Kit unavailable/)
  f.service.namedKitSelection = new NamedKitSelection()
  f.choices.push({name:'local_alt',version:'1',titles:['备选']})
  await f.select(target,'select_design_mindset',['备选'])
  assert.deepEqual(f.writes,['local_alt'])
})

test('unquoted Kit identities adjacent to Chinese words work for the initial plan', async () => {
  const f=fixture('请用缺失X，不存在则用web_app。')
  await f.select('缺失X','select_design_mindset',['web_app'])
  assert.deepEqual(f.writes,['web_app'])
  const g=fixture('请用缺失X。')
  await assert.rejects(g.select('缺失X'),/named Kit unavailable/)
  await assert.rejects(g.select('web_app'),/was unavailable/)
})

test('new can carry the original Kit choice; a partial result survives reload and cannot target a different project', async () => {
  const {runDesignProjectCommand}=await import('../src/design-project-adapter.ts')
  const {kitSelectionInput}=await import('../src/named-kit-selection.ts')
  const events=[],trace=[]
  const project={projectId:'P',name:'Example',root:'/example'}
  const ctx={projects:{
    async create(){trace.push('create');return project},
    async snapshot(){return {checkpoint:'C',bundleStates:{}}}
  },conversation:{
    async select(){trace.push('open');return {revision:1}},
    async changeMindset(projectId,name){trace.push([projectId,name]);throw Error('design: named Kit unavailable '+JSON.stringify({project:projectId,name})+'. Report the missing Kit. Stop its dependent work; leave the project selection unchanged.')}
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
  const session={events}
  const gate=new NamedKitSelection()
  await assert.rejects(gate.check(session,'P',kitSelectionInput(session,'next','P'),'web_app',async()=>[]),/was unavailable/)
  await gate.check(session,'other',kitSelectionInput(session,'next','other'),'web_app',async()=>[])
  const good={...ctx,conversation:{...ctx.conversation,async changeMindset(id,name){assert.equal(id,'P');assert.equal(name,target);return {kit:'web_app',version:'1.3',sourceRevision:2}}}}
  const selected=await runDesignProjectCommand({verb:'new',argument:'Positive',kit:target},good)
  assert.equal(selected.kind,'success');assert.match(selected.text,/web_app@1.3/);assert.equal(selected.sourceRevision,2)
  const duplicate={...ctx,projects:{...ctx.projects,async create(){throw Error('duplicate project')}}}
  await assert.rejects(runDesignProjectCommand({verb:'new',argument:'Example',kit:target},duplicate),/duplicate project/)
})

test('registered new tool sends the plan to the real selection service and reports a partial failure without pinning', async () => {
  const {registerServiceTools}=await import('../src/service-tools.ts')
  for(const permitted of [false,true]){
    const text='请用 Kit「'+target+'」创建项目。'+(permitted?'如果缺少，用备选 Kit「web_app」。':'')
    const f=fixture(text)
    let created=0,tool
    f.project.name='Test';f.project.root='/test'
    f.service.projects.create=async()=>{if(created++)throw Error('duplicate project');return f.project}
    f.service.projects.require=async()=>f.project
    f.service.bindings.bind=async()=>({projectId:'P',revision:2})
    f.service.requireKnowledgeRuntime=()=>({defaultProvider:'fixture'})
    f.service.knowledgeLifecycleFor=()=>({prepare:async()=>({finalize:async()=>({}),abort:async()=>{}})})
    registerServiceTools({tools:{register(t){if(t.name==='design_command')tool=t}}},f.service)
    const kit={name:target,...(permitted?{fallbacks:['web_app']}:{})}
    const args={action:'new',argument:'Test',kit}
    f.event('tool/call',{name:'design_command',callId:'new',arguments:JSON.stringify(args)})
    const exec={agent:f.agent,signal:new AbortController().signal,callId:'new'}
    const result=await tool.execute(args,exec)
    assert.equal(result.kind,permitted?'success':'error')
    assert.deepEqual(f.loads,permitted?[target,'web_app']:[target])
    assert.deepEqual(f.writes,permitted?['web_app']:[])
    if(!permitted){
      assert.equal(result.createdProjectId,'P')
      f.event('tool/result',{message:{toolCallId:'new',content:tool.output.render(args,result)}})
      f.service.namedKitSelection=new NamedKitSelection()
      await assert.rejects(f.select('web_app'),/was unavailable/)
      assert.deepEqual(f.writes,[])
    }
    assert.equal((await tool.execute(args,exec)).kind,'error')
    assert.deepEqual(f.writes,permitted?['web_app']:[])
  }
})

test('a partial creation keeps its registration for this input, across reloads and runtime notices', async () => {
  const {namedKitUnavailable}=await import('../src/named-kit-selection.ts')
  const f=fixture('用「'+target+'」创建项目。')
  const actions=[]
  const record={projectId:'P', name:'Example', root:'/example'}
  f.service.projects.list=async()=>[record]
  f.service.currentSelection=async()=>undefined
  f.service.projects.forget=async id=>{actions.push(['forget',id]);return record}
  f.service.projects.create=async name=>{actions.push(['create',name]);throw Error('registry reached')}
  f.service.requireKnowledgeRuntime=()=>({defaultProvider:'fixture'})
  function call(id,args){f.event('tool/call',{name:'design_command',callId:id,arguments:JSON.stringify(args)})}
  function partial(id,name,projectId,resultId=projectId){
    call(id,{action:'new',argument:name,kit:{name:target}})
    f.event('tool/result',{message:{toolCallId:id,content:[{type:'text',text:JSON.stringify({
      kind:'error',createdProjectId:resultId,text:namedKitUnavailable(projectId,target)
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
  f.event('agent/inbox/spliced',{inserted:[{source:{kind:'system'},content:[{type:'text',text:'notice'}]}]})
  f.service.namedKitSelection=new NamedKitSelection()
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
