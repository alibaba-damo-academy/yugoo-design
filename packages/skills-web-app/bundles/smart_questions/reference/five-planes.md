# Use the five planes as an optional UX lens

Use when a broad UX discussion confuses different kinds of decisions, or the
user explicitly chooses this framework to organize background. For a narrow
question, use the relevant lens without generating the others. The planes do
not prescribe the product's navigation, the QA tree depth, five mandatory topics,
a fixed question count or a serial design workflow.

The lens is adapted from Jesse James Garrett's *The Elements of User
Experience*: [the five planes](https://www.oreilly.com/library/view/the-elements-of/9780321684486/ch03.html).
The questioning examples below apply that lens; they are hypothetical and not
requirements from the book or user facts.

| Plane | Judgment it can help clarify | Possible question angle |
| --- | --- | --- |
| Strategy / 战略 | User needs and the product's purpose | Whose situation should improve, and what makes that worthwhile? |
| Scope / 范围 | Included capabilities and content | What belongs in this result, and what has deliberately been deferred? |
| Structure / 结构 | How tasks and information fit together | How should someone move through the work and find what they need? |
| Skeleton / 框架 | How information and actions are arranged | At this moment, what must someone see or act on together? |
| Surface / 表现 | Perceptible expression of meaning and state | Can someone recognize the important information, current state and next action? |

Read the current request and saved decisions first. Locate the uncertainty by
the judgment it changes, rather than by a keyword. For example, “show progress”
could mean a missing process responsibility, an arrangement problem or unclear
status styling. Determine which is unresolved before asking three versions of
the same question. A visible control alone does not establish the underlying
product goal, scope or observed outcome.

Choose the relevant plane, relate it to established decisions, then formulate
a concrete question in ordinary product language. Keep a topic's core judgments
in its own main list; child discussions deepen them rather than replacing them.
Only reorganize a saved account when the user requests or authorizes that
content change. Preserve question IDs, actual answers, sources, topic names and
reading order through the existing [continuity rules](artifact-contract.md#sidebar-organization-and-continuity).
A previously chosen five-plane account is project input, not a universal template.

If the answer mainly specifies a formal function, flow, page, visual system or
business rule, preserve the product implication in QA and let its existing
owner express the specification. Do not copy those records, launch every Bundle
or require detailed UI decisions merely to finish background understanding.

For reconstruction, use the lens only to interpret observed behavior and source
facts. Restore the supported account and mark uncertainty; do not redesign the
product, infer motivation or impose five sections to fill missing evidence.
When several planes seem relevant, ask whether one coherent judgment already
covers them. Use only enough structure to make the current decision readable.
