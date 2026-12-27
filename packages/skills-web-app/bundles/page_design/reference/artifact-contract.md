# Page output contract

## Record IDs

For new Pages prefer `PG-001` and connections `PC-001`, continuing each type separately. Canvas sections are scene groups, not business numbering targets; preserve their existing scene IDs, including `PS` keys. Derived navigation groups, HTML DOM/hotspot IDs, shared navigation keys, pattern IDs and asset references are not renumbered.

Existing IDs, including older formats, remain valid during ordinary edits and reconstruction. If the user explicitly requests business renumbering, revise actual record keys/IDs and current references/orders together through their existing owners; keep technical IDs and history unchanged. Names and titles remain readable content, separate from identity.

For explicitly requested Page or connection renumbering, update the current Page
references (including `sample_page_id` where affected), `artifact_file` and `page_design/pages/<page-id>.html` paths together.
In those HTML artifacts, synchronize only the business bindings
`data-prototype-page` and `data-prototype-connection`; preserve DOM/hotspot IDs,
`data-prototype-id`, page content and layout. Use the existing Page validation
and publication path.

For canvas generation or revision, read [the canvas guide](canvas-guide.md).
It supplements the existing methods and output contract; it applies to both
new design and reconstruction without replacing domain-specific rules.
Read the [cooperation guide](cooperation-guide.md) when resolving upstream
evidence or returning a cross-Bundle discrepancy.

Shared by authoring and reconstruction; this defines representation, not which Pages or design to invent. The installed schema/validation remain authoritative.

## Installed resource addressing

DSH binds `read_skill_resource` to this installed Bundle. Read
`reference/artifact-contract.md` without a `page_design/` prefix. A file
Worker writes only the assigned HTML and checks its behavior and navigation.
The active executor (main Agent or Producer, selected by `execution.mode`) owns map and file validation, integration and publication.
In `run_skill_script`, paths start inside the installed `scripts/` directory.
Use `path:"page-design.mjs"`, not `scripts/page-design.mjs`.
For visual projections use `path:"page-style.mjs"`.
`input_file` and `input_files` are Design-Files-relative project artifacts.
Project `list`/`glob` cannot establish whether a validator is installed.
Report tool failures and repair them before accepting a Page. Never invent bindings.

## Files and shared inputs

Canonical state is `page_design/page_design.json`. Preserve stable Page/connection IDs, full orders, valid upstream references and user-authored canvas positions/sections. The panel renders the map directly from JSON.

A targeted revision changes only the authorized files and must preserve existing
content outside the requested change; do not add demonstration records. An
HTML-only request leaves canonical JSON and other artifacts unchanged. If
validation or consistency requires edits outside that scope, report them to the
main conversation rather than extending the revision. When the user explicitly
requests a Worker, use `design_delegate` before serial focus, then validate and
integrate the returned file within the same scope. When choosing delegation for a targeted revision
whose request already defines one page and its acceptance criteria,
assign the existing HTML by path and call `design_delegate` with its kind, Page ID and file. Where the Host exposes an
optional prompt, the Worker inherits the current assignment. Supply a specific
brief when the Worker owns a narrower task. The Worker reads the artifact. Inspect additional
sections in the executor when needed to resolve scope or verify the result.
Otherwise serial work and
optional delegation remain available; report a requested Worker's failure or
unavailability and use the existing recovery path only within the authorized
execution and file scope.

For new designs set `sample_page_id` to a real key in `pages`. Its only HTML
reference is `pages[sample_page_id].artifact_file`. Preserve that ID and the
user's content across review, generation, rename and revision. Do not store
duplicate HTML, a separate sample record or a second preview path.

`common_spec` defines shared layout, logo, ordered navigation with actual
Page targets and shared component decisions. `config` holds the visual
language. Use `page_design` for new `common_spec.source` values. Preserve
legacy provenance during unrelated edits. Resolve `visual_pattern_refs`
and `style_pattern_refs` in `config.component_patterns` and navigation
`icon_ref` in `config.icons`. A surface with `uses_shared_layout: false`
has an independent layout. Menu membership, hierarchy and shared-shell
membership are separate decisions.

For a new design, publish the map with its actual validated sample and both
projections at `design_publish({action:"handoff"})`. Keep unbuilt pages
planned. On the existing `user_continue` action (`execute_plan`), use the
latest saved decisions and files. Retain valid work, including the sample,
and finish missing or affected pages. An adjustment does not authorize full
generation. The Host owns continuation, independently of `stage`.

For explicit reconstruction there is no ordinary pause. Derive page
organization, interactions and visual decisions from actual screens, source
and assets. Preserve observed product behavior, including shortcomings.
A screenshot establishes only the viewport and state shown. Identify gaps
in other sizes, interactions, motion or source coverage. Restore the in-scope
screens through complete validation without inventing missing facts. Explain
any concrete limitation that prevents faithful completion.

Connections store `id`, `source_page_id`, `target_page_id`, `label` (not `trigger`). Each `function_ref` and `evidence_ref` must resolve to the same semantic capability, not just an existing ID.

A connection may carry `preview_context`, a flat string map of selection
metadata, for example `{"selection":"garden"}`. It is not a copy of the
selected entity's facts, a URL, a routing expression or persisted form state.
Use at most 16 keys, ASCII identifier keys matching
`[A-Za-z][A-Za-z0-9_-]{0,63}`, string values of at most 256 UTF-16 code units,
and at most 4096 UTF-8 bytes for the sorted-key JSON object. Reject
`__proto__`, `constructor` and `prototype`; nested objects, arrays and other
value types are invalid. Omission preserves existing context-free navigation.
Different source hotspots may use separate stable connections to the same
target Page, with distinct selection values; do not add a Page per sample.

On a runtime supporting this contract, the Host resolves context from the
current canonical connection and injects a single reserved
`<script type="application/json" id="dsh-design-preview-context">` into the
target preview. Never author that element or send context in frame messages.
For an entry that selects an object, target artifact code reads the block's
`textContent` and `JSON.parse` to resolve that object from the supplied
synthetic/accepted facts. Its identity, established values (including totals
when present), and continuation actions belong to that selection. An existing
HTML artifact that ignores the selector is an unfinished binding, not a
standalone demonstration to preserve for pattern coverage. Repair the binding
and record lookup within the authorized scope, or report that operation as
unimplemented; labeling the fixed result as illustrative does not fulfill the
selected entry. A brief's illustrative wording alone cannot downgrade an
explicit incoming selection to a standalone demonstration. The executor
reconciles a genuine disagreement with the current task and evidence, or
reports it unresolved, without silently substituting the default record.

Only a genuinely unselected entry, including manual Page selection, may use an
honest representative default or a request to select an item. That demonstration
remains valid in its own context; it cannot replace an incoming selected object.
An unknown selection shows a clear unavailable state, not the default record.
Use DOM text operations, not `innerHTML`, URL routing, storage, network requests
or executable string interpolation. Returning, manual selection or a source
revision/reader change clears inbound context.
This is preview selection, not application persistence or a business-data
model. Older installed runtimes without this capability remain a disclosed
limitation; source declarations alone do not upgrade them.

File validation checks context shape/budgets and reserved-element ownership;
it does not prove that the target JavaScript uses the selection correctly.
Actually click each materially distinct source choice, inspect the target's
identity and return path, then repeat the affected route after a revision.

Bind each artifact through `design_delegate` or serial `design_focus_artifact`: kind `page_html`, ID = stable Page ID, file = exact Page path. Supply current Page descriptor, common_spec, incoming/outgoing connections, focused evidence, current Page token and asset locators to a Worker.

For forward-design synthesis and the bounded Worker brief, use
[task-to-page-method.md](task-to-page-method.md). Keep evidence locators and
material conditions with excerpts; exact assets and validator inputs remain
file-backed. Do not require every Worker to reread complete upstream files.

## Visual decisions and projections

Start from [the synthetic state](#minimal-initial-state) for the shape of
`config`. Choose values from the task or the observed interface. Keep the
current visual hierarchy, palette and semantic roles, typography, layout,
component styles and patterns, and icon grammar together. Preserve existing
values and user constraints even when a particular control is hidden.
Use `config.notes` for meaningful tradeoffs, unknowns and sample rationale.
When explicitly migrating earlier work, retain the user's wording, assets
and source references. Treat unmatched preview content as evidence only.
Do not change a project's definitions on a routine save.

- `config.theme` names the direction. `colors` and `semantic_colors` supply
  base and state colors. `typography` holds the type scale and font stacks,
  with fallbacks for the actual language. `components` sets common treatments.
- `config.layout` controls mode, density and content width. Keep it coherent
  with `common_spec.layout`, including scrolling and navigation behavior.
  `hierarchy` describes visual roles. `component_patterns` names stable
  reusable anatomy, variants and states. The assembled pages supply the
  actual behavior. Keep optional `aesthetic`, `motion`, `spacing`, `elevation`,
  `breakpoints` and `dark_mode` settings when used.
- `config.iconography` defines family, size and stroke. Map only needed
  semantic IDs in `config.icons` to labels and exact, complete safe inline
  SVGs. Retain `asset` provenance such as `assets/icons/search.svg` when
  actually used. Reuse the [icon catalog](../assets/icons/_index.md) or add
  matching local SVGs. Avoid emoji, icon fonts, bitmaps and remote libraries
  as interface icons. Keep the artwork and library choice in JSON and the
  generated design reference. CSS supplies size and stroke values.
- For an SVG logo supply `config.brand.mark_id` with the full `mark_svg` and
  resolve `common_spec.logo.mark_ref` to that ID. For a text wordmark omit
  these SVG fields. For an original raster logo use `config.brand.logo_image`
  with `source: "external"`, its exact project-relative path and meaningful
  `alt`. Use `config.images` for other images with their exact paths and
  meaningful alt text. Preserve original bytes, attribution and scope. Never transcribe base64 or invent a replacement mark.

The executor generates the two projections from `page_design/page_design.json`.
For DSH use `run_skill_script` with `path: "page-style.mjs"` and the following
file bindings. Omit unused arguments.

| `args` | `input_file` | `output_file` | `input_files` |
| --- | --- | --- | --- |
| `["render-tokens-css"]` | `page_design/page_design.json` | `page_design/tokens.css` | — |
| `["render-design-md"]` | `page_design/page_design.json` | `page_design/DESIGN.md` | — |
| `["validate-tokens-file"]` | `page_design/tokens.css` | — | `["page_design/page_design.json"]` |

Generate CSS before authoring HTML. Generate the design reference with the
integrated sample title and path. Refresh projections when their inputs change.
Verify the actual stylesheet before publishing. On a mismatch regenerate from
the current configuration. Keep generated files out of manual edits. The
token check compares CSS to state, and does not certify the design reference,
page behavior or visual fidelity. Use the [rendered review](post_check.md)
to inspect the sample and affected screens. Keep the current JSON, both
projections, referenced assets and HTML in the same WorkingCopy.

## Validate and integrate each file

The Worker checks behavior, navigation and bindings, writes or repairs the
assigned HTML and leaves the script to the executor.

### Executor integration

For every serial or delegated Page, the executor runs this check once on the final inputs before
integration. Replace the example ID and path with the assigned values in
`run_skill_script`.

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

`input_file` alone sends raw HTML, while this validator needs one JSON context
line followed by that HTML body. The non-empty `input_context` and authoritative
`input_files` above select that existing file-envelope mode; the Host does not
infer a Page ID or invent missing inputs. If a call reports a missing context
header or Page ID, correct those arguments using this example. A missing-material
diagnostic lists all missing authority paths and repeats the complete call;
supply that complete set together rather than discovering files one at a time.
Keep the HTML in its file, not `input_json`. Native-shell callers use the CLI equivalent below.

The Host reads those files directly; the script derives state, assets and token
names from their bytes. Do not send copied `state`, `style_authority`, SVG or
`authoritative_tokens` objects. File mode never falls back to those objects when
a required file is missing. Script inputs are read-only. Never resend
the complete HTML through model tool arguments. On a non-zero result the
The executor arranges repair of the same file and revalidates after repair.
On success, compare the assigned path and returned `bindings`
with the saved Page reference and navigation bindings. New or changed
references/bindings are integrated when the current
task includes the corresponding map revision. An HTML-only revision with its
accepted path and unchanged bindings preserves canonical JSON byte-for-byte;
wording in `key_content` or `key_actions` is not an automatic synchronization
target. If a binding change needs an out-of-scope map edit, report that specific
alignment instead of broadening the write. Integrate successful files as
they pass, without an intermediate Git publication per file. Use the
handoff described above for initial review. For completion, validate the
integrated state and use `design_publish({action:"complete"})`. Repair named
defects before retrying. Do not assemble HTML into a publication payload.

The checks establish mechanical integrity. Resolve a shared visual discrepancy
in the Page configuration within scope. Otherwise report the specific gap.

When handing off, the executor separates observed interaction results from source/file-only
checks and actions that could not be exercised. State the tested entry,
object/actor/state and visible outcome, or the concrete reason it remains
unverified. A valid binding or edited handler does not prove a repaired
interaction, and a synthetic preview does not prove the same behavior in the
user's project or installed Host. This is evidence reporting in the existing
close-out, not a new runtime gate, status field or approval round.

## Map file check

Before writing HTML or briefing Workers, run `page-design.mjs` with
`args: ["validate-map-file"]`, `input_file: "page_design/page_design.json"`.
The file contains its own visual configuration; no `input_context` or additional
`input_files` are needed. The existing context/file envelope remains accepted.
Correct an unknown sample ID, missing semantic icon
or inconsistent brand reference in the shared source before fan-out. Check
pattern references for meaning and rerun the check after relevant edits.

## HTML and preview bindings

Each Page is a complete standalone HTML document at
`page_design/pages/<page-id>.html`, without nested shells, fragments, inline
JSON copies of HTML or a generated map SVG. Keep it as concise as the task
allows. No fixed byte target applies. The Panel supplies `page_design/tokens.css`.
Consume its emitted `var(--ds-*)` values for color, type, spacing, radius,
shadow, density and width. Keep page-specific geometry local. Review spacing
in context. Avoid competing definitions, guessed aliases or fallback values
that mask missing tokens.

The Panel imports static `img src` paths relative to the HTML for local
PNG/JPEG/WebP files with lowercase extensions. Give images meaningful alt
text. For example, a Page under `page_design/pages/` uses
`../images/mark.png` for `page_design/images/mark.png`. Preserve original raster
brand assets and exact local SVGs. A relative `.svg` path in `img src` will
fail in preview. Inline safe, self-contained SVG artwork in the HTML.
For selectable images, include each image in the markup and toggle visibility.
Scripts that assign relative paths to `src` bypass import. Check the images
in both map and detail previews, including after selection and navigation.
CSS background assets, font files and responsive picture sets are not
automatically imported. Report material unsupported presentation.

Default to a compact page suited to the intended device viewport, keeping the
primary task and action easy to find instead of stacking every secondary
section. Use a long page when continuous reading, entry or browsing warrants
it; do not hide necessary content merely to fit one screen. Follow the shared
shell and scrolling decisions, describing material Page differences in existing
Page fields and the Worker brief. Make whole-page versus content-area scrolling
and fixed/sticky navigation intentional, then check the actual viewport and
scrolled state. This guidance adds no maximum height or validator. Preserve
observed source behavior during reconstruction and unrelated content during
local revisions; report screenshots do not determine the Page's layout.

- Cross-page controls bind a canonical outgoing connection through the unique
  element/connection markers below. `data-prototype-page="<target-page-id>"`
  declares target metadata for validation; it does not navigate by itself.
- Meaningful interactive elements have unique `data-prototype-id` and readable `data-prototype-label`.
- Mark every outgoing connection exactly once with `data-prototype-connection="<connection-id>"`; do not mark incoming connections.
- The validator returns `bindings` for canonical `source_element_id` and
  `source_element_label`. Integrate changed bindings when the map revision is
  authorized; preserve unchanged ones. The Host resolves
  clicks from these bindings, not from an arbitrary target attribute. Do not
  invent bindings before HTML exists or reuse one connection for multiple hotspots.
- No remote dependency, navigation URL or cross-page routing script. Optional `data-design-icon` / `data-design-brand` markers resolve to current `config` IDs; they are not fidelity tests.

### Local actions and contextual results

The Host switches Pages through the navigation markers; it does not implement
the Page's local controls. Author local behavior for enabled actions promised
by the Page brief: connect the starting object/state and supplied input to an
observable result, feedback and continuation. For example, a filter changes the
visible records, and a valid form submission shows the agreed result while an
invalid one explains what to correct and preserves entered values. Use the
actual task's conditions, not a fixed catalogue of demo controls.

Local JavaScript may update the artifact's DOM for these prototype behaviors;
the ban on cross-page routing scripts does not prohibit local interaction.
Keep synthetic content coherent with the incoming selection and the current
object. Use the existing `preview_context` contract above for a contextual jump,
and distinguish it from local form state. Do not add network calls, storage, a
backend, or a second routing/context channel to simulate application persistence.
Represent unsupported outcomes honestly rather than leaving an apparently
working action with no result.

Carry each material local action, condition and visible outcome, plus relevant
incoming selection behavior, in the bounded Page assignment. Include the
[isolated preview instructions](post_check.md) for whoever tests the page.
The author and executor use the actual preview when available. HTML validity,
hotspot bindings and a successful file receipt do not establish that they work.
For reconstruction, preserve observed behavior and identify unverified actions
instead of implementing a new product rule. On revision, repair only the
affected action/context path and preserve unrelated content and controls.

### Complete records, action intent and visible conditions

Select the established object by its stable identity, then project that same
object into the heading, repeated metadata, line items, totals, state messages
and applicable actions. Updating a title alone does not bind a detail screen.
When one fact appears more than once, update every intended occurrence; do not
leave a second occurrence as a dash or another sample's value. Known data must
not become empty or zero merely because the destination uses a different field
name. Preserve an unknown as unknown, without substituting another record.

Keep entry intent and actor perspective with the selected identity. Editing or
supplementing an existing object retains its ID and supported saved values;
only an explicit creation entry starts a blank object. Use the existing
`preview_context` for selectors when needed, with keys chosen for the actual
task, not a new required context shape. It does not carry object facts, drafts
or permissions. Resolve those selectors against the same supplied evidence in
each affected artifact. A role selector demonstrates an evidenced perspective;
it does not authenticate a user or grant a product permission.

Derive visibility and enabled behavior from the current object's established
state and actor conditions. A completed object cannot retain a different
sample's return-for-changes banner or action. Verify rendered/computed visibility:
authored `display:flex` can override the browser's default `[hidden]` rule.
Use the artifact's existing state styling consistently, without changing the
shared Panel or inventing a new workflow condition.

In preview, let a bound `click` bubble to the Host. For a native submit
button the Host follows `submit` after browser validation. Handle custom
checks on the control or form. To cancel a bound action or keep it local,
call `event.preventDefault()` synchronously and keep edits and feedback
on the current page. `stopPropagation()` alone leaves the browser's default
action intact. Hotspot picking captures the click without running the action.

Use the canonical connection to select the existing object and intent.
The target reads the reserved context block. Preserve the confirmed control
and report unsupported combinations to the executor. Do not initialize the
target in a local handler or add a second routing channel.

Use the [complete-record review path](task-to-page-method.md#complete-records-and-action-intent)
to check the source and destination together. During reconstruction, apply it to the
observed product, preserving its actual objects, roles, states and navigation.

## Native CLI equivalent (Codex, Claude Code, Qoder)

When the host uses a native shell, the integrating executor runs the same
installed scripts. ROOT is the exact Design Files directory returned by the
Host. SCRIPT and STYLE are the returned Page Bundle's `scripts/page-design.mjs`
and `scripts/page-style.mjs` paths respectively. Use the commands at the
corresponding points above. Save successful render stdout only to the
corresponding owned projection through the Host's file-writing mechanism.

```sh
node "$SCRIPT" validate-map-file --design-files "$ROOT" --input-file page_design/page_design.json
node "$STYLE" render-tokens-css --design-files "$ROOT" --input-file page_design/page_design.json
node "$STYLE" validate-tokens-file --design-files "$ROOT" --input-file page_design/tokens.css
node "$SCRIPT" validate-html-file --design-files "$ROOT" --input-file page_design/pages/order-list.html --page-id order-list
node "$STYLE" render-design-md --design-files "$ROOT" --input-file page_design/page_design.json
```

Replace the example `order-list` with the assigned stable Page ID and artifact path.
The CLI reads the same fixed authority files, rejects escaping paths/symlinks,
and writes nothing. Validation stdout carries diagnostics and, for HTML, compact
bindings. Keep diagnostics out of generated files.
The old stdin context envelope remains supported for already-loaded callers;
new work uses file-backed inputs. No inline fallback occurs in file mode.

## Failure and recovery

- Exit 2 / `kind: input_error`: fix the call or missing/malformed input file.
  Do not interpret missing transport context as a missing design decision.
- Exit 1 / `valid: false`: the supplied files fail mechanical validation.
  Repair the named Page defect or shared visual input within scope.
- Exit 0: mechanical validation passed, not proof of visual/interaction quality.

At resume, the executor inspects accepted refs and existing files at planned stable paths.
Validate existing HTML against current file inputs before regenerating it. If
it passes, keep an existing accepted ref and unchanged bindings. Restore a
missing ref or integrate changed bindings through the executor's canonical JSON
tools when that map edit is in scope; the script never writes JSON. An existing file
alone is not acceptance. Preserve valid siblings, repair only failed pages, and
recheck affected artifacts if the shared map or visual configuration changes before publication.
Do not race map or visual edits with a Worker frontier. Repeated identical diagnostics
without progress must be reported, not retried indefinitely or bypassed by
deleting required connections. Cancellation is not permission to start fallback
work; resume only on a later authorized request. Report unfinished pages honestly.

## Independent-page frontier

When choosing delegation for two or more independent pages and `design_delegate_frontier` is available,
submit `{batch_id, items}` once. Each item must include `artifact_kind: "page_html"`,
`artifact_id`, exact `artifact_file`, and a complete bounded `prompt` pointing to
this contract and the required file-input paths. A batch ID is an idempotency key,
not a stored task list: never call the tool with only `batch_id`. Reuse it only
with the identical ordered items. Use `design_delegate` for one page or when the
frontier tool is unavailable; native hosts use their documented subagent adapter.
Integrate every successful receipt, then address failed/not-started pages within
the remaining budget. Neither a receipt nor a normal Worker exit substitutes for
the executor's file validation and canonical integration.

## Minimal initial state

This working-copy example illustrates an order list before its HTML is written.
Use real sources for product facts and known IDs. After validation set the
sample's `artifact_file` to `page_design/pages/order-list.html` and refresh
the design reference before handoff.

```json
{
  "schema_version": 7,
  "stage": "mapped",
  "sample_page_id": "order-list",
  "config": {
    "theme": "Quiet order review with prominent status and next action",
    "brand": {"name": "云帆订单"},
    "layout": {"mode": "sidebar", "content_width": "wide", "density": "compact"},
    "colors": {
      "primary": "#1748AB", "background": "#F6F8FB", "surface": "#FFFFFF",
      "text": "#172B4D", "textSecondary": "#45556C", "border": "#CFD8E3"
    },
    "semantic_colors": {"success": "#176B45", "warning": "#854600", "error": "#B42318", "info": "#1849A9"},
    "typography": {"headingFont": "system-ui, sans-serif", "bodyFont": "system-ui, sans-serif", "baseFontSize": "14px", "headingWeight": "600", "lineHeight": "1.5"},
    "hierarchy": {"page_title": "Order queue", "section_title": "Filtered results", "supporting_text": "Last update"},
    "components": {"borderRadius": "8px", "shadowDepth": "subtle", "buttonStyle": "filled", "inputStyle": "bordered", "cardStyle": "flat"},
    "component_patterns": {
      "status_badge": {"description": "Readable order state", "anatomy": ["label"], "variants": ["pending", "completed"], "states": ["default"]}
    },
    "iconography": {"library": "Lucide", "style": "outline", "view_box": "0 0 24 24", "stroke_width": "1.5"},
    "spacing": {"base": "4px", "scale": ["4px", "8px", "12px", "16px"]},
    "notes": "Use the queue to check whether a salesperson can find pending orders."
  },
  "common_spec": {
    "layout": "左侧固定主导航，右侧为可滚动的订单列表。",
    "logo": {"name": "云帆订单", "description": "侧边栏顶部显示「云帆订单」字标。"},
    "navigation": [{"id": "orders-nav", "label": "订单", "target_page_id": "order-list", "group": "工作台"}],
    "shared_components": ["页面标题栏", "筛选条件", "状态标签", "空状态"],
    "visual_pattern_refs": ["status_badge"],
    "source": "page_design"
  },
  "pages": {
    "order-list": {
      "id": "order-list",
      "name": "订单列表",
      "purpose": "按状态查找需要处理的订单。",
      "page_type": "list",
      "uses_shared_layout": true,
      "audience": ["销售代表"],
      "key_content": ["订单筛选", "订单结果与状态"],
      "key_actions": ["筛选订单", "清空筛选"],
      "function_refs": ["list-orders"],
      "evidence_refs": ["business_data:orders", "flow_design:P-001"],
      "style_pattern_refs": ["status_badge"],
      "artifact_file": null
    }
  },
  "page_order": ["order-list"],
  "entry_page_ids": ["order-list"],
  "connections": {},
  "connection_order": []
}
```
