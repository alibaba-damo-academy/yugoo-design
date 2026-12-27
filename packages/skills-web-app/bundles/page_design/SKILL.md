---
name: page_design
description: |-
  - **Capability**: design the page map and visual language together on one real interactive page, then extend the prototype to the remaining pages on confirmation.
  - **Resolves**: S/T gaps in information structure, hierarchy, shared components, visual direction and usable journeys. Actual user feedback may clarify U.
  - **Candidate when**: a concrete task would help someone judge a visual direction, navigation or screen behavior, or revise an existing prototype.
  - **Do not infer**: mentioning an app alone does not call for a prototype. Keep product rules, permissions, data meanings and integrations with their owners.
  - **Output**: the Page map, shared visual configuration, generated `DESIGN.md` and `tokens.css`, a real sample and ultimately one HTML file per confirmed page with bound navigation.
---

# Page Design

Help the user judge the product on a real page. Start with the task,
the choice the user needs to make and the effect they should see when
they act.

- **New design.** Propose the map and visual direction together. Build one
  representative page for review. The user can stop there, adjust the design
  or continue with the remaining pages.
- **Revision.** Start from the latest saved changes and affected artifacts.
  [Revise in place](#maintaining-existing-design). Never replay a saved diff.
- **Reconstruction.** Follow the observed product through completion without
  the ordinary planning pause. Preserve observed behavior and shortcomings.
  Distinguish observation, inference and unknowns. A screenshot establishes
  only the state and viewport it shows.

## Shared output contract

Read the [Page output contract](reference/artifact-contract.md) before map
or artifact work. Give each Worker its exact location. It defines
[record IDs](reference/artifact-contract.md#record-ids), legal state,
file operations and [a synthetic example](reference/artifact-contract.md#minimal-initial-state).
For map work use the [canvas guide](reference/canvas-guide.md).
Consult the [cooperation guide](reference/cooperation-guide.md) when a
decision depends on other design records.

Use the user's request and relevant saved evidence even when upstream
records are sparse. Identify assumptions. Read missing facts from their
owners where available. Page owns placement, navigation, presentation
and local behavior. Report conflicting product rules to their owners.
Do not invent a function map or start another Bundle to fill a gap.

## Phase 1 — Design the map and one real page

For forward design, read the [task-to-page method](reference/task-to-page-method.md).
Follow the user from entry through the work to an observable outcome.
Group steps that benefit from keeping the same context. Give a destination
its own page when the task warrants it.

- Give each page a stable ID, name, purpose, type, audience, key content
  and actions. Map each accepted user-facing function in scope to a usable
  page via its actual `function_refs`. Cite relevant flows, data, rules,
  roles, integrations, notifications and acceptance cases in `evidence_refs`
  as `skill:id`. Use the constraints that affect this task.
- Set at least one entry page. Record meaningful directed jumps with `id`,
  `source_page_id`, `target_page_id` and a natural trigger in `label`.
  Hierarchy alone implies no jump. Resolve unexplained isolated pages.
  Leave HTML-derived bindings unset until the source exists.
- In `common_spec` settle layout, scrolling, logo, ordered navigation,
  `shared_components` and `visual_pattern_refs`. Include only genuine menu
  destinations, with final labels, targets and semantic `icon_ref` values.
  A menu may be empty. Set `uses_shared_layout` explicitly on new pages.
  Independent pages describe their layout in `purpose` and `key_content`
  and reuse the tokens and assets. Preserve the shared-layout default for
  omitted legacy values. Menu placement, parent and type cannot decide it.

Choose [the sample and visual direction](reference/task-to-page-method.md#choose-the-sample-and-visual-direction)
from the decision at stake. Set `sample_page_id` to the chosen page's
ID and use that page's normal HTML throughout.

Propose a coherent direction from the task, brand, device and attention
available, even when the user hasn't named a style. Use the
[quality rubric](reference/quality_rubric.md) before a new sample or
substantial redesign. Choose the visual hierarchy, type, palette, density,
component states and assets in [`config`](reference/artifact-contract.md#visual-decisions-and-projections).
Put useful rationale and unresolved tradeoffs in `config.notes`. A reference can
inspire a proposal without establishing a user preference.

### Review the real sample

Save the map and `config` in the WorkingCopy. Generate `page_design/tokens.css`
and [validate the map](reference/artifact-contract.md#map-file-check) before
authoring HTML. Leave `artifact_file` absent or null
until the real file passes validation. [Author](#author-each-page) and
[validate](#ownership-and-tools) just the sample. Integrate its reference
and outgoing bindings, generate `page_design/DESIGN.md` from the integrated
state and check the actual stylesheet against that state.

Before handoff, compare the sample with the original request and Page brief.
Preserve the meaning of actions and commitments. For example, “I have read”
does not imply “I agree”. Apply the [rendered review](reference/post_check.md)
to this and subsequent pages. Check scrolling and layout at the intended
width and a second width
when supported. Can the user find the action and see its effect on the right object?
Try a meaningful local action even if the destination page is still planned.
For a handoff between roles, enter a distinct value and trace it on the same
record from the next role. Preserve earlier entries. A success message alone
does not demonstrate the change. Explain the decision this sample illustrates,
the principal route and what remains unbuilt. Distinguish observed behavior
from static checks and untested actions.

Publish the map, visual configuration, both projections and validated
sample together with `design_publish({action:"handoff"})`. Stop for the
existing `user_continue`. In the main conversation, check the actual Page
Panel before pointing to “样式风格” / “UI Style” at the top right or the
continue action. Explain that the user can compare presets and fine-tune
the sample there. If unseen, describe the expected controls as unverified.
Keep the handoff current after material revisions. A style save alone does
not authorize generating the rest. No second confirmation is needed.

## Phase 2 — Extend the confirmed design

On `execute_plan`, read the latest saved map, `sample_page_id`, `config`,
shared assets, sample and relevant upstream evidence. Apply the user's
latest choices. Refresh stale projections, check shared references and
validate existing files against affected inputs before regenerating.
Keep the sample and other valid pages in place. Build missing pages and
repair affected ones. If the sample covers the map, verify and complete it
without making a copy.

### Author each Page

Implement the assigned `page_map_brief.page` as a complete standalone HTML
document at `page_design/pages/<page-id>.html`. Include the applicable
layout, content, styles and interactions. The shared decisions in
`common_spec` fix navigation labels, order, Logo, shell direction and
component treatments across shared layouts. Avoid nested shells, injected
templates, slots or fragments. Responsive layouts can differ in structure.

Use the brief's names, facts, audience, actions and outcomes. Turn the
assigned functions and relevant evidence into usable content, controls,
feedback and transitions. Show conditions that change a decision or a
permitted action, including recovery. Fill gaps with plausible examples
only where the product leaves the presentation open. Keep known values,
counts, versions and states intact. Optional `data-function-ref` and
`data-evidence-ref` markers can preserve provenance.

For a list, detail or form follow [complete records and action intent](reference/task-to-page-method.md#complete-records-and-action-intent).
Resolve the selected object, actor, state and action together. Carry them
through all visible fields, totals, messages and controls. Prepopulate
edits from that record. For a standalone example use the contract's
[content selection](reference/artifact-contract.md#files-and-shared-inputs).
No separate sample-data artifact is needed.

- Implement the starting condition, action and visible local result.
  Validate locally. Call `preventDefault()` on failure or for local handling.
  Let successful bound jumps bubble to the Host. A saved selector identifies
  a record, but cannot carry new input. Keep dependent steps together when
  designing a local demonstration. Preserve confirmed navigation and report
  any unsupported handoff instead of substituting sample results.
- Follow [HTML and preview bindings](reference/artifact-contract.md#html-and-preview-bindings).
  Give meaningful elements unique `data-prototype-id` values and readable
  `data-prototype-label` values. Bind each outgoing connection once with
  `data-prototype-connection` on its actual trigger. Never mark incoming
  jumps. `data-prototype-page` declares the target for validation. The Host
  handles navigation. Keep dependencies local and omit navigation URLs
  and cross-page routing scripts.
- For distinct choices sharing a target, use distinct connections and
  `preview_context` selectors. Resolve them from the Host's reserved JSON
  block on the target. Handle missing and unknown selections honestly.
  Keep entity facts in the records. Never author the reserved block,
  routing state or a page per sample.

Make the primary task easy to find at the intended viewport. Keep the page
usable in the 1280px canvas and narrower previews. Canvas scaling does not
establish support for another device. Use compact layouts for focused work
or preserve continuity for long tasks. Check reading order, feedback and
fixed elements. Consume emitted `--ds-*` tokens for shared decisions. Keep
local geometry in page CSS. Never redefine or guess tokens.

Reuse the exact accepted brand assets and semantic icons. Resolve
`logo.mark_ref` to `config.brand.mark_id` and navigation `icon_ref` to
`config.icons`. For a raster logo use `config.brand.logo_image.path`
relative to the HTML and omit `mark_ref`. Otherwise use the agreed
wordmark when no graphic exists. Record usage in the Logo specification.
Optional `data-design-icon` and `data-design-brand` must resolve when present.
Keep unrelated HTML intact without adding audit markers.

## Ownership and tools

The active executor (main Agent or Producer, selected by `execution.mode`) owns the map in `page_design/page_design.json`, visual
configuration, projections, HTML, bindings, validation and publication.
Use `write` or `edit` in the Page WorkingCopy. Keep HTML file-backed.
The Host exposes writes and attempts to the panel. Keep status and
diagnostics in the session log, out of canonical JSON. Publish only
at the configured handoff or completion.

When the execution method is unspecified, the executor may author Pages serially.
For an explicit Worker request use `design_delegate` before serial focus.
Follow the contract's [execution and file scope](reference/artifact-contract.md#files-and-shared-inputs).

- Bind `artifact_kind: "page_html"`, the stable Page ID as `artifact_id`
  and its exact `artifact_file`. For serial work or authorized takeover,
  call `design_focus_artifact` with the same identifiers.
- For a targeted revision the Worker reads the original and can inherit
  the current assignment by those identifiers. Supply a `prompt` when
  required by the Host or to narrow the task. For new pages, reconstruction
  or split work give a [Page Worker brief](reference/task-to-page-method.md#page-worker-brief).
  Include the full `common_spec`, actions and results, neighboring pages,
  incoming selections and outgoing connections, assigned functions,
  relevant source excerpts and locators, assumptions, visual decisions
  and exact asset paths. Read missing evidence as needed.
- When delegation saves time, dispatch independent confirmed pages sharing
  the same specification in [one frontier](reference/artifact-contract.md#independent-page-frontier).
  Give `design_delegate_frontier` a `batch_id` and complete ordered `items`
  with individual briefs. Use `design_delegate` for a single page or when
  the batch tool is unavailable, dispatching independent siblings together.
  Keep dependent work serial as needed. No fixed count or order applies.
- Each Worker writes and repairs only its assigned complete HTML. Check
  behavior, navigation, bindings and preserved content there. Report a
  requested Worker's failure or unavailability to the main conversation.
  [Recover](reference/artifact-contract.md#failure-and-recovery) within the
  authorized scope. Cancellation ends the attempt.

On DSH use `read_skill_resource({path:"reference/artifact-contract.md"})`
for the installed contract and `run_skill_script` with `path:"page-design.mjs"`
for map and HTML checks or `path:"page-style.mjs"` for visual projections.
Paths are relative to `scripts/`. Other Hosts use the
[native CLI equivalent](reference/artifact-contract.md#native-cli-equivalent-codex-claude-code-qoder).
A WorkingCopy search cannot locate installed tools reliably. If a tool
fails, report the diagnostic and keep the affected artifact unaccepted.
Never replace the file validator with hand-written hotspot bindings.

The executor owns `validate-html-file` for serial and delegated pages.
Run the [file check](reference/artifact-contract.md#validate-and-integrate-each-file)
once per final set of inputs, using the actual HTML path, assigned Page ID
and both authority files.

```json
{
  "path": "page-design.mjs",
  "args": ["validate-html-file"],
  "input_file": "page_design/pages/PG-001.html",
  "input_context": {"page_id": "PG-001"},
  "input_files": [
    "page_design/page_design.json",
    "page_design/tokens.css"
  ]
}
```

When map edits are in scope, integrate changed references in the same WorkingCopy.
For each returned `bindings[connectionId]`, save `elementId` as `source_element_id`
and `label` as `source_element_label` on that connection. A valid file alone
does not wire the map. Keep hotspots on their own records through filters and
sorting. Open a different record after filtering and check its identity and state.
Keep unaccepted pages planned. Inspect relevant content for quality
without rereading or resending whole documents to confirm persistence.
On failure repair every diagnostic in scope and rerun the affected checks.
Keep successful siblings. Recheck affected files when HTML, map or shared
visual inputs change.

## Maintaining existing design

Use the latest saved diff and relevant records to locate the smallest
affected set. Keep stable IDs across renames. Preserve valid `stage`,
`style_theme`, `style_epoch`, accepted files and unaffected bindings.

- **Local HTML.** For a known ID and path inspect the original directly.
  Use `edit` for local changes and preserve unrelated markup and hotspot
  IDs. Replace a document only when the change invalidates its shell or
  interaction. An HTML-only task leaves JSON, including `key_content` and
  `key_actions`, and all other files unchanged. Report needed changes
  outside scope.
- **Map layout.** The panel saves the map in JSON alone. Let the canvas
  lay out the first map. Preserve user `canvas_position` and `canvas_sections`
  unless asked to rearrange them. Moving a frame or changing its title or
  membership affects neither navigation nor HTML. Keep viewport, zoom,
  selection and inspector state local. Remove legacy `page_design/page-map.svg`
  on the next authorized write covering it.
- **Navigation.** An added, removed, retargeted or relabelled connection
  changes the source hotspot. The visible trigger belongs in `label`.
  Preserve the decision and repair that source. For a `preview_context`
  change check the affected target as well. In an authorized map revision,
  clear only stale `artifact_file` references and restore them after validation.
- **Page meaning.** Reconcile affected pages, entries, hierarchy,
  `function_refs` and evidence when tasks or scope change. Replace the
  complete affected `page_order` or `connection_order` for membership or
  order changes. On page addition, removal, rename or reorder update the
  complete `common_spec.navigation` list in the same edit. Preserve other
  shared decisions unless explicitly changed. Remove obsolete unreferenced
  HTML only when authorized.
- **Visual decisions.** Read `config` and affected pages. Preserve user
  settings, including those outside the panel, asset sources and sample
  rationale. Keep `sample_page_id` unless the user changes it or its page
  is removed. Choose an authorized replacement from task evidence and
  retain any surviving former page. Refresh changed projections and check
  affected screens. Preserve compatible HTML. Edit only what the layout, assets or
  behavior require.

## Verify connections and complete the prototype

For full generation or whole-prototype acceptance, follow real hotspots
from every entry page to the observable outcome. For a revision, scope the
[integrated review](reference/task-to-page-method.md#review-the-integrated-result)
to the changed operation, including unchanged targets whose input changed.
Reuse unaffected evidence.

The author checks local actions and visible results. The executor checks
the integrated journey. With a preview, operate the controls. Does the
navigation fit the task? Do the selected record, actor, state and permitted
actions agree through the transition? Try alternatives that change the
outcome. Check responsive layout, accessibility, shared navigation, Logo
and visual fidelity against the brief or reconstructed source.

Resolve declared function and evidence references against the pinned
revision during the post-write self-check. Report unresolved references
as evidence gaps without blocking otherwise valid work. Compare the result
with the request, including handlers and visible feedback for local edits.
Script success does not replace this review. Neither markup counts nor
background G/R/A establish interaction quality. Repair discrepancies
in scope and recheck. Ask only about material choices still open.

After validating the confirmed pages, connections, projections and referenced
assets, publish atomically with `design_publish({action:"complete"})`.
In the ordinary handoff report the checks actually performed plus remaining gaps.
Identify the entry, object, actor, state, action and visible result for exercised
paths. Separate file checks and source inspection from observed behavior.
Name any limitation that prevented testing. Provide actual design evidence for S/T and user feedback that clarifies intent or scope for U in the shared main-conversation assessment. Avoid fixed score increments.

See [third-party notices](THIRD_PARTY_NOTICES.md) for visual method and icon attribution.
