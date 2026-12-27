# Design System architecture baseline

This document is the normative product and architecture baseline for the Design System. It records durable ownership, extension, runtime, and data rules. Implementation status and delivery order belong in the [standalone roadmap](standalone-roadmap.md). Historical source-runtime migration records are internal development evidence, not prerequisites for reading or using the public distribution.

This baseline is a target contract, not a supported-host matrix or evidence that
every described surface is implemented. In particular, Studio authoring,
restart-free content updates, cross-host equivalence, and desktop support need
their own installed-candidate acceptance. The public plugin source distribution
does not include the DSH application or the development host submodule.

## Product definition

The Design System is one host-independent product for interactive, human-aligned software design. It combines agent instructions, Design Kits, durable design state, interactive panels, validation, execution workflows, and derived design context. DeepSeek Harness is the first implemented host integration. Planned Codex and Claude Code integrations must use the same product kernel, catalog, design state, and user interface through host-specific adapters.

The Design System distribution supports two authoring paths:

- Official Bundles may ship ordinary Agent-facing scripts inside their own
  `scripts/` directory and may reference prebuilt React panels registered by
  provider plugins shipped in the distribution.
- A content author may create a Kit from a Mindset and declarative Bundles without changing or rebuilding the plugin.

Kits and Bundles are units inside the Design System. They are not independently installed Agent Host plugins. Internal modules may register capabilities and drivers, but those registrations do not create additional products or installation steps.

## Behavioral foundation

Bundle state, validation, execution, handoff, worker, and artifact lifecycles preserve the observable design-runtime semantics defined in this baseline. Harness-specific mechanisms may strengthen isolation, durability, security, and customization, but they must not silently weaken those semantics. Historical migration records do not establish current implementation coverage; that requires installed-candidate acceptance against this contract.

### Change propagation and reuse

**Keep facts with their owners.** Design Files establish the saved values.
The project history and DesignJournal establish the sequence of changes.
The Host records the user's instructions. Pass the relevant facts through
the existing handoff and leave interpretation to the Agent. For example,
an instruction to leave a question blank can be fulfilled by an empty draft
followed by a Panel answer. Preserve that sequence. A filled field alone
cannot identify its author, and saving one answer confirms no other field.
When the history is inconclusive, keep attribution unknown.

**Separate capability from intent.** The operation's owner defines when
work is due. A tool description explains how to perform it. Exposing a
scoring tool while the Agent waits for an answer creates no obligation to
score the draft. Keep the trigger in one place so that a general instruction
cannot accidentally override the current handoff.

**Make repeated delivery safe.** A notification tells a consumer to check
what changed. A save notification and a request to continue can refer to
the same saved work. Reconcile them with the existing checkpoint, pending
work and result before starting another investigation. Deduplicating only
the final write can leave two model calls behind a single saved result.
Preserve distinct user requests, explicit rechecks and required per-publication
reviews. After an interrupted operation, establish what committed before
resuming the unfinished part.

**Follow dependencies.** Give each role the decision it owns, the relevant
change and a way to inspect the original evidence. Reuse evidence only
within its verified scope and freshness rules. A changed rule may invalidate
a dependent flow even when the flow file is unchanged. Follow that dependency
and retain the selected review depth. If the affected scope is uncertain,
inspect enough source to resolve it. A short change summary cannot establish
that the rest of the design is consistent.

## System composition

The released distribution comprises:

```text
Design System distribution
├── generic design runtime
├── generic declarative runtime
├── official Bundle and Mindset catalog
├── official Kit definitions and bindings
├── trusted providers
│   └── prebuilt native React panels and Host transport adapters
└── optional DesignGraph providers and advisory consumers
```

The generic runtime must not contain official Bundle names. Official behavior is registered under stable, versioned contribution ids and bound to a deployment-derived Bundle authority by trusted provider composition. A contribution is effect-owned and removed with its registering plugin scope. Missing, duplicate, unauthorized, or incompatible registrations fail at the earliest point at which the complete relationship can be checked.

The product has three primary user surfaces:

- The **Design Workspace** runs an interactive design session and renders the active Kit's Bundle panels.
- The **Design Studio** creates, searches, composes, edits, validates, previews and exchanges current Mindset, Bundle and Kit content.
- The **Alignment Workspace** presents grounding evidence, designed-product relationships, reflection findings, impact, proposals, and human decisions.

## Agent Host and user-interface integration

The Agent Host is the user's primary work surface. A user enters DeepSeek Harness, Codex, Claude Code, or another supported Agent Host, invokes the Design System in that existing conversation, completes interactive design work, and continues implementation in the same Agent session. The Design System does not replace the host with a second general-purpose chat, coding, terminal, or model-management application.

The user starts the Agent Host through its normal entry, then opens the Design
System in that existing conversation. Required host settings belong to explicit
setup before use. Adapters detect readiness and explain missing settings; they
must not provide a separate host launcher, replace the host's startup registration,
or silently restart the host. A host restart required by setup remains a normal
user-controlled host action, followed by exact-session reconnection.

The product is divided into a **Portable Kernel** and one **Host Provider** per integration. The Portable Kernel owns Design Projects, the Kit and Bundle catalog, version resolution, validation, execution policy, Design Files, Git checkpoints, DesignJournal, Design Knowledge, advisories, and the shared UI. It does not import a Host implementation or store Host-native event objects. A Host Provider owns session identity, command and tool registration, model-context delivery, human questions, subagent delegation, filesystem grants, and panel transport by adapting only public capabilities of its Host.

DeepSeek Harness `master` is a read-only compatibility target for the DSH Host Provider. The Design System installs through documented Cordis, command, tool, Agent, interaction, subagent, and client-module extension points; it does not require a Design-specific DSH API, event vocabulary, patch, fork, or release. The development repository's pinned `deepseek-harness/` submodule selects the exact official revision used by integration and release gates; it is not part of the public plugin source distribution. A missing public capability changes the provider's advertised capabilities or presentation mode instead of changing DSH.

One shared Design UI implements the Design Workspace, Studio, Alignment Workspace, official native panels, and declarative panel interpreter. A host adapter presents that UI through the strongest supported mode:

- **embedded**: the host mounts the Design UI in a persistent native client area, as DeepSeek Harness does;
- **inline**: a capable host renders an MCP App or equivalent interactive resource inside the Agent conversation;
- **companion**: a CLI or client without a rich extension area opens the Design UI in a local browser or host-managed window bound to the active design session.

Yugoo Design has one product npm entry, `yugoo-design`, and one product version. The native DSH integration and Companion integrations are peer host adapters over this shared infrastructure. The product installer selects the host route; DSH installs its exact native module dependency closure, while Companion hosts use the shared portable payload. Companion is a presentation and integration implementation, not the name or version authority of the whole product.

Formal release assemblers share the upstream Node/CPU embedding bundle preparation:
verified, exact registry archives supply the prebuilt Transformers.js Node entry,
ONNX CPU binaries and sharp code. Ordinary target-side npm/pnpm installs the
selected platform's sharp assets and remaining dependencies without compiling
product sources or running the bundled dependencies' installation scripts.
Development dependencies, model preparation and actual native Host acceptance
remain separate. Assembly records retained bytes, provenance and licenses; it
does not copy a developer's installed dependency tree or change the execution backend.

These are presentation modes for the same UI, not separate products or implementations. Capability detection selects embedded or inline presentation only when the host guarantees the required lifecycle and interaction APIs; companion presentation is the portable fallback. A companion panel contains design surfaces only and leaves conversation history, Agent controls, coding tools, and subsequent development in the originating host.

During active design, the Design panel is the primary visual workspace. When an embedded host automatically opens the panel for new Design activity, it collapses its conversation-history navigation and initially assigns about 70% of the available workspace to Design and 30% to the conversation. The user may resize the split or reopen navigation while Design remains open; reflow fits the dock to the available space, and later activity focuses the newest Design tab without overwriting those manual choices. Restoring an open dock after a session switch or client remount preserves its width within the current Host layout rather than repeating the initial layout policy. Closing the automatically opened panel restores navigation only when the Design integration originally collapsed it and no later Host or user transition superseded that ownership. Inline and companion hosts preserve the same Design-first emphasis within the space they control without modifying unsupported host chrome.

Each Host Provider packages the instructions, tools, lifecycle hooks, transport, and session binding appropriate to that Host. The Host's conversation log remains authoritative for Agent execution, while Design Files, Design System journal events, catalog versions, and accepted human decisions remain authoritative for design state. Every Host Provider associates those authorities explicitly and passes the same domain and UI conformance suite.

The shared kernel and native Host integration are equally important product
capabilities. Integration is a first-class engineering and delivery priority,
not incidental glue or a lesser completion criterion. Users receive a usable
plugin in their normal Host, so both layers must be reliable, efficient and
maintainable. A shared-library test cannot accept a Host whose installation,
session binding, saved-edit continuation, assessment reporting or advertised
background execution has not worked through its supported user path. Preserve
the distinction between shared conformance and each installed Host's actual
acceptance. A concrete native limitation must be disclosed and an intended
support-scope change decided explicitly; it is not permission to silently
downgrade the advertised feature or declare the Host finished.

Model-generated design assessments are derived interpretations, not execution
receipts. A Bundle's successful publication does not prove that optional Workers
ran. Completion reporting distinguishes Host-bound execution observations and
accepted artifact receipts from assessment text; rejected, missing, stale or
truncated delegation evidence cannot be promoted into Worker success. A receipt
used to claim integration must match the exact invocation, child lifecycle and
accepted publication, not mutable worktree bytes or a newer project HEAD.

Every host assembles the same instruction layers in this order: the host's own base instructions, the host-neutral Design Core policy, the selected Kit Mindset, and current version-pinned Design state plus accepted advisory reminders. The selected Bundle's complete Skill Body enters its invocation's executor: the isolated Producer for `execution.mode: subagent`, or the existing main conversation for `execution.mode: main`. The routing catalog does not inject every Bundle body. Reconstruction supplies the output contract and source-extraction task instead of the forward Skill Body. The Design Core owns the foreground decision loop and cannot be replaced by a Mindset. A Mindset calibrates the Core for one domain and exposes that Kit's Bundle catalog; it cannot override current user intent, persisted evidence, a selected Bundle, or the Bundle's execution rules. Host-specific response markup, phase routing, buttons, and development commands remain outside these shared layers.

An isolated DSH Producer receives the captured project's complete professional
Mindset once, together with its Bundle instructions. Main-conversation Kit
selection and progression stay with the main Agent. The invocation supplies its
project identity and exact committed snapshot for inherited Git reads; an unborn
project supplies its identity without inventing a checkpoint. These are read
context, not additional authorization. Current edits remain in the working copy.
The isolated Producer reads its current owning file through that bound working
copy instead of also receiving a second full JSON copy at engagement. The caller's
human input, brief and cross-Bundle design summary remain available. Main-mode
execution retains its original context, including historical material needed
after later runtime snapshots change.
The assignment follows the project context alongside the current human request.
The file route records ownership at snapshot time. Action guidance belongs to
the current delegation and main publication tools. For a known owner,
delegation can precede reading. The actual editor reads the existing target
before changing it, reusing current evidence. A caller can still resolve
unclear ownership or inspect an incomplete receipt.
Within a Producer attempt, preparation and validation may share the immutable
owner JSON bytes and path list for one Git revision. Parsed state and current
evidence stay independent. On a completed revision of an existing owner file,
the caller can receive a sample of changed JSON pointers bound to the returned
commit. Lists count as one field. This locates edits without copying field values
and cannot establish full coverage, agreement across files or recovery status.
The caller uses the existing task prompt to pass accepted predecessor results
and remaining work, preserving the current human request and Bundle ownership.

DeepSeek Harness registers these layers and tools as native Cordis plugin contributions and embeds the shared Design UI in the Web application. Its Host Provider assembles pure KAG/GRA status into runtime context at existing natural requests and uses `agent.inject()` for plugin messages intended for the next-step inbox. Inject does not wake an idle Agent, but pending input may extend a running turn; pure status must not create that step. The provider exposes `ctx.userQuestions` for an in-turn blocking question when Bundle policy or the Agent requires native ask-user, creates each required Producer through the public Agent factory, and exposes native nested delegation to that Producer as an optional acceleration capability. It supplies package-owned `dsh.client` modules plus Remote services for the Design panel and Studio. Persistent asynchronous continuation is presented by the plugin continuation UI, and acceptance enters as an ordinary logged user turn; advisory dispositions remain plugin-owned review decisions rather than `ctx.userQuestions` interactions. The provider resolves the active Design Project through the Design System binding store instead of a Design Project, Kit, Design File, or clarity projection. Its standard `designAdvisoryInbox` projection is only a refresh/read-model mechanism and is not Design authority. CLI adapters render clarity and lifecycle state as deterministic text.

Every embedded client stylesheet participates in the Host's plugin-module lifecycle. The DSH provider tags its Panel-shell, trusted-provider, and third-party panel styles with the owning `dsh.client` package id, including its published scope, so reload and HMR replace the complete style set atomically. This ownership metadata is distinct from stable Cordis and RPC identities. On materialization, an existing tag with the same stylesheet key receives the current text and package owner; its presence alone must not retain an older revision. Independent ESM renderers retain explicit stylesheet ownership outside synchronous Host factory materialization. A late injected service scope must not privately create or dispose global stylesheet tags; provider-specific styling and shared Panel chrome cannot therefore disappear independently. Component-local inline styles remain permissible only when their DOM lifetime intentionally owns them.

Codex and Claude Code integrations begin with capability discrimination, not assumed native APIs. Each adapter proves which session identity, tool, filesystem, human-question, Agent, nested-delegation, and UI capabilities are available in the installed Host version and selects only supported mappings. MCP, Skills, hooks, commands, or a companion browser may carry those mappings. Subagent placement requires an isolated Producer runtime; main placement requires equivalent invocation-scoped Design capabilities in the existing conversation. An adapter must reject an unsupported requested placement, not silently replace it. Nested delegation remains a separate optional capability. Detached execution negotiation applies only to G/R/A advisories. These presentation and execution differences cannot change selection, validation, publication, foreground attachment, or handoff semantics.

Clarity is a Core capability, calibrated by the active Kit rather than owned by
its Mindset. The ordinary path is the main Agent assessing the current saved
design and reporting U/S/T through `report_design_clarity`. The tool validates
the scores and evidence against the selected project, its existing Git checkpoint
and Kit, persists the report, and returns the saved result. The shared Panel
reads that same project record. It does not infer a score from conversation text.
Reporting does not edit canonical Design Files, ask or answer questions, select a
Bundle, change the active Kit, or consume an execution gate.

Assessment summaries, dimension evidence and `nextGap` are model-authored
observations for the user's consideration. Their wording is not an instruction
or additional Design authorization. A general continuation preserves an explicit
file, field or result limit: after saving that bounded result, the Agent reports
an out-of-scope inconsistency without applying it or invoking another Bundle.
This does not interrupt explicit multi-step tasks or previously delegated work
that the user already authorized.

A completed Bundle is completed by its validated, committed design result, not
by waiting for another model to score it. The main Agent may reuse an applicable
assessment or report at the next meaningful boundary. A missing or failed score
does not roll back saved work or prohibit an independently authorized user task.
Keep the last successfully saved assessment with its assessed checkpoint and
show that it needs updating when appropriate; no prior assessment means
unassessed, never an invented zero. Do not use stale scores as fresh evidence.
Display and Agent-context reads use the Git-published version of the same
`design_records/clarity.json` file. A local replacement awaiting publication
does not replace the last successful assessment; only an explicit report retry
may settle it. Records-only HEAD contention may retry the same frozen files
within a bounded publication attempt when Design evidence and target bytes
remain unchanged. Real Design changes, competing target changes, cancellation
and other failures still reject the report rather than claiming a saved score.

A meaningful Panel save uses the same main-Agent reporting path in its ordinary
continuation. The saved files and Git checkpoint establish what was saved;
delivery and any required user-edit gate settlement are separate outcomes.
The server supplies the saved diff and current project, checkpoint and Kit, and
the shared client submits the normal native continuation prompt. When a native
question holds the current root step, the client steers that continuation into
the held step. Saving does not answer, cancel or hide the question, including an
optional next-step choice; its draft and native answer/cancel actions remain
independent of the Panel save. The main Agent
judges saved evidence together with the user's current intent. “Save and assess
next step” requests an assessment in that same ordinary main continuation:
report U/S/T before the next question, Bundle recommendation or closing reply,
unless a later user stop/cancellation supersedes it. An unavailable or failed
report is disclosed without undoing the save or blocking other authorized work.
Several saves before continuation need at most one assessment of their latest relevant state;
an unchanged save does not force another score. A changed user goal can justify
reassessment even without a new design commit.

Panel saves do not start a detached evaluator. A score is saved only by the
reporting tool, never by a browser claim or save receipt. The tool does not
reverse-search native transcripts to authenticate the main Agent, require the
calling log entry to be flushed or running, or restrict a user turn to one
report. Native call and turn metadata may be retained when already available;
missing metadata does not reject a score and must not be fabricated. Corrected
reports and ordinary retries use the existing project write lane. Retain normal
connection permissions, input validation, cancellation and protection against
writing a different project's or genuinely superseded design's score.

On DSH, ordinary native reports need no model-copied identity fields. The adapter
reads the typed runtime-context sections in the final loop-built model request
at the public stream boundary, then follows its native signal/session to
tool-call turn/step events. Opaque parent execution tokens preserve that input
through PTC. Request-time refresh and deduplication need no new snapshot event;
an older assembly or the latest workspace is never a substitute. The same
project-selection, Kit-content, Design-evidence and atomic publication checks
still apply. Legacy callers may supply complete explicit input without native
metadata. Explicit and bound checkpoints may differ when their Design evidence
is equivalent; records-only commits are not an extra identity gate.
Missing request binding never authorizes substituting current state:
an in-flight parameterless call whose binding was lost on restart must be
reassessed in a normal fresh request, not silently replayed. Already published
project assessments remain readable independently of these ephemeral bindings.

G/R/A remains separate from U/S/T assessment and design production. Saving
files, accepting a native prompt, persisting an assessment and consuming saved
edits are distinct observable
results. A delivery failure must not be reported as loss of a committed design;
an unknown delivery must not be blindly resent. These distinctions do not create
another project-state authority or require a new compensation state machine.

Assessment versions use the existing project Git history. `assessedCheckpoint`
names the design commit that was evaluated; the commit saving the score may be
its descendant. Changes only to explicitly system-owned assessment, advisory and
derived knowledge records do not make the design invalidate itself. Use the
existing Git content comparison to distinguish those changes from changed design
sources, not a second design-version service or native scope ticket. Actual
source artifacts and newly saved product facts remain part of design evidence.
The main Agent states its reasoning in the existing summary and evidence fields;
the server does not claim to prove every change of human intent from host logs.

## Design projects and persistence

System-derived scenario views live in `scenarios/` directly under the Design
Project root, alongside `design_files/`. They reuse the project's existing Git
repository and exact-file publication. Owning Bundle facts remain in
`design_files/`; scenario content is not knowledge, GRA or UST evidence. HTML
documents and fragments use the existing shared preview renderer. Writing
confirms saved bytes; publication checks that the requested files and captured
sources exist and match, without a wrapper-tag completion gate.
Retained legacy `design_files/_experiences/` output is also derived and remains
excluded from review evidence identity. Opening an older project does not move
or delete those files; ordinary Design Files still invalidate stale reviews.

A **Design Project** is the durable unit that contains one designed product's state. It is independent of an Agent Host working directory. DSH sessions can open it today; future Codex and Claude Code adapters must open the same format without changing its identity or persistence semantics. A plugin-owned binding store records which project a Host conversation selected, keyed by the Host Provider identity and opaque Host conversation id. This store lives outside every Design Project because it is the bootstrap authority used to find that project; it contains no Design File or Kit content. Every Design File, panel operation, Bundle execution, advisory input pin, and DesignJournal association resolves the selected project through that binding rather than deriving a path from the Host's current working directory. Persisted advisory publications, human dispositions and review policy belong to the Design Project and travel with its Git history; active review queues, native execution bindings and notification ownership remain Host-conversation scoped. Switching projects cancels queued analysis for the prior selection and clears its review projection; opening an existing project in a new conversation restores Design Files but does not inherit another conversation's review queue.

Moving or archiving a conversation in its Host must not change its selected
Design Project merely because the Host changes its execution working directory.
Host/conversation identity, the selected project identity/root, and the current
execution cwd have separate roles. Adapters verify a changed cwd against native
context metadata, not message text or an immutable first-turn cwd. Historical
transcript headers and design-session cursors remain historical evidence; a
normal reopen preserves their bytes and verifies the same native source and
cursor. A relocated transcript must retain that verified source/cursor rather
than resetting history or selecting another conversation. Native process and
notification bindings are reopened against the current verified context; old
review readiness or uncertain deliveries do not become valid by moving a chat.

Each managed Design Project is an independent Git repository. Selecting a Kit
adds its definition files; the configured project's owned paths are:

```text
<project>/
├── .git/
├── .gitignore
├── README.md
├── project.json
├── design_kit/
│   ├── kit/
│   └── bundles/
├── design_files/
└── design_records/
    ├── clarity.json
    ├── journal/
    ├── reviews/
    └── knowledge/archive.json
```

Durable design information is self-contained in these project files and their
Git history. `design_kit/` contains the project's own Kit and Bundle definitions.
`design_files/` contains the native Bundle-owned product facts and
artifacts. `design_records/` contains the shared system's persisted assessment,
knowledge archive, suggestions and human decisions. Its files appear when first
needed, not as fabricated empty results. Reuse the existing structured records;
do not keep another authoritative copy in the Host's state directory.

Connection secrets, native execution handles, active locks, message delivery
state and transient drafts remain machine-local. Knowledge databases and vector
indexes are rebuildable caches of project sources and the portable knowledge
archive. Copying a project does not copy permission to resume native execution.
This change does not automatically import or migrate old external records.
Missing project records mean unassessed or absent data, not permission to recover
scores from chat text or an old Host profile. Existing design content can use the
ordinary explicit `migrate` operation when needed.

`/yugoo migrate <path>` creates a new current-format project from an existing
Design Files source, leaving the source files, identity and history unchanged.
It stages only Bundles recognized by the selected Kit; their ordinary executors
validate, adapt when necessary and publish in the new target. It does not restore
the source's complete Git or Host execution history. Unknown Bundles remain in
the source rather than being silently imported. `reconstruct` instead derives
design from non-Design materials and refuses a Design Files source.

The shared Core creation path writes a product-level `README.md` and includes it in
the initial checkpoint. It introduces Yugoo Design, the available acquisition path,
and how a receiving Agent can use or continue the design work; it is not a per-file
schema guide. This optional, user-editable document stays outside `design_files/`
and is not an independent KAG design source. Opening an existing project neither
requires nor creates it, and never overwrites an existing README. The project
format version and validation requirements remain unchanged.

`project.json` identifies the directory with `kind: "dsh-design-project"`, carries the project format version, stable id, name, and creation time, and may pin one exact Kit identity and version. The Kit pin is part of the project metadata; the format does not create a separate lock file. Host-conversation bindings, pending handoffs, execution locks, transient UI working copies, and process state do not belong in `project.json` or the project Git history.

```json
{
  "kind": "dsh-design-project",
  "formatVersion": 3,
  "id": "0198e58d-2fd4-7a45-b667-620f71dba9df",
  "name": "todo",
  "createdAt": "2026-08-24T00:00:00.000Z",
  "kit": {
    "name": "web_app",
    "version": "1.0"
  }
}
```

New Design Projects default to the current operating-system user's Documents directory under `YuGoo/Projects`, resolved by the shared Core registry. Windows uses the current user's Documents Known Folder (including OneDrive/redirection); macOS uses `~/Documents`; Linux follows `XDG_DOCUMENTS_DIR` in the user-dirs configuration. Missing, disabled or invalid Linux directory declarations fall back to `~/Documents`; filesystem errors never silently choose another destination. WSL uses its Linux user's directories. Explicit `projectsRoot` configuration takes precedence. Only creation/migration needs the new destination: registered roots, conversation selections, runtime state and caches remain where they are, and opening an existing project does not probe or create the new destination. This default change does not move existing projects.

Each Bundle owns one directory below `design_files/`. Its canonical state and generated or imported artifacts remain together in that directory; the project has no separate top-level artifact tree. Bundle directories are created when first needed rather than pre-seeded as empty catalog entries.

Live Panel projection separates canonical JSON parsing, display inventory and exact evidence. Artifact totals are not a project capacity limit. The Companion browser can first return canonical records and metadata versions without reading media bodies. These `display:` identities and `artifactVersions` are presentation hints, never SHA hashes or source pins. One background task verifies the exact projection; until it completes, the existing review presentation retains historical scores and advice without certifying current currency or Worker receipts. A failed fingerprint leaves records usable; its existing retry operation can recheck the same files. Resource failures stay in the affected content region without adding global workspace chrome. Exact execution/save/review reads retain their content-based `worktree:` serialization and fail closed on an incomplete source set.

Real Node filesystem adapters explicitly provide streaming digests and size-preflight reads; restricted or virtual adapters are never replaced with implicit physical-file access. Stable regular-file handles are checked before/after reads and at each chunk, including replacement identity. Exact fingerprints share two active slots with caller-owned cancellation; open media handles and bounded canonical reads do not consume those slots. Queued fingerprints do not add a timeout or retry layer; abort and `finally` release handles and slots. Chunks are at most 256 KiB. Legacy/immutable whole-blob adapters retain a 64 MiB per-read fallback budget and must refuse larger blobs until they have a streaming capability; this is not an aggregate project limit.

In the Companion, video/audio references resolve on user selection to short-lived, bounded, service-owned resource URLs. HTTP Range reads, backpressure and disconnect cancellation operate on the same pinned file version; replacement requires reopening the preview. Media bytes never enter workspace JSON or model context. Hosts without that media adapter report the local capability limit. Image/PDF previews retain their 10 MiB operation budget, now checked before live-file allocation; this is not a decoded-image or arbitrary-codec safety guarantee. Canonical state parsing remains 1 MiB per Bundle and 64 MiB per projection. Display inventory remains bounded at 10000 entries/depth 24: partial listings and individual bad artifacts are explicit local errors, and known canonical records are read independently of that artifact budget. Exact evidence never certifies a partial inventory.

Git provides project content history, checkpoints, and authoritative change detection. Project creation initializes the repository and records a baseline commit. A Producer invocation or panel save records the exact filesystem fact that exists when it settles, including failure/cancellation audit commits when no design progress was made. Workers and individual file operations do not commit independently. Session state and concurrency coordination use their owning stores rather than Git branches, locks, or commit messages.

Reopening a selected Bundle may read its latest recorded invocation outcome
through the shared Core projection. Existing Git publication/audit trailers own
that outcome, including unchanged-tree failure, cancellation and no-progress
records. Panel-only saves do not settle an invocation; a later complete or
normal handoff publication supersedes older failure feedback. A Bundle that has
not run has no failure feedback. The reader is scoped to the selected project
and Bundle, outside ordinary workspace polling. It uses the existing Git marker
lookup and bounded history pages, not a native transcript scan. Failure audits
retain supplied diagnostics in the same commit without changing the stable
invocation marker. Older audits may recover missing reasons from the already-loaded
Host `design_publish` or `run_design_skill` call and result only when their call/source sequence,
project, Bundle, invocation, parent session and audited commit match the exact
Host settlement frame. A root `run_design_skill` result also matches the root
call id and the owning renderer's exact incomplete-result body; its diagnostic
bullets are distinct from execution-provenance metadata. Worker-provenance warnings are not failure causes.
Matching live Producer observations remain available; absent or unbound reasons stay unknown. A
Bundle-level interruption never changes the saved plan, artifact status or
attributes a tool failure to a particular artifact without its own evidence.

Canonical Bundle state crosses one schema-owned publication boundary. The Producer authors the complete state and declared artifact set in its working copy, the Design System prepares and validates the complete write, and the Host settles it atomically against the recorded Git baseline. Deprecated `write_design_json`, `edit_design_json`, and `save_design_state` tool names are not part of the public surface; the Producer uses scoped file operations plus explicit validation and finish operations.

Managed versioning uses the shared Core library-Git implementation, rather than
requiring a system Git executable. Project creation and inspection, immutable
reads, publication, index maintenance, history and diff use the same facade in
each Host. Native calls run in owned workers, outside the Host event thread and
browser UI. An explicit CLI diagnostic backend remains available; a missing or
failed native capability never silently selects it.

Published byte identity belongs to the immutable Git blob, not to a checkout of
that blob. Committed artifact reads inspect object headers before allocating
bounded raw blob bytes, verify the object hash, and retain regular-file and path guards. Git attributes,
checkout filters, local `core.autocrlf` and host text decoding cannot change the
versioned evidence or the same-event replay comparison. An adapter without raw
byte capture reports that capability failure instead of returning decoded data.

The successful HEAD compare-and-swap is the content publication boundary.
Ordinary-index synchronization is subsequent maintenance: it holds only a lock
created by that operation, preserves unrelated and newly staged entries, and may
report a bounded `indexMaintenance: deferred` receipt without revoking the
commit. It never removes somebody else's index lock or changes Git configuration.
Journal settlement and committed diff projection are separate follow-up facts.
An ordinary index representation that the library cannot preserve losslessly is
left byte-for-byte intact and reported as deferred maintenance, rather than
rewritten or made a second authority for design publication. I/O and cancellation
errors are not reclassified as unsupported formats. Status queries reject an
unsupported representation when its flags are necessary to report truthful state.

History traversal and historical message decoding preserve the version identity
and audit lookup semantics. Textual status and diff are presentation projections:
renames can appear as deletion plus addition. For a merge commit, the library
returns a separately labeled unified diff against each parent, with exact parent
and result commit ids, instead of reconstructing Git's dense combined format.
An unchanged parent comparison is explicit when another parent has changes;
no changes within the requested scope return an empty diff. Diff alignment and
optional function-name hints can differ from a system-Git rendering. File paths,
modes, content changes and parent/result identity remain the versioned facts;
Hosts must not reconstruct a separate Git interpretation.

Agents use the shared read-only `design_git_read` capability for project status,
history, differences, tree listings and historical files, through the same Core
Git facade rather than requiring a system Git shell. Reads resolve an authorized
Design Project and exact checkpoint. Bounded pages identify how to continue;
history pages retain their original checkpoint even when HEAD advances. A page
limit is not a limit on the project's accessible history, and truncated data
must not be presented as a complete result. This capability grants no arbitrary
command, write, rollback, branch switch or publication authority.

Live worktree status is an observation, not an immutable paged snapshot. Its
model-facing response must stay bounded and distinguish a complete observation
from an explicitly incomplete preview, retaining the real dirty state and the
amount omitted. Do not invent a continuation cursor for changing worktree
bytes. Inspect omitted current changes through the Host's existing read-only
worktree tools when available; committed path lists and historical file reads
do not recover omitted uncommitted state. Harmless directory-prefix spellings
may normalize to the same confined query, while traversal and repository
internal paths remain rejected.

Design working-copy tools and inherited Host file tools keep distinct roots
and schemas. A bound Design reader resolves its project independently of the
native conversation cwd. Main-mode Bundle engagement does not change that cwd,
and its scoped write capabilities end at settlement. Methods and recovery
guidance must identify the currently available reader and path convention;
neither a prior tool's arguments nor a completed invocation grants a later
write. Read-only committed inspection remains available through the existing
Git capability without starting another Producer.

An authorized Design revision outside an invocation routes to its owning Bundle
with the bounded change, or to an ordinary persisted Panel edit. An inherited
Host writer is not a Bundle-scoped mutator even when the tools share a name.
A managed-file refusal explains that route; it does not require another user
approval or broader filesystem permissions. Ordinary source, notes and authorized
project-owned Kit definition edits retain their Host permissions.

Model-facing reader descriptions and registered parameter definitions expose
the actual paging contract. Native read-only reviewers use their pinned readers’
character offsets and literal matches. Their child scope suppresses the Host's
ordinary line-based filesystem guidance and the interactive Kit selector. The
parent keeps its own tools and Kit guidance. GRA's immutable file and Skill-resource readers share
a response ceiling of 12,000 Unicode characters. Both cap larger positive safe
integer requests to one page. Invalid sizes and offsets still fail. Continue
with the returned `nextOffset` for that same path or resource. When a literal
such as `fee|rate` is absent, a separate `firstIndividualTermHits` list may
locate individual terms in the same commit. Only literal hits appear in
`matches`. A locator alone does not establish a finding.

Post-publication Journal or diff-projection failures retain the exact committed
receipt and recovery stage; they cannot be reported as pre-commit rejection.
An exact event replay can reconcile its
original commit against the original baseline without writing again, while a new
publication still rejects a stale baseline. Changed canonical bytes, artifact
bytes or a declared complete artifact set cannot reuse that event. Host adapters
deduplicate Journal facts and completed finish receipts. A Producer repairs its
Bundle content, not repository configuration, locks or the host environment.

DSH retains the accepted publication inputs after closing content mutation
authority. Its shared main/Producer publication controller makes one bounded
Host-side attempt to recover pending Journal/diff facts in the same invocation,
without another model turn. An exact retry may consume the same pending receipt;
it cannot change the outcome, reopen file writes, or regress a newer project HEAD.
Journal deduplication applies to both agent and panel origins and does not skip a
notification that failed after the fact became durable. Persistent failure stays
visible in the enclosing committed revision/handoff result. Disposal revokes the
invocation's recovery capability; this is not a background or process-restart
recovery service.

The Producer uses Host-native file semantics through a Design Project capability: it can read the complete selected project and mutate only the current Bundle's canonical state and declared artifacts in the invocation-local working copy. The capability exposes no unrestricted Host working-directory authority. A Host adapter that cannot grant equivalent project-scoped operations must fail before the Producer starts. Delegated Workers receive exact-path read/write/edit operations for one pre-bound Bundle artifact and never canonical JSON or publication authority.

The common project operations are `new`, `open`, `list`, `status`, Kit selection, checkpoint inspection, and `close`. DeepSeek Harness exposes them through `/yugoo`; future Codex and Claude Code adapters must route their native command, Skill, or MCP entry to the same project service. Presentation and command syntax may vary by host, but project identity, metadata, Git behavior, validation, and Design File paths do not.

## Kit and Bundle model

A **Design Kit** is a coherent, declarative design method for a domain. A Kit contains its Mindset, an ordered set of Bundle bindings, Kit-level resources and relationship mappings. The local library maintains current saved content; each project uses a complete project-owned copy. A Kit and its Bundles are runtime-loaded content, not Cordis plugins.

A **Design Bundle** owns one design facet. It owns its model instructions, persisted state definition, semantic validation, presentation selection, model-facing summary, and any execution or artifact requirements. Its namespace-qualified identity is independent of every Kit that uses it. The library stores its current saved content; an upstream version, when present, records provenance rather than a local release history.

The Mindset guides design reasoning and Bundle selection. The current user request, explicit authorization, available evidence, and active runtime state take precedence over gap-based suggestions. Each Bundle defines the evidence its result requires. For example, Web App Page Design needs a visual direction for high-fidelity HTML. When that decision is open, Page Design proposes one from the task and brand evidence for the user to judge on a real page. Core imposes no Kit-specific sequence.

Every active Kit participates in one host-neutral design progression loop. When the user has not selected a concrete result, the main Agent identifies the earliest missing evidence that would make downstream work unreliable, recommends one to three applicable Bundles from the active Kit, explains the different evidence each would add, and waits for selection. A completed Bundle returns its committed result to the main Agent, which states what landed. At the next meaningful checkpoint, the main Agent reuses an applicable saved assessment or reports clarity from current evidence. Pending or failed assessment does not block completion. The Agent may invoke another Bundle in the same turn when the current user request explicitly requires more Design results; each invocation remains attached until terminal settlement. Otherwise it recommends another Bundle only if the next move remains open and the completion result carries current clarity. A real user-input gate ends the turn. Gap assessment never overrides a direct result request, authorization to use reasonable defaults, or a rejected method.

### Flat Bundle catalog and Kit composition

Bundles form one logically flat, searchable library. Membership is many-to-many:
a library Kit binds stable Bundle identities without creating another Bundle.
`kit.yaml` alone owns the ordered bindings. The runtime renders one model-facing
catalog from the loaded Bundles; Mindset prose does not maintain a second list.
Each binding preserves its runtime name, optional configuration and relationship
mappings. Duplicate runtime bindings and genuinely
unresolvable execution dependencies are diagnosed by the compiler.

The library stores one current saved state per identity. Editing updates that
state in place; an explicit Copy creates an independent identity and preserves the
original. Saved edits apply to new consumers without a publish, version bump or
remount operation. An upstream version can remain as provenance; local edits do
not claim a new upstream release. Internal revisions/hashes support concurrent
saves and cache invalidation, not a user-facing version registry.

A project materializes the complete selected Kit and its mounted Bundle trees in
`design_kit/kit/` and `design_kit/bundles/<identity>/`. Methods, schemas, validation,
Panels and resources all resolve from those project files. A library change or
removal does not mutate existing projects. Kit copies in the library still share
Bundle bindings; project initialization copies the complete closure, which is a
different operation. Binary resources, nested files and existing provenance are
preserved. Native executable contributions remain installed provider capabilities;
copying content does not install or authorize code.

Studio saves can retain incomplete definitions. Preview or execution reports the
specific missing or invalid input needed for that operation; unfinished authoring
is not forced through a publication workflow. Complete Kit transport includes its
Bundle closure. Import/export and local editing are separate from product npm
publishing and public-source synchronization.

The unit of migration is a distributed Bundle on a compatible runtime.
[Bundle portability](bundle-contract.md#bundle-portability) defines the boundary
between domain declarations or artifact scripts, shared runtime primitives and
project inputs. A Kit composes these units without supplying hidden defaults.

### Common Bundle requirements

Every Bundle provides the semantic equivalents of:

- `SKILL.md`: model operating instructions and close-out evidence;
- `skill.yaml`: identity, labels, execution policy, explicit presentation selection or `none`, and required capability identifiers;
- a persisted-state schema;
- state and completion validation, plus optional artifact-local validation run by
  the Producer or an exact-path delegated Worker;
- optional ordinary `.mjs` scripts under that Bundle's `scripts/` directory for
  domain generation, validation, normalization, or repair performed by its Producer.

The standard content representation uses `schema.yaml` and `validation.yaml`. These are Harness-safe translations of the SDK responsibilities, not claims that the SDK uses YAML. A translation is acceptable only when its observable state, defaults, invariants, validation timing, and failure behavior match the source semantics.

Presentation, execution, and artifact files are conditional rather than universal Bundle slots.

## Panel model

An interactive Bundle selects exactly one presentation mode: `native`, `declarative`, or explicit `auto`. A Kit may contain different modes without changing its design data or execution placement.

A Bundle may omit `presentation` or declare `presentation.mode: none`. Both mean no panel; the loader normalizes omission to `none`, the host omits its panel tab, and the server uses a bounded generic summary for model context. Auto presentation is opt-in, not a fallback for an omitted declaration or a missing native renderer.

### Prebuilt React panel

A Bundle with `presentation.mode: native` references a versioned client-panel
contribution registered by a separately installed provider plugin. The Bundle
owns its Skill Body, schema, validation declarations, delegation schemas,
ordinary scripts, and artifact procedure. The provider owns only the compiled
native presentation and its UI hydration/dehydration. Generic Core supplies
Bundle-scoped files, confined script execution, generic delegation, validation
plumbing, and atomic publication without interpreting Bundle domain fields.

The official Web App Kit's members are declared in its [exact Bundle mount list](../packages/skills-web-app/kits/web_app/kit.yaml). Their active presentation modes are determined by their exact loaded manifests, not by a fixed Bundle or native-panel count. Declarative migration and installed-package parity remain release acceptance items; delivery status belongs in the [standalone roadmap](standalone-roadmap.md).

A Bundle using native presentation does not require `panel.yaml` or `renderer.md`. Its manifest names the required trusted contributions. Kit publication fails when a contribution is absent, incompatible, or registered for another Bundle authority. Native presentation never silently falls back to the declarative interpreter.

### Declarative panel

A `declarative` Bundle provides `panel.yaml` and may provide `summary` in `skill.yaml`. The generic compiler validates the panel and any explicit summary against the Bundle schema and the Kit catalog before publishing a version. The generic client interpreter renders the panel; optional summary rules produce derived model context, not a separate authoritative Design File or KAG source. Omitting summary does not block Bundle loading, execution, Panel save or publication: Agents can read original Design Files as needed. Invalid explicit summary declarations still fail validation. Legacy `renderer.md` is readable during source migration but cannot coexist with `summary`; new content uses only the manifest block.

The declarative interpreter is a runtime default, not an author-configurable
choice: `skill.yaml` needs only `presentation.mode: declarative`. Native
presentation still requires an explicit trusted contribution id. Bundle
capability descriptions are authored once in `SKILL.md` frontmatter; Studio
and Agent routing use that source without a second manifest description.

This is the default path for user-authored Kits because content versions contain no executable code and can be validated and hot-loaded. A missing component, field path, cross-panel reference, renderer source, or required driver rejects the candidate version rather than producing a partial panel.

Official future Bundles may also use declarative presentation when the component library expresses their interaction faithfully. Being official does not imply native presentation, and being declarative does not imply third-party ownership.

### Generated panel

An `auto` Bundle declares neither `panel.yaml` nor `renderer.md` and does not
name a renderer. The system generates a validated A2UI presentation from the
Bundle's output schema and current design artifacts using the shared component
catalog. Generated UI is data, not permission to execute arbitrary frontend
code. Until a usable specification is ready, the panel exposes an explicit
generation or unavailable state with read-only source access. Generated
presentation does not change schema validation or publication authority.

## Foreground design loop

The main Agent follows one host-neutral, user-directed, gap-driven loop. It helps the user think by exposing contradictions and the root evidence gap, express the product through the most useful available aid, and align only on explicit decisions or persisted Design evidence. Questions, research, modules, flows, and visual work are alternative aids rather than mandatory stages. Silence, an old artifact, and the model's own assumptions are not alignment.

The shared host prompt owns request precedence, authorization and rejected methods, the causal U/S/T evidence model, and post-Bundle close-out. It traces weak downstream structure or testability to the earliest missing evidence rather than routing mechanically from the lowest score. The Kit Mindset calibrates domain evidence and declares who chooses the next action. The supported `run_mode: interactive` leaves that choice with the user. A Bundle owns its production method, validation, and handoff. Host-specific phase routing, response markup, suggestion buttons, and development-mode transitions do not belong in this shared prompt.

While a foreground Bundle awaits its declared handoff, ask for the edit or decision that belongs to that Bundle. The user can ask a question or switch to other work while the original handoff remains pending. A `user_continue` decision resumes that Bundle. Once it completes, if the next action is open, weigh current design gaps, project revisit agreements, relevant review findings and scenes together. An explicit deferral such as “decide the approver after the prototype” retains its subject, source and condition in the project Journal. Other pending facts remain with their owning design records. Offer each useful action once and retain its actual execution route.

## Execution and lifecycle

Each invocation resolves `execution.mode` once: `subagent` (the default) uses
an isolated Producer attached to the calling main-Agent turn; `main` runs the
same Bundle in that existing conversation. The executor reads the selected
Design Project, authors the Bundle working copy, validates and repairs its
work, and settles publication through Design System operations. In main mode,
the initial tool returns `in_progress` with the scoped method installed;
`design_publish`, not the end of the main response, establishes settlement.
Placement changes neither output contracts, file permissions, optional Worker
fanout, logs, validation nor handoff. It cannot change during an invocation.
Unsupported placement fails explicitly rather than silently switching modes.
Workers retain exact-artifact ownership, never canonical JSON or publication
authority. Foreground work remains attached until the executor, its children,
and settlement reach a terminal outcome; it never becomes detached advisory
work. The manifest declares real human interaction points such as `must_edit`
or `user_continue`, not a Worker topology.

Where DSH provides its native todo projection, actual Bundle admission and
settlement update that projection directly in the captured root Session. This
does not call a model, inject a message, create another task store, or replace
the existing execution/Panel authority. Only a completed publication marks the
owned item complete; main-mode preparation, a user handoff, failure and
cancellation retain an unfinished state. Other owners' todo items are preserved.
Selecting a Kit and updating its native progress projection do not restrict the
Host's todo tool. Ordinary planning and development retain their native tools
and permissions. An active Bundle keeps its declared execution tool scope;
settlement or cancellation releases that scope. Progress projection adds no
further restriction or model call merely to mirror Bundle progress.
Progress updates reread the current list, preserve unrelated work and manual
changes, and do not restore a removed item. Progress projection does not change tool availability
between the Host's schema capture and execution.
The invocation's native progress ownership is also released at a new turn,
direct user input or changed project.

The selected project's existing logged Design-state context supplies its exact
managed roots and Bundle owner routes. Ordinary Host writer schemas and their
native executor remain unchanged. An active Bundle's own scoped writer remains
available. The existing mutation guard still rejects forced ordinary writes to
managed files; it does not silently substitute a Bundle invocation. Ordinary
authorized source, notes and project-local Kit edits retain their Host route.
The owned `run_design_skill` description makes bounded saved-file revisions
explicit, including a single note or wording correction outside an active
Bundle. DSH supplies current human text and answers in order. A self-contained
request needs only the owner's name and applicable routing parameters.
The Bundle name selects its part of the request. The Host supplies accepted
findings for the claimed target independently of any caller supplement.
Resume an unchanged plan with its exact action alone. Keep the current request separate from bounded earlier human evidence.
An adjacent Design turn with execution or a matched answer can supply background.
On first creation, the preceding unassigned request can supply the brief even
without a discovery tool call or an agreed project name. If creation fails on a
duplicate name, opening the existing project requires its own user intent.
Keep earlier input separate from the current request. Fit excerpts into the
6,000-character background budget and reserve current entries in the eight-message
assessment window. When material is omitted, scoped agents can page through the
captured original with `read_design_context`. At initial creation this can also
cover one more completed unassigned turn behind an intervening message. Consult
it only when the current request continues that work. The source digest tracks
changes to omitted text without embedding it in every prompt.
A changed selection cuts off earlier work, even for the same name. Historical
evidence cannot start work or restore a withdrawn instruction. Use the latest
correction in execution, review and assessment. Repair a verified omission within
the original authorized task through its owner. Assessment alone grants no write. For new assignments and plan revisions, use `supplement.earlier_decisions` for the still-relevant
original goal, choices and limits not already supplied by saved context or claimed
findings. Preserve their wording without copying unrelated history. Use
`supplement.coordination` for additional assignments, dependencies
and remaining repairs, and `supplement.evidence` for external findings or
a reconstruction brief. Omit material already available to the recipient.
Preserve exact user values and unrelated saved content. When deriving a delegated
task, preserve the meaning and scope of source terms, conditions and exclusions;
an unconfirmed interpretation remains open or a stated reversible assumption.
Integration checks the affected behavior against the governing source decisions,
not only consistency among derived outputs. Supplementary context alone cannot replace
a pending plan. An authorized revision uses `revise_pending: true`. Continuing
the existing plan uses its current action route without new instructions.
An older `missing_context` string only adds context. Older calls with a
nonblank `brief` retain their original revision semantics.
Dispatch and foreground review read the same assignment.
Use the Host's turn order and project-entry receipts to pair each native
answer with its original question once. A project change ends the previous
pairing and control scope. Retain a direct request that opened the new
project in that turn. Review and assessment may cite bounded history.
Only current input or a matching claimed action authorizes execution.
Recover interrupted main work only for the same project selection revision.
When an accepted action identifies findings, use the matching report and
target references. Never infer a report from a finding ID alone.
The original human request owns scope; model-authored routing labels do not
create authorization or a persistent cross-call restriction. The optional
`user_request_scope=multiple_bundles` schedules automatic review for work across
owners, including necessary prerequisites. Legacy `one_bundle_only` calls remain
accepted without locking later calls. The main Agent preserves explicit user
limits through save, assessment and continuation. If a new executor needs limits
from an earlier turn, carry their necessary original wording in the existing
`supplement.earlier_decisions`; do not replay unrelated history. For cross-Bundle
work, give each owner its part and track remaining work from actual results.
A main-mode skill occupies the caller until handoff, so its invocation runs
separately from other dispatches.

In DSH, an executor that cannot finish uses the existing settlement tool with
`design_publish({action:"failed", diagnostics:[...]})`. Concrete diagnostics
are encouraged; an omitted or empty list still records explicit failure without
inventing a cause. This terminal receipt does not publish a complete design or
run completion validation. The existing failed invocation audit/outcome retains
working files, earlier publication checkpoints and available errors, and the caller receives an
incomplete result. Failure does not roll back a live artifact already changed by
the working copy. Main and subagent placement use the same action. A normal
native `turn/end` describes the conversation, not domain success; an explicit
failed receipt takes precedence over automatic publication. Without an explicit
settlement, the existing subagent manifest default remains unchanged. The Host
does not infer this action from final prose, a script exit code or an absent
Worker receipt. Worker completion provenance and Producer script/validation
results describe separate evidence boundaries.

Companion uses its existing native finish tools with `outcome:"failed"` for the
same failure outcome. Its operation mapping guides the executor, or the existing
caller-settlement route, to report that outcome rather than leave only failure
prose. The adapter's parameter spelling does not change publication semantics.

An ordinary Bundle script is executable only through the Host's confined
`run_skill_script` capability. The Host binds it to the active, version-pinned
Skill `scripts/` directory and supplies literal argv. The selected executor names either
a small structured input or a project file; the Host transports file bytes to
the process internally and can write successful generated output directly back
to an explicit Bundle-owned path. Scripts never receive Design Files or Git
authority. The selected executor inspects compact receipts and diagnostics and repairs
failures through its Bundle-scoped WorkingCopy.
Exact-path Worker assignments are explicit generic delegation calls authored by
the selected executor from the Skill Body. The selected executor chooses task decomposition and
concurrency, while Core only binds the requested artifact identity and path,
tracks the native attempt, and returns a file receipt.
DSH also accepts an explicit `file_worker` on a new or revised
`run_design_skill` engagement: the caller supplies the artifact kind, stable ID
and exact owned path from its authorized assignment or saved reference. This
does not infer a Worker from prose, file count or an artifact reference alone.
The same bound Worker runs before the selected executor's first model step,
using the current human request, caller brief and existing Bundle resource
entry. Its actual result then enters the unchanged integration, validation and
publication lifecycle. Main placement stays in the existing conversation;
subagent placement retains its Producer. Only the automatic initial dispatch
runs once. Later explicit delegation or serial repair uses the existing attempt
and receipt boundaries, without reusing a success merely because its path
matches. A failed Worker preserves the files and its diagnostic for ordinary
executor recovery; cancellation does not start a subsequent model step.

The shared runtime supplies the calling Agent’s task plan separately from Host-observed current-turn human input, current Bundle state, complete Kit-projected Design state, exact version-pinned resources, and a project-wide read/current-Bundle write capability to the selected executor: the isolated Producer in subagent placement or the existing main Agent in main placement. Validation diagnostics return to the Agent that can repair the rejected material: artifact-local diagnostics return to the same delegated child, while integration and completion diagnostics return to the selected executor. A failed child is only an observation; the selected executor may repair, delegate again, proceed serially, revise the plan, or report a real failure. The main Agent cannot bypass Design persistence with Host filesystem or shell tools. Current-turn human input is preserved in arrival order, including multipart text, steering, and successful native question answers matched to their logged question call. Direct text and free-text answers remain verbatim; the question is Agent-authored context, while selected labels and custom text are the human answer. Later answers can revise an earlier request. The caller plan must not replace or reinterpret explicit human requirements; current Design Files supply saved facts, which remain revisable when requested. Other-Bundle requirements provide coordination context, not cross-Bundle write authority. The DSH adapter reads those messages and matched answers after the current turn start; it does not substitute previous turns, generic tool output, plugin notices or generated summaries. Native question selections are not promoted into direct continue commands. Exact continue-control matching and accepted-advisory claims retain their separate existing semantics.

Ordinary DSH knowledge queries bind the calling Agent to its selected project through native ancestry, including Producers and Workers. A first bounded query does not require the model to copy Host-known project or graph pins. The result supplies pins for pagination or a task intentionally bound to that snapshot. Explicit foreign/stale pins, unpinned continuation, project changes and read races still fail at the query; absent knowledge never blocks unrelated design work.

In the current Web App Kit, Page Design owns the page map, visual language and prototypes. Before generating HTML, it records the shared shell, logo, ordered navigation targets and component treatments in `common_spec`. The visual values for color, type, spacing, radius, shadow and motion live in `config`. New designs set `common_spec.source` to `page_design`. Unrelated edits preserve legacy provenance. Existing projects and custom Kits can still use the standalone `design_style` Bundle.

For a new design, Page Design publishes the map, visual configuration, generated `tokens.css` and `DESIGN.md` with one validated, high-fidelity page. The user can try this page, adjust its appearance in UI Style or stop there. Only the existing `user_continue` action (`execute_plan`) requests the remaining pages. Saving a style adjustment leaves that choice open. On continuation, Page Design reads the latest saved decisions, reuses the sample identified by `sample_page_id` and completes missing or affected pages. Explicit reconstruction follows the observed product through completion without this planning pause.

Page authors own the page map, evidence references, and which Pages require generation or replacement. Each Page keeps its accepted HTML path in `artifact_file`; one Producer publication versions that reference and its file together. The Producer may delegate independent Page files. Each Worker writes and validates its exact path; the Producer consumes the file receipt and obtains compact hotspot bindings through the file validator rather than reading the complete HTML again. It then updates canonical refs and remains responsible for cross-Page consistency and completion. A failed or running replacement leaves the previous authoritative prototype visible. Queued, running, and cancelled states are Host lifecycle observations projected transiently to the Panel and never form a generic revision ledger.

The Page Producer gives each optional Page Worker the same resolved visual tokens and `common_spec` together with the Page map, assigned functions, and relevant upstream evidence. The Producer can generate the same Pages itself when delegation is unavailable. Each Page is a complete, self-contained HTML document. Shared-layout pages implement one shell with consistent navigation items, labels, order, logo, layout direction and component treatments. Pages with `uses_shared_layout: false` use their own layout and reuse the visual tokens and assets. The common spec guides each page without requiring templates, fragments, slots or nested shells. The file validator checks document structure and declared hotspot bindings. Comments and raw-text elements do not count as interactive markup. The Producer reviews visual fidelity, shared-shell consistency and working interactions in the browser.

`handoff: must_edit` pauses after persisted production. The authoritative panel save commits the edited state and does not return success until that exact version-pinned handoff is recorded as consumed. An exact retry after a post-commit persistence failure reconciles the existing commit and missing consumption idempotently. The client may open a following main-Agent turn to reassess the saved diff and recommend the next action, but the main Agent does not call the same Bundle again merely to release its gate. `handoff: user_continue` exposes one server-owned action whose Host-owned conversation interaction and accepted conversation command resolve to the same pinned continuation. Bundles declare a handoff only for an actual required interaction, not as a proxy for reviewing a proposal. The Bundle method owns the distinction between pending work and legitimately completed or deferred work; existing completion rules validate their declared output contracts. A new invocation alone is not a reason to force another user action. The workspace projects that real Runtime gate from the current Git publication and DesignJournal authority; the client never infers it from Bundle JSON stages. A Bundle panel never renders a second resume control.

For an ordinary successful publication of a new `user_continue` handoff, the DSH tool receipt directs the Agent to briefly report the saved result and finish its turn so the existing Host action can appear. It does not ask the Agent to recreate that confirmation through a native question. A rejected same-turn retry gives the same recovery guidance; native question answers do not acquire continuation authority, and newer direct user instructions retain their existing handling. Pending publication recovery keeps its specific recovery instructions.

A Panel save updates a pending plan's content pin without settling its explicit continue action. System-record-only commits do not replace the preceding Bundle publication: the store verifies unchanged Design evidence, ancestry and absence of a newer Bundle publication before reusing its authority. Actual content changes, newer executions and completion retain their existing conflict and lifecycle checks.

In DSH a direct continuation and its explicit retries refer to the same plan, even after the one-shot tool hint has been consumed. Before starting, the executor compares the target Bundle's working JSON and artifacts with that publication. Formatting alone and drafts in other Bundles can coexist with the action. A divergent draft remains editable and cannot enter the accepted run or its audit commit.

Returning an existing handoff is an observation, not a new execution or save.
The controller marks that call's result `existingWait`; the tool leaves the
current turn open and does not register a new same-turn continuation wait.
It explains how a currently authorized revision uses `revise_pending`, while
questions, pauses and bare acknowledgements retain the saved design and handoff.
This result metadata does not add a Journal state or infer intent from message
text. A real resume may publish a new wait under its original invocation id;
that result retains the normal pause and continuation boundary. Prior publication
evidence cannot certify a new save by a call that only observed the old wait.

A newly claimed advisory action is authorized work, not acknowledgement of a
prior Panel save. The saved-state acknowledgement shortcut must not complete
that action or its receipt without execution. This distinction preserves the
existing exact must-edit consumption check; it does not grant an unclaimed
notification authority or consume an unfinished gate.

When a recovered repository no longer contains a Journal-pinned publication,
the missing canonical blob is an unavailable historical fact, not a failed
current-content save. Handoff reconstruction verifies the original Agent
publication and each Panel revision needed to prove the earliest release before
reading its diff. Missing history leaves that old authority unproven: preserve
the Journal, allow ordinary current-content saves, and never substitute a later
save for the missing release. Cancellation, selection guards, actual Git failures
and publication compare-and-swap remain unchanged.

Validation occurs inside the selected executor's lifecycle, in either main or subagent placement. Working-copy edits are visible filesystem facts but are not a publication. An optional Worker repairs and revalidates its exact artifact before returning a file receipt. The selected executor integrates that receipt without re-reading or retransmitting large artifact bytes merely to record completion. It reads a landed artifact only when its content is a real input to downstream synthesis or repair, and otherwise uses file-path scripts for compact validation or metadata. At publication, the trusted Provider contribution's `preparePublication` operation first normalizes state and materializes deterministic or Host-owned artifacts without writing Design Files; schema, state, completion, ownership, and cross-Bundle validation then evaluate that prepared write; private dependency pins and the project revision are rechecked immediately before the atomic commit. Validators report facts and repair targets without choosing delegation, retry, or regeneration policy. A handoff gate controls continuation of the existing workflow; it never prevents a new user instruction.

The main Agent's generic filesystem or shell tools do not grant Design write
or publication authority. During a main-placement invocation it uses the same
scoped Design operations as a Producer: selected-project reads and
current-Bundle working-copy mutations. Optional Workers receive one exact
artifact path plus declared evidence tools and resources. The Design System
validates and commits the executor's accepted publication beneath the selected
Design Project; the Agent Host working directory is neither Design ownership
authority nor a fallback path.

Model reasoning is not user-facing design output. Hosts may retain provider reasoning blocks in their durable execution log and developer trajectory, but the ordinary conversation renders only final text, tool activity intended for the user, Design progress, and explicit advisory output. A provider response that places reasoning markup or an internal planning transcript inside an ordinary text block violates the model-adapter response contract and is rejected or normalized at that provider boundary; Bundle prompts and UI components do not guess at leaked reasoning.

## State, events, and versions

Design Files are the authoritative state of the designed product. Each Bundle owns its canonical JSON and related artifacts. Large artifacts remain files referenced by canonical state rather than being duplicated into session events or panel payloads.

Reusing a Bundle definition never shares runtime design data. Canonical state, transient working copies, and artifacts are isolated by project or session, exact Kit version, and `bindingKey`; the global Bundle identity addresses behavior and content, not one shared instance of product state.

Runtime paths, panel routes, and state mutation events address the Kit-local instance by `bindingKey` and also carry the qualified Bundle identity and version for provenance. A binding key remains stable across compatible Kit upgrades. Changing it is an explicit remove-and-add operation that requires a reviewed state migration; it is never interpreted as a transparent rename.

Authorized Design invocation uses the Host's existing permissions and user intent. Concise progress updates orient the user, but their exact wording or placement does not authorize or gate execution. Historical Bundle restoration reuses the user's existing restoration authorization. Its preview and current working-copy/base checks protect actual content; no model-supplied authorization boolean is required. Ask only about an unresolved choice to discard unpublished user changes.

A failed or refused operation is reported truthfully but does not by itself end the entire user turn. Existing authorization permits diagnosis and repair of known failures and continuing independent requested work without a new human message or selection. Actual Host permission refusals, user cancellation and declared handoffs remain binding; another tool or Host is not a permission bypass. An unknown submission result must be reconciled with authoritative saved state or receipts before deciding on another attempt, never assumed uncommitted and automatically replayed. Findings alone do not authorize an additional persistent result outside the current request.

The Agent Host log is the authority for conversation execution and model-visible interaction changes. Design System state does not require Host-specific Session event types or projections. The authorities for the five former DSH custom events are:

| Former event | Current authority |
|---|---|
| `design/project-selected` | The binding store's active `{hostProvider, conversationId} → projectId` record |
| `design/project-unselected` | Absence of an active record, with the binding store's own durable replacement or removal audit |
| `design/project-loaded` | A derived snapshot read from the active binding, `project.json`, exact Kit version, Design Files, DesignJournal, and knowledge provider |
| `design/kit-selected` | An audit DesignJournal fact recording the exact Kit identity and version checkpointed in the selected project's `project.json` and Git history; selection authority lives in the project pin |
| `design/changed` | The validated Design Project Git checkpoint and its DesignJournal change reference |

The DSH provider records model-visible Design context through standard `agent.inject()` inbox and Session behavior. When Bundle policy or the Agent requires an in-turn blocking native ask-user interaction, the Host Provider exposes `ctx.userQuestions`, whose question and answer use standard tool call/result logging. Persistent asynchronous continuation instead appears in the plugin continuation UI; accepting it submits an ordinary logged user turn. Durable advisory dispositions belong to the project; acceptance may submit a separate ordinary instruction to the main Agent. `report_design_clarity` validates ordinary report content and project/version input, saves the project record, and returns it through the ordinary tool result. It does not authenticate its caller by reverse-searching the Host log. The Panel reads that same current record. Project records travel with Git; native conversation execution remains the Host's responsibility.

Selecting a Kit initializes the project's own complete definition tree and
records the source identity in project metadata. Later reads use that tree,
including after restart; they do not fall back to newer library content. When
opening an older project without this tree, its actually retained exact closure
and overrides may initialize it once. Missing or corrupt source is reported
explicitly instead of inventing a replacement.

Updating a project's definitions is ordinary Agent work over its project files:
compare the current library with project content, preserve user customizations and
saved facts, edit the required files and check the affected Design Files. Existing
file and Git operations provide persistence and history. This does not introduce
an upgrade wizard, separate migration transaction or a universal migration gate.
A saved project definition is used on the next read/invocation. An active invocation
must not combine methods from one definition with schema or resources from another;
real concurrent changes are reported at the existing consistency boundary.

Design Files, artifacts, Git history, and DesignJournal catch-up use a recoverable ordered protocol rather than a cross-store transaction. A Bundle settlement validates and commits Git, then appends the matching DesignJournal change reference before reporting success. Journal settlement failure fails the execution while the Git checkpoint remains authoritative and recoverable by retry or later reconciliation. A process crash or asynchronous persistence failure must not make an uncommitted worktree state authoritative. Reads and writes remain confined beneath the Design Files root even when hostile symlinks or path components are present.

Pure content may reload without restarting the Harness process after a complete candidate is validated. Changes to compiled React panels, Producer contributions, artifact code, dependencies, exports, or plugin composition require a rebuilt plugin and the lifecycle restart required by Harness.

## Grounding, reflection, and alignment

The DesignGraph is an AI-maintained design knowledge graph. Its entity and relationship types are open, namespaced Design System identifiers rather than a closed product schema. A Kit may declare mappings for structured Bundle records, while a free-canvas Bundle may introduce additional types for diagrams, tables, annotations, and their design relationships. The generic runtime owns only identity, evidence, lifecycle, provenance, revisions, and bounded mutation and query semantics.

The DesignGraph does not duplicate the complete design process. Agent steps, tool calls, worker attempts, ordinary chat turns, temporary candidates, and user-interface activity remain in the session, workflow, or telemetry logs. A process fact enters the graph only when it has durable value for a later design decision, has a stable evidence or product anchor, or must participate in impact, contradiction, coverage, or lifecycle analysis.

Graph syntax is generic; design semantics are Kit- and Bundle-owned. A Grounding Agent may infer additional evidence-anchored entities and relationships while reading scattered Design Files, but every mutation retains its producer, source revisions, confidence-bearing properties, and stable Design System ids. Rich source artifacts such as BPMN, HTML, visual tokens, documents, free-canvas diagrams, and complex matrices remain in their owning Bundle and are referenced from graph records.

`DesignKnowledgeService` is a Design System capability, not a second product-design authority. Native Design Files remain the facet authorities. The project's portable knowledge archive preserves AI-maintained relationships, findings and source references; its project journals preserve explicit human accept, reject, defer and supersede decisions. These records travel with Git. The local graph database and vector index can be discarded and rebuilt from those files and native design sources; they must not be the only place an accepted insight or decision exists. A cache must not silently overwrite a Git-restored project archive with newer machine-local data.

G/R/A, impact analysis, and the Alignment Workspace use bounded provider-neutral reads such as query, trace, and impact. A separate projection/materialization lifecycle owns graph deltas, rebuild, and decision projection; it does not expose mutation authority to review profiles. Studio remains a separate catalog, current-source editing, validation and preview capability; Studio-level advisory profiles may consume Design Knowledge without making the Studio repository part of the graph. Raw SurrealQL, Cypher, database record ids, and provider-specific indexes never cross the knowledge API. The experimental default local provider is LadybugDB's Node WASM build, with one persistent database per Design Project under its external runtime state root. It must pass the shared provider conformance suite and real Node 22 Linux, macOS, and Windows gates before the experimental qualifier is removed. Ladybug Native is an optional compatible-host optimization; SurrealDB remains an optional future provider rather than a fallback after failing the initial embedded transaction and current-host packaging gates. A configured Neo4j provider may serve remote team deployments. Provider changes are explicit pause, export, import, validate, switch, and resume operations. There is no silent fallback, dual writer, or dual authority.

File projection and complete semantic publication have separate read guarantees.
An embedding failure does not invalidate already projected source facts. Ordinary
Companion Knowledge context and pinned queries may expose a source-only view of
one existing provider revision after comparing every projected entity and relation
with the complete pinned source set through the original projection rules. Equal
node checkpoints alone do not prove that a projection completed. Empty,
incomplete, mixed, or stale projections remain unavailable. This read creates no
projection, publication pointer, or alternative graph authority.

Source-only context reports its original source checkpoint, graph revision,
bounded coverage and the unchanged Knowledge status. It includes file-derived
records, explicit references and literal-text evidence; it excludes semantic
candidates and other non-file interpretations. A semantic maintenance failure
remains `failed`, and an older latest-complete publication keeps its original
pins and freshness. Ordinary source availability never marks semantic publication
`current` or relaxes the complete-publication guard on advisory review capture.
The derived read basis travels with Companion query pins so a source view cannot
silently become a mixed or complete view after later publication. Existing
unqualified historical queries keep their read contract and are identified as
historical snapshots, without asserting current semantic completeness.

Grounding, reflection, and alignment are the three advisory review profiles; impact analysis supplies affected-context discovery:

- Grounding checks cross-file consistency. It requires a governing Design File fact and a second facet that contradicts the requirement or ends without the required effect or an equivalent handoff. A missing keyword alone is insufficient. The governing fact must determine the repair without prescribing additional product choices; the affected owning Bundles remain the only normal write path.
- Reflection checks whether consequential design choices rest on doubtful domain knowledge, industry practice, regulation, market facts, or external product behavior. It recommends bounded investigation only when external evidence can materially resolve that uncertainty; the main Agent chooses a suitable Bundle or host-native retrieval.
- Alignment identifies consequential product decisions that remain genuinely ambiguous and can be resolved only by the user. The main Agent chooses a suitable Bundle or host-native questioning; the review does not own question or answer state.
- Impact analysis selects the affected graph neighborhood after a change.

All three review profiles investigate the pinned Design Project checkpoint with read-only file and Git tools. They do not depend on prompt-injected file bodies or KAG availability. A Design State summary or KAG query may accelerate discovery when available, but every finding is verified against published Design Files. KAG does not establish decision authority. Review Agents have no graph-write tool; optional evidence-backed relationship observations are returned through the review result and validated by the runtime as described below. The profiles have no shared issue taxonomy, owner-arbitration phase, aggregate review transaction, or inter-loop state machine.

Grounding's affected-owner choices come from the same immutable evidence capture:
the pinned Kit's Bundle bindings intersected with Design Files actually present
in that commit. A partial publication Journal is not the complete owner catalog.
The native input, output schema and final parser use that same derived set;
unknown or fileless Bundles remain unavailable as repair targets. The set names
owners of possible corrections, not permission to write their files. Each
Grounding correction names at least one affected owner through the existing
normal Bundle route.

Each completed profile analysis projects one advisory per independently actionable
matter. Evidence and multiple owning Bundles for the same matter remain together.
The result is persisted in one `design/advisory-review-published` Journal fact:
original result identity and digest, original finding count, shared input pins,
and independent child advisories. Empty and fully suppressed results still have
this publication receipt. Replaying the same result preserves existing decisions
and action receipts; conflicting content for its identity fails. Shared profile,
result and input fields are stored once and strictly restored before folding.
The existing record/snapshot bounds and torn-final-line recovery still apply;
a failed batch never publishes a prefix. This atomicity belongs to one analysis,
not a transaction across the three independent G/R/A loops.

For late results, the publisher compares explicitly cited JSON Pointer values
in committed Design records at the pinned revision and at publication. A changed
value makes that finding historical. A citation of a complete collection depends
on the entire collection. An unrelated edit outside the cited value, an array
position or an unverifiable locator cannot establish this change. No meaning is
inferred from notes following a locator. The same publication keeps the original
finding, fingerprint and count. Its optional `historicalOnlyIds` excludes those
children from the inbox and duplicate matching without recording a decision.
A normal later review may report the matter again. Current readers accept old
records. Older strict readers cannot open records containing this field.

New publications never implicitly replace earlier unresolved independent matters.
Legacy aggregate cards retain their last-per-profile selection before status
filtering, so dismissed successors do not revive old pending cards. Upgrading
between publication and completion retains an identical legacy card and its
original disposition rather than splitting history during replay. Exact duplicate
filtering respects current pending/unfinished accepted work and recorded deferrals
or rejections. Official item references can identify a finding inside an older
aggregate; unknown bindings are not guessed. This is not semantic deduplication:
reviewers still check current evidence, and computation reuse retains its separate
input/evidence identity. No extra model pass or continuous validity polling is
introduced. A changed global revision or an empty later review does not prove an
older matter resolved.

These profiles produce bounded reminders and suggestions. They never silently rewrite authoritative design state. After a human accepts a recommendation, the host submits its acceptance instruction as ordinary user-authorized input to the main Agent, which uses the normal Kit, Bundle, validation, and persistence mechanisms. Inferred relationships remain marked as derived with their method, model or rule version, confidence, sources, and input revisions.

The model-facing advisory read preserves findings, references and the current
disposition for every action kind. Until the advice is accepted, it omits the
stored acceptance instruction and follow-up candidate catalog; reading cannot
assert acceptance or initiate the proposed work. DSH and Companion use the same
read projection. The stored publication and ordinary user-directed conversation
remain unchanged. Accepted advice retains its existing receipts and execution path.
Before selecting an Alignment follow-up, combine the current evidence, honor
settled answers unless explicitly reopened, and check each option and
recommendation against the remaining constraints. A recorded choice is final.
The selection uses the read revision to detect changes to the same acceptance,
Design or Kit. Unrelated decisions and review receipts may advance the Journal
without invalidating that read. An identical retry returns the original result.

Acceptance authority is independent of notification transport. In DSH, the
ordinary execution tool atomically claims the accepted action before starting
its Bundle. The controller recognizes the current project's Journal entry only
when its action is running with that effective invocation and exact Kit/Bundle
versions. An explicit revision can then start new work over an earlier
handoff; it does not acknowledge or consume the old gate. An ordinary background
notice, an unclaimed acceptance or a failed/completed attempt grants no such
authority. Retrying a failed action uses the existing claim protocol and logical
invocation. A separate user-continue action requires its own human confirmation
of the still-current published gate. Ordinary Host turn boundaries do not revoke
a confirmed operation. No notification is relabelled as a human message.

`ground.json` and `accepted-assertions.jsonl` are migration inputs, compatibility exports, or temporary file-provider storage only. They are not required project files and do not remain online authorities beside a graph provider. A provider-neutral archive may contain a manifest plus entity, relation, proposal, and decision records for recovery and migration; agents never maintain that archive as the live graph. Proposal decisions bind both the source-provider revision reviewed by the human and a provider-neutral proposal digest. Import validates the digest, remaps provider revisions explicitly, and preserves Design System identities and journal decisions rather than pretending two providers share revision ids.

Question delivery remains an ordinary main-Agent action. After accepted Alignment or Reflection advice, the main Agent revalidates current necessity and respects rejection and deferral. Optional `review_support: [alignment, reflection]` Bundle metadata supplies non-exclusive candidates, not bindings or permissions. The Agent considers the current catalog and methods, then records a suitable Bundle, host-native question/research, or a reasoned no-action choice. A missing or unsuitable candidate never forces a Bundle invocation. Acceptance grants no Design File write authority: selecting a Bundle resolves one exact current Kit/Bundle/version target and action receipt through the shared journal before ordinary execution. Host-native choices mint no Design write receipt and do not themselves prove that investigation or questioning completed. Grounding retains its affected-owner routing. The advisory subsystem neither duplicates Bundle question state nor branches on a Bundle name.

Only user-provided or explicitly confirmed answers can become `human_confirmed` evidence. Answering a question does not authorize a background advisory profile to modify another Bundle's Design Files.

Independent review history contains advisory/item locators, source pins, recorded
status, follow-up choice/reason and execution status. It omits past machine
findings, rationales and proposed repairs; the complete advice remains in the
Journal and available to the main Agent through the existing review-action read.
All profiles see which pending matters are still offered. When a user decision
is pending or a Host question remains unanswered, omit repeats and repairs that
depend on that answer. Keep independent findings and recheck newly saved answers.
Locators are not verified findings, and a recorded Agent choice is not necessarily
a direct user statement. Reviewers derive findings from current pinned sources,
not a judgment that an old result already covers an issue. Acceptance proves
neither factual correctness nor repair; a host-native question/research selection
alone does not establish completion. Respect still-valid rejection or no-action
reasons; explain the current evidence, explicit reconsideration or source-backed
correction that changes a recorded reason.

Exact pending-item publication deduplication uses the same current advisory
selection as the inbox. A superseded historical pending entry cannot suppress
a new independently verified current finding that would otherwise have no current
card. Historical deferrals and rejections retain their existing disposition
boundaries; a different request id or unrelated checkpoint alone does not reopen
them. Explain an actual reconsideration or new relevant basis in the existing
finding fields rather than inventing another intent or permission channel.

For light and standard advisory preparation, related-source discovery uses the
captured Knowledge project, checkpoint, source checkpoint and revision through
the existing pinned query port. A captured first page is not a whole graph.
Source-file seeds, incident relationships and necessary endpoint lookups use
separate filters; source-file filters must not suppress cross-file edges.
Light follows direct file references; standard may additionally recall explicitly
labelled semantic or Agent candidates. Discovery remains bounded and reports
partial or unresolved coverage. The related-locator model block, including its
instructions, shares the existing 32 KiB Knowledge UTF-8 byte ceiling. Count and
query-page limits do not replace this output budget. Under pressure, retain
complete entries with file references first and shorter peers before larger
ones; skip rather than truncate pointers or pins, mark omitted coverage partial,
and keep later small entries eligible. Oversized required pin metadata follows
the existing optional-Knowledge failure path. Empty/unavailable candidates preserve scoped
source reading and do not prove an absence of dependencies.

Standard automatic-publication review may additionally discover textual
candidates from the changed string leaves of that publication's canonical file,
compared with its prior committed version. It never inherits a previous task's
focus or uses the historical read list to decide relevance. A complete, bounded
inventory of current stable file-projected records supplies unique declared
names. A name mention becomes a bridge only with an explicit owner-qualified
record identifier in another current record; common names alone do not expand
scope. Name matches and textual references remain labelled candidates, not
typed dependencies or findings. Follow at most two outgoing local typed-reference
or owned-artifact steps from those referring records, excluding containment and
semantic transitivity. Keep exact source pointers and ambiguity/partial coverage;
an incomplete declaration inventory cannot establish name uniqueness. Light,
manual and source-unknown entry behavior is unchanged. This discovers locators,
not successful original reads; current blob and range validation still owns reuse.

Companion fits optional locators and original excerpts within a 48 KiB target
for the whole serialized initial MCP text response, counting UTF-8 and JSON
escaping alongside the required method, schema and input. Locator selection is
independent of receipt reuse; complete observed ranges may fill the remaining
space. Skipped ranges are not preload hits and remain available to ordinary
pinned reads. This is optional-context sizing, not a Host compatibility claim or
a restriction on required input: oversized required material stays complete.
Native and foreground full responses carry selected originals in
`evidenceReuse.reads`, with their project, checkpoint, blob and range metadata;
the prompt refers to that field instead of embedding its JSON text. Complete
native-read proof checks the supplied field against the saved request, so a
prompt-only receipt cannot establish consumption of separate originals.
Service-managed executors that consume only prompt/schema retain inline
originals. Both representations use the same whole-response budget and preserve
complete ranges; moving a field alone establishes no model-cost improvement.
Native launch guidance requires successful complete initial consumption before
investigation. Missing or truncated identity is unverified proof, while an
explicit different identity remains a conflict. Neither a wrapper nor a status
read can replace the full native receipt.

Discovered paths extend the existing historical raw-read selector. Previously
observed ranges can be preloaded only after their current Git objects and budgets
validate. DSH official reviewers may also receive bounded first pages from the
current owning file and actual related-source locators, read through that same
immutable evidence capture before their first input. These are partial original
facts, not a complete project snapshot; independent reviewers retain their own
methods, investigation and results. Combined initial originals and reused ranges
share a 32 KiB UTF-8 budget and do not repeat an already supplied range. An unread
locator or JSON pointer alone is neither source content nor a successful-read
receipt. A literal search hit includes the zero-based Unicode code-point offset of its first match on that line. The reviewer can use the bounded excerpt directly or pass the offset to the pinned reader for more context. The original pinned reader still owns source verification and actual
native delivery owns successful-read capture. Discovery is the same with receipt
reuse enabled or disabled, so a controlled reuse comparison varies only that
historical original-text preload.
System starting-point metadata identifies only the actual supplied zero-offset
pages as complete or needing `nextOffset`. The bound reader's description uses
that same availability, retaining Unicode paging, immutable commit authority
and an explicit recovery read. Supplying a page does not establish that it was
reviewed or that other evidence is unnecessary; model decisions to read again
remain an observed result, not a claimed saving from prompt assembly alone.
Neither discovery nor read reuse imports historical conclusions or negative-query
coverage, and neither grants permission to expand the review to every file.

The DSH review index presents committed project files before Kit methods.
Only a complete file index identifies the exhaustive set of paths. A Bundle
binding alone implies no saved project folder. Paged indexes use `list`.
Ordinary loaded resources use exact prefixes and filenames. Within one binding,
sibling directories with identical filename sequences can share a shorter
`sharedFiles` entry. Concatenate the parent, each directory and each filename
verbatim to recover every path. Projected representations and entries with
additional metadata stay explicit. Bundle bindings, project/Kit/checkpoint pins and the full
immutable reader remain unchanged. Paged discovery and resource reads still expose
every original path, representation and read-time hash.

A native Reviewer consumes its complete method, result schema and pinned input
at the start. Companion's existing review read supports an explicit compact
status view for later lifecycle, current source pins, freshness/supersession and
registered native binding checks. That view is not a consumption receipt for the
full request. It never reuses a stale status snapshot, expands implicitly to a
full request, or replaces submission's own currency and binding checks. Full
reads remain explicitly available for recovery.

Exact duplicate filtering belongs to atomic Journal publication, using the same
profile, action and complete item content. The existing filter preserves changed
actions, mixed finding groups and accepted entries. It intentionally does not
promise semantic deduplication of differently worded findings: a possible repeat
must not silently suppress a supported correction. Review depth controls
investigation scope, not historical-result reuse. No history is deleted, no action
receipt is transferred and no semantic issue registry is introduced.

### Media content evidence

Media identity, decoding, model inspection and human acceptance are separate
facts. A file reference, hash, transcript, successful player operation or decoded
frame does not establish that an Agent saw or heard the content. GRA remains
Kit-neutral: inspect relevant saved design facts and obtain bounded media
evidence only when a consequential claim requires it. The native Host owns
multimodal tools and any explicitly selected local decoder; this integration
does not add a model client, upload service or implicit decoder installation.

An inspection binds the existing project, exact committed checkpoint, regular
file path and Git object identity. A live file may supply those immutable bytes
only after a complete streaming object-hash match, with mutation and path checks
retained through decoding. A matching filename or metadata stamp is insufficient.
For evidence revisions, artifacts up to 64 MiB retain their content SHA256;
larger artifacts use the same tagged Git object identity and byte count in the
committed and live projections. This avoids loading a large immutable body just
to identify it, without omitting its path or weakening the currentness fence.
The public Panel content-digest shape remains byte count plus content SHA256.
An identity transition may yield one fresh revision; historical reviews remain
retained. Object identity alone is not decoded content or semantic knowledge.
Derived evidence records actual frame PTS, crop/resize and audio range/transform.
It lives in machine inspection storage outside the Design Project; it is not a
new independent KAG source, canonical design, approval or execution gate.

Reviewers read actual image pixels or use a verified native listening capability,
cite the source time/region and distinguish prepared/decoded evidence from the
scope actually inspected. Sparse frames cannot certify all-frame coverage,
temporal continuity or the whole video; a crop says nothing about pixels outside
it. Missing audio understanding cannot be replaced by assuming subtitles were
heard. Unsupported formats, stale bytes and operation limits remain explicit
coverage limitations. Useful saved-design review continues; no automatic
foreground fallback, policy change, duplicated review pipeline or Design write
is authorized by media preparation. Existing GRA input pins, result schemas,
stale fencing and advisory acceptance continue to own the review.

### Background design Agent execution

Grounding, reflection, and alignment are Kit-neutral capabilities installed with the Design System integration, not Bundles or optional members of a Kit. Their ordinary background runs leave the foreground conversation available and inherit the primary Agent's active model route, credentials, authentication, permissions, and tool infrastructure; the Design System does not select a separate advisory model. Background completion never gates the foreground conversation. When non-blocking background execution is unavailable, only the explicit user choice described below may authorize a one-time foreground review. Their output is advisory and safe to discard or recompute; partial output is never authoritative.

The Design System owns the profile instructions, bounded input and output schemas, exact input pins, budgets, stale-result checks, and advisory projection. A host or standalone runtime owns model inference and its internal model-to-tool loop. The three profiles share host-neutral `AdvisoryDeliveryPort` and `HumanAttentionPort` interfaces so their semantics do not depend on DeepSeek Harness.

Each result names its exact authoritative input revisions. If an input changes before delivery or acceptance, the result is stale and may be recomputed. Selecting or closing a Design Project cancels scheduled or running analysis for the previous selection and clears that Host conversation's derived Design, clarity, scheduler, and advisory views before the new project's checkpoint-pinned evidence is loaded. No evidence, pending advice, or scheduler status from one project may appear as evidence for another. Scheduling, debounce, coalescing, and retry are adapter policies that can evolve through product tuning; the durable product object is the advisory, not a second general-purpose workflow state machine.

An accepted Design Files write and its matching DesignJournal `design/changed` fact mark the latest Design Project revision dirty for detached Grounding, Reflection, and Alignment analysis. The DSH adapter waits until the authoritative change burst has remained quiet for its configured window; a newer revision resets that window and coalesces pending work to the latest target. A healthy running pass remains finite; stale-result fencing prevents an obsolete result from being published as current. Each review reads the published Git commit recorded by its target revision, never the live worktree. Foreground Design production therefore does not block review of the preceding completed revision and its unpublished bytes cannot enter the evidence set. When `run_design_skill` is still attached, its Bundle name and brief are supplied only as transient activity context, not as an exclusion rule or Design evidence; earlier completed content from that same Bundle remains reviewable in the pinned commit. One Bundle publication may cover many files, and several publications in one attached foreground turn coalesce to the latest revision rather than scheduling per-file reviews. Each profile still owns an independent latest-wins loop, explores the pinned Design Files commit with read-only Git commands, performs its own stale checks, and publishes its own result without waiting for either sibling. Raw filesystem activity, temporary artifacts, and uncommitted Worker output never trigger or enter review. Project, Kit, Design, and commit pins suppress only the result whose input became stale. Profile enablement and budgets remain deployment tunables. The Design Core always owns the gap-driven foreground loop.

The scheduler isolates each configured profile run. A Grounding, Reflection, or Alignment failure is recorded as a bounded profile error while the remaining profiles continue against the same pinned input. `/yugoo status` reports the installed profile roster, scheduler phase, last successful publication, and bounded last error; an absent scheduler is reported as unavailable rather than as an idle healthy runtime.

The DSH adapter groups a successful migration or a skill admitted with
`user_request_scope=multiple_bundles` for the attached parent turn. If the
model omits this scope, a second distinct admitted invocation in the same
project and parent turn also groups pending reviews. A lone unmarked
invocation does not defer review. Already started reviews may finish.
In `auto` mode the existing queues keep the latest target for each profile
across long gaps between saves. Only a migration command can precede its
turn. A rejected skill does not start a batch. Child completion cannot
release the parent. Parent completion or cancellation wakes the pending
reviews, including the last successful save of interrupted work. Restore
uses the durable pending targets without persisting a new workflow.
Explicit manual reviews, continuous cadence and the every-publication policy
retain their existing behavior. Ordinary foreground production remains able to
run alongside review of preceding completed design.

Grounding and Alignment use the same authority test: a saved claim establishes
what an artifact says, not which conflicting claim governs. Grounding proposes a
deterministic repair only with a cited user decision or established constraint
that selects its direction. When current behavior demonstrably conflicts and no
governing authority can be established, Alignment retains both source references
and the concrete consequence in its existing question result if a user decision
is necessary now and no safe reversible default exists. Existing rejection,
deferral and current-necessity rules still apply. Saying another profile owns the
issue does not transfer it: independent reviews have no automatic sibling handoff.
A retained Alignment finding follows the existing advisory acceptance and
main-Agent action-selection path; it grants no background repair authority.

Companion preparation accepts optional current-task `investigationFocus`
(`projectId`, `taskId`, exact project-relative `paths`) alongside `userContext`.
Main resolves subjects explicitly named by the current user task; this is scope
provenance, not a read receipt, business authority or observed active edit. The
normalized focus participates in prepared-request identity and managed queue
admission. Only paths in the pinned Kit and published inventory become source
candidates; unavailable locators fall back to ordinary scoped reading without
inheriting prior task paths. Receipt reuse on/off uses the same current locators;
original-byte, range and budget validation remains unchanged. Explicit manual
request-ID replay resolves the original request before joining any newer running
pass. Scope equality includes omission at every reuse entry; an omitted focus
never acts as a wildcard. Automatic publication notices do
not inherit task focus. This Companion contract does not imply an implemented
DSH structured-focus entry or model-verified relevance.
After a new preparation, older requests are visible as superseded even at an
unchanged checkpoint. The existing automatic-publication guard rejects a new
unbound obsolete request at binding and reconciles it during scheduler lifecycle;
main checks its exact status immediately before native spawn, and the child
checks the initial full request before investigation. Manual historical requests
and already bound reviews retain their existing semantics. The managed queue
coalesces unstarted Agent-initiated scopes at one checkpoint. At claim and
again before execution, a newer queued publication supersedes unstarted
automatic profiles from the earlier publication. The new pass retains full
G/R/A coverage. Trusted admission provenance is persisted as `agent-initiative`,
`automatic-publication`, or `explicit-publication`; only the first two permit
scope replacement. Explicit every-publication and restored unknown-origin work
retain their pending coverage, including after policy changes or manual
preemption. Provenance is not request identity and is never inferred from an
absent manual ID. An already executing child settles normally. Source/API tests
of these boundaries do not prove that a real Host avoided a model launch.

G/R/A review execution receives only non-mutating investigation tools. Optional
access to `DesignKnowledgeService` is read-only. Advisory publication and human
disposition are recorded in DesignJournal; an accepted Design File change still
runs through the owning Bundle's ordinary executor, validation, and publication
path. The separate KAG projection lifecycle owns saved-record entities.

A review may also return bounded `knowledgeRelations` or explicit
`knowledgeRetractions`. These are optional derived maintenance, not Design File
writes or human confirmations. After advisory settlement, the runtime may
publish observations through its serialized, checkpoint- and generation-fenced
knowledge operation. Both endpoints must be existing saved Design records, with
quotes verified against their pinned fields and relation semantics validated
against the active vocabulary. Observations remain `proposed`; they cannot
replace projection-owned containment or invent requirements from unanswered
questions or prior recommendations. Retraction is restricted to the same
profile's unchanged proposed review relationships and retains an audit record.
Empty output does not clear relationships. A writeback failure must not suppress
the settled advisory or keep its profile running; it does not confer graph
mutation authority on the review Agent.

Host capability negotiation selects the first usable execution mode:

1. **Native detached** uses a programmatic background Subagent facility supplied by the active Agent Host. The DeepSeek Harness adapter is the reference implementation and starts DSH Subagents from the Design System scheduler, outside the main Agent tool call.
2. **Cooperative background** packages Design System Skills, Agent definitions, prompts, and MCP tools that instruct a capable CLI Agent to launch its own background Subagent. The adapter reports this mode separately because model cooperation is weaker than a programmatic spawn guarantee. A host-specific integration may upgrade to native detached mode when its stable public API supports it.
3. **Standalone Pi** runs the same advisory profiles through an embedded Pi Agent runtime only after the user explicitly configures a model provider and credential for the Design System. It supports an independent Studio, unattended execution, and hosts without a usable background facility; it is never activated implicitly.
4. **Queued unavailable** retains the request until a runtime becomes available. The system never silently falls back to a foreground Subagent that blocks the main conversation.

All execution modes inspect the current filesystem and Git history, retain lifecycle pins for stale-result rejection, and return the same strict advisory outputs. Background review Agents cannot write authoritative Design Files, Question Bundle state, or KAG. A formal design change enters only through the main Agent's ordinary validated path after human confirmation or an explicit recorded delegation policy.

### Automatic review feedback

Before consuming or preparing an automatic review target, the Host counts the
current unhandled human-review items in the full Journal selection. There is no
presentation cap on saved current matters. This count `n` includes pending and deferred items: choosing
Later leaves the suggestion unhandled. Accepted, rejected and completed items do
not enter this count. Recent publication rate, unfinished accepted actions and
changes to a cited source are not additional frequency dimensions. Acceptance
still records authority separately from executing an action; it does not prove
that a design change or a Host question/research has completed.

The existing `maxSuggestions` setting is the automatic-review pause threshold
`M` (default 5, configurable from 1 through 10), not a publication or display
limit. A completed analysis yielding seven matters saves all seven; every matter
remains reachable through the existing review navigation. Deferring all five
matters intentionally keeps automatic reviews paused; manual review and ordinary
design work remain available. With base interval `B` from the current project policy, the
automatic interval below capacity is `I = B / (1 - n/M)^2`. At zero unhandled
items the normal interval is unchanged. For a positive base, the interval grows
strictly and increasingly quickly as the unhandled count approaches capacity.
At `n >= M`, automatic admission waits without a polling timer until the count
drops below capacity or the capacity increases. This pause preserves the policy
and queued target; it does not switch GRA off. At `n = 0`, a configured zero base
still means immediate dispatch. Once `n > 0`, every-publication and zero-window
auto use the existing default 30-second merge interval as the effective positive
base for the same curve, so they also slow progressively before capacity. Only
an explicit manual review bypasses this automatic feedback.

The deadline uses a stable actual review or suggestion time, with the existing
queue's observed initial admission as the anchor when there is no earlier review.
A completed review with no findings still advances its review anchor. Within
one admitted Companion publication, an empty automatic result does not restart
the interval for its remaining profiles. Each dispatch still checks current
advice, other completed reviews, the live limit and foreground activity. The
next publication uses the actual completion time, including empty results. Repeated
status reads do not invent a new timestamp, and further saves only coalesce the
latest target without resetting this backoff anchor. The ordinary merge window
and the backoff deadline must both have elapsed before automatic dispatch.
Restored legacy queues derive an anchor only from their recorded admission
deadline and policy; no historical Journal completion time is fabricated.
Changing the suggestion limit or handling advice immediately re-evaluates the
same target and anchor; lowering the limit can pause it, while raising the limit
or reducing the unhandled count can shorten its remaining wait. A changed source,
unrelated save or audit-only commit does not itself dispose of a suggestion or
lower the count. Existing source-currentness checks still govern review evidence
and results, independently of frequency. All three independent profiles and the
selected review depth remain unchanged.

An observed foreground input/recovery wait defers new automatic review dispatch
without consuming its target or polling a model. DSH observes canonical Bundle
`await_user` outcomes. An observed `must_edit` wait retains that exact handoff pin
across ordinary human messages, including an acknowledgement without a save.
Only its successful authoritative Panel handoff consumption releases that wait
and wakes the existing feedback path; no-op, failed or unrelated saves do not.
A valid new foreground engagement also supersedes the old foreground observation
when actual execution starts, without consuming the older handoff or blocking
the user's change of task. Merely attempting an invalid call does not do so.
For a wait that only needs a reply, DSH rechecks pending reviews when the
matching session records direct user input. Claiming an inbox message can
precede admission or end in rejection, so it cannot signal recovery.
Normal running, unknown history and late results from another invocation or
project do not imply waiting. Companion matches the foreground invocation
to its published handoff and the Panel consumption in the project journal.
For a reply it compares direct user input in the bound conversation with the
input at admission. It also observes open native questions and explicit
submission failures. Queued or unknown delivery alone does not imply failure.
In auto mode Companion applies the DSH grouping rule above when it can
identify the parent turn. The existing invocation binding stores the turn
identity, input marker and grouping decision. Parent progress can release
pending work but cannot publish a review target. Actual
input, disposition, suggestion-limit and policy changes re-evaluate existing
pending work. Recovery
preserves the original merge deadline and latest-target coalescing, with no
catch-up burst. A healthy review already running finishes its bounded pass.
When one native model step starts multiple attached writers, a due mergeable
auto review waits for a still-running sibling of the writer that published the
target. A new save replaces the target through the existing queue. A failure,
cancellation or turn end releases the retained save. A zero merge window,
explicit checks and per-publication coverage keep their existing timing.
The review prompt may factor identical source and revision pairs out of the
selected history rows once. Each differing revision stays with its own row.
The Journal and the selection of records are unchanged.

An originally mergeable automatic target that becomes obsolete while preparing
input yields before native dispatch to its newer queued publication. The queue's
original admission flag owns this choice; changing the current policy does not
erase previously admitted FIFO coverage. Already-started healthy reviews and
explicit manual or periodic work retain their existing behavior.
Explicit manual checks retain their existing entry and bypass this automatic
feedback. This adds no model classifier, permission flow or durable workflow.

Ordinary nonzero-window automatic publication reviews reuse an existing pass only
when the product evidence and actual scope/method/context identity are unchanged.
Audit checkpoints remain immutable history pins. Companion compares its existing
request identity; DSH stores an optional review input identity on a real completion,
then uses the existing project Git evidence comparison before model preparation.
Old completions without that identity cannot prove reuse. DSH freshness may project
that verified source equivalence while retaining the original completion commit;
it never appends a fabricated completion at the new checkpoint. Explicit manual
checks, periodic cycles, every-publication and zero-window modes do not gain this
unchanged-evidence shortcut; their automatic work still obeys the unhandled-count
gate. Source, project Kit, scope and task changes still require their own review.

In Companion, Agent preparation and the publication timer can reach the same
design on either side of a knowledge archive commit. An unscoped automatic
notice can be covered by the Agent's matching review. An unfinished live
review must still match the working files. Keep its original context, owner
and evidence pins. A stale automatic target cannot displace a newer review.
Prepare distinct profiles against one registry snapshot under the project
lock. If preparation fails or the live revision changes, persist no new IDs.

### Review effort and context delivery

GRA frequency and review depth are separate choices in the existing project
policy. `depth` is `light`, `standard` (also the absent-field default), or
`thorough`. DSH and Companion pin that choice when preparing a run; changing the setting
does not alter an in-flight run or a replayed completed result. The three visible
scopes are Current design, Related designs and Entire project. Light checks the
current object or task and its directly involved saved facts, reading referenced
evidence for the same concern without starting reviews of other objects.
Standard follows directly related responsibilities, decisions and explicit
dependencies across owning files. Thorough reviews the project's current saved
designs and their relevant dependencies and exceptions, consulting original
artifacts as needed. Each scope has an evidence-based stopping condition;
outside-scope clues remain explicitly unverified rather than silently broadening
the review. Finding counts are not effort quotas. These are investigation instructions, not fixed token budgets or
completeness guarantees. Read tools begin with bounded excerpts and still allow
the reviewer to request necessary evidence. Every depth retains professional
methods, source verification, uncertainty and the existing save boundaries.
Changing depth neither enables automatic reviews nor creates a classifier job.

Publication-pinned native GRA requests use the provider's bound original-source
read tools at their named checkpoint. A live filesystem or shell Git read does
not establish immutable evidence or delivery. Service-owned reviewers use their
supplied immutable copy. Ordinary current-worktree checks retain their current
file-reading and freshness boundaries; checkpoint-cached excerpts must not be
injected as if they described unpublished edits. Targeted partial reads remain
valid ranges, not complete-source coverage. Source failure remains local to the
review, leaving foreground work and repair available.

The existing change event or current foreground task can supply investigation
starting points. Both adapters intersect those locators with files in the run's
pinned commit; Companion uses a Journal change only when its committed Design
evidence is verified equivalent to that checkpoint. A locator is neither proof
of a change nor evidence already reviewed,
and does not exclude other relevant saved content. Missing locators do not block
review. In DSH the task message identifies review targets alongside the original
pages. A file supplied in full is listed with the attached evidence. A partial
file keeps its continuation offset, and a missing file keeps its pinned locator.
Reviewers can still request the original again during recovery.
An unfinished foreground task is not itself a design defect; reviewers
inspect saved evidence at their selected depth without reading newer worktree
content or skipping an entire Bundle merely because it is being edited.

The shared settings control has Cancel and Save. Save writes the policy directly,
without starting reviews, sending a conversation message or asking a model to
apply it. Only the selected mode's editable timing is validated; inactive modes
retain their previously saved timing. Off disables scope adjustment while
preserving the selected scope. Cancel, Escape and closing the dialog discard its
draft. Project/session changes retain the existing component-lifetime boundary.

Manual reviews use the existing Core operation and Journal/scheduler request
identity, separately from settings. DSH retains its Agent-bound Panel RPC;
adapters without direct dispatch retain their native Agent coordination path.
Rejection or a lost direct-dispatch response never falls back to a conversation
prompt. Retrying the same unacknowledged request preserves its identity and
prepared policy; a later request with changed settings is a new intent.
Joining an existing pass requires the same investigation scope, not only the
same checkpoint. A new explicit scope waits behind a healthy running pass;
queued manual work uses its captured policy and task context rather than later
settings. DSH retains incomplete preparations within the existing bounded Agent
request ownership; it does not add a durable manual workflow across Host restarts.
Automatic scheduling remains a separate choice. Ordinary design content saves
still write Design Files / Git before notifying the Agent to read the changes;
that save-and-continue flow is unchanged.

Successful advisory source reads may append a project-owned
`design/advisory-evidence-observed` Journal fact. It records the exact project,
review run, checkpoint, profile, depth, blob identity and delivered text ranges,
including the Host paging unit. It stores neither model conclusions nor another
copy of Design Files and does not complete a review or change its due state.
DSH and Companion retain their existing Journal namespaces and numeric revision
domains; the shared read path consults both without migrating or merging them.

At a subsequent immutable checkpoint, the shared Core may reconstruct selected
original excerpts relevant to the current investigation starting files only after checking the current blob identity and exact text
range. These are partial source input, not prior findings or whole-review
coverage. Light and standard runs reuse only their current located owning files
and explicitly targeted artifacts; missing starting locators leave ordinary
discovery intact instead of preloading unrelated history. Thorough retains its
selected project-wide investigation scope. Original read observations may cross review profiles because they contain source ranges, not conclusions; each recipient still verifies the current blob/range and relevance. Current profile/depth, methods and discovery still apply; new files,
changed relationships and a formerly negative search require current
investigation even when old read files are unchanged. An unavailable or
unsupported read observation supplies no receipt. Optional reuse or receipt
persistence failure leaves ordinary reads, settled advice and the foreground
conversation available. The DSH adapter captures successful model-facing tool
results and actually delivered snapshots; the Companion Codex adapter captures
successful typed Git-read pages from the exact bound child through its existing
native-history adapter. Managed shell reads and other unsupported formats remain
unknown rather than being inferred from snapshot preparation or model self-report.
Recorded excerpt hits and character counts are not proof of model savings or
review quality; actual native input, usage and findings require their own checks.

Stable DSH system sections contain methods and assessment rules. Mutable
assessment identity and the current unresolved-advice projection use the Host's
runtime-context mechanism instead of causing a full system-prompt update or a
fresh inbox message on every unchanged projection. Advice context reads the
selected project's Journal at assembly, so restart and compaction do not depend
on an old process cache. Advice acceptance carries a locator and concise
follow-up guidance; the existing `design_read_review_action` retrieves the
complete finding before action selection. This changes delivery volume, not
the authoritative advice or its disposition.
The projection preserves each current advice's Journal status. Deferred advice
remains available and unresolved, but does not require another review choice
unless the user revisits it or materially new evidence changes its relevance.

DSH model routes can either replace the system prompt or retain changed system
prompts in history. Stable sections prevent whole-method duplication on the
in-history route and preserve the system prefix on the replace route. The Host
appends changed runtime-context snapshots and deduplicates unchanged ones. Before
the Host constructs a request, the DSH Design adapter uses the public
`agent/request` boundary to retire superseded Design runtime snapshots from the
current message surface. It considers only user-role nodes with
`source.kind = "runtime-context"`, `source.form = "snapshot"` and one of the exact Core
sections `design:state`, `design:knowledge-status`, `design:advisories` or
`design:clarity-input`. The latest complete typed runtime-context snapshot stays
intact, including its other sections. If that latest context is legacy,
unstructured or incomplete, retirement is skipped. Other source kinds and older
nodes without a recognized Core section remain untouched.

Each eligible older node is replaced separately through public `Session.append`
with `surfaceOp` selecting exactly that node and `sourceEventSeqs` citing it. The
replacement is an empty developer message from the existing `yugoo-design`
source; the Host derives no model message from its empty content. The original
accepted event and its text remain in the durable log. This does not replace a
range across user decisions, approval or advice-acceptance records, assistant
messages or tool call/result pairs. It uses the existing Session-history
compatibility reader, not private log access or a new direct deprecated event
reader. It neither registers a projection for native `user/message` events nor
imitates compaction, rewrites Host reminder text or changes the native request's
identity. The `session/event` observer and the frozen `llm/stream` request are not
mutation boundaries.

Keeping the latest committed snapshot preserves unchanged-context deduplication
and current context when cancellation or request preparation stops the next
admission. The Host can append one refreshed snapshot after the retirement hook,
so these recognized Design runtime snapshots are bounded to the retained prior
snapshot plus the current one at a request, not necessarily one snapshot. No such
bound is asserted for unknown or legacy contexts. Restore, fork and compaction
remain Host-owned. The final request's latest typed assessment input still owns
Clarity binding. Measure each actual route with its cache and non-cache usage:
surface replacement can change prefix reuse, and neither retained-event counts
nor character reductions prove token or billing savings.
In a main-conversation Bundle invocation, the scoped executor section omits an
unchanged shared resource, KAG or evidence-cooperation block only when that same
request's Core section supplies its complete text. The full method and output
contract remain in place. Independent Producers and requests missing that Core
guidance retain the complete executor instructions; no previous-turn receipt is
used to assume the instructions are still available.
KAG status notices carry the current state, failure/recovery details and project
review policy. Their fixed scheduling and disposition guidance belongs to the
existing stable knowledge-orchestration section, which remains present even
when the selected project's Kit cannot be loaded.
Ordinary KAG tool reads default to 30 entities and 30 relations per page in DSH
and Companion. An explicit limit remains 1–100; continuation keeps the returned
revision and source pins. This response default does not reduce the separately
captured internal review graph or truncate fields within a returned record.
Count auxiliary model calls, including context summaries, separately from normal
responses before combining recorded usage. Failed summaries with no usage record
are unknown, not free. The native Host owns compaction thresholds and retries;
history compaction cannot remove a large required system prefix. Keep Host budget
configuration and retry defects distinct from plugin context-delivery changes.

Saved runtime-context text is literal evidence, not a Host prompt template.
The adapter carries it through one variable substitution so template examples
remain unchanged; it must not evaluate, escape away or delete their contents.
Synchronous design-state and assessment-identity providers still refresh when
the Host admits a request or retries the same step. The asynchronous Journal
projection is the accepted step snapshot and is reread at the next assembly.

### Explicit foreground GRA fallback

The shared source implementation adds a user-confirmed manual review path when
background execution is unavailable or a
native asynchronous run still occupies the main conversation.
Present **Disable automatic GRA** or **Run this review synchronously in the main
conversation**, explaining that the latter occupies the conversation. No choice
means no policy change and no review. The first choice reuses the existing `off`
policy, which continues to permit explicit manual review.

An explicit foreground request uses the existing manual review operation for
one batch. The main Agent reads the same Grounding, Reflection and Alignment
profiles and submits their results without requiring a synchronous child,
background readiness probe or native run descriptor. Preserve the shared input
pins, result schemas, stale-result checks, advisory persistence and Git history;
review itself grants no authority to change Design Files. Do not create a second
model client, durable consent ticket or permanent automatic foreground policy.
Manual review retains its asynchronous path and exact native binding
requirements when the host leaves the main conversation available. U/S/T remains
main-Agent assessment and KAG retains its separate projection/maintenance lifecycle.

The fixed shared implementation has passed focused source regressions; package
delivery and actual host acceptance remain separate and are not established by
those tests. The version-specific reason for the current QwenWork limitation is
documented in its [owning guide](../packages/companion/hosts/qwenwork/README.md#qwenworkcn-132-background-agent-policy).

### Main-conversation notifications

Background output returns to the originating conversation as human-facing design assistance rather than a silent mutation. Grounding produces cross-file correction suggestions, Reflection produces bounded Research suggestions, and Alignment produces clarification reminders for the main Agent. Each result is persisted independently. The host may render the current journal entries through one aggregate, non-waking projection for the next natural model-context boundary; that projection is a display/read-model convenience and never turns the loops into one transaction.

Advice that needs a decision also appears as a proactive review card. In DSH Web, each pending advisory is a separate non-modal card above the composer rather than content inside the Design Panel. When the main Agent asks the user to choose the next Design action and pending actionable advisories exist, the host-native question reserves one option for reviewing those pending advisories and offers at most two Bundle choices beside it. Selecting that option only exposes review; it accepts nothing and runs no Bundle. Rejecting or deferring a card does not wake the main Agent. Accepting a card submits one bounded instruction containing the advisory locator, summary and follow-up guidance through the host's authenticated user-input path, which records the action and may wake the main Agent; the advisory is marked accepted only after that submission succeeds. For a review-choice advisory, the main Agent reads the complete saved finding through `design_read_review_action` before selecting the next action. This preserves timely interaction without granting the background analysis its own execution authority. Completion never interrupts a model response already in progress or injects unbounded worker transcripts into the main context.

Every model-visible advisory is recorded by the Agent Host's conversation mechanism and is reconstructable from its Design System journal record and pinned inputs. DSH uses its non-waking Agent inbox for model delivery and its composer review cards for human attention. An active Codex or Claude CLI adapter may use the host's native user-question interaction; without an active interaction surface it queues the request for the next session boundary instead of inventing an out-of-band confirmation. Adapters preserve each accept, reject, and defer decision. When several acceptance receipts reach the same natural main-Agent boundary, the Agent revalidates them together, drops resolved items, and merges overlapping work by affected Bundle and entity into one revision plan; a later receipt arriving during attached foreground Design work waits for the next boundary. Acceptance records authority separately from applying a change, and only the subsequent validated write creates authoritative design state.

Autonomous Agent design still produces rationale nodes, but never stores hidden reasoning or chain-of-thought. It records the evidence used, explicit assumptions, material alternatives, selected decision, affected product entities, confidence, unresolved questions, producing Agent or workflow, and exact input revisions. Decision authority is explicit: `agent_proposed` awaits approval, `agent_selected_under_policy` was selected within a recorded delegation, `human_confirmed` was explicitly approved, and rejected or superseded decisions retain their lifecycle state. Autonomous execution never implies human confirmation.

The graph provider remains an implementation choice. An embedded provider may optimize the local desktop experience, while a remote provider may support a shared team service. Provider choice must not change Bundle semantics or make graph storage authoritative.

## Trust and extension rules

- Kit content is data. A watched or third-party Kit cannot execute JavaScript, TypeScript, Python, shell commands, or package-local binaries.
- Prebuilt panels and executable behavior are trusted code shipped by provider plugins and registered through explicit versioned identifiers owned by one Bundle contribution.
- A content package cannot claim an official contribution or obtain its capabilities by copying an identifier. Provider installation establishes trust; Kit content only references the installed identifier.
- Native and declarative presentation are explicit modes. Unknown native contributions and invalid declarative definitions fail loudly.
- Generic runtime and declarative tests use domain-neutral fixtures. Official Web App behavior is tested through its trusted Bundle providers.
- Model tools cannot write arbitrary graph queries or bypass Design File validation. Graph-facing model access is read-only unless a dedicated, validated Design System operation grants a narrower mutation.

## Distribution and customization

### Design-to-development handoff

Development consumes the Design Project as evidence, not as an instruction to
implement every generated artifact. The first handoff is a task-scoped reading
and decision procedure using existing project files, checkpoint inspection,
Host read tools and, when available, the shared KAG query. It does not require
a new Kit schema, a second requirements database, or a separate coding runtime.
This is the handoff contract; the fresh Coding Agent acceptance story remains
open in the release checklist.

For an explicitly requested development task, the receiving Agent:

1. Identifies the selected project, its exact Kit pin and published Git
   checkpoint, then states the requested outcome and exclusions. Dirty files
   are disclosed separately, never silently mixed with that checkpoint.
2. Discovers the Kit's actual Bundle schemas and relevant source records;
   it does not assume Web App filenames in another Kit. It reads the smallest
   coherent slice covering the user's operation, participating objects,
   constraints, permissions, transitions and visible feedback. Missing facets
   are recorded, not fabricated to complete a template.
3. Uses a bounded, version-pinned KAG query to locate related sources when
   useful, verifies the cited records and artifacts, and preserves source
   paths and record identifiers or JSON pointers. Similarity, inferred edges,
   diagrams and prototypes do not establish confirmed requirements. If KAG
   is missing or stale, scoped file reads remain available and coverage is
   explicitly limited; development does not wait for an unnecessary rebuild.
4. When the user requests a brief or scope needs agreement, produces a concise
   task brief: outcome/non-goals, source checkpoint,
   relevant evidence, explicit decisions, unresolved assumptions and conflicts,
   normal/exceptional behavior, and observable acceptance checks. A schema
   describes structure, not authority; a generated or saved record is not
   automatically a human-confirmed decision. Critical unresolved choices go
   back to the user before implementation; reversible implementation details
   follow the user's actual delegation.
5. With or without a brief, carries the authorized outcomes, meaningful
   alternatives and exclusions through any plan and delegation into implementation.
   It checks the result against the original in-scope decisions, not only its
   shortened plan. Under the relevant conditions, it follows each affected entry
   through the action to its observable result or handoff, including the absence
   of excluded effects. UI claims require exercising that user path; API checks
   alone do not establish UI behavior. It reports checks run and omitted or
   unverified behavior using the existing delivery report. It does not modify Design Files
   through ordinary coding tools to hide a mismatch. Design changes return to
   the owning Bundle's existing validated publication path after appropriate
   user direction.
6. Reports a discovered gap with the implicated source, observed behavior and
   proposed decision. After design revision, it refreshes the relevant brief, if any,
   against the new checkpoint and identifies which implementation or test
   must change. A persisted brief is a derived snapshot with provenance, not
   a second live authority or an instruction to write inside `design_files/`.

Handoff readiness is local to the requested task. It does not require a
perfect project-wide clarity score, all Bundles to be complete, or a GRA run
with no suggestions. Conversely, a high score does not waive a material
unknown. The receiving Host retains responsibility for coding permissions,
model access and its own implementation workflow.

The user installs one Design System integration for the chosen Agent Host. The DeepSeek Harness integration is the single `@yugoo-design/dsh-design-system-dsh` installation distribution (the sole source-package naming exception; internal package, Loader and service identities remain unchanged), represented to Harness as a Profile Bundle and distinct from a Design Bundle. Its six direct physical dependencies provide Core, Design Knowledge, Panel, Studio, the official Web App Kit content, and the trusted Web App provider. Its patch assembles eleven direct Cordis infrastructure rows: Core, Design Knowledge, Web App provider, Web App Kit loader, advisory scheduler, Bundle execution, panel Remote, panel, Studio inspection service, Studio page, and Studio authoring service. DeepSeek Harness discovers each package-root browser contribution through that package's own `dsh.client` declaration; the distribution does not compile a combined browser client or hide providers behind subpath facades. Future Codex and Claude integrations must use the same product kernel, Kit and Bundle definitions, Design Project service, validation and execution semantics, and shared Design UI through native plugin, Skill, hook, or MCP adapters. Where those clients cannot embed the UI, they must open the session-bound UI in an external browser while the CLI remains the primary conversation and development surface.

Kit packages declare their content through the host-neutral `designSystem.kit` manifest. They contain Mindset and Bundle resources, not Cordis patches, model providers, host adapters, or system plugin dependencies. Installing, importing, selecting, or removing a Web App, Game, or custom Kit cannot enable or disable grounding, reflection, alignment, Design Projects, execution, Studio, or panel services. Pure content Kits are discovered at runtime and never require a dependency or rebuild in Core, Panel, Studio, or the host integration.

Trusted providers are separate plugins. A server contribution may register one Bundle's execution, procedural validation, artifact production, model/tool capability, and native-presentation claims; a browser contribution registers the native Panel implementation. The registries resolve stable ids directly and never through a Kit-wide runtime pack. Each contribution is bound to a deployment-derived Bundle authority calculated from the trusted source identity and catalog Bundle name. That authority is not authored in `skill.yaml`, and every lookup checks both the referenced id and authority, so copied provider ids do not grant executable or native-Panel trust. The authority remains stable across content versions. The official host distribution may preinstall the official Web App Kit and providers for a one-install experience, while an additional provider is installed independently without changing generic packages.

Host deployment configuration is a later overlay over the installed integration. It may select model providers, credentials, budgets, storage locations, and other documented tunables; it does not reproduce the integration's plugin roster. The DSH adapter exposes the advisory runtime's registered profiles, current phase, last publication, and bounded last error through `/yugoo status`, so an incomplete installation cannot appear as an idle healthy scheduler.

A user creates a custom design method by authoring a Mindset and declarative Bundles. Adding or revising that content must not require editing generic core code, registering React components, or restarting Harness after saving the content. Custom native or agentic behavior requires a future reviewed extension mechanism and is not granted to ordinary content packages.

The authoring Studio uses the runtime's compiler, validation, renderer and interpreter. Its source editor saves current definitions; runtime Design File publication remains a separate operation. Preview and runtime consumption do not define a second Bundle format.

## Design Studio

The Design Studio is the authoring and management GUI for Kits, Mindsets, and the flat Bundle catalog. It is a first-class product surface of the installed integration, not a second runtime or a separate Bundle format. The Studio defaults to Kit-first and Mindset-centered: the Kit is the primary workspace, and each Kit's Mindset anchors its design method. The flat Bundle catalog remains the shared source of Bundle definitions; it serves Kit authoring rather than defining the Studio's primary surface.

The catalog maintains current saved Kit and Bundle content. Editing, copying and importing use the same source-instance service. Projects copy the selected current definitions once and subsequently use their own files. There is no local publication state, confirmation lock or version-switching workflow.

An imported Kit retains its unbound Bundle snapshots, including dependencies
captured from the catalog during import and copies of that Kit. Sharing a Bundle
name does not create a live binding. Explicit local instance bindings follow that
record; the legacy current-by-name fallback belongs only to non-imported Kits.
Mount management preserves unchanged sources and replaces only an explicitly
reselected source through the existing revision-checked save. Read projections,
reference counts and selection controls use these same ownership facts.

UI and Agent discovery share the current Kit choices, including saved local
imports. Installed-source inspection remains distinct: its absence cannot make
a local Kit unavailable. Discovery reads do not update an existing project's
Kit copy or add another persistent catalog.

Kit `name` is the stable selection identity. Optional bilingual `title` in
`mindset.md` declares exact human names; it does not rename Studio records.
DSH selection resolves a catalog identity before a title, and requires a title
to identify exactly one Kit. Installed declarations and the current local
record's titles can identify the same Kit. For a new project, DSH uses the current
installed Kit unless the local Kit has saved customization or is an independent
local source. An untouched editing copy of an installed definition has no
precedence over the current installation. Local customized Bundles mounted by
an otherwise installed Kit are composed with its current installed definitions;
untouched Bundle copies do not hide the installed source. Ordinary project
selection reads these sources without creating or updating Studio editing copies.
Initial selection and recovery after a missing named Kit use this
same resolution. A rename does not retain historical local titles, and a
description or a substring is not an alias. Missing or ambiguous names do not
authorize substituting another Kit.

The Agent selects from actual catalog capabilities according to the user's task
and constraints; users need not know catalog identifiers. Failed model arguments
are not durable user choices or a prohibition on correction. Explicit fallbacks
belong to that call and must follow the same user intent; a word match in user text
does not establish permission. An unavailable or ambiguous lookup leaves existing project data
unchanged. An explicit switch publishes the selected project definitions and pin
together. Preserve prior project definitions in project history, retain compatible
shared Bundle edits, and report conflicts at the affected source. A failure after
publication does not undo the committed selection. If creation already succeeded, its structured project receipt is reused
for correction rather than creating a replacement project. A real capability gap
blocks only the work that requires it.

Local Studio working-copy persistence has editor-level guarantees. The filesystem
adapter writes, syncs and closes a temporary file before atomic replacement. A
successful save is readable by another process or a reopened application;
process interruption exposes a complete old or new snapshot, write failures
are reported, and revision conflicts cannot silently overwrite newer edits.
An interrupted response requires reopening to determine whether the save
committed. This is not a power-loss durability claim: the latest save is not
guaranteed to survive power failure or an operating-system crash, and a single
record save is not a multi-record transaction. Platform adapters preserve these
semantics and the existing access/path checks without requiring identical Unix
permission bits or a database storage medium. Stronger platform-specific flush
behavior is not a prerequisite for this contract.

The optional `dsh-design-studio/node` entry supplies the shared filesystem-backed
snapshot and atomic working-copy adapters. Companion's original paths forward
to that implementation; another Host reuses those adapters rather than copying
the repository. The domain root remains independent of filesystem storage.
Native authoring receives only exact-revision read/prepare capabilities over
that same working copy. Candidate preparation, source save and native
turn completion remain separate results; the shared adapters do not establish
that any Host has connected or accepted the complete authoring loop.

The DSH native authoring adapter creates a restricted SDK child from the exact
live parent and inherits that parent's model route. Only the bound Studio
read/prepare capability enters its tools. Its native message consumption,
matching turn outcome, candidate receipt and witnessed reference retention are
separate observations. A session-bound Studio entry must use the Host's existing
agent-context lookup, rather than treating browser parameters as native authority.

Studio authoring opens as a complete workspace in an independent tab or browser.
Browsing retains product navigation and does not show a conversation. Creating
or editing a Kit or Bundle adds the bound Host conversation on the left of the
workspace, with the selected working copy's source or preview on the right.
Opening review, returning and explicitly saving preserve that conversation and
unsent input. Requests originating in the Host's main conversation lead to this
same standalone editor, either before or after preparing changes. Embedding
Studio inside the Host is outside this authoring flow; explicit legacy
content-only URLs remain a compatibility path. These entry choices do not change
the native parent, source ownership or save protocol. An exact current request opens its proposed
result directly in the content area without a separate review gate. File changes
use inline additions/removals in the existing source-file view, alongside the
ordinary preview choice; they do not add a separate changes panel. The current browser projection retains requests
and execution feedback witnessed while that editor is open; it does not claim
restored native conversation history.

Studio customization methods are supplied only when the assembling Agent can
access the registered `studio_customize` definition in its actual tool scope.
Restricted children, same-name replacements and assemblies without an Agent
do not inherit that tool's instructions. This does not remove creator methods,
alter the registered tool or change the main conversation's authoring capability.

The intended host-conversation and Studio entry points share the same exact
working copy, native binding, validation, preview and explicit-save boundaries.
Conversation transport must not introduce a second model client, transcript or
source authority. Full customization from both entry points remains an integration
goal; scoped native dispatch alone does not establish that capability.

The currently approved lightweight Studio layout has Kits and Bundles, with an
optional Component Library supplied by the host. The earlier five-area proposal
(Kits, Bundles, Test Lab, Projects, Activity) is superseded as a top-level UI
requirement by the accepted Studio iteration: trial execution stays inside the
selected Bundle, and storage/history concepts must not introduce unused sidebar
sections. Future project/activity capabilities require their own scoped design.
The Component Library reads the same compiled DSL catalog and shared renderer;
its synthetic previews grant no project writes, host execution, dynamic code
installation or publication. The copyable authoring Skill follows the existing
component extension contract. This layout decision is not evidence that every
host has wired or accepted the optional view.

The Kit Workspace preserves the shared Studio shell and uses Source Files and
Mount Management tabs. Source files are editable in the current-content editor.
Mount management shows available Bundles on the left and mounted Bundles on the
right; a binding follows the current library Bundle identity. Empty or incomplete
Kit authoring may be saved and completed later.

The Bundle workspace shares that editor, with Source Files and Panel Preview.
Save and Revert are global object actions. Panel Preview renders the current
`panel.yaml` and associated draft files; it is not a second save target. The source
view supports human editing and Git-style inline diff. Native Agent proposals
enter the same files, preview and explicit Save path. Validation diagnostics
explain why a preview or execution cannot proceed; they do not block preserving
unfinished source. Copy creates an independent object only when the user chooses it.

The Test Lab hosts the Custom Panel Lab: custom panel content is previewed through the same renderer and interpreter the runtime uses, against fixtures or live snapshots, on an isolated host port. A CLI fallback covers environments without an available browser surface.

The Projects area presents design knowledge for a selected Design Project. It will visualize Design Files, accepted assertions, and the grounding, reflection, and alignment graph through DesignKnowledgeService with its Ladybug provider. Those presentations are derived projections of authoritative state, not editing surfaces.

Import and export operate on complete content trees. Bundle import accepts ZIP,
folder or bare `SKILL.md`; missing companion files produce an incomplete-content
notice and can be completed through the ordinary editor and bound Host Agent.
Kit import requires `kit.yaml` and `mindset.md`. Identity collisions create a
renamed independent item. Export downloads ZIP directly; source/license fields
are not admission requirements. Existing files and notices are preserved. Path
integrity and actual read/parse failures remain concrete checks. Imported content
does not grant native provider authority. These operations do not publish npm.


The Studio can run as a route inside the local plugin or expose the same service API through a separate process. Both deployments use the same catalog, current-source persistence, compiler, preview and validation implementations. Search indexes and graph views are derived and rebuildable; they never become authorities for the Kit catalog.

## Alignment Workspace and advisories

The Alignment Workspace is the GUI for grounding, reflection, alignment, impact analysis, and their reviewable advisories. It combines graph exploration with an actionable findings inbox rather than exposing an uncurated database browser.

Advisories and human dispositions have explicit durable schemas and Design System journal records; they do not require host-specific conversation event types. Each advisory has stable identity, exact input revisions, bounded recommendations, and an attention policy. The review surface projects only the current useful set rather than a business-level suggestion history; journal facts remain an audit record. Human-review advice moves from pending to accepted, rejected, or deferred. Acceptance submits one ordinary, self-contained instruction to the main Agent, so no host needs an out-of-band advisory lookup; it is not permission for background analysis to mutate design state.

Kit-owned grounding declarations tell the profiles which Bundle records produce domain entities, references, requirements, evidence, and verification relationships. The generic runtime executes those declarations without Bundle-name branches. Reflection and impact analysis are addressed through their exact input pins and discard stale results when their inputs change during analysis.

The same advisory model applies at two levels. Runtime profiles examine the software product being designed. Studio profiles examine the evidence, compatibility, dependencies, validation coverage, and internal consistency of Mindsets, Bundles, and Kits themselves. Accepted Studio advice uses ordinary source editing and saving. It does not update existing projects' own definition files implicitly.

## Acceptance invariants

The architecture is preserved only when all of the following remain true:

- One installation for a selected Agent Host provides the generic runtime and official Kit behavior without installing Kits or Bundles separately.
- The Agent Host remains the primary conversation and development surface; a companion Design UI never becomes a second general-purpose Agent client.
- Embedded, inline, and companion presentations use one shared Design UI and preserve the same design-session identity and state semantics.
- Every design operation resolves an explicitly selected Design Project; an Agent Host working directory never selects or identifies a project implicitly.
- Every managed Design Project is an independent Git repository whose root `project.json` identifies the project and selected Kit; initialized Kit and Bundle definitions belong to the project's `design_kit/` tree.
- Bundle state and its artifacts remain together under that Bundle's `design_files/` directory; there is no project-level artifact directory.
- Successful validated operations create project checkpoints, while session state, handoffs, locks, and transient working copies remain outside project Git history.
- Host adapters change transport, lifecycle, tool registration, and presentation only; they do not fork Kit, Bundle, validation, Design File, Studio, or DesignGraph behavior.
- Every host injects the Design Core before the selected Kit Mindset; selected Bundle instructions reach only the resolved invocation executor, with reconstruction using the output contract instead.
- Main and subagent placement preserve the same scoped capabilities, Worker ownership, output contract and settlement; validation diagnostics return to the responsible executor or exact artifact Worker for repair.
- The main Agent reads committed Design Files and inspects project status, diff and history through the shared read-only Git capability; it grants no write or publication authority. Only an active Bundle's scoped Design capabilities may modify or publish Design Files.
- Automatic Grounding, reflection, and alignment run in the background without making the foreground conversation wait. When non-blocking background execution is unavailable, the user chooses between disabling automatic review while retaining manual review and explicitly running the requested batch in the foreground; there is no automatic synchronous fallback or policy change without that choice.
- Ordinary advice is injected without waking an idle Agent; only an authenticated human acceptance may submit a normal prompt that wakes it.
- Alignment advice never writes or routes Question state; after acceptance, the main Agent chooses a suitable active-Kit Bundle, host-native questioning, or no action. Optional review-support hints are neither an exclusive binding nor execution authority.
- Advisory runtime capability negotiation distinguishes guaranteed detached execution, cooperative background execution, explicitly configured standalone execution, and an unavailable queue; foreground Bundle execution is always attached and never enters this fallback ladder.
- Every background run pins its authoritative inputs, and a result from stale inputs cannot modify the current design.
- Background results return as bounded, durable reminders, suggestions, or review requests; full worker transcripts do not flood the main conversation.
- Generic server and client code do not dispatch on official Bundle names.
- Generic Core, Panel, and Studio packages do not import or depend on a concrete Kit or provider.
- Adding a pure content Kit changes only the catalog; it does not change package dependencies or compiled output.
- Every interactive Bundle explicitly selects native, declarative or auto presentation; omitted presentation and explicit none both mean no panel.
- A Bundle using native presentation cannot fall back to declarative rendering.
- A declarative Bundle can be added with content alone and survives save, reopen, project reload and cross-panel references.
- A project's Kit and mounted Bundle files remain independent of later catalog saves or removals.
- A Kit binding cannot mutate the referenced Bundle's schema, validation, presentation, or executable behavior.
- Studio and runtime share definition compilation, validation and rendering. Studio source saves and runtime Design File publication keep their distinct persistence responsibilities.
- Execution metadata has real runtime consumers; agentic or handoff behavior is never simulated only by prose.
- Semantic validation runs before authoritative persistence and inside the selected executor's lifecycle.
- Active sessions resolve their project's Kit files, including model-visible resources and behavior identifiers.
- Model-visible state, decisions, clarity, and advisories are replayable from durable inputs.
- The DesignGraph is evidence-addressed, provider-replaceable, and rebuildable from authoritative state.
- The DesignGraph contains durable product and rationale knowledge, not a duplicate execution log or hidden Agent reasoning.
- Every decision records its authority state; Agent autonomy never implies human confirmation.
- Reflection and alignment propose changes but cannot bypass human authority or the validated write path.

## Open decisions

The following choices remain open and must not be implied by implementation convenience:

- removal of the experimental qualifier from the selected local Ladybug WASM provider after shared conformance and real platform acceptance, and any future remote-provider deployment;
- the graph projection declaration format for declarative Bundles;
- garbage collection for unreferenced internal source snapshots; snapshots are storage details, not a local version catalog;
- the retention and recoverable repair policy for interrupted dirty Design Project work trees;
- the public extension model, if any, for third-party trusted native panels or Producer contributions;


### Product entry naming

The public product name is **Yugoo Design**, the host plugin/suite ID is
`yugoo-design`, and the daily entry is `yugoo`. Use each host's native syntax:
DSH `/yugoo`, Codex's `yugoo` Skill picker, and plugin-qualified entries where
required. `yugoo` is the sole public project entry. Neither DSH nor Companion
registers `design` as a command, entry Skill or compatibility alias, even when
that name is unoccupied. Other plugins' commands remain untouched; a conflict
on `yugoo` fails registration rather than falling back to another name.
This naming change does not rename domain tools, project identities, state paths,
MCP server keys, DSH Cordis/package identities or the existing terminal installer.
Pure DSH `open` and `new` receipts, including creation with an explicit Kit, use
the existing Yugoo-owned message source with a project-entry selection marker.
They still reach the original conversation but do not become human design
requirements or advisory notifications. A changed selection drops an earlier
project's human context while retaining a direct brief in the same native turn;
an unchanged selection retains the current brief. Migration, reconstruction and
Spec composition keep their authorized business instructions and native user
source. For older RC3 sessions with a user-tagged receipt, attribution requires
the matching successful command, inbox identity and complete queued content.
A typed copy alone remains user input. The receipt marker has no effect on
tool permissions.
Old owned installation receipts remain recoverable/uninstallable. A legacy and
renamed plugin must not both activate the same Hooks or MCP tools.
