---
name: nest-backend
description: Implement Nest API surfaces with thin controllers and shared TypeScript core use cases.
---

# Nest backend

## Rules

- Controllers validate transport input and call core use cases or services.
- Do not implement pipeline, provider, transcription, or SQLite logic directly in controllers.
- Use typed DTOs for request and response contracts.
- Use background jobs or a queue abstraction instead of blocking HTTP handlers.
- Expose SSE or polling for progress; do not hide job state in process memory.
- Add health, upload, jobs, provider, and artifact boundaries only behind modules.
- Map provider and media failures to structured HTTP errors.
