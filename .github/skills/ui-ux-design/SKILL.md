---
name: ui-ux-design
description: Defines media-transformer screen flow, interaction states, responsive behavior, accessibility, and implementation handoff documentation.
---

# UI/UX design

## Screen map

Use one primary workspace flow with a clear top-level navigation:

1. **Workspace** - select or create the workspace.
2. **Source** - choose a local file or YouTube URL.
3. **Rights** - require confirmation before an external URL import.
4. **Setup** - set goal, output format, and provider.
5. **Jobs** - show queued, running, completed, failed, cancelled, and retryable work.
6. **Evidence** - inspect transcript segments and seek timestamped evidence.
7. **Output** - preview the generated artifact and malformed-output fallback.

Also cover text/PDF source import, RAG scope/search, and optional bounded
progressive summaries for long media. Keep these within the Source, Rights,
Setup, Jobs, Evidence, and Output states rather than creating unrelated screens.

## Information hierarchy

- Put source selection and rights before processing controls.
- Put the selected media and provider status near the action that depends on them.
- Keep destructive or interrupting actions separate from primary creation actions.
- Preserve local processing as the default and identify external provider traffic explicitly.
- Use concise status language; do not rely on color alone.

## Interaction states

Document loading, empty, ready, in-progress, success, failed, cancelled, retry,
credential, no-captions, and stale-detail states. Progress controls must expose
text and accessible progress values. Errors must identify a next action.

## Accessibility

- Use semantic headings, labels, fieldsets, and native controls.
- Use `aria-pressed` or radio semantics for mutually exclusive choices.
- Preserve keyboard order and visible focus.
- Keep touch targets at least 44 CSS pixels where practical.
- Add `role="status"` or `role="alert"` only where users need dynamic feedback.
- Do not convey status by color alone.
- Respect `prefers-reduced-motion`.

## Responsive layout

- At desktop widths, use two-column setup and detail regions.
- Collapse setup and detail grids to one column below 800px.
- Keep the workspace and source controls usable without horizontal-only reading.
- Stack primary actions and action labels on narrow screens.

## Documentation format

Keep design docs concise. Include an app-flow diagram, screen hierarchy,
state table, and implementation handoff bullets. Link evidence timestamps to
the media player; never use timestamp text as a separate, inaccessible action.
