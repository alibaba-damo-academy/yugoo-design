# Yugoo Design

**Made with AI, Design with Yugoo.**

If you’re tired of “Wish Coding/Working” with AI and fixing the results over and over, Yugoo is for you.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek_Harness-3964FE)](docs/wiki/install-and-start.en.md#deepseek-harness)
[![ChatGPT](https://img.shields.io/badge/ChatGPT-0D0D0D)](docs/wiki/install-and-start.en.md#chatgpt)
[![Codex CLI](https://img.shields.io/badge/Codex_CLI-0D0D0D)](docs/wiki/install-and-start.en.md#codex-cli)
[![Claude Code CLI](https://img.shields.io/badge/Claude_Code_CLI-D97757)](docs/wiki/install-and-start.en.md#claude-code-cli)
[![Qoder CLI](https://img.shields.io/badge/Qoder_CLI-6AD86C)](docs/wiki/install-and-start.en.md#qoder-cli)
[![千问办公 QwenWork](https://img.shields.io/badge/%E5%8D%83%E9%97%AE%E5%8A%9E%E5%85%AC_QwenWork-39D377)](docs/wiki/install-and-start.en.md#qwenwork)
[![WorkBuddy](https://img.shields.io/badge/WorkBuddy-00C29A)](docs/wiki/install-and-start.en.md#workbuddy)
[![npm version](https://img.shields.io/npm/v/yugoo-design/latest?logo=npm)](https://www.npmjs.com/package/yugoo-design)

[Website](https://yugoo.org/) · [Docs](docs/wiki/README.en.md) · **[Get Started](#get-started)** · [简体中文](README.zh-CN.md)

![Yugoo Design concept illustration. The agent suggests Smart Questions. A choice about expense approvals connects the workflow, roles, rules, page design and acceptance criteria. Separate panels suggest other creative uses.](docs/images/readme-hero.en.png)

## What is Yugoo Design?

Yugoo is an ideation and design system that runs as a plugin in your AI agent app. It helps you clarify your needs and shape a design that reflects your intent.

- **More than a collection of skills.** Yugoo guides you through the design process, recommending when and how to apply specific skills to close design gaps. You can keep using your favorite skills alongside Yugoo.
- **Beyond chat-based requirements gathering and UI/UX design.** Interactive panels let you see and edit each part of your design in the format that suits it best, helping you **make sense of scattered ideas, think them through, and express what you want**.
- **Beyond a single conversation.** A persistent workspace keeps your designs, references, and decisions together, so you can continue refining your project across conversations and AI agents.
- **Beyond coding.** Yugoo comes with the Web App Kit for vibe coding. You can customize design methods, skills, and interactive panels for your own domain.

## When to use Yugoo Design

**Why not just talk through requirements in chat?** Chat works well for linear, short-term tasks. As designs become more complex, conversations grow longer, and revisions accumulate, it gets harder to see the whole design, spot gaps, and maintain consistency. Here’s when Yugoo helps.

| Design challenge | How Yugoo helps |
| --- | --- |
| An idea is hard to explain in words | [Visualize and shape your ideas](#yugoo-helps-you-visualize-and-shape-your-ideas) |
| You’re unsure what to work on next | [Think it through](#yugoo-helps-you-think-it-through) |
| You’re designing a complex or highly customized product | [Maintain internal consistency](#yugoo-helps-you-maintain-internal-consistency) |
| Your design evolves over time | [Manage your design as a project](#yugoo-helps-you-manage-your-design-as-a-project) |

### Yugoo helps you visualize and shape your ideas

Yugoo provides interactive GUI panels tailored to each part of your design. Your agent can build on the changes you make and save in these panels, so you don’t have to explain them again. You can also ask your agent to tailor panel content and layout to the way you work.

![A sample conversation about client requests stays visible alongside the feature mind map, full workflow, business object relationships, customer feedback fields, role permissions and page map](docs/images/readme-core-panels.en.gif)

### Yugoo helps you think it through

Yugoo’s gap-driven agent loop draws on your goals, your saved design, and the domain expertise supplied by your Kit’s Mindset prompt (e.g., the [Web App Kit](docs/wiki/concepts.en.md#web-app-kit-design-tasks)). It identifies gaps, recommends what to work on next, and explains why. **You can get guidance every step of the way and start building whenever you’re ready.**

![The agent recommends Roles and Access to decide who can confirm a delivery date, then Notification Design to decide how to tell the client. A question card asks what the client should see while the square poster is pending.](docs/images/readme-core-guidance.en.gif)

### Yugoo helps you maintain internal consistency

Yugoo’s knowledge graph (KAG) connects design decisions across workflows, business rules, permissions, and screens, so you can see how a change affects other parts of the design. When automatic review is enabled in a supported app, Yugoo checks saved designs in the background. It flags potential gaps and inconsistencies and shows the supporting evidence. You decide what to change. [See how automatic review works](docs/wiki/concepts.en.md#how-automatic-review-works).

![A light KAG network view shows design relationships. In a sample automatic review, the project lead can send requests back but cannot confirm a poster delivery date. Yugoo suggests granting that permission.](docs/images/readme-core-review.en.gif)

### Yugoo helps you manage your design as a project

A Design Project keeps your design, references, and version history together, so you can pick up where you left off in a new chat or with another agent. Built-in Git tracks changes. You can ask your agent to compare versions and restore the parts you choose. You can revise the design during development without starting over, then ask your agent to update and test the affected code when you’re ready.

![DSH project switcher, a sample project directory in chat and the saved workflow with Chinese project data](docs/images/readme-core-project.en.gif)

**[Use case · Designing a client feedback tool with Yugoo](docs/wiki/collaboration.en.md)**

## Get Started

### Install Yugoo

Copy the installation prompt for your app into a conversation.

**DeepSeek Harness (DSH)**

```text
Use the native plugin manager in this DSH session to install and enable @yugoo-design/dsh-design-system-dsh, then verify that /yugoo works.
```

**[ChatGPT (Codex in the desktop app)](docs/wiki/install-and-start.en.md#chatgpt)**

```text
Install and enable Yugoo Design in this desktop Codex session. Reuse a matching installation if available.
For a new install, follow the instructions for the stable yugoo-design npm package.
Choose a new path under an existing folder in my home directory and a separate receipt directory.
Replace both placeholders with absolute paths and run
pnpm exec yugoo-design install --host codex-desktop --destination <new-path> --receipt-dir <receipts>
Then install the plugin from my personal catalog. Tell me if I need to take any steps in the app.
Check the loaded version and verify that $yugoo shows help or a project list.
```

- [More installation guides for Claude Code CLI, WorkBuddy, QwenWork, and other agent apps](docs/wiki/install-and-start.en.md)
- [App and version support](docs/wiki/hosts.en.md)

### Create a Design Project

Tell your agent what you want to design.

```text
I want to build an online store. Help me think it through with Yugoo.
```

Your agent can create a Design Project and automatically select and activate a Kit that suits your idea.

In DSH, you can also run these commands one at a time to create a project and activate the Web App Kit.

```text
/yugoo new <project-name>
/yugoo kit web_app
```

For Codex in the ChatGPT desktop app, use `$yugoo` in place of `/yugoo`.

For the online store, try “Map out how a customer places an order and pays for it.”

In **Business Flows**, select the payment step. Under **Failure and response**, describe what should happen if payment fails. Save your change, then ask in the same conversation, “What did I change, and what else does it affect?” Check whether your agent uses the rule you just saved.

### Reconstruct a design from an existing codebase

In DSH, replace the placeholder with the full path to your repository.

```text
/yugoo reconstruct <absolute-path-to-repo>
```

Yugoo creates a new Design Project and keeps the source repository read-only. Your agent reconstructs screens, workflows, and rules from the code, distinguishing what it verified from what it inferred and what remains unknown. You can narrow the scope to one feature.

## Make It Yours

Yugoo extends Agent Skills into Bundles with structured results, validation rules, and optional GUI panels. A Kit combines Bundles with a Mindset that supplies domain expertise. **Both the domain expertise and the interactive GUI panels are customizable.** In Design Studio, you can adapt the built-in Web App Kit or create, preview, and share your own Kits and Bundles.

Existing projects keep their own copy of the Kit. Ask your agent to compare it with the library and apply the changes you choose.

| What you customize | What you can do |
| --- | --- |
| **Kit** | Combine a Mindset with Bundles to give your agent domain-specific guidance and design tools. |
| **Mindset** | Define [what your agent should ask and consider](packages/skills-web-app/kits/web_app/mindset.md) and when to use or skip a method. |
| **Agent Skill** | Teach your agent how to perform a specific design task. |
| **Bundle** | Extend a Skill with structured design results, [validation rules](packages/skills-web-app/bundles/business_rules/validation.yaml), and an optional interactive GUI panel for viewing and editing saved results. |

### Add an interactive panel to a Skill

Use Yugoo’s [design-bundle-creator](.agents/skills/design-bundle-creator/SKILL.md) to turn a Skill you wrote or found in the community into an interactive **Bundle**. Your agent keeps the original method and defines the panel’s fields and layout in `panel.yaml`. Yugoo renders the panel with built-in components, so you can view, edit, and save the results.

[![Design Studio showing the Business Rules panel definition alongside a preview of the rule list and details](docs/images/readme-studio-bundle.en.png)](docs/images/readme-studio-bundle.en.png)

### Combine design Bundles into a Kit

Use Yugoo’s [design-kit-creator](.agents/skills/design-kit-creator/SKILL.md) to combine Bundles with a Mindset into a **Kit**. The Mindset guides your agent’s priorities and choice of design methods.

The screenshot below shows an earlier Web App Kit with a separate **Design Style** panel. In the current Kit, you adjust visual styles in **Page Design**.

[![Design Studio showing the Bundles included in the Web App Kit](docs/images/readme-studio.en.png)](docs/images/readme-studio.en.png)

## Documentation and development

[FAQ](https://yugoo.org/faq/) · [Changelog](CHANGELOG.en.md) · [Roadmap](ROADMAP.md) · [Release status](docs/wiki/preview-status.md)

- **Use Yugoo** · [Wiki](docs/wiki/README.en.md) · [Client feedback tutorial](docs/wiki/web-app-demo.en.md) · [Usage guide](docs/wiki/usage.en.md) · [DSH commands (中文)](docs/wiki/commands.md) · [Design handoff (中文)](docs/design-development-handoff.md)
- **Explore the design** · [Design philosophy](docs/product-vision.en.md) · [Core concepts](docs/wiki/concepts.en.md) · [Terminology (中文)](docs/wiki/terminology.md) · [Documentation overview (中文)](docs/README.md)
- **Develop** · [Development guide (中文)](docs/wiki/development.md) · [Architecture](docs/system-design-baseline.md) · [AGENTS.md](AGENTS.md)

## Contributing and feedback

**What happened after you changed one part of the design?** If your agent missed a related change, we’d like to see the example.

- **Report a problem.** Share your app and Yugoo versions, steps to reproduce, expected behavior, and actual results in [GitHub Issues](https://github.com/alibaba-damo-academy/yugoo-design/issues). For feature requests, tell us what you tried and where you got stuck. Remove personal and business data.
- **Make a first contribution.** Clarify an installation step you just tried or improve a tutorial example. [First contribution guide](CONTRIBUTING.md#your-first-contribution)
- **Share your expertise.** We welcome Kits, Bundles, host integrations, code, translations, and examples. [Contribution guide](CONTRIBUTING.md)

You can also [email the team](mailto:yangjianfeng.yjf@alibaba-inc.com). See the [feedback guide (中文)](docs/wiki/support.md). Report sensitive or security issues privately under the [security policy](SECURITY.md).

## License and attribution

The **YugooDesign Team** maintains this project. The project’s own code and documentation are licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Third-party components retain their own licenses and required notices. See [third-party notices](THIRD_PARTY_NOTICES.md).
