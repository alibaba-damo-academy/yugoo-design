# Persisted preview review

Review the exact working-copy preview and its generated `tokens.css`. Once set,
`config.preview_page.html_file` identifies that same file in the Panel. Judge the page itself (structure, tokens, states), not file
existence. Use the Agent's available browser or visual inspection capability at
desktop and mobile widths when present; `scripts/design-style.mjs` remains the
portable deterministic source check.

Check:

1. **Product specificity** — page name, roles, content, primary action, and
   states reveal this product rather than a generic dashboard.
2. **Hierarchy** — workspace identity, current object/view, work surface, and
   one interaction focal point have a clear reading order.
3. **Token fidelity** — `./tokens.css` is linked; color, type, radius, shadow,
   density, and width use `var(--ds-*)`; HTML declares no competing tokens.
4. **Layout** — no edge collisions, overlap, clipping, unreadable measure, or
   desktop chrome squeezed into mobile.
5. **Assets and states** — local image paths exist, alt text is meaningful,
   icons are complete safe local inline SVGs with one coherent grammar, reusing
   suitable bundled icons or adding matching SVGs rather than emoji; relevant
   focus/selected/error states are visible.

Exercise the focal control when available and check the visible outcome with
the relevant sample content. If only a screenshot is available, report the
visible state and leave unexercised actions explicit. Repair observed defects
in their owning HTML or canonical Style setting, regenerate projections for
changed settings and recheck the affected view and state. Do not
regenerate an image that already failed or loop on an intentional placeholder.

If visual inspection is unavailable, inspect the HTML source once for structure, token
link, asset paths, and responsive rules, then report that rendered visual review
was unavailable. If inspection finds a defect, repair the named preview in the
same Producer WorkingCopy and inspect again.
