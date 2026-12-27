import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat, realpath } from 'node:fs/promises'
const { register } = await import('tsx/esm/api'); register()
const { DESIGN_CORE_PROGRESSION_PROMPT, DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, DESIGN_INVOCATION_COMMUNICATION_GUIDANCE, DESIGN_INTERACTIVE_GUIDANCE } = await import('../src/design-core-prompt.ts')
const { OFFICIAL_ADVISORY_PROFILES } = await import('../src/official-advisory-profiles.ts')
const { loadDesignKit } = await import('../src/kit-loader.ts')

test('shared handoff is source-backed and does not create a second store or new authority', () => {
  assert.ok(DESIGN_CORE_PROGRESSION_PROMPT.includes(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE))
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /recognizable user situation/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /no new execution authority/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /After producing a new handoff that needs the user's Panel edit or a user-continue action, finish the response at that handoff/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Merely observing an existing wait does not end a newer authorized request/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /When a next-step recommendation is due, use one native ask_user_question with exactly one machine-id 'dsh-design-next-step' question/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /A Panel save preserves pending native questions and their drafts; it does not answer or cancel them/)
  assert.doesNotMatch(DESIGN_CORE_PROGRESSION_PROMPT, /Panel save can cancel/)
})

test('ordinary progress orients the user without creating an execution or permission prerequisite', () => {
  assert.ok(DESIGN_CORE_PROGRESSION_PROMPT.includes(DESIGN_INVOCATION_COMMUNICATION_GUIDANCE))
  assert.match(DESIGN_INVOCATION_COMMUNICATION_GUIDANCE, /conversation language/)
  assert.match(DESIGN_INVOCATION_COMMUNICATION_GUIDANCE, /selected catalog title and useful persistent result/)
  assert.match(DESIGN_INVOCATION_COMMUNICATION_GUIDANCE, /wording and its placement are guidance, not an execution prerequisite or another permission step/)
  assert.match(DESIGN_INVOCATION_COMMUNICATION_GUIDANCE, /Do not ask the user to confirm an action they already authorized/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Keep private deliberation out of user-visible messages/)
})

test('communication guidance has no correction quota', () => {
  assert.doesNotMatch(DESIGN_INVOCATION_COMMUNICATION_GUIDANCE, /retry.*once|correction limit|visible acknowledgement/)
})

test('known failure permits authorized repair without ending the whole turn or inventing new authority', () => {
  assert.doesNotMatch(DESIGN_CORE_PROGRESSION_PROMPT, /A failed or refused skill ends the current turn|A genuine retry needs changed user-visible input|without automatic failure retries/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Within existing authorization, diagnose and repair known failures or continue independent requested work/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /a new human message is not required merely for diagnosis or repair/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Respect actual Host permission refusals, user cancellation and declared handoffs/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /never use another tool or Host to bypass a real permission boundary/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /If a submission result is unknown, inspect authoritative saved state or receipts/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /never assume the submission did not happen and automatically replay it/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /additional persistent result outside the current request/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /diagnosis and repair of the current authorized result need no new selection/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /When run_design_skill publishes a new user-continue action, end at that user choice/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /An existingWait result only observes a previously pending handoff/)
})

test('user-input guidance names actual controls without inventing completion or another model step', () => {
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /what the user can review or edit/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /current Host or Panel control label/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /do not invent a button, position, or route/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /Distinguish a saved proposal from an answered question or confirmed decision/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /errors, pending recovery, authorization limits and unverified outcomes explicit/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /do not reopen the Bundle or request another model turn/)
})

test('project review stays in the Design Panel while Studio links retain their authoring purpose', () => {
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /Project design results are viewed and edited in the current Design Panel/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /real Host Panel control or a returned project Panel URL/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /Claim the Panel is open only with Host confirmation/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /Design Studio manages reusable Kit\/Bundle definitions and Panel previews/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /never relabel or reuse a Studio URL for project review/)
})

test('all official reviews receive readable explanation guidance without schema/action changes', () => {
  for (const profile of Object.values(OFFICIAL_ADVISORY_PROFILES)) {
    assert.match(profile.prompt, /concrete user situation/)
    assert.match(profile.prompt, /Do not reduce the review scope/)
    assert.match(profile.prompt, /Do not merge separate action receipts/)
    assert.equal(profile.outputSchema.additionalProperties, false)
  }
})

test('neutral scene questions are reachable from the real loaded method and resource contract', async () => {
  const fs = { readText: async path => { try { return await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return undefined; throw error } },
    listDir: readdir, isDirectory: async path => (await stat(path)).isDirectory(), realPath: realpath }
  const kit = await loadDesignKit(fs, new URL('../../skills-web-app/', import.meta.url).pathname, { sourceId: 'package:dsh-design-skills-web-app' })
  const method = kit.skills.find(skill => skill.name === 'smart_questions').content
  assert.match(method, /\(reference\/context-inquiry\.md#eliciting-a-concrete-situation-without-a-story-template\)/)
  const inquiry = kit.resources['smart_questions/reference/context-inquiry.md']
  assert.match(inquiry, /## Eliciting a concrete situation without a story template/)
  assert.match(inquiry, /not a required\s+three-question interview/)
  assert.match(inquiry, /already in the conversation and saved answers/)
  assert.match(method, /reference\/artifact-contract\.md/)
  assert.ok(kit.resources['smart_questions/reference/artifact-contract.md'])
  assert.match(kit.mindset, /offer a skippable experience using the available system view/)
  assert.match(kit.mindset, /editable set that users can compare and revisit over time/)
  assert.match(DESIGN_UNDERSTANDING_HANDOFF_GUIDANCE, /Do not create a second product summary database/)
})

// These are instruction-boundary regressions, not native model/UI acceptance.
test('a pending Bundle cannot lock a new user instruction or masquerade as completion', () => {
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /without first saving, completing or abandoning the old work/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /without consuming or completing that old handoff/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /do not fabricate an answer, Panel save or continuation/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /while waiting, do not proactively recommend another Bundle/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /phase, user-continue click, Host turn boundary or delayed duplicate save notice is not a new completion/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /older pending handoff does not suppress recommendations/)
  assert.doesNotMatch(DESIGN_CORE_PROGRESSION_PROMPT, /Until completion or explicit abandonment/)
})

test('next-step actions share ranking while retaining exact routing and separate authority', () => {
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /without reserving an option for any source/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Two issues owned by the same Bundle remain distinct/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /merge display and rationale, not authorization or completion/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Map the selected offered label back to its established action/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /exact pinned id, not the visible task label/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /merged display never bulk-accepts source advice/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /exact action receipt unchanged to its paired Bundle invocation/)
  assert.doesNotMatch(DESIGN_CORE_PROGRESSION_PROMPT, /reserve one option|leaving at most two|preserving that advice option|Each Bundle option is exactly/)
})

test('project reminders preserve explicit intent without manufacturing answers or execution', () => {
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /design_revisit action=read to retrieve explicit project commitments from the existing project journal/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /optional empty fields alone are not obligations/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /“later” is neither rejection nor completion/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /action=resolve only after that matter is actually resolved/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Do not promise durable recall if that save has not succeeded/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /respect the user's revisit condition and request not to be reminded/)
})

test('both Hosts can consume one shared interactive policy without DSH-only APIs', () => {
  assert.equal(DESIGN_CORE_PROGRESSION_PROMPT.split(DESIGN_INTERACTIVE_GUIDANCE).length - 1, 1)
  assert.match(DESIGN_INTERACTIVE_GUIDANCE, /At initial Kit entry, start from the user's goal or clarify which work they want to begin/)
  assert.match(DESIGN_INTERACTIVE_GUIDANCE, /When the user seeks guidance at an open design boundary, propose concrete matters worth resolving/)
  assert.match(DESIGN_INTERACTIVE_GUIDANCE, /A request for a recommendation does not itself choose or authorize the proposed action/)
  assert.match(DESIGN_INTERACTIVE_GUIDANCE, /While that Bundle is running or awaiting its declared handoff/)
  assert.match(DESIGN_INTERACTIVE_GUIDANCE, /without reserving an option for any source/)
  assert.match(DESIGN_INTERACTIVE_GUIDANCE, /design_revisit action=read/)
  assert.match(DESIGN_INTERACTIVE_GUIDANCE, /merge display and rationale, not authorization or completion/)
  assert.doesNotMatch(DESIGN_INTERACTIVE_GUIDANCE, /ask_user_question|dsh-design-next-step|design:accepted-resume|run_design_skill|design_publish/)
})
