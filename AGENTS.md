# Contributor and coding-agent entry

Use this entry to select the guidance for the current task. Read the relevant
sections of [Contributor guidance](docs/contributor-guidance.md) before changing
files. Those sections contain the detailed requirements; links here are task
routes, not an assertion that the linked bodies have already entered context.

## What we are building

Yugoo Design helps people and their native Agent explore ideas, reconstruct
an existing system and revise the same design over time. Keep observed
behavior, Agent proposals, user decisions and open questions distinct.
People should be able to see the consequences of a change, correct it and
continue across conversations. Check that downstream work uses the revision.
Give people domain expertise and a suitable way to see, compare and revise
their work. Let Kit authors extend this to other domains. Web App is one Kit.

Start from the user's intended outcome and what must remain true. Use the
current design and prior decisions before asking again. Guide the next step
from a real gap and explain why it matters. People may change direction,
stop or hand off. Saving one field does not confirm unrelated content.
Assessments, knowledge links and reviews inform judgment. Avoid turning them
into prerequisites or imposing a fixed Bundle sequence.

## Keep one product across hosts

Web DSH, the DSH desktop client and Companion share product behavior.
DSH offers the most control over plugin behavior. Preserve the reported
host context and start the product investigation with DSH and shared code.
Compare the same action under equivalent roles, configuration and project
state against the agreed design. Verify the result on the affected host.
Share core capabilities, rules, results and feedback wherever supported.
Preserve agreed presentation differences. For a host limitation, record the
host version, missing capability, evidence, DSH behavior and user impact.
Keep unexplained differences open.
When fixing a shared behavior, follow the same action through each Host entry.
Move the common behavior to its shared owner and remove superseded Host
implementations. Check the result where users reported it and in DSH.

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

Maintain each decision in one place for its scope and version. Check that
conditions match before declaring a conflict. Preserve relevant observations,
stated intent, sources and discrepancies through handoffs. Reproducing a
behavior does not authorize it as a requirement. Keep existing decisions in
force until explicitly revised within their scope. Leave unresolved choices
open. Ask only when the next action needs a decision the user has yet to
make, and continue unaffected work.

Preserve the user's wording and saved edits. Let the native Host provide
sessions, tools and permissions. Leave contextual judgment to the Agent
within the user's scope. Kits and Bundles supply domain methods. Keep
project-specific rules in the project.
See [change propagation and reuse](docs/system-design-baseline.md#change-propagation-and-reuse).

## Analyze the root cause before changing the product

A failed scenario is an observation. Establish what the user or product
actually required, then locate the first divergence. For model-driven work,
compare the source and user decision with what the Agent actually received,
what it returned and what the system saved, displayed or used next. Use the
available evidence. Keep missing evidence and competing explanations explicit.

Separate a mistaken test expectation or project-specific choice from a Kit
method gap, model variability, a Host limitation or a shared product defect.
A single example can prove a broken contract. One disappointing model answer
alone cannot establish a platform defect or justify forcing a preferred answer.
Use a small counterexample or change one relevant condition when it helps
distinguish causes. Avoid rerunning a case just to get a preferred result.

Correct the cause at its owner. A finding may call for a better test, a project
correction or no product change. Before generalizing, name the behavior that
must hold across cases and check a different case where the choice should
remain open. Never turn a sample answer into a universal prompt, mandatory
sequence, validator, retry or approval. Record the evidence and unresolved
limits in the existing review, without adding a new gate.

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

Own the user action through its observable result. Reviewers should try to
disprove that result, following the actual entry and a relevant alternative
or failure path. Look for duplicate decisions, missing inputs, premature side
effects and checks that exercise a different action. Verify each claim at
its source. Saving a change, notifying a conversation and using the change
are distinct outcomes. Keep the smallest useful counterexample when a check
misses a defect. Judge optimizations across the task, including design quality,
real conflicts detected, corrections, calls, tokens and user wait time.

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
