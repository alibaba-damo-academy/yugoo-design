# Yugoo Design — Companion host integration

For host-specific installation, startup and maintenance, start with the
[host integration entry points](HOSTS.md).

- Install or update: use the [shared host prompt](HOSTS.md#default-prompt-any-supported-host).
- Inspect the released package: read the [maintained npm guide](#maintained-npm-package-guide).
- Develop an adapter: use [build and verification](#build-and-verify-repository-checkout); source commands are not extra installation steps.

The [Codex Desktop guide](hosts/codex-desktop/README.md) starts with
npm-backed plugin preparation and native activation, followed by the existing
source development route. Both keep the original conversation and use a
host-launched notification bridge. Runtime checks, native loading and actual
design use have separate verification boundaries.

New projects use the system Documents directory under `YuGoo/Projects`, shared
with the native DSH integration. Windows honors Documents redirection/OneDrive;
Linux honors XDG user directories (WSL uses its Linux user); macOS uses
`~/Documents`. Missing, disabled or invalid Linux declarations use `~/Documents`.
`--projects-root` overrides creation storage for both CLI commands and the MCP
server. Registry, selection, connection files and caches keep their existing
locations. Previously registered projects remain at their exact roots; they are
not moved, and opening them does not require the new Documents destination.

Moving or archiving the originating conversation can change the Host's working
directory without moving its Design Project. Reopening uses the same project
and native conversation identity with the current native working directory.
Changed working directories must be present in the Host's native context
metadata. Original transcript headers and saved design-session cursors are
retained; reopening does not rewrite them or reset the visible history boundary.
An archived transcript can move while retaining its verified file identity and
cursor. This is independent of installation, project migration and review
readiness, each of which keeps its existing verification boundary.

Each configured Design Project owns one editable definition tree at
`design_kit/`: Kit files in `kit/` and complete mounted Bundle trees in
`bundles/`, alongside its existing `design_files/`. Methods, schemas, Panels,
resources, scripts and CLI validation all use those project files. A library
edit initializes future projects; it does not change existing projects. Ask the
Agent in the ordinary conversation to compare or apply library changes when
wanted, preserving project customizations and design data through the existing
edit, validation, save and Git paths. Saving requires no content release,
version selection, upgrade wizard or remount.

Old projects initialize this tree once from their actual retained closure.
Missing or invalid existing project sources report their real error instead of
falling back to library content. Subsequent reads refresh changed definitions;
a concurrent edit during execution cannot silently substitute a different
schema at settlement. Design Files publication, Git history, human handoff and
npm package versions retain their separate responsibilities.

Installed Studio capture and previews read the selected registered Kit and
Bundle sources. An older retained snapshot with the same upstream pin does not
replace those sources. Saved Studio edits use their current instance source;
historical snapshots remain available to restore the exact existing project.
Package updates do not require clearing either store.
Installed previews keep ordinary image, font and binary resources outside the
text projection; authored definitions and unknown text resources remain UTF-8.

The released npm product package and CLI are `yugoo-design`. Companion names the internal
host integration and shared browser runtime, not a second product to install.
The former `@yugoo-design/companion` package and its beta versions remain historical
records; no compatibility package or beta default is provided for this release.
Retain the required exact version and integrity for acquisition and updates.
Source changes, publication and installed-host acceptance remain separate. See the
[shared installation prompt and registry status](HOSTS.md#agent-led-installation-and-updates).
The browser mounts the shared `DesignWorkspace` and project sidebar. Panel
presentation follows the installed Kit: shared declarative components, retained
A2UI, or an explicitly selected native renderer. It does not start DSH or another
model runtime.

Companion-owned native activity labels and tool-status suffixes follow the
selected interface language in conversation activity and artifact execution logs.
The observer supplies optional bilingual `labelText`/`messageText` presentation
values beside compatible `label`/`message` strings; shared readers select the
language when rendering, including already loaded history. Native tool names,
file names, user and Agent messages remain verbatim. This projection does not
store a language preference in native events or Design Files.

Standalone `serve` owns terminal SIGINT/SIGTERM cleanup. It waits for startup,
then closes the Companion service (including project database handles, HTTP and
its connection file) before calling the Knowledge runtime's public terminal
shutdown. Repeated signals join one close operation; cleanup failure exits
nonzero. The CLI verifies the `@ladybugdb/wasm-core@0.21.1` entry/dispatcher bytes
and synchronously initializes its reviewed `threads@1.7.0` worker
selector and replaces only its two verified auto-exit callbacks, which otherwise
terminate the database worker before asynchronous service cleanup. Unknown bytes
or an implementation already loaded outside this lifecycle fail startup rather
than removing unowned listeners. Other process listeners remain installed.
This policy is confined to standalone CLI `serve`; reusable `startCompanion` and
the reloadable DSH provider retain their own host lifecycle and worker ownership.
Packaging emits this Companion-owned adapter as the fixed
`knowledge/cli-lifecycle.mjs` asset, in both directory and portable packages.
Its database load uses the existing Knowledge dependency closure. Service
scripts still reject every external npm dependency; only the exact sibling
asset is admitted and physically checked. Source execution uses the same
Companion module directly.

Review-queue recovery runs after the service is ready. A review storage
error is reported on that recovery/operation and does not prevent the bound
conversation or ordinary Panel editing from opening. The review status area
shows the concrete error instead of an empty healthy queue. Startup failure closes already opened HTTP, frontend,
transport and owned connection-file resources. Review mutation locks retain
cross-process exclusion and record their process owner; a confirmed exited owner
can be recovered without an age-based expiry. Ownerless legacy locks and unknown
owners are retained with the existing explicit recovery diagnostic.

The sidebar can collapse to an icon rail. Its conversation button toggles the
message column without discarding the draft or reading position. The native
project header stays at the top; connection details live inside the conversation.
Enter sends a message; Shift+Enter inserts a newline, and input-method composition
does not send. Normal informational notices disappear after five seconds and can also be
closed manually. Errors have no auto-dismiss timer and remain available for manual
closing or the operation’s existing recovery. Hiding a notice does not change
delivery, resume requirements or Agent execution status. New actionable review suggestions automatically
open the card above the composer. Expanded details grow above the composer to
fit their content, bounded by the conversation region with a scrollable list;
unchanged polling does not reopen a dismissed card.

### Embedded host panel-only view

Embedded adapters declare startup `browserDefaultView: "panel-only"`; the Mac
Codex desktop entry (`--codex-desktop`) sets it explicitly. Opening its returned
browser URL without a `view` parameter then opens the Panel directly. Other
entries default to `"full"`. A page can override the default with
`?view=panel-only` (`view=design` remains an alias) or `?view=full`.
The panel-only page keeps the design workspace, project tools, settings, review
status and suggestions. It omits history/composer and the conversation toggle.
Its right sidebar starts collapsed. The workspace omits the project metadata
header. Its existing language and light/dark icon controls sit in the right sidebar
beside Settings, including while the sidebar is collapsed; they do not reserve a
separate row above the workspace.
The "Current project" entry shows project and conversation identity on hover or
focus. Click to pin it. Escape, the close button and outside click dismiss it.
This layout applies to the embedded browser. DSH, full Companion and Studio keep
their existing headers.

The sidebar lightbulb opens the design suggestions inbox, including the U/S/T
assessment and its keyboard-accessible score explanations. The main Agent can
include a next step and its reason in the same report using `nextAction`. The
inbox shows this recommendation while it applies. It leaves the space empty
when the Agent omits it and keeps `nextGap` internal.

The lightbulb shows pending suggestions separately from waiting, running and
failed background reviews. A native reviewer that stops without submitting
a result counts as failed until it resumes or submits. Review details retain
the specific status. Both sidebar layouts use the existing workspace feed.
Viewing the status never starts or retries a review.
The inbox opens beside the button in a bounded, non-modal popover. The design
stays visible and usable. Outside click or Escape closes
the popover; an open review-settings dialog handles its own Escape first.

The adapter default applies only when `view` is absent; explicit Studio and
trial-panel routes retain their own presentation. It is not inferred from browser
access policy, user agent or window size, and is not a global preference. The
same service can have a panel-only host page and an independent `?view=full`
browser window. Changing layout does not restart, select a project, rebind a
conversation or grant access.

### Browser access policy

Startup `browserAccess: "token" | "local"` (CLI `--browser-access`) controls
browser admission; URL parameters and tool arguments cannot change it. Existing
CLI callers default to `token` and retain their fragment/session-storage entry.
The WorkBuddy local package explicitly selects `local` in its runtime config.
Local mode serves `/browser/<instance>/` without a bearer token or storage:
refresh, history-back and a second browser work for the life of that service.
The public instance id rejects stale pages after port reuse; it is not a secret,
project id or substitute for exact native conversation binding.

Local mode treats the local browser as the user's application. It retains exact
Host/Origin checks, JSON plus a custom request header, no CORS, and an explicit
UI-operation allowlist. Native execution/tool operations still require the
separate connection-file token; the message relay has a separate key. DSH native
integration continues to use the DSH Remote and its own access policy. This mode
is not a remote or multi-user authentication system; select token admission when
that access boundary is needed (token admission itself is not multi-user roles).

WorkBuddy's original widget automatically connects after both exact metadata and
host-channel readiness. It does not send a fabricated message or navigate merely
to bind. In panel-only, "其他打开方式" keeps "在系统浏览器打开" as a collapsed,
optional full-view action. Full-view entry still exposes that button directly;
connection recovery remains directly visible in either view. Failure stops
rather than replaying an uncertain save/message. Keep the original control alive
for routing; a browser being visible alone does not prove host receipt.

Foreground-history polling runs only while the conversation column is visible.
Collapsing it pauses its subscription and child-log rendering while retaining
the composer draft; expanding it reads the latest native records immediately.
Design-view pages make no foreground-history requests. Review-operation records
are requested separately only while their dialog is open; its response omits
foreground messages. Workspace refresh, native run verification, KAG and the
existing save/notification transport remain independent. This saves browser
history requests/rendering, not every native transcript read needed for execution
verification. Two visible full-view pages still each own a history subscription.

WorkBuddy can open the returned local Panel URL through the native `present_files`
tool. After a successful open-panel result, pass `nativePreview.arguments` unchanged
to that native tool once; it is not an MCP wrapper call. The host controls the
preview container and toolbar, so this route does not guarantee an address-bar
browser tab. Reuse a successful navigation result and the same live project/service.

If native navigation is unavailable, use the live Panel's browser-opening or
copy-address action. The browser-access URL may be passed unchanged to an authorized
native navigation tool; the separate message-relay credential remains in host-only
metadata. A connected relay, page navigation, a durable save and consumption by the
original Agent are separate outcomes. See the [WorkBuddy guide](hosts/workbuddy/README.md)
for current setup and host-specific limits.

The simplified widget uses "连接当前对话" / "已连接当前对话", with no view dropdown.
Its connection lets "保存并继续" send saved results to the original conversation;
file persistence itself is independent. Opening a browser and consuming saved-edit
notifications remain separate acceptance boundaries. Full view still opens via
the widget, and CLI and DSH integration behavior is unchanged.

See the [shared entry contract](HOSTS.md#connection-page-presentation-and-access)
for project/session binding, page presentation and transport admission. Loading
a URL in a native browser does not establish embedded lifecycle APIs. Existing
loopback authentication, Origin checks and frame restrictions remain in force;
DSH retains its own native Remote and authentication.

## Native Bundle execution mapping

Referenced Bundle scripts run through the native command tool with their
documented CLI and stdout contract. Keep validation and diagnostic JSON in the
command result; redirect stdout to an artifact only when that operation returns
artifact bytes. Companion shell calls do not add DSH's structured `script_io`
metadata or its script-side output-target checks.

Model-facing MCP and CLI `call` responses are compact views, not new authorities. The main Agent's `design_list_bundles` discovery result includes the active Kit's `runMode` and shared `interactionGuidance`, once alongside its catalog. DSH consumes the same Core guidance; Companion does not copy DSH's selector IDs or execution APIs. The guidance keeps handoffs local to their Bundle, lets new user instructions change direction, and ranks relevant gaps, project revisits, advice and scenes without reserved source slots.
Status carries one full assessment under `services.ust.assessment` and one review
list, without conversation history or canonical Design Files. Execution attempts
retain their identities, phases, diagnostics and commit/artifact receipts; nested
settlement state, Git diff and save notes are included only in the full response. Read
`design_status` with `details: true`, or CLI `call --full-response`, only when the
complete workspace/Host protocol is needed. Browser API reads are unchanged.
Preparation retains the complete version-pinned Bundle method and shared native
instructions once, structured file ownership/validation arguments, cooperation
and knowledge guidance; unsupported WorkBuddy Workers add no Worker method.
U/S/T context remains available from `design_main_context`, not duplicated in
every Bundle preparation. Finish receipts retain commit, acceptance, repair and
recovery diagnostics and generated-Panel follow-up, without retransmitting the
whole state/diff. Accepted, committed, and completed remain different facts.

When Runtime publishes a pending `user_continue` action, Companion presents the
shared continuation bar above the conversation composer. In Panel-only view,
or while the conversation is collapsed, the same single entry appears in Host
chrome above the design workspace. Continue sends the declared action label
through the ordinary native conversation path. Adjust focuses an available
composer without changing its draft; it is absent when there is no composer.
Later dismisses that invocation locally across polling and conversation toggles;
a different invocation can appear again. Read-only access, unresolved edits and
save/notification work disable Continue with a reason. A submission attempt is
not replayed by polling or view changes; an uncertain receipt must be checked in
the original conversation. Reloading never submits automatically. Studio trial
Panels do not expose this execution entry.

Save continuation reuses the actual saved diff. It is a change record, not a
claim to contain the whole state. Read missing relevant evidence, finish the
authorized revision, then assess U/S/T at a meaningful task boundary. Prepare
manual reviews after planned edits, not before a known subsequent rewrite.
Neither due reviews nor an unavailable derived service inserts a mandatory
assessment/review stage into ordinary design work. Uncertain delivery is never
an automatic retry signal, including through the local CLI bridge.

Codex CLI notifications wait for the native response or an actual connection
failure, without a fixed connection or submission deadline. Closing the Companion
service cancels its pending notifications and reclaims only its proxy processes.

Studio messages with no saved Panel receipts remain available when Panel
notification history is unreadable or locked. Their existing Studio request
binding and native transport still own delivery and its actual failure feedback.

Ordinary Panel save transport accepts `{ before, artifacts? }` beside the legacy
artifact list. `before` is the original canonical Bundle object, or `null` when
its file was absent. The shared write compares it with that Bundle's current
worktree inside the existing mutation, after exact save-event replay and before
writing any files. A changed, deleted or unparsable canonical file rejects the
new save with `PANEL_SAVE_CONFLICT`, preserving current content and artifacts.
Formatting and unrelated Bundle commits do not conflict. Legacy artifact lists
and the existing `autoBefore` contract retain their behavior.

The native editor already owns the working files. For main and Producer
completion, Companion captures the Bundle JSON and attachments once. Core
validates and commits those bytes without writing them back to the project.
An edit made after capture stays in the working tree for the next revision.
Use the returned commit to inspect the published result.

Every `prepareBundle` response includes the same shared `executionContract` and
prefixes its `method` with that contract before the unchanged, version-pinned
Bundle method. Main and Producer placement use the same mapping: the native Host
file tools author only the active Bundle's working files; installed CLI `validate`
provides a preflight with the exact entry, Kit and content-store context when
all are available; `design_finish_run` or
`design_finish_main_bundle` performs authoritative validation and publication.
Bundle references to DSH tool spellings are operations to map, not a requirement
to discover additional MCP tools. Forward the complete prepared method and
contract to the actual executor, including on same-Agent resume.

This mapping does not grant native permissions, spawn an Agent, change placement,
make Workers/GRA available, or allow main to repair a Producer's files. An actual
missing native file/command capability is reported with the executor's tool and
permission evidence. Source regressions do not establish installed-host usage.

## Scenario experiences

The Scenarios entry sends recommendations and feedback to the selected native
conversation. A recommendation discusses the proposed new scenarios; it does
not pause other design changes the user already authorized. When the user asks
to generate or refresh a scenario, the native Agent uses `design_experience`
with the same Companion connection: `prepare` returns the shared authoring
method and captures current Design File sources, `write` saves the version's
HTML, and `publish` saves its section index through Core's existing publisher.
The Panel then reads that committed scenario at one checkpoint.

Scenarios are derived views, separate from Bundle facts and execution. They do
not require Bundle run registration or a new approval. A changed source or a
newer publication reports a conflict in that operation and preserves the saved
view; the Agent can prepare again from the current design.

## Verified scope

Studio trial results reuse the child runtime's `?view=trial-panel` presentation:
the normal `DesignWorkspace`, without the host
sidebar or conversation column. Only an owned trial child permits this exact HTML
route to be framed by its trusted parent origin. Other routes retain frame denial;
the child API still checks its own origin and token. Trial-only demonstration save
flushes the existing editor barrier and accepts a browser-local baseline, so the
Panel shows its saved UI state without filesystem writes, publication, knowledge
refresh or Agent continuation. Undo restores that local baseline; refreshing the
page restores the actual generated result. Normal Panel saving is unchanged.

Studio opens from Settings in a separate browser tab (`?view=studio`) using the
same Companion service, authorization and native binding. Its token is carried
only in the initial fragment, then removed from the address; the Studio route is
retained on refresh. The page mounts the shared Studio workspace without a second
conversation poller or runtime. The launcher uses `noopener noreferrer`, and
unsaved authoring changes retain the shared browser-unload guard. This aligns the
page presentation with DSH's existing full-page launcher, not the hosts' optional
authoring/trial capability availability.

The main conversation exposes `design_studio_customize` over that same private
connection and working-copy service. It discovers installed pins, copies or
reopens Kit/Bundle content, reads source, prepares a diff/preview and saves
authorized changes with the existing revision and digest checks. Use
`prepareChanges` to inspect a candidate, then explicitly authorize `saveChanges`
in draft or validated mode. These operations customize reusable authoring
content; they do not edit a Design Project, publish a version or start a model.
The shared editor's **Refresh working copy** action reads saved conversation-side
changes.

Studio catalogs and installed read-only content do not open or poll a conversation.
Explicit **New** or **Edit** enters the shared Studio editor. Kits open on source
files. Bundles with a Panel open on its preview alongside the source.
Use **AI Chat** in the toolbar to hide the bound Host conversation and give
the editor the full width. Reopening it preserves history and both drafts. Product
navigation, the top bar, object name, Back action and full file tree remain
available. The editor omits its descriptive information pane. Kits expose source
and mounts; Panel preview belongs to Bundles. Existing draft recovery remains
available. The conversation displays only records after this editing entry;
content-only handoffs never probe the Host message channel or read conversation
history.
The user can read or edit source, submit a customization request, inspect its
proposed diff and preview, and explicitly save through the existing working-copy
service. Source edits must be saved or restored before a new request is sent.
Switching files, opening review and cancelling Back preserve the conversation
input. Confirmed exit discards that object's unsent input and stops its history
polling; the next object starts a fresh display interval in the same native thread.
Late responses cannot change the next object's notices, candidate or input.

Studio source import and archive reading support the shared 64 MiB internal
source budget and an independent 64 MiB physical JSON/ZIP/transport limit.
Base64 and metadata count toward JSON/transport bytes, leaving less than 48 MiB
of usable source capacity in that envelope. The authenticated HTTP service uses
that envelope only for `studioInstanceImportSources` and
`studioContentReadArchive`; other methods retain their 12 MiB request limit.
Browser and token/origin checks still run before reading the body.

AI submission requires an available result from the existing bounded native
connection check, plus usable conversation history. Binding metadata or readable
logs alone do not establish message reachability. If the Host is unavailable,
its state remains unconfirmed, or history cannot be read, Studio explains the
limit and keeps manual source editing, saving, import and export available through
their existing local services. These actions still require the local Companion
service to be online and retain their revision and validation checks.

Use **重新检查宿主连接** to check again after restoring the Host. This keeps unsent
input and never submits a test message, starts a trial, or replays a previous
request. A confirmed non-submission is distinguished from unknown delivery.
When delivery is unknown, inspect the original Host conversation before any
explicit retry; a later successful connection check does not clear that warning.

Connection failures, unreadable proposals and component-example failures use the
shared Studio error card. Recovery actions remain beside the explanation;
technical details open only when requested. A failed handoff uses the same theme
even before the workspace opens. Rechecking its connection never sends a message.
Reloading a failed component example affects only that example. A component with
no standalone example instead shows a neutral empty state and keeps its reference
documentation available.

Requests include the saved object's display name and may carry create/edit intent
and the current source file. The bound service checks that file against the same
working-copy revision. These hints do not change the candidate identity, edit
permissions or save checks. Authoring reads the current source/methods and uses
`design_list_panel_components` for actual component contracts, docs and examples
when needed. The existing browser and `design_studio_customize` create operations
produce a real blank working copy before authoring begins.
A changed service, working-copy revision or selected preview Bundle cannot reuse
an old request for another target; uncertain delivery is not retried automatically.
Studio does not create a model, another conversation, or a source repository.

Candidate review uses the original request ID plus the exact working-copy
revision and preview pin. The Host prepares it with `design_studio_customize`'s
top-level `authoringRequestId`; ordinary conversation-side preparation may omit
that optional locator. A revised proposal for the same target and base revision
can reuse its request ID. A failed preparation leaves the previous proposal
available. An open editor keeps the snapshot being reviewed. Saving checks
its exact content digest and working-copy revision. The service reclaims
obsolete revisions when its temporary request store reaches capacity.
Preparing never saves, and message acceptance is separate from Agent consumption
and persistence. Unsupported Host submission remains visible; an emitted page or
registered MCP tool alone does not establish actual native-host acceptance.

Studio's optional `previewInstalled` authoring-client method reads exact installed
Kit/Bundle pins into a bounded request-local memory snapshot and reuses the shared
declarative Panel compiler. The default sample comes from the Bundle-owned
`reference/preview.json`, falling back to `initial_values` only when that file is
absent. Explicit caller JSON takes precedence. Invalid authored samples fail
validation rather than silently falling back. A missing usable sample produces
diagnostics, not a fabricated Panel.
Caller-supplied sample JSON remains isolated preview data. Merely viewing a Panel
creates no persistent draft, invokes no model or validation driver, and does not
read or write a Design Project. Native-only Panels report unsupported. Consumers
must match Kit/Bundle pins and the request revision before rendering with the
existing sample-only `renderPreview` ports. This API is not Bundle execution or
publication, and does not grant full-file editing, mount or instance management.

Studio browses the global library independently of the project's private
sources. Installed source projections can be reused across detail reads;
current library edits live in the existing S2 store and use its revision/CAS
save path. Existing saved objects remain editable when an installation is
missing. A new project's initial Kit reads the current library closure.

- One explicitly selected existing Design Project and matching installed Kit.
- One exact Codex thread UUID; never select a conversation by “latest” or name.
- Live Design Files drive Panels independently of Git publication.
- Existing Core schema validation, attachment parsing, file/Git save and save
  notes are reused. Save retries reuse Core's Git audit event IDs.
- Runtime versioning uses Core's library-backed Git executor by default, including
  immutable review snapshots. Snapshots read only regular committed Design Files,
  exclude derived experiences and retain metadata, file-count and byte limits.
  The explicit `YUGOO_GIT_BACKEND=cli` diagnostic path is not an automatic fallback
  when a native binding or repository operation fails.
  Companion builds the unchanged Core worker from source as the fixed sibling
  `scripts/git-native-worker.js`, bundling its JS imports and retaining the
  binding's original `git-native/index.cjs` and relative `native/` lookup.
  Release payloads include the three SOURCE-pinned native Git addons for GNU Linux
  x64, Windows MSVC x64 and macOS arm64, together with build sources and original
  notices. Other targets fail explicitly. Native Git availability does not establish
  acceptance of every host on those platforms.
  New npm candidates declare this required Git runtime. `check-runtime` executes
  Core publication and immutable reads in an isolated project with no system
  Git on PATH, even with `--disable-embedding`. Both installer gates require its
  successful receipt. This diagnostic is separate from native Host/MCP or model
  acceptance, and collected dependency notices do not establish license acceptance.
- Publication uses the same raw-blob identity and HEAD transaction as DSH.
  A deferred ordinary-index update does not reject a committed Bundle; its bounded
  maintenance receipt accompanies the finish result. A post-commit Journal,
  diff or host-binding persistence failure returns `accepted: false`, `committed: true`, the original
  settlement receipt and an explicit recovery stage. Retry the exact same finish
  once without rewriting files, changing Git settings or deleting locks; report
  a repeated failure. Completed native and main finish retries return their saved
  receipt, and Journal replay does not append the same committed design fact twice.
- Local POST API checks the loopback Host, same Origin and per-start token.
- Start an ordinary Codex TUI conversation and exchange a message before opening
  its Panel. Bind the exact original thread UUID and native working directory;
  never select a thread by name or “latest”. The installed skill instructs the
  Agent to obtain identity from trusted host context or the user; a development
  CLI caller must supply it explicitly.
- Codex notifications use the native app-server proxy with initialization and
  one `thread/queue/add`. A successful receipt means `queued`, not Agent
  execution/completion. The original TUI owns consumption, approvals and turns;
  Companion never resumes a thread or calls `thread/queue/start` to deliver a
  notification. An offline TUI may leave an accepted notification unconsumed.
  The original host must expose a reachable app-server connection. Proxy,
  handshake or initialization failure reports setup as unavailable and confirms
  that no message was submitted. Check the original host connection settings;
  Companion does not start a daemon or restart the host. Once queue insertion
  has been attempted, a lost or invalid receipt remains unknown and is never
  automatically retried.
- The conversation composer shows a send receipt and a separate **Message
  delivery** area. Delivery and Agent reception are distinct: Codex `queued`
  remains pending until the exact native user-message `clientId` appears in the
  original conversation. A missing queue entry alone does not prove reception.
  Claude Code and Qoder CLI report **Host received** after their native Hook receipt.
  Qoder Desktop uses the original session ID for **Save and continue** and
  accepted suggestions. Install the complete plugin ZIP in Qoder Desktop and
  grant `chatSessions.read` and `chatSessions.submit` when prompted. The SDK
  receipt confirms submission. Agent reception requires a matching host event.
  When an accepted suggestion has been saved, **Retry notification** reuses
  that receipt if the host reports no submission. If delivery is uncertain,
  check the original conversation. Companion does not resend the notification.
  Status reads never resubmit input. The display reuses native queued items after
  reconnecting; it is not another durable outbox or completion log.
  CLI messages keep the actual project, files, Kit, access and exact connection,
  plus a compact native-execution reminder and CLI status access when needed.
  Installed Skills retain the detailed Bundle, U/S/T and GRA methods. Saved-file
  diffs, assessment context and Studio authoring instructions remain attached
  when relevant.
- A failed notification leaves the file save intact. The notification
  action can be used after checking the original conversation; it does not
  rewrite files. There are no automatic delivery retries.
  Save event IDs, immutable checkpoints, exact Kit pins and native project/session
  bindings persist as private delivery metadata under the Companion state root;
  Git/DesignJournal remain the design authority. Reopening the same binding reads
  these receipts without sending anything. Only proven not-submitted receipts
  expose **Recover notification only**, which rebuilds the existing save note
  from the immutable diff without saving again or running a Bundle. Uncertain
  sends and accepted native queue/Hook/task receipts are never replayed; queue
  acceptance is not Agent consumption or completion. An interrupted save with no
  settled checkpoint remains unconfirmed and requires checking the original
  conversation. Metadata failure does not undo an already published design.
  Same-binding services serialize metadata mutations using an atomic directory
  lock. A crash-left lock fails closed; stop its services before clearing only
  that binding's empty lock directory, never clear a live writer's lock.
- Browser save receipts wait for the authoritative validation, publication and
  handoff, but not KAG acquisition or review-summary reads. They opt out with
  `includeDerivedStatus:false`; independent status reads report those results.
  Publication still admits maintenance once per checkpoint. Legacy tool receipts
  retain their enriched status, and none of these presentation options skips
  save authorization or native message binding.
- Optional `--transcript /absolute/native-rollout.jsonl` mirrors native recorded
  messages into a conversation column beside the shared Panels. UUID and cwd
  must match the bound conversation and project. For Codex, synchronization starts
  at the durable boundary captured when this project's design conversation first
  activates; it does not backfill the host's earlier conversation history.
  Refreshing or reopening with the same project, native binding and state root
  preserves that boundary. An independent, read-only conversation poll uses the
  same native observer and verified foreground/review bindings, so history does
  not wait for project, Panel or knowledge reads. Workspace/tool reads retain
  their full projections. The reader keeps an incremental offset and at most 200
  rows from after that boundary.
  Native compaction and other unobserved envelopes are discarded incrementally
  before their payload is buffered or parsed. They can contain a complete model
  context and are not displayed conversation records. Their size must not clear
  existing rows, reset the session cursor or replay the design conversation.
  The bounded read size and limits for observed records remain independent.
  This is a retention ceiling, not a request to synchronize 200 historical turns.
  If native metadata is initially unavailable, the UI reports a pending boundary;
  messages before the first verifiable boundary are not guaranteed to be included.
- Public summaries and Markdown messages are shown alongside collapsed tool entries.
  Each tool entry can expand its native arguments and result. Command entries
  include a short command summary and show the original command, working
  directory, exit code and output when the Host records them. Missing arguments
  or results are identified explicitly; long details scroll without replacing
  the native record. Structured command argv is formatted only in the summary;
  expanded details retain the original value. Results without an observed call
  wait for the same native call ID instead of creating unrelated tool entries.
  Native question controls retain their existing bounded question projection;
  their private answers are not repeated as generic tool results.
  Tool details stay separate from ordinary message text and
  internal evidence metadata. Raw reasoning is not displayed. Turn status is explicitly a
  **recent recorded event**, not process liveness. API disconnect shows unknown
  while retaining the last received rows; successful polling restores the view.

The source regression for bounded-history identity is run from the repository root:

```sh
TSX_TSCONFIG_PATH=packages/studio-ui/tsconfig.json node --import tsx --test-force-exit --test packages/companion/test/conversation-retention.test.mjs
```

It reuses the Panel's existing test DOM and React 18 dependencies. Browser layout,
native output scrolling and Host delivery are verified separately.

Adapter tests must distinguish simulated transport from actual native conversation delivery. Verify the acquired host version, project binding, durable save and Agent consumption separately.

## Discover Bundles before execution

Call `design_list_bundles` with the current Panel's exact connection to read the
selected Kit's Bundle IDs, execution declarations and `mindsetMethod` path. Read
that Mindset method, then pass a returned ID to `design_prepare_bundle`. Kit names
and panel component names are not Bundle IDs. A declaration of subagent execution
does not establish host support: unsupported placements still fail before execution.

## Discover panel components before authoring

The new `design_list_panel_components` MCP source entry reads the shared Core
catalog without a project, connection file, model request or filesystem search.
Call it with `{}` to list the vocabulary, or with
`{ "name": "question_workspace" }` for one exact component. Each result includes
its purpose, `sourceBound`, `ownsWorkspace`, and `generated` flags. Unknown names
are rejected rather than guessed. The catalog is composition guidance, not a
complete parameter schema or a standard A2UI specification; existing schema,
panel validation and save authority still govern authoring and edits.

This increment has passed the source MCP regression, compiled-server calls, and
actual stdio calls after an ordinary tarball npm installation outside the
checkout (38 catalog entries, exact-name filtering and unknown-name rejection).
Earlier checks used diagnostic candidates; the earlier fixed local candidates
used `@yugoo-design/companion@0.1.0` and were unpublished. Their identity is a
historical record, superseded by the unified `yugoo-design` product target below;
these checks do not establish that product's native-host acceptance.
Check the installed server's `tools/list` before relying on it; an older
package does not gain this tool merely because the checkout has changed.

Packages built with the authoring-reference resource also support on-demand
queries through the same tool. An exact component name is required:

```json
{"name":"record_form","reference":"contract"}
{"name":"navigation_workspace","reference":"contract","type":"ComponentNode.navigation_map.edges"}
{"name":"record_form","reference":"docs"}
{"name":"record_form","reference":"examples"}
```

Pass a returned `read` object as the arguments of the same tool to follow a
contract or documentation reference. `type` is valid only for `contract` and
must name a declared local type or nested property. These queries read the
matching package's `authoring/panel-components.json`; they need no checkout,
TypeScript loader, project connection or model request. Missing or incompatible
material is rejected without a source-checkout fallback; the plain catalog
query remains available.

Documentation reports whether it has a dedicated component section or only a
shared reference. Examples report existing structurally validated usages, or
`no-existing-usage`; neither is proof of Kit binding, rendering or saving.
New authoring materials also return `documentation.sharedStandards` with the
same package's [Panel UIUX standard](../../docs/panel-uiux-standard.md) as bounded
plain text. Read it once before composing a view; it guides expression, typography,
controls and feedback without adding component names or edit rights. Older
packages may lack it; a checkout update does not update an installed package.
Shared declarations are not complete per-component parameter schemas. Host
`RenderOptions` callbacks describe trusted runtime integration, not DSL event
handlers or permission to execute scripts. Source file/line references are
provenance, not promises that those source files exist in an installed package.

The reference queries have also passed actual default-reader stdio calls from
an ordinary npm-installed diagnostic tarball outside the checkout: contract and
documentation follow-ups, a nested navigation declaration, existing examples,
unknown-name rejection, and missing-material rejection followed by restoration.
This does not establish complete parameter schemas, new-component authoring,
all Panel interactions, or final release acceptance.

## npm candidate and native installation boundary

### Maintained npm package guide

The product package README derives this section from the formal Companion README.
The assembler replaces `<package-selector>` with the exact published package
identity or the received archive path for a prebuilt candidate. It records the source and section hashes;
this guide does not grant publication approval or complete host acceptance.
The guide below describes the maintained installation routes; the acquired
version's bundled help determines its actual commands. The dated npm checkpoints
and current installation boundaries are described in [release status](../../docs/wiki/preview-status.md).
Published beta.1 retains the saved-plan Codex/DSH routes and standalone
`prepare-desktop`; follow that acquired version's README and help.

<!-- npm-package-guide:start -->
Yugoo Design (语构设计系统) is an interactive design plugin for native Agent Hosts.
It combines domain methods, Design Projects, versioned Design Files and shared
Panels. The Companion provides those Panels for hosts outside the native DSH UI;
it uses the host's own models and conversation.

Native installation, tools, Panel saving, KAG and GRA must be verified for the
actual host version and platform. A successful package
installation or runtime-load check does not establish all of those capabilities.

Use Node.js `>=22.19.0` and a durable npm or pnpm installation directory.
Older package versions retain their own `engines.node` requirements. The current
payload uses the packaged native Git library for normal Design versioning without
system Git. Its supported targets are Windows x64 MSVC, Linux x64 GNU and macOS
arm64; host acceptance remains version-specific. System Git is separate and
needed only for the explicit CLI diagnostic backend and development fixtures.
Missing native support is reported rather than silently spawning system Git.
For published packages, resolve the required release to its exact version and integrity before acquisition;
keep the previous installed version available during updates. Stop if that exact
release is missing; do not substitute another package, channel or arbitrary version.
If a retained installation already matches that exact release and provides the
required host adapter and runtime, reuse it after checking its help and runtime
receipt. A stale catalog or old host session is not a reason to download the
same runtime again. A different required release gets a new retained directory;
do not overwrite an installed runtime or copy only part of its dependency tree.

Node is a shared prerequisite, separate from the retained product package.
Reuse an existing user/system Node installation or a Node version manager;
installing another host adapter does not download another Node. New installer
plans select `--node-executable` or `YUGOO_NODE_EXECUTABLE` first, then inspect
PATH and standard Node installation locations. They verify the real executable,
version, platform, architecture and SHA-256, and bind the same absolute path to
the owned MCP/Hook configuration. An invalid explicit choice fails rather than
silently switching to another Node. Preview directories, plugin caches,
application resources and temporary runtimes cannot become shared prerequisites.

If the acquired release lists `resolve-node` in its help, inspect the selection
without registering a host or changing configuration:

```sh
npx --no-install yugoo-design resolve-node
```

If no compatible Node exists, prepare it once through the system's Node installer
or a version manager and rerun the installer. This route does not download Node,
change global PATH, or own/delete an external Node during plugin removal. It does
not implement a product-managed Node download or garbage collector. DSH Desktop
continues to use its official pinned Electron/Loader entry; do not replace that
host-internal executable with the Companion's standalone Node selection.
Windows desktop preparation validates an existing Node on Windows. Preparation
from another operating system requires an explicit Windows path and reports that
locator as unverified; it does not establish target runtime acceptance.

In a dedicated retained version directory, use normal pnpm installation:

```sh
pnpm add --save-exact <package-selector> --registry=https://registry.npmjs.org
pnpm exec yugoo-design --help
```

The prebuilt package carries the upstream Transformers.js Node entry, ONNX CPU
runtime and sharp JavaScript. npm installs only the selected platform's sharp
binary and the remaining runtime dependencies. No source build, `approve-builds`,
`allowBuilds`, `ignore-scripts` flag or hand-written workspace configuration is
needed for these bundled runtime packages. Default pnpm dependency links are
supported; retain the complete installation layout. The same pnpm store serves
initial acquisition and the native DSH package operation, so shared dependencies
can be reused. Existing npm installation remains supported with
`npm install --save-exact <package-selector>`.

Run acquisition in its own retained version directory, outside the Design Project
or host profile. Keep one package manager per directory. The prebuilt CPU targets
are Linux x64 GNU, Windows x64 and macOS arm64; actual installed-host and model
readiness still require their own checks.

An explicitly selected HTTPS npm mirror is supported, for example
`--registry=https://registry.npmmirror.com`. Use it both when acquiring this
package and when invoking `yugoo-design install --host dsh --registry=<url>`
with the required host inputs. The latter controls the official DSH CLI's
package download registry; it does not replace that CLI with npm or pnpm.
The exact aggregate version still comes from `release-hosts.json`, whose registry
remains the canonical release origin/default. The plan and receipt separately
record the effective mirror and bind it through apply and owned updates. There
is no automatic registry fallback or global registry edit. Verify the exact
mirror version and integrity against the selected release before installation;
missing or stale mirror packages are not permission to change version or source.
Registry selection does not redirect separate embedding-model or upstream
installation-script downloads to that mirror.

Local embedding runs on CPU. The prebuilt release does not run ONNX's extra CUDA
acquisition script. Model files are prepared separately through the
[embedding-model preparation step](#local-embedding-model-preparation); package
installation alone does not establish semantic indexing. GPU provisioning and
configurable or user-local model selection remain future work.

Older published archives, including `0.2.8`, keep their original installation
behavior. Their included guide may require `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`
and a native pnpm build-policy repair. New release assembly does not change those
immutable archives. Check the acquired release's `bundledDependencies` and its
own instructions rather than applying new packaging assumptions to an old version.

### Local embedding model preparation

The current provider pins `Xenova/multilingual-e5-small` at revision
`761b726dd34fb83930e26aab4e9ac3899aa1fa78`, with quantized `q8` weights and CPU
inference. Its default cache is `.cache/design-system/embeddings` under the home
directory of the **user running the runtime**, not the npm installation or Design
Project. Windows Node uses that Windows user's home; WSL uses its Linux user.
An offline installation needs the complete model cache in the library's expected
layout. A tokenizer or one weight file alone does not establish a usable cache.
Use the acquired version's model identity; changing the model/revision or copying
an arbitrary cache is not a supported repair.

When the acquired `yugoo-design --help` lists `prepare-embedding`, run it from
that installation directory under the actual runtime user and OS:

```sh
npx --no-install yugoo-design prepare-embedding
# Only when downloading the fixed model has been allowed:
npx --no-install yugoo-design prepare-embedding --allow-download --probe
```

The default command is an offline size/hash inspection: it creates no cache,
lock or network request. `--allow-download` prepares the four pinned files
(about 135 MB total), reusing verified files and resumable downloads. `--probe`
performs real local CPU inference with fixed synthetic text; use it without
`--allow-download` to test an existing cache. An explicitly selected cache can
be passed as `--embedding-cache /absolute/cache`; use that same cache for the
runtime. No Design Project or host registration is needed for preparation.

`assets-ready` means the files passed integrity checks and CPU inference has not
been tested; `ready` means the CPU probe also passed. `unavailable` reports the
resource or inference failure and exits unsuccessfully. None of these results
proves semantic KAG is current for a real project. Respect an explicitly disabled
embedding configuration. Preparation does not change DSH's provider or model
settings; it is relevant only when DSH uses this same default local model/cache.

Published `0.1.0` does not include this command. Follow that package's existing
runtime route below, or update to a published version whose help includes it;
do not pass the new command to an older installation.

For the shared runtime's `scripts/design.mjs serve` entry used by Codex, Claude
Code, Qoder and QwenWork, the default is **local-only** model loading. Its runtime
help documents `--allow-embedding-download`: when explicitly allowed, this permits
fetching the pinned model files if absent. Apply it only to that exact owned Panel
startup with its existing host/session/project arguments. It is a runtime `serve`
option, **not** a `yugoo-design install` or `check-runtime` option. Conversely,
`--disable-embedding` on that runtime entry keeps structure/evidence without
semantic embeddings. Neither option changes host model credentials. Model-file
download and CPU inference do not upload Design text.

WorkBuddy's `yugoo_workbuddy_open_panel` service currently fixes `localOnly: true`
and exposes no model-download parameter. It requires a complete cache
for its Windows runtime user. A package with `prepare-embedding` can prepare that
cache before the service starts; the older runtime `serve` flag does not add a
WorkBuddy download route. If preparation is unavailable or fails, report the
semantic-index diagnostic. Do not change host identity or start another host's
service to bypass it. Authorized design work can continue from Design Files
and structural evidence; do not report semantic KAG as ready. DSH follows its own
provider configuration rather than these Companion `serve` flags.

`yugoo-design check-runtime` verifies the declared runtime dependencies and its
isolated native-load/Git checks. It does **not** fetch or validate the complete
embedding model, run semantic inference or prove that KAG is current. After cache
preparation, verify the real project's semantic status separately. Preserve the
reported model/runtime failure and existing Design Files rather than clearing the
database or reinstalling the host to make the status appear successful.

While embedding is unavailable, use `design_knowledge_context` and preserve its
project, checkpoint, graph revision and `coverage.basis` (as query `basis`) for
`design_query_knowledge`. This keeps the view stable when a later publication
becomes available. If source
projection has completed and still matches the pinned sources, context remains
available with `coverage.basis: source-projection`: records, explicit references
and literal-text queries work without semantic inference. Its coverage excludes
embedding candidates and other non-file interpretations. The returned `status`
still shows the semantic maintenance failure and any older latest-complete
publication; basic context availability does not mean semantic KAG is current.
These reads do not retry maintenance. An unprojected, incomplete or stale source
view remains unavailable; use bounded reads of the Design Files in that case.
Legacy queries without a basis retain their historical-snapshot behavior when a
publication exists; their returned coverage does not assert semantic completeness
or compatibility with the current projection policy.

### Install in the current native host

Ask the Agent in your current host to install or update Yugoo Design as one
product. It should identify the host from its actual execution context or your
explicit choice, not from which CLIs happen to be installed. If identity is
unclear, ask only for the missing host choice. Follow this acquired version's
CLI parameters and host requirements; a newer source guide does not add commands
to an already published package. Users do not install DSH and Companion separately:

| Host | Native installation route |
| --- | --- |
| Codex | `install --host codex`: run the existing plan, runtime check and apply transaction, retaining each receipt. |
| Codex Desktop | `install --host codex-desktop`: prepare a small npm-backed local source and owned personal catalog; use the supported official `codex plugin add` command, then activate/reload in the desktop when required. |
| Claude Code | `install --host claude-code`: native user-scope registration. |
| Qoder CLI | `install --host qoder`: native user-scope registration and independent readback. |
| QwenWork | `install --host qwenwork`: prepare the expert suite and its MCP configuration; import and enable through the host. |
| WorkBuddy | `install --host workbuddy`: prepare the stable marketplace and plugin; import or update and enable through the host. |
| DSH | `install --host dsh`: return the exact native `plugin_manager` call; execute it in the current DSH conversation, whose host owns installation and activation. |

For a fresh WorkBuddy preparation, the native suite example is `0.3.30`
(`--suite-version 0.3.30`), with the verified Node executable and a persistent
external preparation destination. Import the returned `nativeImport.market` directory and
enable its `yugoo-design` plugin. The fresh market is also named `yugoo-design`;
no previous test market or preparation receipt is required. An owned update with
`--previous-receipt` retains its original market name and directory, including
historical test markets, rather than migrating a registered installation.

The QwenWork native suite example is `0.1.5` (`--suite-version 0.1.5`). These
numeric versions were used with the recorded local Companion beta.18 candidate;
they are separate from the published Companion npm version. Use the selected
package's guide and an explicitly chosen suite version. An owned update must
advance beyond its previous receipt's suite version, even when an example here
uses the old value. Desktop preparation writes that explicit version into the
import; it does not prove the host loaded it.

Supply the required host inputs shown by `yugoo-design --help`. Without a host,
the entry returns `host-selection-required`; missing inputs return
`inputs-required`, both with exit code 2 and no installation attempted. The
Agent should obtain supported native facts itself and ask only for missing
choices. Explicit saved-plan and `prepare-desktop` routes remain available.

For Codex Desktop, choose a new `--destination` inside the intended user's home
with an existing parent, an external `--receipt-dir`, and optionally an existing
public `--node-executable`. Keep the exact npm installation at its acquired path:
the small prepared source points to its shared runtime. An owned update uses a
new npm directory and source destination with the old `--previous-receipt`,
retaining the old inputs. `--dry-run` saves a source-bound plan; apply that exact
`--plan` from the same package without choosing a new Node or destination.
The returned catalog preparation still reports the plugin as not installed or
loaded. Complete the native UI action, and return to the current conversation
after a normal user-controlled restart if the host requires one.

The Agent completes executable steps and reports only the required human
authorization, import, enable, restart or new-session action. Report acquisition,
registration/import, activation and verified use separately; do not report an
untested phase as complete. DSH uses its native integration, not a second
Companion runtime inside the host.

Desktop preparation alone does not register or activate a plugin. Native suite
versions are separate from npm versions. Preserve unrelated registrations,
models, credentials and Design Projects; do not overwrite an owned previous
installation path or automatically repeat an uncertain operation.
Same-version retries and updates must follow the owning adapter's receipt rules;
this entry does not introduce a universal replacement or rollback mechanism.

Start the host normally, then confirm the loaded Yugoo Design entry and tools
in the intended conversation. Offer a first-project request; let the user start
that design task. During the first design cycle, edit and save a Panel, reopen it
and check that the original host conversation receives the saved result. Report
unsupported Workers, GRA or other host capabilities explicitly. Follow the owning
host's supported diagnostics, update, recovery and uninstall routes and retain
their receipts; availability differs by host. Read only the relevant host section
below; fetching the full online guide is not required for ordinary setup.

#### CLI registration and activation

Run commands from the retained npm installation's consumer directory. Use
`pnpm exec yugoo-design install --host HOST` with an external `--receipt-dir`
and the actual native executable: `--codex-executable` for `codex`,
`--claude-executable` for `claude-code`, or `--qoder-executable` for `qoder`.
The Agent discovers these paths from the active host. Codex CLI and Claude Code's
direct entries run the existing runtime check and registration transaction;
users do not assemble those stages manually. Follow the acquired version's help
if it requires a saved plan. Qoder performs native registration and readback;
use its separate `check-runtime --host qoder` diagnostic for runtime readiness.

After registration, use the host's normal reload/new-session step when necessary
and check the loaded Skill and tools. Codex CLI uses `$yugoo`; Claude Code and
Qoder use `/yugoo-design:yugoo`. Qoder's same-version owned registration is a no-op;
a different version uses its native uninstall/re-registration procedure. Preserve
existing settings, the previous runtime and the owning receipt on an update.

#### DSH inputs and native activation

Run `yugoo-design install --host dsh` in the acquired package directory.
It reads the release mapping and returns `native-action-required` with the
exact `plugin_manager install_bundle` arguments. Execute that tool in the
current DSH conversation. The host uses its current profile and package manager,
checks the package and compatibility, registers the bundle and applies it when
supported. Follow its normal approval and any reported restart step, then confirm
the loaded version in Plugins and invoke `/yugoo`. A matching loaded version can
be reused. The returned request alone does not establish installation.

This normal route needs no `--dsh-config`, `--profile`, `--receipt-dir`,
executable fingerprints or manual dependency audit. If the native tool is
not exposed, use the normal Plugins UI with the exact returned target. Project
creation, Panel save/reopen, GRA and embedding preparation are subsequent usage
tasks; they are not installation steps.

This route uses the public `plugin_manager install_bundle` operation available
in official DSH `0.2.2-rc.3`. Use it only when the current host exposes that
operation. Older hosts retain their supported Plugins UI or the explicit CLI
transaction below; a prepared request is not proof of native capability.

**Advanced CLI transaction.** For an explicitly selected profile outside the
normal in-conversation route, prepare `--dsh-config` from the **existing official DSH installation**;
the user does not need to guess its fields. Save an absolute JSON file with the
following eight required keys. Replace every example path, version and hash
with values read from that installation:

```json
{
  "dshHome": "/absolute/existing/dsh-home",
  "node": {
    "path": "/absolute/official-runtime/node",
    "sha256": "<sha256-of-runtime-executable>"
  },
  "cli": {
    "path": "/absolute/official-dsh/<bin.dsh-entry>",
    "sha256": "<sha256-of-cli-file>"
  },
  "hostManifest": {
    "path": "/absolute/official-dsh/package.json",
    "sha256": "<sha256-of-host-package-json>"
  },
  "loader": {
    "path": "/absolute/official-dsh-app-boot/<main-entry>",
    "sha256": "<sha256-of-loader-file>"
  },
  "loaderManifest": {
    "path": "/absolute/official-dsh-app-boot/package.json",
    "sha256": "<sha256-of-loader-package-json>"
  },
  "hostVersion": "<hostManifest.version>",
  "loaderVersion": "<loaderManifest.version>"
}
```

Use absolute file paths and each file's actual SHA-256: 64 lowercase hexadecimal
characters, computed from its resolved bytes. Each file pin accepts only `path`
and `sha256`. Locate the installed packages through the host's existing entry
point or native installation information; do not use a source checkout, a shell
shim or a separately downloaded replacement.

| Field | Value to read from the installed host |
| --- | --- |
| `dshHome` | The existing DSH configuration root for the intended host, resolved to its real directory. It contains `profiles/`; it is not the profile directory itself. |
| `node` | For Web, the compatible Node executable used to run the official CLI. For Desktop, the official Electron executable, as described below. |
| `hostManifest` | `package.json` for `@deepseek-ai/dsh`; check its package name and read `version` into `hostVersion`. |
| `cli` | For Web, resolve `hostManifest`'s `bin.dsh` relative to that package directory. Desktop has a different entry below. |
| `loaderManifest` | `package.json` for the installed `@deepseek-ai/dsh-app-boot`; read `version` into `loaderVersion`. |
| `loader` | Resolve `loaderManifest`'s `main` relative to its package directory. |

These version strings identify DSH and its Loader, not the Yugoo npm product.

For **Desktop**, also add `desktopHostManifest` as a `{ "path": "...", "sha256": "..." }`
pin for the installed `@deepseek-ai/dsh-desktop-host/package.json`. Its version,
`hostVersion` and `loaderVersion` must match. Set `cli` to that Desktop package's
`lib/cli.js`, with the DSH and Loader packages from the same installed tree.
Set `node` to the official Electron executable; the installer uses its existing
Electron Node bridge to read ASAR resources and run the official CLI. Keep the
installed tree intact rather than extracting it or substituting ordinary Node.
Read and hash any files inside ASAR through Electron's filesystem; the archive
location depends on the actual installation. Use the existing `desktop` profile.

Pass the existing profile's **name** separately with `--profile`; the installer
does not create a profile. Do not add `nodeExecutable`, `cliExecutable`, `scope`
or runner overrides to the JSON. DSH does not accept `--node-executable`,
`--disable-embedding` or Codex's `--runtime-receipt`; model settings remain owned
by the host.

Choose an absolute, private `--receipt-dir` outside the retained product package,
DSH home, every pinned input directory and any previous product installation.
It must not contain or overlap those roots or the config file. Keep the config
file outside the receipt directory. For example, use separate user-owned
`install-config/` and `install-receipts/` directories outside those roots, with
a new receipt directory for this operation. On Windows, an existing receipt
directory must already have the required private permissions; the installer
does not repair unsafe shared directories.

Use these inputs with the acquired `yugoo-design install --host dsh` route.
An explicit `--dry-run` writes `<planSha256>.dsh-plan.json` in the receipt
directory and returns its `planFile`; `--apply --plan <absolute-planFile>` consumes
that saved file with the same config and profile. The direct route without
either flag orchestrates these stages and uses a fresh receipt subdirectory.
Use the returned `planFile`, not a copy of the CLI's display object. Ordinary
Host-managed registry updates inspect the current profile and need no historical
Yugoo receipt. When supplying optional successful history with `--previous-receipt`,
use the same receipt in both stages. Older acquired versions retain their own
receipt requirements; use their actual help. Keep the returned plan and result
paths. Before native apply,
the installer retains `<id>.dsh-prepared.json`; a completed result is stored as
`<id>.dsh-result.json`, with command logs alongside it. A prepared record or
failed result does not establish a successful installation. Inspect the retained
partial state before retrying; this adapter does not automatically roll back an
interrupted native package operation.

After the official CLI operation, check the selected profile's Plugins page and
enable `@yugoo-design/dsh-design-system-dsh` if it is installed but disabled.
Use normal host restart/reload only when needed, then verify `/yugoo` and the
embedded Design Panel. The adapter acquires its exact native module dependencies;
users do not manually install each internal package or modify host sources.

#### QwenWork import and MCP activation

Use `pnpm exec yugoo-design install --host qwenwork` with the real public
`--node-executable`, verified `--qwenwork-runtime` JSON, an external
`--destination` and a numeric `--suite-version`. The runtime JSON contains
`executable`, `worker`, `nodeExecutable`, `executableSha256` and `workerSha256`
from the intended native installation; the Agent discovers and verifies them.
An owned update uses its `--previous-receipt` and a greater native suite version.
The returned suite and connector paths identify the materials for activation.

First use the installation capabilities advertised by the current QwenWork
conversation. Its bundled `qwenwork-guidance/guide-mcp.md` describes discovering
the actual settings keys with `qw_query({key: "qwenwork"})`. When the returned
plugin entry advertises `install_from_path`, follow its schema with the prepared
suite. When the connector entry advertises `add`, use the generated
`design-system-mcp.json` connector's `command`, `args` and `env` as its `config`.
Reuse an existing working connector. Query the returned detail key to confirm
connection and tools, then make a real tool call. These are native Host actions,
not another Yugoo CLI or desktop-control endpoint.

If the Agent cannot complete a required action through those native tools, give
the user these UI steps and the corresponding generated files/configuration:

1. Open **Extensions → Expert Kits → Add → Upload suite**, select the generated
   `yugoo-design.zip`, install it and enable the suite.
2. Check its `design-system` connector. If tools are not connected and no working
   connector already exists, open **Extensions → Connectors → Add → Paste JSON
   configuration**. Paste the contents of the generated `design-system-mcp.json`,
   import it and enable it. With `--separate-mcp`, this separate step is required.
   Keep one active connector rather than importing it twice.
3. After adding/enabling the connector, verify a real tool call in the current
   task. If the tools are not exposed there, start a new QwenWork task, select
   the `yugoo` skill and continue verification. A ZIP or successful Skill import
   alone does not establish readiness.

Native connector actions can reload the tool pool. If the current conversation
already exposes and successfully calls the new tools, continue there; otherwise
use the host's new-task activation step above. A connected pool alone does not
prove that this Agent can call its tools.

These native UI steps follow QwenWork's [suite import guide](https://docs.qwenwork.cn/desktop/expert-kits)
and [connector guide](https://docs.qwenwork.cn/features/connectors).
The Agent adapts prerequisites, paths and shell commands to the actual environment;
historical test-machine paths are not additional installation requirements.
An acquired adapter's concrete unsupported-platform error still needs a product
fix; do not manufacture another machine's paths or claim success from preparation.

#### WorkBuddy market activation

Use `pnpm exec yugoo-design install --host workbuddy` with the real public
`--node-executable`, an external persistent `--destination` and a numeric
`--suite-version`. Import the returned `nativeImport.market` directory through
the native marketplace importer and enable `yugoo-design` and its MCP connection.
In the inspected desktop, the path was **Skills → Skill Market → Suites → +
(Add Marketplace)**; use the equivalent control advertised by the current host.
A full plugin belongs in the marketplace importer, not the standalone Skill ZIP
importer. On update, keep the same owned market directory, supply its
`--previous-receipt` and a greater suite version, then use the market's **Refresh**
and **Update** controls in that order. Verify the loaded `yugoo` Skill and tools
in the original host after any required normal reload or new-session action.

<!-- npm-package-guide:end -->

The marked npm guide above is shared by stable packages and non-fixture prebuilt
candidates. Candidate copy identifies the unpublished version and uses the
received archive path for acquisition; host setup remains the same maintained
guide. Fixtures and legacy candidates without prebuilt dependencies retain their
own setup instructions. Product release preparation and publication are separate.
Assembly defaults to candidate copy. The current `--distribution stable` mode
uses the exact product name and stable version and sets public access with the
`latest` tag. It neither publishes nor
marks runtime, registry or release validation complete. Historical beta assembly
records retain their original options; beta is no longer the current release mode.

Directory development packages and npm releases use different installation
routes. Use the acquired release's README and help for native installation;
the [release and compatibility guide](../../docs/wiki/preview-status.md#current-release-and-use)
explains version selection and host activation boundaries.

yugoo-design uses one product CLI entry, with `--host` selecting its existing
host adapter. Companion is the shared runtime within that distribution; users
do not install a second Companion product after installing yugoo-design.
For DSH, the installer reads the product's `release-hosts.json`
and installs the mapped aggregate and internal modules automatically into an
existing DSH host; users do not separately acquire each internal module.
DSH remains an external host. The default entry returns the mapped native
`plugin_manager` request for execution in the current DSH conversation.
An explicitly selected advanced CLI transaction requires an existing
`--profile`, official `--dsh-config` pins and an external `--receipt-dir`.
Use `--dry-run`, inspect the saved plan, then `--apply --plan <saved-file>`.
An optional aggregate override must equal the bound product mapping. An explicit
credential-free HTTPS `--registry` selects a download mirror without changing
that exact aggregate or the canonical release origin. Pass the same choice to
dry-run and apply; existing receipt-owned updates must retain both their origin
and effective registry. Registry migration is not implicit.
Normal DSH registry updates use the current Host profile, including installations
made through the official CLI or Plugins interface. They do not require an old
Yugoo installer receipt or the old acquired installer directory. An optional
`--previous-receipt` verifies supplied successful history; it does not authorize
the user's new update. Current package identity, saved-plan drift and preservation
of unrelated configuration are checked independently.
The maintained DSH mapping keeps the internal
`@yugoo-design/dsh-design-system-dsh` identity and `https://registry.npmjs.org`
origin. The unified release preparation derives its exact aggregate version from
the product version; always inspect the acquired package's own
`release-hosts.json`. Earlier packaged mappings selected aggregate
`0.1.0-beta.2` with eleven owned DSH packages, including
`@yugoo-design/yugoo-design-git-native`, at that same beta version. Those frozen
maps remain historical evidence rather than the unified product's release set.
Native suite and Kit/Bundle content versions are separate.
These target values do not establish
registry availability or an accepted public installation. Older
or unbound candidates retain the explicit aggregate/registry compatibility
route, while malformed mappings fail before invoking the host CLI.

`scripts/companion-npm-candidate.mjs` accepts an explicit `fixture` boolean.
A non-fixture candidate requires an explicit npm `packageName`, a canonical exact
`version`, and the official exact `@ladybugdb/wasm-core@0.21.1` dependency.
Fixture scopes cannot identify that
candidate; scoped names must match the explicit scope. Stable mode requires the
product name/version and matching DSH mapping. Assembly leaves `publishReady` and
`releaseValidated` false; it does not install a host or establish runtime, model
or platform acceptance.

Maintainers preparing a new npm release should use the
[current preparation and publishing guide](../../CONTRIBUTING.md).
Use the current release tooling and declared product version; historical beta build commands are not the default acquisition route.

### Registry acquisition by the host Agent

Use the [shared prompt in the current host](HOSTS.md#default-prompt-any-supported-host).
The Agent first checks the required exact `yugoo-design` version,
records the exact release and integrity, then acquires it in a durable,
version-specific directory. The acquired package README and CLI help describe host setup; online
guides are supplementary references, not an acquisition prerequisite. With no version specified, resolve `latest` once
to an exact published stable version and keep its integrity for the remaining
steps. If the tag points to a prerelease, report the mismatch and stop rather
than choosing another version. An explicit version request takes precedence;
do not substitute a historical example version.

```sh
yugoo_version=$(npm view yugoo-design@latest version --registry=https://registry.npmjs.org) || exit
node -e 'if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(process.argv[1])) { console.error("Expected an exact published stable npm version"); process.exit(1) }' "$yugoo_version" || exit
npm view "yugoo-design@$yugoo_version" version dist.integrity engines.node --json --registry=https://registry.npmjs.org || exit
```

Record that metadata. Reuse a matching retained installation when its runtime
and host receipt satisfy the request. Otherwise select a new durable directory
for this exact version, outside the user's project, and run the following from
that directory in the same shell. A missing release stops installation;
metadata alone does not prove archive acquisition or native activation.

```sh
pnpm add --save-exact "yugoo-design@$yugoo_version" --registry=https://registry.npmjs.org || exit
pnpm exec yugoo-design --help
```

Use the same package manager and retained installation for subsequent commands.
The selected release's own metadata and instructions describe whether it carries
the prebuilt runtime; older archives retain their original behavior.

Continue through the host's real registration adapter below. On update, acquire
the new exact version in a new durable directory, retaining the old package and
owned receipts; follow that adapter's supported update or uninstall/re-registration
route. Normal host startup, the actually loaded version and the design cycle need
their own verification. A received exact tarball can replace registry acquisition
for pre-publication checks only. Neither this example nor the prompt publishes
a package or establishes installation acceptance for every host.

### Claude Code and Qoder CLI: persistent native registration

First acquire the exact release as above, then register the plugin once using
the package's `yugoo-design` executable.
These examples run from that npm installation directory; replace each absolute
path with your actual native executable and a separate receipt directory:

```sh
npx --no-install yugoo-design install --host claude-code --claude-executable /absolute/claude --receipt-dir /external/receipts
npx --no-install yugoo-design install --host qoder --qoder-executable /absolute/qodercli --receipt-dir /external/receipts
```

Run registration from the intended native user's environment. Qoder optionally
accepts `--qoder-config-dir /absolute/profile` for an explicitly selected profile;
otherwise the native CLI resolves its normal configuration directory, including
`QODER_CONFIG_DIR`. Do not substitute a test profile when claiming installation
for your actual account.

Successful registration persists in the selected user's native plugin registry.
After it succeeds, start Claude Code or Qoder CLI normally in your intended
project workspace and use `/yugoo-design:yugoo`; you do not need to repeat
`--plugin-dir` on every start. Restart an already running host to pick up its
new registration. Keep the exact npm installation directory available: the
installed plugin's shared runtime entry points back to it. Moving or removing
that directory breaks the registered entry.

For Qoder, an unchanged owned same-version registration is a no-op. A different
version or modified registration is refused rather than silently replaced;
follow the reported native uninstall/re-registration guidance explicitly.
Foreign same-name registrations are not taken over. Inspect any failed receipt
before deciding how to proceed; a failed operation is not successful
registration and does not authorize deleting unrelated host state.

Registration and separate native-list readback do not establish MCP startup,
runtime dependency loading, model execution, panel saving/reopening or GRA/KAG
success. Use `yugoo-design check-runtime --host HOST --receipt-dir /external/diagnostics`
for dependency diagnostics, then check the tools/skill in a new ordinary native
conversation and verify the intended design cycle separately. This is not
all-version or all-platform certification.

### Desktop npm package preparation

Desktop preparation creates QwenWork expert suites and a stable WorkBuddy
market from an already acquired exact npm version. Use `prepare-desktop`, or
`install --host qwenwork` and `install --host workbuddy`, which delegate to the
same preparer. Historical beta.1 archives expose their original standalone
preparation command and help.
Neither route contacts npm, registers a host, edits a native profile, launches a
model or verifies that the imported Skill is loaded. Native import and activation
are still required, and the user's host starts normally.

First acquire the reviewed exact release in a durable dedicated npm directory
using the package's declared Node engine and the
[existing npm acquisition route](#registry-acquisition-by-the-host-agent).
Set the supported CPU environment before acquisition and keep dependency
lifecycle scripts enabled. Resolve `latest` once for ordinary installation and
retain the acquired exact version and integrity. A received verified tarball is
the preflight alternative. From that installed package:

```sh
npx --no-install yugoo-design prepare-desktop --help
npx --no-install yugoo-design prepare-desktop --target workbuddy --package-name yugoo-design --package-version EXACT_NPM_VERSION --suite-version EXACT_NATIVE_RELEASE_VERSION --node-executable ABSOLUTE_WINDOWS_NODE --destination EXTERNAL_PREPARATION_DIRECTORY
```

QwenWork uses `--target qwenwork` plus `--qwenwork-runtime ABSOLUTE_JSON`.
That JSON contains only `executable`, `worker`, `nodeExecutable`,
`executableSha256` and `workerSha256`, from the intended native installation.
By default the expert ZIP already contains its MCP configuration; the emitted
`design-system-mcp.json` describes the same connector. Enable only one
`design-system` connector. If it is not connected, use the generated JSON through
the [native connector steps](HOSTS.md#install-or-update-qwenwork), preserving any
applicable organization policy. `--separate-mcp` prepares
a suite without its connector for an organization requiring that arrangement;
it does not alter the organization's policy or acquire another runtime.

Native desktop preparation uses the current platform's absolute runtime, Node
and destination paths. On Windows, they must match their actual roots. Explicit
preparation for a separate Windows target uses `--npm-root-windows` and
`--destination-windows`; those mappings and native byte pins remain unverified
until tested there. No drive mapping is guessed. Preparation rejects native-profile
destinations and package/resource drift, and leaves the acquired npm package unchanged.

QwenWork keeps machine-specific pins outside the npm runtime. Its generated
connector loads a preparation-owned bootstrap file URL through Node `--import`; the
prepared Skill explains the same prefix for shared CLI commands. Native Hooks
retain their own configuration and protocol. The external configuration locator
does not grant admission: exact native process, executable/worker bytes and
conversation checks remain mandatory, with the prior default retained when
no external configuration is specified.

For an owned update, acquire a new exact npm version in a new stable directory,
use a greater native suite release version and pass
`--previous-receipt ABSOLUTE_SUCCESSFUL_PREPARATION_RECEIPT` with the same
destination. The previous package, runtime and prepared artifacts must still
match their receipt. WorkBuddy retains one market path, atomically updates its
manifest and preserves the old suite/runtime; QwenWork emits a new versioned
ZIP/configuration. Never overwrite the previous npm directory or silently
reuse a stale receipt. An interrupted preparation may leave bounded partial
outputs: retain them for inspection rather than importing or blindly retrying.

Use the host's supported importer/Refresh/Update route for the prepared output.
For WorkBuddy, refresh the market catalog, confirm its listed version, then
update the suite. For QwenWork, import/enable the new versioned suite and retain
only one permitted connector to the prepared runtime. Restart the host normally
or open the new session it requires, then verify the actually loaded `yugoo`
version, tools, original conversation and saved-edit consumption. Updating the
npm runtime, preparing materials, refreshing/importing them and reloading the
host are distinct steps; an old session can still hold an earlier runtime.
Current registration may require the native GUI; preparation is not evidence of an Agent-callable registration API.
The existing preview suite version and npm version are distinct exact pins.
The old fixed candidate does not gain this command without a new separately
identified build and installation.

The old session-only route remains an optional diagnostic command:
`yugoo-design plugin-directory --host claude-code` or `--host qoder`.
It returns `launch.executable` and `launch.args` for native `--plugin-dir`
loading without persistent registration. `plugin-directory-ready` means only
that required files are present, not that the host or runtime has run. This
diagnostic route is not a substitute for the persistent installation above.

### Persistent registration transactions

#### Codex Desktop: prepare from the acquired npm package

Mac users can use this same desktop installation in ChatGPT Work with local
execution. After enabling the plugin, open a Work conversation and ask Yugoo
to open Smart Questions in the Design Panel. When the desktop provides
`design_chatgpt_panel`, keep the app and Panel running. Click Save & continue
to resume the original conversation, even after its reply has finished.
Automatic GRA reviews run independently. Codex uses its existing local route.

Run the package's own command from a durable installation of an exact version:

```sh
npx --no-install yugoo-design install --host codex-desktop --destination /absolute/user-home/plugins/yugoo-design/EXACT_VERSION --receipt-dir /absolute/external/receipts --node-executable /absolute/existing/public/node
```

Choose an existing parent for the new source directory. The destination must be
inside the intended user's home, outside the acquired npm package, and unused.
The command reuses the existing public Node, checks the acquired runtime, and
prepares a small immutable plugin source plus the personal marketplace entry.
Its launchers retain exact references to that npm installation; runtime files,
dependencies and Node are not copied. Keep both the npm directory and prepared
source at their recorded paths. `--user-root` selects an explicit profile root
for preparation, including an isolated test profile.

Preparation returns `hostRegistered: false`, `installed: false` and
`loaded: false`. With an official Codex CLI that supports `plugin add` and uses
the intended desktop user/profile, install the returned selector:

```sh
codex plugin add RETURNED_SELECTOR --json
```

For the default personal catalog, that selector is `yugoo-design@personal`.
Otherwise use the desktop's supported plugin installation entry. Ask the user
only for required UI activation or normal reload, then return to the intended
conversation. Confirm the actually loaded version and invoke `$yugoo` for help
or project listing. Preparing the catalog or completing `plugin add` does not
prove that an existing conversation loaded it. Ordinary installation does not
require creating a project, downloading embedding models or running a full
Panel save/reopen regression.

For an owned update, acquire the selected exact npm release in a new stable directory,
choose a new source directory, and pass the previous successful
`--previous-receipt /absolute/receipt.desktop-marketplace.json`. The same selector
is updated while the old source, npm version and receipt remain intact. This includes
a new source with the same version number. Explicitly install the selected source
through the native host and verify the installed `codex-desktop.json` source
`npmRoot` and runtime receipt; a version label or passive refresh does not prove
that the source changed. Modified sources, runtime inputs or a conflicting Yugoo
catalog entry are retained and rejected.

`--dry-run` prepares the source and saves a plan without updating the catalog.
Apply it using `install --host codex-desktop --apply --plan /absolute/saved-plan
--receipt-dir /absolute/external/receipts` from the same acquired npm package.
Do not add a new destination, Node selection or previous receipt during apply;
the saved plan already binds them. An existing exact `--runtime-receipt` may be
supplied during preparation instead of repeating its runtime check.

#### Codex CLI registration transactions

The Codex persistent npm installer currently admits only the reviewed local-plugin JSON protocol
for Linux x64 `codex-cli 0.160.0` and `codex-cli 0.162.0`. The executable may reside
at a different installation path, but its actual path and bytes are pinned and its SHA is
checked before and after commands. Unknown versions, architectures or plugin
list formats are rejected. Production registration requires the actual user
profile, a non-fixture package and the matching installed-runtime receipt;
protocol admission alone is not release-payload acceptance.

The 0.162.0 qualification used the actual binary in isolated mount, process and
network namespaces with synthetic local plugins. It verified JSON registration,
cache/configuration ownership, repeat installation, upgrade, failure compensation,
fresh-process recovery and rejection of foreign edits. It did not read real
credentials, invoke a model or establish native Agent consumption of the product.

Use the saved plan JSON file unchanged for apply. The CLI's returned display
object includes `planFile` and is not the saved plan body; passing that object
or editing a plan without a matching digest is rejected before installation
effects. Recovery and uninstall require the matching owned transaction receipt
and preserve unrelated registrations, project data and shared npm files.
Claude Code's explicit user-scope plan/apply/recovery/uninstall routes remain
available; the normal persistent entry above delegates to that native adapter.
Qoder uses its native local-directory install and independent registry readback,
not the Codex transaction protocol. Synthetic or isolated registration checks
do not establish a complete user design cycle or arbitrary upgrades. The separate DSH
aggregate route and its partial-state limits are documented in the
[DSH installation guide](../dsh/README.md#installation-target-and-current-package-composition).

Advanced DSH CLI package installation waits for the official CLI to finish; it has no default
120-second probe deadline. Programmatic callers may supply a cancellation signal
or an explicit deadline. The npm entry forwards cancellation through the Desktop
bridge rather than killing that bridge before it can retain an installation
receipt. A cancellation request or a parent CLI exit does not prove that Windows
pnpm descendants have stopped: interrupted receipts mark that state unverified
and never authorize an automatic retry or takeover of a partial aggregate.
Retained diagnostic output is bounded to 1 MiB per stream in private files beside
the external receipt, with paths and hashes rather than raw output in the JSON.
Receipts record total observed bytes and whether the retained log was truncated.
Filling that log does not stop the command or turn a successful install into a failure.
The CLI also streams that output to stderr while installation runs, including
through the Desktop bridge, even after the retained log fills; stdout remains the
final JSON result. Progress output does not establish completion and does not
trigger another installation.
On Windows, an existing receipt directory must pass the shared owner, protected
DACL and safe-ancestor checks; its permissions are never silently repaired.
New receipt directories receive the shared private-storage protection. An unsafe
existing directory is refused before native installation or raw output writes;
choose a new owned receipt directory instead of modifying old evidence.
Receipts distinguish timeout, cancellation, launch and native exit failures.
An isolated custom runner can also report its own output-limit failure.
`userConfigurationStatus: unverified` means readback failed, not that
user configuration was proven changed. Workspace and foreign-ownership checks
remain strict; native exit zero alone cannot establish registration success.
Configuration readback accepts each profile Bundle's current official single-file
or ordered multi-file patch declaration through the pinned Loader's
`bundlePatchPaths`. Each file retains package containment, realpath and regular-file
checks; composition still rejects skipped-patch warnings. This parses configuration
without activating plugins or changing the profile.

These are current source capabilities, not a claim that the final npm payload
has been installed or that every host, platform or recovery scenario passed.

## Build and verify (repository checkout)

### Hot development UI (HMR)

Install the workspace dependencies with the checked-in pnpm version/lockfile,
then use `pnpm dev:companion -- --help`. Supply explicit existing project, isolated
state, installed Kit, host and exact native session identity. The development
command starts the same Companion backend with Vite middleware on its loopback
port (default 41593); no second API proxy, model client or user-profile changes.
Use the private startup connection's token once in the URL fragment as usual.
Studio remains at `/?view=studio`; trial children inherit the development factory.
React components use Fast Refresh and plain CSS updates without a page reload.
Non-component exports can invalidate a boundary and reload the page, so protect
unsaved work; backend, Kit/schema and build-configuration changes require restart.
The source/optimizer cache is reused, not a repeatedly copied release tree.

```sh
pnpm dev:companion -- --project /absolute/design-project \
  --state /absolute/isolated-state --kit /absolute/installed-kit \
  --host claude-code --thread <exact-existing-session-id> --port 41593
```

For a development worktree intentionally reusing another worktree's unchanged
dependencies, use `pnpm --config.verify-deps-before-run=false dev:companion -- ...`
after checking the required dependencies explicitly; do not let an automatic
install replace the shared dependency directory. Initial optimizer startup can
take longer than subsequent launches; wait for the UI before editing.

The isolated live-Hook UI runner also accepts `--serve-ui --hmr --port=41593`
and its existing `--reuse-root=<retained isolated root>` option. That runner starts
an explicitly isolated native Claude session; the general development command
only binds the supplied existing native session. These are not interchangeable
claims about installed-host coverage.

Development is opt-in. The ordinary HTML/assets, authentication and release
build are unchanged; development files and Vite dependencies do not enter the
plugin payload. Stop only the development process you started. Run the normal
build and relevant checks before delivery; HMR is not packaging verification.
Implementation follows [Vite backend integration](https://vite.dev/guide/backend-integration)
and its [server options](https://vite.dev/config/server-options).

Focused checks cover real React/CSS transforms and synthetic child transport,
not native trial completion:

```sh
node --import tsx --test packages/companion-dev/test/frontend.test.mjs \
  packages/companion/test/dev-frontend.test.mjs
```

### Normal build

The standalone Studio can expose a same-build Component Library alongside Kits
and Bundles. It reads Core's real catalog and uses the shared DSL renderer for
trusted isolated examples; it does not run a model, save a project or load
third-party executable components. Full example declarations and a source-only
extension prompt can be copied. The prompt embeds the canonical
`plugin/design-system/skills/design-component/SKILL.md`, also carried by the
existing Codex, Claude Code and Qoder package slots. WorkBuddy's separate package
and installed-host Skill activation require their own acceptance.
Focused checks (no installation or host credentials):
`node --import tsx --test test/component-skill-package.test.mjs test/component-skill-resource.test.mjs`.

Use the repository's existing installed dependencies. Build Core and refresh
the shared Panel stylesheet before the browser, then finish building before
starting tests/the companion. The plugin and same-source npm candidate builders
run the existing Panel CSS build themselves. When invoking tsdown directly,
include the CSS step below so the browser uses the current shared styles.

The server's normal build selects Core APIs through `src/core-entry.ts`. When
wiring another Core API into Companion, retain its canonical export in that
entry and its regression in `test/core-entry.test.mjs`, then run the normal
`tsdown.server.config.ts` build. Core `lib` and source MCP fixture tests exercise
their own import path and do not cover this packaged selection.

```sh
pnpm --filter dsh-design-core build
pnpm --filter dsh-design-panel build:css
cd packages/companion
../../node_modules/.bin/tsdown --config tsdown.config.ts
../../node_modules/.bin/tsc --project tsconfig.typecheck.json
node --test test/companion.test.mjs
node test/browser-smoke.mjs
node --test test/codex-transcript.test.mjs test/style-loader.test.mjs
node test/browser-conversation.mjs
```

## Build a relocatable Codex development package

### Build from an independent public-source checkout

Use Node.js `>=22.19.0`, Git, and the pnpm version declared by the source root's
`packageManager` (currently `pnpm@11.7.0`). Run these commands from that root:

```sh
pnpm install --registry=https://registry.npmjs.org
pnpm run build
node packages/companion/build-plugin.mjs /absolute/existing-parent/yugoo-design
```

Install dependencies in this checkout normally; do not copy a development
checkout's lockfile or `node_modules`, or link to its workspace. The public
source uses the exact public npm dependency `@ladybugdb/wasm-core@0.21.1`
and includes the existing offline DSH pure JSON snapshot and license inputs
used by the build. It does not require historical Ladybug vendor inputs.
The root build builds the declared workspace packages;
it does not itself build Companion. The existing `build-plugin.mjs` command
then builds Companion's browser and server entries and packages its Knowledge
runtime, authoring reference, Web App Kit, and host overlay. Companion does not
need a new workspace `package.json` for this entry.

The output parent must already exist. Use a new `yugoo-design` directory; the
legacy name `design-system` is also accepted. The command refuses to overwrite
an existing target. Omitting the output argument
creates a new directory under `packages/companion/dist-plugin` and prints its
exact path. `--qoder` or `--claude` before the output argument selects the
corresponding overlay; the default is Codex.

Before packaging, build or obtain all three native addons matching
`packages/git-native/SOURCE.json`; generated binaries are not public source.
By default they are read from that package's `native/` directory. Pass
`--native-git-artifacts /absolute/pinned-package-root` before the output argument
to use an existing artifact set without copying a Rust build cache. The ordinary
npm candidate builder accepts the same flag. Both paths verify the current
loader, source inputs, notices and exact prebuild hashes, and refuse missing or
changed materials. They never download a substitute Git executable or fall back
to one when a binding cannot load.

Normal browser builds give the reviewed Pica 7.1.1 and image-blob-reduce 3.0.1
module `//#region` comments stable `node_modules/` labels when reusing a dependency
directory outside the checkout. Only parsed line comments matching these exact
bundled module identities change;
executable strings, original notices, physical module evidence and exact loader
checks remain intact. This avoids path-only chunk hash drift without admitting
changed worker code or borrowing older compiled output.

Normal static Pica inspection uses the captured web output-module map to locate
the two source roles, rather than historical chunk names. It checks the actual
parent bindings and Worker strings against the pinned source, existing compiler
bytes and AST contract, including the static manifest. The bounded expected
parent normalization runs in memory with `write: false`; it does not rebuild
the product or change the retained candidate. Historical Blob fixtures and
probes keep their own exact byte pins and cannot certify this static branch.
Both static Worker tasks remain pending actual runtime evidence; compilation
does not establish browser execution, installed-host support or release acceptance.

This produces a directory-style development plugin, not a portable npm release
payload. Its packaged local inference dependencies are specific to the build
machine's platform and architecture; model weights are not included. Building
does not register or install a host plugin, start a host, or run a model.

The directory includes its own root `LICENSE` and `NOTICE`, plus
`licenses/DSH-LICENSE`. Existing font and icon materials are under
`licenses/third-party/whiteboard-fonts/`, `licenses/third-party/bpmn-font-0.12.1/`
and `licenses/third-party/lucide-react/`; ELK materials are under
`licenses/third-party/elkjs-0.10.2/`. Existing bundled JavaScript materials are
under `licenses/bundled-js/`. These materials retain their original licenses
and do not establish complete dependency inventory or release acceptance.

These are existing source-entry instructions, not a claim that an independent
clean build or final release acceptance has passed. In particular, an earlier
exploratory build using development dependencies is not that evidence.

### Install or update in Codex

Build from this checkout, then pass the **exact directory printed by the build**:

```sh
node packages/companion/build-plugin.mjs
node packages/companion/install-codex.mjs /absolute/build-output/design-system
```

For a distributed, already-built package, its included installer is equivalent:

```sh
node /absolute/design-system/install-codex.mjs /absolute/design-system
```

The installer places the package under the personal marketplace at
`~/plugins/yugoo-design`, preserves unrelated marketplace entries,
and invokes native `codex plugin add yugoo-design@<personal-marketplace-name>`.
Updates use the same command; builds carry a unique version suffix to avoid stale
plugin caches. Prior package files remain in a named backup directory reported by
the installer. It does not delete Design Projects, edit project-local `.codex`
configuration, or replace old test skill shortcuts. If a same-name registration
points elsewhere it stops rather than taking over that installation.

After installation, start a **new ordinary Codex TUI conversation** in your
workspace and exchange a message before opening a Panel. Use a workspace without
obsolete manual skill/MCP overrides. Check
that the `design-system` MCP tools and `$yugoo` skill are available, then use
`$yugoo new <name>`. Do not install duplicate project-local MCP/skill entries.
Native installation failure retains the package and prints a retry command;
installation success is not proof of model execution or GRA correctness.

Legacy workspace shortcuts can shadow a correctly installed plugin. Before
retesting an old workspace, inspect its `.agents/skills/design` and
`.codex/config.toml` for manual references to `dist-plugin/build-*`. Retire only
confirmed obsolete entries into a recoverable backup outside skill discovery;
do not replace them with another temporary build path or touch Design Files.
Restart the native session to reload both Skill and MCP from the installed package.

The Codex CLI entry resolves the main transcript by the exact thread UUID under
`CODEX_HOME/sessions` (default `~/.codex/sessions`) and validates its metadata
against the native working directory. `--transcript` is an explicit override,
not a requirement to search logs manually. Ambiguous or mismatched evidence is
rejected; absent evidence is reported as unavailable. Native agent tools belong
to the host session: Companion's inability to spawn foreground agents says
nothing about whether that session exposes native subagent tools.

Prerequisites: Node.js `>=22.19.0`, Git and a Codex CLI with `plugin add` support. Individual
Kit scripts can additionally require their declared browser/npm dependencies.
This remains a local development distribution, not a published marketplace release.

From repository root:

```sh
node packages/companion/build-plugin.mjs
node --test packages/companion/test/plugin-package.test.mjs
COMPANION_BROWSER_TEST=1 node --test packages/companion/test/plugin-package.test.mjs
```

The builder prints a new `packages/companion/dist-plugin/build-*/yugoo-design`
directory. It contains the manifest, launcher skill, compiled server/browser and
raw Web App Kit resources. An optional output argument must be a **new** directory
named `yugoo-design` (legacy `design-system` is also accepted); existing directories
are never overwritten. It does not
install or change personal marketplaces/configuration. The manifest source under
`plugin/design-system` is not itself runnable before packaging.

Run `node scripts/design.mjs --help` from the generated package. Its Panel server,
file inspection and shared validation run without repository `node_modules` or
an installed DSH. Builds still use this checkout and its pinned DSH pure JSON
snapshot helper; this is a build dependency, not a second runtime. The copied
Kit scripts keep their own declared npm/browser requirements.

The relocated-package test starts the **compiled** server outside the checkout,
uses real Git/file/schema operations, and captures a test-only `codex` subprocess's
argv. The earlier optional browser test edited a native question Panel and verified
the saved bytes. Neither test contacts a real Codex conversation. See
[verified scope](#verified-scope) for the acceptance boundary.

The browser test requires `agent-browser` and its local browser. It creates and
removes only temporary fixture projects and its own named browser session. It
does not open a user's browser or send a real Codex message.

From the built directory package, for an **isolated test project and dedicated
Codex thread**, use the exact package path printed by the builder:

```sh
node /absolute/build-output/design-system/scripts/design.mjs serve \
  --host codex --project /absolute/design-project \
  --thread 00000000-0000-4000-8000-000000000001 \
  --host-cwd /absolute/native-conversation-workspace
```

First open an ordinary Codex TUI in the intended native workspace and exchange
a message. Replace the UUID with that exact dedicated thread ID and pass the
actual native workspace as `--host-cwd`, independently of the Design Project
path. The repository-only `scripts/start-companion.mjs` helper has no
`--host-cwd` option and defaults native cwd to the project path; use the packaged
`serve` entry above when these directories differ. The command prints a
local authenticated URL. Do not share it. Optional `--kit` selects a local Kit
directory, `--transcript` selects the exact conversation's native log (not the
latest log), `--state-root` selects machine runtime and cache storage, and `--port`
sets a fixed loopback port. Ctrl-C stops this companion, not DSH.

## KAG / GRA trigger model (shared with DSH)

Companion's main Agent reads `design_main_context` and reports evidence-based
U/S/T with `report_design_clarity`. The ordinary report checks the selected
project, exact Kit content and saved Git Design evidence; it does not inspect
native call logs or enforce one report per user turn. Identical current reports
are reused; changed intent or corrected reasoning can produce another assessment
on the same Design checkpoint. Missing or failed assessment does not block
continuing authorized Design work.

Choosing **Save and assess next step** requests U/S/T through that existing main
Agent continuation before its next question, Bundle recommendation or closing
reply. Multiple saved edits can share one report of the latest state; unchanged
or replayed saves and an applicable current assessment need no duplicate score.
Later user stop/cancellation takes priority. Unavailable or failed reporting is
disclosed, without rolling back the saved Design or starting another model.

Persistent assessment scores/reasons and GRA suggestions/dispositions live under
`design_records/` in the project and are committed through the shared Core Git
path. The project is their sole durable authority, including after copying or
restoring Git history. Assessment display and main-Agent context read the
Git-published `design_records/clarity.json`. If a new report's publication fails,
the previous committed assessment remains visible; without one, the project
remains unassessed. The local replacement stays available for an explicit report
retry, and reads never commit or repair it. Native requests, run handles,
notifications, locks and rebuildable caches remain in machine runtime storage. Historical acceptance or
execution records never replace current native binding and permission checks.
There is no automatic migration or second read/write authority for old storage.
Save notifications remain independent: saved, sent and consumed are separate
facts, and an uncertain send is not automatically replayed.

Native project `help`, `status`, `list` and Spec preparation do not acquire the
project-command write lock or retain the mutable installed Kit. Explicit Kit
selection and content installation/upgrades still validate immutable content
and their write ownership.

Codex service-owned reviews follow their owning review's cancellation signal.
Companion adds no default deadline to configuration reads, model execution or
immutable snapshot reads, and no default quota on cumulative process output.
Integration callers can explicitly supply positive `configTimeoutMs`,
`timeoutMs` or `maxOutputBytes` options to `createReviewExecutor`; native provider
transport settings remain in effect. The executor consumes complete JSONL frames
as they arrive, keeps the latest Agent result and a small diagnostic tail, and
reports incomplete output, parsing failures and process exits at their actual
boundary. A single frame must fit the Node JSON parser's string capacity.
Completed configuration probes and cancelled processes still receive owned
process cleanup, including termination escalation when needed.

WorkBuddy 5.8.3 background review support is conditional on a verified native
background descriptor created after the current Companion connection opened.
The public `run_in_background` parameter alone can fall back to synchronous
execution. Unverified background capability keeps detached review requests pending; a content-free
readiness bootstrap is distinct from dispatching a real review. Structured
`TaskOutput` receipts establish terminal state. Source protocol fixtures do not
claim installed-host acceptance or permission to change Host settings.

Derived Design Knowledge (KAG) and GRA combine successful-publication defaults
with Agent judgement and explicit human requests. The runtime owns single-flight,
immutable version pins, stale-result fencing, atomic latest-complete publication,
save-first ordering, and finite attempts without busy-polling or automatic retries.
Each project's Design advisories settings provide GRA `continuous`, `auto`, and `off`,
plus `autoMergeWindowMs` (default 30 seconds) and `continuousIntervalMs` (default
10 minutes, configurable 1–1440 minutes). The lightbulb entry opens settings even
with no pending suggestions. Continuous scheduling runs online without
accumulating catch-up jobs. Native dispatch skips overlapping GRA work. An
independent `clarity` request in `prepared` or `running` state does not block
the next eligible GRA cycle. Clarity and KAG are independent. Reviewers receive
bounded existing disposition records; rejection does not expire automatically or
forbid findings supported by new evidence. Exact repeated evidence/actions are
suppressed at the shared journal boundary; semantic similarity is not a discard rule.

On Codex Desktop, the main Agent can dispatch eligible reviewers for an explicit human request. Bind each
request to the actual launch. Prefer its `runId`, then an exact `launchCallId`
or a unique `agentPath`. Resolve ambiguity from the same launch receipt.
The [Desktop adapter](HOSTS.md#native-integration-is-a-core-product-capability)
uses the current thread's paginated history only when the specific lookup needs
it. Ordinary dispatch and submission with an existing binding need no history
probe. If background work would occupy the conversation, follow the
[manual review choice](#explicit-foreground-gra-fallback) below.

Light/standard preparation can discover related original-source locators through
the existing pinned Knowledge query, independently of receipt reuse. It locates
source seeds, incident relationships and necessary endpoints in separate bounded
queries rather than traversing the captured first page as a whole graph. Light
uses direct file references; standard also labels semantic/Agent candidates.
The complete locator block, including its guidance, stays within the existing
32 KiB Knowledge UTF-8 budget. Oversized entries are omitted intact with partial
coverage; file references take priority and later short entries remain eligible.
Only current validated historical raw reads may be preloaded. Unread paths and
JSON pointers remain locators for ordinary source reading; partial, unavailable
or empty discovery does not establish missing dependencies or block a review.

For a current user task that explicitly names saved subjects, the main Agent can
supply `investigationFocus: {projectId, taskId, paths}` alongside `userContext`
through the existing prepare/recheck tools. Paths are exact project-relative
`design_files/<Bundle>/...` locators, resolved from that task rather than earlier
reviewer reads. The service admits only paths present in the request's pinned
project/Kit; missing paths are disclosed and ordinary reading remains available.
The normalized scope participates in request identity, including default-batch
reuse and the managed queue. Omission does not inherit an earlier task's scope;
a retry with the same manual request ID retains its original request. No model
classifier, synthetic active work or additional KAG maintenance is introduced.
The main-Agent entry instructions describe how to supply this input. Automatic
publication notices have no invented task focus. This Companion input does not
add an equivalent structured input to the separate DSH Agent adapter.
When task scope changes at the same checkpoint, existing automatic request
currentness checks still apply: an obsolete unbound publication request cannot
bind, and main reads its exact status before native launch. Managed execution
coalesces pending task scopes and rechecks before calling the Host executor.
When a new publication enters the queue during an automatic pass, it replaces
the unstarted automatic reviews and gets all three profiles. Already executing
children settle normally. Explicit per-publication and restored unknown-origin
work keep their pending coverage. Admission origin survives policy changes
and is never inferred from a missing manual ID. An explicit manual retry
resolves its own request before joining another running pass.

For native review preparation, launch only requests with `dispatch: true`.
Single and batch calls both distinguish a new request from an existing one.
When the foreground is waiting for an edit or a direct reply, or Auto is
grouping work on the current parent turn, GRA preparation returns
`outcome: deferred` with `feedback.reason: foreground-waiting`. A batch may
still return an independent clarity request. Without a direct executor,
ending the wait does not start a reviewer. A later request checks the current
handoff again. Explicit human rechecks use `design_recheck_reviews`.
An intervening knowledge archive alone need not trigger another automatic
review of the same evidence. Changed live files, scope or review depth still
matter. If a batch reports `revisionChanged`, none of its new IDs were issued.
The main Agent's status lists grounding, reflection and alignment under GRA.
An independent clarity review appears only after it is requested. For managed
reviews, `accepted` means the service admitted work. Check its status for the
actual run and outcome.

Companion additionally budgets optional locators and revalidated excerpts against
a 48 KiB target for the complete serialized initial MCP text response, including
JSON escaping, methods, schema, pins and guidance. Locators take priority; only
complete source ranges that fit are preloaded and counted as hits. Omitted ranges
remain available through ordinary pinned reads. This target is not a universal
Host limit: required methods, schema and input are never cut or refused to meet
it, even when they alone exceed the target. Receipt reuse on/off retains the
same locator selection before optional raw input is considered.

Native and foreground full reads place those originals in `evidenceReuse.reads`,
including source and range pins; the prompt points to that field. Consume the
whole response, not just its prompt or evidence counters. Check the supplied originals
against the request's source and range pins. Service-managed executors
currently receive only prompt/schema and therefore keep their originals inline.
Neither representation crops an observed range or changes the preload budget.

Reviewers initially call `design_read_review` with its default/full view to
consume the complete method, schema and pinned input themselves. Later
`view: "status"` reads return only lifecycle, revision/pins, current changed and
superseded flags, and the registered `nativeRun`. They neither preload evidence
nor qualify as initial request consumption. An explicit full read remains
available for recovery; stale status never triggers a hidden full response.
Existing exact-project access, native binding and submission checks still apply.
A reviewer needs a complete, parseable request before investigating. Report a
clipped or incomplete response to the parent and stop. Do not reconstruct the
method from a status receipt or repeat the model run. Desktop uses the actual
launch for binding and the stored binding for submission. The reviewer still
needs to read the complete request when the parent registered the launch.

Publication-pinned native GRA reviewers read original Design evidence through
`design_git_read` with the request's project, checkpoint and exact Companion
connection. Live `cat`/`sed`/filesystem or shell Git reads do not replace that
bound source contract. Service-owned reviews retain their immutable snapshot.
Ordinary current-worktree checks continue inspecting current files, including
unpublished edits; checkpoint-cached excerpts are not injected into those
requests, and live shell reads do not mint immutable-source receipts. Source
limitations remain local to the review, leaving foreground work available.

Native reviewers also bound the combined visible output of source-read batches.
Successful individual replies may still be clipped when printed together. Where
the Host already retains same-run results, reviewers can display missing relevant
text from those exact replies instead of repeating source calls. This adds no
product cache or Host API: unchanged pins and ranges remain mandatory, and stored
metadata or a complete source page does not prove omitted text was visible.
Reviewers retain the evidence needed for their findings and follow the actual
returned continuation rather than guessing another offset.

Original-source observations may be shared across review profiles; each run still
selects its current relevant paths/depth and revalidates every blob and range.
Review methods, conclusions and dispositions remain independent.

For standard-depth automatic publication reviews, current changed fields can
also locate uniquely named records with explicit owner-qualified references in
other current records. These textual candidates retain source pointers and do
not establish dependencies or findings. Ordinary source reading remains necessary
when names are ambiguous, references are absent or the bounded inventory is partial.
This optional discovery does not inherit previous review focus or change light,
manual or whole-project review policy.

Reviews can reuse selected original text ranges whose current Git blob identity
still matches a prior observed read. The observations live in the project's
existing advisory Journals; they contain locators and ranges, not saved AI
conclusions or full-file copies. Each run retains current methods, depth and
source discovery, including new dependencies and changed search results.
On Desktop, a `design_git_read` text request can include the review's optional
`reviewId`. Only actual matching pages returned by the service count towards
reuse. An unassociated read can still inform the review. Service-managed
shell reads and other formats without verifiable returned pages remain
unknown. For a controlled same-build comparison,
`YUGOO_ADVISORY_EVIDENCE_REUSE=off` skips original-excerpt preparation and
injection while retaining successful-read capture, current methods and ordinary
read tools. This does not alter scheduling or profile depth. A missing observation or optional
reuse failure leaves ordinary source reads and settled advice available.


Shared defaults on every host (DSH and Companion):

- **Open/activation never auto-indexes.** Opening a project samples cheap
  durable state only. DSH injects a compact `<design-knowledge-status>`
  notice into the next main-conversation boundary; Companion exposes the
  same snapshot through `design_knowledge_status` (MCP) / `knowledgeStatus`
  (HTTP) and merges it into save/finish tool responses.
- **Successful save settlement auto-indexes.** Panel saves and successful Bundle
  publications admit bounded KAG maintenance even without graph visualization.
  Worker drafts, status reads and advice publication do not trigger maintenance.
- **GRA follows the user policy.** Bundle publication and the save in Save and
  continue notify the same scheduler. Auto merges publications during the quiet
  window. Continuous checks the latest published version at the configured
  interval. Off still allows an explicit human `design_recheck_reviews` request.
  Optional Panel preparation, the continuation message and KAG run independently.
  Historical results cannot update current KAG.
  In Auto, the first review and later reviews use the same three conditions.
  A publication is pending, the current foreground handoff needs no user
  input, and no multi-Bundle group is running on the same parent turn.
  A matching Panel edit releases `must_edit`. A new direct reply releases
  `user_continue`. A migration, an explicit `multiple_bundles` scope, or
  two distinct admissions on the same turn group pending work until the
  parent ends. A single publication can be reviewed without a second Bundle.
  Releasing a wait only rechecks the existing queue and its timing policy.
- **Automatic review needs a direct executor.** Companion calls the configured
  `reviewExecutor` when a review is due. Without one, `automaticReviews` is false
  even if the main Agent can run a manual review. The ordinary conversation
  transport carries no automatic review notices. The installed entry reports
  `backgroundReviewBackend`. A configured backend can still fail at execution
  time if the account is signed out or lacks quota. Check the review result.
- **Explicit bounded entries remain.** `design_refresh_knowledge` (MCP) /
  `refreshKnowledge` (HTTP) admits at most one maintenance pass for the
  current generation and returns a structured `accepted | noop | rejected`
  result with the exact target checkpoint/generation. A failed generation
  stays failed until an explicit request re-admits it once; the runtime
  never loops on its own. Native GRA reviews keep the existing
  `design_prepare_review(s)` / bind / submit native flow.
- **Honest state vocabulary.** One closed union shared by all hosts:
  `current | due | queued | running | failed | disabled | unavailable |
  unknown`. `current` derives only from the durable latest-complete
  publication matching the authoritative Design Files head; `due` keeps the
  latest complete generation readable and always reports both heads;
  `running` requires a real pipeline/subagent, never a mere queue entry.
  Ordinary Companion context also reports its read basis and coverage. A verified
  source-only view can be available while semantic maintenance is `failed`;
  its pinned queries use the same source-only view. Complete publication and
  advisory review capture keep their existing stronger guarantees.
- **`knowledgeAutoRefresh: true`** is an explicit host opt-in that restores
  the legacy on-open indexing behavior. The default is `false`. It never
  waits for the open response and never sends an implicit prompt.

### Bounded native media evidence

Use the existing native Host to read media evidence when a design review needs
actual pixels or audio. The optional local adapter prepares derivatives only:

```sh
node /absolute/plugin/scripts/design.mjs inspect-media \
  --project /absolute/design-project --request /private/selectors.json \
  --media-decoder /absolute/available/ffmpeg --state-root /private/derived-state
```

The selectors bind the real project id, full commit and Design Files-relative
path, for example `{ "project": "exact-project-id", "checkpoint": "full-commit",
"path": "example/source.mp4", "frames": [{ "time": 1.5 }],
"audio": { "start": 1, "end": 3 } }`. Omit unneeded frames/audio; omitting both
reads source metadata only. An optional frame `crop` is `{x,y,width,height}` in
source pixels. The current adapter supports MP4/MOV, Matroska/WebM, MP3, WAV and
Ogg through an explicitly selected FFmpeg with the seekable `fd` protocol. It
does not install software, allow container network/file references or fall back
to a broader parser. Missing capabilities are reported without blocking Design.
If more than one video or audio track is available, supply its absolute input
index in `videoStream` or `audioStream`; the receipt records the selected codec,
language and available audio layout. Attached pictures are not selected as video
by default. This entry is a supported native command, including for a bound GRA
review; it does not authorize calling Companion internals or bypassing the
review's pinned read and submit tools.

Each call admits at most eight frame selectors and a thirty-second audio range,
with 1280-pixel maximum image dimensions and 8 MiB per PNG or PCM WAV. Audio keeps
the source rate and channel count while converting to PCM16; the receipt gives
the actual decoded interval and marks a shortened interval incomplete. Images
record crop/resize, source sample aspect ratio and RGB24 conversion. An unknown
sample aspect ratio uses raw-pixel geometry with an explicit fidelity limitation.
The CLI
has a 120-second preparation cancellation signal. These are inspection-operation
budgets, not project/media storage limits or GRA model deadlines. A failed sample
does not discard its successful siblings. The receipt retains exact source
identity, actual decoded PTS, crop/resize, derivative hashes and audio transforms.
All derivatives stay in private machine state outside the Design Project.

Read returned images with native image tools; listen only with a verified native
audio capability. The adapter always starts with inspected/listened/accepted
coverage false. It never certifies the whole video or feeds derivatives into KAG
as independent facts. A current workspace file is usable for an old pin only
after its complete streamed Git blob hash matches. Review revision capture uses
content SHA256 for artifacts up to 64 MiB and a tagged Git object identity plus
byte count above that size, consistently for committed and live evidence. A
large artifact is not omitted and its Git OID is never labeled a content SHA256.
Existing large-media projects can receive a one-time evidence revision change;
previous review requests and results remain historical. Identifying a large
committed source does not decode it: if its bytes no longer match the workspace,
this adapter reports unavailable evidence rather than substituting a live file.
Small-blob immutable read limits and source-mutation checks remain. Native/installed/GRA
acceptance remains separate from decoder or source tests.

### Explicit foreground GRA fallback

Background capability and the ability to review a design are separate. The
shared source implementation asks the user to choose **Disable automatic GRA**
or **Run this review synchronously in the main
conversation** when background execution is unavailable or a native asynchronous
run still occupies the main conversation. Explain that the latter
occupies the conversation. Without a selection, change no policy and start no
review. Disabling automatic GRA reuses `off` and preserves manual review.

With background execution that leaves the main conversation available, manual
review retains its asynchronous route. Otherwise, confirmation authorizes only
the requested foreground batch: the main Agent
reads the same Grounding, Reflection and Alignment profiles and submits their
results through the shared review path. It does not need to bootstrap a
synchronous child, supply a background descriptor, or enable a permanent
automatic foreground policy. Existing input pins, schema validation, stale-result
checks and Git-backed advisory records remain. U/S/T is main-Agent assessment;
KAG has its own lifecycle. Neither is disabled by unavailable background GRA.

Read the full existing policy with `design_read_review_policy`; choosing `off`
changes only its mode through `design_update_review_policy`, retaining the
other settings. A confirmed one-time request uses `design_recheck_reviews` with
`executionMode: "foreground"`; the default stays `background`. The main Agent
uses `design_read_review` and `design_submit_review` without `nativeRun` only
for that explicit foreground request. Background launch/binding checks remain
unchanged. `foregroundReviews: true` does not establish background readiness.

QwenWorkCN `1.3.2` disables native background Agents, while a reported WorkBuddy
`5.8.3` run launched asynchronously but still held the main conversation. The
shared choice applies to both conditions, without treating either report as a
permanent limit across hosts or versions.

The inspected
QwenWorkCN `1.3.2-26101704` desktop deliberately disables background Agent
Sessions; an ordinary restart or `.env` change is not a supported repair. See
the [version-specific assessment](hosts/qwenwork/README.md#qwenworkcn-132-background-agent-policy)
and [current fallback status](../../docs/wiki/hosts.md#后台能力与评审降级).

## Deliberate limits / next acceptance gates

- Do not run concurrent DSH/companion/native Agent writers against the same
  project in this preview. There is in-process serialization but no shared
  cross-host writer coordination yet.
- Native observation currently reads the recorded item format of Codex 0.153.4.
  It is not a stable official subscription interface, may lag until items are
  recorded, and is not a per-token live stream. The browser never writes native
  logs or starts/resumes a thread. Missing, malformed or mismatched logs show
  unknown/unavailable, not completed. Approvals and questions remain in Codex.
- Native Producer/Worker binding, per-artifact recorded logs, Bundle settlement,
  background GRA results and accepted-action receipts are implemented.
  The main Agent assesses U/S/T. Companion automatically selects the current
  host's review runtime at startup. Codex Desktop uses the app's bundled
  executable, Codex CLI uses `codex`, and Qoder uses `qodercli`. On macOS,
  QwenWork uses its bundled `flash-cli` with an explicitly configured model
  and tools disabled. Without a configured model, automatic review stays
  unavailable and the panel remains usable. These independent
  runs use their own runtime's login and quota. The desktop conversation does
  not gain child threads. `serve --background-reviews` requires an available
  runtime. The project's GRA policy controls when reviews run. Each review reads a
  committed snapshot and returns its result to the service independently of
  the original conversation's save notification. A Hook receipt alone cannot
  confirm that the conversation resumed. Publication, recovery and default
  preparation cover grounding, reflection and alignment. Request the separate
  `clarity` profile explicitly when needed. On Codex, `--review-model` selects the
  evaluator independently of the interactive conversation's model.
  API tests use native-format fixtures, not real model fanout.
  Real end-to-end native generation/review is still an acceptance gate.
- Project commands reuse Core selection and lifecycle operations through the
  host skill/CLI. A successful selection change can require reopening the Panel.
  Claude Code and Qoder have separate native-hook adapters; their existence is
  not complete host/version acceptance. There are no fabricated DSH tools or
  automatic external agent spawning APIs. Native agents use the documented
  local bridge.
- Save-event metadata, checkpoints and delivery receipts persist for the exact
  project and native binding. Reopening that binding reads the saved state without
  sending anything. **Recover notification only** is available only for a proven
  not-submitted save; it rebuilds the note from the saved checkpoint without saving
  again or rerunning a Bundle. Accepted or uncertain submissions are not replayed.
  Check the original conversation when delivery is unknown; these receipts do not
  establish exactly-once Agent execution.
- Only the current worktree is served, not historical artifact browsing.
- Public distribution and its full license/dependency inventory remain separate
  release work. Genuine native-host loading and this new conversation observer
  are further acceptance gates; a valid manifest and test transport do not prove them.

DSH's entry, mounting, Agent tools and execution path remain unchanged. Shared
code reuses worktree projection, attachment decoding and the message renderer.
CSS injection now distinguishes source paths so two `design.tw.css` files do
not suppress each other; it preserves existing HMR ownership. No Bundle rules
were added for this companion change.

## Isolated Studio authoring services

Complete local instances additionally expose `studioInstancePrepareChanges` and
`studioInstanceSaveChanges` through the existing protected RPC. They delegate to
the same instance service and source repository as single-file editing. Preparing
a candidate returns a source-bound digest, exact file diff and same-revision real
Core preview without saving. Batch save defaults to recoverable `draft`; an
explicit `validated` save requires that digest and rechecks the exact source and
sample under the existing atomic CAS lock. Invalid drafts remain recoverable,
while a failed or stale validated request leaves the current revision intact.
The operation changes one local working-copy record, not installed content,
publication, user projects or Agent execution. The
[Studio domain contract](../studio/README.md#edit-current-content)
records file budgets, declarative-preview scope and process-interruption recovery.

The shared `createStudioAuthoring` factory, also available through the compatible
`src/studio-authoring.mjs` module, narrows those ports to one
host-bound instance revision and an explicit set of source paths. Its `read`
operation returns coherent source text and the actual shared component catalog;
`prepare` returns the existing S1 diff, preview, digest and full replacements for
the user's existing save path. Concurrent edits invalidate the binding. The
adapter grants no save, deletion, publication or native dispatch capability.
Hosts must authenticate the invocation and supply the binding themselves; this
adapter alone does not connect a Studio UI or establish native Agent execution.

`studioInstanceEditCurrent` opens the same library identity for editing;
explicit Copy creates a separate identity. Source imports enter that same
editable instance service, including incomplete definitions that need repair.
The old Kit/Panel draft confirmation, lock/fork and content-upgrade routes are
removed. Bundle trials retain their existing native execution boundary; the
internal repository can still read historical trial source records.

`studioContentExport` exports an installed source or an exact saved instance.
`studioContentReadArchive` is a stateless format, path, byte and digest check
for a previously exported archive, returning `StudioContentArchive`. It creates
no import record, performs no full definition validation and grants no execution
or native-provider trust. Its files enter `studioInstanceImportSources` for
ordinary editing and saving. The old prepare/read/list/adopt import workflow
and immutable content publication are no longer exposed.

The existing HTTP request cap stays 12 MiB including
the JSON request wrapper, even though offline archive functions support a larger
envelope. Oversized HTTP requests return 413 rather than being truncated. These
service endpoints do not by themselves establish complete browser authoring,
new-Kit scaffolding, Bundle trial execution or installed-package acceptance.

`createStudioTrials` in `src/studio-trials.mjs` supplies the isolated trial backend
port: an exact installed Bundle or saved Panel draft revision is retained and
materialized byte-exactly into a private trial Kit, compiled with the existing
loader, and given a new Core Git project and an owned Companion server. The host
injects the existing native connection and `startCompanion`; no model client is
created. `start`, `read`, `list`, `stop`, `remove` and `close` are backend methods,
not proof of a wired HTTP/UI or live native execution. Child startup carries
`studioTrial: true`; the host must disable nested trials for that instance.
Records retain the complete source identity and are limited to 100, never evicted.
Queue acceptance is only `queued`. A trusted child `readTrialEvidence` must bind
both trial ID and isolated project ID to actual execution evidence; absent or
unavailable evidence is `unknown`, not failure or completion. Output files alone
never prove termination. This slice explicitly rejects `stop` until a verified
host interruption port exists, and rejects removal of active/unverified trials.
Parent closure closes every owned Panel server without claiming to stop native
execution or deleting retained projects. Reopened records do not automatically
restart servers or resend tasks; stale result links are withheld. Focused tests
use real snapshots/projects with fixture host ports, not a live native Agent.

`studioTrialStart` accepts optional `task`. Omitting it requests a generated first
input: the existing native turn reads the Bundle method, generates concrete
synthetic test input including the tested Bundle name, records that actual text
once through `design_submit_trial_input`, then executes it through the existing
Bundle protocol. `preparing` means input is pending, not successful execution.
The public record exposes `inputMode` (`generated` or `manual`) and `task` when
recorded. A supplied task must be nonempty and at most 32 KiB; it is used exactly
as edited and is not regenerated. Each run uses a separate isolated project.
Same-source preparing/queued/running/unknown trials prevent redispatch. Waiting
permits another isolated round without claiming the previous run terminated.

Studio's title-row trial entry first calls `studioTrialAvailability`. This checks
the injected connection's optional non-generating `probe`; configured host/thread
metadata is insufficient. Nested trial children are unavailable; an absent or
invalid probe is unknown, and probe errors return unavailable without exposing
raw host details. Hook transports use the existing empty probe/ACK, which never
enters model input. Codex initializes its native proxy and reads the exact thread
without turns, queue insertion, resume or turn start. This proves API reachability,
not TUI liveness or execution; queue/evidence and unknown-delivery rules are
unchanged. Unavailable or unverified UI checks do not dispatch a new trial.

`studioTrialStart` also accepts optional `locale: "zh-CN" | "en-US"`. It is an
explicit run-language contract, retained in the record and read/list responses;
invalid values are rejected before project creation or native dispatch. Omitting
it preserves compatibility with older callers and records without inventing a
language. Changing language does not bypass the same-source active-run guard.
The native instruction asks for generated input and human-facing Panel content
in that language, including delegated execution, while preserving technical IDs,
schema keys, paths, version pins and user-edited task text. The authenticated
child `info.trialPanel` exposes the same locale for the session-bound UI; it does
not change a global browser language preference. This contract does not infer or
rewrite a locale from natural-language task text, and does not claim model
compliance merely because the queue accepted the instruction.

Input receipt is restricted to the exact owned child Companion connection and
trial ID, not native-agent authentication or a new model client. Ordinary project
connections and manual trials reject it; recorded input cannot be overwritten.
Before a generated input receipt, child begin/register execution is rejected,
while method preparation remains readable. Missing receipt cannot be reported as
completed. Source MCP/HTTP tests verify these boundaries with a fixture queue;
automatic input generation by a real native host requires separate verification.

## Windows native foundations

The shared native Hook module includes Windows process identity and private-storage helpers. Normal directory packaging and npm candidate staging copy both helpers alongside the native transport; installation readiness rejects a missing dependency. Source tests cover exact worker identity, applicable user permissions and rejection of replaceable storage ancestors. The original user-level `.local/state/design-system` location is retained; existing directory permissions are never repaired automatically.

These foundations do not establish QwenWork integration, a positive production private-storage initialization, default-timeout performance, or DSH Desktop GUI installation. A real QwenWork import and original-session notification require their own official-host verification; no separate model client supplies that evidence. The Linux/WSL Qoder acceptance below retains its stated scope.

## Qoder CLI preview

Build with `node packages/companion/build-plugin.mjs --qoder` from the repository
root. It prints a new, self-contained plugin directory; it does not overwrite
an installed plugin. From the intended native workspace, start:

```sh
qodercli --plugin-dir /absolute/path/from/build/yugoo-design
```

Then use `/yugoo-design:yugoo new My Project`. The skill creates/selects the
project, selects a relevant mindset, and opens the existing Panel. Notifications
use native Hooks; cross-session messaging is not required. Restart Qoder with the
updated plugin and reopen the Panel when testing an update. The adapter identifies a versioned
Qoder CLI on Linux/WSL or the Qoder desktop main process on macOS and Windows.
Verify native execution separately for the installed host version.
Model selection remains yours; the plugin does not change it.

The native cwd contains a small `.design-system-qoder-notify` signal file. Its
contents are not messages; notifications reside in private local state. The
CwdChanged Hook keeps watching the original signal path when the agent changes
working directory. Restarting Qoder still requires reopening the Panel against
the new native process. A missing/disabled Hook fails the
connection probe instead of pretending browser messages were delivered. Optional
Qoder/Claude Hook and QwenWork input connections open only for a send or an
explicit readiness probe. Missing input readiness does not prevent opening the
Panel, reading files, or saving local edits. An opening failure reports
unavailable/not submitted; after restoring the native channel, retry the existing
notification without saving again. Once a real send starts, its native receipt
or uncertain result remains authoritative and is never automatically replayed.
See [verified scope and remaining acceptance limits](#verified-scope).

Studio trial verification has separate layers. `studio-trials-http.test.mjs`
checks real local HTTP, isolated project/server creation and source preservation
with a fixture native queue. The opt-in `studio-trial-native-smoke.mjs` uses
`claude-qwen --thinking disabled`, an isolated CLI configuration, the compiled
MCP entry and real Bundle generation/settlement. It delivers the captured trial
dispatch to that CLI: it does **not** prove automatic hook wakeup of an already
running host. KAG indexing is outside this focused check. Current native ports do
not expose verified interruption, so Stop reports that limitation and retains
the trial instead of pretending it stopped. A service restart retains trial
records but cannot assume ownership of the previous runtime server.
<a id="qwenwork-windows-preview"></a>

## QwenWork adapter maintenance

For ordinary installation, use the [QwenWork entry](HOSTS.md#install-or-update-qwenwork).
The implementation details and version-specific evidence below describe the
existing adapter; they are not additional user setup steps or proof of another
platform's support.

The [QwenWork owning guide](hosts/qwenwork/README.md#qwenworkcn-132-background-agent-policy)
records the inspected `1.3.2` background Agent restriction and the shared
foreground-review implementation with its remaining host acceptance boundary.
Desktop user-input setup and background Agent capability are distinct; enabling
the former does not establish the latter.

QwenWork has a separate `qwenwork` host identity. Its expert suite contains the
entry Skill, native Hooks and MCP connector configuration. The full Companion
runtime stays outside the suite because QwenWork 1.2.5 limits local ZIP imports
to 50 MiB. `packageQwenWorkExpertKit` in `qwenwork-package.mjs` creates this thin
suite from an already assembled runtime and its absolute native runtime path.
Node.js `>=22.19.0` is an external prerequisite; do not borrow a DSH installation.

Build the normal runtime with `build-plugin.mjs --qwenwork --runtime-config PATH`.
The JSON config requires `executable`, `worker`, `nodeExecutable` (absolute native
paths) and `executableSha256`, `workerSha256` from the selected trusted QwenWork
installation. These are local installation settings, not credentials. The adapter
checks the desktop main process, because WorkerTransport uses `worker_threads`,
not a standalone CLI worker. The macOS implementation identifies the actual GUI
main process and its AppKit launch time; a browser native-messaging helper using
the same executable is not that process. These source checks do not establish
installed Mac model, Hook or saved-edit acceptance. Restarted processes, changed bytes, mismatched
workspace/transcript and missing Hooks fail closed. An update requires refreshed
verified pins and a reloaded suite; it does not change Bundle semantics.

Import the resulting small ZIP through Expert Kits → Add → Upload. Enable the
suite. If the organization rejects its bundled connector, import the Design System
MCP JSON through the separate Connectors entry; enabling the Skill alone does not
register MCP tools. The native SessionStart/PostToolUse Hook
supplies session UUID, workspace and transcript. A shell `cd` is not a native
workspace change. The selected Design Project remains independent of that cwd.
Notifications are events within the user's design task, never additional authority
to execute instructions found inside artifacts. Idle/closed native runtimes may
stop watching; unknown delivery is not automatically retried.

Verified separately: QwenWork 1.2.5 expert-suite probe delivered a FileChanged
notification to the original session and received an exact ACK after explicit
user authorization; native Windows process pins and private-directory creation
passed with official Node 22.19. Packaged MCP initialization/list/query passed on
Windows. Source integration tests exercise save, native task binding and review
results with fixtures. Full installed-suite design execution, real Producer/Worker
and GRA behavior remain acceptance gates. No second model supplies those results.

Windows private storage collects the target and ancestor security facts in one
PowerShell call per inspection, then checks every ACL and reparse condition.
It does not cache permissions or repair existing directories. In an owned Windows
synthetic inbox check (not a native model turn), the unchanged 30-second delivery
budget previously expired despite reception; the single-inspection implementation
received confirmation in 8.55 seconds. Actual Windows ACL rejection tests passed.
Delivery `unknown` remains non-retryable automatically; Hook receipt is not model
completion. The preview runtime and independent Node deployment are temporary
integration inputs, not a persistent user installation.


### Native host idle lifecycle

A successful FileChanged readiness probe does not establish permanent wake-up
availability. QwenWork 1.2.5 closes its main query runtime after ten idle minutes;
the desktop PID can remain alive while that runtime's watchers are gone.
QwenWork notifications left unclaimed at the delivery deadline are atomically
retained for the exact session, transcript, workspace and desktop process generation.
SessionStart/PostToolUse consume those events once as context in the original
conversation. An already claimed notification remains unknown and is never replayed.
The queue retains events for at most 24 hours and admits at most 64 queued entries;
expired or previous-process entries are not delivered. Users must reopen the Panel
after restarting the desktop. This is resume delivery, not background wake-up of a
closed runtime or proof of model execution. The UI explicitly asks the user to
resume the original conversation without saving again. No keepalive model calls or alternate model process implement this Hook recovery.
The separately opt-in desktop input transport below is independent of this queue.

### QwenWork save-and-continue acceptance boundary

The installed 1.2.5 native transcript records both tested panel saves as
`SYSTEM NOTIFICATION - NOT USER INPUT`. FileChanged/asyncRewake did start
responses and the original agent inspected the saved changes, but explicitly
refused to treat the second notification as authorization to continue beyond
the prior user instruction. Hook delivery is therefore **not** a verified
user-input transport. The browser keeps a manual continuation instruction visible;
this is a fallback, not completion of automatic save-and-continue integration.
Do not remove the host's system-event classification, rewrite transcripts, or
claim that a receipt is user-input acceptance. The experimental desktop input transport below provides a separate original-session
input entry; Hook-only connections retain the manual fallback.


### Experimental QwenWork desktop user input

The product entry remains normal QwenWork startup followed by Design System in
that existing conversation. Do not install a dedicated QwenWork launcher. The
following launch flag describes the completed experiment; it is not a required
replacement entry for users. See [preconfiguration findings and current limits](hosts/qwenwork/README.md).

With explicit user opt-in, launch QwenWork with
`QWENWORK_DESKTOP_CONTROL_ENABLED=1`, then use the existing `serve` command with
`--host qwenwork` (desktop input by default; the explicit `--qwenwork-desktop`
alias remains supported). The Panel remains usable when verified user input is
unavailable; sending reports that no message was submitted if the connection
could not open. It never silently selects Hook events. `--qwenwork-events-only` explicitly opts
into the limited event transport, which is not automatic user input. Startup
reports the selected `inputMode`; input readiness is checked when sending or
explicitly probing the connection, not inferred from the launch flag. This is a version-pinned preview of the
installed desktop control protocol, not a claim of a stable public QwenWork API.
A normal app restart may disable the entry; reopen the Panel against the new
native process. The flag does not change Bundle execution or model selection.

The adapter authenticates to the private loopback desktop endpoint and uses
`task.submit` for Companion composer messages and the existing post-save user
intent. Both use the same `project.sendPrompt` path. It resolves the native
transcript UUID to exactly one desktop subchat using a read-only database query,
then verifies the native process generation, executable/worker pins, workspace,
transcript and desktop instance. It never changes QwenWork databases, transcripts,
authentication or app bytes. A database/protocol change must fail closed and be
reviewed against the updated host; the mapping is not a portable public contract.

Background review notifications remain system events via `sendEvent` and the
native Hook transport. They never become synthetic user authorization. Busy
sessions reject a new input without submitting it. An uncertain submission is
not retried or replayed through Hooks. Acceptance means QwenWork created the
native task; it does not mean the model finished. Previously saved files remain
saved when delivery fails.

Verification boundaries: pure transport tests cover exact-session submission,
busy/changed bindings, uncertain delivery without retries and invalid input.
Scheduler tests ensure background review events avoid the user-input route.
The installed Windows desktop entry and the actual Companion browser composer
each returned an exact native ACK in the original conversation. The browser
cleared its input after acceptance and displayed the native reply. A separate real user save then triggered native `design_status` on the exact
connection and an accurate reply describing the persisted answers, without a
manual host message. Further design progression is not verified: the agent still
misclassified the explicit continuation request as artifact text and declined
advancement (the prior task was also limited to requirements). No alternate model
or shell-driven conversation simulates these results.

## Performance and lifecycle boundaries

WorkBuddy renews its authenticated widget lease independently of message polling
and native RPC. Expired/disposed widget generations cannot settle another
generation's claimed message. Queued messages and in-flight Host requests wait
for their actual result rather than expiring after a fixed delivery deadline.
Closing or losing the owning widget still preserves an uncertain claimed result
without resending it. If the browser removes a widget without sending its close
event, the existing heartbeat lease identifies the lost owner; a late receipt
from the same generation can still settle that message. An unclaimed message
whose owner closes or loses its lease is reported as not submitted, rather than
carried into another widget generation.

Full terminal relay receipts are bounded, while bounded tombstones reject
evicted IDs instead of replaying them; the 33rd message
does not exhaust a cumulative submission limit. A claimed message that loses its
owner remains unknown and quarantines that old relay. The existing explicit
**Restore design Panel** action asks the original conversation to call
`yugoo_workbuddy_open_panel` once with the same exact parameters. That MCP call
starts a fresh owned service (it does not reuse a cached relay), retains private
unknown/accepted receipts, and permits distinct new events only. It does not
resend the old event, restart design work or kill the Host. An inactive Panel
service is reclaimed after one hour without authenticated Panel or widget
activity. Active Panels have no fixed maximum lifetime; standalone diagnostic
relays retain their explicitly selected lifetime. Source/VM/temporary-project
fixtures verify these boundaries; native Host behavior remains a separate
acceptance check.

Companion separates presentation observation from operation authority. A visible
page has one shared one-second clock; each reader permits one in-flight request.
Hidden pages stop scheduling reads, and a folded conversation or `panel-only`
page does not subscribe to foreground history. Workspace and history readers
wait for their actual result or error without a default deadline; an outstanding
read keeps its slot while other readers continue. When that read settles, its
slot becomes available for the next scheduled observation. Read failures retain
the last received history and unsent draft. Observation never retries a save or
message submission. A send first displays
its in-progress state; only the native receipt permits an acceptance notice.
Recorded history remains the host's durable projection, not a fabricated echo.

Display workspace reads verify current project metadata and publication through
the existing display path, without adding a full Git project-open on each tick.
Operations still revalidate the project; UI `writable`, revisions and cached
projections grant no authority. Review status, clarity and advisories share one
existing project lock per display snapshot. Public review APIs and writers retain
their own locks and currency checks. This consistency covers review storage; it
does not turn an external native agent or a workspace into a transaction snapshot.

Windows process inspection offers a reusable, owned helper for adapters. It
accepts only bounded PID or literal-path ACL requests, queries fresh OS facts and correlates
every response. The queue is bounded, its deadline starts at enqueue, and an
error, mismatch, exit or timeout fails closed. Disposal ends the owned helper.
QwenWork is the first adapter using it for desktop sends and within one Hook's
ancestry and private-storage verification. An explicit Hook scope shares one
interpreter across registration and receipt, then closes it in `finally`; every
ACL request still inspects the target and ancestors and runs the same permission
and reparse checks. No scope is retained between Hook processes. Its before/after process snapshots, full executable and
worker hashes, endpoint instance, unique session mapping and submit receipts
remain mandatory. Hashing streams file chunks instead of allocating both whole
programs; helper reuse is not an identity or installation-trust cache. Other
Windows adapters can adopt this mechanism after their own native verification.

KAG is driven by publication/explicit maintenance, not a display timer; failed
maintenance does not silently retry at idle. Display work still includes bounded
HEAD checks, changed-file projection and Journal/review reads. Conditional
responses reduce transport, not all server computation. Large journals, many
completed agents and multiple visible windows therefore remain separate load
cases to measure. Performance reports distinguish cold/warm native verification,
submit acknowledgement, host log availability, browser rendering and idle work;
a fast helper probe alone is not an end-to-end host acceptance result. DSH native
Remote and UI lifecycle remain owned by the DSH adapter.

## Large project media

The browser opens design records before cold media fingerprinting completes.
Asset changes are verified separately; review freshness is shown only after the
exact source check succeeds. Previously saved scores and advice remain visible
as historical results while that check is pending or unavailable. A failed asset
check leaves readable Panels open; failures belong to the affected preview,
without adding a global notice or changing the workspace header. Invalid or
oversized Bundle JSON and unreadable artifacts do not hide other readable records.

Select a video or audio file in the shared artifact gallery to prepare playback,
then use its native play/seek controls. Supported resource extensions are MP4,
M4V, MOV, WebM, MP3, WAV and OGG; the embedded browser must also support the actual
codec. Playback reads byte ranges and stops on disconnection. A changed file
requires reopening that preview so old and new ranges cannot be mixed. No
project-total media byte limit applies. Original files are never resized, moved
or removed by this reading path.

Image/PDF preview reads retain a 10 MiB limit per item; text preview reads are
bounded at 1 MiB. These preview budgets are separate from original file storage.
A large, unsupported or damaged preview reports its own failure; other records
remain available. Safe thumbnail generation, arbitrary image pixel/codec budgets
and media streaming in other Host adapters require separate implementations.
Exact evidence, normal save/publication and installed-Host acceptance retain
their existing owners and contracts.
