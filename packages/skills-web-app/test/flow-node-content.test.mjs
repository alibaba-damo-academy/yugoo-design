/** Source-loader contracts. Real browser, save/reopen and Native checks are separate. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile, readdir, stat, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { register } from 'tsx/esm/api'

register()
const { loadDesignBundle } = await import('../../core/src/kit-loader.ts')
const { validatorFromSchemaYaml } = await import('../../core/src/schema.ts')
const { parseValidationYaml, evaluateValidationRules } = await import('../../core/src/validation-rules.ts')
const { renderDeclarativeState } = await import('../../core/src/renderer.ts')
const { localizePanelManifest } = await import('../../core/src/panel-i18n.ts')
const { applyDesignEditToDraft } = await import('../../panel/src/record-state.ts')
const fs = {
  readText: async path => { try { return await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return undefined; throw error } },
  listDir: readdir, isDirectory: async path => (await stat(path)).isDirectory(), realPath: realpath,
}
const rootDir = fileURLToPath(new URL('../bundles/flow_design/', import.meta.url))
const { skill, resources } = await loadDesignBundle(fs, { rootDir, sourceId: 'flow-node-content-test' })
const preview = JSON.parse(resources['reference/preview.json'])
const validate = validatorFromSchemaYaml(skill.metadata.schemaYaml)
const rules = parseValidationYaml(skill.metadata.validationYaml)

test('the actual loader keeps old Flow content valid without adding node records', async () => {
  const legacy = structuredClone(preview); delete legacy.nodes; delete legacy.node_order
  const bytes = JSON.stringify(legacy)
  assert.deepEqual(validate(legacy), { ok: true })
  assert.deepEqual(await evaluateValidationRules(rules, { state: legacy }, 'state'), [])
  assert.equal(JSON.stringify(legacy), bytes)
  assert.ok(resources['reference/artifact-contract.md'].includes('## Step supplements'))
  assert.ok(skill.content.includes('reference/artifact-contract.md#step-supplements'))
  assert.ok(resources['reference/canvas-guide.md'].includes('artifact-contract.md#step-supplements'))
})

test('worked Flow examples load on demand with valid new and accepted state shapes', () => {
  const examples = resources['reference/flow-examples.md']
  assert.ok(skill.content.includes('(reference/flow-examples.md)'))
  assert.ok(resources['reference/artifact-contract.md'].includes('(flow-examples.md)'))
  const samples = [...examples.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]))
  const states = samples.filter(sample => !Array.isArray(sample))
  const lists = samples.filter(Array.isArray)
  assert.equal(lists.length, 1, 'one exception_handling example')
  const [exceptions] = lists
  assert.ok(exceptions.length > 0)
  const withExceptions = structuredClone(preview)
  withExceptions.processes[withExceptions.process_order[0]].exception_handling = exceptions
  assert.deepEqual(validate(withExceptions), { ok: true })
  for (const { scenario, handling } of exceptions) assert.ok(scenario.trim() && handling.trim())
  assert.equal(states.length, 2)
  for (const state of states) {
    assert.deepEqual(validate(state), { ok: true })
    for (const id of state.process_order) {
      const cast = new Set(state.roles.map(role => role.name))
      assert.ok(state.processes[id].stakeholders.every(name => cast.has(name)))
    }
  }
  const [plan, accepted] = states
  assert.equal(plan.processes['P-001'].bpmn_file, null)
  assert.equal(accepted.processes['P-001'].bpmn_file, 'flow_design/P-001.bpmn')
  assert.equal(accepted.nodes['N-001'].process_ref, 'P-001')
})

test('node supplements have exact references and optional meaningful text; shape errors fail', async () => {
  assert.deepEqual(validate(preview), { ok: true })
  for (const field of ['process_ref', 'bpmn_element_ref']) {
    const bad = structuredClone(preview); delete bad.nodes['N-002'][field]
    assert.equal(validate(bad).ok, false)
  }
  const bad = structuredClone(preview); bad.nodes['N-002'].entry_condition = []
  assert.equal(validate(bad).ok, false)
  const minimal = structuredClone(preview)
  minimal.nodes['N-002'] = { process_ref: 'P-001', bpmn_element_ref: 'UserTask_P-PREVIEW-001_2' }
  assert.deepEqual(validate(minimal), { ok: true }, 'blank optional prose does not prevent saving')
  const wrongOrder = structuredClone(preview); wrongOrder.node_order.push('missing')
  assert.ok((await evaluateValidationRules(rules, { state: wrongOrder }, 'state')).some(issue => issue.code === 'flow_design.node_order_invalid'))
})

test('completion locates step supplements at the state root while drafts and diagram-only flows still work', async () => {
  const state = structuredClone(preview)
  const process = state.processes[state.process_order[0]]
  const completionIssues = () => evaluateValidationRules(rules, { state }, 'completion')
  const code = 'flow_design.misplaced_step_supplements'
  const nodes = state.nodes
  const order = state.node_order
  delete state.nodes
  delete state.node_order
  process.custom_field = 'retained'
  assert.equal((await completionIssues()).some(issue => issue.code === code), false)
  for (const [key, value] of [['nodes', nodes], ['node_order', order]]) {
    process[key] = value
    assert.ok((await completionIssues()).some(issue => issue.code === code && issue.message.includes(state.process_order[0])))
    assert.equal((await evaluateValidationRules(rules, { state }, 'state')).some(issue => issue.code === code), false)
    delete process[key]
  }
  Object.assign(state, { nodes, node_order: order })
  assert.equal((await completionIssues()).some(issue => issue.code === code), false)
  assert.equal(process.custom_field, 'retained')
})

test('editing a retained orphan uses the same canonical record and preserves parent/unknown content', () => {
  const original = structuredClone(preview)
  original.nodes['saved-orphan'] = { process_ref: 'removed-process', bpmn_element_ref: 'removed-element',
    activity: 'Saved explanation', remarks: 'Unknown mapping', source_refs: { original: { source: 'saved-source', locator: '/step' } } }
  original.node_order.push('saved-orphan')
  const beforeParent = JSON.stringify(original.processes)
  const result = applyDesignEditToDraft(original, skill.metadata.panelManifest, {
    section: 'nodes', record: 'saved-orphan', field: 'remarks', value: 'Preserved pending mapping',
  })
  assert.equal(result.nodes['saved-orphan'].remarks, 'Preserved pending mapping')
  assert.deepEqual(result.nodes['saved-orphan'].source_refs, original.nodes['saved-orphan'].source_refs)
  assert.equal(JSON.stringify(result.processes), beforeParent)
  assert.deepEqual(result.nodes['N-001'], original.nodes['N-001'])
  assert.equal(original.nodes['saved-orphan'].remarks, 'Unknown mapping')
  assert.deepEqual(validate(result), { ok: true })
})

test('node controls and model summary expose the supplements without a second editable topology', () => {
  for (const locale of ['en-US', 'zh-CN']) {
    const panel = localizePanelManifest(skill.metadata.panelManifest, locale)
    assert.equal(panel.ui.diagram.inspector.presentation, 'document')
    assert.ok(Object.values(panel.ui.diagram.inspector.migration).every(value => typeof value === 'string' && !value.startsWith('$t:')))
    const body = panel.sections.find(section => section.id === 'processes').form.body
    assert.deepEqual(body.filter(item => item.kind === 'field').map(item => item.field), ['description', 'stakeholders', 'business_rules', 'trigger_hints', 'exception_handling'])
    assert.equal(body.some(item => item.kind === 'group'), false)
    const row = body.find(item => item.kind === 'row')
    assert.deepEqual(row.items.map(item => item.field), ['tier', 'process_type'])
    assert.equal(panel.fields.find(field => field.key === 'business_rules').control, 'list')
    assert.ok(!panel.fields.some(field => ['system_responsibilities', 'key_features'].includes(field.key)))
    const fields = panel.fields.filter(field => field.applies_to?.includes('nodes'))
    assert.equal(fields.some(field => ['title', 'name', 'role', 'node_kind', 'next'].includes(field.key)), false)
    assert.ok(fields.every(field => !field.label.startsWith('$t:')))
    assert.ok(fields.filter(field => !field.hidden).every(field => !field.readonly && !field.required))
    assert.ok(fields.filter(field => ['process_ref', 'bpmn_element_ref'].includes(field.key)).every(field => field.hidden && field.readonly))
  }
  const summary = renderDeclarativeState(preview, skill).join('\n')
  assert.ok(summary.includes('N-001'))
  assert.ok(summary.includes(preview.nodes['N-001'].activity))
  assert.ok(summary.includes(preview.nodes['N-002'].exit_condition))
  assert.ok(summary.indexOf('N-001') < summary.indexOf('N-002'))
})

test('the loaded method and reconstruction contract share product scope without count or platform exclusions', () => {
  assert.match(skill.content, /reference\/artifact-contract\.md#product-boundary-and-process-granularity/)
  const contract = resources['reference/artifact-contract.md']
  const scope = contract.split('## Product boundary and process granularity\n')[1]?.split('\n## ')[0]
  assert.ok(scope, 'the shared resource must carry the method for reconstruction as well as forward design')
  assert.match(scope, /independently meaningful triggers or outcomes/)
  assert.match(scope, /deployment product[\s\S]*core\nprocess/)
  assert.match(scope, /expense product[\s\S]*not an expense\nprocess/)
  assert.match(scope, /For reconstruction, preserve the observed scenarios/)
  assert.match(scope, /local revision[\s\S]*retain unaffected processes, IDs, BPMN paths/)
  for (const text of [skill.content, contract]) {
    assert.doesNotMatch(text, /typical distribution|if >10 processes|only when >6 processes|10\+ for a simple app|single-user app = 2[–-]4|Those are platform-managed/i)
  }
  assert.equal(skill.execution.handoff, 'none', 'the scope method does not introduce another human handoff')
})

function scopedPlan(count) {
  const process_order = Array.from({ length: count }, (_, index) => `P-${index + 1}`)
  return {
    topic: 'Synthetic independently requested release workflows', epoch: 0,
    roles: [{ id: 'Operator', name: 'Operator' }, { id: 'System', name: 'System' }],
    processes: Object.fromEntries(process_order.map(id => [id, {
      process_id: id, title: `Requested workflow ${id}`, description: `The product performs the requested operation ${id} and records its outcome.`,
      tier: 'core', process_type: 'linear', stakeholders: ['Operator', 'System'],
      system_responsibilities: ['Perform the selected operation and record its result'],
      trigger_hints: [], key_features: [], business_rules: [], exception_handling: [], bpmn_file: null,
    }])),
    process_order,
  }
}

test('one process and more than ten core processes remain representable without relaxing completion', async () => {
  for (const count of [1, 12]) {
    const state = scopedPlan(count)
    assert.deepEqual(validate(state), { ok: true })
    assert.deepEqual(await evaluateValidationRules(rules, { state }, 'state'), [])
    const incomplete = await evaluateValidationRules(rules, { state }, 'completion')
    assert.equal(incomplete.filter(issue => issue.code === 'flow_design.incomplete').length, count,
      'every selected process still owes its accepted BPMN reference')
    assert.equal(state.process_order.length, count, 'validation does not truncate the requested scope')
  }
  const empty = scopedPlan(0)
  assert.ok((await evaluateValidationRules(rules, { state: empty }, 'state')).some(issue => issue.code === 'flow_design.empty_plan'))
})

test('a deployment product uses the existing BPMN responsibility and endpoint checks', () => {
  const state = scopedPlan(1)
  const processRecord = state.processes['P-1']
  processRecord.title = 'Deploy the selected release'
  processRecord.description = 'An operator selects a release and environment; the deployment product deploys it and records the result.'
  processRecord.system_responsibilities = ['Deploy the selected release and record its result']
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" targetNamespace="https://example.test/deployment">
  <bpmn:process id="Process_P-1" isExecutable="false">
    <bpmn:laneSet id="LaneSet_P-1_1">
      <bpmn:lane id="Lane_P-1_Operator" name="Operator">
        <bpmn:flowNodeRef>StartEvent_P-1_1</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>UserTask_P-1_1</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="Lane_P-1_System" name="System">
        <bpmn:flowNodeRef>ServiceTask_P-1_1</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>EndEvent_P-1_1</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="StartEvent_P-1_1" />
    <bpmn:userTask id="UserTask_P-1_1" name="Select release and environment" />
    <bpmn:serviceTask id="ServiceTask_P-1_1" name="Deploy release and record result" />
    <bpmn:endEvent id="EndEvent_P-1_1" name="Deployment result recorded" />
    <bpmn:sequenceFlow id="SequenceFlow_P-1_1" sourceRef="StartEvent_P-1_1" targetRef="UserTask_P-1_1" />
    <bpmn:sequenceFlow id="SequenceFlow_P-1_2" sourceRef="UserTask_P-1_1" targetRef="ServiceTask_P-1_1" />
    <bpmn:sequenceFlow id="SequenceFlow_P-1_3" sourceRef="ServiceTask_P-1_1" targetRef="EndEvent_P-1_1" />
  </bpmn:process>
</bpmn:definitions>`
  const script = fileURLToPath(new URL('../bundles/flow_design/scripts/bpmn-validator.mjs', import.meta.url))
  const run = content => spawnSync(process.execPath, [script, 'validate-bpmn-file'], {
    encoding: 'utf8', input: `${JSON.stringify({ process_id: 'P-1', process: processRecord, roles: state.roles })}\n${content}`,
  })
  const valid = run(xml)
  assert.equal(valid.status, 0, valid.stdout || valid.stderr)
  assert.deepEqual(JSON.parse(valid.stdout), { valid: true, diagnostics: [] })
  const dangling = run(xml.replace('targetRef="ServiceTask_P-1_1"', 'targetRef="Missing_P-1_1"'))
  assert.equal(dangling.status, 1, dangling.stdout || dangling.stderr)
  assert.match(JSON.parse(dangling.stdout).diagnostics.join('\n'), /Undeclared ids referenced by flows: Missing_P-1_1/)
})
