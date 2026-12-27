# Design Panel DSL Specification

The panel DSL is the declarative presentation profile defined by the [architecture baseline](system-design-baseline.md). A panel manifest is **pure data**—no JSX, CSS, or scripts—so a design system can be authored and shared as content. The `dsh-design-panel` interpreter renders it, and the host validates the same definition before publishing a Kit version.

The contributor scaffold emits this profile. A Bundle with `presentation.mode: native` instead resolves a prebuilt React panel registered by its trusted provider and does not require `panel.yaml`; native presentation never falls back to this DSL. An omitted `presentation` or explicit `presentation.mode: none` means no panel. Explicit `presentation.mode: auto` is a separate generated-Panel opt-in with no DSL files; it does not change this manifest grammar.

Version: `1`.

Before choosing components, use the [Panel UIUX standard](panel-uiux-standard.md) to identify the user's decision, information relationships, and editing feedback. This specification defines supported syntax; it does not prescribe one layout for every Bundle.

## Three layers

A manifest describes three things:

| Layer | Key | Purpose |
| --- | --- | --- |
| Data | `sections` | Named evidence sections; each is a map of records in the Design Files. |
| Editor | `fields` | Field controls bound to sections (how each record is edited). |
| View | `ui` | A component tree, data-bound to sections (how the panel is laid out). |

## Top-level shape

```yaml
version: 1
panel_kind: capability_map     # one of PANEL_KINDS
renderer: workspace            # optional top-level rendering strategy
item_name: 功能                 # optional singular item label
empty_description: …           # optional empty-state text
sections: […]
fields: […]
ui: {…}
```

### `panel_kind` (closed)

`evidence_workbook | capability_map | process | lifecycle | page_spec | document`

### Workspace entry placement

Workspace entry placement belongs to the Bundle's `skill.yaml`:

```yaml
presentation:
  mode: declarative
  navigation: secondary      # optional: primary | secondary
```

Use `presentation.navigation: secondary` when the standalone view supports an
occasional inventory or audit task rather than a permanent primary work step.
Omission or `primary` retains the existing tab strip. This is not a top-level
`panel.yaml` field and is distinct from `sections[].navigation`: it declares
workspace entry placement, not a record relationship or execution policy.
See the [Bundle presentation contract](bundle-contract.md#workspace-entry-placement).

Secondary entries remain in the shared **All panels** menu even when the tab
strip does not overflow. Selecting one opens its original Panel and shows its
active tab for orientation; switching away removes that secondary tab from the
permanent strip, while its menu entry remains available. New secondary owners do
not steal focus merely because they were loaded. Existing activity selection
with an explicit target remains supported; menu and reference selection use the
normal navigation path. If only secondary owners exist, or
the selected owner is removed, the normal loaded-owner fallback still opens an
available Panel. Invalid definitions do not silently hide entries.

The Bundle remains loaded. Its owner state, references, related-record port,
drafts, pending inputs, dirty/unread signals, normal Save/Cancel and conflict
checks stay in the same workspace authority. Entry placement never grants edits,
changes publication, removes records or creates another store. The same metadata
applies to declarative, native and generated Panels; omission preserves their
existing entry and activity behavior. A secondary view should provide a useful,
complete on-demand task; it must not be a redundant empty shell.

For example, a current-object workspace can embed associated candidate review
through `related_record_workspace`, while the real candidate owner supplies an
on-demand inventory with clear collection boundaries and valid create policies.
The associated component's existing read/edit scope does **not** gain creation
or lifecycle permissions from either entry placement.

### UI text and locale resources

Declare the locale-to-file map at the manifest root, alongside `sections`,
`fields` and `ui`. Paths are relative to this Bundle:

```yaml
i18n:
  default_locale: zh-CN
  locales:
    zh-CN: locales/zh-CN.json
    en-US: locales/en-US.json
```

For example, `ui.title: $t:workspaceTitle` reads `workspaceTitle` from these
JSON objects: `locales/zh-CN.json` contains
`{"workspaceTitle":"交付验收点"}`, and `locales/en-US.json` contains
`{"workspaceTitle":"Delivery acceptance points"}`. The Kit loader reads the
declared files and supplies the resolved `i18n.messages`; authors maintain the
locale files rather than duplicating their messages in `panel.yaml`.

Use whole `$t:key` tokens for display titles, labels, descriptions and other
supported text properties. The default locale must cover every referenced key;
missing keys in other locales fall back to it. Locale switching does not
translate saved user text, IDs, field keys, enum values or canonical defaults.
Shared component action copy stays in Panel's shared dictionaries. The owning
type is `PanelTranslations` in `packages/core/src/panel-i18n.ts`; installed
component contract reads expose it through `PanelManifest`'s returned reference.

For fixed graph captions declared by schema `knowledge.label` that have no
matching section or field label, the same locale JSON resources may include
`"knowledge.label:/properties/config": "Design Style Configuration"`. The suffix
is the exact JSON Pointer into this Bundle's schema, including `properties`,
`value` or `items`; escape literal `~` and `/` as `~0` and `~1`. An empty suffix
addresses the root schema. The default-locale entry must match the original
`knowledge.label`; the selected locale supplies its display translation using
the same language and default-locale fallback as other Panel copy.

These optional entries are metadata, not `$t:` tokens. The graph applies them
only when its existing schema pointer and distinct source caption identify a
fixed metadata label. User text, graph facts and schema labels stay unchanged.
Missing or conflicting matches retain the original label; older project-pinned
Bundle resources continue to display their own captions until explicitly updated.

## `sections`

```yaml
sections:
  - id: functions          # stable logical section id; default record path
    title: 功能模块
    item_name: 功能         # optional
    add_label: 添加功能     # optional
    description: …         # optional
    navigation: primary    # optional: primary | contextual | advanced
```

`sections[].id` is the logical section id used by component and field bindings.
By default it also names the top-level Design Files record map (for example,
`functions` reads `{ functions: {…} }`). A section may instead declare
`records_path` for a nested record map, `fields_path` for editor fields inside
each record, and `order` for its durable record-id order list. These are safe
dotted paths, checked against the Bundle schema when the Kit is loaded; they
do not change the logical section id.

In `schema.yaml`, the section's record path must resolve to a map keyed by
record ID. Put the fields of one record under `value.properties`. For the
`functions` section above, the root schema can start with this shape.

```yaml
type: object
properties:
  functions:
    type: map
    value:
      type: object
      properties:
        title: {type: string}
```

An explicit `records_path` selects the same map shape at that path. If the
section declares `order`, its path points to a separate list of record IDs
with schema `{type: array, items: {type: string}}`.

### New-record labels

Use `create.initial_label` when a newly added record needs a readable, localized
name before the user edits it. Do not put translation tokens in canonical defaults.

```yaml
create:
  id_field: id
  id_prefix: F
  defaults: {title: ''}
  initial_label:
    field: title
    text: $t:newItem
    numbered_text: $t:newItemNumbered
```

The target must be a direct string field in the section's bound record schema,
not its `id_field` (or `id` when that option is omitted). Only these three label
options are supported. `text` is nonblank literal text or a whole `$t:key` token;
it has no placeholders. Optional `numbered_text` uses only `{index}`, which is
the existing record count plus one. It must contain that placeholder. An empty
collection uses `text`; a nonempty collection uses `numbered_text` if supplied,
otherwise `text`. This number is a display default, not a stable identity or a
guarantee of unique names after deletion.

Only the new record is seeded, in the existing atomic map/order insertion.
Optional `create.id_prefix` seeds new business identities such as `F-001`: the
existing create operation takes the largest decimal suffix for that prefix in
the current collection and adds one, padded to at least three digits. It does
not rename old records, constrain saved IDs or add a save check. Deleting the
highest numbered record can make that number available again; this is a local
creation default, with no global counter or historical reservation. Omit it to
retain the existing UUID creation. Contextual detail editors use their canonical
owner's prefix. `form.header.show_id` remains a separate display declaration.

A nonblank supplied name wins, then a nonblank canonical default, then the label.
Existing records and their IDs are not renamed when the locale changes. The
Kit loader resolves just these label templates through the declared locales,
checks translated templates, and applies the usual default-locale fallback;
it never translates `create.defaults` or permits expressions/scripts.

This is an optional runtime capability. An older installed runtime does not
gain it just because this document or a source manifest was updated; load the
manifest against the actual target version before publishing it.

### Long text editing

For named typed `record_map` cards, `item_label_field` may bind the existing
visible text child as the inline title editor. The body then omits that same
input. Its label, requiredness, visibility, readonly state and edit dependencies
remain authoritative; an explicitly declared `id_field` is not a title editor.
Hidden names are not exposed as headings. Other control types keep their original
body editors, and the map keys, ordering and save channel stay unchanged.

Multiline fields fit actual content from one line up to five automatic lines,
then scroll internally. Users can resize them beyond that automatic limit.
`textarea_rows`, when provided, chooses an automatic row budget between three
and five; larger existing values are capped at five, never used as a minimum
height. This is finite presentation only: it does not trim text, parse it, change storage or impose a
character limit. Typed `record_map.item_fields` use the same leaf rule. Omission
uses the five-line automatic budget; generated-origin panels do not expose this option.

### Same-record inspector views

An authored `record_inspector.sources` list can compose declared sections that
bind the same canonical record collection. On selection, only sections whose
`records_path` matches the selected source are rendered, in declared order.
The first section owns the title/actions; subsequent sections show their fields
without another record heading. Each section keeps its original `fields_path`
and edit binding. Omission preserves the single selected-section form.

For example, a navigator can select an external system or a contextual exchange
while its inspector uses `[systems, system_details, exchanges, exchange_details]`.
This exposes a record's title/source information and nested business fields
without copying or flattening saved data. Unknown, duplicate or unrelated
collection sources are rejected. Contextual creation through a nested projection
also retains the same collection's declared root creation defaults and identity.
Generated A2UI does not gain a new composition permission from this option.


`doc_lifecycle_studio` can be placed inside a `record_inspector` to reuse the
workspace's current document, state axis or action selection. It projects the
same `objects` / `axes` / `actions` records without storing a second matrix.
A document view retains both its own actions and actions affecting its states;
columns for affected other documents name their owner. Action and axis selection
narrows the same facts. Matrix edits retain their original action bindings;
movement rows read the declared movement fields on actions, not documents.
The surrounding workspace owns navigation, titles, editing and shared styles.
Standalone use retains the full-table view. This is a presentation composition,
not a new DSL field, required workflow or installed-runtime availability claim.

### Mathematical explanations in a record workspace

Authored `math_document` presents a selected record as readable explanations
beside LaTeX formulas. It binds existing fields, not a second model or a solver.
Place it inside a `record_workspace` whose `sources` includes its `source`:

```yaml
- component: math_document
  id: mathematical_explanation
  source: models
  math:
    heading: title
    introduction: overview
    statements: {field: equations, title: label, formula: expression, meaning: meaning, source: source_pointer}
    symbols: {field: symbols, formula: symbol, meaning: meaning, details: [kind, domain], source: source_pointer}
    notes: assumptions
    complete: formulation
    output: {file: model_file, format: format}
    checks: {status: validation_status, summary: validation_summary, evidence: validation_evidence}
    provenance: [input_fingerprint, snapshot_file, mapping_file]
```

`heading` binds a visible `text` field. Optional `introduction`, `notes` and
`complete` bind `text`/`textarea` fields. Required `statements` and optional
`symbols` bind `rows` fields with text/textarea columns: `formula` and `meaning`
are required, `title`, `source` and up to six `details` are optional. Bindings
must name distinct declared fields/columns; hidden fields, unsafe keys, unknown
options and cross-source bindings are rejected. Field visibility and readonly
policy still apply. Other declared fields remain available in a disclosure;
other selected workspace sources use the ordinary record form.

Optional `output` binds an `artifact_ref` file and optional `text` format;
optional `checks` binds a `select` status, a `text`/`textarea` summary and optional
`text`/`textarea` evidence. Optional `provenance` lists `text`, `textarea` or
`artifact_ref` fields. All these fields must explicitly declare `readonly: true`
and be distinct from other math bindings. Status copy comes from the declared
options; the renderer does not execute a check or infer a result. The summary is
the recorded human-readable conclusion, while raw evidence stays in technical
details. No summary is fabricated when absent.

The output card appears only for a nonempty saved file reference. File contents
are read on demand through the existing host artifact port, only when the path
is safe, is present in `artifactFiles`, and an exact `sourceRevision` is available.
The source revision is passed to the reader. The preview is escaped plain text,
bounded to 262,144 characters, with unavailable and retry states; no code, HTML or
model is executed. File reading starts only when the user explicitly opens that
file preview; opening a surrounding group does not activate it.
Nonempty provenance/evidence uses an initially open readonly group;
empty technical fields are not presented as a form. Other unbound fields retain
their original field controls, not an inferred metadata role.

Each statement is a collapsible card, expanded initially, containing its business explanation, formula
and relevant shared symbol definitions, with readonly source context at the bottom.
Per-formula symbol definitions, the complete model and technical records reuse
the shared initially open disclosure groups. Users can close each independently;
neither one-item content nor property count removes the disclosure control.
The complete formulation is a separate collapsible card containing the editable
symbol glossary. Folds are local presentation, not saved facts or approval.
Symbol usage is a read-only projection of matching rendered MathML notation; it
does not infer algebraic equivalence or invent missing definitions. Operators and
ordinary text do not match symbols merely because they contain the same letters.
The glossary remains available for inspecting and editing all definitions.
Source pointers are displayed as text, not executed or resolved as URLs.
Editing uses the existing field-edit/save path, including
the original column names and `max_rows`. Long collections show 20 entries at a
time. Prose supports explicitly delimited inline LaTeX, `\( ... \)`; other text
and currency remain literal and are never interpreted as HTML. Formula fields contain LaTeX
without dollar delimiters; JSON encodes backslashes as usual. The renderer uses
KaTeX MathML output with trusted commands disabled, isolated macros, bounded
expansion and a 12,000-character display limit. Unrenderable input stays visible
as text and remains editable; rendering is not mathematical validation.

Editing a statement does not regenerate another field, certify an existing
model artifact or run a solver. Bundle methods must reconcile explanations,
symbols, complete formulation and artifacts before asserting consistency.
This component is authored-only; it does not expand generated A2UI authority.

### Record workspace navigation groups

`record_artifact.artifact.reference_field` optionally binds an unconditional visible
`record_select` on its source collection, targeting another section in the same
workspace. When that parent is selected, all explicitly related artifacts appear
in canonical map order; selecting the artifact's own record previews it directly.
No matching related records render no empty block. A matching record with an
absent, unpublished, unreadable or invalid file retains its local availability or
error/retry state. Optional `explanation_field` reads visible plain text from the
artifact record. Neither binding writes state, generates a file or executes a
solver. Existing scoped readers, file-version inventory and static HTML/SVG
sandbox rules apply. This authored extension does not expand generated A2UI.
For a dedicated visualization view, optional component `description` supplies the
no-matching-artifacts or not-yet-generated status instead of an empty block; it does not hide a failed
or missing file belonging to a matching record.

Static record, document and artifact-report HTML previews hydrate relative
`img src` PNG/JPEG/WebP references only within the HTML file's own Bundle and
from its indexed artifacts. They retain the existing restricted binary reader,
10 MiB per-file operation limit, CSP and iframe sandbox. The newly projected
data-URL text is bounded to 32 MiB per preview, counting every repeated image
occurrence; excess or unavailable images fail locally without hiding readable
HTML or valid siblings. Container signature validation is separate from actual
pixel decoding. CSS resources and `srcset` are not hydrated. This does not
change the existing resource scopes of interactive or frozen Scenario previews.

When that artifact section declares `navigation: contextual`, related records
appear inline rather than as duplicate sidebar entries or child-count prompts.
Their interpretation/source form remains available through the inline details
action, with a return link to the record that opened that preview. Sidebar
selection clears this return context; references alone never create a back trail.
Records with no valid parent remain reachable in the existing unlinked-record group; this presentation never repairs
references or removes historical records.

For a workspace with one outer tabs node containing one `record_inspector` and
artifact sibling views, the selected record's original form header appears once
above the tabs. The existing name binding and lifecycle actions stay shared across
views; the inspector renders only its body there. Other compositions keep their
existing header ownership. This is presentation, not another record or save path.

`record_workspace.navigation_group_by` optionally names a safe direct **string
or string-enum classification field** in every primary source's bound record
schema (after its section `fields_path`, if any). This field need not have an
editable control. Metadata, references, objects, arrays and non-text enums are
not supported. Contextual child collections and a relation graph's edge
collection are not grouped as primary sources.

```yaml
ui:
  component: record_workspace
  id: workbench
  sources: [items]
  navigation_group_by: category
  children:
    - {component: record_inspector, id: details}
```

Groups reuse the shared collapsible navigation tree. They are projections,
not selectable parent objects: no synthetic IDs, parent fields, inheritance,
order writes or new canonical collections. Exact nonblank field values are
labels; absent/blank values use the shared localized “Ungrouped” label without
normalizing saved text. Group order follows first appearance in the existing
record order. A real label equal to “Ungrouped” remains distinct from the
fallback group. Selection still identifies the real section/record, and
editing classification moves its navigation entry without changing its ID.

`navigation_layout: list` keeps group members flat; the default tree preserves
contextual children and same-group hierarchy. A parent outside a group is not
fabricated or copied there: its child appears at that group's root, while the
canonical reference remains unchanged. A single primary collection shows its
real records directly, with or without a graph; it does not add a redundant
collection header. Multiple primary collections retain their own collection
headers. Each collection keeps its ordinary add action,
with only its declared defaults; adding does not infer a category from a group.
Read-only views never add or initialize records. Omitting `navigation_group_by`
retains the existing navigation behavior.

`navigation_hierarchy` can also be combined with classification on a record
workspace, and a `record_board` can use the same binding with both sources equal
to its single `source`. The declared parent is an editable `record_select` to
that same collection. The shared organization tree supplies sibling/child context
actions and expanded child-collection tail creation; an empty leaf does not gain
a placeholder disclosure. Classified records retain their own labels; a parent
outside a classification is not copied into it. An explicit contextual Add uses
the selected parent's or sibling's classification as an initial editable value;
the global Add still creates a top-level record with ordinary defaults. The
parent field changes only organization, never field inheritance or business order.
A card body's `body_fields` may include its declared organization parent selector
beside its existing text fields. Parent removal uses the shared Cancel / remove
only and promote direct children / explicitly remove subtree choices.

Within a `record_workspace`, `navigation: contextual` declares a child-record
collection rather than another top-level navigation group. The renderer finds
its owning parent from a `record_select` or `record_multi_select` field whose
`options_from_section` names the parent section, then renders the generic
outline `parent record → child records` for a single child collection. Its
collection-tail Add remains bound to that actual parent. Multiple applicable
child types retain their named collection groups so records and Add actions
stay distinguishable; an explicit same-section hierarchy is a separate branch.
The count is based on the applicable child types, not just nonempty types.
This omits a classification row, never the real parent or child records.
Child records can
be added and selected from that outline; the fixed inspector edits only the
selected record and summarizes, rather than duplicates, its child collections.
No section id, field name, or domain vocabulary is built into this behavior.
With `record_multi_select`, the same child is visible beneath every referenced
parent. A contextual section without an in-workspace parent reference is
invalid instead of silently becoming a top-level section.
When the reference field is declared but a saved child has no existing parent,
the sidebar keeps a selectable warning entry so its details can be corrected.
This also applies when a related editor normally owns those children. The
projection does not infer, repair or remove a reference, and disappears once
the record has a valid parent. Multi-parent records with at least one existing
parent remain reachable there; their other invalid references stay visible in
the ordinary reference editor.

Workspace navigation has two shared presentation shapes, not one style per
Bundle. **Structure navigation** renders records or chapters, optional hierarchy
and explicitly supplied status/annotations. A flat list is its zero-hierarchy
case: `record_workspace.navigation_layout: list` shows primary records and
collection-tail add actions without category/contextual nodes, while retaining
related editors. `tree` (the default) exposes actual records and their declared
hierarchy: a single contextual child type has direct child rows, while multiple
applicable types or parallel explicit hierarchies retain meaningful groups.
Both use the same wrapping labels, selection treatment and row geometry as
record boards, diagram, artifact and document workspaces. **Card navigation**
combines a title and secondary context, as in `question_workspace` rounds.
Do not choose round cards merely because a collection is flat. These are shared
renderer defaults, not new DSL components or arbitrary style overrides. The
Bundle supplies information bindings; status never creates canonical facts.

Editable card and record sidebars use the collection's declared `sections[].order`
as their initial reading order and capability binding. Drag a row before or after a sibling, or focus its
navigation button and press Alt+Up / Alt+Down. The drop indicator marks the exact
position; cross-parent moves are not offered. Read-only consumers, sections without
an order binding, and `form.reorder: false` retain navigation without move controls.
Dragging or using the navigation shortcut immediately remembers a local project
display preference. Refresh and reopening retain it; cancelling design edits does
not revert it. The preference contains record identities, never record contents,
and does not write the canonical order array or make the design draft dirty.
New identities append after the remembered visible records; absent records stay
absent. Selection, descendants and active editors stay in place, and ordering
never changes parent references. Explicit form move actions still write business
order through the ordinary draft and Save/Cancel channel.

### Singleton parent context

An authored tree workspace can explicitly promote a fixed single parent to its
existing header/action area, leaving the sidebar to navigate its actual children:

```yaml
ui:
  component: record_workspace
  id: chapter-workspace
  sources: [projects, chapters]
  singleton_parent:
    source: projects
    children: [{section: chapters, reference: project_id}]
    overview_label: $t:overview # optional; defaults to Overview / 总览
  children:
    - {component: record_inspector, id: details}
```

Keep the parent in `sources`. Each child section is declared once, uses
`navigation: contextual`, and declares one existing `record_select` or
`record_multi_select` reference to the parent. Its creation policy is `context`
or `none`. Nested section bindings and durable order retain their existing
meaning; aliases of one canonical collection are not distinct child collections.
`overview_label` uses the normal locale resolver, never a saved value or parent-ID
template. This authored option is not available to generated A2UI.

This first composition supports tree/default navigation and split/default views.
Explicit list, switch, graph, navigation grouping and navigation-hierarchy
combinations are unsupported authoring declarations. Additional undeclared
primary collections retain the ordinary tree rather than being hidden. Compact
navigation also needs the existing canonical overview header: v1 supports a single
ordinary `record_inspector`, optionally followed by `record_preview`. Reading-card
inspectors, specialist readers and other detail compositions retain the ordinary
tree with a local explanation, so the parent always remains reachable.

The compact projection applies only when the complete canonical parent collection
contains exactly one resolvable record, its section explicitly has `add_mode:
none`, and the declared ownership binding resolves uniquely. Neither a missing
plus, temporary read-only permission, a visible filter, a label nor the first
record establishes a singleton. Multiple valid parent records use the ordinary
tree without a singleton-count notice: their visible hierarchy already explains
the normal navigation. Zero parents, enabled parent creation or structural
ambiguity retain their existing local feedback. Nested
editing scopes that expose only filtered parent collections also retain the
ordinary tree; a locally visible singleton cannot establish the complete count. These are
presentation fallbacks, not new project-opening, save, publication or execution
gates. Invalid explicit declarations use the existing authoring diagnostics.

The real parent remains editable through the shared header's overview entry and
the same canonical inspector, draft and save channel. It is not copied into a
second form or context store, and no second toolbar is added. Repeated overview
selection is idempotent; returning restores the previous valid child, while
ordinary sidebar selection clears that explicit return context. The initial
compact selection is the first ordered child, or the parent overview when no
children exist. Eligibility changes do not replace the workspace identity,
discard a valid selection or reset pending drafts.

Children follow their declared section and record-ID order, including integer-like
IDs and remaining records absent from the order list. A child collection has one
allowed creation action at its tail, not a plus on every record. Creation resolves
the current real parent identity at the click and reuses contextual insertion,
preserving scalar/array reference shape and updating the record map and order
together. It never uses a static parent ID or rewrites old children. Isolated
missing or invalid child references retain the compact valid branch and the
existing selectable unlinked/reference warnings; they do not force a page-wide
fallback, disappear or become automatically assigned.

Omission preserves ordinary roots, including meaningful grouping, multiple
selectable roots and read-only trees. `add_mode: none` retains its existing
creation/deletion lifecycle restrictions; it neither proves singleton cardinality
nor makes ordinary fields read-only. Display containment grants no extra
`delete_children` or other ownership authority.

Nested form collections use the same content-group composition as ordinary
record details: parent-owned 16px between complete field groups, 8px within a
group, and its add action at the collection tail. A collapsible record owns only
its direct fields; nested radio/checkbox labels keep their own choice spacing.
Use existing field/group, `record_map` and related-editor declarations rather
than compensating with empty text nodes, ad-hoc separators or Bundle CSS.

An authored `reference_graph` is a read-only canvas for independent collections:
`references.nodes` binds unique workspace `source` sections with a text
`label_field`; `references.links` binds `source`, `field`, `target` and optional
display `label`/`reverse`. Each link field must be a declared `record_select` or
`record_multi_select` targeting that section. A link may instead declare
`item_field` to read a declared `record_map.item_fields` leaf `record_select`
targeting that section. This finite child editor reads options from parent Panel
sections; it cannot write the target, reference another Panel, nest another map,
or traverse arbitrary dotted paths. It derives transient nodes/edges
from current references, reports missing targets, and maps details back to the
original records. It never saves graph coordinates or creates connections.
Resource references do not create containment or implicit parent/back navigation.
A node may declare `label_scope: record` to read its direct root-record label
when the source section edits a nested `fields_path`. The same canonical
`records_path` must also have a root section declaring that text field; this
adds no copied title or editable alias. Omitting it retains field-scoped labels.
A record reference may use exclusive `options_from_sections: [a, b, ...]` to
select from a finite union of distinct local sections. Its graph link uses
`targets` with exactly those sections instead of `target`. Values remain the
original unqualified record IDs: a value present in several target collections
is ambiguous, is not offered as a new choice, and remains visible with a
diagnostic if already saved. Missing or ambiguous values create no guessed
edge and are never cleared by rendering. Hub layout retains single-target links.
An optional authored `references.layout: {kind: hub, center, top?, bottom?,
left?, right?}` arranges the same records in a hub-and-resources overview and a
focused internal view. Assign every node section to exactly one zone. Optional
`group_by` is a center-owned `record_select` into `top` with a declared link;
equal labels never imply a shared identity. `value_field` binds center-owned
text, and `entries: {field, title_field, description_field}` projects captions
from a center-owned `record_map`; complete rows remain in the existing form.
Node bindings may add `description_field`, scalar `kind_field` (localized through
the declared choice options) and a finite semantic `icon`. Optional `kind_icons`
maps declared kind-choice values to the same finite icons; unknown values, URLs
and executable artwork are rejected. The label remains visible, so color is not
the sole type cue. Optional `center_presentation: portrait` uses original,
decorative human-like portraits keyed only by stable record identity, with a
role header and brain/resource anatomy in focus. It adds no avatar field or
external image client. In portrait focus, each nonempty side is one connected
resource container with selectable internal mini-cards, not a separate connected
node per member. Container identities and aggregated edge routes are transient;
members retain their original record identity and all reference evidence. Large
lists scroll inside the container. Its handles remain measurable but invisible,
and connecting, moving or deleting records is prohibited. Compact profiles put
internal-view and original-form actions first, followed by bounded summaries;
complete entry/handoff facts remain in their existing original forms. Other hub
presets retain their individual resource cards.
The preset is authored-only, optional, and does not infer role traits from names.
Selection,
zoom, grouping frames and edge routes are transient, never new Design File facts.
Missing references stay diagnosable. This layout is optional and does not replace
BPMN, navigation maps, relation graphs or native whiteboard geometry.
`record_workspace.workspace_view: switch` accepts this canvas before its
`record_inspector`. Generated A2UI does not gain this static authored extension.
Matching state `member_of_map`/`members_of_map` rules participate in the existing
Panel integrity gate; absent/empty reference lists are valid, dangling targets
are not. Completion rules are not promoted into save gates.

For a nested link the same state rule uses
`members_of_map: {value: handoffs, item_field: target, map: agents}` inside the
owning `for_each_in_map`. Only explicit `item_field` selects a map-of-records;
ordinary list rules still reject maps. Absent/empty child references are valid
drafts; nonempty missing IDs fail without whitespace normalization. The save
gate matches source, field, target and item field exactly. Projection deduplicates
repeated targets visually while preserving every canonical handoff row.

In a workspace with a `relation_graph`, the graph's edge section remains in
the editing scope but is not duplicated as a sidebar tree. Select relationships
from the canvas to edit them in the same inspector. The same single-collection
navigation rule applies with or without a graph. Multiple primary collections
retain their named boundaries. A single contextual child type without another
explicit hierarchy branch shows actual child rows and its collection-tail Add
directly beneath the real parent; multiple applicable child types retain their
named groups, including an empty type with its own Add. A switching workspace reuses the shared
sidebar-edge canvas toggle and the same detail-form spacing as ordinary forms;
switching views changes neither records nor their stable identities.
Relationships with missing endpoints cannot be drawn but must not disappear:
the canvas exposes a localized warning with record selection into the same
inspector, including when both endpoints are absent. Read-only inspection stays
read-only; no placeholder endpoints are invented and no automatic repair occurs.

The `relation_graph` view supports `graph.appearance: standard` (default) or
`wireframe` for emphasizing objects over line labels. This view choice is
independent of which endpoint information is visible. It leaves the canvas
background, directional meaning, edit operations and stored data unchanged.

For binary edges, `graph.source_annotation_field` and
`graph.target_annotation_field` bind scalar endpoint labels. With either binding,
`graph.annotation_display` can be `inline` (default) or `selection`. Inline
reserves space for the endpoint text and shows a distinct kind on the edge.
Selection keeps the main label on the edge and displays kind and annotated
endpoints together on selection. Both modes preserve canonical fields. The
presence of a role or quantity alone does not opt into compact presentation.

An authored `relation_graph` may instead bind
`graph.participants: {field, reference_field, role_field, order_field}`. The field
is an edge-owned `record_map` with a child `record_select` into the node section,
a text role, and the existing sibling string-array `order_field`. Stable child
keys identify participation rows; repeated references in different roles remain
distinct. This mode excludes source/target fields, endpoint annotations, binary
hierarchy and reversal declarations. Existing binary declarations retain their
behavior. Two complete participants render an ordered edge with role labels;
three or more render the original relation as a selectable incidence center and
one undirected line per row. The center is not another business object or saved
graph record. Dragging between objects creates two rows and their sibling order;
the inspector adds or reorders further participants. Relation centers cannot be
connection endpoints. Missing participants remain selectable and diagnosable.

A participant graph may also declare `references.nodes` and `references.links`
to show contextual collections on that same canvas. Reuse the reference-graph
field contracts: include the primary node section with the same label field,
exclude the relation section, and omit `references.layout`. Original business
nodes and participant relations retain their projection and drag behavior;
context nodes and reference links select their canonical owners but never become
connection endpoints or independent editable relations. Missing references have
an owner-detail entry. The graph save gate selects only matching declared state
reference rules; it does not promote completion requirements into save rules.

`graph.related` may reference either the node or relation section, enabling one
canonical property collection to retain its actual owner. State
`members_of_map: {value, item_field, map, order_field}` matches the participant
binding in the existing graph save gate. The optional sibling order must contain
unique, existing child keys; an absent/partial order remains a draft. A completion
rule may add `min_entries` to require the minimum number of nonempty references
and full order coverage. Old list and nested-reference behavior is unchanged
when these options are omitted. `member_of_map.allow_empty: true` explicitly
permits empty text in an optional reference; its default remains unchanged.
`exclusive_fields: {fields: [object_ref, relation_ref], allow_empty: true}` permits
an unfinished owner but rejects two nonempty owners. Omit `allow_empty` in a
completion rule to require exactly one nonempty owner. State exclusivity is
included in graph save only when every field is an explicitly bound related
reference; completion is never promoted into that save gate.

A record section can also declare a self-referential hierarchy on its parent
`record_select` field:

```yaml
fields:
  - key: parent_ref
    control: record_select
    options_from_section: items
    applies_to: [items]
    hierarchy:
      label_field: title
      group_label: More specific items
      create_label: Create a more specific item
      create_title: Create a more specific item
      description: Start from the selected item without changing the base taxonomy.
      inherit_fields: [kind]
```

The workspace then nests child records under their parent, provides the same
contextual create sheet from the tree and inspector, and writes the parent
reference plus the declared label. Only explicitly declared scalar
`inherit_fields` are copied; the renderer never invents domain inheritance or
duplicates related records. Cycles and missing parents remain visible at the
root rather than making records disappear. This is a generic record hierarchy,
not a Kit-specific type system.

An edge-based hierarchy can opt into child creation with
`graph.hierarchy.create: {edge_kind, create_label, create_title}`. The edge kind
must be one of the declared hierarchy kinds. The shared create sheet stores a
new node using `graph.label_field` and a new edge from that child (`source`) to
the selected parent (`target`) in one Panel transaction. The edge name uses the
localized kind option label; identity and enum values stay canonical. Existing
records and explicitly declared order bindings are retained, with no copies of
the parent's fields or related records. A read-only Panel, cancelled sheet or
missing parent emits no update. Merely declaring `hierarchy.values` does not
enable creation. Node, edge and order storage paths must be disjoint, and label
fields must be writable text distinct from IDs, endpoints and kind fields.

An authored edge hierarchy may declare `max_parents: 1` with exactly one
hierarchy kind. The shared inspector then offers a single-source selector;
changing it updates the existing edge in place, preserving ID, label and
metadata. Detaching removes only that edge/order entry. Missing endpoints,
cycles and duplicate parent edges do not cause implicit repair or copying.
Canvas connection uses the same presentation guard. The owning Bundle must
also validate single-parent and acyclic edges before persistence; a UI guard is
not the validation authority. No declaration changes existing multi-parent graphs.

Within that workspace, `record_related_editor.inherit_from_graph: true` opts
into read-only ancestor groups alongside the selected node's own editable
associated records. `bindings.reference` must target the graph's node section.
Ancestor facts retain their owner, conditions, restrictions and confirmation
requirements. A source link selects the original record; no associated record
is copied, merged or granted. The domain method must explain conflicts rather
than assuming override/deny precedence. This opt-in also avoids duplicating the
covered related collection as sidebar child branches. Generated Auto Panels
cannot declare this policy. View/locale changes do not emit canonical updates.

### `record_form`: headers, body composition and order actions

`sections[].form` configures shared `record_form` presentation, including forms
composed by an inspector or related-record editor. Omission preserves the old
record label, body fields and order-dependent move controls.

```yaml
sections:
  - id: entries
    title: Entries
    order: entry_order
    form:
      reorder: false
      header: {variant: detail, title: {field: caption, editable: true}}
  - id: notes
    title: Notes
    form:
      reorder: false
      header: {variant: card, title: {text: Note, numbered: true}}
```

The fixed `detail` header is 44px high, with a 32px editable title; `card` is
40px high with a display title and optional ordinal in the currently displayed
record list. Header text supports normal Bundle translation tokens. Ordinals
are presentation, not record identities or newly stored facts.

`form.header.show_id: true` explicitly presents the record's saved business
number before its name, using `create.id_field` or the existing `id` convention.
Declare that field as unconditional readonly `text`; it can remain hidden in
the body. The same number is used by its form, related table, page preview or
canvas title. A related table keeps it in the first name cell, without another
column. Missing values stay absent. `false` hides the number; omission retains
the existing visible-field behavior. The renderer never allocates or reformats
numbers and does not expose arbitrary hidden keys.

Question workspaces opt in with `question_policy.show_ids: true`, reading saved
question keys while retaining the natural labels of `first_round_ids` settings.
Artifact workspaces use `artifacts.show_ids: true` for their saved parent/child
keys in both plans and reports. Scoped child keys keep their parent context;
these display choices do not change editing, execution or reference identity.

A field-bound title must reference an unconditional declared `text` field of
the same section, never its identity. `editable: true` additionally excludes
readonly and derived fields and schema metadata/references. It uses the same
field binding/edit channel as the body, and consumes that field once: no second
body input or title copy is created. Omitted/false `editable` presents it as
text. Host readonly mode never renders a title editor or lifecycle actions.
Title edits retain all other record fields, IDs, references and order. The
existing confirm/atomic-delete behavior is unaffected.

`reorder: false` hides move controls only. It does not remove stored order,
change how records are read/added/deleted, or authorize other writes. `true`
still requires an existing durable order binding. This configuration is a
static Panel capability: generated-origin A2UI panels currently reject `form`
explicitly on generation/export/reload rather than dropping it or widening
their write permissions.

`form.body` is an optional finite list of `field`, `row`, `group`, and `tabs` items:

```yaml
form:
  body:
    - kind: row
      items:
        - {kind: text, text: '$t:decisionPrefix'}
        - {kind: field, field: decision, label: visually_hidden, width: auto}
        - {kind: field, field: description, label: visually_hidden, width: fill}
    - kind: group
      title: $t:conditions
      description: $t:conditionsHelp
      separator: true
      items: [{kind: field, field: condition, label: inline}]
```

Rows contain fields or display-only text; groups contain fields or rows, never
nested groups. The shapes are closed, with no scripts, CSS or expressions.
Group titles are optional: use the field caption for one input, and title a
multi-field scope only when it adds meaning. The shared renderer removes an
exact duplicate title for a single direct field with a visible caption and no
sidecar. It retains differently named scopes, multi-field headings, sidecar
headings and the sole heading of a visually hidden caption. Required cues and
accessible names remain bound to the original field; near-synonyms are an
authoring review concern, not runtime guesses. Field groups share the 16px
section / 8px control rhythm; field help has 8px before it and no trailing
margin, so it cannot add a second section gap.
Groups may additionally declare one read-only preview beside their fields:

```yaml
sidecar:
  component: record_preview
  title: $t:preview
  preview: {title: title, body: description, action: next_action, empty: '$t:empty'}
```

This reuses `record_preview`, bound to the exact record rendered by the form,
including nested `records_path`/`fields_path`; it needs no workspace selection
and cannot bind another section or execute the displayed action. The closed
slot admits only `component`, optional display `title`, and `preview`.
Preview title/body and optional action reference declared, unconditional, non-hidden text or
textarea fields in the same section. Binding names never translate; only the
sidecar display title and `preview.empty` do. Fields remain editable through
their existing canonical channel; the preview owns no state or write channel.
It stacks below fields in narrow containers. An empty conditional group still
disappears rather than exposing its hidden fields through a preview. This is a
static authored capability; generated A2UI forms reject it explicitly along
with `form`, not silently drop it during retention/export.

Field references are same-section declared undotted keys, cannot be binding-only
hidden fields, and cannot repeat another body/header editor. Conditional fields
keep their existing visibility/cleanup rules; empty groups and rows whose fields
are all invisible disappear. Explicit text-only rows are allowed. Unconsumed
visible fields are appended with their original renderer: partial layouts never
silently omit facts. `label` is `stacked` (default), `inline` (stacks in narrow
containers), or `visually_hidden` (accessible name remains). `width` is `auto`
or `fill`; this changes presentation, not write authority. Group titles/help and
row text use existing Bundle translations; keys, IDs and canonical values do not.

Direct and fallback fields keep their ordinary visible captions and controls;
they do not create a grey group or disclosure automatically. Declare a named
group for an actual domain section. Existing record cards and real record
collections retain their own surfaces without adding another card per field.

For longer records, a top-level body item may declare bounded record-local tabs:

```yaml
- kind: tabs
  id: record-design
  title: Design views
  tabs:
    - id: experience
      title: Experience
      items: [{kind: field, field: purpose}]
    - id: agreements
      title: Agreements
      items:
        - kind: group
          title: Optional references
          collapsible: true
          items: [{kind: field, field: notes}]
```

Tab-group IDs are unique in a body, and tab IDs unique within that group. Tabs
contain only the existing field/row/group items: no nested tabs or groups.
They reuse the shared `tabs` component, including keyboard navigation, stable
ID selection and mounted inactive editors. Fields remain unique across all
pages and the record header; fallback fields are appended once outside tabs.
Section `description` supplies whole-record guidance in the shared record header;
group descriptions and field help appear beside their captions through shared
hover/focus/click help, not as trailing paragraphs. Saved descriptive fields
remain ordinary editable business content.
Changing page, language or disclosure state emits no canonical edit and never
clears existing values. Readonly follows the original field's authority.
`group.collapsible: true` requires a nonempty title and uses the shared disclosure
glyph with native keyboard-accessible details semantics. All existing semantic
grey content groups support disclosure and start open by default; several groups
may remain open together. Item, property and option counts do not decide whether
a group can collapse. Ordinary fields and choices do not gain extra wrappers.
The complete content header orders the title, existing help/count/actions, then
the disclosure glyph at its far right; actions must not follow the glyph.
This does not change the leading chevrons of ordinary navigation trees.
The existing optional `default_open` boolean remains valid only on an explicitly
collapsible authored group; an explicit `false` retains its initial-state meaning.
Later renders, locale changes and readonly changes do
not reset the user's disclosure choice. Content remains mounted; display state
is not another data field. Never hide an unresolved blocking decision by default.
Both additions are static authored form presentation; generated-origin A2UI
still rejects the complete `form` extension rather than silently dropping it.

`EditorField.choice_layout` is `column`, `row_wrap`, or `row_scroll`, only for
`radio`, `radio_custom`, and `multi_select`. Omission keeps the old layout.
`custom_focus: true` is only for `radio_custom` and focuses its custom input after
the user selects Other, not on mount, polling, locale switching or readonly.
`allow_clear: false` is only for `select` and suppresses new empty selections.
An existing missing value gets a disabled blank placeholder; a stale saved value
remains visible. Neither is normalized on load. Omitted/true retains the original
empty option and `undefined` edit. These field presentation extensions, like
`form`, explicitly reject in generated A2UI panels until separately supported.

## `fields`

`required: true` presents an expected input, including accessible naming and a
visible indicator. It does **not** add a browser submit constraint, rewrite an
empty value, or introduce a save/completion validator. Schema `required` checks
property presence; nonempty text and other content invariants belong to the
Bundle's existing scoped validation and methods. Panel Save and executor
publication retain their current different validation paths.

For a field shared by sections with different requirements, use the authored
alternative `required_in: [section_id]`. Each entry must be a distinct declared
`applies_to` section; it cannot coexist with `required`. Only those sections show
the requirement. The field keeps one canonical key and the same edit channel.
Generated A2UI currently rejects this authored extension explicitly; it does not
silently drop section-specific requirements.

Ordinary controls expose `aria-required`; radio choices expose it on the
`radiogroup`. Multi-value/token editors use a named group with a localized
required indication, not unsupported `aria-required` on `group` and not a
requirement on every draft token input. A matching single-field group title owns
the visible indicator when the field caption is visually hidden; otherwise a
small inline indicator remains beside the control. Conditional fields lose their
indicator when hidden. Optional notes must not declare either requirement form.

```yaml
fields:
  - key: priority          # record field key
    control: select        # one of CONTROL_KINDS
    label: 优先级
    applies_to: [functions]  # sections this field edits
    required: true
    wide: true             # optional full-width hint
    options:               # for select/radio/multi_select
      - { value: High, label: 高 }
```

### `control` (closed)

`text | textarea | number | select | radio | list | multi_select |
record_select | record_multi_select | key_value | toggle | artifact_ref |
rows | source_list | token_list | radio_custom | record_map |
source_reference_map | data_table | color`

The authoritative closed set is `CONTROL_KINDS` in
[the shared DSL contract](../packages/core/src/panel-dsl.ts). A control being
listed here does not make its parameters interchangeable with other controls;
use the corresponding field contract and validator when authoring a Bundle.

`list` edits a `string[]` as separate multiline entries. Editing or removing an
entry preserves all other entries, their whitespace, line breaks, duplicates and
order. Add creates one empty draft entry; newlines inside it remain part of that
entry. The same control applies to record fields, nested `item_fields` and
`schema_field`; it does not parse a whole list from lines or normalize saved
values. Read-only lists retain entry boundaries. `token_list` keeps its separate
token-entry behavior.

### Schema binding for `select` and `radio`

A `select` or `radio` field binds to a section record property declared in the
Bundle schema as `{"type": "enum", "values": [...]}` with a non-empty `values`
list. In generated A2UI, `options` must contain exactly those enum values, one
option per value, with display labels. There is no `enum` key on `type: "string"`:
declaring `{type: string, enum: [...]}` leaves a plain string property, and the
existing validators reject the mismatch instead of coercing it. Exact diagnostics:

- a generated `select`/`radio` field bound to a non-`enum` property, or an `enum`
  property with missing/empty `values` or mismatched options, fails with
  `auto panel: field "<key>" does not match schema`;
- keeping `options` on a control that does not consume them (e.g. `text`)
  fails manifest parsing with
  `field "<key>" control "text" does not consume options`.

Minimal matching pair (synthetic; the JSON is the record property's schema):

```yaml
fields:
  - key: status
    label: Status
    control: select
    applies_to: [devices]
    options:
      - {value: normal, label: Normal}
      - {value: anomaly, label: Anomaly}
```

```json
{"type": "enum", "values": ["normal", "anomaly"]}
```

### Field extensions for `record_form`

```yaml
fields:
  - key: detail
    control: textarea
    applies_to: [adaptations]
    visible_when: { field: decision, in: [adapt] }   # conditional visibility
  - key: standard_ref
    control: record_select
    applies_to: [adaptations]
    options_from_section: standards                  # options = section records
  - key: module_ref
    control: record_select
    applies_to: [adaptations]
    options_from_panel:                              # cross-panel option source
      panel_type: function_modules
      section_id: functions
  - key: steps
    control: rows                                    # typed sub-table
    applies_to: [adaptations]
    row_name: 步骤
    max_rows: 3                                      # default 50
    columns:
      - { key: title, control: text, label: 步骤 }
      - key: kind
        control: select
        label: 类型
        options: [{ value: dev, label: 开发 }]
      - { key: owner, control: ref, label: 负责标准, ref_sections: [standards] }
  - key: sources
    control: source_list                             # `kind:name` ref chips
    applies_to: [adaptations]
```

- `visible_when` hides the field unless another field of the same record
  currently holds a value in `in`; the gate re-evaluates on every edit.
  Authored fields may use `visible_when: {all: [{field: source_ref, in: ['']},
  {field: connection, in: [existing]}]}` for a nonempty, flat conjunction of
  these same conditions. Missing/null scalar values match `''`; arrays match
  if any string member matches. Every clause must match. Hidden values are
  retained unless the existing explicit `clear_when_hidden` contract applies;
  a change to any declared dependency then re-evaluates that contract. No
  recursive condition/expression language or executable predicates are allowed.
- `hide_when_empty: true` omits an optional, explicitly read-only collection's
  caption and reading surface when its value is missing, null, an empty array or
  an empty object. It supports `list`, `rows`, `token_list`, `source_list`,
  `record_map` and `source_reference_map`. Nonempty entries remain visible,
  including blank authored entries; malformed scalar values are not treated as
  an empty collection. It never clears saved content or hides an editable or
  required input. Empty form groups/rows follow the existing visibility rules.
- Authored `label_when: [{field: mode, in: [automatic], label: When it runs}]`
  selects display copy from sibling values, using the same matching rule as
  `visible_when`. The first matching entry wins; no match keeps `label` (or the
  field key). Dependencies must be declared on a shared section, or on the same
  child for `record_map.item_fields`. Labels support `$t:` translations and are
  used consistently for captions and accessible control names. This never
  changes bindings, values, requirements or save rules. Hide inapplicable fields
  with `visible_when`; do not erase data unless an existing, explicit clearing
  contract requires it. Generated Auto Panel editor fields do not yet accept
  `label_when` (like the existing authored visibility extension).
- `options_from_section` / `options_from_panel` resolve choice options from
  record ids (label = record title). Cross-panel refs resolve through the
  host-supplied `panelData` render option; an absent resolver yields no
  options and never copies data into this panel. Fields and row references
  may declare `options_from_panel: {panel_type: owner, section_id: items, optional: true}`
  when the owner only supplies optional choices. This permits an unmounted owner
  and leaves existing values intact. A mounted owner must supply the named
  section. Missing owners are errors by default. Related records and media
  always require their actual owners.
- Static `options[]` entries may carry `when: { field, in }` to offer the
  option only while another field of the record matches.
- `rows` edits an array of row objects cell-by-cell; column controls are
  `text | textarea | select | ref`. `ref` columns need `ref_sections`
  (this panel) or `options_from_panel` (cross-panel).
- `source_list` edits an array of `kind:name` reference strings and renders
  readable chips (`standard:*` → 标准参考, `upload|user|research|ai`
  suffixed); unknown kinds pass through.
- `token_list` edits free string lists with optional suggested `options`. `token_layout:
  cards` displays option descriptions and `custom_description` for custom entries.
  Authored fields may opt into `token_add_mode: menu`: a keyboard-accessible preset
  menu disables already selected values and opens a cancellable custom-entry card.
  In card layout, the add/custom card shares the existing card grid (two columns
  in a wide workspace, one in a narrow workspace). `token_add_description` supplies
  a content-owned subtitle. `token_custom_icon` and each option's `icon` can select
  the shared `message-square` or `plug` glyph; arbitrary markup and unknown glyphs
  are rejected. These attributes are only valid on `token_list`, never generated
  scalar fields. Omission preserves the original inline editor.
  Options may declare `menu_description` and `selected_description` for distinct
  unselected/selected menu copy, both falling back to `description`. Saved cards
  keep the original `description`; copy never changes stored values.
  Cancel/Escape discard only the unsaved input; Add/Enter split and deduplicate values
  into the same bound list. Selecting another record discards the local entry draft.
  Omission or `inline` preserves the existing preset select and always-visible input.
  This static extension grants no new write scope; generated panels reject it explicitly.

  ```yaml
  - key: delivery_methods
    control: token_list
    token_layout: cards
    token_add_mode: menu
    custom_description: Requires an external service
    options: [{value: internal, label: Internal, description: Built in}]
    applies_to: [records]
  ```

Semantics decisions:

- Resolved options are deduped by value; earlier sources win (static
  `options`, then `options_from_section`, then `options_from_panel`).
  Record ids are Kit-level global reference ids.
- Stored row/ref arrays are never destructively normalized: a
  non-conforming member disables the whole field's editing with a clear
  diagnostic while the raw value is preserved verbatim; explicit deletion
  (after fixing the data) is the only removal path.
- `rows` keys React nodes through a module-level identity map over row
  objects, so deleting a middle row never re-keys the surviving rows;
  edited rows are cloned, untouched rows keep identity.
- `multi_select`/`record_multi_select` round-trip as string arrays; a
  comma-separated string is an accepted input contract on read (split and
  trimmed), while writes always emit arrays.
- `record_form` carries a generic record lifecycle in editable mode:
  add/remove/reorder emit whole-section rewrites through the panel-update
  channel (map insertion order is the record order); read-only renders no
  lifecycle affordances.
- `visible_when` and option `when` gates must reference a declared field
  sharing at least one `applies_to` section (column option gates must
  reference a column of the same `rows` field).

## `ui` component tree

A node binds a component to sections and may nest children or named slots.

```yaml
ui:
  component: record_workspace
  id: functions-view
  sources: [functions]
  navigation_group_by: function_epic # optional declared grouping field
  children:
    - { component: record_inspector, id: details }
```

Record navigation and details use `record_workspace` and `record_inspector`.
The workspace owns selection, navigation controls and content scrolling. A flat
collection can use `navigation_layout: list`; the default is structure navigation.
Do not reconstruct this interaction from separate lists and forms.

The lower-level `panel_workspace` is a layout shell with `sidebar`/`main` slots,
for compositions that do not need record selection. Ordinary main content scrolls
inside the shell; a complete child workspace retains its own scrolling:

```yaml
ui:
  component: panel_workspace
  id: root
  slots:
    sidebar: { component: text_block, id: help, text: "Review the roles and their responsibilities." }
    main:    { component: record_form, id: form, source: roles }
```

### `guidance` — independent Panel action guidance

An authored UI node may provide optional nonempty `guidance` text, including an
existing `$t:guidance` locale token. Put it on the owning workspace (or the root
of a plain form composition), once per Panel. It tells users what to do after
opening the Panel; it is not `SKILL.md` capability copy, `bundleDescription`,
empty-state `description`, field help, execution status or an error.

The Panel shows an optional tip icon in its bottom-left corner, with or without
sidebar navigation. Hover, keyboard focus or click reveals the guidance;
Escape or leaving the tip closes it. It occupies no permanent content row and
does not edit data, invoke save or persist a preference. Only explicit guidance
creates the tip; descriptions are not a fallback. The Agent briefly guides the
user in the conversation when handing over the Panel, using the authored guidance
when available or its own task-specific understanding otherwise. The tip is a
reminder, never a required review step or an additional handoff gate.
Do not declare both properties with the same action message or duplicate a
parent's guidance on its nested child. Omission adds no help control; an explicit
blank or non-string guidance value fails the existing Panel validation.

Editable record headers use the shared pencil to focus the original title
input, with no second rename control or title `*`. Required aria semantics and
owning schema/save checks remain; ordinary required fields keep their marks.
Readonly/derived names and missing update callbacks do not gain a pencil or
write authority. Special workspace names use their existing metadata bindings.

### `sidebar_icon` — authored sidebar title icons

An authored workspace may set `sidebar_icon: users` beside its `title`.
It selects a decorative 16px Lucide icon in the owning sidebar header, not
an icon on each record, a button, or a business-data field. The visible title
and navigation accessibility label remain authoritative.

The finite vocabulary is `SIDEBAR_ICONS` / `SidebarIcon` in
[`panel-dsl.ts`](../packages/core/src/panel-dsl.ts); supported components are
derived from the catalog's `sidebarTitle` capability. They currently include
`question_workspace`, `question_rounds`, `record_workspace`, `record_board`,
`document_workspace`, `artifact_workspace`, `diagram_workspace`,
`canvas_workspace`, `preview_workspace`, and `navigation_workspace`.
Raw `panel_workspace` slots, forms and `question_list` have no owning sidebar
title and reject this field. Omission preserves the component's existing chrome.

Only a finite string is accepted: URLs, SVG/HTML, import paths, expressions,
objects, null and unknown names fail validation. Content cannot load code or
register icons. Generated A2UI panels reject the field even on an otherwise
allowed component; static authoring capability does not expand that subset.
The icon does not alter canonical data, selection, edits, execution or save.

### `preview_workspace` — reuse a selected artifact

The optional `live_preview.record: {records_path, current_path}` reads one own
record by its exact ID. `file_path`, `title_path` and `description_path` then
refer to fields within that record. IDs containing dots remain literal IDs.
Tokens, presets, restore paths and adjustments continue to read and update the
root state. A missing selection or artifact keeps the existing empty state;
it does not select another record, copy a file or run an Agent.

`live_preview.adjustments: inline` keeps the preview and tuning controls side
by side, with a compact preset selector in the controls. Narrow containers stack
them in the same scrollable view. Omission retains the existing preset sidebar
and optional tuning overlay. Both use the same draft, restore and save behavior.

### `artifact_workspace` — plans beside saved reports

An artifact workspace can declare optional `artifacts.fields` and
`artifacts.children.fields` to edit the parent plan and each child plan. These
reuse `EditorField` and the shared record form. Keys are local own properties of
the corresponding record, without `applies_to`; the owning schema validates
their types and controls. Each declared list includes its `title_field` as an
unconditional writable `text` field, rendered once in the shared title bar.
For example:

```yaml
artifacts:
  records_path: rounds
  title_field: topic
  file_field: conclusion_file
  artifact_kind: research_conclusion
  fields: [{key: topic, label: Research topic, control: text}]
  children:
    records_field: directions
    title_field: title
    file_field: findings_file
    artifact_kind: research_direction
    scoped_ids: true
    fields:
      - {key: title, label: Research direction, control: text}
      - {key: research_points, label: Questions and scope, control: list}
```

The plan is usable before its report exists. Once the report is available,
Details and Content Preview switch between the same record's form and retained
report reader. Editing keeps the plan visible when a report arrives. Writes
merge the selected record into the bound parent collection through the existing
Panel draft/update channel; global Save persists them. They do not rewrite
report files, source references, record order or execution state. Omitting these
field declarations preserves the existing read-only artifact workspace.

### `navigation_workspace` — creating connections

`navigation_map` binds independent node, edge and frame collections. Optional
`connection_policy.allow_self` and `allow_parallel` affect only new connections;
omitting either flag allows that case. Parallel connections have the same
ordered source and target identities, regardless of visual ports. A reverse
connection is distinct. Both endpoints must exist. Changing this declaration
never removes or rewrites existing connections, including invalid old records.
These flags do not express acyclicity, degree limits or arbitrary graph rules.

Optional `navigation_map.edges.new_label` supplies a new connection's initial
label. It accepts literal text or an existing `$t:key` reference, with only
`{source}` and `{target}` placeholders. Endpoint labels come from `nodes.label`,
falling back to record identities; substitution is single-pass plain text.
Resolved labels are validated in each loaded locale with its declared fallback.
Empty templates, unknown placeholders, malformed braces and wrong types fail.
Omission keeps the existing section creation defaults. The declaration never
renames saved edges or relabels them after an endpoint changes.

The workspace checks the same creation policy during preview and again when
creating a connection, using current edit permission and canonical endpoints.
See `ComponentNode.navigation_map` in [the Core contract](../packages/core/src/panel-dsl.ts)
and the source-derived component inspector for the complete field bindings.

### `component` (trusted, extensible library)

The authoritative vocabulary is [`PANEL_COMPONENT_CATALOG`](../packages/core/src/panel-component-catalog.ts).
`COMPONENT_KINDS`, workspace ownership, source bindings and the generated-panel
subset are derived from that one registry; this document is not a second
validation whitelist. Bundle data cannot register executable components.

The shared library includes basic layouts and controls, question workspaces,
record navigation/editing, diagrams, canvases, artifact readers and previews.
Full-height workspace components preserve scroll and navigation ownership:
`record_board`, `document_workspace`, `artifact_workspace`, `diagram_workspace`,
`canvas_workspace`, `preview_workspace` and `navigation_workspace` expose their
behavior through explicit data bindings rather than Kit names. These are reusable
capabilities, not a guarantee that every record schema fits every workspace.

`canvas_workspace` initially fits and centers restored content using the native
canvas viewport once loading and its container dimensions are ready. Later user
pan/zoom and ordinary resizing do not restart this initial fit. An empty board
retains its ordinary initial viewport when the user begins drawing. Viewport
changes are not serialized into the scene or treated as design edits.

### `canvas_workspace` topic hierarchy

An authored native canvas workspace may reuse `navigation_hierarchy` with
`root_source` and `child_source` both equal to its single `source`. The field
binds a declared editable `record_select` back to that source. Without this
optional binding, existing flat navigation remains supported. Hierarchy is
canonical topic organization, separate from the section's order and from native
scene geometry. No scene format, ID or file path changes when a board gains a
parent. The shared tree supplies selection, independent disclosure, sibling-only
reordering, and context actions for a new sibling or child (also Shift+F10).
The root collection-tail action remains top-level.

Creation follows the bound section's existing `add_mode`: `none` disables every
local creation entry without disabling editing. The Whiteboard declares
`default`; its `canvas_workspace` owns the one index-and-scene draft operation.
For same-source organization leaves, the first child is reached by right-click
or Shift+F10. Expanded existing child collections keep one trailing Add, while
the menu remains available. Already-present typed business child collections
retain their empty-state Add. These are the same operation and capability, not
separate creation policies.

New scenes use the existing pending-artifact and atomic Save/Cancel ports.
Deleting a parent with descendants asks once: cancel, delete only this record
and promote its direct children, or explicitly delete its subtree. Retained
scene bytes and unrelated records remain untouched. This is an independent-topic
navigation rule, not a replacement for domain-owned business deletion semantics.

### `record_board` — card navigation and overview

`record_board.board.detail_sources` can embed exactly one `record_workspace`
under the selected card. Each `{section, reference}` binding declares an unordered
direct record collection and a readonly `record_select` back to the board's
parent section. The child workspace sources must belong to those bindings.
Owner and child storage paths cannot alias or overlap. The renderer filters
children by the selected parent, binds new records to it, and merges hidden
sibling records back into canonical updates. It refuses sibling-id replacement,
reparenting and writes outside these collections. This is a view projection,
not a second stored copy; it does not support independently ordered child maps,
nested `fields_path` records or artifact staging in this first composition slice.
Ordinary `detail_sections` retain their existing same-record nested-form meaning.

`record_board` uses full-width cards and a workspace-covering overview. Optional
`board.group` binds a real grouping field. When omitted, the sidebar lists records
directly, cards have no artificial group heading, and the overview connects the
root directly to records. Do not bind long summaries merely to satisfy grouping;
this projection never adds a grouping field to canonical records.
For a grouped board, the sidebar selects one grouping and the content shows only
that grouping's cards. A child shortcut locates its card inside that selected
group; selecting a card in the overview selects its group first. The grouping
title appears once in the shared page header and divider, without a second
collapsible wrapper for the same scope. First-level records use the shared muted
content groups, with their reading and editing body on the base surface; changing
the navigation scope does not remove the form's first-level section hierarchy.
An ungrouped board keeps its records in one scope and uses record shortcuts
without inventing group entities. Navigation
does not start editing, discard drafts or move the host conversation. Scrolling
within the selected scope updates its current child cue. The
reading order honors the section's durable order; grouping preserves first-group
and within-group order without changing stored data. `board.overview: false`
omits the generated mind-map entry when it does not help the task.

A board requires both `label` and `description`, even when it renders a labeled
body. If you specify `body_fields`, include the field named by `description`
exactly once. For example, with `description: notes`, a valid ordering is
`body_fields: [condition, outcome, notes]` when all three are declared visible
text/textarea fields. The labeled body replaces only the unlabeled presentation. Editable cards expose those fields and the
optional group field directly in the shared Panel draft. Readonly cards retain labels
for required fields even when empty; optional empty values do not occupy reading space.
Header, group and detail
bindings cannot duplicate the body fields. Ordinary section creation/deletion and
reordering remain available when the existing section allows them; request-based
creation retains its host-owned workflow.
Explicit card move actions swap adjacent visible records within their current group in
the durable business order, leaving other groups and filtered-out records in place. The
first and last records in that group disable their respective move actions.
Description, body, title and badge edits use the Panel's existing Save/Cancel boundary;
cards do not add a second save mode. Rejected records remain inspectable without
granting edit access. Available move/delete actions remain visible on the right of
the card title. Optional `board.id_field` binds a declared visible,
readonly `text` field and displays its existing string before the card title and
at the top of cover details. Inline details retain the same card header. It does
not add an ID editor, generate a fallback ID or write state; omission retains the
existing title-only presentation. `board.detail_fields` restricts the parent fields
shown in the detail fold, and `details_title` localizes its heading. Optional nested
dimensions can be added or removed without replacing unrelated record fields.
`board.detail_fields_mode: fixed` instead shows every declared nested input and
removes dimension-level add/delete controls; collection item add/delete still
uses its usual editor. Fields remain schema-optional, including empty inputs.
Viewing does not insert missing strings/maps. Omitted/`on_demand` retains the
existing optional-dimension behavior. This option grants no new write authority.

`record_workspace.workspace_view: switch` puts the first child canvas over the
whole workspace. The edge action opens it, and the return action or a node's
details action returns to the selected record. It does not add form/canvas tabs
to the sidebar. Covered content stays mounted and inert to preserve selection,
drafts and the graph viewport without allowing hidden controls to receive input.

### `record_related_editor` — editing related records in place

`record_related_editor.record_table` is an authored-only table presentation of
the same child collection, not a conversion to a `rows` array. Its finite
`columns: [{fields: [field_key, ...], label?: string}]` groups existing field
editors into cells. Every non-hidden field declared for that child section must
appear exactly once; hidden/foreign/duplicate bindings and unknown column keys
are rejected. Column labels default to the first field's label and use the usual
locale resolution. A cell retains field visibility, help, requiredness, custom
conditions and existing edit/derived-field rules. Record creation still binds
the selected parent, deletion preserves the normal section cleanup rules, and
`inherit_from_graph` tables remain source-linked and read-only. The shared table
wrapper owns horizontal scrolling at narrow widths. This does not promote the
component or this declaration to generated A2UI.

An authored graph hierarchy with `max_parents: 1` may opt into
`parent_control: header`. The existing single-parent selector then sits beside
the selected record's form title, rather than above the whole inspector. It
still updates the same relation edge, rejects cycles, retains the source-record
navigation and shows the actual parent in read-only mode. Omission preserves
the prior inspector presentation; neither view creates an extra parent field.

### `related_record_workspace` — native candidates from another Bundle

An authored `record_workspace` may embed this view for its selected real parent:

```yaml
component: related_record_workspace
id: associated-materials
source: topics
related:
  panel_type: material_owner
  section_id: materials
  reference_field: topic_id
  media_field: media_file       # optional, read-only in this view
  editable_fields: [decision, observation, repair, notes]
```

The component ID must be unique within its source Panel; ambiguous IDs are
rejected. Editor callbacks also identify the exact source section and target
owner, so identical target declaration text never redirects an edit.

The target's `topic_id` must be an actual scalar `record_select` field with
`options_from_panel: {panel_type: source_owner, section_id: topics}`. Both sides
retain their own `records_path`, `fields_path`, map IDs and saved order. This
component uses the parent's navigation and content scroll; it does not create
another workspace, parent record, copied collection or derived report.

Candidate selection opens the existing native media preview without autoplay.
After a temporary read or playback failure, selecting that same candidate again
reloads only its media and preserves the owner form and pending field input.
Media references resolve only under the target owner's indexed artifacts, using
the existing versioned, bounded readers. Missing or unsupported media fails in
that preview; the record form and sibling candidates remain readable. No file
is inferred from remarks, receipts or HTML. `default_open: false` supports
on-demand read-only history; `editable_fields: []` grants no edits.

Only listed, editable target fields may receive direct field edits. Each edit
uses the **current complete target draft**, preserving the owner's conditional
clearing and derived-field rules. An edit that indirectly changes its parent
reference, record identity or media is rejected atomically. Creation, deletion,
reordering, artifact staging, source replacement and generated A2UI are excluded.
The original owner form remains authoritative; media need not be read-only in
that original form just because this associated view previews it read-only.

The trusted workspace adapter supplies loaded declarative owner definitions and
its existing draft store, field-editor flush/discard barrier and Save/Cancel.
Dirty and pending input belong to the target owner. Saves recheck each actual
owner's writable/running state immediately before its normal save; unrelated
owners do not block it. The existing whole-owner `before` conflict preserves
concurrent saved changes and the user's draft. A new HEAD or a new draft object
alone is not a reason to reject continuous input. Session, selection, definition
and actual relationship changes retire old editor callbacks. A standalone
renderer without the trusted owner port shows a local unavailable state.

### `record_media` — selected source and edit audition

An authored `record_workspace` can show media for its selected canonical record:

```yaml
component: record_media
id: source-audition
source: cuts
media:
  reference: take_id         # optional scalar cross-Panel record_select
  file: media_file           # text field on that target; local when reference omitted
  duration: duration_s       # optional recorded measurement on that same owner
  timing:                   # optional numeric fields on the selected source record
    in: in_s
    out: out_s
    rate: rate              # omission defaults to 1
    hold: hold_after_s      # omission defaults to 0
    sequence: mix_id        # optional scalar local record_select
```

`reference` uses the existing `options_from_panel` owner, section and complete
current draft, including its `records_path` and `fields_path`. The loader checks
that the file and optional duration fields exist on that owner. Without a
reference, `file` identifies a text field of the current record. Media resolves
only under the actual owner's indexed `artifacts/` using the existing confined,
versioned readers. No absolute path, URL, script or extra file permission is
declared. Selection alone never loads media or starts playback. An explicit
Review action loads one file; failure stays local, and retry preserves the form.

With `timing`, the view derives `(out − in) / rate + hold` and its position in
canonical saved order, filtered by the actual `sequence` value when present.
Invalid or unfinished numeric values leave the form editable and the timeline
unknown; they do not invent a duration. The edit audition plays the original
media at the declared speed over the range, then pauses at its endpoint for
the final hold. Pause, restart and navigation stop the old playback. This is a
browser audition of a draft, not a render, frame-count check, synchronized mix
or proof that a retained result matches the current edit. Show an actual rendered
result through its own media field. This view writes no state; edits, ordering,
Save and Cancel retain their existing owners. Contextual reorder swaps siblings
within their existing canonical order slots, preserving other parent groups.
`record_media` is authored-only and does not grant generated-A2UI capability.

### `diagram_workspace` — BPMN and node details

`diagram_workspace.diagram.detail_rows` groups declared read-only fields into
responsive fact cards. `chip_fields` selects string-list fields rendered as tags;
`detail_hint_fields` supplies the populated field labels for the details action.
`tags` maps declared enum fields to labels and finite semantic tones. These are
presentation declarations, not new edit rights or storage. Diagram details cover
only the content pane; the navigator remains available. Leaving an edited diagram
still requires successful serialization through the existing save barrier.

`diagram_workspace.diagram.label_source` can read a declared label from another
section bound to the same record collection. The optional `inspector` keeps a
context editor alongside the BPMN canvas: `process_sections` edit the selected
process; `nodes` binds `source`, `process_field`, `element_field`, `label_field`
and same-collection `sections`. Optional `related` groups use a process reference
and an optional `node_field`; `advanced: true` starts the group collapsed.
References must be declared `record_select` fields targeting the corresponding
collection. Clicking an element resolves its exact ID within the selected
process only; absent or duplicate bindings do not guess a record. Existing field
edit permissions and the atomic artifact save barrier remain authoritative.
This is contextual navigation, not automatic synchronization of BPMN structure
and business facts; authors must explain how structural changes are reconciled.

`inspector.presentation: document` opens the same process and node forms as one
continuous details page. Sidebar and diagram selections anchor that page; manual
scrolling updates the selected sidebar item. The Diagram action retains the
mounted canvas and its viewport. Node names, responsible lanes and outgoing
branches are read-only projections of that loaded BPMN model, not new editable
copies. One shared collapsible process group contains its overview and distinct
node record cards. Selecting a child reveals its process group without resetting
the mounted editors or their draft. Omission retains the existing side inspector.

Optional `inspector.migration: {message, action_label, prompt}` supplies a
Bundle-authored explanation and ordinary Agent request when a saved diagram has
no node supplements. The existing Details button asks for confirmation only
when clicked in that state; it sends the request only after confirmation.
Existing details open normally. There is no persistent migration button or
notice on the canvas; `action_label` remains accepted for definition compatibility.
This does not prevent browsing or saving, replace project
definitions, invent node assignments, or run a project migration. An Agent first
compares and updates only the authorized project Bundle files through ordinary
editing, then follows its current method to supplement the saved design. The
three text slots localize; process identities and file references do not.

For an exact component contract and on-demand local type declarations, use the
authoring inspector from the repository root:

```sh
node .agents/skills/design-bundle-creator/scripts/inspect-panel-component.mjs . navigation_workspace --type ComponentNode.navigation_map.edges
```

Use the [component extension contract](a2ui-component-catalog-contract.md) when
adding a component: catalog, validation, renderer, styles, edit boundaries,
tests and authoring guidance must agree. Trusted runtime additions are possible;
unknown component names in a manifest are rejected.

Acceptance of a component name alone does not establish rendering fidelity,
editable lifecycle support, or compatibility with every host; those require
the component's binding contract and actual runtime verification.

Predefined DSL and A2UI-derived panels share this library, but generated panels
may use only the subset with an implemented generation/edit-authority contract.
An authored workspace is not automatically promoted into that subset.
Supported generated results can be deterministically retained as DSL; unsupported
capabilities must fail explicitly, never disappear during conversion. This is
not an arbitrary bidirectional A2UI protocol converter.

### `question_list`, `question_workspace`, `question_rounds` — questions and answers

`question_list` is the standard controlled question interaction. Each source
record uses `prompt`, optional `note`, `kind` (`text | single | multiple`),
optional `choices[]` (`value`, `label`, `recommended`), `answer`, and optional
`detail`. Text answers render as one multiline input; an existing text-question
`detail` remains visible as read-only context rather than becoming a second
answer box. Single/multiple answers use accessible choice rows and may edit
`detail`. Existing read-only context and choice supplements use the same
localized label (without the optional-input suffix in reading mode). Cards
with a non-empty `answer` collapse to a readable result and can
be reopened for editing. The component writes only the fields exposed by that
interaction back to the owning record. It does not invent approval state, and an
empty answer remains unanswered even when `detail` contains context. Native
providers may explicitly extend answer-state semantics for attachments, and
may add rounds or rejection around this base contract without making those
extensions mandatory for other Kits.

Authored `question_list`, `question_rounds`, and `question_workspace` may declare
`card_groups` with a unique `id`, `title`, and ordered `question_ids`. Members
must be contiguous in the existing record order and, for round workspaces, stay
within one round. Invalid groups fall back to ordinary cards with a diagnostic;
grouping never reorders canonical records. Generated-origin Panels reject this
authored extension.

Each group may declare a `presentation` object containing only optional boolean
`always_expanded`, `show_detail`, and `show_attachments` properties. These select
shared component behavior, not Bundle-specific styling. `always_expanded` presents
the group as one compact form: single choices use the shared dropdown, multiple
choices wrap horizontally, and fields use two columns when space permits. Each
question keeps its label and answer without another card or disclosure. Each choice
question owns its optional multiline `detail`. Editing or clearing it updates only that question's record.
A free-text question edits only `answer`. Empty single
choices show “Not sure yet” without adding an Unanswered option or writing a
user decision. Ordinary groups retain their independent question disclosures.
Omission preserves the usual answer, detail and attachment behavior. Hiding a
control or closing the frame preserves canonical data and mounted drafts;
keeping an answer expanded does not grant editing permission.
Read-only, disabled, protected, historical and rejection guards still apply.

`question_workspace` composes the same question cards with the standard
`panel_workspace` navigation shell. It groups records by optional numeric
`round`, shows answer progress, and keeps only the selected group in the main
pane; records without a round form one current group. Its optional
`description` is rendered through the shared sticky workspace Tip Bar above
the main content, never squeezed into the navigation sidebar. `question_rounds` is the
backward-compatible alias for this workspace behavior. Optional
`multimodal_answer[]` entries use the Web App-compatible local reference shape
(`type`, `file_md5`, `filename`, `mime_type`, `size_bytes`, `artifact_file`).
The client keeps pending bytes in a reserved browser-only transport, strips it
before schema validation, and atomically saves only files still referenced by
canonical state. The transport is framework state, never a Bundle field.

With an authored `rounds_source` title and
`question_policy.numbered_rounds: false`, navigation shows that title alone,
without an inferred round number or “Base questions” caption. This supports
persistent topics using the existing grouping contract. Explicit numbered
interviews retain round captions; groups without an authored title retain their
existing fallback label. This affects presentation only, not stored round
values, ordering or `history_readonly` editing policy.

The section selected by `rounds_source` can bind an optional saved order with
`order: round_order`. Array entries are the original metadata map keys, such as
`["2", "0", "1"]`. Without an array, the existing chronological order remains;
real question groups omitted from a saved array remain reachable at its end.
The latest/current group, chronological captions and historical answer editing
still derive from the actual questions, independently of the display order.
Metadata without questions does not create a navigation item or a pending round.

An editable, visible `title` field in that section uses the shared title editor
and writes the original metadata field. Renaming a legacy group without metadata
creates only that group's title and empty description after the user edits it;
reading and ordering do not backfill metadata or alter a question's prompt.
Question workspaces may reuse `navigation_hierarchy` with both `root_source` and
`child_source` equal to `rounds_source`, and `field` bound to a declared string
`record_select` referencing that section. Unlike a record inspector's parent
editor, this reference may be read-only: it declares containment for the sidebar
without adding a parent-editing control. Parent selection shows only its own
questions; the separate arrow expands its children. Missing and cyclic references
retain readable groups and the existing local reference feedback, without changing
saved relationships. No hierarchy depth is imposed by the shared renderer.

Authored `question_workspace` / `question_rounds` nodes may explicitly set
`question_policy.allow_choice_actions: true`. Expanded editable dynamic single
cards offer “Switch to multiple choice”; multiple cards offer “Select all” /
“Deselect all”. Omission or `false` preserves the existing controls. The shared
runtime owns these actions and their localized styling, not Bundle CSS or an
author-supplied `renderActions` callback. Switching changes only `kind` to
`multiple`, preserving the exact answer bytes and keeping the editor open.
Select-all writes choice values in declared order through the existing
comma-separated `answer` contract; deselect-all writes an empty answer. Neither
action changes detail, attachments, identity, choices or round. Records declared
in `first_round_ids` are the fixed first-round configuration and do not receive
these actions; `protected_ids` still controls rejection only. Read-only,
disabled, rejected and read-only historical cards cannot invoke the actions.
Generated-origin/A2UI auto Panels reject this configuration, even when `false`;
their existing answer/detail-only write authority and protected `kind` remain
unchanged. Converting a generated view into an authored reusable panel does not
silently grant this capability: the author must opt in under the static contract.

### `panel_workspace` — shared navigation shell

`panel_workspace` is the reusable panel-internal left navigation + main content
layout. It standardizes containment, scroll ownership and narrow-panel fallback;
it does not define domain records or selection semantics. Use it rather than
copying a Kit-specific two-column shell.

The shared runtime `PanelWorkspaceNavigation` accepts optional per-item
`description`, `supporting`, and `statusLabel` display slots alongside the
label/current row. These are supplied display text, not canonical fields or
new DSL expressions. Omitted slots render no empty rows. The `meta` fallback
remains supported. A marker requires both explicit `statusIndicator: true`
and an existing `status`; a label-only item never gains an inferred status dot.
Flat record navigation, question rounds, and future workspace consumers share
the same base navigation typography, spacing and selected appearance. Bundle
CSS is not required. Hierarchical trees retain their separate structure.
Question progress excludes rejected items from answered/completion checks,
while retaining all group records in the displayed total and preserving fixed
question grouping, stable IDs, selection and canonical answers. The original
Web App question panel used body round sections, not this sidebar; the shared
sidebar is an enhanced structure using the original public navigation style,
not a claim of one-to-one restoration of a nonexistent original sidebar.

### `doc_lifecycle_studio`, `rowview_workbench` — structured workbenches

`doc_lifecycle_studio` binds `objects`/`axes`/`actions` sections (validation
fails loud when one is missing) and renders the fact table (actions × state
axes, per-cell effects) plus process/derivation/ledger projections derived at
render time; unavailable views render disabled with a reason, never hidden.
`rowview_workbench` renders the residue envelope (below) and requires a
`source` declaring the add section it owns — the details-envelope schema
check and the renderer are both scoped to that section; a workbench without
`source` is rejected at compile time.

### `bpmn_canvas` — editing saved steps

In editable mode `bpmn_canvas` edits bidirectionally: each process record's
`name` and `steps` array (step name, `kind` task/gateway/event, order, add,
remove) round-trip through the panel Save like any field edit.

### `execution_log` — embedded Host logs (authored Panels)

`execution_log` embeds the shared rolling Host log in an authored layout. It is
read-only runtime observation: it does not create executions, edit Design Files,
or grant access to arbitrary transcripts. Discover it with
`design_list_panel_components` before authoring. Generated Panels cannot add it.

```yaml
ui:
  component: stack
  id: research-layout
  children:
    - component: execution_log
      id: producer-progress
      title: Execution progress
      log: {scope: producer, max_entries: 200}
    - component: execution_log
      id: selected-artifact-progress
      title: Artifact progress
      log:
        scope: artifact
        artifact_id_path: selected_artifact_id
        artifact_kind: research_direction
        artifact_file_path: selected_artifact_file
        max_entries: 200
```

`scope: producer` resolves the current Bundle's root native Producer.
`scope: artifact` requires exactly one `artifact_id` (literal) or
`artifact_id_path` (safe dotted path in this Panel's canonical data). Optional
`artifact_kind` and `artifact_file_path` disambiguate the Host's existing
association; these are selectors, not authorization. Canonical paths are read
only, and this component does not infer a selected record from a neighboring
workspace. Do not persist a transient selection merely to connect logs.

Only observations belonging to the owning Bundle are eligible. Native run ids,
invocation ids, transcript paths and credentials cannot be authored in `log`.
The Host still verifies every read. Main-mode artifact logs require an explicit
Host focus association; a main conversation must never substitute for an
unavailable Producer or artifact log. Missing associations/read capability show
an unavailable message. Support for exact artifact targets depends on the Host
adapter; a rendered log alone does not prove a native execution succeeded.

`max_entries` is an integer from 1 to 1000 (default 200). The log follows new rows
while the reader remains at the bottom, preserves manual scrolling, expands on
active execution and folds when it finishes. A run/target change clears old rows
and ignores late responses from the previous target. Temporary read failures
retain the last readable rows and active logs retry through the shared polling
scheduler. All these surfaces use the same `ExecutionRollingLog` client component.
This explicitly authored log retains history. Automatically supplied node progress
uses the same reader only while queued or running and unmounts on completion,
failure or cancellation; it does not add a permanent history surface to the node.

### `tabs` — mounted views with stable identities

Use `tabs` to switch between declared child views, not to split canonical data
into copies. Its inputs are `id`, optional `title` (the tablist accessible name),
and `children`. Each child needs a non-empty `id`, unique among its siblings;
its optional `title` is the tab label, falling back to its ID. IDs are data
identities, not translated labels. Nested groups may reuse IDs because their
DOM relationships are independently scoped. Empty children render no tabs.

Selection is local presentation state. The first child is initially active;
changing labels or child order preserves selection by ID. Removing the active
child selects the first remaining child; re-adding it does not steal selection.
Inactive children stay mounted but are hidden, preserving their local drafts.
Do not use this component when inactive content must be unloaded or its readers
must stop: it does not promise lazy loading or cancellation. Hidden controls
are not reachable through ordinary keyboard focus.

Click/focus selects a tab. ArrowLeft/ArrowRight wrap between tabs; Home/End
select the first/last. The active tab is the one tablist entry in the Tab order;
each panel is linked through reciprocal `aria-controls`/`aria-labelledby`.
Tab selection emits no canonical edit. Child editors retain their existing
schema, save and read-only authority; a hidden editor is not an authorization
boundary. The host still owns atomic persistence and unsaved-change handling.

This non-Web equipment note example composes existing components only:

```yaml
version: 1
panel_kind: evidence_workbook
sections:
  - {id: equipment, title: Equipment notes, add_mode: none}
fields:
  - {key: title, label: Equipment, control: text, applies_to: [equipment]}
  - {key: note, label: Inspection note, control: textarea, applies_to: [equipment]}
ui:
  component: tabs
  id: equipment-views
  title: Equipment views
  children:
    - {component: text_block, id: guidance, title: Guidance, text: Record observations without inventing inspection results.}
    - {component: record_form, id: notes, title: Notes, source: equipment}
```

This notes-only example explicitly sets `add_mode: none`; adding or removing
equipment records is not authorized by its editors. It expects a declared
`equipment` map of records containing string `title` and
`note` fields, e.g. `{equipment: {pump_a: {title: 'Synthetic pump', note: ''}}}`.
It is a composition example, not a complete Kit or verified inspection fact.
The executable example test validates the actual YAML, schema-bound generated
adapter, retention and editor permissions; installed-host save/reopen remains
a separate verification layer. For localization, put display strings in Bundle
locale resources and replace titles/labels/text with `$t:` tokens; do not
translate `equipment`, `pump_a`, child IDs or stored observations.

The trusted catalog registers `tabs` for the supported generated subset. A2UI
conversion must still validate the complete child tree and edit bindings; tabs
cannot authorize an unsupported child, action or wider write scope. Generated
and retained DSL use the same renderer. Unknown components or incompatible
retained definitions must fail explicitly, not silently drop a tab.

Styles use the dedicated `.dsh-component-tabs` namespace so public `renderNode`
mounting does not collide with host navigation. Hosts must load shared Panel
styles; the component does not inject CSS. Test keyboard/hidden behavior and
narrow-container overflow in a real browser in addition to structural checks.

## Reading nested saved facts

`structured_data` reads its existing `source` path. Optional `read_fields`
declares display labels and reading order without adding fields to Design JSON:

```yaml
component: structured_data
id: shared-reading
source: common_spec
read_fields:
  - {key: layout, label: '$t:layout'}
  - key: navigation
    label: $t:navigation
    item_label_field: label
    fields:
      - {key: target_page_id, label: '$t:targetPage', options_from_section: pages}
      - {key: icon_ref, label: '$t:iconReference', collapsed: true}
  - {key: source, label: '$t:source', collapsed: true}
```

Each declaration has a direct own-property `key` and nonempty `label`.
`fields` describes a nested object, or each object in an array;
`item_label_field` uses an existing scalar property as an array item's heading.
That property is not repeated as a separate row when its value is shown in the
heading. Missing, empty or non-scalar headings leave the original property
readable. String arrays remain ordinary text lists. `collapsed: true` folds
low-frequency details, including scalar references; declared content otherwise
opens directly. Labels use the existing `$t:` resources recursively; property
keys, source paths, reference IDs and saved values never translate.

`options_from_section` names an existing declared section. Its current record
label is shown beside the original ID; unresolved references keep their ID.
This is the existing section/record-label lookup, not an external lookup or
permission grant. Declared keys appear first in authored order, followed by
undeclared keys in their saved order with their original names. Declarations
never remove unknown properties, rewrite values, create missing content, or
make this reading view editable. Without `read_fields`, existing generic
reading remains unchanged. The same bounded traversal (eight levels and 100
entries per level, with visible overflow feedback) applies. Declarations are
limited to eight levels and 100 entries per level; duplicate keys, unsafe
property names, unknown section references and invalid option types fail
manifest validation.

## Validation rules (fail loud)

`parsePanelManifest` / `validatePanelManifest` reject a manifest when:

- `version` is not `1`, or `panel_kind`/`control`/`component` is not in the
  closed sets;
- `sections`/`fields` are not lists, a field lacks a string key, or field
  keys duplicate;
- a `field.applies_to` references an undeclared section or is not a string
  list;
- a `ui` node's `source`/`sources` references an undeclared section;
- an `options[]` entry lacks string `value`/`label`, duplicates a value, or
  carries a malformed `when` (gate field must be declared and share an
  `applies_to` section; `in` must be a non-empty string list);
- `options_from_section` references an undeclared section, or
  `options_from_panel` lacks a non-empty `panel_type`/`section_id`;
- `visible_when` is malformed or its field is undeclared / shares no
  section with the gated field, or `in` is not a non-empty string list;
- a `rows` field lacks `columns` or `columns` is not a list, duplicates a
  column key, uses a column control outside the closed set, declares a
  `ref` column without exactly one of `ref_sections`/`options_from_panel`,
  references an undeclared section in `ref_sections`, carries malformed
  column options (a column option `when` must reference a column of the
  same `rows` field), or sets a non-positive `max_rows`;
- the YAML does not parse. The validator itself never throws on malformed
  shapes — every malformation surfaces as an error string.

The interpreter uses an exhaustive trusted renderer registry. Unknown components
are rejected, not silently replaced by a labelled placeholder. This structural
contract does not establish installed-host, artifact, save/reopen, language or
browser fidelity; those require the corresponding runtime acceptance tests.

## Data binding model

The interpreter projects Design Files by logical section: its record map is
read from `section.records_path ?? section.id`. With default paths, a component
with `source: functions` renders `data.functions`, and field values read
`record[field.key]`. A declared `fields_path` routes those fields into the
record's nested object instead. Cross-panel references
(`record_select` / `options_from_panel`) resolve against the owning skill's
Design Files by stable record id — references are never copied.

## Residue envelope (rowview_workbench)

The panel working copy's top level may carry the frozen A11 envelope, recognized by shape
only:

- `sync.refs[]` — read-only aggregation references
  (`{concern, record_ref, projection?}`). The renderer groups them by concern;
  a ref whose projection carries no title/summary/status degrades to a warning
  row showing the raw `record_ref` (never silently dropped).
- `add` / `add_order` — the exclusive editable region: sections of evidence
  records (`{id, title, summary?, details}`); manifest fields declared for the
  section edit `record.details`; add/remove/update emit panel-level
  `{add, add_order}` updates through the host merge.
- `module` / `residue_shape` — render-time metadata chips.

## Presentation contract

Dispatch between bespoke and declarative rendering is decided by the bundle's
`skill.yaml`, never by the skill name:

```yaml
presentation:
  mode: native
  renderer: io.deepseek.design.web-app.research/v1
```

The client reads the metadata from the projected `skillManifest`; `native`
resolves the matching compiled renderer from the lifecycle-owned client
registry, while `declarative` renders through this DSL. An unavailable native
renderer displays an explicit error and never falls back to the DSL, because
the declarative editor may not preserve the provider contribution's state semantics.
`none` creates no panel tab. A Bundle author may omit `presentation` from
`skill.yaml`; the Kit loader normalizes that omission to `{ mode: none }`
before publishing metadata. The client also treats an absent presentation as
no panel. A present declaration with an unrecognized mode is invalid and must
not silently select another rendering mode.

### Board user requests

Authored `record_board.board.request_create` declares `fields` (nonempty unique
editable text/textarea/choice field keys in the board's source), `prompt`, and
`submit_label` (localized display text). The Add action opens a local dialog and
sends the user-confirmed values through the current host's existing message
adapter. It never inserts a provisional canonical record. Required fields and
choices are checked before sending; a rejected send retains the dialog and values.
The action is unavailable in read-only mode or without a host message adapter.
Generated panels do not receive this adapter. Boards without this declaration
retain the existing declared direct-record creation behavior.

`navigation_map.nodes.caption_fields` optionally lists visible text, select or list fields from the node section for the native-style map card subtitle. Select values use declared labels; lists show their count and field label. This projection grants no edit authority. Artifact navigation retains the flat page list, preview toolbar, map cover and transient visual-geometry diagnostics; it does not substitute a generic record form for the live preview.

`board.detail_presentation: cover` promotes the selected record’s explicitly scoped `detail_sources` workspace into a full workspace cover. The board stays mounted to retain selection, scroll and local drafts; closing the cover restores it. The optional declaration changes presentation only: all child edits retain the same scoped merge and owning-record checks. Omitted/`inline` preserves ordinary card details.

### 可编辑数据表（Data Table）

`control: data_table` 用于字段由用户或 Agent 定义的样例数据。将它声明在记录字段中，
通过现有 `record_inspector` / `record_form` 编辑；也可以在 `record_workspace` 中用
`{component: data_table, source: datasets, table: {field: table}}` 呈现同一字段。
组件从保存的数据读取列定义，不接受 `rows` 的静态 `columns`、选项或脚本。
它属于预定义 DSL 目录，尚未纳入生成式 A2UI 白名单。

```yaml
fields:
  - key: table
    label: 字段与样例数据
    control: data_table
    applies_to: [datasets]
```

该字段对应 schema 中的闭合对象 `{columns, rows}`，两项均 required。
`columns` 是对象数组，每列必需 `id: string`、`name: string`、
`type: enum[text, number, boolean, date, select]`，并声明可选
`role: enum[dimension, value, attribute]`、`unit: string`、`description: string`
和 `options: array<string>`。列仅将 id/name/type 声明为必需。Bundle 可以声明自己的可选列元数据；编辑器原样保留，
不推断业务引用。`rows` 是 `map<map<string>>`：稳定行 key → 稳定列 id → 值。
列标题与排列不改变身份；删列同时删除该列单元格。

数据例：

```json
{
  "columns": [
    {"id":"material","name":"物料","type":"text","role":"dimension"},
    {"id":"quantity","name":"用量","type":"number","role":"value","unit":"kg"}
  ],
  "rows": {"sample_1":{"material":"钢材","quantity":"2.5"}}
}
```

单元格保留文本编码，由列类型解释并校验，禁止执行表达式。number 必须是有限数值文本，
boolean 仅 `"true"` / `"false"`，date 使用有效 `YYYY-MM-DD`，select 使用非空且不重复的
`options`。空字符串或省略的值表示未知，不能当零或 false；不存在的列、重复列 id、
非法行 id 或多余表级字段均拒绝。列/行 id 使用英文字母开头的字母、数字、下划线或短横线，
最多 64 字符并排除原型键。样例上限为 64 列、500 行，每格 10000 字符。

在现有 `validation.yaml` 中声明结构/类型约束，供 Agent 校验和 Panel 保存共用：

```yaml
- id: typed_tables
  scope: [state, completion]
  code: input.invalid_table
  check:
    for_each_in_map: datasets
    data_table: table
```

未开始的可选字段可省略；这条规则不增加完成度门槛。声明是否必需仍由 schema 与已有
完成度规则负责。检查失败不自动转换或丢弃数据。输入错误可在草稿中显示，保存前须修正。

面板支持字段名称/类型/用途/单位/说明、单选项、列移位、列与行增删、Tab/Enter 导航和
从现有单元格粘贴制表符分隔的数据。粘贴越界或类型错误整批拒绝，不截断；不会自动把
表头当字段导入。两维加一个值列可切换矩阵，仍使用同一组行，重复坐标显示冲突而不聚合。
组件没有上传入口；外部文件由宿主 Agent 接收，面板编辑其解析结果与样例。
