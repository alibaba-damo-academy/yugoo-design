import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { experienceFreshness } from '../src/experience-view.ts'

// Guidance contract checks, not proof of a model answer or a live Host action.
const progression = await readFile(new URL('../src/design-core-prompt.ts', import.meta.url), 'utf8')
const service = await readFile(new URL('../src/design-service.ts', import.meta.url), 'utf8')
const scene = service.split('<design_experience>')[1]?.split('</design_experience>')[0]

test('scene action shares the existing optional selector, never a Bundle alias', () => {
  assert.ok(scene)
  assert.match(progression, /Advice review, reminder revisits and scene actions are not Bundle aliases/)
  assert.match(progression, /Scene actions share the next-step choice/)
  assert.doesNotMatch(progression, /preserving that advice option|reserve one option|leaving at most two/)
  assert.match(progression, /an explicitly offered scene's open\/refresh\/create route/)
  assert.doesNotMatch(progression, /sole non-catalog option/)
  assert.match(scene, /existing 'dsh-design-next-step' question/)
  assert.match(progression, /without a competing question or a guaranteed slot/)
  assert.match(scene, /Once the foreground Bundle is complete and the user has left the next action open/)
  assert.match(scene, /Honor a direct request for a scene at any time/)
  assert.match(scene, /An unfinished Bundle retains its own handoff when the user changes focus/)
  assert.doesNotMatch(scene, /preserving the advisory option|preserving that advice option/)
})

test('published identity, artifact availability and source bytes precede readiness', () => {
  assert.match(scene, /actual published scenarios\/<id>\/view\.json index/)
  assert.match(scene, /referenced section artifacts exist/)
  assert.match(scene, /title and purpose to judge relevance/)
  assert.match(scene, /hashes of the current original source bytes/)
  assert.match(scene, /never compare them with a Git commit/)
  assert.match(scene, /Invalid indexes or missing artifacts are unavailable/)
})

test('current, stale and unknown retain the existing freshness meaning', () => {
  const view = { sourceVersions: { 'intent/intent.json': 'captured' } }
  assert.deepEqual(experienceFreshness(view, { 'intent/intent.json': 'captured' }), { status: 'current', changed: [] })
  for (const files of [{}, { 'intent/intent.json': 'changed' }]) {
    assert.deepEqual(experienceFreshness(view, files), { status: 'stale', changed: ['intent/intent.json'] })
  }
  assert.deepEqual(experienceFreshness(view), { status: 'unknown', changed: [] })
  assert.match(scene, /freshness is unknown and offer only a qualified revisit/)
  assert.match(scene, /old scene remains available to revisit as an old version/)
})

test('absent scenes and selected actions do not invent readiness or product authority', () => {
  assert.match(scene, /no applicable published view exists, never label an experience as ready/)
  assert.match(scene, /otherwise omit the scene action/)
  assert.match(scene, /not a Bundle id or executable instruction/)
  assert.match(scene, /authorizes only that bounded derived view/)
  assert.match(scene, /does not authorize product edits/)
  assert.match(scene, /Never automatically run these actions on recommendation/)
  assert.match(scene, /merely replace source fingerprints/)
  assert.match(scene, /disclose the limitation without fabricating a successful view/)
  assert.match(scene, /owning design and refreshing a derived scene remain distinct outcomes/)
})
