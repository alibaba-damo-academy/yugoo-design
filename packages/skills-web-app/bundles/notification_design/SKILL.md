---
name: notification_design
description: |-
  - **Capability**: decide when an established business moment should proactively reach which people, through which human channel, with what useful message and next action.
  - **Resolves**: S/T gaps where a user could miss a material approval, deadline, exception, handoff, or completed result while not looking at the relevant page.
  - **Candidate when**: an established flow contains waiting, handoff, deadline, exception, or material status change and somebody must know or act without already being on that page.
  - **Do not infer**: every state change needs a notification; page feedback, dashboards, reports, exports, audit history, machine webhooks, and final marketing copy belong elsewhere.
  - **Output**: `notification_design` panel — an ordered, editable set of proactive notification moments.
---

# Notification Design

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

Use this skill to answer one product question:

> When should the product proactively remind somebody, who should receive it, and what should they understand or do?

The saved `notification_design` state is the authority for proactive human communication. It does not own the underlying event, business rule, recipient role, or destination page. It reads those facts from their owning designs and records only the decision to notify.

## Ownership and tools

Before authoring, read [the output contract](reference/artifact-contract.md)
for field meanings, examples and checks shared by design and reconstruction.

`notification_design/notification_design.json` is the only canonical state. The
executor selected by `execution.mode` reads the saved state, GROUND and the
relevant evidence with project-scoped file tools. It writes or edits the
complete notification state in its own WorkingCopy. No Workers are needed.

Use the current Host's validation and publication tools.
In DSH, call `design_publish({action:"complete"})` to validate and save the finished
proposal for review. On `invalid`, fix the reported issues in the same
WorkingCopy and retry. Use `design_validate` only for a separate check.

## Maintaining existing design

Inspect the saved state before changing it. A later request normally updates an existing notification rather than creating a parallel message matrix.

- Preserve unaffected IDs, order, trigger, recipients, channels, message intent, and action target.
- Keep a notification ID stable when its title or wording changes.
- Keep `notification_order` complete whenever membership or order changes. Removing a record also removes its ID from the order. A Panel save already persists the user's edits; continue from that saved state.
- When an authorized change removes the event or makes the notice unnecessary, remove the affected notification. In reconstruction, retain even noisy notifications if they are observed.

## Prerequisite evidence

This Bundle deepens established moments from `flow_design` using interaction expression from `page_design` (or retained `design_style` evidence in a legacy project). Treat those persisted records as references and never copy them into a parallel flow or visual model. When either source is absent, keep only notification decisions grounded by the current request and visible design evidence; do not invent events, recipients, channels, or visual behavior to fill the panel. The user may explicitly authorize reasonable assumptions, but unsupported decisions remain assumptions rather than facts attributed to another Bundle. This evidence relationship is not a fixed execution order.

## Post-write Design projection self-check

After material changes and before ending this skill, compare the affected notification moments in the refreshed revision-pinned Design projection with the available `flow_design` and `page_design` evidence, including retained legacy Style sources when relevant. Reuse unchanged evidence already in context. Repair source-proven issues owned by `notification_design` within the requested scope, then recheck the affected result. Ask the user when a real recipient, timing, channel, or message decision is required. If an upstream Bundle or record is missing, malformed, or unresolved, report that non-blocking evidence gap without undoing the valid write, editing another Bundle, or retrying indefinitely. After the write enters the Design Project Git history, G/R/A owns ongoing cross-Bundle drift checks.

## When to use

Use this skill when proactive attention is itself a product behavior, for example:

- an approver receives a new task;
- a requester must learn that a request was rejected;
- a deadline is approaching and inaction has a consequence;
- an exception needs a responsible person;
- a handoff or material completion result could otherwise be missed.

Do not use this skill for:

- a success toast or validation message shown while the user is already on the page — that belongs to `page_design`;
- a dashboard, report, export, or printout that users choose to open — those begin as capabilities in `function_modules` and pages in `page_design`;
- an audit trail or activity history — that is persisted business information and page presentation;
- a machine callback, webhook, external API, or system-to-system event — that belongs to `integration_design`;
- speculative reminders for every possible status change.

## Inputs and authority

Read GROUND and only the relevant saved designs:

- `flow_design` for real handoffs, waiting points, exceptions, and outcomes;
- `business_data` for established business items and user-visible states;
- `business_rules` for the conditions under which a notification is allowed or required;
- `role_access` for established recipient roles and their scope;
- `page_design` for an established action destination.

Do not invent a role, business moment, or page merely to complete this panel. If the product evidence supports only a generic actor such as “申请人”, keep that natural description instead of fabricating a formal role.

## Design method

### 1. Find moments that can actually be missed

Review the established flow and keep only moments where proactive communication prevents missed work, missed risk, or important uncertainty. Ask:

- Is the person likely to be away from the relevant page when this happens?
- Do they need to act, or is this result important enough that silence would be harmful?
- Would the product still work clearly if this notification did not exist?

If the user already sees an immediate result on the current page, do not add a notification just to repeat it.

### 2. Choose audience and delivery

For a new design, choose the smallest audience that needs the information.
Consider where recipients will be and how soon they need to act. Use `in_app`
when people will see the notice in time there. Consider external delivery when they need to hear about it
outside the product. Preserve established audiences, timing and channels
during restoration.

### 3. Review the set as a whole

For the proposal, check whether multiple notices reach the same audience about the same event. Combine them when one notice would serve the same purpose. Preserve distinct timing or actions that make separate notices useful.

## Close-out evidence

Close after the material notification moments are persisted and every completion issue is repaired. Summarize the important moments, recipients, and unresolved delivery dependency. Report any established event that still lacks a responsible recipient instead of inventing one.

For the shared S/T assessment, explain which saved event, recipient, channel, message or next action now makes communication across time or users clearer. Duplicate or ungrounded messages and the number of records earn no fixed increment.

## Interaction gate

This panel is editable but does not use `must_edit`. Notification details can be refined after core product behavior is established and must not block an explicit PRD or development request.
