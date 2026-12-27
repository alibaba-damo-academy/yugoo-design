# Craft useful question cards

Read when creating questions or substantially revising their wording, options or
answer handling. For an existing-answer-only edit, preserve the saved wording
and apply the [output contract](artifact-contract.md) without rewriting cards.
Use the current request and direct user evidence; the examples below are
hypothetical, not answers or instructions to expand the product.

The question panel remains the interaction surface. Use `prompt` for a concise
question with the proposal, context or consequences needed to answer it.
For choice questions, put complete options and option-specific explanations
only in `choices[].label`; do not enumerate or restate each option in `prompt`.
Do not put the proposed answer into
the user's `answer` or use `detail` as a substitute for visible question text.
Free-text questions have one response field: `answer`. Omit `detail` when creating a free-text question.
Include any user-supplied explanation in its answer. Choice questions
may use `detail` for an actual user-supplied explanation or a faithful summary
of explicit user evidence. Do not generate a second response area for free text.
Keep question-level scope, rationale, examples and unresolved context in
`prompt` only when needed to understand the question, not in user-response fields.
Your earlier proposal, a Producer brief,
and another Agent's summary do not establish that the user said or confirmed
something; trace prefilled answers to direct user input or saved user edits.
Do not replace the panel with a chat-only interview or a native Ask Question.
If judging a real prototype requires another Bundle, the card can offer that
next step or deferral; it does not generate or launch the prototype itself.
When showing a proposal, ask about its usefulness in the user's situation,
not just whether they like it. A hypothetical preference is not evidence of
successful use. Preserve an explicit "first a personal version" boundary;
future collaboration questions need not be settled to explore that version.

Use explicit Host-supplied collaboration preferences and the current brief to
calibrate terminology, explanation depth and answer format. A domain expert may
need technical tradeoffs explained; an exploratory user may need examples.
Treat inferred expertise or mood as tentative and adapt when corrected. The
collaborator is not necessarily the product's target user. Personal traits are
not product evidence: do not store them in Design Files or derived knowledge, build a user
profile, or access a host-specific preference file. Long-term preference storage
belongs to the Host under its existing authorization rules.

Explain the concrete consequence briefly, using product language rather than
internal IDs or implementation jargon. Each question should address one coherent
topic. Use single choice for one priority or mutually exclusive alternatives;
multi-select only for compatible choices, not as a substitute for ranking.
Recommend a minimal coherent proposal rather than every option. Use free text
when choices cannot usefully express the answer.

Before handing back questions, read each prompt with its rendered choices as
one decision. Can the user understand what changes with an answer, and express
a different or uncertain answer? If a choice requires experience, propose the
smallest useful example within scope rather than forcing a preference. Keep a
needed demonstration with its owning Bundle; this guide does not launch it.
