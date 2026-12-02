import test from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { relatedFixture } from './fixtures/related-records.mjs'
import { createRelatedOwnerPort, relatedMediaPath } from '../src/related-record-state.ts'
import { ownerWriteIssue } from '../src/client/owner-eligibility.ts'
import { createPanelSaveBarrier } from '../src/panel-save-barrier.ts'

function harness() {
  const { parent, target, sourceData, targetData } = relatedFixture()
  const owners = { topics: { manifest: parent, definition: stringify(parent), draft: sourceData }, materials: { manifest: target, definition: stringify(target), draft: targetData } }
  const barrier = createPanelSaveBarrier(), h = { owners, current: true, locked: false, writes: [] }
  h.port = createRelatedOwnerPort({ get: owner => owners[owner], current: () => h.current, locked: () => h.locked,
    write: (owner, next) => { h.writes.push({ owner, next }); owners[owner].draft = next }, registerBeforeSave: barrier.register })
  h.context = { sourceOwner: 'topics', sourceSection: 'topics', targetOwner: 'materials', sourceDefinition: owners.topics.definition, nodeId: 'associated', parent: 'b', candidate: '2', targetDefinition: owners.materials.definition }
  h.edit = (field, value) => h.port.edit(h.context, { section: 'candidates', record: '2', field, value })
  return h
}
test('foreign DesignEdit composes on the complete LIVE owner draft, preserves unrelated receipts/order and supports continuous edits', () => {
  const h = harness(), before = structuredClone(h.owners.materials.draft)
  h.edit('observation', 'One'); h.edit('observation', 'Two')
  h.owners.materials.draft = { ...h.owners.materials.draft, external: { unrelated: true } }
  h.edit('decision', 'keep')
  const result = h.owners.materials.draft
  assert.equal(result.body.materials['2'].facts.observation, 'Two')
  assert.equal(result.body.materials['2'].facts.decision, 'keep')
  assert.deepEqual(result.external, { unrelated: true })
  assert.deepEqual(result.receipts, before.receipts); assert.deepEqual(result.material_order, before.material_order)
  assert.deepEqual(result.body.materials.other, before.body.materials.other)
  assert.deepEqual(result.body.materials['2'].provider, before.body.materials['2'].provider)
  assert.deepEqual(h.writes.map(write => write.owner), ['materials', 'materials', 'materials'])
})
test('no foreign lifecycle, alternate record/section/field grant, changed context, owner definition or runtime write', () => {
  for (const corrupt of [h => { h.current = false }, h => { h.locked = true }, h => { h.owners.materials.unavailable = 'Running' },
    h => { h.context.sourceSection = 'elsewhere' }, h => { h.context.targetOwner = 'elsewhere' }, h => { h.context.candidate = 'other' }, h => { h.context.parent = 'a' }, h => { h.context.sourceDefinition = 'old' }, h => { h.context.targetDefinition = 'old' },
    h => { delete h.owners.topics.draft.body.topics.b }, h => { delete h.owners.materials.draft.body.materials['2'] },
    h => { h.owners.materials.manifest.fields.find(f => f.key === 'topic').options_from_panel.section_id = 'elsewhere' }]) {
    const h = harness(); corrupt(h); const before = structuredClone(h.owners.materials.draft)
    assert.throws(() => h.edit('observation', 'Must not land')); assert.deepEqual(h.owners.materials.draft, before); assert.equal(h.writes.length, 0)
  }
  for (const field of ['title', 'topic', 'id', 'file', '__proto__']) { const h = harness(); assert.throws(() => h.edit(field, 'forbidden')); assert.equal(h.writes.length, 0) }
})
test('normal owner conditional clearing is kept, but indirect association/identity/media changes reject atomically', () => {
  const h = harness(), fields = h.owners.materials.manifest.fields
  fields.find(f => f.key === 'observation').visible_when = { field: 'decision', in: ['review'] }
  fields.find(f => f.key === 'observation').clear_when_hidden = true
  h.edit('decision', 'keep')
  assert.equal(h.owners.materials.draft.body.materials['2'].facts.observation, '')
  for (const key of ['topic', 'id', 'file']) {
    const x = harness(), field = x.owners.materials.manifest.fields.find(f => f.key === key)
    field.visible_when = { field: 'decision', in: ['review'] }; field.clear_when_hidden = true
    assert.throws(() => x.edit('decision', 'keep'), /association, identity or media/)
    assert.equal(x.owners.materials.draft.body.materials['2'].facts.decision, 'review')
  }
})
test('media resolution is target-relative and bounded; notes, URLs, sibling owners and path traversal are not grants', () => {
  assert.equal(relatedMediaPath('materials', 'voice-中文.mp3'), 'materials/artifacts/voice-中文.mp3')
  assert.equal(relatedMediaPath('materials', 'materials/artifacts/one.mp4'), 'materials/artifacts/one.mp4')
  for (const value of ['../one.mp4', '/one.mp4', 'https://host/one.mp4', 'a\\one.mp4', '%2e%2e/a.mp4', 'a?x.mp4', undefined, {}])
    assert.equal(relatedMediaPath('materials', value), undefined, String(value))
})
test('owner eligibility preserves latest execution folding and is independent of the UI saving lock', () => {
  const attempt = { skill: 'materials', sequence: 1, invocationId: 'i', attemptId: 'root', role: 'producer', phase: 'working' }
  assert.match(ownerWriteIssue(false, [], [], 'materials'), /read-only/)
  assert.match(ownerWriteIssue(true, [attempt], [], 'materials'), /running/)
  assert.equal(ownerWriteIssue(true, [attempt], [], 'topics'), undefined)
  assert.match(ownerWriteIssue(true, [], [{ skill: 'materials' }], 'materials'), /running/)
  assert.equal(ownerWriteIssue(true, [attempt, { ...attempt, sequence: 2, phase: 'completed' }], [], 'materials'), undefined)
})
test('duplicate authored node IDs cannot redirect an editor to an identical-definition sibling owner', () => {
  const h = harness(), original = h.owners.topics.manifest.ui.children[0].children[0]
  h.owners.other_materials = { ...h.owners.materials, draft: structuredClone(h.owners.materials.draft) }
  const duplicate = { ...structuredClone(original), related: { ...original.related, panel_type: 'other_materials' } }
  h.owners.topics.manifest.ui.children[0].children.push(duplicate)
  h.owners.topics.definition = stringify(h.owners.topics.manifest)
  h.context.sourceDefinition = h.owners.topics.definition
  h.context.targetOwner = 'other_materials'
  const before = structuredClone(h.owners.materials.draft)
  assert.throws(() => h.edit('observation', 'Must not land in first owner'))
  assert.deepEqual(h.owners.materials.draft, before); assert.equal(h.writes.length, 0)
})
