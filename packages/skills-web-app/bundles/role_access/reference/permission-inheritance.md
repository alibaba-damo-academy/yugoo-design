# Reason about optional permission inheritance

Read only when the request or observed access behavior establishes inheritance,
or when revising an existing edge or an affected parent/local policy. Flat-role
work can remain flat without reading this method. Read the
[output contract](artifact-contract.md#optional-single-parent-inheritance) for
edge representation and its synthetic example; examples are not evidence of
a project's grants or authority.

Start with flat roles. Add `inheritances` only when the request or observed access
behavior establishes that one role receives another role's permission set. A job
title, seniority, flow lane, larger scope, or similar capability names do not prove
inheritance. An administrator needing a wider target range does not inherit a
member's narrower grant merely because the administrator looks more senior.

Use one edge from child `source` to parent `target`, with `kind="inherits"`.
Each child has at most one parent; a parent may have multiple children, and
chains may span multiple levels. Reject self-links, cycles, missing endpoints
and duplicate parent edges. Never add `roles.parent_ref` as a second authority.

Local policies remain attached through their original singular `role_ref`.
Show inherited policies read-only with the originating role, preserving the
original `effect`, target range and `applies_when`, `requirements`, and
`custom_requirement` at every level. Do not copy those policies to the child,
remove verification, rewrite “own records” as “all records”, or inherit the
parent's `assignment_rule`. Edit a sourced policy at its owning role only when
that change and its descendant impact are authorized.

Walk a concrete protected action for the child through the entire parent chain.
If local and ancestor decisions might overlap or contradict, explain the source
roles, conditions and unresolved decision in the handoff and ask when needed.
Do not infer that a local rule overrides a parent, that deny always wins, or that
identical natural-language capability text establishes the same authorization
scope. This Bundle designs inspectable access facts, not an enterprise ACL
evaluator. Do not claim the inheritance design is resolved while a consequential
allow/deny conflict remains unclear. Reconstruction preserves supported source
semantics and reports unsupported composition rather than inventing precedence.
