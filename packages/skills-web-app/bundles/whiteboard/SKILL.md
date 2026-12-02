---
name: whiteboard
description: Draw and revise a topic-based freeform whiteboard in the same scene file as the user. Use text, shapes and connectors to explore or explain ideas; do not substitute a sketch for an explicitly requested formal BPMN, page prototype or other Bundle output.
---

# Freeform whiteboards

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

For canvas generation or revision, read [the canvas guide](reference/canvas-guide.md).
It supplements the existing methods and output contract; it applies to both
new design and reconstruction without replacing domain-specific rules.

One topic is one editable board. The user and Agent edit the same scene file;
there is no separate AI graph, screenshot authority or server-owned whiteboard.
Choose the simplest arrangement that communicates the user's idea. Preserve
uncertainties as uncertainties rather than inventing confirmed product facts.

Read [reference/artifact-contract.md](reference/artifact-contract.md) before
writing. Inspect the existing index and relevant scenes first. Preserve topic,
element and binding IDs, unaffected positions, text, styling and image refs.
A rename changes the title, not the identity or artifact path. A local revision
does not authorize clearing or redrawing the entire scene. Read current files
again before replacing an artifact that may have been edited meanwhile.

The Producer draws directly using ordinary file tools. No special whiteboard
tool, mandatory Worker, external drawing service or new runtime is required.

Before creating a diagram or substantially rearranging one, read
[reference/drawing-method.md](reference/drawing-method.md). Choose a visual
structure from the relationships the user wants to understand, not from the
available shapes. Briefly state the intended reading order and scope, then draw;
do not add a confirmation gate for routine visual choices. For a local edit,
retain the established visual structure unless the requested change needs more.
Ask only when a missing decision materially changes meaning; otherwise show an
editable draft with uncertainty visible, without inventing facts to fill a layout.

Read [reference/geometry.md](reference/geometry.md) when creating or changing
text, containers or connectors. Derive related coordinates from shared anchors;
do not guess each field independently. Use ordinary code/arithmetic if helpful,
but persist only the native scene, not a second diagram model or generator state.

Who generates validates and repairs: after writing scene files and the index,
run `scripts/validate.mjs` through the [file-input or directory CLI entry](reference/artifact-contract.md#validation)
supported by the current Host. Supply the saved index and all referenced scenes,
not model-transcribed copies. Do not pass a directory as stdin to the script tool.
The script checks representation, references and ownership, and reports limited
non-blocking `geometryWarnings` for declared text bounds. Review these warnings
against the changed elements; repair unintended overflow without discarding
text or unrelated layout. They do not measure font widths or establish visual
quality. On scene edits, use the relevant geometry checks for changed elements and
review reading order when the composition changes. For an index-only
topic rename, verify that the existing scene reference still resolves. For a changed
scene, with available browser/preview tools, inspect the rendered board at
overview and readable zoom, repair problems, and inspect again. A valid JSON
result is not visual acceptance. Without preview access, explicitly report that
visual review was unavailable; do not claim the drawing looks correct. Use the ordinary
host save/publication lifecycle; do not introduce a whiteboard-specific path.

Remove a topic only when requested. Remove its index entry and order member;
do not delete unrelated scene/image files or garbage-collect shared attachments.
Unreferenced old files can remain recoverable in history. Canvas pan, zoom,
selection and editing-tool state are not durable design facts.

## Topic hierarchy and deletion

Use optional board `parent` only for a real organization the user requested;
no value means a top-level board. `board_order` keeps sibling reading order,
not parentage. Preserve IDs, scene paths, existing deeper structures and user
wording. A hierarchy is navigation among independent boards, not Excalidraw
shape grouping or a rule that every topic needs children. Choose useful depth
from the material; do not generate levels to fill a template.

The Panel keeps its existing top-level Add entry. A board's context menu offers
New sibling and New child, including the first child; Shift+F10 reaches the same
menu. An expanded child list has one trailing New child action; all creation
entries use the same declared manual-creation capability and native transaction.
A leaf has no empty disclosure merely to show an Add action. New boards and
empty scenes remain ordinary drafts until Save, and Cancel
removes their pending changes. Reordering changes siblings only, not parents.

Before deleting a board with descendants, the Agent must explain the parent and
which descendants would be affected, then obtain the user's explicit choice for
this operation: cancel, delete only the current board and promote its direct
children, or delete the current board with its entire subtree. Use the Host's
existing user-question mechanism; do not silently infer cascade deletion from
“delete this board”. Reuse the choice already confirmed for this exact scope,
without asking again at every tool call. Changed targets require clarification.
The Panel presents the same choice in its deletion confirmation.

When retaining descendants, each direct child takes the deleted board's parent
(or becomes a root), preserving deeper parent links, IDs, scene paths and bytes.
When subtree deletion is explicitly confirmed, remove only those index records
and their order members. Preserve unrelated boards and attachments. Do not run
garbage collection on scene/image files as part of navigation removal.
