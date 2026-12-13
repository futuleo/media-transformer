---
name: ui-ux-design
description: Improve the media-transformer UI through coherent user flows, responsive states, and accessibility.
---

# UI / UX design

## Work from user goals

- Select or create a workspace.
- Add a source: YouTube, file, text, or PDF.
- Confirm rights and provider/privacy implications.
- Choose search/RAG or overview/summarization context.
- Configure the goal, output format, and provider.
- Run, cancel, or retry a job.
- Review timestamped evidence and structured output.

## Interaction rules

- Keep create and edit actions in contextual panels or dialogs.
- Do not place unrelated create fields in persistent top-right controls.
- Use a stable primary action and consistent destructive/secondary actions.
- Show loading, empty, progress, error, retry, success, and no-selection states.
- Preserve keyboard navigation, labels, focus visibility, and readable contrast.
- Separate workspaces, sources, search, job setup, and result review.

## Implementation

- Follow React/FSD import boundaries.
- Use current API DTO/core contracts.
- Add focused UI tests for state transitions and FSD boundaries.
