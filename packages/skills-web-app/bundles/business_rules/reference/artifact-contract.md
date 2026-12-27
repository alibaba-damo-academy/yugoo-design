# business_rules output contract

## Record IDs

For new business rules prefer `BR-001`, `BR-002`, and so on. Conditions and outcomes remain content of that same rule.

Existing IDs, including older formats, remain valid during ordinary edits and reconstruction. If the user explicitly requests business renumbering, revise actual record keys/IDs and current references/orders together through their existing owners; keep technical IDs and history unchanged. Names and titles remain readable content, separate from identity.

Shared by ordinary design and reconstruction. Canonical state is
`business_rules/business_rules.json`; the installed schema and validation remain
authoritative. This reference describes representation and semantic checks,
not permission to invent facts, choose new policy or trigger user review.
Examples and design recommendations below are not source evidence. In
reconstruction, preserve observed behavior and supported uncertainty; report
required facts that cannot be represented rather than fabricating a value.

One rule expresses one independently checkable decision. A condition identifies the relevant situation or inputs; empty means unconditional, not unknown. Notes clarify a boundary or example without hiding another outcome. Preserve evidenced thresholds and exceptions instead of designing replacements.

Check the condition/outcome pair against a counterexample permitted by its
source: an upper bound limits what may happen; it does not promise that any
attempt succeeds. Preserve quantifiers, inclusivity and failure conditions in
the outcome, not only the title. If the outcome needs an additional premise,
use an established premise or retain the weaker guarantee; do not invent one.
Keep a role's grant or record-ownership restriction in Role Access rather than
copying it into an independent rule. A lifecycle or eligibility constraint can
refer to that established permission without defining a second permission policy.

## State contract

Write `schema_version: 4`, `rules` keyed by stable rule ID, and `rule_order` containing every key exactly once. Every rule has `id`, `title`, optional `condition`, required `outcome`, optional `notes`, optional free-text `group`, and optional organization reference `parent`. Empty optional values are `""`. Map keys equal nested IDs.

`group` is a navigation label for what the rule governs, not a rule type, parent, dependency or priority. Preserve existing labels; missing or blank labels remain valid and appear under the shared ungrouped label. Group order follows first appearance in `rule_order`; grouping does not change rule identity or content. Choose labels from this product rather than copying a fixed taxonomy.

Do not add separate fields for acceptance status, other classification models, scope, parameters, structured examples, failure branches, assumptions, or references.

```json
{
  "schema_version": 4,
  "rules": {
    "large-order-approval": {
      "id": "large-order-approval",
      "title": "大额订单需要经理审批",
      "group": "订单审批",
      "condition": "订单含税总额超过 100,000 元",
      "outcome": "订单进入经理审批，审批通过后才能继续",
      "notes": "含税总额正好为 100,000 元时不触发本条规则。其他审批条件仍按各自规则判断。"
    }
  },
  "rule_order": ["large-order-approval"]
}
```

## Quality gates

Every rule expresses one independent decision, has a recognizable title and deterministic outcome, and includes a condition only when behavior depends on a situation, trigger, threshold, or input. Calculations identify inputs and formula/result. Notes clarify rather than add hidden branches. Similar rules do not overlap or contradict. IDs remain stable and the order is complete and duplicate-free.

## Organization hierarchy

The optional `parent` references another item in the same collection. It only organizes reading and editing: children retain their own fields, conditions and results; they do not inherit business meaning or satisfaction from a parent. Omitted or empty `parent` means top level. Keep existing IDs, groups, order, user content and sources when arranging items. Never infer parentage from a group label. New child items use the same manual draft/save/cancel path as top-level items; the initial classification follows the chosen creation context; classification and parent remain independently stored facts. Users can change the parent or clear it to return an existing item to the top level. Confirm the scope before deleting a parent with children: cancel, remove only the parent and promote direct children, or explicitly remove the subtree.
