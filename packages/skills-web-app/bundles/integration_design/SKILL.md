---
name: integration_design
description: |-
  - **Capability**: design product-relevant external connections, their actual consumers and usage, with concise product-side notes.
  - **Resolves**: S/T gaps around which external capability the product needs, who or what uses it, and what the product does when the connection succeeds or fails.
  - **Candidate when**: a product behavior depends on an external API, webhook, SDK, MCP tool, third-party component, device, or team-operated system.
  - **Do not infer**: never invent vendor behavior, URL, credential, endpoint, or field-level API contract.
  - **Output**: `integration_design` panel — one editable record per external capability, with usage instructions, a known address and any evidenced credential requirements; optional remarks describe success, failure and recovery.
---

# Integration Design

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

## Design responsibility

This skill helps a non-professional user answer one question: **what external capability does the product need, who or what uses it, and what useful result should it provide?**

It uniquely owns:

- the list and order of product-relevant system integrations;
- each independently useful external connection and its intended consumer;
- the connection's name, description, known address, credential requirements and usage instructions;
- the optional product-side remarks stored in `business_rules`.

It reads but does not copy:

- `function_modules` for the user-facing capability that creates the external dependency;
- `flow_design` for the business moment where the product crosses a system boundary;
- `business_data` for the business information involved, without designing request or response schemas;
- `business_rules` for established product rules, without creating a parallel general-rule catalog;
- `role_access` and `page_design` for who initiates the behavior and where it appears, without owning permissions or page interaction.

Do not use this skill to design internal modules, database tables, deployment infrastructure, generic business rules, page fields, notifications, or reports. An API, SDK, webhook, MCP tool, existing connector or device can provide an external capability; the product need determines the record, not its packaging.

## Ownership and tools

Before authoring, read [the output contract](reference/artifact-contract.md)
for field meanings, examples and checks shared by design and reconstruction.

`integration_design/integration_design.json` is the only canonical state. The
foreground Producer uses project-scoped `list` and `read` to inspect that state,
GROUND, relevant Design evidence, and verified external facts. It uses `write`
or `edit` to maintain the complete integration design in its owned WorkingCopy.
This lightweight skill is completed directly by the Producer.

In DSH, call `design_publish({action:"complete"})` to validate and save the finished
proposal for review. On `invalid`, fix the reported issues in the same
WorkingCopy and retry. Use `design_validate` only for a separate check.
For a missing external fact, preserve the record, leave its URL absent or empty,
avoid guessing and explain
material unknowns in its existing optional remarks and handoff. No selected or
needed external connection is a valid empty collection. Publication records the
design. It does not establish a working connection. Do not repeat an unchanged failing check or invent a record to satisfy completion.
A panel save already persists the user's
edits; later runs read and preserve them.

## Maintaining existing design

The saved `integration_design` state is authoritative. Maintain it instead of rebuilding it.

- Read the current state before changing an established integration whose address, credential requirements, usage instructions, remarks, ID, or order is not already visible in the current design context.
- Preserve unaffected integration IDs, credential requirement IDs, names, descriptions, and order.
- Keep one record while the external capability and product purpose remain the same. Split records when the product invokes independently useful capabilities with different access instructions or materially different success and failure behavior.
- Merge records only when they describe the same external capability and one usage description can explain the complete use and its conditions.
- For the first material integration design and for later additions, removals, renames, or field refinements, maintain the complete updated state in the Producer's WorkingCopy, preserving unaffected records and order. A removal drops the integration or secret from the state and from its order list. Panel saves already persist the user's edits; never repeat a panel save.

## Prerequisite evidence

This Bundle deepens external facts from `research` at product connection points established by `function_modules`. Treat their persisted records as references and never copy them into a parallel research or capability model. When either source is absent, keep only connections grounded by the current request and visible design evidence; do not invent a URL, endpoint, credential, or product justification. The user may explicitly authorize reasonable assumptions about product intent, but unknown external facts remain explicit gaps. This evidence relationship is not a fixed execution order.

## Post-write Design projection self-check

After material changes and before ending this skill, compare the affected connections in the refreshed revision-pinned Design projection with the available `research` and `function_modules` evidence. Reuse unchanged evidence already in context. Repair source-proven issues owned by `integration_design` within the requested scope, then recheck the affected result. Ask the user when a real product or connection decision is required. If an upstream Bundle, record, or verified external fact is missing or unresolved, report that non-blocking evidence gap without undoing the valid write, editing another Bundle, or retrying indefinitely. After the write enters the Design Project Git history, G/R/A owns ongoing cross-Bundle drift checks.

## When to use

Use this skill when at least one product behavior cannot be completed inside the product itself. Typical signals include:

- reading or updating information owned by CRM, ERP, WMS, payment, mapping, messaging, identity, analytics, or another system;
- calling an external API, webhook, SDK, MCP tool, device, or third-party component;
- handing work to a team-operated system through a defined technical entry point.

Do not create an integration merely because another system is mentioned. A system used only as background context, a manual process with no executable entry point, or a future idea outside the product boundary is not yet a system-integration record.

## Inputs and authority

Start from GROUND, the active design evidence, and explicit external-system evidence. Use the following authority order:

1. A user-confirmed URL, credential name, or documentation reference.
2. User-supplied vendor documentation, API documentation, examples, or known external-system facts.
3. Existing confirmed functions, flows, business data, rules, roles, and pages that establish why the integration is needed.

Lower-authority evidence may explain product intent but cannot manufacture higher-authority technical facts. If a URL, credential name, or technical usage detail is unknown, leave it absent or empty and report the material gap in the existing optional remarks. Retain the established capability's purpose and intended usage without claiming that it can already be invoked. Do not insert a plausible placeholder merely to pass deliverables.

Use supplied documentation and established connection facts first. Search or fetch
external sources when a consequential fact is missing and the Host provides those
tools; their availability is not a prerequisite for recording a design already
grounded by the supplied evidence. If verification is unavailable, preserve the
specific unknown rather than inventing a vendor, interface or credential.

## Reasoning workflow

### 1. Find the real system boundary

Trace the established product behavior until responsibility leaves the product. State the boundary in one sentence:

```text
The product needs <external capability> from <external system> so that <product outcome> can occur.
```

Examples:

- “The product needs WMS shipment creation so an approved order can enter warehouse fulfilment.”
- “The product needs a payment-status query so a paid invoice can be marked settled.”

If the sentence describes only an internal calculation, screen, role action, database write, or notification, route that concern to its actual owner instead of creating an integration.

### 2. Choose one coherent integration record

Create one record for one independently understandable external capability. Name it with a short verb-object phrase such as “创建发货任务”, “同步客户资料”, or “查询支付状态”.

Do not create one giant “ERP 集成” record when ordering, inventory, invoicing, and payment have independent usage instructions or failure consequences. Do not split one capability by HTTP endpoint when the user experiences it as one coherent action.

### 3. Describe the actual consumer and access path

Name the caller, the event that triggers the call, the external capability it
uses, and the product state or user-visible result after success or failure.
The caller might be a product service, scheduled job, browser, device or Agent.
Describe the access mechanism when the evidence identifies it. In reconstruction,
preserve the observed connection and recovery behavior, including unknowns.

Describe the usage in `prompt_content` and keep any known entry or documentation
address in `url`. A local SDK or device need not have a URL or a credential.
Record only evidenced credential requirements, not their values. These existing
fields describe the connection; they do not install or invoke it.

### 4. Check the whole record as one design

Read the record from top to bottom as a user would:

- the Name identifies the capability;
- the Description explains its value;
- a supplied URL points to an evidenced access or documentation location; an unknown URL stays absent or empty;
- credential requirements describe only evidenced authentication needs;
- usage instructions explain the actual consumer's trigger, task and useful result;
- when additional product-side consequences apply, the optional remarks explain success and failure behavior without duplicating established facts. Do not fabricate remarks merely to fill a form.

Resolve contradictions before persisting. For example, usage instructions must not say “automatically retry” when the remarks require manual recovery, and a payment-query capability must not be used to design payment creation unless its documentation supports both.

## Close-out

Close after the current scoped design is persisted, its structural completion issues are repaired, and the design checks have been reviewed. An empty set can state that no external connection is currently selected or needed. Summarise:

- which external capabilities and consumer behavior were designed;
- which URLs, credentials, documentation, or usage facts remain unresolved.

Design completion does not establish an implemented, configured or usable connection. Do not claim implementation readiness or actual access while a required technical fact is unknown. Do not create main-Agent suggestions or a fixed next-skill sequence from this body.

After the integration evidence is persisted, report what it clarified across U/S/T. Unresolved connection facts may leave clarity unchanged or reduce confidence.

## Interaction gate

This panel is editable but does not use `must_edit`. Missing facts remain visible as deliverable gaps. If the user explicitly requests PRD assembly or development, follow that intent and carry unresolved integration facts forward as explicit assumptions or risks rather than blocking the request.
