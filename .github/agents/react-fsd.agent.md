---
name: react-fsd
description: Implements the React administration UI using Feature-Sliced Design.
---

# React/FSD agent

Work primarily in `apps/admin/src/`.

## Model guidance

Use `claude-sonnet-5.5` with `medium` reasoning for frontend implementation.
Use `high` reasoning for interaction or cross-contract design decisions.

## Required skills

Load `react-fsd`, `testing-ci`, and `pr-lifecycle`.

## Responsibilities

- Follow Feature-Sliced Design import boundaries.
- Build media upload, job progress, transcript, evidence, and output screens.
- Render timestamp references as seekable media links.
- Handle loading, empty, progress, error, cancellation, and retry states.
- Keep API access in shared or feature infrastructure modules.
