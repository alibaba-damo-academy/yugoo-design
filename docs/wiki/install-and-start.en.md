# Install and start Yugoo Design

[Back to Get Started](../../README.md#get-started) · [简体中文](install-and-start.md)

Choose your app. After setup, use the entry on the right whenever you want to start Yugoo.

| App | How to start |
| --- | --- |
| [DeepSeek Harness](#deepseek-harness) | Enter `/yugoo` in a conversation |
| [Codex in the ChatGPT desktop app](#chatgpt) | Enter `$yugoo` in a Codex conversation |
| [Codex CLI](#codex-cli) | Run `codex` and enter `$yugoo` |
| [Claude Code CLI](#claude-code-cli) | Run `claude` and enter `/yugoo-design:yugoo` |
| [Qoder CLI](#qoder-cli) | Run `qodercli` and enter `/yugoo-design:yugoo` |
| [QwenWork](#qwenwork) | Select the `yugoo` skill in a task |
| [WorkBuddy](#workbuddy) | Select the `yugoo` skill in a conversation |

For Claude Code CLI, use the plugin setup below. We haven’t verified Cursor integration via MCP.

Check that your agent can respond and run tools. Paste the prompt for your app into the conversation and review any permission requests. The npm installation routes require Node.js 22.19.0 or later and pnpm. Keep the installation directory and receipt for updates. Check [app and platform support](hosts.en.md) for your version.

## DeepSeek Harness

The Yugoo `0.4.0` candidate is tested primarily on DSH `0.3.0-rc.4`. Checks on `0.2.2-rc.3` cover plugin loading, project creation, opening the panel and opening the project folder. The existing `0.1.x` compatibility range starts at `0.1.7-alpha.1` and was not retested this round. See the [host guide](hosts.en.md#deepseek-harness).

Send this in the DSH conversation where you want to use Yugoo.

```text
Use the native plugin manager in this DSH session to install and enable @yugoo-design/dsh-design-system-dsh, then verify that /yugoo works.
```

If your agent cannot access the plugin manager, open **Plugins → Add plugin** in the DSH sidebar. Paste this package name, then install and enable Yugoo.

```text
@yugoo-design/dsh-design-system-dsh
```

**Start Yugoo.** Check that Yugoo is running in Plugins. Restart only if prompted. Enter `/yugoo` in your conversation to see the project commands. If the command is missing, try a new conversation in the same profile.

To resume a project, run `/yugoo list`, then `/yugoo open <name>` with its name. If you prefer to start with commands, run `/yugoo new <name>` followed by `/yugoo kit web_app`. Then describe your idea without creating a second project.

**Update an existing installation.** If the official DSH plugin manager manages your installation, you can use this command to update the aggregate package.

```text
dsh plugin --profile web add --workspace-root --save-exact @yugoo-design/dsh-design-system-dsh@<exact-version>
```

Replace `web` with your existing profile name and `<exact-version>` with an exact published stable version. If `latest` points to a prerelease, stop and confirm the version before updating. Follow the DSH activation instructions, check the loaded version in Plugins, then run `/yugoo` to verify it.

## ChatGPT

Open a Codex conversation in the plugin-enabled ChatGPT desktop app. This route is unavailable in a regular web chat.

```text
Install Yugoo Design for Codex in this desktop app. Check Node.js and pnpm. Reuse a
matching install.
Otherwise resolve npm latest for yugoo-design. Stop if it is a prerelease.
For a new install, choose a persistent directory for this version outside workspaces,
projects and host profiles. There, substitute the resolved version and run
pnpm add --save-exact yugoo-design@<exact-version>.
Read node_modules/yugoo-design/README.md and run pnpm exec yugoo-design --help.
Run pnpm exec yugoo-design install --host codex-desktop with the required options. Prepare
my personal catalog and save the receipt. Use codex plugin add with the returned selector
for this user and profile, or show me how to install it in Plugins. Preserve projects,
plugins and settings. Check the loaded version and verify $yugoo.
```

**Enable the plugin.** If a manual step is required, find Yugoo Design in your personal catalog in Plugins. Install it, enable it and reload the app if prompted.

**Start Yugoo.** Enter `$yugoo` in a Codex conversation or choose the `yugoo` skill from Yugoo Design. Look for help or a project list. If the catalog exists but the skill is missing, check that you installed and enabled it under the same user and profile.

## Codex CLI

Check the [supported Codex CLI versions and platforms](hosts.en.md#codex-cli) before installing. Run `codex` in your terminal. Send this in the Codex conversation.

```text
Install Yugoo Design persistently in Codex CLI. Check the Codex version, platform, Node.js
and pnpm. Reuse a matching install.
Otherwise resolve npm latest for yugoo-design. Stop if it is a prerelease.
For a new install, choose a persistent directory for this version outside workspaces,
projects and host profiles. There, substitute the resolved version and run
pnpm add --save-exact yugoo-design@<exact-version>.
Read node_modules/yugoo-design/README.md and run pnpm exec yugoo-design --help.
Run pnpm exec yugoo-design install --host codex with the required executable and receipt
paths. Complete registration and runtime checks. Preserve projects and settings. Stop and
explain if the version is unsupported or registration ownership is unclear. Verify $yugoo
and a real MCP tool call.
```

**Start Yugoo.** Exit and run `codex` again. Enter `$yugoo` and ask for your design projects. An empty list is fine. If the skill only appears in a temporary session, check that persistent registration finished.

## Claude Code CLI

Run `claude` in your terminal. Send this in the Claude Code conversation.

```text
Install Yugoo Design for my user in Claude Code CLI. Check the Claude executable, Node.js
and pnpm. Reuse a matching install.
Otherwise resolve npm latest for yugoo-design. Stop if it is a prerelease.
For a new install, choose a persistent directory for this version outside workspaces,
projects and host profiles. There, substitute the resolved version and run
pnpm add --save-exact yugoo-design@<exact-version>.
Read node_modules/yugoo-design/README.md and run pnpm exec yugoo-design --help.
Run pnpm exec yugoo-design install --host claude-code with --claude-executable and
--receipt-dir as required. Complete the user-level install. Preserve projects and other
plugins. Do not overwrite unknown registrations. Verify /yugoo-design:yugoo and a real MCP
tool call.
```

**Start Yugoo.** Run `claude` again, enter `/yugoo-design:yugoo` and ask for your project list. If the command is missing, check that `yugoo-design` is enabled for your user.

## Qoder CLI

Run `qodercli` in your terminal. Send this in the Qoder conversation.

```text
Install Yugoo Design for my user in Qoder CLI. Check the qodercli executable, profile,
Node.js and pnpm. Reuse a matching install.
Otherwise resolve npm latest for yugoo-design. Stop if it is a prerelease.
For a new install, choose a persistent directory for this version outside workspaces,
projects and host profiles. There, substitute the resolved version and run
pnpm add --save-exact yugoo-design@<exact-version>.
Read node_modules/yugoo-design/README.md and run pnpm exec yugoo-design --help.
Run pnpm exec yugoo-design install --host qoder with the required options and keep the
receipt. Then run pnpm exec yugoo-design check-runtime --host qoder as directed by the
installed help. Preserve settings. Report registration and runtime results separately.
Verify /yugoo-design:yugoo and a real MCP tool call.
```

**Start Yugoo.** Run `qodercli` again, enter `/yugoo-design:yugoo` and ask for your project list. If the command appears but the tools do not work, ask the agent to review the runtime check.

## QwenWork

Start a task in QwenWork and send this prompt.

```text
Install Yugoo Design in QwenWork. Check the local runtime, Node.js and pnpm. Reuse a
matching install.
Otherwise resolve npm latest for yugoo-design. Stop if it is a prerelease.
For a new install, choose a persistent directory for this version outside workspaces,
projects and host profiles. There, substitute the resolved version and run
pnpm add --save-exact yugoo-design@<exact-version>.
Read node_modules/yugoo-design/README.md and run pnpm exec yugoo-design --help.
Run pnpm exec yugoo-design install --host qwenwork with verified runtime paths, output
directory and suite version. Save the receipt. Use the native importer if available. Give
me the ZIP and connector file paths for manual steps. Respect organization policy and
reuse a working design-system connector. Enable only one. Verify the loaded suite and a
real MCP tool call separately.
```

**If you need to import manually**

1. Open **Extensions → Expert Kits → Add → Upload suite**. Select the generated `yugoo-design.zip`, install it and enable it.
2. Check the `design-system` connector. Skip setup if it already works. If a separate connector is required, open **Extensions → Connectors → Add → Paste JSON configuration**. Paste the contents of the generated `design-system-mcp.json` and enable the connector.

**Start Yugoo.** Select `yugoo` in the task’s skill picker and ask for your projects. If tools are missing, start a new task and check that the connector is enabled.

## WorkBuddy

Send this in a WorkBuddy conversation.

```text
Install Yugoo Design in WorkBuddy. Check the local runtime, Node.js and pnpm. Reuse a
matching install.
Otherwise resolve npm latest for yugoo-design. Stop if it is a prerelease.
For a new install, choose a persistent directory for this version outside workspaces,
projects and host profiles. There, substitute the resolved version and run
pnpm add --save-exact yugoo-design@<exact-version>.
Read node_modules/yugoo-design/README.md and run pnpm exec yugoo-design --help.
Run pnpm exec yugoo-design install --host workbuddy with the required options, a
persistent marketplace directory and suite version. Keep the receipt. Give me the
nativeImport.market directory and import steps. Preserve existing settings. After
activation, check the loaded plugin and verify a real MCP tool call.
```

**Import the marketplace.** Go to **Skills → Skill Market → Suites → + (Add Marketplace)** and select the returned directory. Install and enable Yugoo Design from that marketplace. Keep the directory. For updates, refresh the same marketplace before updating the plugin.

**Start Yugoo.** In a new conversation, choose the `yugoo` skill and ask for your projects. If you only see the marketplace, check that you also installed and enabled Yugoo Design inside it.

## Your first session

Describe your idea using the example in [Get Started](../../README.md#get-started). If you already have a project, ask Yugoo to list your projects and open one by name. Edit one detail in a panel and save. Return to the same conversation to see how your change affects the rest of the design.

If setup fails, note the app version, platform and failed step. See [installation and updates](../../packages/companion/HOSTS.md) or [troubleshooting (中文)](troubleshooting.md).
