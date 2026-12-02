---
name: role_access
description: |-
  - **Capability**: define product roles, how each role is obtained, the concrete operations each role is allowed or explicitly forbidden to perform, and optional single-parent permission inheritance.
  - **Resolves**: S/T gaps where actors are known but authorization boundaries, target ranges, runtime conditions, or extra verification remain unclear.
  - **Candidate when**: different users or service identities use the product differently, a flow/page contains protected actions, or the user explicitly asks for roles, permissions, RBAC, or access control.
  - **Do not infer**: a job title, flow lane, persona, or page visitor is not automatically a product role; do not invent organization levels or enterprise separation-of-duties rules.
  - **Output**: `role_access` panel — editable roles with assignment rules, local permissions, and an optional same-source inheritance graph with read-only ancestor permission sources.
---

# Roles and Permissions

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

For canvas generation or revision, read [the canvas guide](reference/canvas-guide.md).
It supplements the existing methods and output contract; it applies to both
new design and reconstruction without replacing domain-specific rules.

## Ownership and tools

Before authoring, read [the output contract](reference/artifact-contract.md)
for field meanings, examples and checks shared by design and reconstruction.

`role_access/role_access.json` is the only canonical state. The foreground
Producer uses project-scoped `list` and `read` to inspect that state, GROUND,
and the smallest relevant Design evidence. It uses `write` or `edit` to maintain
the complete authorization design in its owned WorkingCopy. This lightweight
skill is completed directly by the Producer.

The Producer calls
`design_validate({outcome:"complete"})`, repairs every schema or declarative validation diagnostic in
the same WorkingCopy, and repeats
until valid. It then calls `design_publish({action:"complete"})` to publish the
reviewable proposal. A panel save already persists the
user's edits; later runs read and preserve them.

## Maintaining existing design

The saved `role_access` state is the authority for the current authorization design. A later request changes the affected role or permission; it does not create a parallel permission matrix.

- Read the current state before a material revision when the relevant role, assignment rule, permission, condition, or extra requirement is not already visible in the current design context.
- Preserve unaffected role and policy IDs, order, wording, conditions, and requirements. A policy belongs to one role only, so editing one role must never alter another role's policy record.
- For the first material role design and for any later add, rename, delete, reassignment, permission change, or condition refinement, maintain the complete updated state in the Producer's WorkingCopy, preserving unaffected records and including the complete changed order list. A deletion drops the role or policy from the state and from its order list. Panel saves already persist edits and must not be repeated merely to continue the conversation.
- Preserve existing inheritance edge IDs, direction and explanation. Removing a role
  removes its own policies and incident inheritance edges in the same state; it
  never deletes another role or copies a removed parent's permissions to its children.
  A parent-policy edit can affect descendants' inherited view: name that impact
  and keep those policy records at their original owner. Changing an assignment
  rule does not change descendants' assignment rules.

## Prerequisite evidence

This Bundle deepens established capabilities and protected journey actions from `function_modules` and `flow_design`. Treat their persisted records as references and never copy them into a parallel function or flow model. When either source is absent, keep only roles and permissions grounded by the current request and visible design evidence; do not invent actors or protected actions to complete the panel. The user may explicitly authorize reasonable assumptions, but unsupported decisions remain assumptions rather than facts attributed to another Bundle. This evidence relationship is not a fixed execution order.

## Post-write Design projection self-check

After material changes and before ending this skill, compare the affected roles and permission decisions in the refreshed revision-pinned Design projection with the available `function_modules` and `flow_design` evidence. Reuse unchanged evidence already in context. Repair source-proven issues owned by `role_access` within the requested scope, then recheck the affected result. Ask the user when a real authorization decision is required. If an upstream Bundle or record is missing, malformed, or unresolved, report that non-blocking evidence gap without undoing the valid write, editing another Bundle, or retrying indefinitely. After the write enters the Design Project Git history, G/R/A owns ongoing cross-Bundle drift checks.

## When to use

Use this skill when the product needs an explicit answer to two questions: how an identity receives a named role, and what that role may do. It is appropriate after actors or protected product actions are known, or whenever the user directly asks to design or revise access control.

Do not use it to repeat personas, job descriptions, responsibilities, organization charts, workflow participation, or page navigation. Those facts may provide evidence for a role, but a role exists only when a distinct permission set is needed. Public access is a permission decision outside this granted-role panel. A function or page being visible does not by itself prove that every visitor may operate it.

The general Web App model assumes one current role per user or service identity within the product context. An optional single-parent chain can reuse an evidenced permission set; it does not grant the identity multiple roles. Products that intentionally compose multiple roles, require multiple parents, calculate permissions from organization hierarchy, or require separation-of-duties matrices belong in a custom enterprise skill.

## Close-out evidence

Close only after the visible roles, assignment rules, and material permission decisions are persisted and reviewed through the native panel, with every completion issue repaired. A reviewed role design primarily adds S and T evidence because authorization boundaries and observable allowed behavior become inspectable. It may improve U only when resolving roles clarifies who the product actually serves. Report the persisted evidence behind those changes; role or permission count alone adds no clarity.

### Typical evidence guidance

- Reviewed roles, assignment conditions and material permission decisions provide evidence about authorization structure and observable allowed behavior under the shared rubric; no fixed S/T increment follows from producing a role design.
- Resolving an unclear actor or product boundary can also provide U evidence; any score change follows the saved facts and current agreed scope, not a fixed range.
- Empty roles, permissions copied from job descriptions, uncovered protected actions, or broad access without a grounded condition may leave scores unchanged or lower them.

## Inputs and authority

Before proposing roles, inspect GROUND and the smallest relevant set of persisted design evidence:

| Prior evidence | Extract | Use in this skill |
|---|---|---|
| `smart_questions` / GROUND | established users, account mode, membership or invitation facts | identify grounded identities and assignment rules |
| `function_modules` | active user-facing capabilities | find product areas that may contain protected operations; do not turn every function into a permission |
| `flow_design` | actors, approvals, handoffs, exceptional actions | inventory who performs material actions; a lane is evidence, not automatic permission |
| `business_data` / `business_rules` | business things, visible states, eligibility and prohibitions | write a natural `applies_when` or explicit deny only when required |
| `page_design` | visible actions on lists, details, forms, and workspaces | check that every protected user action has a role decision |

If those artifacts do not exist, use the user's current requirement conservatively. Prefer simple roles such as User and Administrator over fabricated department titles. Never invent identity-provider groups, organization levels, API scopes, endpoint names, or database identifiers.

The output contract defines `roles` and `policies` as ID-keyed mappings,
`role_order` and `policy_order` as ordered ID lists, and each policy's singular
`role_ref`. Read that installed resource before authoring.

## Workflow

### 1. Build an action inventory from evidence

List the material product operations implied by established flows and pages before creating roles. Focus on operations that change data, reveal non-public information, approve or reject work, manage other users, export information, or alter configuration. Ordinary navigation and viewing public content do not need role records.

For each protected operation, identify:

- the actor that needs it;
- the user-visible capability, written as a verb plus its target, such as Approve orders or View project members;
- whether it applies everywhere or only to a target range/state;
- whether a requirement, agreed design decision, or observed behavior establishes
  an independent verification step before the operation.

Do not persist this inventory as another collection. It is a reasoning checklist used to form `roles` and `policies`.

### 2. Derive permission sets, not job titles

Start with established actors, then group them by required access:

- Merge actors into one role when they obtain access the same way and need materially the same permission set, even if their business titles differ.
- Split roles when their allowed operations materially differ. A reviewer who can approve an order and an applicant who can only submit it need different roles.
- Keep one role and use `applies_when` when the operations are the same but apply only to owned records, one workspace, or a lifecycle state.
- Do not create a second role merely to express temporary confirmation, record ownership, or one conditional operation.
- Treat a service identity as a role only when it authenticates to the product and performs protected product operations.

A role title must be durable and understandable to the user. Prefer names such as Project Member, Approver, and System Administrator in the design's authoring language; avoid person names, temporary team names, and internal group codes.

### 3. Distinguish design from restoration

For a new design, grant only operations needed by established tasks. Include
extra verification only when a requirement, agreed design decision, or observed
behavior establishes that independent pre-operation step; perceived impact
alone does not establish it.

Business approval, sign-off, or choosing Approve/Return/Reject is the protected
operation itself, not evidence of another confirmation prompt. Set `confirm`
only for that separate prompt. A required Return reason belongs in `custom`
with its explanation in `custom_requirement`; assignment and lifecycle limits
belong in `applies_when`. Neither implies `confirm`.

Restoration preserves the evidenced grants and verification even when a better
policy could be proposed; policy improvements are separate design work.

### Compare conditions for the same operation

Compare the meaning of the protected resource and operation, role, target range
and runtime condition together; matching titles alone do not establish the
same scope. Include local policies of the same role, not only inheritance.
Walk a concrete eligible target and action through every relevant allow and
deny, then vary the ownership, state or other material predicate. A conditional
allow can overlap an unconditional-looking deny precisely on its intended
success path, even when each sentence looks reasonable on its own.

Use the output contract's [overlap examples](reference/artifact-contract.md#overlapping-allow-and-deny)
to distinguish a real overlap from disjoint conditions. If the same role can
both allow and deny the same action on the same target under one established
condition, name the policy IDs and that concrete witness. Find the relevant
user decision, business rule, configuration or observed behavior that actually
defines an exception or priority. Neither `policy_order`, specificity, a deny
label, nor a local/ancestor relationship supplies one. Report its source when
known; preserve a consequential unknown and ask through the existing
conversation rather than choosing a winner. Valid drafts remain saveable.

With an authorized clarification, refine only the affected conditions while
preserving IDs, owners, original evidence and extra verification. Recheck both
the intended allowed case and the cases that must remain denied. This is
professional design review, not a new permission evaluator, mandatory test
matrix, completion gate or reason to add confirmation requirements.

### Optional permission inheritance

Start with flat roles. A job title, seniority or similar capability name does
not establish inheritance. When inheritance is evidenced or an existing chain
is affected by a revision, read [the inheritance method](reference/permission-inheritance.md)
before authoring or resolving its conditions. Preserve the original policy owner,
verification and uncertainty; do not invent a precedence evaluator.

### 4. Reconcile coverage and least privilege

Before writing or closing, check the design in both directions:

1. Every protected action established in a flow or page has one grounded allow decision for the role expected to perform it.
2. Every allow decision traces to an established user task; remove speculative or convenience access.
3. Every `role_ref` resolves to one existing role, and each role has at least one material local or explicitly inherited permission.
4. Similar role titles do not hide identical permission sets that should be merged.
5. Conditions do not contradict business rules or lifecycle states.
6. A role cannot approve, administer, export, or view sensitive information merely because it participates in the same flow.
7. Every inheritance edge is evidenced, single-parent, acyclic and endpoint-valid;
   inherited permissions retain their original conditions and verification, with
   any consequential conflict resolved explicitly rather than guessed.

If a required identity fact is missing, preserve the smallest safe design and report the gap in close-out. Do not silently broaden access to make a workflow appear complete.

## Present the proposal

Present the native role-centric panel so the user can inspect authorization
decisions and revise them. Preserve the distinction between established access
facts, proposals and unresolved choices; publishing or saving a proposal does
not confirm it. Ask through the existing conversation when a consequential
authorization decision is missing or conflicting. This design review does not
require editing an arbitrary field before continuing the user's request.

The form and canvas edit the same role and inheritance records. Use the shared
canvas/details overlay switch to inspect the chain, then return to the selected
role's details; do not create another matrix or a sidebar viewing-mode selector.
The local permission editor and read-only ancestor sources have different edit
ownership even when both are visible. Default flat data remains useful without
an inheritance edge or an invented parent.

## Close-out

Summarize the reviewed result by role: how it is obtained, its principal permission decisions, optional parent chain and original permission sources, and material conditions or extra verification. Report only actionable uncovered operations, contradictory decisions, excessive access, or missing identity facts. Do not repeat the full permission list in chat when it is already readable in the panel.
