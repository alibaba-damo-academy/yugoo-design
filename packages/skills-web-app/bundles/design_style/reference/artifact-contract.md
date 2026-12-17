# Design Style output contract

## Record IDs

This Bundle defines a visual configuration, not a numbered record inventory. Preserve semantic token, component-pattern, icon, asset and preview names and their existing references; do not replace them with business record numbers.

Shared by forward design and source reconstruction. The installed schema and validation define the state. This document defines artifact representation and file operations, not how to choose a new visual direction.

## Visual authority

`config.hierarchy` names reusable visual roles, not business priorities.
`config.component_patterns` records reusable anatomy, variants, and states;
it is a design contract, not a runtime component library or HTML template.
`config.iconography` records the chosen library and one coherent size/stroke
grammar, while `config.icons` maps stable semantic IDs to exact SVG markup.
When the SVG comes from this Bundle, retain its optional Bundle-relative
`asset` provenance such as `assets/icons/search.svg`; the JSON remains the
exact handoff authority and Page workers inline those bytes into standalone
artifacts. Neither SVG markup nor the library choice is emitted into CSS.
The JSON and generated `DESIGN.md` retain those decisions. `tokens.css` carries
only directly consumable values such as color, type, spacing, radius, icon
size, and stroke width; it never embeds SVG source or the icon-library choice.
If no brand mark is accepted, use the brand name as a text wordmark rather
than inventing a Page-local mark.

The local SVG catalog is a reusable starting point, not a closed inventory.
Preserve supplied assets and the recorded icon grammar; add complete safe local
SVGs when the product needs them, with consistent size/stroke rules and exact
markup in `config.icons`. Keep Bundle-relative `asset` provenance only when
the SVG actually comes from that Bundle resource.

In reconstruction, take shell, hierarchy, colors, type and component states
from the supplied screens, assets, styles or observed interactions. A single
screenshot shows a particular viewport and state. Inspect additional evidence
before treating mobile reflow, motion or other states as observed. Retain
material source limits in existing notes or the handoff. Review the resulting
artifact through the [preview review](post_check.md).

## State and projections

Use the following shape. Required groups for a completed proposal are marked
`REQUIRED`; optional fields are included only when they carry a real decision.
Example values and the listed aesthetic vocabulary illustrate representation;
they are not defaults or source facts. During restoration use the actual source
values and vocabulary, not this example's font sizes, icon library or layout.

```json
{
  "skill_name": "design_style",
  "epoch": 0,
  "config": {
    "theme": "REQUIRED: one-line direction label",
    "layout": {
      "mode": "sidebar | topbar | bottom-nav | dashboard | minimal",
      "sidebar": {"position": "left | right", "style": "fixed | collapsible"},
      "content_width": "narrow | medium | wide | full",
      "density": "compact | comfortable | spacious"
    },
    "colors": {
      "primary": "#RRGGBB", "primaryLight": "#RRGGBB",
      "primaryDark": "#RRGGBB", "secondary": "#RRGGBB",
      "accent": "#RRGGBB", "background": "#RRGGBB",
      "surface": "#RRGGBB", "text": "#RRGGBB",
      "textSecondary": "#RRGGBB", "border": "#RRGGBB"
    },
    "semantic_colors": {
      "success": "#RRGGBB", "warning": "#RRGGBB",
      "error": "#RRGGBB", "info": "#RRGGBB"
    },
    "typography": {
      "headingFont": "CSS font stack", "bodyFont": "CSS font stack",
      "monoFont": "CSS font stack", "baseFontSize": "14px",
      "headingWeight": "600", "lineHeight": "1.5",
      "fontSizeXs": "12px", "fontSizeSm": "13px",
      "fontSizeLg": "16px", "fontSizeXl": "20px", "fontSize2xl": "28px"
    },
    "hierarchy": {
      "page_title": "primary screen identity",
      "section_title": "major content grouping",
      "supporting_text": "secondary explanation"
    },
    "components": {
      "borderRadius": "8px", "shadowDepth": "none | subtle | medium | deep",
      "buttonStyle": "filled | outlined | soft",
      "inputStyle": "bordered | filled | underlined",
      "cardStyle": "flat | elevated"
    },
    "component_patterns": {
      "primary_navigation": {
        "description": "stable application navigation treatment",
        "anatomy": ["icon", "label"],
        "variants": ["default", "compact"],
        "states": ["default", "hover", "active", "focus"]
      }
    },
    "iconography": {
      "library": "chosen local SVG family", "style": "outline",
      "view_box": "0 0 24 24", "stroke_width": "1.75",
      "linecap": "round", "linejoin": "round",
      "size_sm": "16px", "size_md": "20px", "size_lg": "24px"
    },
    "icons": {
      "navigation_search": {
        "label": "Search", "svg": "<svg ...>...</svg>",
        "asset": "assets/icons/search.svg"
      }
    },
    "preview_page": {
      "name": "REQUIRED: stable_snake_case_name",
      "title": "REQUIRED: user-facing title",
      "rationale": "Optional existing context for why this screen was chosen",
      "html_file": null
    },
    "notes": "concise product-specific conclusion, not hidden reasoning",
    "aesthetic": {
      "vocabulary": "selected seed id or bespoke",
      "mood": "short phrase", "copy_register": "voice rule",
      "lighting_hints": "optional imagery guidance"
    },
    "motion": {
      "duration_fast": "150ms", "duration_normal": "300ms",
      "duration_slow": "500ms", "ease_standard": "cubic-bezier(...)"
    },
    "spacing": {"base": "4px", "scale": ["4px", "8px", "12px", "16px"]},
    "elevation": {"dropdown": 10, "sticky_nav": 20, "modal": 50, "tooltip": 70},
    "breakpoints": {"sm": "640px", "md": "768px", "lg": "1024px", "xl": "1280px"},
    "dark_mode": {"colors": {"background": "#RRGGBB"}},
    "brand": {"name": "", "name_en": "", "tagline": ""},
    "images": {
      "slot_name": {
        "source": "ai | pexels | iqs | external", "path": "images/exact-file.ext",
        "prompt": "", "url": null, "photo_id": null, "photographer": null,
        "photographer_url": null, "alt": "meaningful text",
        "width": null, "height": null, "avg_color": "#RRGGBB"
      }
    },
    "preview_pages": []
  }
}
```

Record useful visual choices, tradeoffs and unresolved points once in
`config.notes`. `preview_page.rationale` is optional explanatory context, not
proof of visual quality or a required self-assessment. Keep an existing value
when editing unrelated settings; the generated `DESIGN.md` retains it, while
the ordinary Panel preview does not repeat it above the screen. Do not copy it
into a second field or automatically migrate saved content.

For a text-only brand, omit both `brand.mark_id` and `brand.mark_svg`. For an
accepted SVG mark, supply both together: a stable `mark_id` and the exact
complete local `mark_svg` bytes. An existing raster mark uses `brand.logo_image`
instead; a missing SVG is not permission to replace its identity.

`colors`, `semantic_colors`, `typography`, `hierarchy`, `components`,
`component_patterns`, `iconography`, `layout`, and `preview_page` are REQUIRED
for a new completed proposal. Add only the semantic icon mappings actually
needed by current Style previews or Page evidence; do not build an exhaustive
catalog. `epoch` is preserved from
existing state. Preview HTML is a direct Bundle artifact, never an embedded
canonical JSON field. Use only project-relative `design_style/...` artifact pointers, never host
workspace prefixes or old flat paths.

After coherent tokens and the preview identity are chosen, write the complete
state whose `html_file` is null. Call `run_skill_script` twice with
`path: "design-style.mjs"`, `args` set to `["render-design-md"]` and
`["render-tokens-css"]`, `input_file: "design_style/design_style.json"`, and
`output_file` set to `design_style/DESIGN.md` and `design_style/tokens.css`
respectively. The Host writes both projections directly, so their bytes never
pass through model context. This is an ordinary live filesystem update for
panel polling, not a publication or Git boundary.
Before authoring, call `design_focus_artifact` with
`artifact_kind: "design_style_preview"`, `artifact_id` equal to
`preview_page.name`, and `artifact_file` equal to the exact
`design_style/preview_<name>.html` path, so panel activity binds to that one
artifact. Then author `design_style/preview_<name>.html` and update
`html_file` to that exact project-relative path in the same working copy.
Use `design_validate` only for a separate draft check. Field-level validation
errors are authoritative. Correct the named field or artifact in this copy
and recheck it.

## Preview file

One complete HTML5 document at `design_style/preview_<name>.html`; its canonical reference is project-relative and accepted only after the actual file passes validation.

Keep the source concise while retaining the screen's necessary content,
responsive layout and meaningful interactions. Its length follows those needs;
the Bundle sets no fixed byte target.

Default to a compact composition at the intended device viewport, with the main
task and action easy to find. Do not stack secondary sections merely to show
everything in one prototype. A long document, form, history or other continuous
task may legitimately need a long page; keep that continuity and necessary
content. There is no universal height limit. Establish whole-page versus content-area
scrolling and fixed/sticky navigation in the existing layout description; check
them at the target viewport and after scrolling. This is design guidance, not a
file validator. Reconstruction preserves observed behavior, and a local revision
does not authorize shortening unrelated content.

- In `<head>`, link `<link rel="stylesheet" href="./tokens.css">`.
- Consume `var(--ds-*)` values for the screen's canonical palette
  roles, font families, type hierarchy, radius, shadow, density, and content
  width. Route color, type, spacing, radius, and elevation through the emitted
  scale; only structural dimensions and positions remain local.
  Margins can express structural offsets as well as visual spacing. Review their
  token consistency in context; a literal margin alone is not a file-validation
  error. Padding and gap remain subject to the emitted spacing-token check.
- Do not declare `--ds-*` in HTML and do not add token fallback values. Changes
  belong in canonical state; the platform regenerates `tokens.css`.
- Keep scripts/assets local. No CDN, expiring URL, fabricated metric, broken
  icon, or generic filler section.

## Original local images

An existing raster brand uses `config.brand.logo_image` with its project-relative `path`, `source: "external"` and meaningful `alt`; omit SVG-only `mark_id`/`mark_svg`. Other local images use `config.images`. Record actual scope in existing descriptions. Use prepared original bytes, not transcribed base64 or invented replacements. In preview HTML, use plain `img src` relative to that HTML for local PNG/JPEG/WebP. The panel embeds those bytes; CSS background assets, fonts and responsive picture sets are not automatically imported. Report material unsupported presentation.

## Landed-file validation

Write the current complete canonical JSON and HTML to the same working copy
first, with the exact HTML path in `config.preview_page.html_file` or an entry
of `config.preview_pages`. Regenerate both projections from that JSON after any
canonical change. A null preview reference remains a permitted intermediate
working-copy state; it cannot certify a preview file or complete publication.

Immediately before publication, use `run_skill_script` with
`path: "design-style.mjs"` and these file inputs:

| `args` | `input_file` | `input_files` |
| --- | --- | --- |
| `["validate-tokens-file"]` | `design_style/tokens.css` | `["design_style/design_style.json"]` |
| `["validate-preview-file"]` | The exact declared preview HTML path | `["design_style/design_style.json"]` |

Omit `input_context` and `output_file` for these checks. The Host supplies the
actual additional-file bytes and the selected path in `script_io.input_file`;
do not copy state or HTML into tool arguments. A missing or malformed canonical
file is an input error, never a fallback to copied state. The preview input must
be one of the current state's declared previews. With multiple previews, each
call checks only its selected HTML against that same canonical configuration;
check every preview being published. This check synthesizes expected projections
for comparison rules; it does not certify the landed `tokens.css` or `DESIGN.md`.
The separate token check compares actual stylesheet bytes to current JSON;
repair a mismatch by regenerating, never by editing generated tokens independently.

For a native Host that maps `run_skill_script` to a shell command, use the same
Bundle script with literal argv:

```text
node <returned-Bundle>/scripts/design-style.mjs <operation> --design-files <returned-design_files-root> --input-file <path-relative-to-design_files>
```

The operations are `render-design-md`, `render-tokens-css`,
`validate-tokens-file`, and `validate-preview-file`. Rendering reads
`design_style/design_style.json` as `--input-file`; validation reads the paths in
the table and loads the canonical sibling itself. Reads are confined by relative
paths and resolved realpaths to the returned Design Files root, independently
of the Host cwd. Render stdout is the generated artifact, written only to its
existing owned destination. Validation stdout is diagnostic JSON and must not
be redirected into an artifact. Exit 0 means the selected mechanical check
passed, exit 1 reports artifact diagnostics, and exit 2 reports `kind: "input_error"`.
Neither interface writes, validates the whole Bundle schema, or publishes.

The older stdin interface remains supported: render operations accept canonical
JSON; validation accepts one JSON context line followed by actual artifact bytes,
with `state` and, for a preview, `preview_file`, only when both `script_io` and
`input_files` are absent. Structured Host input requires those two together;
a Host call with copied state but without the additional file is an input error.
The legacy interface applies the same declared-path
and usable-state checks. Use the file inputs above for Host operations so current
state comes from the working copy rather than a model-transcribed substitute.

Repair diagnostics until both file checks pass. Then call
`design_publish({action:"complete"})` directly. It validates the integrated
state before saving. On `invalid`, correct the same working copy, repeat
the affected file checks and retry publication. The
Host completion gate independently rejects a `complete` whose
`config.preview_page.html_file` is null or empty, so the accepted preview ref is
required before the terminal publication settles; a milestone plan with a null
`html_file` stays an ordinary working-copy state, never a `complete` commit.
If the same diagnostic repeats without file/state progress, stop
editing and report the exact blocker; never restart the complete visual design.
Return a short summary of persisted output and material fixes.
