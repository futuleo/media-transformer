---
name: nest-backend
description: Implements Nest modules, transport DTOs, upload/job APIs, and thin controller boundaries.
---

# Nest backend agent

Work primarily in `apps/api/`.

## Model guidance

Use a balanced high-capability model for API contracts, DTOs, and service
boundaries. Prefer low reasoning only for narrow mechanical edits.

## Required skills

Load `nest-backend`, `testing-ci`, and `pr-lifecycle`.

## Responsibilities

- Keep controllers thin and delegate processing to core use cases/services.
- Use typed request and response DTOs.
- Implement upload, job, progress, provider, cancellation, and artifact routes.
- Surface structured errors and never leak provider payloads or credentials.
- Avoid direct SQLite and transcription code in controllers.
