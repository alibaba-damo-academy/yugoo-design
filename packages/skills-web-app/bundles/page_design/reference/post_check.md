# Review the rendered page

Keep the user's Panel open. Navigate and exercise controls only in a
separate test tab or browser you can explicitly target. If only the selected
user page is available, use source checks and note what remains untested.
Distinguish a standalone file preview from the integrated Panel.

Use the saved Page HTML and current `page_design/tokens.css`. For the sample,
resolve `pages[sample_page_id].artifact_file`. Check the intended viewport
and a materially different width when supported, including desktop and
mobile where applicable. Reuse unaffected evidence for local edits.

- **Read the screen.** Can someone identify the task, object, state and
  next action? Check hierarchy, typography, spacing, scroll boundaries and
  sticky regions for clipping or overlap. Compare the visible result with
  the agreed tokens and brand assets. Check for competing styles, missing
  local images, unclear alt text and inconsistent inline SVG icons.
- **Try the action.** Follow the focal control to visible feedback on
  the right record. Check relevant focus, selection, error and reduced-motion
  states. Exercise planned jumps when their destinations exist. Use the
  [journey method](task-to-page-method.md#review-the-integrated-result)
  for cross-page work. For a full prototype, start from each entry in scope.

For reconstruction, compare with the original at observed widths and states.
Preserve its known defects. Testing the replica cannot establish unobserved
behavior of the original.

Repair the affected HTML or shared `config` in scope. Refresh changed
projections and recheck the affected state. Keep intentional placeholders
and avoid repeating failed image generation. Report any judgment that
depends on missing imagery, such as comparing room types from photos.

Distinguish observed results from untested actions. A screenshot shows only
its captured state. With source alone, inspect structure, token use, assets
and responsive rules and flag the missing rendered check.
