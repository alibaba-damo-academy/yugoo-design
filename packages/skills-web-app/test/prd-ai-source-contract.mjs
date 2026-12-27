import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

// Real template-backed PRD validation, without rendering, a Host or a model.
const bundle = new URL('../bundles/web_app_prd_assembly/', import.meta.url)
const template = readFileSync(new URL('reference/prd-template.html', bundle), 'utf8')
const script = new URL('scripts/prd.mjs', bundle)
const sections = [...template.matchAll(/<!--\s*prd-section\s*\n[\s\S]*?-->\s*\n<h2\b[^>]*data-prd-section-id="(?<id>[^"]+)"[^>]*>(?<title>[\s\S]*?)<\/h2>/gu)]
const style = /<style\b[^>]*data-prd-document-style[^>]*>[\s\S]*?<\/style>/u.exec(template)[0]
const aiChapters = new Set(['product_definition', 'capability_architecture', 'rules_controls',
  'roles_security_audit', 'pages_interactions', 'quality_acceptance', 'assembly_traceability'])
const aiPath = 'ai_agent_capabilities/ai_agent_capabilities.json'
const sources = {
  ...Object.fromEntries(['business_data', 'business_rules', 'role_access', 'integration_design',
    'notification_design', 'quality_acceptance'].map(owner => [`${owner}/${owner}.json`, owner === 'quality_acceptance'
      ? JSON.stringify({ schema_version: 4, requirements: { AC1: { id: 'AC1', title: 'Review the request' } } })
      : readFileSync(new URL(`../bundles/${owner}/reference/preview.json`, import.meta.url), 'utf8')])),
  [aiPath]: JSON.stringify({ schema_version: 1, agents: { review: {
    id: 'review', name: 'Review assistant', description: 'Draft clarification for human review.',
    context: 'Only the selected request and authorized scope material.',
    actions: { suggest: { action: 'Suggest clarification', condition: 'Scope material is available', result: 'Editable suggestion; a person decides whether to adopt it.' } },
    exceptions: { no_scope: { condition: 'Scope material is unavailable', handling: 'Explain the gap and request the missing material; do not approve.' } },
  } } }),
}
const state = { schema_version: 8, title: 'Request review PRD', detail_level: 'detailed',
  ai_provenance: [], html_file: 'web_app_prd_assembly/prd.html' }

const chapterAuthority = {
  business_information: 'business_data', rules_controls: 'business_rules', roles_security_audit: 'role_access',
  integrations: 'integration_design', notifications_communications: 'notification_design', quality_acceptance: 'quality_acceptance',
}

function document(extraAiChapter) {
  const body = sections.map((section, index) => {
    const id = section.groups.id
    const end = sections[index + 1]?.index ?? template.indexOf('</main>')
    const visuals = [...template.slice(section.index, end).matchAll(/<!--\s*prd-visual:([\w-]+):start\s*-->/gu)]
    const owner = aiChapters.has(id) || id === extraAiChapter ? 'ai_agent_capabilities' : 'user'
    const prose = id === 'capability_architecture'
      ? '<h3>Review assistant</h3><p>For the selected request, the assistant uses only authorized scope material and offers an editable clarification suggestion. A person decides whether to adopt it.</p><ul><li>If scope material is unavailable, explain the gap and request it; do not approve.</li></ul>'
      : '<p>The product preserves the sourced conditions and human decision boundary.</p>'
    return `<h2 data-prd-section-id="${id}" data-prd-sources="${[owner, chapterAuthority[id]].filter(Boolean).join(',')}" data-prd-provenance-ids="">${section.groups.title}</h2>${prose}${visuals.map(v => `<!-- prd-visual:${v[1]}:start --><!-- prd-visual:${v[1]}:end -->`).join('')}`
  }).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${style}</head><body class="prd-document"><main class="prd-container">${body}</main></body></html>`
}

function validate(html = document(), input_files = sources, candidate = state, action = 'validate-html-file') {
  const result = spawnSync(process.execPath, [fileURLToPath(script), action], {
    input: JSON.stringify({ state: candidate, input_files }) + '\n' + html,
    encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 10000,
  })
  assert.equal(result.error, undefined)
  assert.equal(result.signal, null)
  assert.equal(result.stderr, '')
  if (action === 'finalize-html-file' && result.status === 0) return { status: 0, html: result.stdout }
  return { status: result.status, ...JSON.parse(result.stdout) }
}

test('saved AI behavior and exceptions can be grounded in the existing applicable chapters', () => {
  const result = validate()
  assert.equal(result.status, 0, result.diagnostics?.join('\n'))
  assert.equal(result.valid, true)
})

test('AI source annotations still require the exact owner input', () => {
  const missing = { ...sources }
  delete missing[aiPath]
  const result = validate(document(), missing)
  assert.equal(result.status, 1)
  assert.ok(result.diagnostics.some(d => d.includes('uses unavailable source owner "ai_agent_capabilities"')))
  assert.ok(result.diagnostics.some(d => d.includes('not supplied in input_files')),
    'missing transport input must not be described as a missing project design')
})

test('available acceptance verification steps cannot disappear behind a criteria summary', () => {
  const path = 'quality_acceptance/quality_acceptance.json'
  const verification = 'Return the same request twice. Reject a whitespace-only reason & preserve all earlier entries.'
  const input_files = { ...sources, [path]: JSON.stringify({ requirements: {
    'return-timeline': { id: 'return-timeline', title: 'Repeated return', verification },
  } }) }
  const omitted = validate(document(), input_files)
  assert.equal(omitted.status, 1)
  assert.ok(omitted.diagnostics.some(d => /return-timeline.*verification/u.test(d)))
  const paragraph = '<p>Return the same request twice. Reject a whitespace-only reason &amp; preserve all earlier entries.</p>'
  const retained = document().replace(
    /(<h2[^>]*data-prd-section-id="quality_acceptance"[^>]*>.*?<\/h2>)/u,
    '$1' + paragraph,
  )
  const valid = validate(retained, input_files)
  assert.equal(valid.status, 0, valid.diagnostics?.join('\n'))
  for (const hidden of [`<div hidden>${paragraph}</div>`, `<template>${paragraph}</template>`]) {
    const result = validate(retained.replace(paragraph, hidden), input_files)
    assert.equal(result.status, 1)
    assert.match(result.diagnostics.join('\n'), /return-timeline.*verification/u)
  }
})

test('a limited PRD projects only selected owner records and retains their verification', () => {
  const inputs = { ...sources,
    'function_modules/function_modules.json': JSON.stringify({ functions: {
      'F-001': { function_name: 'Review' }, 'F-002': { function_name: 'Export' },
    } }),
    'quality_acceptance/quality_acceptance.json': JSON.stringify({ requirements: {
      review: { verification: 'Review twice.' }, export: { verification: 'Export all rows.' },
    } }),
  }
  const draft = document()
    .replace('id="capability_architecture" data-prd-sources="', 'id="capability_architecture" data-prd-record-ids="F-001" data-prd-sources="function_modules,')
    .replace('id="quality_acceptance"', 'id="quality_acceptance" data-prd-record-ids="review"')
    .replace(/(<h2[^>]*data-prd-section-id="quality_acceptance"[^>]*>.*?<\/h2>)/u, '$1<p>Review twice.</p>')
  const finalize = html => validate(html, inputs, state, 'finalize-html-file')
  const partial = finalize(draft)
  assert.equal(partial.status, 0, partial.diagnostics?.join('\n'))
  assert.match(partial.html, /data-prd-function-id="F-001"/u)
  assert.doesNotMatch(partial.html, /F-002|Export all rows/u)
  assert.equal(validate(partial.html, inputs).status, 0)
  assert.match(validate(partial.html.replace('Review twice.', ''), inputs).diagnostics.join('\n'), /review.*verification/u)
  assert.match(finalize(draft.replace('F-001', 'F-999')).diagnostics.join('\n'), /F-999/u)
  const full = draft.replaceAll(/ data-prd-record-ids="[^"]+"/gu, '')
  assert.match(finalize(full).diagnostics.join('\n'), /export.*verification/u)
  const restored = finalize(full.replace('Review twice.', 'Review twice. Export all rows.'))
  assert.equal(restored.status, 0, restored.diagnostics?.join('\n'))
  assert.match(restored.html, /data-prd-function-id="F-002"/u)
})

test('a chapter can cite selected processes without embedding their diagrams', () => {
  const flow = 'flow_design/flow_design.json'
  const inputs = { ...sources,
    [flow]: JSON.stringify({ processes: {
      P1: { title: 'Review', bpmn_file: 'flow_design/P1.bpmn' },
      P2: { title: 'Export', bpmn_file: 'flow_design/P2.bpmn' },
    } }),
    'function_modules/function_modules.json': JSON.stringify({ functions: { F1: { function_name: 'Review' } } }),
  }
  const draft = document()
    .replace('id="capability_architecture" data-prd-sources="', 'id="capability_architecture" data-prd-sources="function_modules,')
    .replace('id="journeys_processes" data-prd-sources="user"', 'id="journeys_processes" data-prd-sources="flow_design" data-prd-record-ids="P1" data-prd-visuals="none"')
  const finalize = html => validate(html, inputs, state, 'finalize-html-file')
  const result = finalize(draft)
  assert.equal(result.status, 0, result.diagnostics?.join('\n'))
  assert.match(result.html, /data-prd-sources="flow_design" data-prd-record-ids="P1"/u)
  assert.match(result.html, /<!-- prd-visual:all_bpmn:start -->\s*<!-- prd-visual:all_bpmn:end -->/u)
  assert.match(result.html, /data-prd-function-id="F1"/u)
  assert.equal(validate(result.html, inputs).status, 0)
  assert.equal(validate(result.html, { ...inputs, 'flow_design/P1.bpmn': '<definitions/>' }).status, 0)
  const missingOwner = { ...inputs }
  delete missingOwner[flow]
  assert.match(validate(result.html, missingOwner).diagnostics.join('\n'), /unavailable source owner "flow_design"/u)
  assert.match(finalize(draft.replace('record-ids="P1"', 'record-ids="unknown"')).diagnostics.join('\n'), /unavailable processes record "unknown"/u)
  assert.match(finalize(draft.replace('sources="flow_design"', 'sources="user"')).diagnostics.join('\n'), /flow_design.*data-prd-sources/u)
  const withDiagram = draft.replace(' data-prd-visuals="none"', '')
  const missing = validate(withDiagram, inputs, { ...state, detail_level: 'concise' }, 'finalize-html-file')
  assert.match(missing.diagnostics.join('\n'), /P1\.bpmn.*missing/u)
  assert.doesNotMatch(missing.diagnostics.join('\n'), /P2\.bpmn/u)
})

test('an omitted authority input requests the source without directing invented completions', () => {
  const missing = { ...sources }
  delete missing['business_data/business_data.json']
  const result = validate(document(), missing)
  assert.equal(result.status, 1)
  assert.ok(result.diagnostics.some(d => /authority Bundle "business_data".*not supplied in input_files/u.test(d)))
  assert.ok(result.diagnostics.some(d => d.includes('do not invent absence or remove source annotations')))
  assert.ok(result.diagnostics.every(d => !d.includes('wrap every temporary completion')))
})

test('adding the AI owner does not bypass unrelated chapter source policy', () => {
  const result = validate(document('visual_experience'))
  assert.equal(result.status, 1)
  assert.ok(result.diagnostics.some(d => d.includes('chapter "visual_experience" uses disallowed source owner "ai_agent_capabilities"')))
})

test('complete questionnaire quotes, declarations and temporary decisions stay distinct with unrelated files', () => {
  const path = 'smart_questions/smart_questions.json'
  const answer = 'Refund the deposit before cutoff. Late payment remains open.'
  const prompt = 'Forfeit the deposit?'
  const files = { ...sources, [path]: JSON.stringify({ questions: {
    'Q-001': { kind: 'text', prompt, answer },
    'Q-002': { kind: 'single', prompt: 'Policy?', choices: [{ value: 'forfeit', label: 'Forfeit it.', recommended: true }], answer: '' },
  } }) }
  delete files['business_rules/business_rules.json']
  const unrelated = JSON.stringify({ schema_version: 4, rules: { ship: { id: 'ship', title: 'Tracking required to ship' } } })
  const quote = text => `<p class="prd-verbatim-source" data-prd-source-ref="${path}">${text}</p>`
  const body = (prose, owners='smart_questions') => document().replace(
    /<h2 data-prd-section-id="rules_controls"[^>]*>.*?<\/h2><p>.*?<\/p>/u,
    `<h2 data-prd-section-id="rules_controls" data-prd-sources="${owners}" data-prd-provenance-ids="">业务规则与控制</h2>${prose}`)
  for (const inputs of [files, { ...files, 'business_rules/business_rules.json': unrelated }]) {
    const check = (doc, status, reason) => {
      const result = validate(doc, inputs)
      assert.equal(result.status, status, result.diagnostics.join('\n'))
      if (reason) assert.match(result.diagnostics.join('\n'), reason)
    }
    check(body(quote(answer)), 0)
    check(body(quote(answer.replace('Refund', 'Forfeit'))), 1, /verbatim text is absent/)
    check(body(quote(answer), 'user'), 1, /not allowed and listed/)
    check(body(quote(prompt)), 1, /authority Bundle/)
    check(body(quote('Forfeit it.')), 1, /authority Bundle/)
    check(body(quote('Refund the deposit')), 1, /authority Bundle/)
    check(body('<p>Forfeit it.</p>', 'user'), 1, /authority Bundle/)
    check(body(quote(answer) + '<p>Forfeit it.</p>'), 1, /authority Bundle/)
  }
  // The background chapter can still quote the question as a question.
  const background = document().replace(
    /(<h2 data-prd-section-id="users_scope_release" data-prd-sources=")user(".*?<\/h2>)<p>.*?<\/p>/u,
    '$1smart_questions$2' + quote(prompt))
  assert.ok(background.includes(quote(prompt)))
  assert.equal(validate(background, { ...sources, [path]: files[path] }).status, 0)
  const both = { ...files, 'business_rules/business_rules.json': unrelated }
  for (const text of [prompt, 'Forfeit it.', 'Refund the deposit', answer.replace('Late payment remains open.', '<span hidden>Late payment remains open.</span>')]) {
    const result = validate(body(quote(text), 'smart_questions,business_rules'), both)
    assert.equal(result.status, 1, text)
    assert.match(result.diagnostics.join('\n'), /verbatim text is absent/)
  }
  for (const prose of [
    quote(answer).replace('class=', 'data-class='),
    quote(answer).replace('<p ', '<p hidden '),
    quote(answer) + '<figure><figcaption>Forfeit it.</figcaption></figure>',
  ]) assert.equal(validate(body(prose), files).status, 1, prose)
  for (const invalid of ['', '{broken', '{}']) {
    const inputs = { ...files, 'business_rules/business_rules.json': invalid }
    assert.equal(validate(body('<p>Forfeit it.</p>', 'business_rules'), inputs).status, 1)
  }
  const second = 'Keep A & B. Threshold < 3 remains open.'
  const pair = { ...files, [path]: JSON.stringify({ questions: {
    ...JSON.parse(files[path]).questions, 'Q-003': { kind: 'text', prompt: 'Limits?', answer: second },
  } }) }
  assert.equal(validate(body(quote(answer) + quote('Keep A &amp; B. Threshold &lt; 3 remains open.')), pair).status, 0)
  const missing = { ...files }
  delete missing[path]
  assert.match(validate(body(quote(answer)), missing).diagnostics.join('\n'), /unverifiable verbatim source/)
})

function rulesCase(prose, ledger = [], owners = 'smart_questions', { title = '业务规则与控制', action, trace, transform } = {}) {
  const files = { ...sources, 'smart_questions/smart_questions.json': JSON.stringify({
    questions: { due: { kind: 'text', answer: 'Late payment remains undecided.' } },
  }) }
  delete files['business_rules/business_rules.json']
  let html = document().replace(
    /<h2 data-prd-section-id="rules_controls"[^>]*>.*?<\/h2><p>.*?<\/p>/u,
    `<h2 data-prd-section-id="rules_controls" data-prd-sources="${owners}" data-prd-provenance-ids="${ledger.map(item => item.id).join(',')}">${title}</h2>${prose}`)
  if (ledger.some(item => item.section_ids.includes('assembly_traceability'))) {
    html = html.replace(/(<h2 data-prd-section-id="assembly_traceability"[^>]*data-prd-provenance-ids=")(".*?<\/h2>)/u,
      '$1AI-1$2' + (trace ?? rail('<p>Send a reminder.</p>')))
  }
  return validate(transform ? transform(html) : html, files, { ...state, ai_provenance: ledger }, action)
}

const answerParagraph = '<p class="prd-verbatim-source" data-prd-source-ref="smart_questions/smart_questions.json">Late payment remains undecided.</p>'
const pendingRule = { id: 'AI-1', section_ids: ['rules_controls', 'assembly_traceability'], operation: 'completion', source_refs: [],
  description: 'Draft reminder', assumption: { decision: 'Send a reminder', reason: 'Payment pending',
    impact: 'Another notification', decision_owner: 'Store owner' } }
const rail = content => `<div class="ai-provenance" data-provenance-id="AI-1">${content}</div>`

test('a similarly named attribute cannot conceal a new business rule without a ledger', () => {
  const result = rulesCase('<div data-class="ai-provenance"><p>逾期未补尾款，自动取消且没收定金。</p></div>', [], 'user')
  assert.equal(result.status, 1)
  assert.match(result.diagnostics.join('\n'), /authority Bundle "business_rules"/)
})

test('subheadings outside an answer also need evidence when the chapter lacks its owner', () => {
  for (const tag of ['h3', 'h4']) {
    const result = rulesCase(answerParagraph + `<${tag}>逾期没收定金。</${tag}>`)
    assert.equal(result.status, 1, tag)
    assert.match(result.diagnostics.join('\n'), /authority Bundle "business_rules"/)
  }
})

test('only real attributes of the marked element identify a visible quote or completion', () => {
  for (const content of [
    answerParagraph.replace('class="prd-verbatim-source"', `title='a class="prd-verbatim-source"'`),
    answerParagraph.replace('data-prd-source-ref="smart_questions/smart_questions.json"', `title='a data-prd-source-ref="smart_questions/smart_questions.json"'`),
    answerParagraph.replace('prd-verbatim-source', 'prd-note,prd-verbatim-source'),
    `<aside hidden>${answerParagraph}</aside>`,
    `<template>${answerParagraph}</template>`,
    '<section class="prd-note"><div class="ai-provenance"><p>Forfeit it.</p></div></section>',
  ]) assert.equal(rulesCase(content).status, 1, content)
  for (const content of [
    rail(answerParagraph), rail(rail('<p>Later.</p>')),
    rail('<p>Later.</p>').replace('<div ', '<div hidden '),
    '<div class="ai-provenance"><p data-provenance-id="AI-1">Forfeit it.</p></div>',
    '<div class="ai-provenance" data-provenance-id="AI-1"><p></p></div>',
  ]) assert.equal(rulesCase(content, [pendingRule]).status, 1, content)
})

test('one checked range covers a whole temporary block but none of its siblings', () => {
  const prose = answerParagraph.replace('<p ', '<p title="A > B" ') +
    rail('<div><p>Payment reminder.</p></div><p>Pending review.</p>') + answerParagraph
  const good = rulesCase(prose, [pendingRule])
  assert.equal(good.status, 0, good.diagnostics.join('\n'))
  assert.equal(rulesCase(prose + '<h4>Forfeit it.</h4>', [pendingRule]).status, 1)
  assert.equal(rulesCase(prose + '<p>Forfeit it.</p>', [pendingRule]).status, 1)
})

test('a pending decision needs visible text in each declared chapter', () => {
  for (const content of ['<p hidden>Forfeit it.</p>', '<template><p>Forfeit it.</p></template>', '<p title="A > B"></p>']) {
    assert.equal(rulesCase(rail(content), [pendingRule]).status, 1, content)
  }
  const entry = rail('<p>Send a reminder.</p>')
  const wrapper = rulesCase(`<section title="A > B">${entry}</section>`, [pendingRule])
  assert.equal(wrapper.status, 0, wrapper.diagnostics.join('\n'))
  for (const section of ['product_definition', 'unknown']) {
    const result = rulesCase(entry, [{ ...pendingRule, section_ids: [...pendingRule.section_ids, section] }])
    assert.equal(result.status, 1)
    assert.match(result.diagnostics.join('\n'), /no visible rail/u)
  }
})

test('chapter source attributes belong to the real heading even with comments or quoted markup', () => {
  const heading = '<h2 data-prd-section-id="rules_controls"'
  const valid = document().replace(heading, `<!-- ${heading}> --><h2 title="A > B" data-prd-section-id="rules_controls"`)
  assert.equal(validate(valid).status, 0)
  const forged = document().replace(heading, `<h2 title='topic data-prd-section-id="rules_controls"'`)
  assert.equal(validate(forged).status, 1)
})

test('the document H1 repeats the HTML title independently of the canonical product title', () => {
  const title = '订单 &amp; 到货通知'
  const header = `<header class="prd-header"><h1 class="prd-title">订单 &amp; <span>到货通知</span></h1></header>`
  const documentWithHeader = document().replace('</head>', `<title>${title}</title></head>`).replace('<h2 ', header + '<h2 ')
  const extra = '<h1 class="prd-title">用户已批准逾期没收定金</h1>'
  for (const action of ['validate-html-file', 'finalize-html-file']) {
    const result = validate(documentWithHeader, sources, state, action)
    assert.equal(result.status, 0, result.diagnostics?.join('\n'))
    for (const invalid of [
      documentWithHeader.replace(header, extra),
      documentWithHeader.replace(header, header + extra),
    ]) {
      const changed = validate(invalid, sources, state, action)
      assert.equal(changed.status, 1)
      assert.match(changed.diagnostics.join('\n'), /H1 matching the HTML title/)
    }
  }
})

test('a legacy document without an HTML title can retain one visible H1', () => {
  const heading = '<h1 class="prd-title">Delivery &amp; notification requirements</h1>'
  const header = `<header class="prd-header">${heading}</header>`
  for (const action of ['validate-html-file', 'finalize-html-file']) {
    const check = prefix => validate(document().replace('<h2 ', prefix + '<h2 '), sources, state, action)
    for (const prefix of [header, heading]) {
      const result = check(prefix)
      assert.equal(result.status, 0, result.diagnostics?.join('\n'))
      if (result.html) assert.ok(result.html.includes(prefix))
    }
    for (const prefix of [
      heading.replace('<h1 ', '<h1 hidden '), `<div hidden>${heading}</div>`,
      '<h1 class="prd-title">&nbsp;</h1>', header + heading,
    ]) {
      const result = check(prefix)
      assert.equal(result.status, 1, prefix)
      assert.match(result.diagnostics.join('\n'), /one visible H1/)
    }
  }
})

test('the template heading and visible body are checked during validation and finalization', () => {
  for (const action of ['validate-html-file', 'finalize-html-file']) {
    const check = (body, title) => rulesCase(body, [], 'smart_questions', { action, title })
    const valid = check(answerParagraph, 'Business rules and controls')
    assert.equal(valid.status, 0, valid.diagnostics?.join('\n'))
    if (valid.html) assert.ok(valid.html.includes(answerParagraph))
    for (const title of ['业务规则与控制，逾期自动没收定金', 'Business rules and controls: Forfeit it.', '']) {
      const changed = check(answerParagraph, title)
      assert.equal(changed.status, 1, title)
      assert.match(changed.diagnostics.join('\n'), /template heading/)
    }
    for (const empty of [`<!-- ${answerParagraph} -->`, '<p><br></p>', '<p>&nbsp;</p>', '<p><span hidden>Undecided.</span></p>']) {
      const result = check(empty)
      assert.equal(result.status, 1, empty)
      assert.match(result.diagnostics.join('\n'), /visible paragraph/)
    }
  }
})

test('neutral evidence labels are distinct from new claims and never count as prose', () => {
  for (const tag of ['h3', 'h4']) {
    const original = `<${tag}>用户原话</${tag}>`
    const pending = `<${tag}>待确认</${tag}>`
    const result = rulesCase(original + answerParagraph + pending + rail('<p>Send a reminder.</p>'), [pendingRule])
    assert.equal(result.status, 0, result.diagnostics?.join('\n'))
    assert.equal(rulesCase(original).status, 1)
    assert.equal(rulesCase(original.replace('用户原话', '用户原话，没收定金') + answerParagraph).status, 1)
  }
})

test('heading, quoted prose and traceability retain their ancestors across chapter boundaries', () => {
  const heading = /<h2 data-prd-section-id="rules_controls"[^>]*>.*?<\/h2>/u
  const chapter = /<h2 data-prd-section-id="rules_controls"[^>]*>.*?<\/h2>.*?(?=<h2)/u
  const trace = /<h2 data-prd-section-id="assembly_traceability"[^>]*>.*?(?=<\/main>)/u
  for (const action of ['validate-html-file', 'finalize-html-file']) {
    const check = (pattern, replacement, ledger = []) => rulesCase(
      '<h3>用户原话</h3>' + answerParagraph + (ledger.length ? rail('<p>Send a reminder.</p>') : ''),
      ledger, 'smart_questions', {
        action, title: 'Business rules and controls', transform: html => html.replace(pattern, replacement),
      })
    const visible = check(chapter, '<section>$&</section>')
    assert.equal(visible.status, 0, visible.diagnostics?.join('\n'))
    const hiddenTitle = check(heading, '<div hidden>$&</div>')
    assert.equal(hiddenTitle.status, 1)
    assert.match(hiddenTitle.diagnostics.join('\n'), /rules_controls.*visible template heading/)
    assert.doesNotMatch(hiddenTitle.diagnostics.join('\n'), /visible paragraph/)
    const hiddenBody = check(chapter, '<template>$&</template>')
    assert.equal(hiddenBody.status, 1)
    assert.match(hiddenBody.diagnostics.join('\n'), /rules_controls.*visible paragraph/)
    const closed = check(chapter, '<dialog>$&</dialog>')
    assert.equal(closed.status, 1)
    assert.match(closed.diagnostics.join('\n'), /rules_controls.*visible template heading/)
    assert.match(closed.diagnostics.join('\n'), /rules_controls.*visible paragraph/)
    assert.equal(check(chapter, '<dialog open>$&</dialog>').status, 0)
    const hiddenTrace = check(trace, '<div hidden>$&</div>', [pendingRule])
    assert.equal(hiddenTrace.status, 1)
    assert.match(hiddenTrace.diagnostics.join('\n'), /assembly_traceability.*no visible rail/)
  }
})

test('pending decisions need a description and visible traceability under the same ID', () => {
  const entry = rail('<p>Send a reminder.</p>')
  for (const description of [undefined, '  ']) {
    const result = rulesCase(entry, [{ ...pendingRule, description }])
    assert.equal(result.status, 1)
    assert.match(result.diagnostics.join('\n'), /nonempty description/)
  }
  const omitted = rulesCase(entry, [{ ...pendingRule, section_ids: ['rules_controls'] }])
  assert.equal(omitted.status, 1)
  assert.match(omitted.diagnostics.join('\n'), /must include assembly_traceability/)
  for (const trace of ['', `<!-- ${entry} -->`, entry.replace('AI-1', 'AI-2')]) {
    const missing = rulesCase(entry, [pendingRule], 'smart_questions', { trace })
    assert.equal(missing.status, 1, trace)
    assert.match(missing.diagnostics.join('\n'), /assembly_traceability.*no visible rail/)
  }
})
