# Flow authoring examples

These synthetic cases illustrate the file contract. Choose roles, limits, triggers and recovery from the current product evidence.

## New plan

```json
{
  "topic": "采购审批流程",
  "roles": [{"id": "Buyer", "name": "采购员"}, {"id": "Manager", "name": "审批主管"}, {"id": "System", "name": "系统"}],
  "processes": {
    "P-001": {"process_id": "P-001", "title": "采购审批", "description": "采购员提交采购申请，审批主管决定是否批准。",
              "tier": "business", "process_type": "approval",
              "stakeholders": ["采购员", "审批主管", "系统"],
              "system_responsibilities": ["保存申请并驱动审批状态", "到期未处理时提醒审批主管"],
              "key_features": ["采购审批"], "trigger_hints": [{"kind":"timer","trigger":"审批到期仍未处理","expected_outcome":"系统提醒审批主管"}],
              "business_rules": ["审批通过后申请进入待采购状态"],
              "exception_handling": [{"scenario": "审批超时", "handling": "系统提醒审批主管"}],
              "bpmn_file": null}
  },
  "process_order": ["P-001"]
}
```

## Accepted diagram and step details

```json
{
  "topic": "审批流程设计",
  "epoch": 0,
  "roles": [{"id": "Employee", "name": "员工"}, {"id": "Manager", "name": "直属领导"}, {"id": "Senior", "name": "上级领导"}, {"id": "Backup", "name": "备份审批人"}, {"id": "System", "name": "系统"}],
  "processes": {
    "P-001": {
      "process_id": "P-001",
      "title": "请假审批",
      "description": "员工提交请假申请，直属领导审批，超过3天的申请加签上级。",
      "tier": "core",
      "process_type": "approval",
      "stakeholders": ["员工", "直属领导", "上级领导", "备份审批人", "系统"],
      "system_responsibilities": ["保存请假申请并驱动审批状态", "提醒未处理的直属领导", "按规则转交备份审批人", "发送审批与撤回结果"],
      "trigger_hints": [
        {"kind": "timer", "trigger": "直属领导24小时未处理", "expected_outcome": "系统提醒直属领导"}
      ],
      "key_features": ["分级审批", "时长门槛", "驳回可修改重提"],
      "business_rules": [
        "请假天数≤3天时，直属领导审批即可通过",
        "请假天数>3天时，需要加签上级领导",
        "驳回后员工可在24小时内修改重新提交"
      ],
      "exception_handling": [
        {"scenario": "审批人休假", "handling": "系统自动转交给备份审批人"},
        {"scenario": "员工撤回申请", "handling": "流程终止，通知所有已审批节点"}
      ],
      "deleted": false,
      "bpmn_file": "flow_design/P-001.bpmn"
    }
  },
  "process_order": ["P-001"],
  "nodes": {
    "N-001": {
      "process_ref": "P-001",
      "bpmn_element_ref": "UserTask_P-001_2",
      "activity": "直属领导核对已提交申请，记录审批决定及说明。",
      "entry_condition": "申请已提交。",
      "exit_condition": "决定与说明已保存，进入图中对应分支。",
      "remarks": "此处仅为合成格式示例，实际行为以当前产品证据为准。"
    }
  },
  "node_order": ["N-001"]
}
```

The completed-state example above includes a settled artifact reference. A new
plan must instead use `bpmn_file: null` until the Producer has accepted the validated BPMN
in its invocation-local workspace. Do not place XML in state. The Producer's
validated publication atomically persists both.

The supplement above assumes the diagram contains that exact task; use actual
landed IDs, not example IDs. Optional strings are `activity`, `entry_condition`,
`exit_condition`, `failure_response` and `remarks`; see the [step contract](artifact-contract.md#step-supplements) for meanings and old-file compatibility. `node_order` controls reading,
not execution. Do not add independent editable names, roles or branch targets.

## Diagnosing common mistakes

**Element id collision**

```xml
❌ <bpmn:task id="Task_1" name="填写请假单"/>           <!-- not prefixed -->
   <bpmn:task id="Task_2" name="部门经理审批"/>

✅ <bpmn:task id="Task_P-001_1" name="填写请假单"/>     <!-- prefixed with process id -->
   <bpmn:task id="Task_P-001_2" name="部门经理审批"/>
```

**Emitting layout / DI elements in the structure candidate** (for new diagrams — the active author runs the Bundle layout script)

```xml
❌ <bpmn:definitions ...>
     <bpmn:process id="Process_P-001">...</bpmn:process>
     <bpmndi:BPMNDiagram id="BPMNDiagram_P-001"> ... </bpmndi:BPMNDiagram>
   </bpmn:definitions>

✅ <bpmn:definitions ...>
     <bpmn:process id="Process_P-001">...</bpmn:process>
     <!-- new candidate only — scripts/layout.mjs produces the final file's DI -->
   </bpmn:definitions>
```

**Fabricated stakeholder**

```
❌ stakeholders: ["员工", "人力资源专员", "财务主管", "CEO"]   # user never mentioned HR/finance/CEO
✅ stakeholders: ["员工", "直属领导", "上级领导"]              # grounded in the request
```

**Vague business rule**

```
❌ business_rules: ["按照公司制度审批", "流程按要求走"]
✅ business_rules:
     - "请假天数 ≤ 3 天时直属领导审批即可"
     - "请假天数 > 3 天时需加签上级领导"
     - "驳回后 24 小时内员工可修改重新提交"
```

## Descriptor details

When authoring or materially revising process rules or exception descriptors,
use the following formats and examples. Examples apply only when the policy is
established in this product; reconstruction preserves observed behavior.

### Business Rules Format

`business_rules` is a list of short, declarative strings. Each rule captures ONE constraint that governs the process behavior. Name the condition and its observable consequence. Keep the wording brief while retaining thresholds, exceptions and who receives the outcome.

Good:
- `请假天数>3天时需要加签上级领导`
- `采购金额 ≤ 5000 元走快速审批`
- `只有部门经理可以发起预算调整`

Not good (too vague / too procedural):
- `按照公司规定执行`
- `先提交，后审批`

### Exception Handling Format

`exception_handling` is a list of `{scenario, handling}` objects. Each pair describes one exception path and its resolution. Keep each field to one short sentence.

Shape examples, valid only when these policies are established in the current product:
```json
[
  {"scenario": "审批人休假", "handling": "系统自动转交给备份审批人"},
  {"scenario": "员工撤回申请", "handling": "流程终止，通知所有已审批节点"},
  {"scenario": "系统超时24小时无响应", "handling": "自动升级到部门经理处理"}
]
```

Consider actor unavailability, cancellation, timeout, and dependency failure as
applicability checks, not required branches. Include only exceptions and
responses supported by the current request or design evidence. An unknown
response remains a decision gap; do not invent a deadline, fallback actor or
escalation policy to complete the diagram. `exception_handling: []` is valid
when no exception is established.
