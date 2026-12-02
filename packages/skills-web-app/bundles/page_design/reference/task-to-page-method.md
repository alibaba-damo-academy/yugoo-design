# From user tasks to a coherent page system

This method uses the existing Page map fields. It adds no schema, mandatory
story record, separate planning artifact or extra user gate. Examples below
illustrate reasoning, not facts to copy into a project.

## Synthesize before assigning pages

Start with what the user wants to accomplish in a concrete situation. For each
material task, identify its starting context, the object being worked on,
relevant state and permissions, action, observable outcome and continuation.
Use answered questions and current instructions for intent; functions for
capabilities; flows for sequence; objects for identity/context; rules and roles
for conditions. Read relevant records, not every Bundle by default. A KAG query
can locate uncertain relationships or change impacts; verify its source records.
Missing evidence stays an explicit assumption or a consequential user question.

Group work that shares context and supports one coherent task. Distinguish:
- Global destinations: stable, recurrent places users deliberately return to.
- Contextual pages: object detail or workspaces entered from a selected context.
- Views and actions: tabs, filters, dialogs or steps within an existing surface.

A capability name, database entity or flow step does not automatically earn a
page or a global menu item. Conversely, a long-lived task may warrant its own
workspace. Decide from task continuity, frequency, retained context and scope;
there is no fixed page/menu count or universally preferred hierarchy.

For example, an expense product might put recurring work under an expense list,
with review/export actions on a selected report. A dedicated auditor queue can
still be justified by a separate recurring task. Neither 'export is always a
page' nor 'export must never be a page' follows from the function name.

## Persist the decisions in existing fields

- `purpose`: explain the primary task and intended outcome in its context,
  rather than copying the function description or listing feature IDs.
- `audience`, `key_content`, `key_actions`: express priority, necessary context,
  task progression and important conditional behavior. Secondary actions need
  not compete with the primary task as equally prominent cards.
- `function_refs`, `evidence_refs`: cite actual source records. Distinguish a
  relevant constraint from an instruction to display all fields of that record.
- `parent_id`, `entry_page_ids`, `connections`: express organization, entry and
  meaningful transitions respectively. Connection labels can describe the
  carried context and outcome; hierarchy alone does not imply a jump.
- `common_spec.layout`, `navigation`, `shared_components`: capture the settled
  cross-page organization, actual global destinations and repeated patterns.
  Style supplies visual language; product navigation comes from task synthesis.

Trace representative tasks across the proposed map before the existing map
handoff. Check lost object context, duplicated responsibilities, dead ends,
feature-only menu entries and rules promoted to permanent UI clutter. Explain
the principal route and any material tradeoff briefly to the user. Preserve
confirmed structure on continuation; a newly discovered shared conflict goes
back to the executor, not into a Worker's private redesign.

## Page Worker brief

Brief each Worker from the saved Page decision and its relevant accepted facts:
1. Exact Page ID/path, primary task and starting object/state; material local
   actions with their conditions, supplied input, visible result and continuation.
   Preserve actor, object and state conditions together with failure/recovery;
   action names alone do not convey these predicates. Use the artifact contract's
   **Local actions and contextual results** boundary for prototype behavior.
2. Settled shared layout/navigation and relevant Style decisions; concrete
   token/asset locators for exact source reads, not copied validator payloads.
   Style's representative preview supplies visual language, not this Page's
   sample identity, business state or permitted actions.
3. Relevant neighboring pages and incoming/outgoing transitions, including
   the actual selection keys/values and matching target identity when the map
   uses `preview_context`. The target reads the Host's reserved block as the
   artifact contract specifies. With no selection, use an honest default
   instead of an unrelated fixed record. Each connection binds one source
   hotspot: distinct record choices need distinct connections and selection
   values, even when they share a target Page. Resolve an incomplete map before
   assigning HTML; do not drop a choice's binding to silence validation.
   Full unrelated page descriptions are unnecessary.
4. Relevant source excerpts with file and record/pointer locators, indicating
   checkpoint or current working-copy basis; assumptions clearly identified.
5. What this page owns, what it must preserve, and the file-backed validation
   contract. Include KAG pins only if actually supplied by the query result.

The Worker uses supplied evidence, reads gaps or exact assets as needed, and
implements the task with clear emphasis. It may improve local arrangement but
does not change shared navigation, business policy or sibling responsibilities.
Source contradictions and missing shared decisions are reported for integration.

## Review the integrated result

Mechanical checks validate files and bindings. The executor separately checks
that a user can recognize their task, identify the primary action, retain the
right object/state across pages and reach the outcome. For a local revision,
start from the current saved diff, accepted artifacts and applicable prior
repair evidence. Determine the affected user operations before deciding which
files need changing: a list-only edit does not exclude its destination from
review when the revised row, state or action relies on that destination. Keep
previously accepted repairs; an older artifact is not a safer baseline merely
because it needs fewer edits.

Trace each materially affected operation through the actual source hotspot or control,
its canonical connection and selection/intent context, the resolved target
record and state, and the necessary continuation or return. Inspect all relevant
presentations of that record, including repeated metadata below the heading and
conditional messages/actions. A correct list badge or destination heading does
not establish that the rest of the route still represents the same object.
For a changed form action, check that invalid input stays on the form with its
values and useful feedback; then check the established valid outcome and any
continuation. Do not bind the local submit control as an unconditional Host jump
and expect its ordinary click handler to run first.

With an available supported preview, perform the operation from its real entry
and inspect the visible result. Opening the destination manually or injecting a
test context checks only that destination, not the source-to-target route. Choose
alternate records, actor perspectives or input conditions where they materially
change selection, permitted behavior or outcome; there is no every-row quota.
Reuse prior interaction evidence only while its relevant inputs, bindings and
artifacts remain applicable. A presentation-only edit with those facts unchanged
need not repeat unrelated routes or all pages. Keep rare conditions out of the
normal UI unless the task calls for them, and repair only affected artifacts.

In the ordinary close-out, distinguish operated routes and observed outcomes
from source/file-only checks and untried behavior, including the concrete limit.
Receipts, a passing validator, CSS consistency, a clarity score or a journal's
completion claim do not establish interaction success. Report browser behavior
as unverified when only static inspection was possible; this review adds no
stored checklist, quality score, approval round or publication mechanism.

## Complete records and action intent

Before separate authors work on a contextual list, detail or form, put the
relevant record identity, facts, actor perspective, starting state and requested
action in their existing bounded briefs. Use source locators plus the necessary
excerpts, rather than making each author invent a different sample. A repeated
label or a matching page title is not evidence that the rest of a record is
bound. Render every intended occurrence of known identity, ownership, line-item
and total fields from the selected record. Keep initial input values from it
when editing or supplementing; do not fall through to a blank creation form.
This is ordinary Page reasoning, not a required data store, new schema or
separate sample-data artifact.

Choose a local action or an existing cross-page connection from its actual
meaning. A source control with only `data-prototype-page` does not navigate.
For a cross-page supplement entry, bind its unique outgoing connection and
carry the existing record and intent selectors through `preview_context`;
resolve them in the target. A source `onclick` cannot prepare the target or
cancel Host navigation. Local form validation must succeed before exposing an
established continuation hotspot, without inventing an extra user step or
replacing the confirmed interaction.

Use selectors grounded in the current project. When a source offers distinct
choices, bind each to its intended destination and context. The target reads
the Host-supplied context and resolves the selected record. Its actions follow
the role and state established by the product. A preview can demonstrate a
local state change; only claim an external write when it has been verified.

Review the actual source entry and destination together: from the list and any
existing detail entry, the same record and action must arrive; all known detail
fields must agree, not just the heading or a top-level amount. Exercise another
record whose state changes the available action, and the relevant other actor
perspective. Inspect computed visibility, including banners whose CSS uses flex
or grid. Check absent and unknown selections without a first-record or zero-value
fallback, then valid/invalid local input, cancellation and the affected return
path. After a local source revision, repeat the route and confirm the revised
facts reach every repeated field while unrelated records remain unchanged.
These checks do not prescribe a fixed number of records or introduce a quality
gate. A mechanically valid file can still contain a dead button, stale banner
or partial binding; repair that artifact rather than adding another validator.
