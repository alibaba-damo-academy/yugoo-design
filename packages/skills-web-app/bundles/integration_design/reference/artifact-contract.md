# integration_design output contract

## Record IDs

For new integration records prefer `INT-001`, `INT-002`, and so on. Local connection fields and secret identifiers retain their existing configuration semantics.

Existing IDs, including older formats, remain valid during ordinary edits and reconstruction. If the user explicitly requests business renumbering, revise actual record keys/IDs and current references/orders together through their existing owners; keep technical IDs and history unchanged. Names and titles remain readable content, separate from identity.

Shared by ordinary design and reconstruction. Canonical state is
`integration_design/integration_design.json`; the installed schema and validation remain
authoritative. This reference describes representation and semantic checks,
not permission to invent facts, choose new policy or trigger user review.
Examples and design recommendations below are not source evidence. In
reconstruction, preserve observed behavior and supported uncertainty; report
required facts that cannot be represented rather than fabricating a value.

One record represents an independently useful external capability. Its consumer
may be a product service, scheduled job, browser, device or Agent. Capture the trigger, capability, and product outcome. Record the observed
access mechanism and recovery behavior when available.
Never copy credential values from source files into Design Files. An unavailable
address or authentication fact stays an explicit limit, not an invented connection.

Ordinary state validation allows incomplete connection records so unknown facts
can be saved and corrected. It still checks schema, IDs and order coherence.
Completion records the design within the current evidence and scope. Each
existing record needs a meaningful name, description and intended usage;
its URL may be absent or empty until evidenced. Preserve material technical
unknowns in the existing optional remarks and handoff. No selected or needed
external integration is a valid empty collection with an empty order. Do not
create a placeholder record or URL, retry unchanged validation indefinitely,
or equate a completed design task with an implemented or working connection.

### Describe the connection

Use the existing fields to describe each connection from established evidence:

- **Name (`title`)**: a short user-recognisable capability name, not a vendor-only label such as “WMS API”.
- **Description (`description`)**: one sentence stating what the connection does and the useful result it returns to the product.
- **URL (`url`)**: an evidenced service entry or documentation URL, when known. Omit it or leave it empty otherwise; explain material uncertainty in the existing optional remarks. Do not guess a host, path, protocol, or environment.
- **Credential requirements (`secrets`)**: only credential names and purposes the documented connection actually requires; an empty collection is valid.
- **Usage instructions (`prompt_content`)**: natural-language instructions describing the established consumer's usage of the connection. The stored key remains unchanged for existing records; it does not require an Agent prompt.

A useful Description follows this pattern:

```text
<action in the external system> and <result made available to the product>
```

Good: `向 WMS 创建发货任务，并返回任务编号和创建状态。`

Weak: `连接 WMS。`

### 5. Record credential requirements safely

Create a credential requirement row only when authentication evidence requires it. Design Files and session events are durable product-design records, not a secret store.

- Give each row a stable ID and preserve it across edits.
- `name` is the credential name established by documentation or the user, such as `WMS_API_KEY`.
- `description` explains what the credential authorises and what the actual application or integration must configure through its credential facility. Do not assume this is the design Host's credential service.
- Never request, accept, or persist a credential value in this Bundle. A value supplied in chat remains outside Design Files and must not be copied into state.
- Never invent a credential name from convention alone. If the documentation only says “authentication required”, leave the credential detail unresolved.
- Keep `secret_order` complete, unique, and aligned with the `secrets` mapping.

### Write useful usage instructions

`prompt_content` expresses usage for this panel's integration consumer, not a marketing description or API schema. When restoring a non-Agent integration, translate its existing caller, trigger, task and result into this field; do not introduce an Agent into the source product. It should answer the applicable parts of four questions:

1. **When** does the established consumer use this connection?
2. **What** business task should it complete?
3. **Which established business context** does it need conceptually?
4. **What useful result** should it return or preserve?

Example:

```text
订单审核通过后，使用 WMS 创建发货任务；提交当前订单、收货信息和商品明细，并返回发货任务编号和创建状态。
```

Do not place credential values, invented request/response fields, invented retry
policy, or broad product workflow prose in the usage instructions. Technical
field-level contracts remain in verified connection documentation or later
implementation. Preserve an established retry or recovery decision in the
existing remarks and keep the usage consistent with it.

### 7. Fill the panel's “备注”

The FE shows the optional `business_rules` field as **备注**. It may be absent or empty when no additional integration-specific note is needed; neither save nor completion requires filler text. When applicable, it records the product-side consequences that the connection must respect. Use short Markdown bullets and include only applicable decisions:

- the business trigger or timing;
- what product state or evidence changes after success;
- what remains unchanged and what the user sees after failure;
- duplicate prevention, retry, reconciliation, or manual recovery when materially important.

Keep the remarks concise. Do not repeat the description, usage instructions, address, credential requirements, or API fields. If an established general rule already exists in the `business_rules` Skill, keep that Skill authoritative and mention only the integration-specific consequence here. Do not discard a confirmed recovery or duplicate-prevention decision merely to shorten a complex connection.

Example:

```text
- 订单审核通过后执行
- 成功后保存发货任务编号，并将订单更新为等待出库
- 失败时保留订单当前状态并提示重试；同一订单不得重复创建发货任务
```

## State contract

Write `IntegrationDesignState` exactly. The Bundle schema and its validator are
authoritative. Keep `schema_version: 8` and the existing field keys, IDs and order
lists. Preserve the user's original terminology,
known addresses, credential requirements and product-side decisions during
edits. Do not add presentation fields, request/response schemas,
AI Quick Fill content or provider questionnaires.

```json
{
  "schema_version": 8,
  "integrations": {
    "create-shipment": {
      "id": "create-shipment",
      "title": "创建发货任务",
      "description": "向 WMS 创建发货任务，并返回任务编号和创建状态。",
      "url": "https://wms.example.com/shipments",
      "secrets": {
        "wms-api-key": {
          "id": "wms-api-key",
          "name": "WMS_API_KEY",
          "description": "用于创建和查询 WMS 发货任务"
        }
      },
      "secret_order": ["wms-api-key"],
      "prompt_content": "订单审核通过后，使用 WMS 创建发货任务；提交当前订单、收货信息和商品明细，并返回发货任务编号和创建状态。",
      "business_rules": "- 订单审核通过后执行\n- 成功后保存发货任务编号，并将订单更新为等待出库\n- 失败时保留订单当前状态并提示重试；同一订单不得重复创建发货任务"
    }
  },
  "integration_order": ["create-shipment"]
}
```

The mapping key and `id` must match. `integration_order` must contain every integration ID exactly once. Every secret mapping key must equal its `id`, and `secret_order` must contain every secret ID exactly once.

When no external connection is selected or needed, the valid scoped result is:

```json
{"schema_version": 8, "integrations": {}, "integration_order": []}
```

An established capability may instead retain its Name, Description and intended
usage while its URL is unknown. Keep those facts and stable IDs; do not delete
the record merely to make the empty-set case pass. Neither example proves a
connection is configured or available.

For a local capability with no service address or authentication requirement, an
ordinary product caller can use the same fields. This synthetic example is not a
user fact, a required integration or evidence of an executed connection:

```json
{
  "schema_version": 8,
  "integrations": {
    "read-device": {
      "id": "read-device",
      "title": "读取所选设备的测量值",
      "description": "桌面应用通过已选设备的本地 SDK 读取测量值。",
      "prompt_content": "用户选择设备并请求读取时，由桌面应用调用该 SDK，向用户显示本次读取结果。"
    }
  },
  "integration_order": ["read-device"]
}
```

## Design checks

Before returning, verify all of the following:

- Every record represents a product-relevant external capability with a clear boundary and outcome.
- Records are split by independently meaningful capability, not mechanically by system or endpoint.
- Every record has a meaningful name, description and intended usage for its actual consumer. A URL is supplied only when supported by evidence; an unknown URL stays absent or empty. “备注” is optional, not a completion prerequisite.
- Describe the access mechanism only when evidenced. Publishing records the design. Report implementation and connection status from separate evidence.
- Every credential requirement is evidenced, named, explained, stably identified, and ordered. Credential values never enter Design Files or session events.
- Usage instructions explain the connection's established trigger, task, consumer and useful result without inventing a new caller.
- Any provided “备注” explains applicable product-side trigger, success, failure, and recovery behavior without duplicating the usage or API syntax. Do not invent consequences merely to populate it.
- No request/response field editor, AI Quick Fill field, provider questionnaire, page design, role permission, or general business-rule catalog has been added.
- Every mapping and order array is exact, with no missing, duplicate, or dangling IDs.
- Unknown technical facts remain explicit deliverable gaps rather than plausible inventions.
