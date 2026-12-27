import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createManagedReviewScheduler } from '../src/managed-reviews.mjs'
import { createCompanionReviews } from '../src/reviews.mjs'
import { fixture, threadId } from './fixture.mjs'

const until = async check => {
  for (let i = 0; i < 1000; i++) { if (await check()) return; await delay(10) }
  assert.fail('Managed reviews did not settle')
}

for (const phase of ['queued', 'running']) test(`managed requestDue adds only missing profiles while grounding is ${phase}`, async () => {
  const gate = Promise.withResolvers(), claims = [], errors = []
  let held = phase === 'queued'
  const scheduler = createManagedReviewScheduler({
    project: { project: { metadata: { id: 'project' } }, readWorkspace: async () => ({ checkpoint: 'a'.repeat(40) }) },
    reviews: {
      reviewRevision: async workspace => workspace,
      readReviewStatus: async () => [],
      claimManagedReview: async ({ profile, userContext }) => {
        claims.push([profile, userContext])
        if (profile === 'grounding') await gate.promise
        return null
      },
    },
    getFeedback: async () => ({ waitForChange: held }),
    onError: error => errors.push(error),
  })
  const investigationFocus = { projectId: 'project', taskId: 'same-task', paths: ['design_files/facts.json'] }
  const request = async (profiles, userContext) => (await scheduler.requestDue({ profiles, userContext, investigationFocus })).outcome
  const untilClaims = async count => {
    for (let i = 0; i < 100 && claims.length < count; i++) await delay(5)
    assert.equal(claims.length, count)
  }
  try {
    assert.equal(await request(['grounding'], 'First'), 'accepted')
    if (!held) await untilClaims(1)
    assert.equal(await request(['alignment'], 'Second'), 'accepted')
    assert.equal(await request(['grounding', 'alignment'], 'Replay'), 'noop')
    assert.equal(await request(['reflection', 'alignment'], 'Third'), 'accepted')
    held = false
    gate.resolve()
    await scheduler.resumePending()
    await untilClaims(3)
    assert.deepEqual(claims.sort(), [['alignment', 'Second'], ['grounding', 'First'], ['reflection', 'Third']])
    assert.deepEqual(errors, [])
  } finally { gate.resolve(); await scheduler.close() }
})

test('managed A → B → A on one checkpoint claims only the latest pending alignment', async () => {
  const f = await fixture()
  const project = f.server.project, gate = Promise.withResolvers(), claims = [], errors = []
  const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, managedExecution: true })
  const claim = reviews.claimManagedReview
  reviews.claimManagedReview = async params => {
    const request = await claim(params)
    claims.push([params.profile, params.userContext, !!request])
    return request
  }
  let started = false
  const scheduler = createManagedReviewScheduler({ project, reviews, onError: error => errors.push(error),
    execute: async () => {
      if (started) return { result: { schemaVersion: 1, questions: [] } }
      started = true
      await gate.promise
      return { result: { schemaVersion: 1, inconsistencies: [] } }
    },
  })
  const request = async (taskId, userContext, profiles) => scheduler.requestDue({ profiles, userContext,
    investigationFocus: { projectId: project.project.metadata.id, taskId, paths: ['design_files/smart_questions/smart_questions.json'] },
  })
  try {
    await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'focus-return' })
    assert.equal((await request('A', 'first', ['grounding', 'alignment'])).outcome, 'accepted')
    await until(() => started)
    assert.equal((await request('B', 'second', ['alignment'])).outcome, 'accepted')
    assert.equal((await request('A', 'third', ['alignment'])).outcome, 'accepted')
    const pending = await reviews.publicationQueue((_q, state) => state)
    assert.deepEqual(pending.activePublication.remainingProfiles, [])
    assert.deepEqual(pending.agentPublications.map(item => item.context), ['third'])
    gate.resolve()
    await until(() => reviews.publicationQueue((_q, state) => !state.activePublication && !state.agentPublications.length))
    assert.deepEqual(claims, [['grounding', 'first', true], ['alignment', 'third', true]])
    assert.deepEqual(errors, [])
  } finally { gate.resolve(); await scheduler.close(); await f.close() }
})

test('a covered focus retires only replaceable work at its checkpoint, while a clarity-only request leaves it intact', async () => {
  const checkpoint = 'a'.repeat(40), focus = { projectId: 'project', taskId: 'A', paths: ['design_files/facts.json'] }
  const other = { checkpoint, dispatchSource: 'agent-initiative', investigationFocus: { ...focus, taskId: 'B' } }
  const retained = [{ ...other, manualRequestId: 'manual' }, { ...other, dispatchSource: 'explicit-publication' },
    { ...other, dispatchSource: undefined }, { ...other, checkpoint: 'b'.repeat(40) }]
  const state = { activePublication: { ...other, runningProfile: 'grounding', remainingProfiles: ['alignment'] },
    agentPublications: [...retained, { ...other, dispatchSource: 'automatic-publication' }] }
  const scheduler = createManagedReviewScheduler({
    project: { project: { metadata: { id: 'project' } }, readWorkspace: async () => ({ checkpoint }) },
    reviews: {
      reviewRevision: async workspace => workspace,
      readReviewStatus: async () => [{ profile: 'alignment', reviewId: 'claimed', investigationFocus: focus }],
      publicationQueue: async operation => operation({}, state),
    },
  })
  try {
    await scheduler.requestDue({ profiles: ['clarity'] })
    assert.equal(state.agentPublications.length, retained.length + 1)
    assert.deepEqual(state.activePublication.remainingProfiles, ['alignment'])
    assert.equal((await scheduler.requestDue({ profiles: ['alignment'], investigationFocus: focus, userContext: 'Return' })).outcome, 'noop')
    assert.deepEqual(state.agentPublications, retained)
    assert.equal(state.activePublication.runningProfile, 'grounding')
    assert.deepEqual(state.activePublication.remainingProfiles, [])
  } finally { await scheduler.close() }
})

for (const phase of ['before', 'after']) test(`managed A → B → A drops queued B when A already covers alignment (${phase} claim)`, async () => {
  const f = await fixture(), project = f.server.project
  const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, managedExecution: true })
  const gate = Promise.withResolvers(), claims = [], executed = [], errors = []
  let paused = false
  const pause = async () => { paused = true; await gate.promise }
  const claim = reviews.claimManagedReview
  reviews.claimManagedReview = async params => {
    claims.push(params.userContext)
    if (phase === 'before') await pause()
    const request = await claim(params)
    if (phase === 'after') await pause()
    return request
  }
  const scheduler = createManagedReviewScheduler({ project, reviews, onError: error => errors.push(error),
    execute: async ({ prompt }) => {
      executed.push(prompt.match(/"taskId":"([AB])"/)?.[1])
      return { result: { schemaVersion: 1, questions: [] } }
    },
  })
  const request = async (taskId, userContext) => (await scheduler.requestDue({ profiles: ['alignment'], userContext,
    investigationFocus: { projectId: project.project.metadata.id, taskId, paths: ['design_files/smart_questions/smart_questions.json'] },
  })).outcome
  try {
    await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'claimed-focus-return' })
    assert.equal(await request('A', 'first'), 'accepted')
    await until(() => paused)
    assert.equal(await request('B', 'second'), 'accepted')
    assert.equal(await request('A', 'third'), 'noop')
    const pending = await reviews.publicationQueue((_q, state) => state.agentPublications.map(item => item.context))
    gate.resolve()
    await until(() => reviews.publicationQueue((_q, state) => !state.activePublication && !state.agentPublications.length))
    assert.deepEqual({ pending, claims, executed }, { pending: [], claims: ['first'], executed: ['A'] })
    assert.deepEqual(errors, [])
  } finally { gate.resolve(); await scheduler.close(); await f.close() }
})

test('returning to claimed Grounding retires only the competing Grounding and preserves both independent profiles', async () => {
  const f = await fixture(), project = f.server.project
  const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, managedExecution: true })
  const gate = Promise.withResolvers(), calls = [], errors = []
  const claim = reviews.claimManagedReview
  let current
  reviews.claimManagedReview = async params => {
    current = await claim(params)
    if (current?.profile === 'grounding') await gate.promise
    return current
  }
  const results = { grounding: { schemaVersion: 1, inconsistencies: [] }, reflection: { schemaVersion: 1, researchNeeds: [] },
    alignment: { schemaVersion: 1, questions: [] } }
  const scheduler = createManagedReviewScheduler({ project, reviews, onError: error => errors.push(error),
    execute: async () => {
      calls.push([current.profile, current.input.userContextSummary])
      return { result: results[current.profile] }
    },
  })
  const request = async (taskId, profiles) => (await scheduler.requestDue({ profiles, userContext: taskId,
    investigationFocus: { projectId: project.project.metadata.id, taskId, paths: ['design_files/smart_questions/smart_questions.json'] },
  })).outcome
  try {
    await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'independent-focus-return' })
    assert.equal(await request('A', ['grounding', 'reflection']), 'accepted')
    await until(() => current)
    assert.equal(await request('B', ['grounding', 'alignment']), 'accepted')
    assert.equal(await request('A', ['grounding']), 'noop')
    gate.resolve()
    await until(() => reviews.publicationQueue((_q, state) => !state.activePublication && !state.agentPublications.length))
    assert.deepEqual(errors, [])
    assert.deepEqual(calls, [['grounding', 'A'], ['reflection', 'A'], ['alignment', 'B']])
  } finally { gate.resolve(); await scheduler.close(); await f.close() }
})

test('a completed focus is reused when another task is selected but has not claimed its profile', async () => {
  const f = await fixture(), project = f.server.project
  const reviews = createCompanionReviews({ project, stateRoot: f.options.stateRoot, threadId, managedExecution: true })
  const selected = Promise.withResolvers(), gate = Promise.withResolvers(), calls = [], errors = []
  const claim = reviews.claimManagedReview
  let current
  reviews.claimManagedReview = async input => {
    if (input.userContext === 'B') { selected.resolve(); await gate.promise }
    current = await claim(input)
    return current
  }
  const scheduler = createManagedReviewScheduler({ project, reviews, onError: error => errors.push(error),
    execute: async () => {
      calls.push(current.input.userContextSummary)
      return { result: { schemaVersion: 1, questions: [] } }
    },
  })
  const request = taskId => scheduler.requestDue({ profiles: ['alignment'], userContext: taskId,
    investigationFocus: { projectId: project.project.metadata.id, taskId, paths: ['design_files/smart_questions/smart_questions.json'] },
  })
  const settled = () => until(() => reviews.publicationQueue((_q, s) => !s.activePublication && !s.agentPublications.length))
  try {
    await project.savePanel({ skill: 'smart_questions', state: { questions: {} }, eventId: 'covered-return' })
    await request('A')
    await settled()
    await request('B')
    await selected.promise
    await request('C')
    await request('A')
    gate.resolve()
    await settled()
    assert.deepEqual(errors, [])
    assert.deepEqual(calls, ['A'])
    assert.equal(await reviews.publicationQueue((_q, s) => Object.keys(s.requests).length), 1)
  } finally { gate.resolve(); await scheduler.close(); await f.close() }
})
