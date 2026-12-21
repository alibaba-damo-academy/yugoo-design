---
name: design_style
description: |-
  Deprecated: retained for existing projects and custom Kits. New Web App designs use Page Design for visual exploration and complete page prototypes.
  - **Capability**: visual direction for a web/mobile product — palette, typography, component language, and one representative UI preview.
  - **Resolves**: S/T gaps in visual hierarchy, component language, and reviewable interface direction; visible feedback may also add U evidence.
  - **Candidate when**: the user explicitly asks for visual direction, one representative screen is the smallest useful way to settle a material product decision, or the user has explicitly requested high-fidelity pages and the project has no visual baseline.
  - **Do not infer**: website, page, or app alone does not make visual work mandatory; an explicit high-fidelity Page request is an output dependency rather than keyword inference.
  - **Output**: `design_style` panel, generated `DESIGN.md`, generated `tokens.css`, and one representative HTML preview.
---

# Visual Style

Deprecated for new Web App designs. Page Design now owns visual exploration,
shared tokens and the real sample that becomes part of the complete prototype.
This Bundle remains available for projects and custom Kits that already use it;
their saved definitions and visual decisions are not replaced automatically.

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

Create a product-specific visual system and show it on one representative
screen. This is a design artifact; it is not a substitute for implementing every function.

This Bundle is the project's live visual-language control center, not a
one-time upstream stage. Every invocation is a focused revision of the same
persisted facet. Preserve settled decisions and update only the visual
language the user changed or a concrete Page Design gap requires. It owns
presentation grammar: semantic hierarchy roles, typography and token scales,
shell treatment, reusable component patterns and states, the selected icon
library and semantic icon mapping, and the exact brand assets. It does not
decide which product Pages exist or which business content belongs on them.

For an existing project whose retained Page definition explicitly consumes this
Bundle, maintain its visual baseline and ordinary artifacts in place. New Page
definitions own their visual configuration and need no preliminary Style call.
Do not replace a user's existing visual decisions or claim approval without evidence.



## Ownership and tools

`design_style/design_style.json` is the only canonical state. The Producer first
uses the project-scoped `list` and `read` tools to inspect that state, its owned
artifacts, and relevant upstream evidence. It uses `write` or `edit` to maintain
the complete state and representative self-contained HTML preview in its owned
working copy. Before publication it calls the bundled `design-style.mjs`
file-mode operations. The script processes project files directly and either
validates the preview or generates:

- `design_style/DESIGN.md` — semantic handoff for people and coding agents;
- `design_style/tokens.css` — executable `--ds-*` token projection.

Both projections are generated files. Users edit the structured design controls
(colors, typography, density, components, intent); the Producer reruns the
Bundle script and the Host writes both outputs directly. Never create a competing token
source. Once a preview exists, the terminal publication keeps the complete state
and existing or repaired HTML together in the Producer working copy. The
pre-preview plan remains an ordinary visible filesystem state, not a commit.
The Producer completes the visual work itself. Use `read_skill_resource` for
this Bundle's reference files.

## Existing design

The saved state is authoritative. On later requests, read the current state and
owned preview/projections before editing, then decide whether the request needs
a targeted edit or a genuinely necessary regeneration. Preserve explicit brand
constraints, unaffected valid decisions, direct artifact references, and
unchanged preview content. Change only the requested tokens, rationale,
preview, or assets. Regenerate the complete preview only when the requested
change invalidates its overall hierarchy or visual language. The working copy must
retain the complete state and owned artifact set even when `edit` changes only
one local region.

When `page_design` exists, inspect it as current usage evidence so the visual
system covers real interface needs without copying its Page map. A concrete
gap handed back by the main Agent is a focused Style revision: define or refine
only the missing hierarchy role, component pattern, state, icon mapping, or
brand asset. Never take ownership of Page HTML and never launch Page Design
from this Producer. The main Agent may let the user review the Style revision
and then invoke a fresh Page Design Producer for affected Pages.

For a legacy project whose preview record still contains inline `html`, treat
those bytes as migration input only. If its referenced preview file is missing,
write the inline bytes to the stable `design_style/preview_<name>.html` path;
then remove the inline field before validation. Never publish both forms.

The persisted visual result is the current design, not a draft awaiting promotion.
User approval alone does not require a confirmation-only rewrite. Revise the
design when actual changes are requested; validity does not imply user approval.
When revising legacy state, remove the obsolete `config.is_confirmed` marker
while preserving the design and unrelated fields. Do not rerun only to remove it.

## Grounding

Use supplied `<design_context>` before inventing content. Relevant evidence
includes answered structured questions, function modules, key business/user flows,
research conclusions, roles, constraints, and confirmed visual decisions. Read
the relevant source record when omitted detail could change the representative screen.
A stated brand preference, an observed device constraint and a reference
product answer different questions. Use the user's actual task to choose what
must stand out. For example, a request to check a specific job between visits
on a phone supports putting that job's status and next action together. The
palette can remain a proposal until the user gives direction. A seed or a
competitor screenshot alone establishes neither user preference nor frequency
of use.

### Mandatory cross-design alignment check

Treat active function modules and confirmed flows as product constraints. Preserve the
relevant actor, action, state, decision, and outcome. If artifacts conflict,
surface the concrete conflict; do not hide it behind attractive UI. A preview
must contain recognizable product language and behavior, but need not cover all
modules. This is grounding, not coverage. Never invent a generic dashboard, landing page, or content hierarchy that contradicts the existing design.
Do not default to a dashboard.

## Progressive visual knowledge

Read [reference/artifact-contract.md](reference/artifact-contract.md) before maintaining state, projections or preview HTML. It is the shared output and script contract.

The shared output/CLI contract lives in the reference above; forward-design
choices remain here. Load visual domain knowledge progressively:

| Resource | Load rule |
| --- | --- |
| `reference/aesthetic_index.yaml` | Consult after forming the physical scenario when a seed would help; category matches are product-fit cues, not required choices. |
| `reference/aesthetics/<id>/DESIGN.md` | Read relevant seeds as needed for their semantic and token principles; adapt only what fits the product. |
| `reference/aesthetics/<id>/tokens.css` | Deterministic compiled sibling. Usually do not read; inspect only to diagnose CSS reproduction. |
| `reference/quality_rubric.md` | Read once before materializing a new preview or making a substantial redesign. |
| `reference/post_check.md` | Read after the preview exists, immediately before rendered review. |
| `reference/motion.md` | Read when sustained motion or choreography supports the task, including directions near the high end of the motion dial. |
| `assets/icons/_index.md` | Read only when the preview needs bundled icons. |

Seeds are optional starting points. Compare or adapt relevant principles when
useful, then resolve them into one coherent product-specific visual system.
A bespoke direction may follow the actual scenario and task without an explicit
brand reference; preserve supplied brand constraints and settled user decisions.

## Execution

### 1. Reason before selecting an aesthetic

Privately frame the physical scenario using the available evidence about who
uses the product, where and when, form factor, session length and attention.
If the setting or frequency is unknown, treat it as provisional and avoid
letting it override an explicit device or accessibility constraint. This
is a reasoning input, not an aesthetic property: do **not** put it in a seed,
`DESIGN.md`, `tokens.css`, or canonical state unless the scenario itself is a
confirmed product requirement worth recording elsewhere.

Then identify the category's reflexive generic answer and reject it when it
does not fit. Set design variance, motion intensity, and visual density from
`0..10` with a short product-specific reason. Use the compact index and relevant
seed guidance when useful, or develop a direction from the product's needs.
Choose one coherent visual direction and the single screen where the product's
distinctive interaction is clearest.

### 2. Build and save the complete anchor

Build the complete anchor using the installed schema and [shared artifact contract](reference/artifact-contract.md), then generate its projections and author the preview through that contract.

Use `config.notes` for material visual choices, tradeoffs or unresolved points
the user needs to judge. Record each explanation once. The representative screen
shows the hierarchy and interaction; a paragraph claiming that it “proves” the
design is not a required output. Preserve an existing `preview_page.rationale`
when the request does not change it; it remains optional context in the saved
state and generated `DESIGN.md`, outside the ordinary preview header.

### 3. Materialize the preview

Read `reference/quality_rubric.md`, then prepare one compact, complete responsive
HTML5 document at `design_style/preview_<name>.html`. Keep its source concise
and complete for the screen's real content, responsive layout and interactions;
there is no fixed Bundle byte target. It must prove the product's distinctive hierarchy and primary
interaction in one representative viewport; compact does not mean a generic
sidebar, toolbar, stock table, or empty shell. Do not block the first useful
preview on image search, image generation, animation polish, secondary
sections, or exhaustive copy.

Apply the shared contract's [viewport and scrolling guidance](reference/artifact-contract.md#preview-file):
default to a compact screen suited to the target device; use a long page when
the actual task calls for it. Establish the shared shell and scrolling behavior
for Page Design to reuse.

Keep the complete canonical state, referenced HTML path, and complete HTML
together in the current working copy. Publication atomically settles the state,
preview, `DESIGN.md`, and `tokens.css`; do not side-write a competing artifact
outside the project-scoped tools. When a later review finds a material defect,
use `edit` for the affected state or HTML region and preserve all unrelated
content. For a state-only repair, read and retain the existing complete HTML
unchanged.

- Follow the stylesheet, token and local-dependency requirements in the shared artifact contract.
- Use complete safe local inline SVGs with one coherent icon grammar. Reuse
  suitable bundled `assets/icons/` SVGs after reading `assets/icons/_index.md`,
  and add matching SVGs when the product needs them. Record their exact markup
  and semantic mapping in canonical config. Never use emoji, bitmap images, icon
  fonts, or remote icon libraries as interface icons.
- Use vanilla JS only when interaction demonstrates a material design decision;
  keep it small and inline: no large datasets, SVG path libraries, or duplicated
  markup.
- Add images only when they are real decision inputs. Persist exact local paths
  and meaningful alt text in `config.images`; a deliberate CSS/SVG placeholder
  is better than a broken or irrelevant image.
Use only the documented `--ds-*` names emitted by the deterministic token
projection; never infer additional aliases from state field names. If the
compact page already passes the post-check, stop without optional changes.
The foreground Producer authors and repairs this compact visual system directly.
Use only the always-emitted token catalog; validator feedback never justifies
switching to another guessed naming convention.

### 4. Render, validate, repair, and close

Follow [the preview review](reference/post_check.md) with the Host capabilities
available. Inspect the rendered working-copy preview at the intended viewport,
then at a materially different supported width. Follow the focal task from
its entry to its visible result when the preview implements an interaction.
Report the viewport, the hierarchy or behavior actually seen, and any repair
you rechecked. An image permits visual inspection of the state it shows. If
only HTML can be read, check the token link, content and responsive rules and
report which visual or interaction checks remain unverified.

Before preview authoring, write the valid canonical visual-system JSON whose
preview identity is present but whose `html_file` remains null, then generate
both projections through the file-mode operations above. File polling
immediately shows the selected direction and tokens; continue in the same
foreground Producer to author and inspect the preview. Once the complete HTML
exists in the WorkingCopy, write its direct reference into that same pending
state before the landed-file preview check. Publish only after validation. Do not call
`design_publish` for this intermediate filesystem state.
Run the shared contract’s landed-file token and preview checks and repair their diagnostics. Then use `design_publish({action:"complete"})` to validate and publish the complete artifact set. Return a short summary of persisted output and material fixes.

Treat `DESIGN.md`, `tokens.css`, and preview HTML refs in canonical config as
the complete Design Style artifact set. When the design changes, explicitly
remove obsolete preview files from the WorkingCopy before the same publication;
do not keep obsolete previews for compatibility.

## Failure discipline

- A validator diagnostic names the repair target; fix it instead of guessing a
  second contract or restarting valid work.
- Validation and completion feedback stays with the Producer. Preserve
  valid decisions; never turn an artifact defect into a complete restart.
- Image failure keeps a deliberate placeholder; it does not restart design.
- Do not reread resources or loop review without new evidence.

## Close-out and U/S/T

Close only after state, both generated projections, and a usable representative
preview exist. A coherent system and preview normally add S/T evidence. Add U
only when visible feedback actually settles scope or intent; never award a
fixed increment merely because this skill ran.
After the state, projections, and preview are persisted, report the evidence they add to U/S/T and any material uncertainty that remains.

## Attribution

Sources are recorded in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
That file is attribution, not runtime guidance.
