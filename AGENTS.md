# Contributor and coding-agent entry

Use this entry to select the guidance for the current task. Read the relevant
sections of [Contributor guidance](docs/contributor-guidance.md) before changing
files. Those sections contain the detailed requirements; links here are task
routes, not an assertion that the linked bodies have already entered context.

## Confirm UI changes with the user

User-facing UI and interaction changes require explicit confirmation before
implementation. A specific user request already authorizes that stated scope;
do not ask again or expand it. Preserve the confirmed interface and user input.
Debugging, testing or migration does not authorize an unrequested redesign.
Read the [full UI confirmation boundary](docs/contributor-guidance.md#confirm-ui-changes-with-the-user)
for UI work.

## Carry authorized work through to a result

When asked to fix or improve something, inspect the owner, make the authorized
change and verify the original path. Diagnosis and a plan are intermediate steps.
If blocked, name the missing input, continue independent work and ask only for
what is needed. Report the result and remaining gaps in plain language; keep
long logs and speculation in the existing task record.

## Start with the owning contract

Before cross-layer changes, read the relevant [architecture baseline](docs/system-design-baseline.md)
and owning package README. Core owns project/validation/execution semantics;
Panel owns shared presentation; skills own domain methods and declarations;
providers own trusted executable contributions; Companion/DSH own Host adapters;
Studio owns authoring. Reuse existing save, validation, publication and Host
adapters and canonical data rather than creating parallel authorities.

For Kit/Bundle work, read [the detailed authoring requirements](docs/contributor-guidance.md#start-with-the-owning-contract),
[Bundle contract](docs/bundle-contract.md), [DSL](docs/dsl-spec.md) and the relevant
creator skill under `.agents/skills/`. For Panel, Studio or A2UI/DSL presentation,
also read the [Panel UIUX standard](docs/panel-uiux-standard.md). Preserve domain
methods, user-owned facts and project definitions when reorganizing content.
Create and revise Bundle Panels in Studio's source editor and Panel Preview,
using the current Bundle and representative sample. Show that actual Studio
preview for UI review; do not substitute a separate mock page.

Treat the distributed Bundle as the unit of migration. Keep domain policies,
scripts and resources with their owner. Shared code implements reusable
capabilities without inferring intent from names or data shape. Verify the
[portability contract](docs/bundle-contract.md#bundle-portability) in another Kit.

## Apply Occam's razor

This is a local, single-user plugin inside a native Agent Host. Favor stability,
flexibility and ordinary repair. Reuse existing authorization and Host abilities.
Any permission gate, timeout, retry, fallback or similar defense needs a concrete
failure it prevents and an owner; remove redundant mechanisms and their retired
states/messages. Preserve atomic saves, user content, project-file isolation and
meaningful conflicts. When changing safeguards, prompts or repeated work,
use the [necessity and recovery guidance](docs/contributor-guidance.md#apply-occams-razor)
to trace one user action to its effects and fix the cause at its owner.

## Work safely and in parallel

Check `git status`; preserve other people's uncommitted work. Follow the agreed
round integration branch, shared-file ownership and isolated mutable test state.
Reuse dependencies and environments where appropriate. Native Hosts own models
and credentials. Do not change real profiles, authentication or installed plugins
without existing authorization. Read the [working and environment requirements](docs/contributor-guidance.md#work-safely-and-in-parallel)
before implementation, test setup, installation or cleanup.

## Verify the claimed result

Use declared Node/package-manager versions and existing scripts. Begin with
relevant checks and build dependencies when tests consume `lib`. Distinguish
compilation, actual UI, durable save/reopen, native consumption and installed
package verification. Record failures and unrun checks explicitly. Read the
[verification requirements](docs/contributor-guidance.md#verify-the-claimed-result)
and [development guide](docs/wiki/development.md) for the changed path.

### Required UI and UX walkthrough

For UI changes, operate and visually inspect the affected flow in a real browser,
using 9222 Chrome when available. Apply the [full walkthrough requirements](docs/contributor-guidance.md#required-ui-and-ux-walkthrough)
and the existing [UIUX loop](docs/testing/agentic-e2e.md#uiux-实际操作闭环).

### Required Agentic E2E check

Before every development handoff, apply the [full Agentic E2E requirements](docs/contributor-guidance.md#required-agentic-e2e-check)
and the maintained [playbook](docs/testing/agentic-e2e.md): all three new-task,
existing-example migration and Studio chains retain their existing coverage and
evidence-reuse rules. Actual registry clean installation, previous-stable upgrade
and at least one complete installed-environment chain remain required after each
release. Focused checks do not replace those acceptance claims.

## Reader-focused documentation

Write for the reader's task, preserve methods/examples/context, and use the
[detailed documentation guidance](docs/contributor-guidance.md#reader-focused-documentation)
when editing prose. Product copy follows the [terminology standard](docs/wiki/terminology.md).

## Delivery boundaries

Keep one maintained public source and complete corresponding Chinese/English
README content. Read the [delivery requirements](docs/contributor-guidance.md#delivery-boundaries)
and [contribution/release guidance](CONTRIBUTING.md) for delivery work. Public
source is a reviewed fixed-commit export under the existing [sync contract](docs/public-document-sync.md),
not a second development tree. Keep formal releases on `main` and unfinished
candidates on explicitly named feature branches. Commits, public synchronization, npm packaging and
publication are distinct. Official npm publication is GitHub Actions only from
reviewed public main and matching release tags; local build/test/pack is allowed.

## Maintainer context

For internal maintainer work, also read `docs/internal/agent-guidance.md` when it
is supplied in this checkout. It routes internal development and coordination to
their maintained sources. This optional internal file is excluded from public
exports; public contributions use the public guidance above without it.
