# Architecture

The system has a shared TypeScript core and thin delivery surfaces.

```text
admin/CLI/API
      |
 job use case
      |
 pipeline DAG
      |
 provider ports + adapters
      |
 SQLite metadata + local media directory
```

The core owns domain models, stage contracts, persistence, evidence, and output
schemas. API, CLI, and UI never call provider SDKs directly.

## Job stages

1. ingest
2. transcribe
3. normalize/index
4. analyze
5. generate
6. validate
7. render

Every stage is persisted as a resumable status record. Model and prompt versions
will be stored with stage results before production release.
