# Motion and feedback

Choose movement when it helps someone follow a change, understand progress
or experience the content itself. Routine state feedback may need only a
clear label, focus ring or selection cue. Follow the product's established
motion. In reconstruction, preserve observed behavior and identify unknowns.

## Timing and easing

Give feedback on input immediately. These ranges are starting points.
Adjust for travel distance, repetition and how soon the next action matters.

| Change | Example | Typical duration |
| --- | --- | --- |
| Press or toggle | A button responds | 100–150 ms |
| State | A menu opens | 200–300 ms |
| Layout | A drawer moves nearby content | 300–500 ms |
| Entrance | An illustration unfolds | 500–800 ms |

A quick exit often helps people get back to work. Try easing out on
arrival, easing in on exit or a symmetric curve between related states.
A spring may help communicate a physical gesture. Check whether overshoot
distracts from a frequently repeated task. Use the project's `config.motion`
and its emitted tokens. Keep the control and its feedback usable without
movement.

```css
@media (prefers-reduced-motion: no-preference) {
  .drawer { transition: transform var(--ds-duration-normal) var(--ds-ease-out); }
  @media (hover: hover) {
    .action:hover { transform: translateY(-1px); }
  }
  .action:active { transform: scale(.98); }
}
```

Keep controls usable by touch and keyboard. Favor transform and opacity
for movement. For changing bounds, consider FLIP (measure the old and new
bounds, invert the change with a transform, then animate to identity).
Check layout, paint, filters, clipping and blur on the target device.
Use local CSS and small, scoped JavaScript.

## Choose a pattern

- **Sequence.** Reveal related items in reading order. Shorten the stagger
  as the list grows so the last item remains usable promptly.
- **Ongoing work.** A pulse or skeleton shimmer can show activity. End it
  on success, failure or dismissal and make the result visible. Show useful
  content progressively. For reversible low-stakes actions, an optimistic
  update needs a clear recovery if it fails.
- **Kinetic content.** Give moving text or cycling examples a purpose and
  a way to pause. Stop cycling when the user starts typing. Scope timers
  to the interaction and clear them on exit.
- **Scroll.** For a one-time reveal, use `IntersectionObserver` and
  unobserve after showing the item. Avoid repeated layout reads on scroll.

## Reduced motion

Keep the end state visible and communicate progress, focus and selection
even when movement stops. For example, a list can stay fully readable by
default and add an entrance only when motion is welcome.

```css
@media (prefers-reduced-motion: no-preference) {
  .result { animation: arrive var(--ds-duration-normal) var(--ds-ease-out) backwards; }
  @keyframes arrive { from { opacity: 0; transform: translateY(8px); } }
}
```

Respect the same preference in JavaScript. In the [rendered review](post_check.md),
check the interaction with reduced motion and confirm ongoing effects stop
when the activity ends.
