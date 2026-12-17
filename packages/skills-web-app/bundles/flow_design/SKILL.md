---
name: flow_design
description: |-
  - **Capability**: product-process design — BPMN per material process with human/system responsibility, triggers, handoffs, and outcomes.
  - **Resolves**: S/T gaps by making established actors, product automation, ordered states, branches, triggers, and observable outcomes inspectable.
  - **Candidate when**: roles, approvals, handoffs, exceptions, or an explicitly material journey need an agreed process contract.
  - **Do not infer**: ordinary clicks or a vague product idea do not justify inventing actors, policy branches, or a BPMN diagram.
  - **Output**: `flow_design` panel — one BPMN per material product process, with grounded step details linked to the same diagram elements.
---

# Business Flows

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

For canvas generation or revision, read [the canvas guide](reference/canvas-guide.md).
It supplements the existing methods and output contract; it applies to both
new design and reconstruction without replacing domain-specific rules.

## Ownership and tools

The foreground Producer owns the complete flow result: process metadata in the
canonical JSON and one canonical `flow_design/{process_id}.bpmn` file per active
process. It may author and repair every file serially. When two or more process
diagrams are independent and `design_delegate_frontier` is available, submit the
complete ordered frontier with a `batch_id` and full `items` after persisting
the plan. Each item uses the artifact arguments below. A changed frontier needs
a new batch ID. Use `design_delegate` for one process or as a compatibility
fallback, dispatching independent sibling calls together. It may keep genuinely dependent diagrams serial or take
over any process when delegation is unavailable or a Worker fails. Delegation
is optional acceleration, never completion authority; there is no required
Worker count or fixed process order. A delegated Worker writes only its exact
pre-bound BPMN artifact and never canonical JSON. That Worker follows the new/existing file route in
[the output contract](reference/artifact-contract.md#structure-and-file-operations),
consumes diagnostics and repairs its own file before finishing. The Producer
uses the successful receipt for file identity, reads the relevant landed paths
for semantic integration, and writes the matching canonical state into its
WorkingCopy. It does not echo complete XML to acknowledge the receipt. The
Producer remains responsible for complete-Bundle validation, repair and the
single terminal publication.
Bind a Flow Worker with `artifact_kind: "flow_bpmn"`, its stable process ID as
`artifact_id`, and the exact BPMN path as `artifact_file`. When revising one
existing diagram and the current user assignment already defines its target
and requested change, delegate those identifiers so the Worker inherits the
assignment and reads the diagram. A new diagram, reconstruction, a split
subtask or a Host requiring an explicit `prompt` uses the bounded process
contract, relevant evidence, BPMN authoring resources and validation/layout loop.
These explicit call arguments bind runtime status and panel logs; no task
declaration or domain validator belongs in `skill.yaml`. Before serially
authoring or taking over one BPMN, call `design_focus_artifact` with that same
kind, ID, and file.

Resolve common actor names, object states, rule conditions and process handoffs
once before delegation. Give each Worker its complete process descriptor, the
relevant role cast and evidence excerpts with source locators, plus neighboring
handoff conditions. Do not require blanket rereads of every upstream Bundle.
Workers read material gaps as needed and report shared contradictions. A
targeted KAG lookup may locate such dependencies; actual source records remain
the authority. Apply the same method when the main Agent executes this Bundle.

The Producer first uses project-scoped `list` and `read` to inspect
`flow_design/flow_design.json`, the active BPMN references and relevant upstream
evidence. Read the diagrams whose semantics or handoffs the request affects. It uses `write` or `edit` to maintain canonical JSON and owned BPMN
files. It writes the canonical JSON plan before authoring BPMN so file polling
immediately exposes the complete process plan. The active author (Worker, or
Producer during serial authoring/takeover) follows the applicable file route and
final validation, running layout when geometry needs it. As each file receipt settles, the Producer updates only that process in
canonical JSON; the panel sees each filesystem change without an intermediate
commit.
Once all required file checks pass, `design_publish({action:"complete"})` validates the integrated state before saving.

The Producer keeps step supplements in root `nodes` and `node_order`, alongside `processes`. Each supplement identifies its process with `process_ref`.
For every newly generated process, deliver its BPMN and grounded details for
meaningful steps together in the same complete Bundle publication. A new result
is not complete when it contains only the diagram and leaves its step details
for a later user request. After integrating each BPMN, bind those details to
exact element IDs as described in [the step contract](reference/artifact-contract.md#step-supplements).
The storage shape remains optional for existing diagram-only projects; that
compatibility does not make step details optional in a newly generated result.
Workers still own only their BPMN files. Names, actor lanes, types, branching
conditions and routing remain in BPMN; never maintain a second editable copy
of them in JSON. The shared Panel projects those facts beside the supplements.

New processes keep `bpmn_file: null` until a validated BPMN is accepted, then
carry that durable direct reference. Do not author transient queued/working
state: the Host records Producer and Worker attempts and the Panel polls those
native events.

Read [reference/artifact-contract.md](reference/artifact-contract.md) before serial or delegated BPMN authoring. It defines the shared new/existing file routes and semantic integration. Give every Worker that same entry; script execution never publishes files.

Each process captures an end-to-end product scenario: who is involved, what the
product validates, stores, decides, sends, or waits for, in what order, and with
which decisions, grounded triggers, and exception paths. A purely external
human procedure with no product responsibility is context, not a process
artifact. One process = one BPMN 2.0 XML file.

## Maintaining existing design

The saved `flow_design` state is the authority for the current process contract
and its BPMN files. A later request changes the affected process; it does not
start a separate refinement invocation. When you re-run this skill to revise,
output the **full** updated plan, preserving unaffected process IDs, order,
roles, approved rules, and `bpmn_file` refs. Change only the affected process.
When nodes, branches, roles, system responsibilities, trigger hints, process
type, step order, membership, diagram-visible title, timer, rule, or exception
change, edit only that process's canonical BPMN file. Clear `bpmn_file` while
the accepted diagram is stale, and restore the same stable ref only after the
validated revised BPMN exists. Pure prose metadata that is not represented in the
diagram may preserve the existing completed BPMN. Never regenerate unrelated diagrams to revise one flow.
Retain the IDs of unchanged semantic entities within the affected diagram,
including roles/lanes, nodes and sequence flows. Keep an existing role's lane ID
when another role is removed; create an ID only for a new entity and repair
references when deleting or replacing an entity. Layout does not authorize
renumbering retained entities.
When the user explicitly requests replacement of all diagrams, rewrite each
active canonical BPMN file; ordinary reruns preserve unchanged files and refs.

When an existing Flow has no step supplements, read its current diagrams and
parent descriptors before adding them. A step should answer what happens and,
where material, what must hold first, what result means completion and how a
known failure is handled. Do not repeat a short self-explanatory task label or
require every marker to have a full form. Use `remarks` for ordinary rationale,
source explanation or an explicit unknown; keep actual behavior and conditions
in the purpose-built fields. Preserve cross-step rules at process level.

The step-detail notice is a request to the current Native Agent to update only
this Flow using its current Bundle definition. It does not authorize a whole-Kit
migration, overwrite another Bundle, or discard old parent descriptions,
responsibilities, capabilities, rules, triggers or exceptions. Reuse valid
diagrams and retained IDs; adding narrative supplements alone does not require
regenerating them. If the project still has an older Flow definition, update
only that definition through the existing project-file edit/validation path
when requested; changing library files alone does not change the project.

For a removed or replaced BPMN element, preserve its saved supplement until the
user's requested revision supports mapping, merging or removal. Do not reconnect
by matching a title. Keep unresolved supplements and their text/source references
visible; report the missing mapping rather than quietly dropping content.

## When to use

Use this skill when multi-role work, approval, handoff, exception handling, or an explicitly ordered user journey is a material design decision. Function cards alone are insufficient when their dependencies or outcomes must be made explicit.

Use [the product-boundary and granularity method](reference/artifact-contract.md#product-boundary-and-process-granularity)
to decide which scenarios belong here and how to separate them. Product
responsibility and observable outcomes determine scope, not a process-count
target or whether an action sounds like infrastructure.

## Close-out evidence

Close after the required BPMN artifacts, applicable step details and grounded process rules are persisted. These processes primarily add S and T evidence because roles, sequence, branches, and outcomes become inspectable and testable. U may improve only when drawing the process resolves a previously unclear business rule. Report the persisted evidence behind those changes; process count alone adds no clarity.

### Typical evidence guidance

- Persisted actors, ordered steps, branches, handoffs and observable outcomes can provide S/T evidence under the shared rubric; explain what is clear or still inconsistent in the current design, without a fixed increment.
- Resolving a previously unclear actor, rule or business boundary can also provide U evidence; the direction and size of any score change follow the saved facts and current agreed scope.
- A metadata-only plan without BPMN, missing branches/outcomes, or a diagram that reveals unresolved policy questions may leave scores unchanged or lower them.

## Output contract

Process metadata, grounded step supplements and one BPMN artifact per process land in the `flow_design` panel. The generated BPMN exposes lanes, decisions, exception paths, and observable outcomes where they apply. The process/step outline locates the same continuous details document; graph selection locates the corresponding supplement without creating another fact owner.

### Pre-Design Context (Read Prior Skill State Before Designing)

Before proposing processes, inspect the `<persisted_design_state_doc>` for output from previously-completed skills. Use them to ground the flow:

| Prior skill | What to extract | How it shapes flow design |
|---|---|---|
| `smart_questions` (answered) | App basics (`const_identity_needs`, `const_data_retention`, `const_usage_devices`), existing login/storage settings when present, and relevant domain/workflow answers | Identity, retention and devices constrain the user journey without selecting registration, a database or native delivery. Preserve explicit existing login/storage decisions; domain answers identify evidenced responsibilities and scope. |
| `research` (confirmed + findings) | Competitor workflows, industry-standard process patterns, domain conventions | Compare a pattern with this product’s actors, rules and outcome. Cite the finding when it informs a proposal. Use it as a product rule only when project evidence establishes that rule. |
| `function_modules` (confirmed) | active function cards and their `details` behavior, inputs/results, limits and exceptions; priorities and rejected status | Start from active capabilities and preserve their established boundaries. Derive roles only from the user, answered questions, or confirmed flows; a function card does not itself prove a stakeholder list. |

Select only evidence allowed by the current request. Read actual QA answers and
relevant function details, not just their titles or summaries. An unresolved
choice does not cancel an established limit: model the known behavior and leave
the unchosen alternative open rather than committing it as a task or branch.

If NONE of these prior skills have run (e.g. very first turn, or triage routed directly to flow_design), fall back to the user's raw requirement. In that case infer stakeholders and process scope directly from chat text, but stay conservative (don't invent roles or steps the user didn't imply).

**Hard rule**: don't re-derive information that `smart_questions` already captured. If `const_auth_mode=anonymous`, DON'T design a "账号注册" process. If the evidence establishes an unnamed end user, use `用户`; add `管理员` or another actor only when an established responsibility requires it. Generic titles do not make invented roles grounded.

### Heavy content lives in files (lazy artifact reference)

BPMN XML is LONG and never appears in your plan output. The process's
`bpmn_file` stores the accepted path; the panel fetches XML only for the
selected process.

- Project path: `flow_design/{process_id}.bpmn` holds the XML.
- State: `processes[process_id].bpmn_file` carries the relative ref (e.g. `flow_design/P-001.bpmn`).

When you need a sample plan, an accepted BPMN reference or a step mapping,
consult the [Flow authoring examples](reference/flow-examples.md). Use the
[step contract](reference/artifact-contract.md#step-supplements) for detail
fields, reading order and existing-file compatibility.

### Process role and structure

Classify each process by its role in the product. This supports review ordering
(core first, auxiliary last); it is separate from a delivery priority or a
process's structural pattern. The Panel keeps these classifications in Details,
leaving the ordinary view to the process description and diagram.

| Tier | What it is | Typical examples | `tier` field value |
|---|---|---|---|
| **core** | User-facing flows that deliver the product's primary value — the reason this application exists | Sales pipeline stage progression, order fulfillment, the approval chain a product is built around | `"core"` |
| **business** | Supporting business workflows — routine operations that back the core flows | Contract creation + approval, customer onboarding, billing reconciliation | `"business"` |
| **auxiliary** | System / administrative flows — notifications, logging, housekeeping, exports | 系统消息通知, 异常告警, 日志归档, data export jobs | `"auxiliary"` |

**⚠️ TWO SEPARATE DIMENSIONS — do NOT confuse them:**

| Dimension | Field name | Allowed values | What it describes |
|---|---|---|---|
| **Business value** | `tier` | `"core"` / `"business"` / `"auxiliary"` | How important the process is to the product's core value |
| **Flow shape** | `process_type` | `"linear"` / `"approval"` / `"parallel"` / `"event_driven"` | The dominant structural pattern (sequential / approval / concurrent branches / event race) |

Both fields are independent. A `core` process can be `linear` (simple checkout) or `approval` (purchase order). A `business` process can be `parallel` (concurrent onboarding tasks). Choose each field based on its own dimension.

Guidelines:
- A selected flow-design round needs at least one material process. If no process can be named from established evidence, do not invent one; return to the current U-gap decision instead.
- Assign `core` by the product value that process delivers, not a target distribution across tiers. Deployment or maintenance can be core when that is the product's purpose.
- `auxiliary` processes are often OPTIONAL — skip them when the user's requirement doesn't mention them (don't pad the flow count).

### BPMN authoring reference

`reference/bpmn_authoring.md` is the single authoritative contract for BPMN
structure: the exact lane-reference grammar, IDs, output boundary, minimal
complete example, anti-example, and self-check. The Producer reads this pinned
resource for serial authoring. A delegated BPMN Worker receives the same
resource with its bounded assignment. The active author runs the Bundle's
file validation/layout pipeline; the Producer integrates the validated file
receipt and checks cross-process consistency before publication.

### Workflow: plan → author and integrate → close-out

The plan and its BPMN authoring happen in one foreground Producer run — no extra
confirmation and no detached background generation. Write the metadata plan
with pending records; never claim it is complete
before the BPMN artifacts settle.

1. **PLAN.** FIRST decide the product-wide role cast. It includes the built-in
   role with stable `id: "System"` whenever the product has an active
   responsibility in the process. Its canonical display name follows the authored
   language (`系统` in Chinese, `System` in English); IDs and
   display names remain unique. THEN maintain ALL process
   descriptors in ONE complete canonical state. The
   cast is decided once so every process + BPMN lane reuses the SAME names
   (no 主管/审批主管 drift). `process.stakeholders` MUST be drawn from
   `roles[].name`. NO BPMN XML in the plan.

   Write this complete canonical JSON with empty/null BPMN refs for new work.
   For revisions, clear the ref on each process whose diagram must change. Then
   finish that file write before BPMN authoring starts. File polling makes the
   unresolved artifact reference visible immediately.

2. **AUTHOR AND INTEGRATE.** The Producer may author every process BPMN serially
   itself. When delegation would materially help, it dispatches independent
   processes in one `design_delegate_frontier` call when available (otherwise
   sibling `design_delegate` calls), and supplies
   `reference/bpmn_authoring.md`, the exact `artifact_file`, and one bounded
   process assignment to a Worker. The Worker writes and repairs one
   BPMN at that path, follows the output contract's new/existing file route,
   and repairs failures in the same Worker loop. The Producer uses the final
   receipt to identify the artifact, reads the relevant semantic paths against
   source constraints, and updates that process's `bpmn_file` reference after
   acceptance. Serial authors use the same route and semantic check. Preserve
   every unaffected process.

3. **VALIDATE, PUBLISH, AND CLOSE.** Apply the output contract's semantic
   integration to all affected processes: compare actual tasks, conditions and
   receiving roles with the current request and saved constraints. Check role
   drift, duplicate processes, broken hand-offs and missing core coverage;
   correct known owned mismatches before publication. When a request names
   multiple processes, verify the requested change in each one.
   Every referenced BPMN must already have passed the per-file final validator;
   do not assemble or resend a complete UTF-8 artifact map through the model.
   Integrate the affected step supplements using the accepted BPMN IDs. Pass
   `nodes` with the current cast/process in file-validator context when present;
   repair ambiguous mappings and report retained `unmapped_nodes`. Recheck
   changed step conditions/results against the corresponding BPMN path; prose
   cannot make a missing branch or handoff exist.
   Call `design_publish({action:"complete"})`. On `invalid`, repair the reported
   canonical-state defects in the same WorkingCopy and retry.
   After all processes are
   published, report the persisted
   evidence that the completed flows add across U/S/T, plus any grounded next
   choices. If some processes cannot be completed, report the affected ones and
   why instead of recording an optimistic score.

After publication, inspect the refreshed Design projection once to confirm it
matches the accepted WorkingCopy and report the actual changed behavior. An
unresolved upstream decision remains an evidence gap, not permission to invent
policy or edit another Bundle. G/R/A handles subsequent cross-Bundle drift;
it does not replace the Producer's prepublication semantic integration.

**Process ordering**: default `core` → `business` → `auxiliary` (by `tier`). Group by role, product area or dependency when that makes the current scenarios easier to review. Preserve an established useful order on revision; the number of processes does not select a reading order.

**Hard constraints**:
- The plan must carry COMPLETE descriptors (description, stakeholders,
  system_responsibilities, trigger_hints, business_rules, exception_handling)
  — BPMN is authored only from this established state and the role cast.
- Every active process includes the canonical display name of role `id: "System"`
  and at least one concrete
  `system_responsibilities` item. If the product has no responsibility in the
  procedure, omit that procedure rather than drawing human-only choreography.
- `trigger_hints` records only established asynchronous or event-waiting
  timer/message/error/conditional/signal facts. A state change produced by the
  immediately preceding task (for example, “status becomes closed, then
  archive it”) is not a conditional trigger: keep the condition in
  `business_rules` and express the outcome with the responsible activity and
  normal sequence/gateway flow. Do not add decorative events; do not flatten a
  genuine external, delayed, or independently observed trigger into a generic
  task.
- When two named roles can perform exactly the same action with no distinct
  responsibility, prefer one established shared role (for example, `评审者`)
  during plan authoring. Keep separate roles and lanes only when the product
  must expose their different responsibilities; then model the assignment or
  hand-off explicitly instead of cloning an entire process without semantic
  difference.
- Decide `roles` (the cast) up front; every `stakeholders` value and BPMN lane name must reuse those exact names — a lane named outside the cast is rejected. One 词表 for all.
- Before publication, review the complete current WorkingCopy for cross-process consistency (role drift / duplicate processes / broken hand-offs / missing core coverage). Classify findings as:
  - **wording-only fixes**: clarify metadata without changing diagram-visible meaning; preserve `bpmn_file` only when the current BPMN still represents the revised contract. A changed rule outcome or condition is a semantic change even when edited as text.
  - **structure fixes**: when nodes, branches, roles, step order, or process membership must change, edit only each affected canonical BPMN file.
- Don't re-derive what `smart_questions` / `function_modules` already captured (e.g. if `const_auth_mode=anonymous`, don't propose a "账号注册" process).
- Check process boundaries against the current request: combine duplicate descriptions of the same scenario and separate independently triggered outcomes when that makes their responsibilities and handoffs clearer. Preserve material branches and requested coverage; do not add, omit or merge processes to meet a count.
- `reference/bpmn_authoring.md` owns BPMN semantics; the output contract owns the applicable file route. Every authored or revised file must pass `validate-final-bpmn-file` before acceptance. For delegated work the Worker repairs it; the Producer does so for serial authorship or takeover.

### Pre-Close-Out Self-Check

Every new or revised BPMN must pass the applicable file route and final
validation in its active author before publication. Do not rerun layout solely
to acknowledge a validated Worker receipt or to make a geometry-preserving edit. Candidate-format checks stay inside delegated
Worker repair loops. Before close-out, check the complete WorkingCopy and state:

1. **Every process accepted** — every active process has a non-empty `bpmn_file` and a readable BPMN artifact. If any attempt failed without a fallback succeeding, tell the user which failed and why.
2. **Summary numbers match**: if you claim N processes in the close-out chat, `process_order.length == N` and every listed process has its artifact ref.

### Rules and exception descriptors

When authoring or materially revising these descriptors, read
[their method and examples](reference/flow-examples.md#descriptor-details).
Keep conditions, outcomes and supported recovery explicit; unknown responses
remain gaps, never invented policies. Preserve existing descriptors on unrelated edits.

### Anti-Patterns

- **Closing with a metadata-only plan** — a close-out without BPMN strands the design at "descriptions only, no BPMN". The Producer must author or integrate every required canonical BPMN before complete publication; optional delegation does not change that responsibility.
- **Close-out without evidence** — after persisted evidence is complete, summarize what the flows clarified and any remaining material gaps before offering evidence-grounded next choices.
- **All processes in one BPMN blob** — each process gets its own accepted artifact ref. Do NOT nest multiple `<bpmn:process>` elements in a single XML document.
- **Emitting `bpmndi:*` / `dc:*` / `di:*` elements in a structure candidate** — let the Bundle layout script produce the canonical positioning before the Producer writes the final artifact.
- **Element ids without process prefix** — causes id collisions when multiple processes render together. Always use `{ElementType}_{process_id}_{num}`.
- **Process without a start or end event** — BPMN requires both. Every process has exactly one `<bpmn:startEvent>` and at least one `<bpmn:endEvent>`.
- **Assuming infrastructure is outside every product** — distinguish internal implementation work from a responsibility the current product actually exposes. Deployment, environment setup, migration or CI/CD may be the product's core user journey; apply the output contract's product-boundary method rather than assuming another platform handles it.
- **Human-only procedure presented as a product flow** — every process must reveal an actual product responsibility in the role with stable `id: "System"`, using its canonical display name.
- **Known automation flattened into generic tasks** — state product work in `system_responsibilities`; author it with the appropriate BPMN activity type.
- **Decorative BPMN events** — only express timer/message/error/conditional/signal facts established in `trigger_hints`.
- **Inventing stakeholder roles not mentioned by the user** — use a generic name only for an evidenced participant; neither an organization title nor `管理员` is a default extra actor.
- **Vague business rules** — a rule like `按公司规定执行` is worthless. Rules must be specific, testable assertions. If no concrete rule can be stated, drop the item rather than padding.
- **Process counts replacing domain judgment** — duplicating a scenario per click or trimming established scenarios to a size-based quota both obscure the product. Choose coherent end-to-end boundaries and useful grouping from the actual tasks, without size-based process counts or tier quotas.

See the [worked contrasts](reference/flow-examples.md#diagnosing-common-mistakes) when diagnosing IDs, misplaced DI, invented stakeholders or vague rules.

### Process-edit rules (skill-specific)

- A persisted process is the current design, not evidence of user approval. Address user objections by revising the relevant process content. When revising legacy state, remove the obsolete process `is_confirmed` marker while preserving other fields; do not rerun only to remove it.
- To remove a process, drop its id from `process_order` in your output. `process_order` is the source of truth for which processes are live — both the panel and the deliverables check key off it, so a process not in `process_order` is gone everywhere. Don't rely on a `deleted` flag.
- When revising descriptions, rules or stakeholders, preserve unaffected metadata and artifact refs. If diagram-visible meaning changes, clear only the affected process's ref and repair its BPMN as described in Maintaining existing design; restore the same path after final validation.
- For replacement BPMN, keep the same canonical file path and repair target, not an accepted ref to a stale diagram. Clear the affected `bpmn_file` while revising and restore that path only after final validation. A retry repairs the same artifact.
- The Producer treats the active processes' `bpmn_file` refs as the complete
  Flow artifact set. A successful save removes BPMN files no longer referenced
  by the canonical process map in the same atomic publication.
- Wording-only fixes do not require regenerating a correct diagram. A change in conditions, outcomes or responsibilities does require updating the affected BPMN, not waiting for a separate diagram request; never regenerate unrelated processes.

At handoff, identify the changed process, the branch or handoff checked against its source, and any unresolved decision. Every active process needs its accepted BPMN reference. For new processes, check that the grounded details for meaningful steps are bound to the landed elements. Preserve existing diagram-only files on unrelated edits. Return control for the normal fused assessment.
