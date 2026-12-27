import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { register } = await import('tsx/esm/api'); register()
const { renderAdvisoryReviewMemory, suppressRepeatedAdvisoryItems } = await import('../src/advisory-review-memory.ts')
const { renderDesignReviewDepth } = await import('../src/design-review-depth.ts')
const { DesignAdvisoryJournal } = await import('../src/design-advisory-journal.ts')
const { DesignJournalStorage } = await import('../src/design-journal-storage.ts')
const { parseDesignAdvisory } = await import('../src/design-advisory.ts')
const { officialAdvisoryProfile, OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE, OFFICIAL_ALIGNMENT_PROFILE } = await import('../src/official-advisory-profiles.ts')
const item = {id:'i1',title:'missing permission',detail:'source A lacks permission',references:['a#/permission']}
const advisory = {schemaVersion:1,id:'a1',profile:'design.grounding',attention:'human-review',items:[item]}

function memoryEntry(index, references = [`design_files/example/state.json#/decision-${index}`]) {
  return {
    advisory: parseDesignAdvisory({
      schemaVersion: 1, id: `advice-${index}`, profile: 'io.deepseek.design.advisory.alignment/v1',
      resultRef: `result-${index}`, inputs: [{ source: 'design-state', revision: `state-${index}` }],
      kind: 'reminder', attention: 'human-review', summary: 'Clarify the current decision',
      items: [{ id: 'decision', title: `Decision ${index}`, detail: 'Verify the current source.', references }],
      acceptanceInstruction: 'Read the finding before selecting a follow-up.',
      blocksConversation: false, authorizesDesignWrite: false,
    }),
    status: 'accepted', selection: { kind: 'no-action', reason: `Current user decision ${index}`, journalRevision: index + 1 },
    executionStatus: 'completed',
  }
}

function historyRows(text) {
  const [, data, guidance] = text.split('\n')
  const rows = JSON.parse(data)
  const prefix = 'Shared input pins applying to every record above: '
  if (guidance?.startsWith(prefix)) {
    const suffix = JSON.parse(guidance.slice(prefix.length))
    for (const row of rows) row.inputs = [...row.inputs, ...suffix].sort((a, b) => a.source < b.source ? -1 : a.source > b.source ? 1 : 0)
  }
  return rows
}

test('shared history pins reconstruct each selected record in order, including divergent revisions', () => {
  const shared = [{ source: 'design-project', revision: 'p'.repeat(64) }, { source: 'kit', revision: 'web' }]
  const entries = [1, 2, 3].map(i => {
    const entry = memoryEntry(i)
    return { ...entry, advisory: { ...entry.advisory, inputs: [shared[0], ...entry.advisory.inputs, shared[1]] } }
  })
  const memory = renderAdvisoryReviewMemory(entries)
  const prefix = 'Shared input pins applying to every record above: '
  const instruction = memory.split('\n')[2]
  assert.ok(instruction.startsWith(prefix))
  assert.deepEqual(JSON.parse(instruction.slice(prefix.length)), shared)
  for (const [i, row] of historyRows(memory).entries()) {
    assert.deepEqual(row.inputs, entries[i].advisory.inputs)
    assert.equal(row.selection.reason, entries[i].selection.reason)
  }
  const changed = { ...entries[1].advisory, inputs: [...shared].reverse() }
  assert.doesNotMatch(renderAdvisoryReviewMemory([{ ...entries[1], advisory: changed }, entries[0]]), /Shared input pins applying/)
  const oversized = { ...entries[1].advisory, items: [{ ...item, references: ['x'.repeat(50_000)] }] }
  assert.doesNotMatch(renderAdvisoryReviewMemory([entries[0], { ...entries[1], advisory: oversized }]), /Shared input pins applying/)
})

test('a pending proposal on an earlier design cannot cover a new finding in either Host', () => {
  for (const source of ['design-revision', 'design-worktree']) {
    const pin = revision => ({source, revision})
    const proposals = ['old', 'now'].map((revision, i) => ({
      status: 'pending', publicationId: 'pub-' + i,
      advisory: {...memoryEntry(i + 1).advisory, inputs: [pin(revision)]},
    }))
    const memory = renderAdvisoryReviewMemory(proposals, {pins: [pin('now')]})
    const rows = historyRows(memory)
    assert.deepEqual(rows.map(r => r.currentPendingCard), [false, true])
    assert.deepEqual(rows.map(r => r.stillOffered), [true, true])
    assert.deepEqual(rows.map(r => r.status), ['pending', 'pending'])
    assert.deepEqual(rows[0].items[0].references, proposals[0].advisory.items[0].references)
    assert.match(memory, /research plan/)
    const historical = renderAdvisoryReviewMemory(proposals.slice(0, 1), {pins: [pin('now')]})
    assert.equal(historyRows(historical)[0].stillOffered, true)
    assert.match(historical, /stillOffered=true.*same unresolved choices/i)
    assert.match(historical, /correct an earlier mistake or raise a distinct decision/i)
    assert.match(historical, /new evidence/i)
    assert.match(memory, /omit findings that only repeat/i)
    assert.match(historical, /accepted unanswered question/)
    assert.deepEqual(historyRows(renderAdvisoryReviewMemory(proposals, {pins: [pin('old')]})).map(r => r.currentPendingCard), [true, false])
  }
})

test('automatic review identifies current pending cards across profiles without reviving superseded cards', () => {
  const profile = String(OFFICIAL_ALIGNMENT_PROFILE)
  const pending = (id, role = profile) => {
    const entry = memoryEntry(id)
    return {advisory: {...entry.advisory, profile: role}, status: 'pending'}
  }
  const old = pending(1), current = pending(2), other = pending(3, String(OFFICIAL_GROUNDING_PROFILE))
  const entries = [old, current, other]
  const render = (rows, limit) => renderAdvisoryReviewMemory(rows, {profile, maxSuggestions: limit})
  const markers = text => JSON.parse(text.split('\n')[1]).filter(r => r.currentPendingCard).map(r => r.id)
  const text = render(entries, 2)
  assert.deepEqual(markers(text), [current.advisory.id, other.advisory.id])
  const rows = historyRows(text)
  assert.deepEqual(rows.map(r => r.currentPendingCard), [false, true, true])
  assert.deepEqual(rows.map(r => r.stillOffered), [false, true, true])
  assert.deepEqual(rows.map(r => r.status), ['pending', 'pending', 'pending'])
  assert.deepEqual(rows[0].items[0].references, old.advisory.items[0].references)
  assert.match(text, /pending.*not a user decision/i)
  assert.match(text, /false.*does not cover.*finding/)
  assert.doesNotMatch(text, /deferral postpones|still-valid rejection|accepted suggestion is not/)
  assert.match(text, /repeat those same unresolved choices/)
  assert.match(text, /correct an earlier mistake or raise a distinct decision/)
  assert.deepEqual(markers(render(entries, 1)), [current.advisory.id, other.advisory.id])
  assert.equal(historyRows(render(entries, 1))[1].currentPendingCard, true)
  assert.match(render(entries, 1), /repeat those same unresolved choices/)
  assert.deepEqual(markers(render([old, {...current, status: 'accepted'}], 5)), [])
  assert.doesNotMatch(render([old, {...current, status: 'accepted'}], 5), /stillOffered=true/)
  assert.deepEqual(markers(renderAdvisoryReviewMemory(entries)), [current.advisory.id, other.advisory.id])
  assert.match(renderAdvisoryReviewMemory(entries), /currentPendingCard/)
  const grounding = renderAdvisoryReviewMemory(entries, {profile: other.advisory.profile, maxSuggestions: 1})
  assert.deepEqual(markers(grounding), [current.advisory.id, other.advisory.id])
  assert.match(grounding, /Across profiles.*repair that depends on its answer/)
  assert.match(grounding, /newly documented answer.*keep independent issues/)
  const oversized = pending(4)
  oversized.advisory.items = [{...oversized.advisory.items[0], references: ['x'.repeat(50_000)]}]
  const clipped = render([oversized], 5)
  assert.deepEqual(markers(clipped), [])
  assert.equal(historyRows(clipped)[0].stillOffered, undefined)
  assert.doesNotMatch(clipped, /only finding repeats the same unresolved choice/)
})

test('memory budget keeps the newest complete records and their current dispositions', () => {
  const entries = Array.from({ length: 64 }, (_, index) => memoryEntry(index,
    Array.from({ length: 6 }, (_, ref) => `design_files/example/state.json#/objects/${'context/'.repeat(12)}${index}-${ref}`)))
  const before = structuredClone(entries)
  const payload = renderAdvisoryReviewMemory(entries).split('\n')[1]
  const records = JSON.parse(payload)
  assert.ok(payload.length <= 48_000)
  assert.ok(records.length > 0 && records.length < entries.length, 'older records are omitted when complete recent records fill the budget')
  assert.deepEqual(records.map(record => record.id), entries.slice(-records.length).map(entry => entry.advisory.id))
  assert.deepEqual(records.at(-1).selection, entries.at(-1).selection)
  assert.deepEqual(records.at(-1).items, entries.at(-1).advisory.items.map(({ id, title, references }) => ({ id, title, references })))
  assert.deepEqual(entries, before, 'context budgeting never edits the complete durable advice')
})

test('oversized memory records retain disposition metadata and disclose omitted locators', () => {
  const references = Array.from({ length: 128 }, (_, ref) => `design_files/example/state.json#/${'context/'.repeat(45)}${ref}`)
  const newest = memoryEntry(1, references)
  newest.selection.reason = 'Keep the user’s current decision; {{saved_example}} remains literal.'
  const entries = [memoryEntry(0), newest]
  const before = structuredClone(entries)
  const payload = renderAdvisoryReviewMemory(entries).split('\n')[1]
  const records = JSON.parse(payload)
  assert.ok(payload.length <= 48_000)
  const record = records.at(-1)
  for (const key of ['id', 'profile']) assert.equal(record[key], newest.advisory[key])
  for (const key of ['status', 'selection', 'executionStatus']) assert.deepEqual(record[key], newest[key])
  assert.equal(record.items, undefined, 'oversized item locators are omitted rather than cut mid-JSON')
  assert.equal(record.inputs, undefined)
  assert.match(record.omittedDetails, /main Agent.*design_read_review_action/)
  assert.deepEqual(entries, before)
})

test('memory budget retains the existing 64-record bound and chronological order', () => {
  const entries = Array.from({ length: 70 }, (_, index) => memoryEntry(index))
  const records = JSON.parse(renderAdvisoryReviewMemory(entries).split('\n')[1])
  assert.deepEqual(records.map(record => record.id), entries.slice(-64).map(entry => entry.advisory.id))
})
test('pending and rejected exact findings are fenced, while new evidence and profiles survive',()=>{
  for(const status of ['pending','deferred','rejected']) {
    const entries=[{advisory,status}]
    assert.equal(suppressRepeatedAdvisoryItems({...advisory,id:'new'},entries).items.length,0)
    assert.equal(suppressRepeatedAdvisoryItems({...advisory,items:[{...item,detail:'source B newly proves impact'}]},entries).items.length,1)
    assert.equal(suppressRepeatedAdvisoryItems({...advisory,profile:'design.alignment'},entries).items.length,1)
  }
  assert.equal(suppressRepeatedAdvisoryItems(advisory,[{advisory,status:'accepted'}]).items.length,1)
})
test('mixed findings keep their atomic action; changed actions are not discarded',()=>{
  const v2={...advisory,schemaVersion:2,actionSpec:{kind:'none'}}
  const entries=[{advisory:v2,status:'rejected'}]
  const mixed={...v2,items:[item,{...item,id:'i2',detail:'different evidence'}]}
  assert.equal(suppressRepeatedAdvisoryItems(mixed,entries),mixed)
  const changed={...v2,actionSpec:{kind:'bundle-revisions',commands:[]}}
  assert.equal(suppressRepeatedAdvisoryItems(changed,entries),changed)
})
test('review history preserves disposition locators without injecting past machine findings or repairs', () => {
  const entries = ['pending', 'deferred', 'rejected', 'accepted'].map(status => ({
    advisory: { ...advisory, id: status, inputs: [{ source: 'design-state', revision: 'state-1' }],
      items: [{ ...item, detail: 'Rewrite the confirmed decision to match the derived diagram',
        rationale: 'The diagram must be authoritative because it is detailed' }],
      acceptanceInstruction: 'Apply the old proposed repair', actionSpec: { kind: 'none' } },
    status, executionStatus: status === 'accepted' ? 'ready' : undefined,
  }))
  const before = structuredClone(entries)
  const memory = renderAdvisoryReviewMemory(entries)
  const records = historyRows(memory)
  assert.deepEqual(records, entries.map(entry => ({
    id: entry.advisory.id, profile: entry.advisory.profile, status: entry.status,
    ...(entry.status === 'pending' ? { currentPendingCard: false, stillOffered: false } : {}),
    items: [{ id: item.id, title: item.title, references: item.references }],
    inputs: entry.advisory.inputs,
    ...(entry.executionStatus ? { executionStatus: entry.executionStatus } : {}),
  })))
  assert.deepEqual(entries, before, 'The persisted advice remains complete and unchanged')
  assert.doesNotMatch(memory, /Rewrite the confirmed decision|diagram must be authoritative|Apply the old proposed repair/)
  for (const depth of ['light', 'standard', 'thorough']) {
    const prompt = `${renderDesignReviewDepth(depth)}\n${memory}`
    assert.match(prompt, /Publication owns exact duplicate filtering/)
    assert.match(prompt, /acceptance proves neither factual correctness nor repair/)
    assert.match(prompt, /Respect a still-valid rejection or no-action reason/)
    assert.match(prompt, /recorded Agent choice, not necessarily a direct user statement/)
    assert.doesNotMatch(prompt, /Reuse valid existing advice|reuse the existing ID|Before treating old advice as coverage|Return no new findings when/)
  }
})

test('the handling record owns disposition rules for both native and text review prompts', async () => {
  const { analyzeDshDesignAdvisory } = await import('../src/dsh-advisory-runner.ts')
  const records = [{ ...memoryEntry(7), status: 'deferred', selection: undefined }]
  const empty = renderAdvisoryReviewMemory([])
  const supplied = renderAdvisoryReviewMemory(records)
  for (const [profile, key] of [[OFFICIAL_GROUNDING_PROFILE, 'inconsistencies'],
    [OFFICIAL_REFLECTION_PROFILE, 'researchNeeds'], [OFFICIAL_ALIGNMENT_PROFILE, 'questions']]) {
    const native = officialAdvisoryProfile(profile).prompt
    for (const handlingMemory of [undefined, empty, supplied]) {
      const check = text => {
        assert.match(text, /Do not merge separate action receipts or authorize new writes/)
        assert.doesNotMatch(text, /Reuse the supplied review disposition memory/)
        if (handlingMemory === supplied) {
          assert.equal(text.split(supplied).length, 2)
          assert.equal(text.match(/deferral postpones/g)?.length, 1)
          assert.match(text, /same proposed action and underlying decision/)
          assert.match(text, /Omit that proposal even if unresolved.*empty array/)
          assert.match(text, /Rejection is not proof of repair/)
          assert.match(text, /accepted suggestion is not a fact until the owner files reflect it/)
        } else {
          assert.equal(text.split(empty).length, 2)
          assert.doesNotMatch(text, /deferral postpones|currentPendingCard/)
          assert.doesNotMatch(text, /Omit that proposal/)
        }
      }
      check(native + '\n' + (handlingMemory ?? empty))
      const checkpoint = 'a'.repeat(40)
      const outcome = await analyzeDshDesignAdvisory({
        profile, handlingMemory, parent: {}, provider: 'spawn', design: {},
        input: { schemaVersion: 1, runId: 'run', resultId: 'result', facetRefs: ['smart_questions'],
          pins: [{ source: 'design-commit', revision: checkpoint }] },
        projectRoot: '/project', designFilesRoot: '/project/design_files', reviewCommit: checkpoint,
        signal: new AbortController().signal, stillCurrent: () => true,
      }, {
        async start(_provider, request) {
          check(request.prompt[0].text)
          const bound = request.prepareEvidence({ manifest: { checkpoint, facetRefs: ['smart_questions'] } })
          check(bound.prompt[0].text)
          const structured = { schemaVersion: 1, [key]: [] }
          return { id: 'child', result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {} }
        },
      })
      assert.equal(outcome.status, 'produced')
    }
  }
})

test('official review context keeps a deferred proposal paused without silencing new findings', () => {
  const entry = {
    ...memoryEntry(49), status: 'deferred', selection: undefined, executionStatus: undefined,
  }
  const memory = renderAdvisoryReviewMemory([entry])
  assert.equal(JSON.parse(memory.split('\n')[1])[0].status, 'deferred')
  // This checks delivery of the handling boundary, not a model's judgment.
  // A native reviewer received the disposition but repeated its unchanged
  // research proposal after an unrelated page wording edit.
  for (const id of [OFFICIAL_GROUNDING_PROFILE, OFFICIAL_REFLECTION_PROFILE, OFFICIAL_ALIGNMENT_PROFILE]) {
    for (const depth of ['light', 'standard', 'thorough']) {
      const prompt = `${officialAdvisoryProfile(id).prompt}\n${renderDesignReviewDepth(depth)}\n${memory}`
      assert.match(prompt, /deferral postpones that proposal until explicit user reconsideration or materially new relevant source evidence/)
      assert.match(prompt, /new input revision or unrelated edit alone does not reopen a deferred proposal/)
      assert.match(prompt, /explain the concrete new basis in the existing result fields/)
      assert.match(prompt, /different issue or materially changed current finding must not be withheld/)
      assert.match(prompt, /Pending, deferred and accepted-but-unfinished states do not establish repair/)
      assert.match(prompt, /Publication owns exact duplicate filtering/)
    }
  }
})

test('review memory retains a persisted follow-up choice and its reason after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gra-follow-up-memory-'))
  const value = {
    ...advisory, schemaVersion: 2, profile: 'io.deepseek.design.advisory.alignment/v2',
    resultRef: 'result-a1', inputs: [{ source: 'design-state', revision: 'state-1' }],
    kind: 'reminder', attention: 'human-review', summary: 'Clarify the product goal',
    acceptanceInstruction: 'Review the current need before choosing a follow-up',
    actionSpec: { kind: 'review-choice', profile: 'alignment', entityRefs: ['i1'] },
    blocksConversation: false, authorizesDesignWrite: false,
  }
  try {
    for (const [kind, reason] of [
      ['no-action', 'The user confirmed the current scope and asked to continue with flows. Revisit only if a conflicting need appears.'],
      ['host-question', 'Ask which audience the user wants to prioritize before changing the scope.'],
    ]) {
      const journal = new DesignAdvisoryJournal(new DesignJournalStorage(root))
      await journal.publish(kind, value)
      const [accepted] = await journal.decide(kind, { advisoryId: value.id, decision: 'accepted' })
      const selected = await journal.selectReviewAction(kind, {
        advisoryId: value.id, acceptanceReceiptId: accepted.acceptanceReceiptId, kind, reason,
      })
      const restored = await new DesignAdvisoryJournal(new DesignJournalStorage(root)).list(kind)
      const prompt = renderAdvisoryReviewMemory(restored)
      const [record] = JSON.parse(prompt.split('\n')[1])
      assert.equal(record.status, 'accepted', 'Acceptance is distinct from the follow-up choice')
      assert.deepEqual(record.selection, { kind, reason, journalRevision: selected.selection.journalRevision })
      assert.equal(record.executionStatus, selected.executionStatus)
      const noise = Array.from({length: 65}, (_, i) => ({...memoryEntry(i), publicationId: 'independent-' + i}))
      const bounded = renderAdvisoryReviewMemory([...restored, ...noise], {profile: OFFICIAL_GROUNDING_PROFILE, maxSuggestions: 1})
      assert.equal(historyRows(bounded).some(row => row.id === value.id), kind === 'host-question')
      if (kind === 'host-question') assert.match(bounded, /accepted unanswered question/)
      assert.doesNotMatch(prompt, new RegExp(accepted.acceptanceReceiptId), 'Review memory must not transport executable receipts')
    }
    const prompt = renderAdvisoryReviewMemory([])
    assert.doesNotMatch(prompt, /\[\]|Item titles and references|respect a still-valid rejection/i,
      'an empty journal has no records, item locators or previous rejection to interpret')
    assert.match(prompt, /source-backed correction/)
    assert.match(prompt, /Host-question\/research selection alone does not prove completion/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('journal serializes duplicate publications and restores rejection memory after restart',async()=>{
  const root=await mkdtemp(join(tmpdir(),'gra-memory-'))
  const value=id=>({...advisory,id,profile:'io.deepseek.design.advisory.alignment/v1',resultRef:`${id}-result`,inputs:[{source:'design-state',revision:'state-1'}],kind:'reminder',attention:'human-review',summary:'Check permissions',acceptanceInstruction:'Ask user',blocksConversation:false,authorizesDesignWrite:false})
  try {
    let journal=new DesignAdvisoryJournal(new DesignJournalStorage(root))
    await Promise.all(['first','second'].map(id=>journal.publish('conv',value(id))))
    const entries=await journal.list('conv')
    assert.equal(entries.length,1)
    await journal.decide('conv',{advisoryId:entries[0].advisory.id,decision:'rejected'})
    journal=new DesignAdvisoryJournal(new DesignJournalStorage(root))
    assert.equal((await journal.publish('conv',value('third'))).length,1)
    assert.equal((await journal.publish('conv',{...value('fourth'),items:[{...item,detail:'newly observed evidence'}]})).length,2)
  }finally{await rm(root,{recursive:true,force:true})}
})


// Systemic review: exercise the real publication/fold/currentness composition,
// not a Set helper alone. No Host, model or project files are involved.
async function systemicHistoryFixture() {
  const { currentAdvisorySelection } = await import('../src/advisory-inbox-policy.ts')
  const { deriveAdvisoryStaleness } = await import('../src/design-advisory-events.ts')
  const root = await mkdtemp(join(tmpdir(), 'gra-systemic-history-'))
  const storage = new DesignJournalStorage(root), journal = new DesignAdvisoryJournal(storage)
  const conversation = 'systemic-history', kit = { name: 'sample', version: '1.0' }
  await storage.append(conversation, { type: 'design/kit-selected', data: { kit: kit.name, version: kit.version, operation: 'activate' } })
  let sequence = 0
  return { storage, journal, conversation, async cleanup() { await rm(root, { recursive: true, force: true }) },
    async finding(label, concern = 'permission', userContextSummary, currentBasis) {
      const commit = (++sequence).toString(16).padStart(40, '0')
      const change = await storage.append(conversation, { type: 'design/changed', data: {
        kit: kit.name, version: kit.version, skill: 'rules', origin: 'agent', state: { label }, commit,
      } })
      const input = { schemaVersion: 1, runId: `systemic-${label}`, resultId: 'result', facetRefs: ['rules', 'flow'],
        pins: [{ source: 'design-revision', revision: String(change.revision) },
          { source: 'design-commit', revision: commit }, { source: `kit:${kit.name}`, revision: kit.version }],
        ...(userContextSummary === undefined ? {} : { userContextSummary }) }
      const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
      const output = profile.parseOutput({ schemaVersion: 1, inconsistencies: [{ id: concern,
        title: `Restore ${concern} confirmation`, facets: ['rules/rules.json#/rule', 'flow/flow.json#/step'],
        summary: `The flow bypasses the saved ${concern} confirmation.${currentBasis ? ` ${currentBasis}` : ''}`,
        authoritativeReference: 'rules/rules.json#/rule/authority', correction: `Require ${concern} confirmation on that branch.`,
        affectedFacets: ['flow'] }] })
      const review = profile.project(profile.parseInput(input), output)
      return { input, review, advisory: review.advisories[0], commit, designRevision: change.revision }
    },
    async finish(finding, attemptId) {
      // Same settlement order as DshAdvisoryScheduler.runProfile: publish then
      // record the produced result's itemCount, independently of publication.
      await journal.publishAnalysis(conversation, finding.review)
      await journal.recordReviewCompletion(conversation, {
        profile: finding.advisory.profile, designRevision: finding.designRevision, commit: finding.commit,
        itemCount: finding.advisory.items.length, knowledgeUsed: false, fallbackReason: 'unavailable',
        kit: kit.name, kitVersion: kit.version, vocabularyRevision: 'legacy-unavailable',
        ...(attemptId === undefined ? {} : { attemptId }),
      })
      const read = await storage.read(conversation)
      const current = currentAdvisorySelection(read.snapshot.advisories)
      return { read, current, visible: current.filter(entry => !deriveAdvisoryStaleness(entry.advisory, {
        designRevision: finding.designRevision, kit,
      })) }
    },
  }
}

test('systemic history: A remains offered beside B and an identical A never republishes', async t => {
  const f = await systemicHistoryFixture(); t.after(() => f.cleanup())
  const a = await f.finding('A'), first = await f.finish(a)
  assert.deepEqual(first.current.map(entry => entry.advisory.id), [a.advisory.id])
  const b = await f.finding('B', 'return-reason'), second = await f.finish(b)
  assert.deepEqual(second.current.map(entry => entry.advisory.id), [a.advisory.id, b.advisory.id])
  const memory = renderAdvisoryReviewMemory(second.read.snapshot.advisories, { profile: b.advisory.profile, maxSuggestions: 1 })
  assert.deepEqual(historyRows(memory).map(row => row.currentPendingCard), [true, true])
  const c = await f.finding('C'), third = await f.finish(c)
  assert.deepEqual(c.advisory.items, a.advisory.items)
  assert.deepEqual(third.current.map(entry => entry.advisory.id), [a.advisory.id, b.advisory.id])
  assert.equal(third.read.snapshot.advisories.length, 2)
  assert.equal(third.read.snapshot.reviewCompletions[0].itemCount, 1)
  assert.equal(third.read.snapshot.advisoryPublications.at(-1).itemCount, 1)
  assert.deepEqual(third.visible, [], 'retained old pins must not be presented to the Agent as freshly verified')
})

test('systemic history: reconsideration preserves same-text fences and explains a new basis in existing finding fields', async t => {
  for (const decision of ['deferred', 'rejected']) {
    const f = await systemicHistoryFixture(); t.after(() => f.cleanup())
    const a = await f.finding(`before-${decision}`); await f.finish(a)
    await f.journal.decide(f.conversation, { advisoryId: a.advisory.id, decision })
    const reconsideration = 'Please reconsider the saved permission-confirmation proposal now; I explicitly want to revisit it.'
    const sameText = await f.finding(`same-text-${decision}`, 'permission', reconsideration)
    assert.equal(sameText.input.userContextSummary, reconsideration)
    assert.deepEqual(sameText.advisory.items, a.advisory.items)
    const suppressed = await f.finish(sameText, `same-text-reconsider-${decision}`)
    assert.deepEqual(suppressed.read.snapshot.advisories.map(entry => entry.advisory.id), [a.advisory.id],
      'new user-context and manual identities alone do not explain why an unchanged rejected or deferred finding should reappear')
    const basis = 'The current user explicitly requested reconsideration; the cited rules and flow still exhibit this conflict, so this review revisits the proposal without claiming it was repaired.'
    const c = await f.finding(`explained-${decision}`, 'permission', reconsideration, basis)
    assert.match(c.advisory.items[0].detail, /current user explicitly requested reconsideration/,
      'the existing official finding fields carry the concrete new basis')
    assert.deepEqual(c.advisory.items[0].references, a.advisory.items[0].references)
    const result = await f.finish(c, `explained-reconsider-${decision}`)
    assert.equal(result.read.snapshot.reviewCompletions[0].attemptId, `explained-reconsider-${decision}`)
    assert.deepEqual(result.visible.map(entry => entry.advisory.id), [c.advisory.id])
    assert.equal(result.read.snapshot.advisories.find(entry => entry.advisory.id === a.advisory.id).status, decision,
      'explaining a new finding does not overwrite the historical human disposition')
  }
})

test('systemic history: unrelated commits and ordinary manual checks preserve pending deferred and rejected duplicate fences', async t => {
  for (const decision of ['pending', 'deferred', 'rejected']) {
    const f = await systemicHistoryFixture(); t.after(() => f.cleanup())
    const a = await f.finding(`original-${decision}`); await f.finish(a)
    if (decision !== 'pending') await f.journal.decide(f.conversation, { advisoryId: a.advisory.id, decision })
    const unrelated = await f.finding(`unrelated-${decision}`, 'permission', 'Only adjust the page title; leave this proposal alone.')
    const result = await f.finish(unrelated, `ordinary-manual-${decision}`)
    assert.deepEqual(result.read.snapshot.advisories.map(entry => entry.advisory.id), [a.advisory.id],
      'different checkpoint and manual request identity alone must not reopen a valid old disposition')
    assert.equal(result.read.snapshot.advisories[0].status, decision)
  }
})

test('systemic history: historical deferrals and rejections remain fenced behind a newer distinct publication', async t => {
  for (const decision of ['deferred', 'rejected']) {
    const f = await systemicHistoryFixture(); t.after(() => f.cleanup())
    const a = await f.finding(`historical-${decision}`); await f.finish(a)
    await f.journal.decide(f.conversation, { advisoryId: a.advisory.id, decision })
    const b = await f.finding(`distinct-${decision}`, 'return-reason'), second = await f.finish(b)
    assert.deepEqual(second.current.map(entry => entry.advisory.id), decision === 'deferred' ? [a.advisory.id, b.advisory.id] : [b.advisory.id])
    const c = await f.finding(`same-historical-${decision}`, 'permission', 'Only review the current saved files.')
    const result = await f.finish(c, `ordinary-history-${decision}`)
    assert.deepEqual(result.read.snapshot.advisories.map(entry => entry.advisory.id), [a.advisory.id, b.advisory.id],
      'a newer distinct card does not erase a historical human disposition for this exact unchanged proposal')
    assert.equal(result.read.snapshot.advisories[0].status, decision)
  }
})
