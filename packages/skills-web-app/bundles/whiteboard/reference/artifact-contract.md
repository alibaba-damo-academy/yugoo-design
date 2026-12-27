# Whiteboard file contract

## Record IDs

For new boards prefer `WB-001`, `WB-002`, and so on. A board rename keeps its identity and scene path; native Excalidraw element, file and binding IDs are outside this convention.

Existing IDs, including older formats, remain valid during ordinary edits and reconstruction. If the user explicitly requests business renumbering, revise actual record keys/IDs and current references/orders together through their existing owners; keep technical IDs and history unchanged. Names and titles remain readable content, separate from identity.

For explicitly requested board renumbering, update its `artifact_file` and
`whiteboard/boards/<id>.json` scene path with the board identity. Preserve the
scene content, native element/file/binding IDs and geometry; renumbering does
not authorize redrawing the board.

For canvas generation or revision, read [the canvas guide](canvas-guide.md).
It supplements the existing methods and output contract; it applies to both
new design and reconstruction without replacing domain-specific rules.

`whiteboard/whiteboard.json` contains only the index:

```json
{"boards":{"idea":{"id":"idea","title":"Initial idea","artifact_file":"whiteboard/boards/idea.json"}},"board_order":["idea"]}
```

IDs contain ASCII letters, digits, `_` or `-` (1–128 characters). Index keys
equal IDs; the order contains every board exactly once. Empty indexes are valid.
Each board's exact scene path is `whiteboard/boards/<id>.json`.

## Topic hierarchy and deletion

An index record may have optional string `parent`, referring to another board
ID; omission or an empty string means a root. Parents must exist and cannot
form cycles. Existing flat indexes remain unchanged. `board_order` remains a
complete list of all board IDs; its relative order selects sibling order and
never changes parentage. A board and its scene remain independently editable.

Manual creation follows the Panel declaration at every entry: top-level and
expanded child-list tail actions, plus the context menu (Shift+F10). A first
child is available from a leaf's context menu without a placeholder subtree.
All entries create the index record and native scene in the same ordinary draft;
Save and Cancel keep their existing atomic artifact behavior.

In design, reconstruction and revision, “delete this board” does not specify
what to do with its descendants. Reuse an explicit choice for the
same affected boards and operation without asking again. If the choice is
missing, leave the index and scenes intact. The main Agent explains which
boards are affected and asks whether to cancel, remove only the parent and
promote its direct children, or remove the entire subtree. A child executor
returns the unresolved scope to the main Agent as incomplete work.

Removing only the parent changes its direct children's `parent` to the removed
board's parent, or omits it when they become roots. Deeper links and all retained
scene bytes, IDs and paths remain intact. Only an explicitly confirmed subtree
removal drops descendants and their order entries. Do not delete unrelated
scenes or shared image attachments. Panel confirmation uses the same choices;
all index edits still use the normal draft/Save/Cancel and atomic scene path.

## Scene representation

Scenes contain `elements` (native Excalidraw elements, retaining their IDs and
all native geometry/bindings), `appState: {viewBackgroundColor: "#ffffff"}` and
`files` (image references). Never put scene elements or base64 in the index.
An empty scene is `{"elements":[],"appState":{"viewBackgroundColor":"#ffffff"},"files":{}}`.
Use rectangle, ellipse, diamond, line, arrow, text, freedraw, image or frame.
Embedded websites/iframes are not supported. Retain native element fields on
edits; do not convert the scene into a second domain graph. Selection/zoom/tool
state stays in the Panel. A minimal editable rectangle is:

```json
{"id":"box-1","type":"rectangle","x":80,"y":80,"width":220,"height":100,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","fillStyle":"solid","strokeWidth":2,"strokeStyle":"solid","roughness":1,"opacity":100,"groupIds":[],"frameId":null,"roundness":null,"seed":1,"version":1,"versionNonce":1,"isDeleted":false,"boundElements":null,"updated":1,"link":null,"locked":false}
```

Text elements additionally carry text/originalText, fontSize, fontFamily (use 2
for the built-in sans-serif family), textAlign, verticalAlign, containerId,
autoResize and lineHeight. Lines/arrows carry points and their native bindings.
Bindings must refer to elements in the same scene. For coordinate construction,
text sizing and endpoint checks, use [geometry.md](geometry.md). Check native rendering when
authoring unfamiliar element kinds; structural validation is not visual proof.

Image elements refer to `fileId`. `files[fileId]` is
`{id, path, mimeType, created}`; path is
`whiteboard/attachments/<fileId>.png|jpg|webp` matching PNG/JPEG/WebP MIME.
Bytes are separate artifacts, never data URLs in persisted scene/index. Keep
references used by deleted elements too, so undo does not lose images.
The Panel hydrates these refs into native editor files and dehydrates uploads
on the existing atomic save. Missing images must not silently erase references.

## Validation

Use the entry supported by the current Host. Both use the same index, scene and
non-blocking geometry checks, with Node only and no npm or Host imports.

With `run_skill_script`, supply current files directly:

```json
{"path":"validate.mjs","input_file":"whiteboard/whiteboard.json","input_files":["whiteboard/boards/idea.json"],"input_context":{"operation":"validate"}}
```

Read the saved index to list **every** referenced scene in `input_files`; the
one-board example above is synthetic. An empty index uses an empty list. Keep
`input_context` small: the Host supplies `script_io` and the additional files'
exact UTF-8 text. Do not paste index/scenes into `input_json`, supply a directory,
or set `output_file` for this read-only validation. Missing scene text is an
input error, not permission to substitute a summary or skip that board.

Include all referenced image attachment paths in `input_files` as well as the
scene paths. The Host supplies their exact binary bytes for verification. A
missing or invalid attachment input reports `kind: "input_error"`/exit 2.
The native directory CLI also checks these same references. Never remove
image refs to obtain a successful result.

Native hosts with a command tool retain the confined directory entry:

```sh
node /absolute/bundle/scripts/validate.mjs /absolute/project/design_files
```

The CLI reads the index, all scenes and referenced image bytes under that root,
preserving realpath confinement. Structural errors (including dangling arrow
bindings), missing/empty attachments and malformed JSON fail with exit 1.
The file-input entry also returns exit 1 for invalid index/scene content;
transport errors return exit 2. Inspect the actual subprocess exit code and
diagnostic, not just successful tool delivery. Neither entry writes project files.

`valid` reports structure and file checks. Optional `geometryWarnings` identify
explicit text-line height underflow or text outside an unrotated bound rectangle;
they do not reject a valid scene, edit it, or prevent saving. Read their element
IDs with [geometry.md](geometry.md). Wrapped text, fonts, rotated containment,
curved shapes and overall readability still need visual inspection. No warnings
does not mean the scene has passed that inspection.

The index schema/declarative validator is also used by the common host. The
scene format helper lives in this Bundle and remains both entries' authority. The
declarative Panel uses the shared native Excalidraw component; compatibility
tests check that its serialized scenes satisfy this Bundle helper. Core owns
only UI bindings, not another whiteboard domain model. No preview SVG or screenshot is
required to edit, save or reopen a board.
