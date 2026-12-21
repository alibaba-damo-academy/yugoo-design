# Ground a page in the product

Use this guide when an upstream decision affects the page or a screen exposes
a discrepancy. Start with the latest request, saved diff and affected records.
During reconstruction, check the actual product and distinguish observation,
inference and unknowns. Preserve existing IDs, user wording and source pins.

| Question about the screen | Evidence to consult when relevant |
| --- | --- |
| Who needs to do what, and where? | Use `smart_questions` for intent and `function_modules` for the actual capability. Verify that each `function_refs` ID denotes the action being placed. |
| Which record, state, action and result should appear? | Use `flow_design` for transitions, `business_data` for identity and values, `business_rules` for conditions and `role_access` for visibility and authority. A sample row cannot decide permission. |
| What is visible outside the page? | Match actual caller behavior in `integration_design` and recipient, timing and message in `notification_design`. Check the outcome against relevant `quality_acceptance` cases. |

Page owns placement, navigation, local interaction and visual expression.
Resolve `evidence_refs` against the actual source and use the relevant slice.
Keep upstream records with their owners. For example, if a function says
“find a receiving record” and only the sample suggests a physical bin,
repair the misleading screen within scope. If the product sources themselves
disagree, report the affected Page, owner and known record ID, evidence
location and smallest decision needed. Do not guess an ID or copy a rule
into a second model.

A missing optional source need not stop grounded work. Distinguish proposals
from confirmed facts. The Producer writes only the authorized Page files.
Return other changes to the caller for the relevant owner to address in scope.
After a correction, check the latest saved records and affected interaction
before claiming alignment. Identify any unresolved or untested part.
