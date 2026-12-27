# Open Design in the current Mac Codex desktop conversation

Resolve the installed plugin root from this skill's path. Use the same selected
Design Project, shared Core save path and conversation. Keep the native cwd
separate from the Design Project directory.

Launch project commands and the Panel directly in this conversation's native cwd.
Both use the executor's `CODEX_THREAD_ID` automatically. Omit `--thread`.
The current host supplies `CODEX_APP_TOOLS_PIPE_PATH`; do not print it, discover
other sockets or choose a recent conversation. Use the user's existing ordinary
Node >=22.19.0 for Companion. Select the current desktop application's own bundled
Node separately for its host bridge, using its observed installed location.
The workspace dependency Node and ordinary system Node are not substitutes for
that host-owned runtime. If its location or native admission cannot be verified,
report the missing capability rather than copying, re-signing or guessing it.

Start the shared service through the current host's long-running command tool:

```sh
node /absolute/installed-plugin/scripts/design.mjs serve \
  --host codex --codex-desktop --browser-access local \
  --project /absolute/selected-project \
  --host-cwd /absolute/native-cwd
```

Desktop mode requires explicit local browser access. Do not select token browser
access or a CLI remote. Companion selects the bundled background runtime
automatically. For isolated development,
add a dedicated `--state-root` and `--disable-embedding`; ordinary design should
retain its existing Knowledge configuration. An exact verified transcript may
be passed explicitly; otherwise the service resolves it by the exact thread.

Use the returned `desktopBridge.entry`, `args` and `cwd` to launch a second
owned process directly through the same host command tool with the selected
desktop bundled Node. Companion or an MCP process must not spawn it. A direct
command has this shape:

```sh
/absolute/selected-desktop-bundled-node \
  /absolute/installed-plugin/scripts/codex-desktop-bridge.mjs \
  --connection /exact/returned/private-connection.json
```

Keep both native command handles. The bridge checks the private connection's
owner, mode, thread and cwd, then the exact current native endpoint. Its ready
receipt is required before relying on notifications. It uses the existing
authenticated connection and a fresh admission generation; no new connection
secret, generic host proxy or target-thread selection is exposed to the browser.
Do not read, print or paste the private connection contents.

With a verified main transcript and native cwd, ordinary desktop startup
enables native Bundle binding. Check `design_status` for `native-attached`
and the current Host for `collaboration.spawn_agent`. If the transcript was
missing or incomplete, reopen with the exact transcript once available.
If the Host cannot launch a required child, report that limitation. Never
substitute main execution for a required Producer.

For an admitted native Bundle, follow [native execution](native-execution.md).
Give the child the exact Bundle ID and connection path. The parent registers
the actual launch with its declared role and target. Before editing, the child
reads the pinned method with `design_prepare_bundle` and its own registered
target with `design_status`. If it yielded for registration, resume that same
child. Registration does not require a separate method-read handshake.

A nested Worker must use its real registered Producer parent; a direct main
Worker also carries the exact main Bundle invocation. Read the shared Worker
method and keep its one artifact path distinct from canonical JSON. The native
terminal event, file receipt and Producer/main publication remain separate.

Pass the returned `openPanel` object to the native `open_in_codex` tool. It opens
the shared Panel at the real local URL with `?view=panel-only`, placement `right`,
in this conversation. Do not create a replacement chat or use an HTML mock.
Browser loading does not send a notification or establish native readiness.

Panel Save persists the validated files and Core Git checkpoint first. Native
notification separately submits the authoritative saved diff to this exact
conversation. `accepted` / `submitted_unverified` means host acceptance only;
record actual Agent consumption independently. Reuse a received saved diff;
never apply it again or manufacture another save. If a claimed delivery loses
its receipt, keep it unknown and do not resend automatically. A saved file stays
durable even if the bridge is unavailable.

Main execution and explicitly chosen foreground checks remain available
without native Bundle binding. Studio trials remain unavailable.

For GRA, use the [background dispatch instructions](native-execution.md#background-dispatch)
with the current project policy and the Host's actual background capability.
Companion handles automatic GRA after Bundle completion or Save and continue.
If `reviewDispatchOwner` is `companion`, continue without launching or binding
reviewers. Only for an explicit recheck owned by `main`, launch one native
child per eligible request. Pass its exact review ID and
connection path. If the child lacks its own launch ID, forward the real receipt
to that child once and continue the user's work. The reviewer reads the full
request, uses the binding for that launch and submits its own result.

Desktop needs no readiness task, timed wait or prior history of concurrent
work. Background review is independent of notifications and Bundle binding.
If background work is unavailable or would occupy this
conversation, preserve the policy and pending requests and follow the shared
user choice. Never run a synchronous review automatically.

To close, stop only the two processes owned by this opening. After a normal
user-controlled app restart, return to the same conversation, verify the loaded
plugin and start fresh bound processes; do not reuse an old endpoint/connection
or claim automatic restoration. Plugin loading, durable save, host acceptance,
active Agent consumption, idle wake and user acceptance are separate checks.
