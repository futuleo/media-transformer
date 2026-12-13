---
name: react-fsd
description: Implement React UI using Feature-Sliced Design for this repository.
---

# React / FSD

## Structure

Use:

- `shared/` - API clients, UI primitives, types, utilities
- `entities/` - media, job, evidence, output domain entities
- `features/` - upload, job creation, cancellation, provider selection
- `widgets/` - upload panel, job timeline, transcript/evidence viewer
- `pages/` - upload, jobs, transcript, output preview

## Rules

- Imports flow downward: app -> pages -> widgets -> features -> entities -> shared.
- Do not import across sibling feature slices.
- Derive UI types from core contracts or API DTOs.
- Keep transport and side effects outside presentational components.
- Include loading, empty, failed, and in-progress states.
- Preserve local media privacy and timestamp navigation.
