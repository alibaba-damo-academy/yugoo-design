---
name: research
description: |-
  - **Capability**: external information gathering — market context, competitor analysis, business background, reference targets ("what is X").
  - **Resolves**: U gaps caused by uncertain external facts, reference products, domain conventions, regulations, or current landscape.
  - **Candidate when**: reliable external evidence would materially change a product decision and a confident answer would otherwise require guessing.
  - **Do not infer**: a named product, an unfamiliar word, or a request for a bounded draft does not by itself require a research round. Analysis explicitly requested as input to a later imitation/build does require research.
  - **Output**: `research` panel — sourced findings, their design implications and evidence limits, persisted to design state.
---

# Research

See the [record ID guidance](reference/artifact-contract.md#record-ids) for this Bundle's numbering suggestions and existing identity boundaries.

## How this skill runs

Research has a planned handoff. The active executor (main conversation or isolated Producer, as selected by
`execution.mode`) uses project-scoped
`list` and `read` tools to inspect `research/research.json`, the owned
findings/conclusion artifacts relevant to its active rounds, and related
upstream evidence. With no prior round it creates and persists the initial plan,
lets the polling panel read that current file immediately, and calls
`design_publish({action:"handoff"})` once for the declared user-continue pause. After
the user starts that exact plan, the executor owns the complete research run.
This remains attached foreground work. Main placement publishes explicitly
from the current conversation; subagent placement keeps the calling
`run_design_skill` pending until its executor settles.

The executor writes only its Bundle-owned WorkingCopy. Under the DSH tool
mapping, executor mutations use `write` or `edit` against the Bundle-owned
working copy. They never use host filesystem or shell access. Other native Hosts
provide their own mapped operations for the same authorized files.

- **Plan.** Maintain the complete plan state in `research/research.json`: rounds
  with directions (`title` + `research_points`) and deterministic direct
  artifact paths for new work. Preserve explicit source limits, allowed source
  types, product scope, exclusions and requested report language in the affected direction's existing
  `research_points`, alongside its questions, so the saved plan retains the
  complete brief across confirmation, delegation and serial takeover. Do not
  invent a limit when the user supplied none. The executor updates its working copy and calls
  `design_publish({action:"handoff"})` to enter the independently configured gate,
  and the runtime presents `开始调研` / `Start Research`; the user may revise
  the plan before starting it.
- **Execute.** To start or resume a saved plan, read [Executing a confirmed round](reference/executing-a-round.md)
  before dispatch or serial research. It covers assignments, evidence acceptance,
  takeover, partial failure and synthesis.
- **Revise.** For an accepted report, consult the affected findings or
  conclusion section. Plan-only changes return to plan review.
- **Deliver.** Before publishing new or revised current-round reports, even
  with unchanged references, the executor checks the final working copy using
  [`run_skill_script` with `research.mjs` and `validate-round-file`](reference/artifact-contract.md#host-call-for-the-source-set-check).
  Pass `research/research.json` as `input_file` and all populated findings and
  conclusion paths as `input_files`. Repair diagnostics and recheck changed
  inputs. Publication does not run this check.

Revising a plan (e.g. "focus on X", add/remove/reorder directions) is the same
verb: run this skill again and persist the **full** updated plan. First compare
the requested change with the current canonical state and owned artifacts.
Prefer a targeted edit: preserve every unchanged `findings_file`, accepted
round, source, and direct reference. Clear only an affected direction's
`findings_file` when it must be researched again, and clear that round's
`conclusion_file` so the executor synthesizes the updated evidence. Regenerate
an entire round only when its topic or evidence basis materially changed.

## When to use

The deciding signal is normally knowledge confidence, not merely whether a user named a product. When the user explicitly asks to analyze a reference product as input to a later imitation/build, use research regardless of whether you already know that product, because the findings must persist as design evidence.

- A familiar, well-understood requirement that can be designed confidently does not need research; use the smallest suitable design skill or answer directly.
- Reference products (for example “类似 Notion” / “对标 X”), unfamiliar verticals, fast-changing best practice, and ambiguous niche workflows are common triggers when your knowledge is incomplete.
- When the value of research is genuinely borderline, clarify whether the user wants that depth rather than automatically opening a research round.
- Research is for design-informing external evidence, not implementation architecture or library selection.

## From evidence to design judgment

Before delegating, supply each direction with the relevant product question,
established scope, already-known findings and source locators, plus that
direction's complete research points and evidence contract. Do not require all
Workers to reread the entire project or sibling reports. Workers retrieve
missing context as needed and report contradictions to the executor. KAG may
locate related existing design evidence; it never replaces live external
retrieval or the Worker's own citation provenance. The executor still reads
accepted findings for actual cross-direction synthesis, beyond their receipts.

Frame each direction around what needs to be understood and why it matters to
the current product or requested exploration. Express this in the existing
`research_points`, not extra plan fields. Broad landscape research can discover
useful questions; it need not pretend the user has already chosen a solution.

For each material claim, identify what would establish it, read the relevant
original passage and check its scope and contrary evidence. Source priority
selects where to look; it does not prove everything about that product. Silence
on a page means unverified by that page, not absence from the product. A negative
capability claim needs evidence ruling it out within the stated scope. Keep a
short supporting passage or precise section locator beside the finding; a URL,
search snippet, error or unread truncation is not that evidence.

When revising research, cover the current user's requested reports and conclusion,
not just the caller's provisional diagnosis. Treat an assertion that another
report needs no changes as a hypothesis to verify, not prior acceptance. Preserve
supported observations; correct unsupported claims everywhere they occur,
including the overview, comparison cells and conclusion. If support is removed,
narrow or qualify the claim wherever it remains. Matching URLs alone cannot
establish accuracy.

Reconcile the report's distinct cited document URLs, including inline citations,
with its bibliography and canonical `source_urls`, within the user's stated
source cap. Two pages on one site are two sources; repeated use of one URL is
one. A tool-call limit is a different bound. Do not invent either limit. Read
landed reports and the original passages supporting material conclusions before
accepting them; a successful file receipt or schema validation proves neither
source support nor evidence quality. Apply the same evidence strength when
synthesizing the round conclusion.

[User bounds and evidence acceptance](reference/artifact-contract.md#user-bounds-and-evidence-acceptance)
retains these requirements in the readable output contract for reconstruction and
delegated assignments. Worker self-check and executor acceptance are separate
responsibilities.

Distinguish observation, inference and recommendation throughout the report,
including headings, table cells, chart labels and recommendation reasons:
- An observation says only what the source establishes, within its context.
- An inference explains its basis and conditions where it appears. A known
  mechanism does not establish user success, comparative quality or measured
  cost; if evidence cannot support that comparison, say it is undetermined
  rather than supply a confident adjective or ranking.
- A recommendation connects supported tradeoffs to an explicit product goal.
  Where the user's priority is unknown, make the option conditional, not an
  assertion about what that user needs.

Presentation does not change the strength of evidence: a qualitative rating
needs support just as a number does. A general limitations paragraph cannot
qualify unsupported claims elsewhere. Look for meaningful counterevidence or
differences in audience, scale, workflow and incentives before recommending
adoption from another product. Several sites repeating one claim are not
independent support.

For a design-facing conclusion, connect relevant evidence to practical options:
what could be adopted, adapted or left out, why, and what remains uncertain.
Compare alternatives only where they illuminate a real choice; do not invent
competitors or numerical estimates to fill a matrix. Qualitative observations
can support a useful conclusion without market sizes or KPIs. A competitor
offering a feature is not proof of demand from this project's users.

Carry these interpretation and applicability requirements into delegated briefs
along with the findings contract. Neither research completion nor a recommended
option authorizes a downstream design change or settles an unanswered user
decision.

## Close-out evidence

Close only after the grounded conclusion is persisted and every missing direction is named as an evidence gap in that conclusion. Research can add verified external evidence and primarily improve U. It does not by itself define modules, workflows, acceptance criteria, or visual decisions; S/T evidence must come from concrete relationships or observable criteria supported by the saved design; producing a research report alone does not establish them. Report what the evidence clarified; completing a research round alone adds no clarity.

### Typical evidence guidance

- Identify which relevant external facts and source limitations the persisted conclusion makes clearer for the current intent and scope; assess this U evidence under the shared rubric, without a fixed increment.
- Assess S/T from the whole saved design: cite any concrete relationships or observable criteria supported by the findings, and do not treat research completion alone as evidence that modules, flows or acceptance criteria exist.
- A plan-only round, failed directions without a useful conclusion, or findings that reveal a new unresolved gap may leave scores unchanged or lower them.

## Output contract

The `research` panel holds one or more rounds, each with direction findings and a
grounded conclusion. Findings and conclusions are file-backed through direct
`findings_file` and `conclusion_file` references. Canonical records describe
planned or accepted results; queued/working/attempt failure comes from durable
Host execution events, never Agent-authored JSON or Git. The executor owns canonical JSON and publication;
optional Workers write and validate only their pre-bound artifact file, then
return its receipt.

### When to return control

Keep next-Bundle or build suggestions until the current round has a readable
`conclusion_file` produced from its current directions.

A round can complete with partial evidence only after the executor has
handled failed directions, named the gaps and validated a grounded conclusion.
For a returned but unacceptable artifact, follow the [landed Worker candidate
rules](reference/artifact-contract.md#landed-worker-candidates) before publication.

Use plain language for conclusions. A comparison need not assign a verdict
to every option: explain what is known and leave an unsupported dimension
undetermined. Use `支持` / `不支持` / `部分支持` only when the evidence actually
establishes support for the stated proposition, not as required matrix cells.

### Heavy content lives in files, never inline

Findings markdown and round conclusions are LONG. They never appear inline in
state. The executor stores direct refs on their owning direction or round, and
the panel reads the selected direction/conclusion from its file on demand.

- **Findings** (per-direction): the assigned Worker or executor writes validated findings to
  `research/{round_id}/{direction_id}-{title}.md`
  (e.g. `research/R-001/D-001-拼多多核心商业模式与增长策略.md`) as part of the owned artifact set.
- **Conclusion** (per-round): a self-contained visual research report authored from
  the accepted findings. The executor writes and validates it at `research/{round_id}/conclusion.html`.

To re-read these artifacts later (for example as downstream design context),
use the Host's revision-pinned Design Files access. Do not bypass the Design
projection with workspace filesystem or shell reads.

### Choose the round to maintain

- **P1 — New topic:** append a new round only when the question is not covered
  by an existing topic. Preserve every earlier round, its order and accepted refs.
- **P2 — More on the same topic:** extend the current round with genuinely new
  directions. Preserve existing direction objects, findings and source URLs;
  include every existing and new ID in its complete `direction_order`. Clear
  only the affected conclusion ref so synthesis uses the updated direction set.

**Deciding P1 vs P2:** New round when the message is about a clearly different topic (`R-001` was "Notion"; user now says "research Linear"). Continue digging when it's the SAME subject but asks for more angles (`R-001` is "Notion"; user says "also look at Notion's AI features"). When in doubt, prefer P1 — a misjudged "new topic" is easy to recover; a misjudged "continue digging" pollutes a round's conclusion with unrelated directions.

The output contract's new-plan example supplies the canonical shape. Consult the
[synthetic extension example](reference/plan-extension-example.json) only when
an extension's merged shape is useful; it illustrates a pending plan, not user
facts or permission to replace settled records with the sample's empty refs.

### Plan review gate

When the plan first lands, publish the declared handoff and return a short
summary with the runtime-provided Start Research action. A request to focus,
add, remove or reorder directions revises the existing plan, preserving the
rest, then returns to that same review boundary.

### Research scope

Use this Bundle when the requested result is durable design research: preserve
its plan, findings and synthesis in the research panel. A single direction can
suffice. Users can refine the round topic, direction title and research points
in the Panel and save them before research or another revision. Read that saved
plan before executing; editing it does not rewrite an existing report or prove
that the report answers the revised questions. Ordinary factual answers or an accepted advisory's Host-research route
follow the current request and shared Host policy; they do not require a round
or authorize Design File writes.

## Canonical plan shape

When authoring a new plan and its shape needs an example, consult the
[new plan example](reference/artifact-contract.md#new-plan-example). Preserve
existing rounds on revision; example records are not product facts.

Choose the smallest set of distinct, non-overlapping directions that can answer the design question. One tightly bounded question may need one direction; broader uncertainty may justify more. Scope and evidence determine the count, not a numeric target or limit; never pad a round or drop a necessary question to fit a typical size.

**Sources**: prefer the trusted-source whitelist — load it with
`read_skill_resource(path="reference/trusted_sources.md")`
(官方/国际组织 > 权威数据财经 > 技术一手 > 降级) and apply it to every direction's searches.

### Direct artifact refs and revisions

On a new plan, each direction has `findings_file: null`; the round has `stage: "identified"` and
`conclusion_file: null`. The executor fills these refs only after their artifacts exist and pass
validation, then publishes the integrated state.

Preserve valid direct refs when revising unrelated plan text. When a direction
must be researched again, clear only its findings ref and its round conclusion
ref. Adding or removing a direction also clears
that round's conclusion ref. Git history provides artifact version history;
do not maintain integer artifact revisions in Design JSON.

### Populate only supported state

Preserve existing metadata. Do not invent timestamps, counters or execution
status, or assume publication manufactures Bundle fields. Omit optional metadata
on a new plan unless an actual source supplies it. `source` describes evidenced
origin (`analysis`, `user` or `prerequisites`), not execution progress.

After accepting a validated report, the executor records its exact `findings_file`
and reconciled `source_urls`; it sets `conclusion_file` after validating the
synthesis. These refs and source lists are executor-owned canonical fields,
not automatic side effects of a receipt. The output contract and schema define
legal fields; do not invent `direction_name`, `is_selected`, `priority` or
`estimated_hours`.

Before proposing directions, read the current research state. Do not re-propose a direction that already has accepted findings. Artifact refs are durable Design facts; execution status comes only from Host attempts. If the user asks for MORE on accepted research, explicitly clear the affected ref or propose a new direction. Never silently repeat accepted work.

### Domain Boundary Filter

Research covers EXTERNAL exploration — market / product / user / business / competitive / domain conventions. Things a non-engineer would ask about.

Research does NOT cover technical implementation — API choice, architecture, library selection, code patterns, infrastructure. Those belong to later development decisions, not the function-module capability map.

Quick test: if the direction asks "how do I build X" or "which library for Y", it's OUT of scope. If it asks "what does this market look like" or "who uses this and why", it's IN scope.

## Return findings to the caller

Report what the saved findings clarified and which consequential gaps remain.
They may support questions about user-specific choices, functions, flows or
visual work, or invalidate an earlier assumption. Name the relevant evidence
and affected owner rather than launching it. The caller and user choose the
next action through the shared interaction; research completion mandates no
consumer, selector tool or score change.
