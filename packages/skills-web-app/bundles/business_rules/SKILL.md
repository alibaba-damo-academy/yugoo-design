---
name: business_rules
description: |-
  - **Capability**: turn product decisions into independent rules that name relevant conditions or inputs and deterministic outcomes.
  - **Resolves**: S/T gaps where reasonable implementations could differ without a qualification, validation, calculation, threshold, automation, or exception.
  - **Candidate when**: an action, business thing, flow branch, price, limit, approval, or eligibility decision needs deterministic behavior.
  - **Do not infer**: ordinary step order, role permission, field definition, page layout, UI copy, and technical implementation are not automatically business rules.
  - **Output**: a native `business_rules` panel with an ordered list of editable rules.
---

# Business Rules

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

Define what the product must consistently decide or do, under which condition or based on which information. This skill owns independent, reusable product decisions and constraints; it does not duplicate the structures of functions, business data, flows, permissions, pages, or integrations.

## Ownership and tools

Before authoring, read [the output contract](reference/artifact-contract.md)
for field meanings, examples and checks shared by design and reconstruction.

`business_rules/business_rules.json` is the only canonical state. The active executor, selected by `execution.mode`,
uses project-scoped `list` and `read_design_file` to inspect that state and relevant Design evidence. It uses `write` or `edit` to maintain the complete
rule set in its owned WorkingCopy. The executor completes this lightweight skill directly; no Workers are needed.

In DSH, call `design_publish({action:"complete"})` to validate and save the finished
proposal for review. On `invalid`, fix the reported issues in the same
WorkingCopy and retry. Use `design_validate` only for a separate check.

## Maintaining existing design

The saved state is authoritative. Preserve unaffected rule IDs, wording, notes, and order. After a material rule set exists, maintain the complete updated state for any change in the executor's WorkingCopy, including the complete `rule_order` whenever membership or order changes; a removal drops the rule from the state and from the order list. Renaming changes `title`, not `id`. Split rules with independent outcomes and merge only duplicate decisions. A panel save already persists user edits.

Optional `group` is a free navigation label for what a rule governs. Use useful labels from the actual product, preserve existing classifications, and leave it absent when grouping adds no value. It does not create parent rules, dependencies, priority or new policy; never invent rules to fill a group.

## Prerequisite evidence

This Bundle deepens established capabilities and journey decisions from `function_modules` and `flow_design`. Use their persisted records as references and never copy them into a parallel function or flow model. When source behavior is absent, keep only rules grounded by the current request and visible design evidence; do not manufacture conditions or outcomes to fill the panel. The user may explicitly authorize reasonable assumptions, but unsupported decisions remain assumptions rather than facts attributed to another Bundle. This evidence relationship is not a fixed execution order.

## Review affected decisions

For material changes, compare affected rules in the current WorkingCopy before publication, or in the already-saved records when reviewing a user save, with relevant evidence from `function_modules` and `flow_design`. Reuse evidence already in context and read missing or changed evidence as needed. Repair source-proven issues owned by this Bundle within the requested scope and recheck the affected result. Ask the user when a real product decision is needed. Report missing, malformed or unresolved source evidence without undoing a valid save or editing another Bundle. After publication, G/R/A owns ongoing cross-Bundle drift checks.

## When to use

Use this skill when behavior would otherwise be ambiguous: qualifications, validations, formulas, thresholds, routing decisions, automatic actions, and exceptions. A rule must be independently checkable. “The user clicks submit” is an interaction or flow step; “orders over 100,000 require manager approval” is a business rule.

Keep sequence and handoffs with `flow_design`, permissions with `role_access`, information definitions with `business_data`, controls and feedback with `page_design`, and external exchange/recovery with `integration_design`. Never invent regulatory, financial, organizational, approval, pricing, or risk policy.

## Workflow

1. Find behavior for which two plausible implementations could differ.
2. Give the decision a short recognizable title.
3. Record the triggering condition or input information; leave it empty for an unconditional rule.
4. Write one deterministic outcome: what the product decides, calculates, allows, prevents, or does.
5. Split statements with multiple outcomes under different conditions.
6. Use notes for useful boundaries, special cases, examples, rationale, source context or unresolved assumptions. Keep independent outcomes in their own rules and distinguish unknown conditions from unconditional rules.
7. Check source evidence and neighboring rules for overlap or contradiction.

The condition/outcome pair supports validation, calculations, routing, automation, exceptions, and unconditional constraints without forcing an “if—then” classification.

## Close-out evidence

Use the saved conditions, outcomes and exceptions as evidence for the shared current-state assessment, rather than a fixed score increment. Report what is clear and what remains unresolved. Vague, overlapping, contradictory, or untestable rules do not improve clarity.

## Present the proposal

After producing a valid proposal, present the panel for review and optional editing. Do not self-confirm rules or rewrite a successful panel save. Keep unresolved conditions and conflicting decisions explicit and ask through the existing conversation when a real choice is needed; an arbitrary field edit is not required to continue the user's request.

## Organization hierarchy

Use the [organization hierarchy contract](reference/artifact-contract.md#organization-hierarchy). Parentage organizes independent records without inheriting business meaning. Preserve existing identities, reading order and user content. Confirm the scope before deleting a parent with children: cancel, remove only the parent and promote direct children, or explicitly remove the subtree.
