# Designing a client feedback tool with Yugoo

[Back to the README](../../README.md) · [简体中文](collaboration.md)

**“Could you just rearrange the homepage?” If that puts Friday’s delivery at risk, can the designer say yes?**

These screenshots show how we used the **Web App Kit** in DeepSeek Harness to design a client feedback tool for a six-person studio. The English and Chinese examples use separate projects with fictional data. The interface varies by [host and version](preview-status.md).

[Copy and migrate the sample project (中文)](../../examples/design-team-delivery/README.md) · [Follow the tutorial](web-app-demo.en.md) · [Try your own idea](../../README.md#get-started) · [Customize a Kit](../../README.md#make-it-yours)

## 1. Who can promise a delivery date?

In the **Smart Questions** panel, the studio records who does what. Designers discuss requests and document them. **The project lead confirms any extra work or change that affects a promised delivery date.**

After saving, expand the **U/S/T assessment** to see how the agent assessed the design. Is the context clear? Do the parts fit together? How would you test the result?

Your agent might suggest drawing the workflow next. That makes it easier to see where the designer needs to bring in the lead.

![Read saved Smart Questions beside the conversation, with U/S/T available in the shared header](../images/readme-questions.en.png)

## 2. Which changes can the designer handle directly?

Follow the designer’s lane in the **business process panel**. Should every layout change wait for approval?

Follow both branches. **Designers can handle changes that stay within scope and keep the delivery date intact.** The same change needs the project lead’s approval if it puts the deadline at risk.

![View the complete feedback-process swimlanes, then zoom into scope judgment, direct handling and lead confirmation](../images/readme-flow.en.gif)

## 3. Did the rule capture what the team agreed?

A **Grounding review** found a gap in the sample project. The [saved answers (中文)](../../examples/design-team-delivery/design_files/smart_questions/smart_questions.json) mentioned the deadline. The original rule checked only for new pages or features.

The user accepted the suggestion and asked the agent to revise [two business rules (中文)](../../examples/design-team-delivery/design_files/business_rules/business_rules.json). Here’s how they apply to the homepage request.

| Request and impact | Who handles it |
| --- | --- |
| An agreed layout change that still ships on Friday | The designer can proceed (BR-001) |
| The same change, but delivery slips to next week | The lead confirms a new date (BR-002) |
| A new page as well as the layout change | The lead confirms scope and timing (BR-002) |

**The work stayed the same in the first two cases. The deadline changed who could say yes.** Trace all three paths in the diagram to check that the workflow matches the team’s decision.

You can accept, reject, or defer a suggestion. To check its sources, open **Relationships (KAG)** at the bottom of the workspace, select a workflow or screen, and follow its links back to the design.

![Read an actual pending advisory beside the role permissions, with Accept, Reject and Later actions](../images/readme-advisories.en.png)

![Inspect the project lead’s connected records, relationship types and original source fields in KAG](../images/readme-relationships.en.png)

## 4. Carry the decision into the interface and implementation

**What does the lead need to make a decision?** Keep sources in the research report, compare visual directions, then open the page map. Where can the lead see the agreement, the request, and the impact on delivery together?

![Switch between the research report, visual-style preview and page map in the same English project](../images/readme-exploration.en.gif)

**Try the flow.** In the prototype, open a request from the feedback list. Can the lead find the information needed to respond? You can also try a last-minute page request in [Scene experience (中文)](../images/readme-scene.png). The simulation leaves design files unchanged. Choose “在主对话讨论当前内容” to discuss a problem in the main chat.

![Preview the request inbox in Page Design, with distinct request states and detail navigation](../images/readme-prototype.en.png)

**Prepare for development.** Ask your agent to draft a product requirements document (PRD) with sources and open questions. When you decide to start building, put a testable condition in the spec. For example, any change that affects delivery needs the lead’s approval.

![Read the assembled design by chapter in the PRD panel, with sources and unresolved questions](../images/readme-prd.en.png)

**Once you have a working app**, submit the same request twice. Change only the impact on delivery. Check that the app routes the delayed case to the lead.

If the app itself uses AI, use the **AI capabilities panel** to decide what it can summarize, which Skills and tools it needs, and which commitments people must make.

[Tutorial](web-app-demo.en.md) · [Usage guide](usage.en.md#view-and-update-ust) · [Interface overview](usage.en.md#7-interface-overview) · [Non-Web Kit examples (中文)](non-web-kit-demo.md) · [Development handoff (中文)](../design-development-handoff.md)
