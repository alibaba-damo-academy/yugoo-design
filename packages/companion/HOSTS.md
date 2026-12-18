# Host integration entry points

Choose the entry for the host you use. Each guide explains installation, updates
and the supported behavior for that host. Check [compatibility](../../docs/wiki/hosts.md)
before installing; adapter contracts for maintainers follow the setup instructions.

## Agent-led installation and updates

Installation has two steps: acquire the released **`yugoo-design` npm package**,
then connect it to the selected host. The npm entry is shared; registration,
native import and activation differ by host. DSH's adapter uses its official CLI
to install the matching native modules; the user does not select internal packages.

Start with pnpm acquisition, then the acquired package's `README.md` and
`pnpm exec yugoo-design --help`. Reading GitHub is not a prerequisite for normal
installation. This guide supplies additional host and recovery details when
needed; it does not require a GitHub account, repository clone or source build.
Its [plain-text version](https://raw.githubusercontent.com/alibaba-damo-academy/yugoo-design/main/packages/companion/HOSTS.md)
is an alternative when a specific question needs the online guide.

The default route is **one prompt in the current host → reuse a matching runtime
or acquire an exact npm version → that host's installation adapter → normal host
startup and functional checks**.
Users install Yugoo Design, not separate DSH and Companion products. Only the
current or explicitly selected host is targeted, not every application on the
machine. The Agent chooses the host from its actual execution context or an
explicit user choice; installed executables alone cannot identify it.

Use pnpm for initial acquisition in a durable version directory and retain its
complete default dependency layout. npm remains supported; keep one package
manager per directory. The [package guide](README.md#npm-candidate-and-native-installation-boundary)
provides the normal one-command acquisition. Prebuilt releases include the
upstream Node/CPU runtime and need no source compilation, extra build approval
or hand-written pnpm configuration. This also lets the official DSH operation
reuse pnpm's existing store.

An explicitly requested HTTPS mirror may be used for acquisition; for DSH, pass
the same `--registry` to the product installer. It preserves the exact aggregate
and canonical release origin while recording the download source in the plan and
receipt. DSH's package operation remains owned by its official CLI. Other
adapters do not accept DSH-only registry flags.

Embedding model preparation is separate from installing the CPU runtime.
Check the selected release's own metadata and instructions. Older immutable
archives, including `0.2.8`, do not gain the new prebuilt packaging and may retain
CPU environment and native build-policy repair steps. Do not change global
permissions or enable future dependency scripts to hide an old installation error.

**Product package:** the npm package and CLI are both `yugoo-design`.
Resolve the requested release from npm to its exact version and integrity before
acquisition; a missing release stops installation. For the default `latest` selection, follow
the checklist below rather than copying a version from a historical example.
The former `@yugoo-design/companion` package and beta channel remain historical
records, not a compatibility package or the default installation entry.
Publication does not update an already registered host. Current release and
candidate scopes are recorded in [preview status](../../docs/wiki/preview-status.md#current-release-and-use).

Before downloading, inspect any retained exact installation and its runtime
receipt. Reuse it when its version, host adapter and runtime satisfy the request.
If only the native material or loaded host session is stale, use the owning
refresh/import/reload steps below. A required new npm version still belongs in a
new retained directory; preserve the previous one and its receipts.

Earlier registry checks and incomplete downloads are recorded in the
[release and compatibility guidance](../../docs/wiki/preview-status.md#current-release-and-use).
An already published version is immutable;
subsequent changes need a new version. Native suite and Kit/Bundle versions stay
separate. The Agent must check the required exact product
version and integrity, and use that version's bundled instructions and help.
If a required release is missing, report it without substituting a fixture,
source build or arbitrary `latest`. Local tarballs belong to
[candidate preflight](../../docs/wiki/getting-started.md#发布前候选预检).
For all hosts, keep each acquired exact version in a durable directory, preserve
the previous installation and its receipts, and use the owning adapter's actual
update/recovery behavior. Required native GUI confirmation remains part of the
desktop route; it does not make manual setup the main installation tutorial.

### Default prompt: any supported host

Copy either language version into the Agent application where you want to use
Yugoo Design. No host name is required unless the Agent cannot establish its
current host, or you want to target a different one. This is the shared prompt;
the host-specific sections below are optional overrides and adapter details.

```text
请在我当前的 Agent 宿主中安装或更新语构设计系统（Yugoo Design）。
先复用匹配的已有安装；需要新版本时，在持久目录使用 pnpm 获取 npm 正式包 yugoo-design。优先使用我指定的版本，否则将 latest 解析为精确稳定版本，核对该版本的安装前提及完整性，准备缺少的 Node、pnpm 后执行 pnpm add --save-exact yugoo-design@<解析版本>。如果 latest 指向预发布版本，请说明并停止。
读取安装目录下 node_modules/yugoo-design/README.md，运行 pnpm exec yugoo-design --help，识别当前宿主并使用对应的 install --host 路径。自行发现本机所需参数，完成注册或导入及启用。需要我操作界面时，给出准确位置和本次生成的文件或配置，完成后继续验证 yugoo 入口与工具。
保留项目、设置与安装回执。只有随包说明未解决的具体问题才查 GitHub 文档，不克隆或源码构建。最后报告安装及实际加载版本、未完成步骤，并给出第一条 Web App Kit 项目请求。
```

```text
Install or update Yugoo Design in my current Agent host.
Reuse a matching installation, or acquire the npm package in a persistent directory. Use my requested version or resolve latest to an exact stable release; if latest is a prerelease, report and stop. Check its prerequisites and integrity, prepare missing Node/pnpm, then run pnpm add --save-exact yugoo-design@<resolved-version>.
Read node_modules/yugoo-design/README.md and run pnpm exec yugoo-design --help. Identify this host and use its install --host route. Discover local inputs and complete registration/import and activation. For required manual actions, give the exact UI location and generated file/configuration, then verify the yugoo entry and tools.
Preserve projects, settings and receipts. Consult GitHub only for a specific question unanswered by the packaged help; no clone or source build. Report acquired/loaded versions and remaining setup, then provide a first Web App Kit project request.
```

For an explicit override, append “Target host: Codex CLI”, “Target host:
DeepSeek Harness”, or the intended host below; append an exact version if needed.
A website host selector must put the selected host's actual `install --host`
route, registration/import steps, any manual activation and success checks in
the copied prompt. Changing only a host name or guide URL is insufficient.
Use the same acquisition instructions for every host and keep online guide links
as optional references. An explicit target takes precedence over
the current conversation's host; confirm an ambiguous target before changing setup.
The same prompt supports updates, but each adapter retains its own update and
recovery limits. It does not authorize blanket uninstalls, a replacement host,
automatic host restart or changing model credentials. An interrupted operation
must be inspected through its existing receipt before retrying.


### Installation checklist for the Agent

1. Use the host specified by the request or website selector; do not ask or
   rediscover it. Only an unspecified target needs session context or one question.
   Reuse a compatible public Node.js
   `>=22.19.0` selected by the user, system or version manager. Do not borrow a
   Preview, application-private or plugin-bundled Node, or change global PATH.
   Prepare a missing prerequisite once through the existing system/version manager
   or an appropriate official [Node.js download](https://nodejs.org/en/download),
   then continue installation. Select the actual operating system and architecture,
   verify `node --version`, `npm --version` and the resolved executable, and retain
   that absolute Node path for host startup. Do not treat missing Node as a final
   refusal or require Yugoo's CLI to install its own prerequisite. If an installer
   needs user interaction, give the specific step and continue after it finishes.
   Adapters do not each install Node.
   When available, use `resolve-node` and keep verification and startup on the
   selected executable. DSH Desktop retains its official Electron/Loader entry.
2. When no version is specified, resolve npm's `latest` once to its exact
   published stable version and integrity. If the tag points to a prerelease,
   report the mismatch and stop; do not silently choose another version.
   Use that exact stable version throughout acquisition and setup.
   An explicit version request takes precedence. Apply the CPU acquisition policy
   above before npm starts. Reuse an existing matching retained installation;
   acquire a new version in a separate durable directory when needed.
3. Read the acquired README and `--help`, then execute its owning host adapter.
   The unified product supplies shared runtime, Panels and the default Web App
   Kit, plus the integration required by the selected host. Preserve project Kit
   pins, model credentials, unrelated plugins, old installation and receipts.
   Inspect any partial receipt before retrying; stop the affected step on missing
   packages, unsupported host or ownership conflict.
4. Prepare local embedding resources using the acquired package's
   [model preparation instructions](README.md#local-embedding-model-preparation).
   Reuse a complete cache. Download only when allowed, and test CPU inference
   under the actual runtime user and OS. A WSL cache does not prepare Windows.
   Respect an explicit choice to disable embedding and preserve a DSH custom
   provider. An unavailable embedding model does not prevent basic design work.
5. Complete the native registration/import. If a native UI action is necessary,
   give its exact navigation, the generated file or configuration, and the next
   action; do not leave the user to find a separate host guide. A suite import
   and an MCP connection are separate checks. Reuse a working connector; otherwise
   follow the host's connector step and confirm its tools are available. Ask for
   activation or a new session only when the host needs it, and continue checks
   there. Report acquisition, native registration, loaded version and actual
   design usability separately, including the `yugoo` entry and tools. Also
   distinguish complete model files, tested CPU inference and the real project's
   semantic readiness; prepared materials alone are not an activated plugin.
6. Once activated, give the user this host's actual `yugoo` entry and a first-project
   request in their language. Follow [the first design cycle](../../docs/wiki/getting-started.md#3-创建设计项目):
   create a small Web App Kit project, produce one useful result, edit and save in
   its Panel, reopen it and continue in the original Agent conversation. Wait for
   the user to choose this next task; installation does not authorize a full design.

Historical beta.1 used saved-plan routes for Codex/DSH and a separate
`prepare-desktop` command for desktop materials; beta.2 added
`install --host <host>` orchestration. Those archives retain their original
executable and help. The unified product uses `yugoo-design`, with no old
executable alias. Existing registration and preparation adapters keep their
host-specific parameters and receipt rules. Follow the acquired version's
actual help rather than inventing flags.

### Install or update: Codex CLI

> Install or update Yugoo Design in this Codex CLI environment. First resolve
> the requested `yugoo-design` release to its exact published version on `https://registry.npmjs.org`
> and reuse a matching retained runtime or acquire its resolved exact version into
> a new durable version directory. Inspect the
> installed `yugoo-design --help`, current Codex version and existing registration.
> Use its Codex `install --host codex` route: when the direct transaction is
> supported it orchestrates the existing plan, runtime check and apply;
> otherwise follow the saved stages exposed by that version. For an owned
> update retain the prior receipt and npm directory. Stop on unsupported protocol
> or unknown ownership and report the actual reason. Preserve projects, models
> and unrelated settings. After normal host restart, confirm the loaded plugin
> version and `$yugoo` entry, then check a nonempty design, Panel save/reopen and
> original-session consumption separately. Report anything not verified.

See [Codex registration and recovery](README.md#persistent-registration-transactions).

<a id="install-or-update-codex-desktop-on-macos-arm64"></a>

### Install or update: Codex Desktop

> Install or update Yugoo Design in this Codex Desktop conversation. Resolve
> the requested `yugoo-design` release to its exact published version and acquire
> it in a durable version directory. Read that package's actual help and the
> Desktop guide below. Reuse an existing compatible public Node. Use its
> `install --host codex-desktop` route to prepare a new immutable source under
> my home and prepare the personal catalog. For an owned update,
> supply the previous successful receipt; keep the old source and npm directory.
> Install its returned selector using the official Codex CLI's supported
> `plugin add` command for this desktop user/profile, or the desktop's supported
> installation entry. Ask me only for required UI activation or normal reload,
> then return to this conversation. Confirm the loaded version and invoke
> `$yugoo` for help or project listing. Do not create a project or download models
> as part of installation. Report missing capabilities;
> preserve project pins, credentials and unrelated plugins.

See [npm preparation and native activation](hosts/codex-desktop/README.md#install-or-update-from-npm).
A prepared catalog is not native installation or loading. Keep the acquired npm
directory and its small prepared source at their recorded paths.

### Install or update: Claude Code CLI

> Install or update Yugoo Design in this Claude Code CLI environment. Resolve
> the requested `yugoo-design` release to its exact published version on `https://registry.npmjs.org`,
> then reuse a matching retained runtime or acquire its resolved exact version into
> a new durable version directory. Inspect the
> installed installer help, actual Claude executable and current user-scope
> registration. Use `yugoo-design install --host claude-code` and its supported
> owned-receipt update/recovery route, preserving the previous installation.
> Do not overwrite unknown entries or change models and project files. After
> normal host restart, confirm the loaded version and `/yugoo-design:yugoo`,
> then verify a nonempty design, Panel save/reopen and native consumption of
> the saved edit. Report registration, runtime and design results separately.

See [Claude Code persistent registration](README.md#claude-code-and-qoder-cli-persistent-native-registration).

### Install or update: Qoder CLI

> Install or update Yugoo Design in this Qoder CLI environment. Resolve
> the requested `yugoo-design` release to its exact published version on `https://registry.npmjs.org`.
> Reuse a matching retained runtime or acquire that version
> into a new durable version directory. Inspect
> the installed installer help, actual Qoder executable/profile and existing
> registration. Use `yugoo-design install --host qoder`; an owned same-version
> registration is a no-op, while a different version requires the reported native
> uninstall/re-registration procedure. Preserve the previous package and receipt;
> do not replace foreign entries or use a permanent `--plugin-dir` workaround.
> After normal restart, confirm the loaded version and `/yugoo-design:yugoo`,
> runtime tools, a nonempty design, saved/reopened Panel and original-session
> consumption. Report unsupported versions or failed steps precisely.

See [Qoder persistent registration](README.md#claude-code-and-qoder-cli-persistent-native-registration).

### Install or update: DeepSeek Harness

> Install or update Yugoo Design in this existing official DeepSeek Harness.
> Use my requested version, or resolve npm latest once to an exact stable
> `yugoo-design` version. Reuse that retained package or acquire it in a new
> durable version directory using the package-manager instructions above.
> Run `pnpm exec yugoo-design install --host dsh` there and execute the returned
> native `plugin_manager` installation call in this conversation. DSH handles
> the current profile, dependencies, configuration and activation. Follow its
> normal approval and any reported restart step. Preserve projects and settings.
> Confirm the loaded version in Plugins and invoke `/yugoo`, then give me one
> request to start a project with Web App Kit. Do not create a project as part of
> installation.

For this candidate, use DSH 0.1.x from 0.1.7-alpha.1, 0.2.x, or 0.3.x from 0.3.0-rc.4. The Core manifest declares the Host range in `engines.dsh`. If activation fails, report the running Host version, the selected Yugoo version and the dependency named by DSH. For Yugoo 0.3.17 on DSH 0.2.0-rc.2, use a released package with the corrected optional executor declaration when available.

The target is already DSH. No separate host identification, executable
fingerprints, hand-written configuration or dependency-by-dependency registry
audit is needed. npm/pnpm and DSH perform their normal integrity and compatibility
checks. If the native tool is not exposed, use DSH's Plugins UI with the same
exact target. The CLI output is a request for that native action, not proof of
installation. Only restart when the native result requires it. Panel save/reopen
and model execution are subsequent usage checks, not prerequisites for finishing
installation.

Older acquired versions may require the explicit CLI transaction described
below; do not invent options that their help does not support.

See [DSH installer and recovery limits](../dsh/README.md#candidate-npm-installer-dsh-route-and-recovery-limits).

For an existing DSH registry installation, use the same installation entry to
update the selected exact release. The Agent inspects the current Host profile;
an installation made by DSH's CLI or Plugins interface needs no historical Yugoo
installer receipt. If a previous successful receipt is supplied, the installer
checks that history separately. Keep current projects, models, search and Studio
content; a missing old receipt is not a reason to ask again for update permission.

An older acquired release may report `ERR_PNPM_IGNORED_BUILDS` for its external
ONNX, protobuf or sharp dependencies. Follow that exact archive's guide and the
official Host's scoped repair; new prebuilt releases do not require those scripts.
Retain the initial failed result and logs. Native repair is a
separate action: do not rerun the failed installation plan or turn its receipt
into a successful owned installation. If dependencies are installed but the
Yugoo plugin is disabled, open DSH's Plugins page and enable the installed
`@yugoo-design/dsh-design-system-dsh` entry. A restart is not a substitute for
native registration or activation; do not delete installed dependencies just to
reinstall them. After repair, activation and any normal restart, check the
version actually loaded and report the original failure and repair separately.

#### DSH configuration file and receipts

The maintained [DSH inputs and native activation](README.md#dsh-inputs-and-native-activation) section is included in the package guide, covering configuration fields, official Web/Desktop entry points and receipts. Read it locally when available; an older immutable package may need the linked section for missing field details. Follow that acquired version's CLI behavior. The Agent discovers inputs from the existing host instead of asking the user to write configuration.

### Install or update: QwenWork

> Install or update Yugoo Design in this QwenWork desktop environment. Verify
> and resolve the requested `yugoo-design` release to its exact published version from
> `https://registry.npmjs.org`. Reuse a matching retained runtime or acquire the exact
> version in a new durable directory. Use
> the installed `install --host qwenwork` route, or its explicit
> `prepare-desktop --target qwenwork` route, with the actual machine's
> Node/runtime paths, verified executable/worker pins, and an external output
> directory. Keep the npm version separate from the numeric native suite version;
> an update requires the previous preparation receipt and a greater suite version.
> Prepare the suite ZIP and connector configuration. The default ZIP contains
> its MCP connector. Check whether the host enabled it; when a separate connector
> is needed, use the generated JSON and the native steps below. Enable only one `design-system` connector,
> using `--separate-mcp` when a connector-free suite is required. Use the host's
> supported importer, requesting only the necessary native GUI confirmation;
> preserve the organization's connector policy. Give the user the exact UI location
> and generated file/configuration for each required manual step. After activation, confirm the
> actually loaded `yugoo` version, MCP tools, original conversation, Panel
> save/reopen and saved-edit consumption. Preparation alone is not installation.

See [desktop preparation](README.md#desktop-npm-package-preparation) and
[QwenWork's owning guide](hosts/qwenwork/README.md).

**Native import and MCP activation:**

Follow [QwenWork import and MCP activation](README.md#qwenwork-import-and-mcp-activation), reading the acquired package README first and using this reference if an older package lacks that section. The prompt must state that suite import and a working MCP connector are separate steps, including the manual connector path when required.

The inspected QwenWorkCN `1.3.2-26101704` desktop disables background Agent
Sessions. A restart needed to load the suite does not restore that capability.
The [assessment and user-confirmed foreground review](hosts/qwenwork/README.md#qwenworkcn-132-background-agent-policy)
are separate from installation, desktop input and KAG acceptance.

### Install or update: WorkBuddy

> Install or update Yugoo Design in this WorkBuddy desktop environment. Verify
> and resolve the requested `yugoo-design` release to its exact published version from
> `https://registry.npmjs.org`. Reuse a matching retained runtime or acquire the exact
> version in a new durable directory. Use
> the installed `install --host workbuddy` route, or its explicit
> `prepare-desktop --target workbuddy` route, with actual Windows
> Node paths and an external stable market directory. Keep the npm version
> separate from the numeric native suite version; for an update use the previous
> preparation receipt and a greater suite version. Use WorkBuddy's supported
> market/import and Refresh/Update controls, requesting necessary GUI confirmation.
> Use only commands listed by the acquired version's help; do not remove the old runtime. After
> normal restart, verify the actually loaded `yugoo` version, MCP tools, the
> original conversation, Panel opening, save/reopen and native consumption.
> Report unavailable Workers or background GRA without simulating them.

See [desktop preparation](README.md#desktop-npm-package-preparation) and
[WorkBuddy's owning guide](hosts/workbuddy/README.md).

## Disable, uninstall and retained files

Disabling a plugin, removing its native registration and deleting its retained
files are separate operations. Identify the actual host, profile/scope and owned
installation first. Use the acquired version's help; an update failure does not
call for a blanket uninstall. For a unified product installation in Codex or
Claude Code, run the following entry from the **retained npm installation that
produced the successful receipt**, using its `yugoo-design` executable, actual
native executable and matching profile. Historical packages retain their own
executable and help; the new CLI does not migrate an old receipt or registration:

| Host | Supported removal entry |
| --- | --- |
| Codex CLI | `yugoo-design uninstall --host codex --codex-executable ABSOLUTE_CODEX --receipt OWNED_SUCCESS_RECEIPT`. The installer verifies ownership and the receipt before removing its registration. |
| Claude Code CLI | `yugoo-design uninstall --host claude-code --claude-executable ABSOLUTE_CLAUDE --receipt OWNED_SUCCESS_RECEIPT`. Keep the receipt's user profile and user scope; unrelated plugins are preserved. |
| Qoder CLI | Use the selected native Qoder CLI's plugin management. Read back the installed selector and scope (`yugoo-design@local`, user scope for this adapter), then follow that CLI version's uninstall help for that exact entry. The product installer does **not** implement `uninstall --host qoder`. Keep the registration receipt and old runtime for inspection or re-registration. |
| QwenWork | Disable or remove the owned `yugoo-design` expert suite through the native Expert Kits interface. If a separate `design-system` MCP connector was imported for this installation, also disable/remove that owned connector when removing the integration. Do not leave an old suite's Hooks or a duplicate connector enabled. |
| WorkBuddy | Disable or remove the owned `yugoo-design` plugin through the native plugin manager. Remove its marketplace source only when no other retained installation needs it; keep the external market/runtime while still referenced. |
| DSH | Use the official host's plugin/profile management for the exact installed aggregate and selected existing profile. This product adapter provides install plan/apply and retained partial-state diagnostics, **not** a general `uninstall --host dsh` or automatic rollback. Inspect the recorded state and use the host-supported removal procedure. |

See [Codex/Claude transaction constraints](README.md#persistent-registration-transactions),
[Qoder registration](README.md#claude-code-and-qoder-cli-persistent-native-registration)
and [DSH recovery limits](../dsh/README.md#candidate-npm-installer-dsh-route-and-recovery-limits).
An interrupted transaction uses its owning recovery procedure, not a successful
installation's uninstall receipt. Installer `recover` concerns registration
transactions; it is separate from the current project command `migrate`.

After native removal, reload the host normally as required and confirm the owned
Skill, Hooks and MCP entry are no longer active. Registration removal alone does
not prove a previously opened Companion service stopped; close only the exact
owned service if it remains running. Preserve Design Projects, their Git history
and project records, models/credentials and unrelated registrations. npm runtimes,
preparation receipts and embedding caches are retained separately; do not remove
them while another host, running service or recovery receipt still needs them.
Deleting those files is not an implicit part of disabling the integration.

## Product and invocation names

The installed plugin/suite ID is `yugoo-design`; the product name is **Yugoo Design**.
The daily entry Skill is `yugoo`. DSH exposes `/yugoo` as its only project entry,
with no `/design` command or compatibility alias. Codex uses `$yugoo` / its Skill picker;
select the entry belonging to `yugoo-design` if names repeat. Claude Code and
Qoder plugin commands use `/yugoo-design:yugoo`; typing `yugoo` in their native
picker locates it without creating a second project-local command. Desktop
hosts use the installed suite's `yugoo` Skill through their native picker.
A bare `/yugoo` alias is not claimed where the host requires a plugin namespace.
There is no parallel `ygd` entry.

Before switching from `design-system` (or WorkBuddy's `yugoo-workbuddy-probe`),
disable/remove the old plugin through the owning host or use the exact old
installer receipt to uninstall it. Never enable both copies of the Hooks/MCP.
The installers reject legacy or ambiguous ownership instead of overwriting it;
old owned receipts remain usable for recovery/uninstall. QwenWork organizations
that reject suite data connectors continue using the separate `design-system`
MCP connector; rename the suite only and keep one connector, not two.

These names do not migrate Design Projects, state directories, native session
bindings, tool names, MCP server keys, runtime scripts or DSH Cordis/package IDs.
The unified product's terminal installer is `yugoo-design`, with no
`design-system` executable alias. Older installation receipts still belong to
the exact old runtime that created them. New product naming does not establish
native installed-host acceptance or migrate those registrations.

## Adapter reference for maintainers

The remaining sections describe adapter implementation and maintenance. For installation, updates or removal, use the user setup sections above. A `serve` command or source packaging entry is not an additional installation step.

## Product entry and configuration

The user starts the host normally, then opens Design System from that existing
host conversation. Complete required host settings during explicit setup; opening
a design task only checks readiness and binds the current conversation. Design
System must not create a separate host launcher/shortcut, wrap the user's normal
host command, start a replacement host or rewrite the host startup registration.
If setup requires restarting the host, explain it and let the user restart normally.

## Owning entries

| Host | Installation and instructions | Runtime entry | Message transport |
| --- | --- | --- | --- |
| DSH | [DSH package](../dsh/README.md), [Cordis patch](../dsh/cordis.patch.yml) | Native DSH provider; embedded shared Panel | Native interaction and event integration; do not launch Companion as a replacement host |
| Codex CLI | [Codex Skill](plugin/design-system/skills/yugoo/SKILL.md), [installer](src/npm-installer-codex.mjs) | `design.mjs serve --host codex` | [Original-thread queue](src/codex-connection.mjs); accepted queue entry is not completion |
| Codex Desktop on macOS arm64 | [Owning guide](hosts/codex-desktop/README.md), [npm installer](src/npm-installer-codex-desktop.mjs) | Installed desktop entry: `design.mjs serve --host codex --codex-desktop` | [Host-launched bridge](src/codex-desktop-bridge.mjs); original-Agent consumption requires its own receipt |
| Claude Code | [Claude Skill](plugin-claude/design-system/skills/yugoo/SKILL.md), [installer](src/npm-installer-claude.mjs) | `design.mjs serve --host claude-code` | [Native Hook adapter](src/claude-hook-transport.mjs); verify native consumption separately |
| Qoder CLI | [Qoder Skill](plugin-qoder/design-system/skills/yugoo/SKILL.md), [installer](src/npm-installer-qoder.mjs) | `design.mjs serve --host qoder` | [Native Hook adapter](src/qoder-hook-transport.mjs); native approval and delivery policy still apply |
| QwenWork | [QwenWork Skill](plugin-qwenwork/design-system/skills/yugoo/SKILL.md), [suite packaging](qwenwork-package.mjs), [setup and evidence](hosts/qwenwork/README.md) | `design.mjs serve --host qwenwork` defaults to verified desktop user input; `--qwenwork-events-only` explicitly selects limited events | [Desktop user input](src/qwenwork-desktop-input.mjs) and separate [Hook events](src/qwenwork-hook-transport.mjs) |
| WorkBuddy Windows preview | [Owning guide](hosts/workbuddy/README.md), [Design Skill](hosts/workbuddy/design-SKILL.md), [suite packaging](workbuddy-package.mjs) | `design_command` + `yugoo_workbuddy_open_panel` in the current host; shared Companion service | Real input/save, history and Windows KAG verified separately; serial foreground native Producer publication verified through 0.3.8. Workers and detached GRA remain unavailable. Persistent preview path migration is a separate installation check. |

All `serve` entries also require the exact project, native conversation and other
arguments in the owning Skill. An installer recognizing a host name is not proof
that persistent installation or every execution capability is implemented.

## Connection, page presentation and access

Opening a page consumes an existing design connection; it does not create the
project binding or choose a different destination for user messages. Keep these
responsibilities separate across all hosts:

| Responsibility | Authority | What a browser URL cannot establish |
| --- | --- | --- |
| Project selection | The existing host/session selection store and the selected Design Project | A project-looking path is not permission to select a different root |
| Conversation delivery | The adapter's exact host/session and, where supported, process generation or originating MCP App | A project ID alone cannot choose between two conversations using that project |
| Presentation | A page's layout and the host's verified navigation/container capability | `view=panel-only` does not rebind, restart, authenticate or enable native execution |
| Transport admission | DSH's native gateway, or Companion's local Host/Origin/token checks | Being on loopback is not a conversation identity or project ownership proof |

For Companion, reuse the existing startup result: `url` is the browser entry and
`connection`/`connectionPath` is the exact local tool connection. The service has
already selected its project and native transport before creating that URL.
CLI hosts return the local URL for an independent browser. A desktop adapter may
pass that exact URL to a verified native browser-opening tool; this is the same
browser-access handoff, not a new authentication system. The WorkBuddy adapter
supplies the actual arguments for `present_files` rather than asking the Agent
to read a connection file, reconstruct a token, or make a redirect HTML artifact.
Native tool arguments may be recorded by the host. Do not claim the browser URL
remains model-invisible in that route, or publish it to unrelated services.
Raw token extraction and disclosure of distinct native/relay credentials remain
outside the browser-opening operation.

Browser access is selected at startup (`browserAccess: token | local`), separately
from presentation and native conversation binding. Legacy CLI defaults to token;
its per-service token enters through the fragment and tab storage. WorkBuddy's
local package explicitly selects local: `/browser/<instance>/` carries a public
service generation, with no browser bearer or storage requirement. Refresh/back
continue during that instance; a stale generation cannot attach to a reused
port. Local browser requests retain exact Host/Origin checks and the explicit
UI-method allowlist. Connection-file tool API and original-conversation relay
keys remain independent in both modes. A browser URL cannot change the mode or
choose a different project/native destination. DSH does not consume this policy.

An embedded adapter explicitly declares startup `browserDefaultView: "panel-only"`;
the service default is `"full"`. Mac Codex `--codex-desktop` supplies the embedded
default. The service places this presentation declaration in its HTML entry;
the client uses it only when the URL has no `view`. Browser admission, user agent
and window size do not select this default. Explicit `view=full`, `view=panel-only`
and its legacy `design` alias take precedence, as do Studio/trial routes.

One live Companion connection can have an independent `?view=full` browser and a
panel-only host browser. Both use the same files, save semantics and
native destination. Changing that page's layout does not issue another token or
start another service. The design view hides history/composer and makes no
foreground-history requests; native verification and save transport remain
independent. Preserve separate Studio/trial view routes during source integration;
they must not be reinterpreted as a design/full switch.

DSH continues to mount the shared UI through its own session-aware Remote and
host authentication. It neither consumes Companion URLs/tokens nor needs a
Companion process. These shared responsibilities do not require identical wire
protocols, presentation containers or credentials across hosts.

Treat browser rendering, message-bridge readiness, save persistence and native
consumption as separate checks. An open URL is not a connected WorkBuddy relay;
that relay needs its original conversation's control, which now connects automatically after exact metadata and host readiness. Navigation failure
does not authorize a duplicate startup, project creation, rebinding or message
replay. A new service issues a new URL, but does not by itself prove the old
service was stopped or its token revoked; closure of that exact instance does.

## Shared contract, host-specific adapters

### Native integration is a core product capability

The shared kernel and each supported Host adapter have equal product importance.
Host integration is not auxiliary glue: normal installation, session identity,
Panel interaction, save/continuation, execution and recoverability are part of
the plugin delivered to users. Reliability, latency and long-term maintenance
of these adapters require explicit implementation ownership and acceptance.
Shared conformance passing does not close an incomplete installed-Host path.
If a Host has a genuine native limitation, disclose its exact supported scope
and evidence; do not silently substitute foreground work, another model client,
manual file edits or repeated user retries for an advertised integration.

UST, KAG and GRA retain their existing shared authorities:

| Capability | Shared owner | Host adapter responsibility |
| --- | --- | --- |
| U/S/T | Core rubric, exact evidence input, validation, `clarity.json` latest authority and Journal audit | Expose ordinary reporting with project/Kit/Git evidence pins; the Host still owns its native model route |
| KAG | Core projection/index/publication and status contract; the same provider lifecycle and source pins | Bind the correct project and expose the shared lifecycle without treating acceptance as publication |
| G/R/A | Shared policies, immutable review requests, result validation and advisory authority | Prove actual background execution, bind each exact native launch and report its real lifecycle |

`design_status.services` is an explicit read-only projection of those existing
owners. It reports UST reporting availability separately from the last accepted
score, preserves KAG's publication-derived status, and separates GRA policy,
execution readiness and individual review state. It launches nothing and is not
a second store or mutation-admission authority. Ordinary browser workspace
polling does not opt into its extra native-context/provider reads.

U/S/T uses the current Agent and Core rubric. Accepted scores/reasons live at
`<project>/design_records/clarity.json`, with their audit journal in the same
project and Git history. Ordinary reports validate the selected project, Kit
content and saved Design evidence; they do not read native call logs or require
turn/call-id proofs. Identical current reports are reused, while changed intent
or corrected reasoning can be reported again on the same Design checkpoint.
An unavailable or failed report does not block authorized Design work.

GRA suggestions, human decisions and review policy are project records under
`design_records/reviews/`; native requests, handles, claims, notifications and
locks remain machine runtime state. Historical action-attempt records may be
retained as audit facts, but copying a project never restores a running native
task or grants execution permission. Current native bindings still govern actions.
There is no fallback read, migration or dual write to the old external records.

Passive KAG status never opens or repairs a cold database. Until an ordinary
graph operation or admitted maintenance opens it, it reports
`unavailable / knowledge-store-not-open`, not an empty graph or successful index.
An opened provider's status uses the existing Core publication parser; I/O,
recovery and indexing failures remain distinct from an unassessed design.
Accepted maintenance is not a completed publication.

Background GRA readiness is a normalized observation, not dispatch permission from the
model's text. Attached, synchronous, missing, stale and mismatched native
results remain unavailable with bounded diagnostic codes. Public status never
copies raw parser exceptions or receipt bodies. Observing readiness cannot
resume a scheduler: publication and explicit review/policy operations retain
their existing execution boundary. Each actual background Reviewer still needs
its own exact native launch and immutable request binding.

Codex desktop GRA reads the current Host history format through the existing
local `codex app-server proxy`. Exact metadata selects paginated history or a
verified legacy source; an unavailable API never falls back to an old file.
Paginated reads use bounded turn/item pages, defer ordinary outputs and fetch
only an exact review-read receipt when needed. The 1 MiB transport frame and
4 MiB aggregate read budgets remain, with at most 64 turns and 512 items in a
read. Readiness checks the newest eight observed child launches; exact Reviewer
lookup filters identity before that work bound. Omitting older launches is
reported, and an incomplete window without proof is not reported as absence.
Each readiness candidate uses only its exact identity and first/last turn
metadata. Unreadable, legacy or unfinished unrelated children cannot mask a
valid independent proof. Without proof, a candidate-local failure or incomplete
launch window permits one fresh bootstrap; dispatch remains unavailable until
verified. Main-source, transport/interface and aggregate-budget failures do not
offer that recovery. Status never launches a probe or retries one automatically.
Incomplete pages, unsupported interfaces,
origin changes and missing timing have distinct unavailable codes.

Each new paginated review must consume its exact request through a successful
native `design_read_review` before binding. Its typed tool receipt, exact parent
lineage and actual launch are checked independently of a returned READY.
Creation seconds are a conservative freshness lower bound; native item clocks
prove overlap. Same-second ambiguous freshness remains unverified. Terminal
observation uses the last native turn, never an idle/not-loaded thread label.
The Host may report `interrupted` with `completedAt: null` while an external
native writer is executing. A missing turn end is unknown, not a timestamp
contradiction: completed item facts retain their own validated clocks and turn
start lower bound; a supplied turn end still constrains them. A null-ended child
can authenticate its exact recorded review read using a completed-item bound,
but cannot establish terminal state, liveness or background concurrency. With
no recorded bound it remains unavailable; wall-clock time is never substituted
for a missing terminal end.
The exact successful read may occur in any completely read, bounded child turn;
a last-item read at terminal completion is valid consumption, while independent
main-work overlap must still finish strictly before the demonstrated child end.
The retained `nativeRun.transcriptPath` wire field is the exact Host-supplied
child locator for compatibility: paginated review code never opens it. Stored
bindings retain that locator across path changes and reopens; the typed Host
identity remains the authority. Producer/Worker and ordinary conversation
history adapters retain their separate capability boundaries.
Review activity presentation shares in-flight reads and caches them for one
second; desktop observer retention is bounded to 32 entries, and authoritative
review registry transitions evict observers that are no longer running. Binding and submit
verification always perform fresh reads and do not use that presentation cache.
Ordinary readiness candidates retain identity only during their read. Active
review identity pins and wire locators are retired by the same authoritative
registry transition; completed reviews do not accumulate a lifetime counter
that disables a long-running connection. The main origin pin remains retained.

On the legacy Codex desktop path, `native-records-unavailable` may include a numeric
`native-record` size diagnostic when a non-compacted proof-bearing or unknown
record exceeds the existing 1 MiB proof budget. It exposes only the observed byte count and budget, never
the record, path or parser exception. An empty diagnostic does not establish a
size-limit cause. This observation neither proves readiness nor changes dispatch,
record/window budgets or the handling of other native evidence failures.

The 1 MiB check is a proof-record admission bound, not a pre-parse memory limit:
complete JSON records are decoded only within the existing 4 MiB window.
Oversized `response_item` tool transport outputs (`function_call_output` or
`custom_tool_call_output`) with only `type`, a bounded control-free `call_id`
and string/array `output` payload fields become ordered content-free placeholders.
Additional payload fields are not exempted, including role/content, proof,
identity, timing or any unknown metadata.
They cannot supply native launch, independent work, assignment, request-read or
terminal proof. Proof-bearing and unknown oversized shapes still fail closed;
malformed JSON is not exempt. This does not discard an earlier prefix or extend
the window. The separate header/current-working-directory verification remains
required; native context, user/Agent messages and exact review tool receipts are
not exempted from their existing checks.

The shared explicit foreground GRA implementation is a separate manual path, not a
background readiness exception. When background execution is unavailable or a
native asynchronous run still occupies the main conversation, ask
whether to disable automatic GRA (`off`, with manual requests retained) or run
this batch in the main conversation after explaining that it will occupy the
conversation. No choice means no policy change and no review. The main Agent
reads the shared G/R/A profiles and submits results through the existing review
validation and Git record path; this mode does not force a synchronous child
or a native background run descriptor. Keep asynchronous manual review when the
host can leave the main conversation available. For supported versions and observed foreground behavior, see
[host compatibility](../../docs/wiki/hosts.md#后台能力与评审降级) and the
[foreground review availability](../../docs/wiki/preview-status.md#foreground-review-availability).

Core owns project state, validation, publication, Git and handoff semantics.
Panel owns shared UI, including saving and the composer. Companion's
[server](src/server.mjs) selects the host transport; [project](src/project.mjs)
reuses Core and delivers explicit user actions through `sendPrompt`. Bundle
content must not branch on the host name.

Keep four distinctions visible in each adapter:

1. Native identity: exact session, workspace, process generation and installed
   version. Never select the latest conversation or infer identity from a shell cd.
2. User input: composer text and explicit save-and-continue actions. Determine
   whether the host accepts ordinary user input or only a system event.
3. Background events: identity, review results and file-change context do not
   grant user authority. Where supported, `sendEvent` remains separate from `send`.
4. Execution: foreground/main, isolated Producer, optional Workers and detached
   reviews are individually negotiated; a working MCP connector proves none of them.

Successful save, accepted transport, native consumption and completion are
separate states. A failed send must preserve saved files. Unknown submissions must
not be automatically retried through another transport. Host restart invalidates
process-bound connections and requires explicit reopening.

### Maintaining adapter boundaries

Separate protocol ownership, not merely filenames. The current implementation
uses `src/<host>-*.mjs`, host-specific plugin entries and `hosts/<host>/` guides.
The [native background composition](src/native-background-adapter.mjs) selects
WorkBuddy or QwenWork readiness, verification and observation without parsing
either host's native receipts in the shared server. Other execution routes keep
their existing owning adapters. This is an incremental boundary, not a completed
repository-wide directory migration or proof of installed-host acceptance.

- Core and shared KAG/U/S/T logic own domain facts; they must not import a native
  host protocol. Composition may select adapters, but raw log fields, task paths,
  completion rules and version-specific capability checks stay with their host.
- Do not add imports from one host adapter into another. Reuse only proven common
  syntax through a neutrally named helper, retaining each host's own identity and
  capability checks. QwenWork's existing `verifyQoderChild` alias is legacy naming
  debt, not evidence that their background protocols are interchangeable; extract
  that common grammar with preservation mapping when that reader is reorganized.
- Keep Design Files/project authority shared. Scope native connection, run and
  readiness evidence by host and exact session; do not copy a capability proof,
  credential or transport fallback between hosts. Preserve distinct unavailable,
  unknown, accepted and completed outcomes instead of a single success flag.
- Each host guide links its owning code and focused tests and records the exact
  version/protocol evidence and unverified boundaries. A positive fixture or live
  test for one host does not accept another. Include wrong-parent/session/path,
  stale connection and synchronous-background-fallback negatives where relevant;
  readiness never replaces verification of each actual Reviewer launch.
- When physical consolidation is useful, move one owned adapter at a time toward
  `src/hosts/<host>/`, with neutral grammar helpers separate. Map old symbols,
  hooks, resources, failure/recovery rules and packaged paths to their retained
  owners first; update the affected import/package checks and real loading
  boundary. Do not combine mass moves, installer changes or removal of unverified
  protocols with an unrelated bug fix, or introduce a second capability registry.

## Desktop integration guides

Host-specific setup, evidence and limits belong to the owning guides:

- [Mac Codex Desktop](hosts/codex-desktop/README.md): npm-backed source and owned
  catalog updates, native activation, original-conversation bridge and shared
  Panels; source development and execution capabilities retain separate limits.
- [QwenWork](hosts/qwenwork/README.md): suite/MCP separation, native Hook events,
  experimental desktop user input, normal-start preconfiguration, KAG status.
- [WorkBuddy](hosts/workbuddy/README.md): official plugin/MCP ecosystem and dated
  discovery, exact-session transport and native acceptance records; each retains
  its tested scope and remaining limits.

These are source and maintenance entries, never alternate host launchers. A
source probe, installation, live input, durable save and KAG acceptance remain
separate states in each guide. Reuse shared data/UI semantics without imposing
one host's transport or configuration format on another.

## Adding or updating a host

Use an existing adapter when the installed host exposes the same verified
protocol. Otherwise add an owning adapter and Skill/packaging entry; keep generic
Core and Panel semantics unchanged. Update this index and the existing server and
installer dispatch points. Avoid creating a second independent registry of
capabilities or versions; link the runtime negotiation and native admission code.

For that exact host version, record these checks separately: install/discovery,
MCP call, native identity, composer input with native reply, durable save followed
by native readback, idle/resume, restart, busy/refused/unknown delivery, and supported
agent execution modes. Fixtures do not replace native-host acceptance. Provide an
uninstall/cleanup path for owned files and processes, preserving user projects and
host configuration. Apply the existing public-source export policy to new files;
source adoption, export and package publication remain separate operations.
