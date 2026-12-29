# Changelog

[简体中文](CHANGELOG.md) · English

This log summarizes major features, noticeable experience changes, and installation or upgrade improvements in the Yugoo Design repository, organized by version. It omits small adjustments and internal refactoring. See the [Git commit history](https://github.com/alibaba-damo-academy/yugoo-design/commits/main/) for the full changes.

## 0.4.2

- Studio in Web DSH, the DSH desktop client and Companion now shares the same AI Chat controls. Hide the conversation for a full-width editor and reopen it with history and drafts intact. Text entered while sending is preserved. Pending requests no longer appear to have an unknown outcome.
- Editing an older Kit in Studio preserves its embedded Bundles. When a Bundle includes a Panel, the editor opens its preview alongside the source.
- The Companion Panel shows when the last Bundle run failed, was cancelled or made no progress. You can also open the project folder on supported hosts.

## 0.4.1

- ChatGPT Work on Mac can open the Yugoo Design Panel through the desktop plugin. Save & continue can resume the original conversation after its turn ends. Codex keeps its existing local delivery path.
- Automatic GRA review runs independently of conversation delivery. Eligible changes can trigger review even if a save notification fails.

## 0.4.0

- Upgrade `parse5` to `8.1.1` for HTML and Markdown processing to fix a [high-severity denial-of-service vulnerability (CVE-2026-133245)](https://github.com/advisories/GHSA-wp8c-jm64-5g84) that could cause the process to crash on certain inputs.
- Control automatic GRA reviews using unresolved suggestions and accepted work awaiting execution; coalesce consecutive saves and reuse reviews when design evidence, review scope and context remain unchanged.
- Reduce repeated review-status payloads and bound related-source and locator material while retaining the complete initial read and source verification.
- Correct the repair targets available to background review suggestions; when page validation lacks several required input files, list them together.
- Improve revision-scope validation, cross-page consistency and on-demand methods in Web App Kit 1.4, including Smart Questions, Research, Flows, Role Access and Whiteboard methods and hierarchy navigation.
- Adopt assistant-ui conversation presentation in Companion and improve Markdown, tool-call details and shared Panel navigation.
- Fix dark canvas and edge-label presentation, persistent detail titles and navigation alignment; retain dragged tab and sidebar reading order as project-local display preferences.
- Support optional Business Rules navigation groups while preserving rule data; fit restored whiteboard content on opening and retain subsequent manual zoom and pan.
- Organize Business Rules and Acceptance Criteria into parent and child records, with manual top-level and child creation; each rule or criterion remains independent without implicit inheritance.
- Keep the main conversation’s review notice stable when queued work starts to avoid invalidating cached context. Review guidance distinguishes starting files already supplied in full from related evidence that still needs checking.
- Keep the view switch in the same place in single-page preview and detail views, and show link editing on demand.
- New DSH suggestions appear in a strip. Hover or click to read details. Incoming suggestions preserve the current item, and the reader stays open while you work through a batch.
- Route Business Data relationships around nodes and labels. Validate proposed and saved Business Flows against the same BPMN model.
- Adapt child sessions, tool calls and project folder opening to DSH `0.3.0-rc.4`, retaining the older folder action.
- Resume the original conversation after Save and Continue. Fix an issue where a receipt for an earlier save could mark a newer draft as saved across windows.
- Preserve the source project's customized Kit and Bundles during migration. New projects use the saved library definitions.
- Load verified local models from read-only directories. Studio reuses parsed definitions within each installed Bundle preview request.

## 0.3.17

Fix AI authoring failing to start in Design Studio on DSH Desktop 0.2.2-rc.3.

## 0.3.16

- Fix Design Studio links in DSH Desktop so they open in the application window and return to the original conversation and Design Panel.
- Dismiss ordinary Companion notices after five seconds; keep error notices available until they are closed.

## 0.3.15

Correct background reviews' handling of deferred suggestions: unrelated design edits should not cause the same proposal to reappear. Revisit it only when the user explicitly reconsiders it or materially new relevant evidence changes its necessity, explaining that basis. Deferral does not mark the issue resolved or suppress different findings about the same object.

## 0.3.14

- Restore the original Design Project using the native conversation's current working directory in Companion, retaining its history and reading boundary. Moving or archiving a conversation does not create another project.
- Allow the same surviving Codex Desktop notification bridge to resume heartbeats after idle sleep and wake. Messages with an unknown prior outcome are not automatically resent.
- Allow the Desktop installer to update an installation source at the same version when a valid existing installation receipt is available. Activate the new source through the host's normal reload flow after installation.

## 0.3.13

Fix design subtasks failing to start or invoke tools in DSH Desktop 0.2.2-rc.3, restoring native execution for file Workers and background read-only reviews. Use the host's tool capabilities while preserving the existing Panel and save-and-continue interaction.

## [0.3.9](https://github.com/alibaba-damo-academy/yugoo-design/tree/4712577bca4d62e2dfc5e188680d812bb68b6381)

- Remove redundant fixed short timeouts in the installer, reducing premature interruptions during slow installations while retaining actual failure handling and explicit cancellation.
- When a capability is unavailable in Companion, only the operation that needs it is affected; the Panel remains available for browsing and repair. Report saving and sending to the original conversation as separate outcomes.
- Improve narrow Panels and light/dark themes: keep the header height stable by hiding the project name, ideation index and reassessment prompt as their respective complete information groups when space is insufficient, rather than wrapping onto extra lines. Use shared typography and semantic colors for the Scene shell, and standardize glyph and click-target sizes for ordinary icon actions. Keep language and theme settings in the sidebar in Companion's Panel-only mode.
- Browse read-only source and previews for mounted Bundles in Studio. Source views retain the original file content while previews use resolved content; an unavailable sample no longer hides source that has already been read.
- Derive a Kit's Bundle list from its actual mount configuration instead of requiring a duplicate list in the Mindset. Preserve domain-method prose when editing mounts. Existing projects retain their own definitions, which can be revised as needed through the host's file editing; plugin updates do not replace them automatically.

## [0.3.7](https://github.com/alibaba-damo-academy/yugoo-design/tree/1d44da63c1de6e49333a84f248cbd0dc38218819)

- Let background reviews and WorkBuddy continuations wait for actual completion or connection closure, and keep active Panels open without a fixed lifetime. Preserve accurate not-submitted or unknown outcomes when a connection is lost, avoiding duplicate delivery.
- Distinguish Studio draft saving from content validation, keeping unfinished changes saveable. Mount counts and selections reflect the actual source; independent imported snapshots no longer switch to same-name library content.

## [0.3.6](https://github.com/alibaba-damo-academy/yugoo-design/tree/4fcedfffc475c32aebe3fae05be8ec01b9d71c50)

- Simplify native Agent collaboration: remove duplicate method-read proof from child registration and the fixed deadline on the Codex notification channel, and allow authorized repair and independent work to continue after a failed operation.
- Connect Companion scenario generation to the existing prepare, write and publish lifecycle. Clarify that skipping an optional next-step choice defers that choice.
- Preserve native HTML form and dialog behavior in interactive previews, align Studio source and preview headers, and improve graph caption localization and status details.
- Keep Git reads and review settings available when a project's Kit is incomplete. Remove the extra 500-record save limit and fixed content-length and built-in-icon restrictions from visual style guidance.

## [0.3.5](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.3.5)

- Improve Companion read and save responsiveness by reusing unchanged project definitions and removing duplicate checks and plugin-imposed deadlines that could abandon slow reads and start repeated requests.
- Keep ordinary Studio source work available when component discovery fails, and messages without Panel save receipts independent of the saved-notification ledger. Unify file toolbars, theme colors and unsaved-file status.
- When an Agent updates the same design content during Panel editing, saving reports a conflict and retains the draft instead of overwriting the newer changes. Cancel loads the latest content for further editing.
- Fix resource-heavy Studio imports being rejected after their local identity is assigned, preserving complete resources through save, reopen and export.

## [0.3.3](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.3.3)

Fix Panel previews when opening a mounted Bundle from an installed Kit in Studio. Clarify relative paths in Design File tools to reduce directory confusion during Agent reads and edits.

## [0.3.2](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.3.2)

Improve failure reporting and retry for design execution. Agents can explicitly report failure through the existing finish tool, preserving working files and earlier publication records and returning the actual failure to the main conversation. Update DSH and Companion execution guidance and keep design execution records in older conversations readable.

## [0.3.1](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.3.1)

Fix Panel saving, content loading, and graph and flow-diagram readability.

- Keep current Panel content editable and saveable when an old publication's Git commit is missing, without treating an unverifiable historical record as a completed user-edit handoff.
- Use the selected Kit and Bundle for new projects when an upgrade retains the old content library, rather than substituting a historical snapshot.
- Preserve images and binary resources when previewing installed Kits instead of reading them as text.
- Translate system field captions in relationship views with the UI language while preserving user text and canvas position.
- Reserve space for multiline branch captions in flow diagrams and separate opposing return routes to reduce label and connector overlap. Preserve text-frame widths when moved labels are saved and reopened, avoiding repeated word splitting.

## [0.3.0](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.3.0)

This round focuses on consistent Design Panels, suggestions that are easier to act on, and clearer Web App Kit design and research.

- **Consistent Panel reading and editing.** Unify page headings, gray sections, white record cards, identifiers and inline editing. Make questions more compact, improve editing within permission tables, and standardize required markers and field help. Expose direct language and light/dark theme switches in DSH and Companion, connected to host preferences.
- **Better research and flow design.** AI can refine research directions into editable questions and scope. Retain the original search history for each research direction, align direction and final-report reading widths, and strengthen guidance for visual reports. Organize process nodes as child records of a flow, with access to node details from the diagram.
- **Clearer design suggestions.** Automatic review (GRA) uses concise, actionable advice to explain the proposed change and its evidence. Clarify the three review scopes—Current design, Related designs and Entire project—and shorten review output and repeated context while retaining Accept, Reject and Later decisions.
- **More readable relationships and clarity signals.** Reduce visual clutter in the knowledge graph (KAG), simplify tools and filters, and improve access to nodes, relationships and original evidence. Keep the Ideation index's individual U/S/T progress bars and explanations while removing the combined score.
- **Better generation and recovery feedback.** Correct subagent log placement and remove logs after completion, temporarily hide the previous PRD while it is being updated, and improve Studio error, cancellation and retry feedback, alongside bilingual empty states when no Kit is selected.
- **Dependency security.** Upgrade Undici and KaTeX to address process termination on malformed network responses, inherited formula-rendering settings and other dependency vulnerabilities. Update transitive dependencies and original license materials together.

Existing projects retain their complete Kit and Bundle definitions; updating the plugin does not replace them automatically. To adopt structures such as the revised flow nodes, update the relevant Bundle as needed and have the Agent supplement the design while preserving existing results.

## [0.2.11](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.2.11)

Simpler installation preparation and less repeated AI context.

- Ship prebuilt local CPU runtime dependencies, reducing source builds, extra CUDA downloads and manual build configuration. Support normal pnpm dependency links.
- Reduce repeated context and add review depth and frequency controls. Save GRA settings directly without starting an extra main-conversation turn just to save them.

This entry brings together the consecutive improvements from 0.2.9–0.2.11.

## [0.2.8](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.2.8)

Better Panels, relationship browsing and host installation.

- Improve shared headings, forms, groups and action feedback, English/Chinese labels and host-theme support. Simplify relationship browsing, filters and evidence details.
- Improve installation and path handling for QwenWork, WorkBuddy and DSH, plus Studio navigation and export feedback.
- Include layout, measurement and search dependencies with the Flow Bundle so a complete project copy can run its flow tools independently.

## [0.2.7](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.2.7)

Complete bilingual examples ready to explore.

- Add matching Chinese and English Web App Kit examples covering all 15 Panels, with flow diagrams, pages, PRDs and whiteboard artifacts.
- Fix intermittent empty mind maps after saved content is reopened or a record detail is closed.

## [0.2.0](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.2.0)

Turn Studio into an authoring workspace for customizing professional methods and Panels.

- Open Studio independently and use the host AI while editing a Kit or Bundle. Manual editing, file creation, diffs, save/revert and live Panel previews share the current content.
- Simplify content management: keep one current saved state in the local library and copy content to create independent items. Remove local version switching and publication steps. Each project owns its complete `design_kit`; library updates do not silently overwrite existing projects.
- Import Kits and Bundles separately from source ZIPs or Skill folders, preserving supporting files. Export ZIPs and move deleted content to the system trash.
- Improve KAG light/dark themes and node legibility, alongside shared Panel layout, scrolling and feedback.

## [0.1.2](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.1.2)

Clearer first installation and local semantic preparation.

- Provide short Chinese and English installation prompts and retain the selected exact version throughout installation.
- Add `yugoo-design prepare-embedding` to check model files, download them when requested and verify actual CPU inference. Distinguish plugin activation, model preparation and project semantic readiness; basic design remains available before models are ready.

## [0.1.0](https://github.com/alibaba-damo-academy/yugoo-design/tree/v0.1.0)

Unify the product package and establish a workspace for people and AI to develop, inspect and revise designs together.

- Unify client integration through the `yugoo-design` package and CLI, reusing the host's models, conversation and tools. DSH uses a native plugin with embedded Panels. Companion connects Codex CLI, Claude Code CLI, Qoder CLI, QwenWork and WorkBuddy. Codex Desktop on macOS arm64 has a separate native plugin entry point.
- Include the Web App Kit, combining professional methods and interactive Panels for questions, research, functions, flows, rules, data and pages, with prototypes, PRDs and development handoffs.
- Combine gap-driven collaboration, U/S/T clarity assessment, KAG knowledge connections and GRA review suggestions. Keep design results in independent project files and Git history so later conversations can continue the work.

Integration, platform scope and background capabilities differ by client; the integration list does not mean every feature has been verified on every client. Check the documentation for your installed version; see the current [host guide](docs/wiki/hosts.en.md) for entry points.
