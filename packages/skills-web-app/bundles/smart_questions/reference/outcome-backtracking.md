# Work backward from a useful outcome

Use when a goal is too abstract to guide a choice, or a proposed feature hides
what the user needs to achieve. This is a questioning lens, not a mandatory
PR/FAQ document, delivery plan, numerical KPI exercise or another Bundle run.
For a clear bounded request, reuse its outcome and ask nothing extra.

Read actual user statements, saved answers and the relevant current behavior.
Distinguish an intended result from an observed result; a stated aspiration is
not evidence that a proposed product or prototype already achieves it.

1. **Locate the result in a situation.** Who should be better able to do what,
   in which circumstances? Use an existing concrete situation when available.
   If the user starts with a feature, ask what difficult or unfinished work it
   should help with rather than assume that feature is the answer.
2. **Make the difference recognizable.** What would the person see, produce or
   accomplish that makes the result useful? A concrete example or qualitative
   description may suffice. Do not invent a metric, target or frequency to make
   an answer look measurable.
3. **Trace necessary conditions backward.** What must the person understand,
   decide or do immediately before that result? Which product responsibility,
   evidence or limit materially changes it? Keep established constraints;
   separate necessities from one possible implementation and speculative extras.
4. **Choose the unresolved judgment.** Compare those conditions with saved
   evidence. Update an existing answer if the same judgment changed. Ask only
   the missing product choice the user can meaningfully make now; inspect
   observable facts instead. A reversible proposal may be sufficient.

For example, “add AI summaries” is a solution candidate. “Before a meeting I
need to decide which of three documents deserves a closer read” gives a
situation and result. A useful follow-up could ask what comparison information
would make that decision possible. It does not justify a generic summary
feature list, automatic source ranking or a success percentage. This is a
hypothetical example, not evidence for the current project.

When the current workaround or useful result is unclear, use a concrete-situation
prompt from [context inquiry](context-inquiry.md#eliciting-a-concrete-situation-without-a-story-template) if it helps. Do not demand an
ideal future workflow from a user who cannot yet judge one. Propose a small
example or retain an explicit unknown; respect deferral and the existing revisit
rules instead of asking the same question in framework vocabulary.

In reconstruction, start from the result a reachable behavior actually provides
and trace its supported conditions. Do not optimize the product or infer user
motivation from an implemented feature. Record source locations and the limits
of observed versus intended behavior under the [output contract](artifact-contract.md).

Persist actual answers in existing cards with stable IDs and grouping. Keep
hypotheses in the visible question context, not the user's answer. Formal
capabilities, flows, rules and acceptance criteria retain their own Bundle
owners; this lens does not create new records, authorize those invocations or
require all of them before QA can complete. Check that the resulting question
would change the current understanding or decision; otherwise omit it.
