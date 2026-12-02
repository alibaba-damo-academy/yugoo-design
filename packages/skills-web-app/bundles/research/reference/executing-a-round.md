# Executing a confirmed research round

Treat pending directions as independent unless one explicitly depends on
evidence produced by another. When the current independent dependency frontier
contains two or more directions and `design_delegate_frontier` is available, the
executor submits that complete ordered frontier in one call. The Host atomically
validates and claims every id/path before starting any Worker, applies its own
bounded concurrency, and returns every item in request order after all have
settled. Use `design_delegate` for one direction, or as the compatibility
fallback when the frontier tool is unavailable; sibling single calls are emitted
together without awaiting one before dispatching the next. The frontier, rather
than a fixed Worker count, determines the batch. Dependent directions run in a
later frontier, and the conclusion runs only after every direction has accepted
findings or a settled Host attempt. When delegation is unavailable, or when a
Worker fails, is cancelled, or was not started, the executor researches that
direction itself.

## Assign, verify and integrate directions

1. Reserve the dependent conclusion for the executor. Keep transient
   queued/working state and execution IDs out of Design JSON. The Host records
   executor and Worker attempts at their real lifecycle boundaries; the panel
   polls those events and their native session logs for status and rolling
   trace. For serial work, search with `web_search` (and `web_fetch` when
   available) as specified in the per-direction findings brief below.
2. Assemble each complete delegated `prompt` before calling the tool. Read the
   [output contract](artifact-contract.md). Copy its **User bounds and evidence
   acceptance** text preceding **Landed Worker candidates**, and **Findings
   Markdown** through the end of that section, into the assignment. These contain the evidence method and exact report outline;
   neither a remembered outline nor a resource path replaces that content.
   Keep conclusion-only instructions with the executor.

   > Question and research points: {current direction and relevant product context}.
   > Source/scope bounds and report language: {the user's complete constraint, or no supplied limit}.
   > Evidence method and output: {the two contract sections just read}.
   > No usable source passage: return the failure reason without writing a
   > findings file or diagnostic-only report. The report outline applies only to
   > evidence-backed results.
   > Owned findings file for evidence-backed results: {exact artifact_file}.

   Carry the method’s interpretation and applicability guidance into the relevant
   research points; this assignment does not replace those domain judgments.
   Each `design_delegate_frontier.items[]` entry or single `design_delegate`
   call uses `artifact_kind: "research_direction"`,
   `artifact_id` equal to the round-scoped stable ID
   `"{round_id}/{direction_id}"` (for example `"R-002/D-001"`), `artifact_file` equal to
   that direction's exact findings path, and the complete `prompt` assembled
   above. These explicit arguments are the runtime/panel binding; there is
   no parallel task declaration in `skill.yaml`.
   Give the frontier a new invocation-local `batch_id`. Reuse it only for
   identical ordered items.
   A frontier call is all-settled:
   review every `completed` candidate before integration, then take over each `failed`,
   `cancelled`, or `not_started` item serially. Do not ask the Host to retry it.
   The Worker writes and repairs only its exact pre-bound artifact path, then
   returns a receipt containing the path, digest, byte count, and attempt.
   Before updating `findings_file` or source URLs, apply the contract's
   evidence acceptance to the landed report: read it, verify material claims
   against original passages, and reconcile its complete source set. The
   receipt proves bytes, not evidence quality; do not rewrite the file merely
   to reproduce receipt-proven bytes. Serial work uses the same evidence
   method, acceptance and validation with the executor's normal write tools.
3. After all directions, read the working-copy findings and author the round's conclusion
   HTML, verify that every external citation occurs in the settled direction
   findings and uses a descriptive source title, then write
   `research/{round_id}/conclusion.html` and the matching `conclusion_file` in
   the same WorkingCopy. Run the read-only current-round file check described
   in [the output contract](artifact-contract.md#check-the-current-rounds-source-sets)
   against those exact files. Repair its source-set diagnostics and compare
   its distinct citation counts with the user's applicable bounds; the check
   does not verify source truth or pages opened. Call `design_validate({outcome:"complete"})`, repair
   every diagnostic in that same WorkingCopy, and then call
   `design_publish({action:"complete"})`.

The executor owns canonical JSON, integrates the receipts and preserves
settled directions. Workers use read-only evidence access to fill material
gaps in their briefs. Cancellation leaves unfinished work resumable.

Focus binds serial executor execution to an artifact; it is not authored
Design state or artifact-acceptance evidence.
Do not call it for a task passed to `design_delegate` or
`design_delegate_frontier`; delegated activity is observed automatically.
Before serial conclusion authoring, call
`design_focus_artifact` with `artifact_kind: "research_conclusion"`,
`artifact_id` equal to the stable round ID, and `artifact_file` equal to the
exact conclusion path. When taking over a failed direction, focus it with the
same kind, round-scoped ID, and file that would have been passed to
`design_delegate`.

- **Tool adaptation.** Use the search/fetch capabilities exposed by the current
Host; do not assume a particular tool configuration. Findings carry ordinary
Markdown links copied exactly from actual retrieval results. Distinguish retrieval failure from a Host-truncated result:
navigation-only excerpts may omit the article body. Recover the relevant
sections through available native tools or retained original results before
declaring the evidence unavailable; avoid repeatedly fetching the same whole page.
Findings use portable Markdown headings, lists, tables and links; do not use
HTML badges or CSS classes, which their view displays as text. Self-contained
HTML belongs only in the conclusion artifact.
When live evidence cannot be retrieved, leave the direction
unaccepted and keep the evidence gap open. Do not turn model knowledge or an
authentication-error report into findings, and never invent a URL.

## Partial evidence and recovery

If a direction has no accepted findings and no successful Worker receipt in the current execution, the round can still complete from its accepted evidence:
- Leave the direction without a findings ref; the Host attempt retains the failure diagnostic.
- Synthesize the round conclusion from directions that DID complete; name the
  missing direction gaps and write it to the WorkingCopy. The Panel derives the
  partial result from the conclusion plus missing findings; do not persist an
  execution-result stage.
- Do NOT silently retry the same direction endlessly in the same turn.
- Recovery options: continue with the partial conclusion, add a NEW direction in a later plan, or retry the unaccepted direction after clearing the round's `conclusion_file`.
- After a recovered direction completes, the same executor run synthesizes a new conclusion from the now-current findings.

A successful Worker receipt follows the
[landed-candidate boundary](artifact-contract.md#landed-worker-candidates).
If the report remains unacceptable after one evidence-supported fix, report this
execution as unfinished or failed without complete publication. Continue through
ordinary Owner repair or already-authorized restore in a later execution,
preserving settled work and receipt history.

## Per-direction findings brief

Each findings report covers one direction and can be read independently.
Keep sibling directions, round ordering and counts out of its text.

For each direction:

1. Cover every `research_points` bullet from more than one useful search angle.
   Stop when credible retrieved evidence supports a useful answer, or when the
   Host's configured tool/time/token budget is exhausted. The Host owns those
   runtime limits; the user's evidence/output bounds still apply to both Worker
   and serial execution. This Skill Body does not promise a fixed number of search or fetch
   calls. If important evidence remains missing at the configured boundary,
   leave the gap explicit instead of extending the run indefinitely.
2. Open the most authoritative hits with `web_fetch` when available — search
   snippets alone are incomplete; ground claims in pages you actually opened.
3. Write the findings in the [shared Markdown format](artifact-contract.md#findings-markdown)
   at the assigned path. A serial executor follows the same evidence depth,
   source bounds and verification as a Worker.

**Citations (Host-native Markdown links).** Copy exact URLs from successful
retrieval results into ordinary inline Markdown links, for example
`[Official source](https://example.com/report)`. Never mint an SRC token: the
Host has no run-scoped token resolver for this research execution. Tool
arguments and generated report text cannot self-prove a source. Check findings
links and image URLs against evidence actually retrieved for that direction,
using the shared contract's evidence acceptance before integration and
publication. A structural validation pass is not citation or factual verification.

If no usable source survives the bounded attempt, report the specific
retrieval failure without writing a findings file. The executor takes over
an unsuccessful Worker attempt and applies the partial-evidence rules above
if its own retrieval fails.

## Round conclusion (HTML report)

After all directions are settled, read the accepted findings and author ONE
complete, self-contained HTML document — a visual research synthesis grounded
in the findings; never invent numbers/sources. Organize it around the question
and available evidence, not a mandatory market-report template. The executor writes it
to the round's owned conclusion path and validates it. Keep the canonical round
stage as the durable `confirmed` decision phase; the Panel derives
`researching`, `completed`, or `partial` from Host attempts and the accepted
findings/conclusion references.

Use the report requirements in
[Conclusion HTML](artifact-contract.md#conclusion-html). Read
`reference/conclusion-template.html` with `read_skill_resource` when a new or
repaired reading shell is needed; reuse a valid saved shell or unchanged resource
already read in this run. Consult `reference/conclusion-example.html` only when
a worked example helps organize this evidence, never for research facts.
A local revision preserves the valid shell, unaffected evidence and source links;
it does not require rereading both resources or rebuilding the whole report.
Build the synthesis around the decision the research informs: state a bounded
answer, show the evidence relationship that makes it understandable, and explain
the applicable options and remaining unknowns. Choose comparable dimensions for
alternatives; show meaningful conditions, branches and return paths for a
mechanism rather than flattening it into a row of steps. A stack of findings,
identical cards or a table that merely repeats paragraphs is not synthesis.
Research completion leaves new product decisions with the user.
