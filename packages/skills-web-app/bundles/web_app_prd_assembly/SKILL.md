---
name: web_app_prd_assembly
description: |-
  - **Capability**: generate or update one development-ready Web App PRD from current design evidence and user material.
  - **Candidate when**: the user asks to generate, export, update, or inspect a complete PRD.
  - **Do not infer**: PRD assembly is an on-demand delivery action, not a required design gate and not permission to mutate owner Bundles.
  - **Output**: one stable canonical `prd.html`; Git stores history.
---

# Web App PRD Assembly

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

Produce a product specification, not a summary of design panels or a report
about the assembly process. Product, design, engineering, test, implementation,
and operations must be able to understand the same product behavior without
knowing DSH, Bundle schemas, state revisions, or internal artifact mechanics.

## Execution ownership

The active foreground executor (main Agent or Producer, selected by `execution.mode`) owns the complete logical job:

1. inspect the template, current PRD state, relevant passages and their evidence;
2. create or target-edit `web_app_prd_assembly/prd.html` and its canonical JSON;
3. run the shared contract's file-mode check on the whole HTML document,
   finalizing new documents or changed visual projections and validating
   prose-only edits of finalized HTML;
4. inspect its exit status and diagnostics with the exact source files, state and Bundle-owned template;
5. use every returned diagnostic to make the smallest targeted repair;
6. keep the accepted state and artifact bytes in the WorkingCopy;
7. after the script passes, call `design_publish({action:"complete"})` to
   validate the schema and declarative rules before saving atomically.

After successful finalization, a prose-only correction or a presentation-only
stylesheet update can reuse the existing figures if their bytes, directives,
source bindings and visual inputs still match. Run `validate-html-file`
on the edited document, including when the correction occurs in the same
invocation. A new, missing or changed visual projection requires finalization.
`validate-html-file` is read-only and returns JSON diagnostics: pass `input_file`
and the complete state/source inputs, and omit `output_file`. Artifact-writing
calls require HTML stdout; diagnostic JSON is never an HTML artifact.

Like every other heavy Bundle, a new PRD keeps `html_file: null` until the
validated document exists in the Producer WorkingCopy. When revising a saved
PRD, retain its existing accepted `html_file` reference throughout the update,
including an interrupted or failed attempt; do not clear it to signal progress.
Host execution attempts, not canonical PRD fields, describe queued, working,
failed, or completed work.

The executor uses the project-scoped `list` and `read_design_file` tools to inspect current
evidence, then `write` or `edit` for its owned state and HTML. On a later user
request it locates and reads the affected chapters, then modifies those
chapters, answers, decisions, and temporary-completion ledger in place. It preserves
unaffected content and never starts a new question round merely because an
existing PRD answer needs revision.

For an existing PRD with embedded visuals, use the [file-mode text review](reference/artifact-contract.md#review-existing-prd-text)
to locate and read exact passages without transferring generated image or SVG
data. Edit the smallest exact prose fragment in the original file, leaving
unaffected figures in place. Pass whole files to the existing script by path
when validation or visual projection needs them.

The Producer performs the complete PRD assembly itself and retains validation
and publication authority. It may use read-only evidence tools for independent
source inspection, but does not delegate PRD file authorship.

Core owns path isolation, schema/declarative checks, atomic Design Files writes,
Git publication, and UI refresh. This Bundle's ordinary script deterministically
projects fixed visual artifacts and checks PRD semantics. The Producer owns
evidence selection, invoking that projection, repairs, and the final publication
decision.

## Shared output contract

Read [reference/artifact-contract.md](reference/artifact-contract.md) and its linked template before writing. These define the single HTML shell, visual reference syntax and file-mode finalization shared by normal PRD assembly and reconstruction.

## PRD writing standard

Use the user's requested scope for prose, figures and acceptance alike.
For a limited PRD, name the boundary in the scope chapter and use the
[chapter record IDs](reference/artifact-contract.md#requested-scope) for mixed
sources. Keep relevant unresolved decisions visible. Resume unfinished work
only when needed for this request and authorized. Leave unrelated work alone.
Concise changes the level of detail. Keep figures by default. Only when the
user explicitly requests text without figures, set `data-prd-visuals="none"`
on the affected chapter headings. Keep the source citations and record IDs.
A local edit preserves the rest of the PRD.

Write a conventional implementation-oriented PRD, not a collection of schema
tables. Prose carries the product reasoning; tables are supporting indexes for
comparison, lookup, matrices, field definitions, and exact rule values. Never
replace a chapter's explanation with one or more tables.

Use a progressive narrative in each applicable chapter: context and user
problem, intended outcome, product behavior, rationale and boundary, important
rules or exceptions, dependencies, and observable acceptance. Explain only
facts supported by the allowed evidence; use the existing temporary-completion
rail when a necessary decision is unsupported.

In particular:

- product definition explains the problem, product judgment, goals, principles,
  and non-goals as a coherent argument;
- user and scope content follows real scenarios and outcomes before summarizing
  segments or release scope in a table;
- capability architecture has one subsection per in-scope Epic/module and explains its
  user value, responsibility, boundary, collaboration, main behavior, rules,
  exceptions, priority, and dependencies;
- when saved AI capabilities contribute to the product, explain them in that
  existing capability chapter using their actual owner evidence. Preserve the
  entries and supplied context, action-condition-result behavior, result
  adoption and human authority, resources/collaboration boundaries, and
  meaningful exceptions and recovery. A generic “AI assists” paragraph does
  not replace these implementation-relevant requirements. Related Page,
  role/control and acceptance chapters retain the relevant constraints;
- after the solution overview, every active in-scope `F-xxx` has an independently
  readable functional requirement covering its goal and scenario, actor and
  entry/precondition, system behavior, outcome, rules and exceptions, related
  Page/Flow evidence, and unresolved gaps. An Epic summary or one-line function
  table never substitutes for these functional requirements;
- format each functional requirement for scanning: one short prose paragraph
  states user value and the capability boundary; a compact bullet list states
  actor, entry, preconditions, inputs, and outputs; a numbered list states the
  main interaction or processing sequence; and a final bullet list states
  observable states, rules, exceptions, dependencies, related Page/Flow
  evidence, and unresolved gaps. Omit unsupported fields instead of inventing
  them. Do not simulate this structure with a stack of bold-labelled
  paragraphs;
- business information explains object lifecycles and relationships from
  `business_data` before any data dictionary. Distinguish subtype inheritance
  from association, explain both quantity directions in ordinary language,
  and preserve undecided quantities. Do not turn types into sample instances
  or copy inherited fields into a second owner;
- business rules explain why, when, and how controls apply before the rule table;
- integrations, notifications, security, analytics, quality, and operations
  explain runtime behavior, failure handling, and ownership instead of merely
  listing fields;
- acceptance criteria connect to the described behavior and are observable and
  testable; avoid generic claims such as “good experience” or “high performance”.
  Retain each in-scope, populated `quality_acceptance.requirements[*].verification` in
  the acceptance chapter, alongside its criterion. Keep the source's concrete
  procedure wording, including repetitions, negative attempts and fallback
  checks; flag a source contradiction beside it rather than silently repairing
  the owner. Readable prose, lists or quotations are sufficient. A table of IDs,
  conditions and pass criteria does not retain these steps. These are designed
  verification instructions, never a claim that tests have actually passed.

Do not inflate the document with repeated wording or arbitrary prose. Concise
means shorter reasoning and fewer examples, not removal of the reasoning.
Detailed means implementation-ready elaboration, not a larger table.

## Evidence authority

When function_modules contains optional structured `details`, consume its
purpose, situation, behaviors, inputs, outputs, limits and exceptions as
function-local specifications, not just the card description. Preserve their
meaning in the relevant functional requirement; do not flatten them into an
Epic index or invent missing fields to fill a template. Source `references`
are locations of evidence, not approvals. Read their exact pinned version
when needed, and compare with current owner evidence and later user intent;
an obsolete, unavailable or positional-array source cannot prove a current
decision. Existing shared Flow/Rule/Data/Access owners remain authoritative
for their shared specifications. Do not write back to functions or source
owners merely to assemble the PRD.

Read current owner state from `<skill>/<skill>.json` and artifacts referenced by
it. Use this precedence for every decision:

1. current user instruction;
2. confirmed owner evidence;
3. unconfirmed owner evidence;
4. conservative PRD-local AI completion.

Preserve the evidence's certainty where each claim is used. A saved Research
report is a source of observations and interpretations, not confirmation that
every external-product claim is established. Carry its source scope, contrary
evidence and unresolved limits into the requirement and decision text. A page
that does not document a capability cannot establish product-wide absence;
comment/reply activity cannot establish immutable full-history retention.
The user's own requirement can stand on its own without a competitor-absence
justification. Likewise, an upstream proposal, rationale or example does not
become an agreed scope exclusion or mandatory rule merely by entering the PRD.
Source authorship and a source reference do not mean user confirmation.

Before calling evidence missing, inspect the relevant current owner through
the project-scoped list/read tools. Distinguish a file omitted from script
`input_files`, an unread/unavailable file, and a genuinely absent owner. Include
all canonical sources used by the document, not only visual indexes, in the
finalization/validation input. On a missing-input diagnostic, repair that input
first; never delete grounded source annotations or invent a pending assumption
to make the validator accept the same omission.

For a migration-only request, validate the existing PRD with these exact current
sources before changing content. A stylesheet or transport-input diagnostic
does not authorize new product decisions, new provenance entries or rewriting
source-backed chapters. Keep the existing source references and still-valid
assumptions; repair only the actual representation/contract incompatibility.

Use only the source owners declared for the chapter in the template. Never
rewrite owner state or copy it into a parallel JSON ledger. Resolve naming
differences into one product vocabulary while preserving the actual semantics.
Do not average contradictory facts: state the adopted decision, reason, impact,
and confirmation owner in the PRD.

Encode sources directly on each chapter H2 as `data-prd-sources`; use
`data-prd-provenance-ids` only for temporary completions in that chapter. List
only sources actually used. Content quoted, summarized, reorganized, rewritten,
or synthesized from existing Design Files is ordinary grounded PRD content and
must not receive a purple rail. A direct, unchanged quotation may additionally
use `prd-verbatim-source` with its exact `data-prd-source-ref`; finalization
verifies that quotation against the fixed source text before publication.

## Temporary completions and pending assumptions

Create an `ai_provenance` state item only when the Producer must temporarily
fill an unsupported product decision so the PRD remains structurally complete.
Every item uses `operation: completion`, records its affected `section_ids`, a
concise `description`, the source refs considered, and a non-null `assumption`
with `decision`, `reason`, `impact`, and `decision_owner`. Wrap only that
temporary content in a transparent
`<div class="ai-provenance" data-provenance-id="AI-001">...</div>` purple left
rail. A marker may cover adjacent paragraphs, a list, or a table, but must not
contain grounded content merely because the Producer authored its wording.
Include each pending assumption in the final “决策、待确认与追溯” chapter and
mark repeated rendering with the same provenance ID.

The PRD must remain implementable when design evidence is incomplete. Fill the
smallest necessary semantic gap conservatively instead of blocking merely
because an optional design Bundle has not run. Use an `operation: completion`
item with its required `assumption`, keep its visible product content
inside the provenance rail, and ask for confirmation rather than presenting
the decision as user-approved.

Do not invent customer-specific SLA, laws, commercial terms, real credentials,
endpoint addresses, or irreversible commitments. Leave those as explicit open
questions. Ordinary connective words do not need their own ledger item, but
they must remain inside the marker for the generated passage they connect.

An empty `ai_provenance` array is valid only when every normative product
decision has direct support. Check each passage against its cited evidence.
For business information, rules, access, integrations, notifications and
acceptance, cite and supply the chapter's authority only for supported prose.
An unrelated file provides no basis. When the template permits Smart Questions,
a verified quotation of a complete free-text answer can stand on its own.
Preserve uncertainty and authorship. Check actual user instructions separately.
A user label alone cannot verify a quotation. If a user decision has no usable
source for this chapter, report the precise gap and retain the decision without
calling it an AI assumption or starting another Bundle. Mark only unsupported
PRD-local proposals with their pending assumptions. Keep the whole proposal
inside its rail and leave sourced passages outside.

## Visual evidence

Follow the shared artifact contract’s visual directives. For chapters with figures, place each process, page and Whiteboard explanation beside its corresponding empty visual-item pair. The script fills that pair from exact owner files. Read a Whiteboard as the saved explanation or proposal it is. Assembly does not upgrade its certainty.

## Writing workflow

### 1. Establish the anchor

Only when no document exists, prepare schema version 8 with the product title, requested detail level,
`ai_provenance: []`, and `html_file: null`. Keep this in
the WorkingCopy while assembling the document; do not publish an intermediate
state. Compose `web_app_prd_assembly/prd.html` from the template, replacing its title placeholders and chapter guidance while keeping the stylesheet, headings and visual markers intact. For long or complex documents, write coherent sections so work can resume from verified content; a short document may be written together when the Host can handle it.
Read owner states as needed per chapter; independent evidence reads may run
together, but do not preload every visual artifact into model context.
If a document already exists, continue in that file with its current provenance.

When reading a version 6 or 7 project, drop legacy `status`,
`failure_reason`, and `source_digests`, migrate to version 8, and treat its `html_file` as accepted
only when the referenced document is readable. Normalize the legacy
Bundle-relative `prd.html` value to the project-relative
`web_app_prd_assembly/prd.html` reference. Git publications provide history.

### 2. Write in bounded sections

Group adjacent short chapters when their evidence is ready. Split dense chapters
by function, process, page or another independently readable requirement. Work
in the single existing HTML file. For revisions, follow the changed fact only
to passages, figures and provenance that actually depend on it. After an
interruption, use the last verified passage or remaining template anchor to
locate the next unfinished item. For examples, editing anchors and recovery details, read the
[section editing guide](reference/section-editing.md) as needed.

### 3. Cross-check the product model

For a new PRD, check the requested scope. For a revision, apply these
checks to the affected requirements and their actual dependents. The file-mode
HTML check covers the complete document in either case.

- no title placeholder or unfulfilled template guidance remains; required
  chapters and applicable owner entities have actual prose, not just headings;
- users, scenarios, roles, flows, pages, and acceptance use consistent names;
- each capability has an outcome, priority, page or explicit non-UI path;
- each state-changing action has actor/system, trigger, rule, result, and failure behavior;
- object, field, rule, permission, integration, notification, and acceptance references resolve;
- each illustrated chapter includes the visual directives for every active flow, completed page prototype and saved Whiteboard in scope;
- every purple temporary-completion marker matches exactly one non-null pending
  assumption and the correct chapter;
- grounded passages remain normal content and list their actual source owners.

## Review affected content

Review newly written or revised chapters and the passages that depend on them
against the current revision’s pinned owner evidence. Check their headings, source annotations,
provenance IDs, pending assumptions and visual references with relevant evidence already in context or bounded reads when needed. Repair source-proven
document issues within the requested scope,
then recheck the affected chapters and source annotations. Ask the user when a
real product decision is required. Report missing or unresolved optional evidence as a gap and continue where the existing contract allows. Supply omitted required input files; if a required owner or referenced artifact is missing or invalid, preserve the draft and report the specific incomplete operation. Do not edit the owner Bundle or repeat an unchanged attempt. After publication, G/R/A owns ongoing cross-Bundle drift checks.

### 4. Finalize inside the same agentic loop

Keep `<html lang>` in the authored document's language. Fixed visual labels use
that language as described in the shared contract; source business names remain
unchanged and switching the Host UI does not translate the document.

Once prose and provenance are complete, run the file-mode check selected above
on the already-written HTML with the complete state and source inputs.

If the file-mode check exits nonzero, keep the existing HTML and sources, leave a new
`html_file` null, and report the specific operation as incomplete. Ordinary
schema validity cannot override that failure. Apply the smallest useful repair
and retry only when an input or capability has actually changed. A repeated identical diagnostic with no file or
state progress is a real failure and must be reported; do not launch an
automatic full-document regeneration.

After successful validation, persist that same state with its accepted
`html_file` reference. Then call `design_publish({action:"complete"})` so the already-written state
and HTML publish atomically. In the user-facing summary, report the canonical
path and pending-assumption IDs. The Panel legend and document use the
template-defined transparent light-purple left rail only for unsupported
temporary completions that still need confirmation.
