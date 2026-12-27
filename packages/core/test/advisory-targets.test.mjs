import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const { register } = await import('tsx/esm/api'); register()
const { officialAdvisoryProfile, OFFICIAL_GROUNDING_PROFILE, OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_REFLECTION_PROFILE } = await import('../src/official-advisory-profiles.ts')
const { analyzeDshDesignAdvisory, runDshDesignAdvisory } = await import('../src/dsh-advisory-runner.ts')
const { renderDesignReviewDepth } = await import('../src/design-review-depth.ts')
const { dshAdvisoryReviewIdentity } = await import('../src/dsh-advisory-context.ts')
const { validateJsonSchemaValue } = await import('@deepseek-ai/dsh-tools')

const input = {
  schemaVersion: 1, runId: 'target-review', resultId: 'result',
  pins: [{ source: 'design-revision', revision: '1' }],
  facetRefs: ['flow_design', 'business_rules'],
}
const finding = {
  id: 'duplicate', title: 'Remove the duplicate return notification',
  facets: ['flow_design/P-001', 'business_rules/BR-001'],
  summary: 'The process sends the return notification twice.',
  authoritativeReference: 'business_rules/business_rules.json#/rules/BR-001',
  correction: 'Keep the single notification required by the saved rule.',
  affectedFacets: ['flow_design'],
}
const output = item => ({ schemaVersion: 1, inconsistencies: [item] })

test('grounding capture rejects file/entity targets and unknown Bundles without aliasing them', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
  for (const target of ['flow_design/P-001', 'other_kit_bundle']) {
    const value = output({ ...finding, affectedFacets: [target] })
    assert.ok(validateJsonSchemaValue(profile.outputSchema, value).length > 0, target)
    assert.throws(() => profile.parseOutput(value), /exact owning Bundle name/, target)
  }
})

test('grounding schema tells the child each inconsistency needs a nonempty owning target', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
  const description = profile.outputSchema.properties.inconsistencies.items.properties.affectedFacets.description
  assert.match(description, /At least one exact owning Bundle/)
  assert.match(description, /never empty/)
  assert.throws(() => profile.parseOutput(output({ ...finding, affectedFacets: [] })), /expected 1 through 128 items/)
})

test('exact single and multiple Bundle targets preserve their actual evidence references', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
  for (const affectedFacets of [['flow_design'], ['flow_design', 'business_rules']]) {
    const value = output({ ...finding, affectedFacets })
    assert.deepEqual(validateJsonSchemaValue(profile.outputSchema, value), [])
    const advisory = profile.project(input, profile.parseOutput(value)).advisories[0]
    assert.deepEqual(advisory.actionSpec.targets.map(target => target.skillName).sort(), [...affectedFacets].sort())
    assert.deepEqual(advisory.items[0].references, [finding.authoritativeReference, ...finding.facets])
  }
  const another = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, { facetRefs: ['custom_owner'] })
  assert.doesNotThrow(() => another.parseOutput(output({ ...finding, affectedFacets: ['custom_owner'] })))
  assert.throws(() => profile.parseOutput(output({ ...finding, affectedFacets: ['custom_owner'] })), /exact owning Bundle name/)
})

function request(extra = {}) {
  return { profile: OFFICIAL_GROUNDING_PROFILE, input, parent: {}, provider: 'spawn',
    design: {}, projectRoot: '/test-project', designFilesRoot: '/test-project/design_files',
    reviewCommit: 'a'.repeat(40), signal: new AbortController().signal,
    stillCurrent: () => true, ...extra }
}

test('project-relative review keeps one authoritative checkpoint with or without a commit pin', async () => {
  const checkpoint = 'a'.repeat(40)
  for (const pinned of [false, true]) {
    const pins = pinned ? [...input.pins, { source: 'design-commit', revision: checkpoint }] : input.pins
    const outcome = await analyzeDshDesignAdvisory(request({ input: { ...input, pins } }), {
      async start(_provider, captured) {
        assert.equal(captured.reviewCommit, checkpoint)
        const unpinned = { checkpoint, project: 'unbound', kit: { name: 'unbound', version: '1' } }
        const manifest = Object.freeze({ ...unpinned, facetRefs: input.facetRefs })
        const rebound = captured.prepareEvidence({ manifest })
        assert.deepEqual(rebound.discovery, unpinned)
        for (const { prompt } of [captured, rebound]) {
          const text = prompt[0].text
          assert.doesNotMatch(text, /\/test-project/)
          assert.match(text, /project-relative files/)
          assert.equal(text.split(checkpoint).length, 2)
          assert.deepEqual(JSON.parse(text.split('Pinned input:\n')[1].split('\n')[0]).pins, pins)
        }
        return { id: 'child', result: Promise.resolve({ stopReason: 'completed', structured: output(finding) }), async dispose() {} }
      },
    })
    assert.equal(outcome.status, 'produced')
  }
})

for (const [summary, language] of [
  ['检查 Ticket-Q4。', /primary request language/], ['Check Ticket-Q4.', /primary request language/],
  ['Please answer in English and check “国籍”.', /requested language/],
  ['日本語で回答してください。', /requested language/], [undefined, /originals/],
]) test('reuse identifies the actual review method and output language for ' + (summary ?? 'absent user context'), async () => {
  const handlingMemory = 'Independent current review memory'
  const latestChangedSkill = input.facetRefs[0]
  for (const [profile, key] of [[OFFICIAL_GROUNDING_PROFILE, 'inconsistencies'],
    [OFFICIAL_REFLECTION_PROFILE, 'researchNeeds'], [OFFICIAL_ALIGNMENT_PROFILE, 'questions']]) {
    const identity = dshAdvisoryReviewIdentity({}, profile, 'standard', latestChangedSkill, input.facetRefs, { userContext: summary })
    const result = await analyzeDshDesignAdvisory(request({ profile, latestChangedSkill, handlingMemory,
      input: { ...input, userContextSummary: summary } }), {
      async start(_provider, captured) {
        const { prompt, outputSchema } = captured.prepareEvidence({
          manifest: { checkpoint: captured.reviewCommit, facetRefs: input.facetRefs },
        })
        const [criteria, instructions] = prompt[0].text.split('\n\nPinned input:\n')[0].split(`\n${handlingMemory}\n`)
        assert.match(criteria, /text only.*unverified/i)
        assert.match(criteria, /Write each title as a specific proposed action/)
        assert.doesNotMatch(criteria, /Preserve return reasons|Verify the provider's duplicate-delivery|Clarify who may confirm expanded scope/)
        assert.match(instructions, /Investigation strategy:/)
        assert.doesNotMatch(instructions, /Language: Write every natural-language output/)
        assert.match(captured.outputLanguage, language)
        assert.doesNotMatch(captured.outputLanguage, /Ticket-Q4/)
        const stored = { profile, method: { criteria, instructions, outputLanguage: captured.outputLanguage },
          schema: outputSchema, userContext: summary, latestChangedSkill }
        assert.equal(identity, createHash('sha256').update(JSON.stringify(stored)).digest('hex'))
        const structured = { schemaVersion: 1, [key]: [] }
        return { id: 'child', result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {} }
      },
    })
    assert.equal(result.status, 'produced')
  }
})

test('the selected scope supplies coverage and threshold rules once, including after evidence binding', async () => {
  for (const [profile, key] of [[OFFICIAL_GROUNDING_PROFILE, 'inconsistencies'],
    [OFFICIAL_REFLECTION_PROFILE, 'researchNeeds'], [OFFICIAL_ALIGNMENT_PROFILE, 'questions']]) {
    for (const reviewDepth of [undefined, 'light', 'standard', 'thorough']) {
      const scope = renderDesignReviewDepth(reviewDepth ?? 'standard')
      assert.match(scope, /Supplied originals count as reads.*Fetch only missing context beyond visible ranges/)
      assert.match(scope, /none when that threshold is not met/)
      const structured = { schemaVersion: 1, [key]: [] }
      const result = await analyzeDshDesignAdvisory(request({ profile, reviewDepth }), {
        async start(_provider, captured) {
          const rebound = captured.prepareEvidence({ manifest: { checkpoint: captured.reviewCommit, facetRefs: input.facetRefs } })
          for (const { prompt } of [captured, rebound]) {
            const text = prompt[0].text
            assert.equal(text.split(scope).length, 2)
            assert.doesNotMatch(text, /Do not repeat a read merely|Read only missing ranges without overlapping|Return an empty result when the profile-specific threshold/)
            assert.match(text, /relevant dependencies with the bound tools/)
            assert.doesNotMatch(text, /Investigate relevant dependencies with the bound tools\./)
            assert.match(text, /Cite the project-relative files that support each emitted item/)
          }
          return { id: 'child', result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {} }
        },
      })
      assert.equal(result.status, 'produced')
    }
  }
})

test('text-only review retains evidence limits without prescribing unavailable media operations', async () => {
  const { MEDIA_REVIEW_GUIDANCE } = await import('../src/media-review-evidence.ts')
  for (const [profile, key] of [[OFFICIAL_GROUNDING_PROFILE, 'inconsistencies'],
    [OFFICIAL_REFLECTION_PROFILE, 'researchNeeds'], [OFFICIAL_ALIGNMENT_PROFILE, 'questions']]) {
    const native = officialAdvisoryProfile(profile).prompt
    assert.ok(native.includes(MEDIA_REVIEW_GUIDANCE))
    const [before, after] = native.split(MEDIA_REVIEW_GUIDANCE)
    const structured = { schemaVersion: 1, [key]: [] }
    const kit = { name: 'custom', version: '1', contentHash: 'hash', bundles: { custom_owner: '2' } }
    const pins = [...input.pins, { source: 'kit:custom', revision: '1' }]
    const outcome = await analyzeDshDesignAdvisory(request({ profile, input: { ...input, pins } }), {
      async start(_provider, captured) {
        const page = { checkpoint: 'a'.repeat(40), kit, discovery: { count: 9 } }
        const rebound = captured.prepareEvidence({ manifest: { ...page, facetRefs: input.facetRefs } })
        assert.deepEqual(rebound.discovery, page, 'the Kit pin does not convey project overrides or content hashes')
        for (const { prompt } of [captured, rebound]) {
          const text = prompt[0].text
          assert.ok(text.startsWith(before) && text.includes(after))
          assert.doesNotMatch(text, /actual decoded frame PTS|native image tools/)
          assert.match(text, /text only.*unverified.*continue/i)
          assert.match(text, /never.*upload.*model client/i)
        }
        return { id: 'child', result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {} }
      },
    })
    assert.equal(outcome.status, 'produced')
    assert.equal(officialAdvisoryProfile(profile).prompt, native)
  }
})

for (const knowledgeContext of [undefined, 'Bounded stored KAG context']) {
  test(`runner binds the same target contract at capture and final parsing (KAG ${!!knowledgeContext})`, async () => {
    let disposed = 0
    const outcome = await analyzeDshDesignAdvisory(request({ knowledgeContext }), {
      async start(_provider, captured) {
        const invalid = output({ ...finding, affectedFacets: ['flow_design/P-001'] })
        assert.ok(validateJsonSchemaValue(captured.outputSchema, invalid).length > 0)
        assert.throws(() => captured.validateOutput(invalid), /exact owning Bundle name/)
        captured.validateOutput(output(finding))
        return { id: 'test-child', result: Promise.resolve({ stopReason: 'completed', structured: output(finding) }),
          async dispose() { disposed++ } }
      },
    })
    assert.equal(outcome.status, 'produced')
    assert.equal(outcome.advisory.advisories[0].actionSpec.targets[0].skillName, 'flow_design')
    assert.equal(disposed, 1)
  })
}

test('a transport bypassing capture validation still cannot publish a malformed target', async () => {
  let disposed = 0
  await assert.rejects(analyzeDshDesignAdvisory(request(), {
    async start() {
      return { id: 'test-child', result: Promise.resolve({ stopReason: 'completed',
        structured: output({ ...finding, affectedFacets: ['flow_design/P-001'] }) }),
      async dispose() { disposed++ } }
    },
  }), /exact owning Bundle name/)
  assert.equal(disposed, 1)
})

test('an empty project can return no findings without an empty schema enum', async () => {
  const emptyInput = { ...input, facetRefs: [] }
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, emptyInput)
  const empty = { schemaVersion: 1, inconsistencies: [] }
  assert.deepEqual(validateJsonSchemaValue(profile.outputSchema, empty), [])
  assert.doesNotMatch(JSON.stringify(profile.outputSchema), /"enum":\[\]/)
  assert.doesNotThrow(() => profile.parseOutput(empty))
  assert.throws(() => profile.parseOutput(output(finding)), /exact owning Bundle name/)
  const outcome = await analyzeDshDesignAdvisory(request({ input: emptyInput }), {
    async start(_provider, captured) {
      captured.validateOutput(empty)
      return { id: 'test-child', result: Promise.resolve({ stopReason: 'completed', structured: empty }), async dispose() {} }
    },
  })
  assert.equal(outcome.status, 'produced')
  assert.deepEqual(outcome.advisory.advisories, [])
})

// These fixtures check instruction delivery and result projection, not a model's
// ability to recognize authority or discover a conflict in native execution.
test('a governing decision keeps deterministic repair with Grounding, not a new user choice', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
  const value = output(finding)
  assert.match(profile.prompt, /cite the explicit user decision or established constraint/)
  assert.match(profile.prompt, /not which conflicting claim governs/)
  assert.match(profile.prompt, /existing authoritative reference makes the repair deterministic/)
  const advisory = profile.project(input, profile.parseOutput(value)).advisories[0]
  assert.equal(advisory.actionSpec.kind, 'bundle-revisions')
  assert.deepEqual(advisory.actionSpec.targets, [{ skillName: 'flow_design', entityRefs: ['inconsistency-duplicate'] }])
  assert.deepEqual(advisory.items[0].references, [finding.authoritativeReference, ...finding.facets])
  assert.equal(advisory.authorizesDesignWrite, false)
  assert.throws(() => profile.parseOutput(output({ ...finding, authoritativeReference: '' })), /authoritativeReference/)
})

test('a necessary unresolved authority choice retains both conflicting sources without authorizing repair', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE)
  const item = {
    id: 'correction-reason', title: 'Clarify whether a correction reason is required',
    facets: ['business_rules/business_rules.json#/rules/BR004', 'flow_design/flow_design.json#/processes/P004/nodes/N027'],
    question: 'Must a correction include a reason?',
    rationale: 'The rule allows omission but the process rejects the submission.',
  }
  const value = { schemaVersion: 1, questions: [item] }
  assert.deepEqual(validateJsonSchemaValue(profile.outputSchema, value), [])
  const parsed = profile.parseOutput(value)
  assert.deepEqual(parsed.questions[0], item)
  const advisory = profile.project(input, parsed).advisories[0]
  assert.equal(advisory.attention, 'human-review')
  assert.deepEqual(advisory.actionSpec, { kind: 'review-choice', profile: 'alignment', entityRefs: ['question-correction-reason'] })
  assert.deepEqual(advisory.items[0].references, item.facets)
  assert.equal(advisory.items[0].rationale, item.rationale)
  assert.equal(advisory.items[0].detail, item.question)
  assert.equal(advisory.blocksConversation, false)
  assert.equal(advisory.authorizesDesignWrite, false)
  assert.match(advisory.acceptanceInstruction, /design_read_review_action/)
  assert.match(advisory.acceptanceInstruction, /not its claims as facts or permission to write/)
  assert.match(profile.prompt, /Keep unresolved conflicts even between saved files/)
  assert.match(profile.prompt, /Cite both conflicting sources in facets/)
  assert.match(profile.prompt, /does not transfer the finding/)
})

test('nonessential or safely provisional uncertainty still permits no Alignment advice', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_ALIGNMENT_PROFILE)
  assert.match(profile.prompt, /user decision is necessary now and no safe reversible default exists/)
  assert.match(profile.prompt, /blocked user can finish, recover or hand off when that matters now/)
  assert.match(profile.prompt, /saved answer together with its explanatory detail/)
  assert.match(profile.prompt, /cite the current evidence that makes that choice necessary/)
  assert.match(profile.prompt, /Respect saved requests to simplify or decide after a prototype, and rejected questions/)
  assert.match(profile.prompt, /only on the user's request, materially changed evidence, or a newly requested result/)
  const value = { schemaVersion: 1, questions: [] }
  assert.deepEqual(validateJsonSchemaValue(profile.outputSchema, value), [])
  const review = profile.project(input, profile.parseOutput(value))
  assert.deepEqual(review.advisories, [])
})

test('only Reflection gets external-uncertainty guidance for empty searches', async () => {
  for (const profile of [OFFICIAL_GROUNDING_PROFILE, OFFICIAL_ALIGNMENT_PROFILE, OFFICIAL_REFLECTION_PROFILE]) {
    const seen = []
    await analyzeDshDesignAdvisory(request({ profile, input }), {
      async start(_provider, captured) {
        seen.push(captured.guideReflectionMiss)
        assert.equal(captured.prompt[0].text.includes('grep the changed field or behavior before paging'), profile === OFFICIAL_GROUNDING_PROFILE)
        const key = profile === OFFICIAL_REFLECTION_PROFILE ? 'researchNeeds'
          : profile === OFFICIAL_ALIGNMENT_PROFILE ? 'questions' : 'inconsistencies'
        const structured = { schemaVersion: 1, [key]: [] }
        return { id: 'review', result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {} }
      },
    })
    assert.deepEqual(seen, [profile === OFFICIAL_REFLECTION_PROFILE])
  }
})

test('review requests distinguish a verified owner from a reference and a decided change from stale files', async () => {
  const brief = 'Make the reason optional. Change only the rule.'
  for (const profile of [OFFICIAL_GROUNDING_PROFILE, OFFICIAL_ALIGNMENT_PROFILE]) {
    const grounding = profile === OFFICIAL_GROUNDING_PROFILE
    const structured = grounding ? output(finding) : { schemaVersion: 1, questions: [] }
    const result = await analyzeDshDesignAdvisory(request({
      profile, input: { ...input, userContextSummary: brief },
    }), {
      async start(_provider, captured) {
        const prompt = captured.prompt[0].text
        assert.ok(prompt.includes(brief))
        assert.equal(captured.includeFieldContext, grounding)
        assert.equal(captured.changeLocatorInput, brief, 'both reviews receive the source locator')
        assert.doesNotMatch(prompt, /complete review authority/)
        assert.match(prompt, /authority for file contents/)
        assert.match(prompt, /If sufficient, call structured_output now/)
        assert.match(prompt, /Only for unresolved dependencies, use literal grep/)
        assert.equal(prompt.includes('grep the changed field or behavior before paging'), grounding)
        assert.match(prompt, /reference locates an owner/)
        assert.match(prompt, /Fetch only missing context beyond visible ranges/)
        assert.equal(prompt.split(brief).length - 1, 1)
        assert.match(prompt, /recording a requirement.*implementing it/)
        assert.match(prompt, /preserve the requested decision/)
        assert.match(prompt, /same subject, behavior and scope/)
        assert.match(prompt, /questions and external observations.*project commitments/i)
        assert.match(prompt, /source claims.*evidence.*project proposals.*decisions/i)
        assert.match(prompt, /saved answer together with its explanatory detail/)
        assert.match(prompt, /complementary facts.*restate.*responsible for/i)
        if (grounding) {
          assert.match(prompt, /observed file and field/)
          assert.match(prompt, /violating path executable/)
          assert.match(prompt, /every evidenced conflicting owner/)
          assert.match(prompt, /Within review scope.*outside the allowed edit/)
          assert.match(prompt, /proposed correction grants no write authority.*explicit review exclusions and intentional differences/i)
          assert.match(prompt, /trace matched script identifiers/)
          assert.match(prompt, /button enablement and the submit handler/)
          assert.match(prompt, /read a small window/)
          assert.match(captured.outputSchema.properties.inconsistencies.items.properties.correction.description, /verified owner ID/)
          const issues = captured.outputSchema.properties.inconsistencies
          assert.match(issues.description, /userContextSummary.*delivery limit/)
          assert.match(issues.items.properties.authoritativeReference.description, /current user decision/)
          assert.match(issues.items.properties.correction.description, /Preserve explicitly requested content.*Propose how to restore/)
        } else {
          assert.match(prompt, /explicit decision in userContextSummary/)
          assert.match(prompt, /equally authoritative/)
          assert.ok(prompt.indexOf('explicit decision in userContextSummary') < prompt.indexOf('equally authoritative'))
          assert.match(captured.outputSchema.properties.questions.description, /empty array/)
          assert.match(captured.outputSchema.properties.questions.description, /permission to extend the edit/)
          assert.match(prompt, /edit limit restricts writes/)
          assert.match(captured.outputSchema.properties.questions.description, /narrow edit.*separate behavior/)
          assert.match(captured.outputSchema.properties.questions.items.properties.question.description, /after applying.*decision/i)
          assert.match(captured.outputSchema.properties.questions.items.properties.rationale.description, /alternatives.*user request/)
          assert.match(captured.outputSchema.properties.questions.items.properties.question.description, /already decided/)
        }
        return { id: 'review', result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {} }
      },
    })
    assert.equal(result.status, 'produced')
    assert.equal(result.advisory.advisories.length, grounding ? 1 : 0)
  }
})

test('grounding carries the outcome and independent enforcement points into the exact authorized repair', () => {
  for (const [brief, expected] of [['Only revise the reason field', /submit and save/], ['只改原因字段', /提交和保存/]]) {
    const context = { ...input, userContextSummary: brief }
    const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, context)
    const writing = profile.outputSchema.properties.inconsistencies.items.properties.correction.description
    assert.match(writing, /each independent check/)
    assert.doesNotMatch(writing, /under 25 words/)
    const correction = 'The reason may be omitted. Enable confirmation with a description, allow submission without a reason, and retain any reason the user supplied.'
    const advisory = profile.project(context, profile.parseOutput(output({ ...finding, correction }))).advisories[0]
    assert.equal(advisory.items[0].detail, finding.summary + ' ' + correction)
    assert.equal(advisory.acceptanceInstruction.split(correction).length, 2)
    assert.match(advisory.acceptanceInstruction, expected)
    assert.deepEqual(advisory.actionSpec.targets.map(t => t.skillName), ['flow_design'])
  }
})

test('grounding accepts a required effect missing from a responsible path without a contrary value', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
  const list = profile.outputSchema.properties.inconsistencies
  const fields = list.items.properties
  assert.match(profile.prompt, /delegated actions.*outcome.*equivalent handoff/)
  assert.match(profile.prompt, /required effect separately.*actor, trigger and prior results are unchanged.*ends without delivering or delegating/)
  assert.match(profile.prompt, /limit on current delivery.*limit on the design/)
  assert.match(profile.prompt, /tentative option adds none.*Listing a field alone does not require it/)
  assert.match(profile.prompt, /Missing words, partial excerpts and optional details alone do not establish/)
  assert.match(list.description, /contradictions or omitted requirements.*governing fact determines.*cannot justify revising itself/)
  const order = Object.keys(fields)
  assert.deepEqual(order, list.items.required)
  assert.deepEqual(order, ['authoritativeReference', 'facets', 'summary', 'affectedFacets', 'correction', 'title', 'id'])
  assert.match(fields.facets.description, /requirement.*outcome.*omits/)
  assert.match(fields.summary.description, /missing effect/)
  assert.match(fields.correction.description, /required effect without prescribing an undecided sequence/)
  const research = officialAdvisoryProfile(OFFICIAL_REFLECTION_PROFILE, input).outputSchema.properties.researchNeeds.items
  assert.deepEqual(Object.keys(research.properties), ['id', 'title', 'facets', 'researchQuestion', 'whyExternalKnowledge', 'suggestedSources'])
  assert.match(research.properties.researchQuestion.description, /project constraints distinct from external values/)
  const rule = 'business_rules/business_rules.json#/rules/BR-010'
  const terminal = 'flow_design/returns.json#/paths/accepted'
  const result = output({
    id: 'missing-refund', title: 'Refund the accepted return',
    facets: [rule, terminal], authoritativeReference: rule, affectedFacets: ['flow_design'],
    summary: 'The acceptance path ends after restocking, leaving the buyer without the required refund.',
    correction: 'Include the refund required by BR-010 before completing the return.',
  })
  assert.deepEqual(validateJsonSchemaValue(profile.outputSchema, result), [])
  const projected = profile.project(input, profile.parseOutput(result)).advisories[0]
  assert.deepEqual(projected.items[0].references, [rule, terminal])
  assert.deepEqual(projected.actionSpec.targets.map(t => t.skillName), ['flow_design'])
  assert.equal(projected.authorizesDesignWrite, false)
  assert.deepEqual(profile.parseOutput({ schemaVersion: 1, inconsistencies: [] }).inconsistencies, [])
})

test('grounding distinguishes two conflicting sources from one authorized repair target', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
  const fields = profile.outputSchema.properties.inconsistencies.items.properties
  assert.match(fields.facets.description, /two distinct.*one Bundle.*paths or record IDs/)
  assert.deepEqual(fields.affectedFacets.items.enum, input.facetRefs)
  const left = 'flow_design/flow_design.json#/flows/P-001'
  const right = 'flow_design/P-001.bpmn#Task_7'
  const detail = { ...finding, facets: [left, right], authoritativeReference: left }
  const advisory = profile.project(input, profile.parseOutput(output(detail))).advisories[0]
  assert.deepEqual(advisory.items[0].references, [left, right])
  assert.deepEqual(advisory.actionSpec.targets.map(target => target.skillName), ['flow_design'])
  assert.equal(advisory.authorizesDesignWrite, false)
  assert.throws(() => profile.parseOutput(output({ ...detail, facets: ['flow_design'] })),
    /at least two facets.*both source.*affectedFacets/)
  assert.throws(() => profile.parseOutput(output({ ...detail, facets: [left, left] })), /duplicate/)
})

test('grounding keeps a shared authority first without dropping the finding or expanding its target', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_GROUNDING_PROFILE, input)
  const facets = ['flow_design/P-001', finding.authoritativeReference]
  const parsed = profile.parseOutput(output({ ...finding, facets }))
  const advisory = profile.project(input, parsed).advisories[0]
  assert.deepEqual(advisory.items[0].references, [finding.authoritativeReference, 'flow_design/P-001'])
  assert.deepEqual(advisory.actionSpec.targets.map(t => t.skillName), ['flow_design'])
  assert.equal(advisory.authorizesDesignWrite, false)
  assert.throws(() => profile.parseOutput(output({ ...finding, facets: [facets[0], facets[0]] })), /duplicate/)
})

test('reflection preserves the first occurrence when a proposed source also identifies the affected facet', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_REFLECTION_PROFILE, input)
  const item = { id: 'retention', title: 'Check retention', facets: ['policy', 'local rule'],
    whyExternalKnowledge: 'Retention affects exports.',
    researchQuestion: 'How long must records be retained?', suggestedSources: ['policy', 'regulator'] }
  const parse = value => profile.parseOutput({ schemaVersion: 1, researchNeeds: [value] })
  const advisory = profile.project(input, parse(item)).advisories[0]
  assert.deepEqual(advisory.items[0].references, ['policy', 'local rule', 'regulator'])
  assert.equal(advisory.authorizesDesignWrite, false)
  assert.throws(() => parse({ ...item, suggestedSources: ['policy', 'policy'] }), /duplicate/)
})

test('reflection checks an external premise against supplied originals before widening the search', () => {
  const profile = officialAdvisoryProfile(OFFICIAL_REFLECTION_PROFILE, input)
  assert.match(profile.prompt, /supplied originals.*external premise/)
  assert.match(profile.prompt, /every field.*assumptions to verify.*from memory.*question/)
  assert.match(profile.prompt, /missing evidence.*relevant dependencies/)
  assert.match(profile.prompt, /external premise.*only in a dependency/)
  assert.match(profile.prompt, /explicit choices as settled.*external guarantee.*required conditions/i)
  assert.match(profile.prompt, /only an outside source.*research question/i)
  assert.match(profile.prompt, /research is planned.*exact work already scheduled.*findings exist.*decision-changing assumption.*inference or missing evidence/i)
  assert.match(profile.prompt, /saved behavior.*requires the premise.*implementation.*stronger promise/)
  assert.match(profile.prompt, /settled.*outside fact.*feasib/i)
  assert.match(profile.prompt, /internal.*evidence gap.*research/i)
  assert.match(profile.prompt, /internal conflict alone.*wider search/)
  assert.match(profile.prompt, /researchNeeds.*empty/)
  assert.match(profile.prompt, /behavior-specific term.*category searches/)
  const fields = profile.outputSchema.properties.researchNeeds.items.properties
  assert.match(fields.researchQuestion.description, /unverified.*values.*guesses/)
  assert.match(fields.whyExternalKnowledge.description, /Omit unverified answers and values/)
  assert.match(fields.facets.description, /project.*locators/i)
  assert.match(fields.suggestedSources.description, /external.*source/i)
  assert.match(fields.whyExternalKnowledge.description, /external fact.*decision/i)
  assert.match(profile.prompt, /before.*search.*external fact/i)
  const item = { id: 'delivery', title: 'Check retry safety', facets: ['delivery'],
    whyExternalKnowledge: 'The provider contract determines retry behavior.',
    researchQuestion: 'Will a duplicate delivery be suppressed?', suggestedSources: ['Provider retry contract'] }
  for (const researchNeeds of [[], [item]]) {
    const review = profile.project(input, profile.parseOutput({ schemaVersion: 1, researchNeeds }))
    assert.equal(review.advisories.length, researchNeeds.length)
    for (const advice of review.advisories) assert.equal(advice.authorizesDesignWrite, false)
  }
})

test('direct review delivery only reports an advisory that survived the durable selection and suppression checks', async () => {
 for (const transition of ['inactive','aborted','switched','rejected','suppressed','published']) {
  const calls = []
  const controller = new AbortController()
  let active = transition !== 'inactive'
  const design = {
   captureReviewScope: (_,signal) => () => active && !signal.aborted,
   publishAdvisoryReview: async (_, review) => {
    calls.push('persist')
    if (transition === 'switched') active = false
    if (transition === 'rejected') throw new Error('publication failed')
    return transition === 'suppressed' ? [] : review.advisories.map(advice => advice.id)
   },
  }
  const result = runDshDesignAdvisory(request({
   design, signal:controller.signal, parent:{ inject: () => { calls.push('notice') } },
  }), {
   async start() {
    calls.push('start')
    return { id: 'test-child', result: Promise.resolve({stopReason:'completed',structured:output(finding)}),
     async dispose() { if (transition === 'aborted') controller.abort() } }
   },
  })
  if (transition === 'rejected') await assert.rejects(result,/publication failed/)
  else assert.equal((await result).status,['published','suppressed'].includes(transition) ? 'published' : 'stale',transition)
  assert.deepEqual(calls,transition === 'inactive' ? [] : transition === 'aborted' ? ['start']
   : transition === 'published' ? ['start','persist','notice'] : ['start','persist'],transition)
 }
})

test('a review superseded while assembling evidence never dispatches a model turn or delivers its output', async () => {
 for (const stage of ['prepare','dispatch']) {
  let active = true, disposed = 0, starts = 0
  const design = { captureReviewScope: () => () => active, publishAdvisoryReview: assert.fail }
  const outcome = await runDshDesignAdvisory(request({design}),{
   async start(_,child) {
    active = false
    if (stage === 'prepare') child.beforeStart()
    return { id:'child', result:Promise.resolve().then(() => {
     child.beforeStart()
     starts++
    }), async dispose() { disposed++ } }
   },
  })
  assert.equal(outcome.status,'stale')
  assert.equal(starts,0)
  assert.equal(disposed,stage === 'prepare' ? 0 : 1)
 }
})
