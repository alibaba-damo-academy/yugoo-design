# Editing PRD sections

## Choose a useful amount of work per edit

For a new document written in sections, work in the seeded template shell. For each chapter,
inspect its declared owners and the referenced evidence it needs. Extract
product decisions, reconcile
terminology across chapters and keep each heading's actual sources distinct.

- Several adjacent, short chapters can fit one edit when their evidence is
  already in hand. For example, product definition and user scenarios may draw
  on the same confirmed answers. Write each under its own heading with its own
  sources. Preserve any intervening user prose.
- In a dense chapter, finish one function or a small group of related functions
  with their full requirements. For illustrated flows, pages or Whiteboards, finish the
  description and its adjacent empty visual-item pair together. When a single
  item is long, split it at a coherent behavior or exception. Keep each HTML
  insertion balanced and keep the outer visual region markers intact.
- Insert at the template's unique guidance comment. In multi-part chapters
  keep it until coverage is complete. Insert distributed items before the
  corresponding outer visual end marker. Remove inapplicable conditional
  chapters and remove fulfilled guidance once the expected items are present.
- Before adding an unsupported decision in forward assembly, persist its
  assumption under an unused provenance ID. Use that ID in the passage, heading
  and traceability chapter. Keep grounded content outside the rail.

## Trace a revision from the changed fact

Locate the affected passage by section ID, function ID, entity path or a
distinctive phrase. For a wording correction confined to a page description,
edit that prose in place. For a changed approval rule, check which functions,
flow branches, role restrictions or acceptance cases refer to the old rule.
Update those that express the changed decision. Check the decision index,
chapter sources and existing provenance IDs where they describe that decision.
Read other owners as evidence within the existing PRD authority.

Use the [file-mode text review](artifact-contract.md#review-existing-prd-text)
for headings, prose and marker boundaries in a PRD with embedded visuals, even
when figures share a line with prose. Edit only the affected exact text in the
original HTML. For a sentence corrected after successful finalization, leave
the figures in the file and run `validate-html-file` with the document path,
current state and exact sources, omitting `output_file`. If a Page prototype, rendering input
or visual directive changed, run `finalize-html-file` on the document. See the
[output contract](artifact-contract.md#file-mode-finalization).

## Resume from the saved document

Use the last known section or entity as the starting point. Check its actual
passage, closing boundary and next outstanding template guidance against current
owner records. If the previous edit's result was lost, verify whether its text
landed before retrying. When the location is unknown, find remaining template
guidance or title placeholders and compare existing function, process and page
coverage with the owners within the document's [requested scope](artifact-contract.md#requested-scope).
Keep each chapter's selected IDs when resuming. Continue at the first missing item in scope.

Keep completed prose, stylesheet, figures, the accepted HTML reference and
existing provenance IDs. An empty heading provenance list is valid for grounded
content. Reconcile an orphan assumption or missing rail using its existing ID
and actual passage. After truncation, reduce the next edit to the missing part.
Report a repeated truncation without landed progress as incomplete. The single
Producer's existing HTML and canonical JSON contain the recovery information.
