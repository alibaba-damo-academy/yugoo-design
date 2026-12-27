import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat, realpath } from 'node:fs/promises'
import { parse as parseYaml } from 'yaml'
const { register } = await import('tsx/esm/api'); register()
const { DESIGN_CORE_PROGRESSION_PROMPT, DESIGN_CORE_CLARITY_RUBRIC_PROMPT } = await import('../src/design-core-prompt.ts')
const { DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE } = await import('../src/panel-save.ts')
const { DESIGN_EXECUTOR_EVIDENCE_GUIDANCE, DESIGN_WORKER_EVIDENCE_GUIDANCE } = await import('../src/design-generation-guidance.ts')
const { DSH_KNOWLEDGE_GUIDANCE, KNOWLEDGE_AGENTIC_GUIDANCE } = await import('../src/design-knowledge-query.ts')
const { producerSystemPrompt, producerEvidenceTools } = await import('../src/dsh-design-execution-plugin.ts')
const { loadDesignKit, loadDesignBundle } = await import('../src/kit-loader.ts')

const fs = { readText: async path => { try { return await readFile(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return undefined; throw e } },
  listDir: readdir, isDirectory: async path => (await stat(path)).isDirectory(), realPath: realpath }
const kitPromise = loadDesignKit(fs, new URL('../../skills-web-app/', import.meta.url).pathname, { sourceId: 'package:dsh-design-skills-web-app' })

test('Panel save continuation consumes committed state without replaying settled Bundle tools', () => {
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /After a successful meaningful Panel save, the Design service has already validated and committed the user's edits/)
  assert.ok(DESIGN_CORE_PROGRESSION_PROMPT.includes(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE))
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /latest saved Design evidence/)
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /call report_design_clarity in this same main-conversation continuation before asking the next question, recommending another Bundle or ending your reply/)
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /unchanged or replayed save does not require another score/)
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /save notification and its continuation.*one save/)
  assert.match(DESIGN_CORE_CLARITY_RUBRIC_PROMPT, /same saved Design evidence.*Kit.*agreed intent/)
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /unchanged scores.*changed Design evidence/i)
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /later user stop, cancellation or instruction not to assess takes priority/)
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /reporting fails, state that limitation and preserve the saved result/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /do not call design_validate or design_publish again for that save/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /conversation history are not current capabilities/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /scoped tools are revoked, including design_validate/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /save-and-continue message is not permission to reopen the prior Bundle/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /current user request authorizes a new persistent result or an actual interrupted invocation needs recovery/)
})

test('main progression treats model assessments as observations while preserving authorized multi-step work', () => {
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /Clarity summaries, dimension evidence and nextGap are model-authored observations/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /not user instructions or authorization/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /including explicit multi-step tasks and previously delegated work/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /general .*continue.* preserves that scope/)
  assert.match(DESIGN_CORE_PROGRESSION_PROMPT, /explain any out-of-scope gap without applying it or starting another Bundle/)
})

test('real executor prompt preserves evidence guidance in both execution placements', async () => {
  const kit = await kitPromise
  const skill = kit.skills.find(s => s.name === 'page_design')
  for (const mode of ['main', 'subagent']) {
    const prompt = producerSystemPrompt({ ...skill, execution: { ...skill.execution, mode } },
      { allowed: ['design_query_knowledge'], unavailableOptional: [] }, '/app', false, kit.resources, '/project/design_files')
    assert.equal(prompt.split(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE).length, 2, 'one shared evidence contract per executor prompt')
    assert.match(prompt, /When shortening context or deriving behavior, preserve the meaning and scope of key source terms, conditions, exceptions, exclusions and source locators/)
    assert.match(prompt, /interpretation would change behavior and lacks confirmation, leave it open or label a safe, reversible assumption/)
    assert.match(prompt, /Check affected behavior against the governing decisions and exclusions and for consistency across outputs/)
    assert.match(prompt, /combined input received by a Bundle executor or Worker.*Host forwards automatically.*only what is missing/)
    assert.match(prompt, /Never assume a child sees other conversation history/)
    assert.match(prompt, /predecessor results and remaining work.*evidence with file\/record locators.*validation\/repair contract/)
    assert.equal(prompt.split(DSH_KNOWLEDGE_GUIDANCE).length, 2)
    assert.doesNotMatch(prompt, /design_knowledge_context|coverage\.basis/)
    const withoutGraph = producerSystemPrompt({ ...skill, execution: { ...skill.execution, mode } },
      { allowed: [], unavailableOptional: [] }, '/app', false, kit.resources, '/project/design_files')
    assert.ok(!withoutGraph.includes(DSH_KNOWLEDGE_GUIDANCE))
    assert.ok(prompt.includes(skill.content))
    assert.match(prompt, /only files owned by the current Bundle/)
  }
  assert.ok(DESIGN_CORE_PROGRESSION_PROMPT.includes(DESIGN_EXECUTOR_EVIDENCE_GUIDANCE))
  assert.ok(DESIGN_CORE_PROGRESSION_PROMPT.includes(DSH_KNOWLEDGE_GUIDANCE))
  assert.match(DSH_KNOWLEDGE_GUIDANCE, /pinned checkpoint/)
  assert.match(DSH_KNOWLEDGE_GUIDANCE, /Unsaved changes.*current files/)
  assert.match(KNOWLEDGE_AGENTIC_GUIDANCE, /design_knowledge_context/)
  assert.match(KNOWLEDGE_AGENTIC_GUIDANCE, /coverage\.basis/)
})

test('Producer inherits optional read-only graph access without requiring a Kit declaration or widening writes', () => {
  const declared = { producerTools: ['web_search'], optionalProducerTools: ['web_fetch'] }
  const available = new Set(['web_search', 'read', 'design_query_knowledge', 'design_refresh_knowledge', 'write'])
  const agent = { ctx: { tools: { get: name => available.has(name) ? {} : undefined } } }
  assert.deepEqual(producerEvidenceTools(agent, declared).allowed, ['web_search', 'read', 'design_query_knowledge'])
  available.add('design_git_read')
  assert.deepEqual(producerEvidenceTools(agent, declared).allowed, ['web_search', 'read', 'design_query_knowledge', 'design_git_read'])
  available.delete('design_git_read')
  available.delete('design_query_knowledge')
  assert.deepEqual(producerEvidenceTools(agent, declared).allowed, ['web_search', 'read'])
  available.delete('web_search')
  assert.throws(() => producerEvidenceTools(agent, declared), /required evidence tools/)
})

test('Research can open its current plan and revise saved information without available web tools', async () => {
  const { skill: research } = await loadDesignBundle(fs, {
    rootDir: new URL('../../skills-web-app/bundles/research/', import.meta.url).pathname,
    sourceId: 'research-evidence-test',
  })
  const declaration = research.metadata.skillManifest.producer
  const contribution = { producerTools: declaration.required_tools ?? [], optionalProducerTools: declaration.optional_tools ?? [] }
  const available = new Set(['read', 'glob'])
  const agent = { ctx: { tools: { get: name => available.has(name) ? {} : undefined } } }
  assert.deepEqual(producerEvidenceTools(agent, contribution).unavailableOptional, ['web_search', 'web_fetch'])
  available.add('web_search')
  assert.ok(producerEvidenceTools(agent, contribution).allowed.includes('web_search'))
  assert.match(research.content, /When the requested result needs new external evidence/)
  assert.match(research.content, /report the specific gap/)
})

test('Producer locates installed Bundle references and validators independently of its WorkingCopy', async () => {
  const kit = await kitPromise
  const page = kit.skills.find(skill => skill.name === 'page_design')
  assert.equal(typeof kit.resources['page_design/reference/artifact-contract.md'], 'string')
  assert.equal(typeof kit.resources['page_design/scripts/page-design.mjs'], 'string')
  assert.match(page.content, /read_skill_resource\(\{path:"reference\/artifact-contract\.md"\}\)/)
  assert.match(page.content, /path:"page-design\.mjs"/)
  assert.match(page.content, /Never replace the file validator with hand-written/)
  const contract = kit.resources['page_design/reference/artifact-contract.md']
  assert.ok(contract.includes('`path:"page-design.mjs"`, not `scripts/page-design.mjs`'))
  for (const mode of ['main', 'subagent']) {
    const prompt = producerSystemPrompt({ ...page, execution: { ...page.execution, mode } },
      { allowed: [], unavailableOptional: [] }, '/app', false, kit.resources, '/project/design_files')
    assert.match(prompt, /installed Kit resources, not Design Project WorkingCopy files/)
    assert.match(prompt, /read_skill_resource using its Bundle-relative path/)
    assert.match(prompt, /run_skill_script using its path below scripts\//)
    assert.match(prompt, /page-design\.mjs \(not scripts\/page-design\.mjs\)/)
    assert.match(prompt, /input_file refers to the project artifact/)
    assert.match(prompt, /empty WorkingCopy glob\/list.*does not show that a Kit resource is missing/)
    assert.match(prompt, /Do not skip a declared validation step, invent its bindings/)
  }
})

test('loaded Page method reaches task synthesis resource and preserves declared versions', async () => {
  const kit = await kitPromise
  const page = kit.skills.find(s => s.name === 'page_design')
  const mindset = await readFile(new URL('../../skills-web-app/kits/web_app/mindset.md', import.meta.url), 'utf8')
  const pageDeclaration = await readFile(new URL('../../skills-web-app/bundles/page_design/skill.yaml', import.meta.url), 'utf8')
  assert.equal(String(kit.version), String(parseYaml(mindset.split('---')[1]).version))
  assert.equal(String(page.version), String(parseYaml(pageDeclaration).version))
  assert.match(page.content, /reference\/task-to-page-method.md/)
  const method = kit.resources['page_design/reference/task-to-page-method.md']
  assert.equal(typeof method, 'string')
  assert.match(method, /does not automatically earn a/)
  assert.match(method, /common_spec.layout/)
  assert.match(method, /No|no schema/)
  assert.match(kit.skills.find(s => s.name === 'research').content, /own citation provenance/)
  assert.match(kit.skills.find(s => s.name === 'flow_design').content, /design_delegate_frontier/)
  assert.match(DESIGN_WORKER_EVIDENCE_GUIDANCE, /smallest relevant source record/)
})

test('loaded Research method exposes the HTML contract as an Agent review duty', async () => {
  const kit = await kitPromise
  const research = kit.skills.find(skill => skill.name === 'research')
  assert.match(research.content, /reference\/artifact-contract\.md/)
  const contract = kit.resources['research/reference/artifact-contract.md']
  assert.equal(typeof contract, 'string')
  assert.match(contract, /<!DOCTYPE html>/)
  assert.match(contract, /Before publication, the executor rereads `conclusion\.html`/)
  assert.match(contract, /repair truncated, fence-wrapped or unbalanced content/)
  assert.match(contract, /Agent review duty/)
  assert.match(contract, /rules, which do not inspect HTML structure/)
  assert.doesNotMatch(contract, /settlement gate validates the tag structure/)
})

test('loaded evidence methods retain judgment and existing-file routes at their actual resource entries', async () => {
  const kit = await kitPromise
  const research = kit.skills.find(skill => skill.name === 'research')
  const flow = kit.skills.find(skill => skill.name === 'flow_design')
  const functions = kit.skills.find(skill => skill.name === 'function_modules')
  // The delegated report assignment previously carried its outline without
  // the preceding evidence acceptance. Keep both reachable in the loaded Kit.
  assert.match(research.content, /\(reference\/executing-a-round\.md\)/)
  assert.match(kit.resources['research/reference/artifact-contract.md'], /\(executing-a-round\.md\)/)
  const assignment = kit.resources['research/reference/executing-a-round.md'].replace(/\s+/g, ' ')
  assert.match(assignment, /Copy its \*\*User bounds and evidence acceptance\*\* text preceding \*\*Landed Worker candidates\*\*, and \*\*Findings Markdown\*\* through the end of that section, into the assignment/)
  // Normal execution must receive the critical method itself, even when it
  // does not follow a resource link. Reconstruction keeps the readable contract.
  for (const mode of ['main', 'subagent']) {
    const prompt = producerSystemPrompt({ ...research, execution: { ...research.execution, mode } },
      { allowed: [], unavailableOptional: [] }, '/app', false, kit.resources, '/project/design_files')
    const body = prompt.split('<design_skill_body>')[1].split('</design_skill_body>')[0]
    assert.match(body, /Silence\s+on a page means unverified/)
    assert.match(body, /caller's provisional diagnosis/)
    assert.match(body, /distinct cited document URLs/)
    assert.match(body, /including the overview, comparison cells and conclusion/)
  }
  const researchContract = kit.resources['research/reference/artifact-contract.md']
  // A delegated author receives only the assignment sections, not the
  // executor's procedure or its landed-candidate repair instructions.
  const acceptance = researchContract.split('## User bounds and evidence acceptance')[1].split('## Landed Worker candidates')[0]
  const retrieval = acceptance.replace(/\s+/g, ' ')
  assert.match(retrieval, /reuse the original passage/i)
  assert.match(retrieval, /source availability before.*truncation.*failed address.*access changes/i)
  assert.match(retrieval, /missing section.*unchanged page/i)
  assert.match(retrieval, /unavailable search service.*rephrasing/i)
  assert.match(retrieval, /failure reason.*sources tried.*unresolved question/i)
  assert.match(acceptance, /silence on a page means unverified/)
  assert.match(acceptance, /distinct cited document URLs/)
  assert.match(acceptance, /retrieve the\s+original passages/)
  assert.match(acceptance, /inline links, bibliography and `source_urls` together/)
  const flowContract = kit.resources['flow_design/reference/artifact-contract.md']
  assert.match(flow.content, /artifact-contract.md#structure-and-file-operations/)
  assert.match(flowContract, /\*\*New diagram:\*\*/)
  assert.match(flowContract, /\*\*Existing diagram:\*\*/)
  assert.match(flowContract, /run the final validator directly/)
  assert.match(flowContract, /reads? the relevant|follows its relevant/)
  assert.match(kit.resources['function_modules/reference/artifact-contract.md'], /current request's evidence scope first/)
  for (const skill of [research, flow, functions]) {
    const prompt = producerSystemPrompt(skill, { allowed: [], unavailableOptional: [] },
      '/app', true, kit.resources, '/project/design_files')
    // Reconstruction must reach the same contract, not depend on ordinary
    // design-only SKILL prose for its critical evidence/revision constraints.
    assert.match(prompt, /reference\/artifact-contract.md/)
    assert.ok(!prompt.includes(skill.content))
  }
})

test('assessment timing distinguishes a pending handoff from a save or explicit reassessment', () => {
  assert.doesNotMatch(DESIGN_CORE_PROGRESSION_PROMPT, /The user chose Save and assess next step/)
  assert.doesNotMatch(DESIGN_CORE_CLARITY_RUBRIC_PROMPT, /When report_design_clarity is available, submit/)
  assert.match(DESIGN_CORE_CLARITY_RUBRIC_PROMPT, /pending Panel edit.*bare.*continue.*no new evidence.*do not score/i)
  assert.match(DESIGN_CORE_CLARITY_RUBRIC_PROMPT, /explicit assessment or correction/i)
  assert.match(DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, /After a meaningful Panel save.*must assess.*report_design_clarity/)
})

test('structural clarity requires positive evidence of the promised outcome across edit boundaries', () => {
  const rubric = DESIGN_CORE_CLARITY_RUBRIC_PROMPT
  assert.match(rubric, /edit scope.*saved obligations/i)
  assert.match(rubric, /undecided options.*deferred/i)
  assert.match(rubric, /required effect.*responsible action or equivalent handoff.*same conditions/i)
  assert.match(rubric, /compatible.*alone.*coverage/i)
  assert.match(rubric, /edit limit restricts writes.*deferred design work/i)
  assert.match(rubric, /same scope.*current delivery.*implementation.*unless.*limit on the design/)
  assert.match(rubric, /required effect separately.*actor, trigger and prior results are unchanged.*current delivery.*design/)
  assert.match(rubric, /missing.*unverified.*conflicts in that dimension.*nextGap selects an existing finding/i)
  assert.match(rubric, /before summarizing changes.*one final summary after the result/i)
  assert.match(rubric, /U .*intended results.*S .*same results.*T .*same results/i)
  assert.match(rubric, /observable criteria.*separate artifact/i)
  assert.doesNotMatch(rubric, /quality_acceptance|account management/)
})

test('clarity separates a successful edit from conflicting project constraints', () => {
  assert.match(DESIGN_CORE_CLARITY_RUBRIC_PROMPT, /S .*conflicts.*nextGap/)
  assert.match(DESIGN_CORE_CLARITY_RUBRIC_PROMPT, /T .*expected behavior.*verified behavior/)
})
