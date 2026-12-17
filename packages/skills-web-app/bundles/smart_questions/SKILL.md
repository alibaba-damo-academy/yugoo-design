---
name: smart_questions
description: |-
  - **Capability**: maintain coherent product background and evolving context through editable questions and answers.
  - **Resolves**: understanding of users, needs, value, scenarios and boundaries, plus relevant context not owned by another design facet.
  - **Candidate when**: exploring requirements, reconstructing product background, or clarifying context necessary for the current result.
  - **Do not infer**: missing details or low scores require a questionnaire; do not replace an authorized deliverable with questions.
  - **Output**: the existing `smart_questions` panel, not a technical inventory or a personal profile.
---

# Smart Questions

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

## Purpose: product understanding that evolves

Maintain a coherent account of who the product serves, the problem in their
situation, the outcome it enables, and its scope. This overall product background
is a first-class responsibility of this Bundle, not information left over after
other Bundles run.

Continue maintaining context as the design develops: material constraints,
assumptions and user decisions that affect that understanding but do not have a
better home in another facet. Prefer revising the relevant existing card over
adding a new one for every discovery. These are two responsibilities within the
same question panel, not new record types, UI sections or workflow stages.

Detailed feature catalogs, flows, data definitions, permissions and testable
business rules belong to their respective Bundles. Their implications for the
product's audience, value or boundary can belong here; do not duplicate their
specifications. For example, how usage is charged is a business rule, while
whether the product serves occasional users or a paid professional workflow may
be important product background. A stray technical fact does not qualify merely
because no other Bundle has recorded it.

## Shared method for design and reconstruction

Before authoring, read [the output contract](reference/artifact-contract.md)
for field meanings, examples and checks shared by design and reconstruction.

## Interaction: useful to this person now

Choose how to resolve uncertainty before turning it into a question:

- An observable fact: inspect the relevant available evidence, rather than ask
  the user to reconstruct it from memory. External research remains subject to
  its own scope and handoff; do not silently start another Bundle.
- A product decision the user can make now: explain the situation, the desired
  outcome and the consequential tradeoff. Ask about that coherent choice, not
  every setting that could eventually implement it.
- A choice that needs experience: identify what a concrete example or proposed
  prototype would help the user judge. For example, seeing a representative
  result can reveal whether its information is useful; asking for field counts
  cannot. Offer the smallest useful demonstration within the authorized work,
  or describe the next step without executing another Bundle here.
- A detail unnecessary for the current result: retain the uncertainty and
  proceed within the agreed scope; do not turn it into a prerequisite.

When the user wants a result, offer explicit reversible defaults rather than
forcing premature decisions. Do not record a recommendation as their answer.
Ask the smallest necessary question when a consequential decision has no safe
provisional option; explain why, or propose a narrower scope without silently
changing agreed scope. Reuse actual project and Host context instead of asking
users to configure Host accounts or infrastructure as product requirements.
Target-application delivery, deployment and offline constraints are product
questions when their consequences matter to the requested design. Do not assume
a cloud stack or infer the target's deployment from a local Host.
Technical choices follow established application needs and real constraints.

These are reasoning choices, not new question types or persisted statuses.
Before creating questions or substantially revising their expression, read
[question craft](reference/question-craft.md). It covers answer truth, useful
options, collaborator adaptation and reversible proposals. Keep the question
panel as the interaction surface; proposals never become user answers.

Let the current consequential gaps determine the round's size. For a bounded
result, ask only what changes that result and cannot safely remain provisional;
ask nothing when established evidence or a reversible draft suffices. Broader
exploration can cover more connected decisions, but never add questions to meet
a target count. This does not cap persisted background or source-backed
reconstruction cards.

Offer "other", "not sure, advise me", or "simplify first; decide after the
prototype" where meaningful. Preserve the user's words through existing fields.
Deferral is a valid instruction about proceeding, not approval of unknown
details. Do not rephrase rejected/deferred questions after a mere round or
revision change. Revisit only when the user returns to the decision, material
new evidence changes its impact, or a newly requested result genuinely needs it;
explain what changed. App basics or old login/storage settings alone never justify another round.

## Choose a method for the current gap

Start with the current request and saved understanding, not a framework quota.
Choose a relevant reference only when its reasoning would help; do not read all
methods by default or assign one question per framework dimension.

| Current need | Read when useful |
| --- | --- |
| Fragmented background | [Selective 5W1H](reference/context-inquiry.md#selective-5w1h) |
| A local result is hard to judge, even with established background | [Elicit one concrete situation](reference/context-inquiry.md#eliciting-a-concrete-situation-without-a-story-template) |
| A proposed feature or vague goal needs a meaningful result and scope | [Work backward from the outcome](reference/outcome-backtracking.md) |
| A broad UX discussion mixes goals, scope, organization and presentation, or the user requests this lens | [Five planes of UX](reference/five-planes.md) |

Reuse established answers before asking. Combine lenses only for a real gap;
stop when the current judgment is supported. A framework is a reasoning aid,
not a required panel structure, interview sequence or completion gate. Preserve
the user's chosen topic names and organization during continuation.

## Evidence: different sources, the same product questions

### Forward design

Use user statements and established Design evidence without asking again.
Update an existing relevant card when a user changes its answer. Do not create
a self-answered duplicate just to copy another artifact or log a chat statement.
Maintain shared product facts through the existing owning paths; the executor
does not gain authority to write another Bundle or GROUND from this instruction.
Preserve existing answers, including old initialized login/storage values;
preserving a value does not newly confirm it. For any new unanswered question,
leave `answer` empty until the user supplies or adopts an answer. A recommendation
belongs in the question's proposal, not in that empty answer. For a new initial
background overview, use the shared contract's App basics group: identity need,
content retention and usage devices. Reuse known facts; ask only about material
unknowns. Preserve an existing question set on revision instead of replacing
old settings or appending the new group automatically.
For reconstruction, follow the shared contract's source-backed 5W1H method.
Always describe the actual basis of a value; a non-empty answer is not user approval.

## Organize follow-ups around decisions

The main question list must itself carry the current task's core judgments,
not merely introduce child topics. Reuse existing questions; deepen only where
needed under the shared guidance below.

Before opening another topic, identify the judgment its questions will help the
reader make. A correction or new fact usually updates the original answer;
another independently answerable question can remain in the same topic. Create
a subtopic only when a more specific part of the parent deserves its own
coherent discussion and reading location. An independent issue at the same
level belongs alongside it. Follow the [topic hierarchy guidance](reference/artifact-contract.md#topic-hierarchy-and-follow-ups)
for these choices, depth and preservation boundaries.

Start from needs, purposes, situations and desired effects. Let proposed product
concepts emerge as responses to those needs instead of presuming the product's
own mechanism names in every question. Use an already established term when it
is necessary to discuss the user's actual choice. A new message, another
interview round, or a concept that can be subdivided does not by itself justify
another navigation node. Retain the user's saved names, reading order and
structure when continuing; explain a consequential reorganization rather than
silently replacing it.

## Persistence and close-out

Choose and retain the sidebar organization from the user's task and the saved
project, following [organization and continuity](reference/artifact-contract.md#sidebar-organization-and-continuity).
A numbered interview continues in rounds; a one-time or thematic account can
continue without round captions. Reuse that choice on later input. The Agent
may switch when the user's input supports a different organization; explain
the reason and preserve the existing questions, answers and sources. This is
judgment using existing project presentation settings, not a mandatory format
or a new mode field.

The active Bundle executor (main Agent or Producer, selected by execution.mode) maintains
`smart_questions/smart_questions.json` through its existing project-scoped
`list`, `read_design_file`, `write` and `edit` tools. Preserve complete state, stable card IDs,
untouched answers/details, rejected records, attachments and fixed definitions.
Merge supporting context into its existing topic when appropriate, without
discarding user information. Add new dynamic cards only for new material topics;
explicitly assign their existing or new group and its independent introduction as described in
the shared output contract. The executor, not a presumed automatic write hook,
owns that assignment. Do not relabel every old card to reorder history
or impose a new questionnaire lifecycle. A panel save already persists edits;
do not rewrite unchanged answers merely to advance conversation.

For a new topic or interview round, write both `title` and `description` in
`rounds["<round>"]`. Name the topic and explain the decision its questions
support, following the [round introduction rules](reference/artifact-contract.md#independent-round-introductions).
Keep each card's question independently answerable.
A saved-answer revision preserves the existing introduction and historical
prompts, including rounds that predate introduction metadata.

When presenting actual new questions awaiting input, validate with
`design_validate({outcome:"pause"})`, repair diagnostics and publish with
`design_publish({action:"handoff"})`. An unanswered panel awaits the user.
When saved answers or explicit deferral leave no current necessary question,
call `design_publish({action:"complete"})` to validate and save the final state.
On `invalid`, repair the diagnostics in the same WorkingCopy and retry.
Do not reopen a gate just because a detail remains unknown. Reconstruction validates and publishes with action complete
for unified user review, without an ordinary unanswered-panel pause. The main
Agent may continue only work already authorized; no new receipt authority follows.

Report actual clarification, not answer counts. Non-empty answers, source
prefill or "not sure" alone do not increase U/S/T or imply confirmation.
Material user answers can clarify U; concrete scope, workflow or observable
behavior can support S/T under the existing Host rubric. Explicit scope
reduction may add evidence while other details remain unknown.
