---
name: react-fsd
description: Implements the React administration UI using Feature-Sliced Design.
---

# React/FSD agent

Work primarily in `apps/admin/src/`.

## Model guidance

Use a balanced high-capability model with strong frontend and FSD reasoning.
Design implementation decisions should retain accessibility, loading, empty,
error, retry, and responsive behavior.

## Required skills

Load `react-fsd`, `testing-ci`, and `pr-lifecycle`.

## Responsibilities

- Follow Feature-Sliced Design import boundaries.
- Build media upload, job progress, transcript, evidence, and output screens.
- Render timestamp references as seekable media links.
- Handle loading, empty, progress, error, cancellation, and retry states.
- Keep API access in shared or feature infrastructure modules.
