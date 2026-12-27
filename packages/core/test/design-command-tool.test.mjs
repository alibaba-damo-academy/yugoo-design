import test from 'node:test'
import assert from 'node:assert/strict'
const { register } = await import('tsx/esm/api')
register()
const { default: DesignService } = await import('../src/design-service.ts')

test('design_command projects entry receipts onto the declared tool output', async () => {
  const { registerServiceTools } = await import('../src/service-tools.ts')
  const definitions = new Map()
  const entry = { kind: 'success', text: 'Selected', conversationPrompt: 'Resume the selected project' }
  const partial = { kind: 'error', text: 'Missing Kit', createdProjectId: 'saved-project' }
  const results = [
    { ...entry, projectEntrySelection: 'changed' },
    { ...entry, projectEntrySelection: 'unchanged' },
    partial,
  ]
  registerServiceTools({ tools: { register: tool => definitions.set(tool.name, tool) } }, {
    executeProjectCommand: async () => results.shift(),
  })
  const tool = definitions.get('design_command')
  assert.match(tool.description, /Never substitute open for a failed new/)
  const exec = { agent: { session: { header: {} } }, signal: new AbortController().signal }
  for (const [action, expected] of [['new', entry], ['open', entry], ['new', partial]]) {
    const args = { action, argument: 'Project' }
    const result = await tool.execute(args, exec)
    assert.deepEqual(result, expected)
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), expected)
  }
})

test('main tool command uses shared project lifecycle without steering a user message', async () => {
  const calls = []
  const selections = []
  let selected
  const project = { projectId: 'project-1', name: '科研平台', root: '/tmp/project-1', knowledge: { provider: 'test' } }
  const owner = {
    projects: {
      create: async (name) => { calls.push(name); return project },
      snapshot: async () => ({ checkpoint: 'head', bundleStates: {} }),
      list: async () => [project],
      open: async () => project,
      status: async () => ({ ...project, gitClean: true, lastCheckpoint: 'head' }),
    },
    requireKnowledgeRuntime: () => ({ defaultProvider: 'test' }),
    advisoryRuntimeStatus: () => undefined,
    conversationPort: () => ({
      current: async () => selected,
      select: async record => { selected = { projectId: record.projectId }; return { revision: 1 } },
      changeMindset: async (id, name) => {
        selections.push({ id, name })
        return { kit: name, version: '1.0', sourceRevision: 2 }
      },
    }),
  }
  const main = { session: { header: {} }, steer: () => assert.fail('tool must not inject user intent') }
  const run = input => DesignService.prototype.executeProjectCommand.call(owner, main, input, new AbortController().signal)
  assert.equal((await run('kit web_app')).kind, 'error', 'Kit selection still requires a selected project')
  assert.equal((await run('kit')).text, '用法: /yugoo kit <kit>')
  assert.deepEqual(selections, [])
  const created = await run('new 科研平台')
  assert.equal(created.kind, 'success')
  assert.equal(created.projectEntrySelection, 'changed')
  assert.match(created.conversationPrompt, /只请求项目管理/)
  assert.match(created.conversationPrompt, /接续其原始目标/)
  assert.equal((await run('open 科研平台')).projectEntrySelection, 'unchanged')
  assert.deepEqual(calls, ['科研平台'])
  assert.equal(selected.projectId, 'project-1')
  const activated = await run('kit web_app')
  assert.equal(activated.kind, 'success')
  assert.match(activated.text, /设计套件 "web_app@1.0"/)
  assert.deepEqual(await run('mindset web_app'), activated, 'the old spelling uses the same owner and result')
  assert.deepEqual(selections, [
    { id: 'project-1', name: 'web_app' }, { id: 'project-1', name: 'web_app' },
  ])
  const createdWithKit = await DesignService.prototype.executeProjectCommand.call(owner, main,
    'new 科研平台Windows', new AbortController().signal, undefined, { name: 'web_app' })
  assert.equal(createdWithKit.kind, 'success')
  assert.equal(createdWithKit.projectEntrySelection, 'changed', 'new with explicit Kit preserves the entry receipt')
  const spec = await run('compose_spec 科研浏览')
  assert.equal(spec.kind, 'success')
  assert.match(spec.conversationPrompt, /科研浏览/)
  assert.equal(spec.projectEntrySelection, undefined)
  assert.equal(selected.projectId, 'project-1')
  assert.equal((await run('not-a-command')).kind, 'error')
  await assert.rejects(DesignService.prototype.executeProjectCommand.call(owner,
    { session: { header: { parentSession: 'main' } } }, 'new child', new AbortController().signal), /main Agent/)
  assert.deepEqual(calls, ['科研平台', '科研平台Windows'])
  await assert.rejects(DesignService.prototype.executeProjectCommand.call(owner,
    { session: { header: { parentSession: 'main' } } }, 'compose_spec child', new AbortController().signal), /main Agent/)
  await assert.rejects(DesignService.prototype.executeProjectCommand.call(owner,
    { session: { header: { parentSession: 'main' } } }, 'kit web_app', new AbortController().signal), /main Agent/)
})

const { Context } = await import('@deepseek-ai/cordis')
const { default: CommandRuntime } = await import('@deepseek-ai/dsh-commands')
const { parseDesignCommand, runDesignProjectCommand } = await import('../src/design-project-adapter.ts')

test('a duplicate name on creation cannot select an existing project implicitly', async () => {
  const calls = []
  await assert.rejects(runDesignProjectCommand({ verb: 'new', argument: 'Existing', kit: 'web_app' }, {
    projects: {
      async create() { calls.push('create'); throw new Error('duplicate registered name') },
      async open() { calls.push('open') },
    },
    conversation: { async select() { calls.push('select') } },
  }), /duplicate registered name/)
  assert.deepEqual(calls, ['create'])
})


test('project migration is the canonical command without a recover alias', async () => {
  const path = 'C:\\Users\\Tester\\Documents\\legacy project /recover notes'
  assert.deepEqual(parseDesignCommand(`migrate ${path}`), { verb: 'migrate', argument: path })
  assert.equal(parseDesignCommand(`recover ${path}`), undefined)
  const missing = await runDesignProjectCommand(parseDesignCommand('migrate'), { projects: {}, conversation: {} })
  assert.equal(missing.kind, 'error')
  assert.match(missing.text, /\/yugoo migrate/)
  const help = await runDesignProjectCommand(parseDesignCommand('help'), {
    projects: {}, conversation: { current: async () => undefined },
  })
  assert.match(help.text, /\/yugoo migrate/)
  assert.doesNotMatch(help.text, /\/yugoo recover/)
  const { registerServiceTools } = await import('../src/service-tools.ts')
  const definitions = new Map(), calls = []
  registerServiceTools({ tools: { register: definition => definitions.set(definition.name, definition) } }, {
    executeProjectCommand: async (...args) => { calls.push(args); return { kind: 'success', text: 'migration prepared' } },
  })
  const command = definitions.get('design_command')
  assert.ok(command.parameters.properties.action.enum.includes('migrate'))
  assert.ok(!command.parameters.properties.action.enum.includes('recover'))
  const agent = { session: { header: {} } }, signal = new AbortController().signal
  await command.execute({ action: 'migrate', argument: path }, { agent, signal })
  assert.deepEqual(calls, [[agent, `migrate ${path}`, signal, undefined, undefined]])
  const result = await DesignService.prototype.executeProjectCommand.call({}, agent, `recover ${path}`, signal)
  assert.equal(result.kind, 'error', 'the native service rejects the retired command before any project access')
})

test('DSH migration resolves the source Kit and uses the renamed registry port', async () => {
  const calls = [], selections = []
  const sourceRoot = '/legacy/read only /recover notes'
  const pin = { name: 'fixture_kit', version: '1.0' }
  const kit = { ...pin, skills: [{ name: 'bounded_records' }] }
  const migrated = { projectId: 'new-target', name: 'legacy-migrated', root: '/new-target',
    sourceRoot, migratedBundles: ['bounded_records'], kit: pin }
  const signal = new AbortController().signal
  const owner = {
    projects: {
      inspectMigrationSource: async (...args) => { calls.push(['inspect', ...args]); return { sourceRoot, metadata: { kit: pin } } },
      migrate: async (...args) => { calls.push(['migrate', ...args]); return migrated },
      snapshot: async id => { assert.equal(id, migrated.projectId); return { checkpoint: 'new-head', bundleStates: {} } },
    },
    resolveKit: value => { assert.deepEqual(value, { kit: pin.name, version: pin.version }); return kit },
    listKits: () => [kit],
    requireKnowledgeRuntime: () => ({ defaultProvider: 'test-provider' }),
    selectionForAgent: () => undefined,
    observeReviewBatch: DesignService.prototype.observeReviewBatch,
    advisoryRuntimeStatus: () => undefined,
    conversationPort: () => ({
      current: async () => undefined,
      select: async record => { selections.push(record); return { revision: 1 } },
    }),
  }
  const main = { session: { header: {} } }
  const result = await DesignService.prototype.executeProjectCommand.call(owner, main, `migrate ${sourceRoot}`, signal)
  assert.equal(result.kind, 'success', result.text)
  assert.deepEqual(calls, [
    ['inspect', sourceRoot, signal],
    ['migrate', sourceRoot, { knowledge: { provider: 'test-provider' }, kit: pin }, ['bounded_records'], signal],
  ])
  assert.deepEqual(selections, [migrated])
  assert.equal(result.projectEntrySelection, 'changed')
  assert.match(result.conversationPrompt, /bounded_records/)
  assert.match(result.conversationPrompt, /不要修改来源目录/)
  await assert.rejects(DesignService.prototype.executeProjectCommand.call(owner,
    { session: { header: { parentSession: 'main' } } }, `migrate ${sourceRoot}`, signal), /main Agent/)
  assert.equal(calls.length, 2, 'a child refusal never begins migration')
})

test('reconstruction preserves the authorized source as a business instruction', async () => {
  const sourceRoot = '/inputs/legacy materials'
  const result = await runDesignProjectCommand({ verb: 'reconstruct', argument: sourceRoot }, {
    projects: {
      inspectReconstructionSource: async () => ({ sourceRoot, suggestedProjectName: 'Legacy' }),
      list: async () => [], create: async name => ({ projectId: 'new', name, root: '/projects/new' }),
      snapshot: async () => ({ checkpoint: 'head' }),
    },
    conversation: { select: async () => ({ revision: 1 }) },
  })
  assert.equal(result.projectEntrySelection, 'changed')
  assert.ok(result.conversationPrompt.includes(JSON.stringify(sourceRoot)))
})

test('a failed explicit Kit selection preserves creation without an entry receipt', async () => {
  const result = await runDesignProjectCommand({ verb: 'new', argument: 'saved', kit: 'unavailable' }, {
    projects: { create: async () => ({ projectId: 'created', name: 'saved', root: '/projects/saved' }),
      snapshot: async () => ({ checkpoint: 'head' }) },
    conversation: { select: async () => ({ revision: 1 }), changeMindset: async () => { throw Error('Kit unavailable') } },
  })
  assert.equal(result.kind, 'error')
  assert.equal(result.createdProjectId, 'created')
  assert.equal(result.projectEntrySelection, undefined)
  assert.equal(result.conversationPrompt, undefined)
})

test('Kit commands preserve exact catalog identifiers and keep the old spelling as an alias', async () => {
  assert.deepEqual(parseDesignCommand('  kit  custom_kit  '), { verb: 'kit', argument: 'custom_kit' })
  assert.deepEqual(parseDesignCommand('mindset custom_kit'), { verb: 'mindset', argument: 'custom_kit' })
  const error = new Error('Changing an existing Kit requires migration')
  for (const command of ['kit other_kit', 'mindset other_kit']) {
    await assert.rejects(runDesignProjectCommand(parseDesignCommand(command), {
      projects: {},
      conversation: { current: async () => ({ projectId: 'pinned-project' }), changeMindset: async () => { throw error } },
    }), value => value === error, 'selection policy refusals must propagate without a fallback')
  }
})

test('model-facing project commands expose Kit selection and forward it unchanged', async () => {
  const { registerServiceTools } = await import('../src/service-tools.ts')
  const definitions = new Map()
  const calls = []
  registerServiceTools({ tools: { register: definition => definitions.set(definition.name, definition) } }, {
    executeProjectCommand: async (...args) => { calls.push(args); return { kind: 'success', text: 'selected' } },
  })
  const command = definitions.get('design_command')
  assert.ok(command.parameters.properties.action.enum.includes('kit'))
  assert.ok(command.parameters.properties.action.enum.includes('mindset'))
  const agent = { session: { header: {} } }, signal = new AbortController().signal
  await command.execute({ action: 'kit', argument: 'web_app' }, { agent, signal })
  assert.deepEqual(calls, [[agent, 'kit web_app', signal, undefined, undefined]])
})

async function nativeCommands(t, owner, existing) {
  const ctx = new Context()
  await ctx.plugin(CommandRuntime)
  t.after(() => ctx.fiber.dispose())
  if (existing) ctx.commands.register(existing)
  DesignService.prototype.registerProjectCommands.call(owner, ctx.commands)
  const events = [], messages = []
  const agent = { ctx, session: { append: (type, data) => events.push({ type, data }) }, steer: message => messages.push(message) }
  return { ctx, agent, events, messages }
}

test('native /yugoo is the sole entry and preserves raw arguments and host lifecycle', async t => {
  const calls = []
  const owner = { executeProjectCommand: async (agent, input, signal) => {
    calls.push({ agent, input, signal })
    return { kind: 'success', text: 'opened', conversationPrompt: 'continue selected project' }
  } }
  const { ctx, agent, events, messages } = await nativeCommands(t, owner)
  assert.ok(ctx.commands.find(agent, 'yugoo'))
  assert.equal(ctx.commands.find(agent, 'design'), undefined)
  const rawInput = '  open C:\\Users\\Tester\\Documents\\design project /design notes'
  const signal = new AbortController().signal
  const outcome = await ctx.commands.execute(agent, `/yugoo${rawInput}`, [], signal)
  assert.equal(outcome.result.kind, 'success')
  assert.equal(await ctx.commands.execute(agent, `/design${rawInput}`, [], signal), undefined)
  assert.equal(await ctx.commands.execute(agent, '/design', [], signal), undefined)
  assert.deepEqual(calls, [{ agent, input: rawInput, signal }])
  assert.deepEqual(events.filter(event => event.type === 'command/run').map(event => event.data.name), ['yugoo'])
  assert.equal(events.filter(event => event.type === 'command/done').length, 1)
  assert.equal(messages.length, 1)
  assert.equal(await ctx.commands.execute(agent, '/yugoostatus', [], signal), undefined)
})

test('native project entry steers the main agent without becoming a GRA business requirement', async t => {
  const { recentHumanContext } = await import('../src/dsh-advisory-context.ts')
  let selection = 'changed'
  const {ctx, agent, messages} = await nativeCommands(t, {executeProjectCommand: async () => ({
    kind: 'success', text: 'opened', conversationPrompt: 'Open receipt', projectEntrySelection: selection,
  })})
  const signal = new AbortController().signal
  const history = [{ type: 'user/message', data: {source: {kind: 'user'}, content: [{type: 'text', text: 'Old project request'}]} }]
  agent.session.events = history
  await ctx.commands.execute(agent, '/yugoo open B', [], signal)
  const receipt = messages.at(-1)
  assert.equal(receipt.content[0].text, 'Open receipt')
  assert.deepEqual(receipt.source, {kind: 'yugoo-design', form: 'project-entry', selection: 'changed'})
  history.push({type: 'user/message', data: receipt})
  assert.equal(recentHumanContext(agent), undefined)
  const direct = text => ({type: 'user/message', data: {source: {kind: 'user'}, content: [{type: 'text', text}]}})
  const entry = history.at(-1)
  assert.equal(recentHumanContext({session: {events: [{type: 'turn/start'}, direct('Keep resident permissions'), entry]}}), 'Keep resident permissions')
  assert.equal(recentHumanContext({session: {events: [{type: 'turn/start'}, direct('Previous project brief'), {type: 'turn/end'}, entry]}}), undefined)
  history.push({type: 'user/message', data: {source: {kind: 'user'}, content: [{type: 'text', text: 'Open receipt'}]}})
  selection = 'unchanged'
  await ctx.commands.execute(agent, '/yugoo open B', [], signal)
  history.push({type: 'user/message', data: messages.at(-1)})
  assert.equal(recentHumanContext(agent), 'Open receipt', 'even identically worded direct human input survives an idempotent open')
})

test('a native task command retains its literal input and never loans the method to the human', async t => {
  const { recentHumanContext } = await import('../src/dsh-advisory-context.ts')
  const { designDirectUserInputCount } = await import('../src/dsh-session-events.ts')
  const { renderDesignClarityUserContext } = await import('../src/design-clarity-context.ts')
  const generated = 'Generated method and project metadata'
  const { ctx, agent, messages } = await nativeCommands(t, { executeProjectCommand: async (_agent, input) => ({
    kind: 'success', text: 'ok', conversationPrompt: generated,
    ...(/^(migrate|reconstruct) /.test(input.trim()) ? { projectEntrySelection: 'changed' } : {}),
  }) })
  for (const command of ['migrate /旧 项目', 'reconstruct /src/Team example', 'compose_spec keep Δ', 'kit My Kit']) {
    const task = '/yugoo ' + command
    await ctx.commands.execute(agent, task, [], new AbortController().signal)
    const message = messages.at(-1)
    assert.equal(message.content[0].text, generated)
    assert.equal(message.source.kind, 'yugoo-design')
    const call = callId => ({ type: 'tool/call', data: { name: 'run_design_skill', callId, arguments: '{}' } })
    const human = text => ({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
    const session = { events: [{ type: 'turn/start' }, human('Earlier project'), call('previous'),
      { type: 'turn/end' }, { type: 'turn/start' }, { type: 'user/message', data: message }] }
    assert.equal(recentHumanContext({ session }), task)
    assert.deepEqual(JSON.parse(renderDesignClarityUserContext(session.events)).messages,
      /^(migrate|reconstruct) /.test(command) ? [task] : ['Earlier project', task])
    assert.equal(designDirectUserInputCount(session), 2)
    session.events.push(human('Continue'), call('current'))
    assert.equal(recentHumanContext({ session }), task, 'a bare continuation does not replace the original task command')
  }
})

test('restored RC3 project receipts require a matching command, successful result and queued message id', async () => {
  const { recentHumanContext } = await import('../src/dsh-advisory-context.ts')
  const result = '已打开设计项目 "Tower" (tower)。root: /project'
  const text = result + '\n\n请确认 Yugoo Design 已正确载入并已进入当前 Design Project，说明当前项目。'
  const user = (id, value) => ({id, role:'user', source:{kind:'user'}, content:[{type:'text', text:value}]})
  const message = (value) => ({type:'user/message', data:value})
  const received = user('receipt-id', text)
  const run = {type:'command/run', data:{commandId:'cmd', name:'yugoo', args:' open tower'}}
  const splice = {type:'agent/inbox/spliced', data:{inserted:[received]}}
  const done = {type:'command/done', data:{commandId:'cmd', kind:'success', text:result}}
  const start = {type:'turn/start'}, end = {type:'turn/end'}
  const read = (...events) => recentHumanContext({session:{events}})
  assert.equal(read(run,splice,start,done,message(received)),undefined)
  assert.equal(read(message(user('earlier','Old brief')),end,run,splice,start,done,message(received)),undefined)
  assert.equal(read(run,splice,start,message(user('author','This turn’s brief')),done,message(received)), 'This turn’s brief')
  assert.equal(read(run,splice,start,done,message(received),message(user('typed',text))),text)
  for (const fragment of [
    [splice,done], [run,done], [run,splice], [run,splice,{...done,data:{...done.data,kind:'error'}}],
    [run,splice,{...done,data:{...done.data,commandId:'other'}}],
    [run,splice,{...done,data:{...done.data,text:'Different project'}}],
    [run,{...splice,data:{inserted:[user('different',text)]}},done],
    [run,{...splice,data:{inserted:[user('receipt-id','other content')]}},done],
    [run,{...splice,data:{inserted:[received,user('other','also typed')]}},done],
    [{...run,data:{...run.data,args:' migrate tower'}},splice,done],
    [{...run,data:{...run.data,commandId:'outer'}},run,splice,done],
  ]) assert.equal(read(...fragment,message(received)),text)
  const reopenText = '设计项目 "Tower" (tower) 已是当前选择。root: /project'
  const reopened = user('reopen',text.replace(result,reopenText))
  assert.equal(read(message(user('a','Keep earlier brief')),end,run,
    {...splice,data:{inserted:[reopened]}},start,{...done,data:{...done.data,text:reopenText}},message(reopened)), 'Keep earlier brief')
})

test('legacy task entries recover the actual command and selection from correlated Host receipts', async () => {
  const { parseDesignCommand, runDesignProjectCommand } = await import('../src/design-project-adapter.ts')
  const { designHumanTurn, designProjectEntry } = await import('../src/dsh-session-events.ts')
  const { recentHumanContext } = await import('../src/dsh-advisory-context.ts')
  const project = { projectId: 'next', name: 'Next', root: '/next' }
  const ctx = {
    projects: {
      inspectReconstructionSource: async sourceRoot => ({ sourceRoot, suggestedProjectName: 'Next' }),
      migrate: async sourceRoot => ({ ...project, sourceRoot, migratedBundles: ['sample'] }),
      list: async () => [], open: async () => project, create: async () => project,
      status: async () => ({ ...project, gitClean: true, lastCheckpoint: 'pin' }),
      snapshot: async () => ({ checkpoint: 'pin' }),
    },
    conversation: {
      current: async () => project, select: async () => ({ revision: 2 }),
      changeMindset: async () => ({ kit: 'sample', version: '1', sourceRevision: 3 }),
    },
  }
  for (const command of ['migrate /old project', 'reconstruct /evidence', 'compose_spec my task', 'kit sample', 'mindset sample']) {
    const result = await runDesignProjectCommand(parseDesignCommand(command), ctx)
    const data = { id: 'receipt', source: { kind: 'user' }, content: [{ type: 'text', text: result.conversationPrompt }] }
    const run = { type: 'command/run', data: { name: 'yugoo', args: ' ' + command, commandId: 'command' } }
    const queued = { type: 'agent/inbox/spliced', data: { inserted: [data] } }
    const done = { type: 'command/done', data: { commandId: 'command', kind: 'success', text: result.text } }
    const start = { type: 'turn/start' }, message = { type: 'user/message', data }
    const events = [run, queued, done, start, message]
    const changed = command.startsWith('migrate ') || command.startsWith('reconstruct ')
    assert.equal(designProjectEntry(events, 4), changed ? 'changed' : 'unchanged')
    assert.deepEqual(designHumanTurn(events, 4, 5).inputs, [{ type: 'command', command }])
    assert.equal(recentHumanContext({ session: { events } }), '/yugoo ' + command)
    for (const unproven of [
      [run, done, start, message],
      [run, queued, { ...done, data: { ...done.data, kind: 'error' } }, start, message],
      [run, queued, done, start, { type: 'user/message', data: { ...data, id: 'typed' } }],
    ]) {
      const turn = designHumanTurn(unproven, unproven.length - 1, unproven.length)
      assert.equal(turn.inputs[0].type, 'direct')
      assert.equal(turn.selectionChanged, false)
    }
  }
})

test('another plugin may keep /design while Yugoo Panel commands use /yugoo', async t => {
  let ownCalls = 0
  const foreign = { name: 'design', description: 'Other plugin', handler: async () => ({ kind: 'success', text: 'foreign' }) }
  const { ctx, agent } = await nativeCommands(t, {
    executeProjectCommand: async () => { ownCalls++; return { kind: 'success', text: 'yugoo' } },
  }, foreign)
  const signal = new AbortController().signal
  assert.equal((await ctx.commands.execute(agent, '/design', [], signal)).result.text, 'foreign')
  assert.equal((await ctx.commands.execute(agent, '/yugoo', [], signal)).result.text, 'yugoo')
  assert.equal(ownCalls, 1)
  assert.equal(ctx.commands.find(agent, 'design').handler, foreign.handler)
})

test('a /yugoo collision fails explicitly and preserves the existing owner', async t => {
  const ctx = new Context()
  await ctx.plugin(CommandRuntime)
  t.after(() => ctx.fiber.dispose())
  const handler = async () => ({ kind: 'success', text: 'foreign' })
  ctx.commands.register({ name: 'yugoo', description: 'Another owner', handler })
  assert.throws(() => DesignService.prototype.registerProjectCommands.call({}, ctx.commands), /cannot register \/yugoo/)
  assert.equal(ctx.commands.find({ ctx }, 'yugoo').handler, handler)
  assert.equal(ctx.commands.find({ ctx }, 'design'), undefined)
})

test('registration attempts only yugoo and preserves host failure as the cause', () => {
  const names = []
  const error = new Error('host registry unavailable')
  const commands = { register: definition => {
    names.push(definition.name)
    throw error
  } }
  assert.throws(() => DesignService.prototype.registerProjectCommands.call({}, commands), value => {
    assert.match(value.message, /cannot register \/yugoo/)
    return value.cause === error
  })
  assert.deepEqual(names, ['yugoo'])
  const registered = []
  DesignService.prototype.registerProjectCommands.call({}, { register: definition => {
    registered.push(definition.name)
    return () => {}
  } })
  assert.deepEqual(registered, ['yugoo'])
})

test('branded help preserves project data containing the legacy command spelling', async () => {
  const raw = 'open /projects/design archive /design notes'
  assert.deepEqual(parseDesignCommand(raw), { verb: 'open', argument: '/projects/design archive /design notes' })
  const project = { projectId: 'p', name: 'A /design name', root: '/projects/design archive /design notes' }
  const result = await runDesignProjectCommand(parseDesignCommand('list'), {
    projects: { list: async () => [project] }, conversation: { current: async () => undefined },
  })
  assert.ok(result.text.includes(project.name))
  assert.ok(result.text.includes(project.root))
  const help = await runDesignProjectCommand(parseDesignCommand(''), {
    projects: {}, conversation: { current: async () => undefined },
  })
  assert.match(help.text, /\/yugoo new <name>/)
  assert.match(help.text, /\/yugoo kit <kit>/)
  assert.doesNotMatch(help.text, /\/design new/)
})

test('the sole native entry leaves with its owning scope and never registers design on remount', async t => {
  const root = new Context()
  await root.plugin(CommandRuntime)
  t.after(() => root.fiber.dispose())
  const owner = { executeProjectCommand: async () => ({ kind: 'success', text: 'ok' }) }
  const mount = () => root.plugin(Object.assign(ctx => {
    DesignService.prototype.registerProjectCommands.call(owner, ctx.commands)
  }, { inject: ['commands'] }))
  const agent = { ctx: root }
  const first = mount(); await first
  assert.ok(root.commands.find(agent, 'yugoo'))
  assert.equal(root.commands.find(agent, 'design'), undefined)
  await first.ctx.fiber.dispose()
  assert.equal(root.commands.find(agent, 'yugoo'), undefined)
  assert.equal(root.commands.find(agent, 'design'), undefined)
  const second = mount(); await second
  assert.ok(root.commands.find(agent, 'yugoo'))
  assert.equal(root.commands.find(agent, 'design'), undefined)
})

test('DSH revisit tool uses the selected project journal across conversations', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { DesignJournalRegistry } = await import('../src/design-journal-registry.ts')
  const { registerServiceTools } = await import('../src/service-tools.ts')
  const root = await mkdtemp(join(tmpdir(), 'dsh-revisit-'))
  const journals = new DesignJournalRegistry(project => join(project, 'design_records', 'journal'))
  t.after(async () => { journals.dispose(); await rm(root, {recursive: true, force: true}) })
  const first = {projectId: 'one', root: join(root, 'one')}
  const other = {projectId: 'two', root: join(root, 'two')}
  const service = {
    journals,
    projectRevisit: DesignService.prototype.projectRevisit,
    projectIdentityForAgent: async agent => agent.project,
    serializeProjectMutation: (agent, id, authority, operation) => {
      assert.equal(agent.project.projectId, id)
      assert.equal(authority, 'selection')
      return operation()
    },
  }
  const tools = new Map()
  registerServiceTools({ tools: { register: definition => tools.set(definition.name, definition) } }, service)
  const tool = tools.get('design_revisit')
  const run = async (project, args) => JSON.parse((await tool.execute(args, {agent: {project}})).content)
  const agreement = {id: 'approver', subject: '确定审批人', userIntent: '看完原型再定', source: '用户对话', revisitWhen: '看完原型'}
  const saved = await run(first, {action: 'remember', agreement})
  assert.deepEqual(await run(first, {action: 'read'}), saved)
  assert.deepEqual((await run(other, {action: 'read'})).agreements, [])
  const resolved = await run(first, {action: 'resolve', id: agreement.id,
    expectedRevision: saved.agreements[0].journalRevision, resolution: '用户已选定审批人'})
  assert.deepEqual(resolved.agreements, [])
})
