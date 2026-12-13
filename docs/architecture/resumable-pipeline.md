# Resumable media pipeline

The pipeline is implemented in `packages/core/src/pipeline.ts` and persists job
and stage state through `SQLiteStore`. It has five stages:

1. `ingest`
2. `transcribe`
3. `analyze`
4. `generate`
5. `render`

```mermaid
flowchart LR
  Ingest[Ingest] --> Transcribe[Transcribe 300-second chunks]
  Transcribe --> Analyze[Build prompt and evidence]
  Analyze --> Generate[Provider result]
  Generate --> Validate[Validate JSON and citations]
  Validate --> Render[Persist completed artifact]
```

## Stage execution

A queued job is claimed atomically before execution. Ingest is recorded when the
job is created. Transcription runs in 300-second chunks with a 2-second overlap.
Each chunk stores its input hash, output hash, status, progress, segments, and
retryable error state.

Transcript segments are re-linked to the job, then converted into timestamped
evidence entries. The analyze stage creates the typed prompt plan and evidence
catalog, calls the selected provider, and validates the JSON response against
the format profile and persisted evidence. Generate and render complete the
stages that produce and record the final artifact.

Sources: `packages/core/src/pipeline.ts`,
`packages/adapters/src/transcription.ts`,
`packages/core/src/storage.ts`.

## Resume and retry behavior

Completed transcription chunks are reused only when their media input hash and
serialized output hash still match. Failed chunks remain recorded and retryable.
Running jobs are requeued after API restart. A retry creates a new job for the
same media and configuration; an explicit retry acknowledgement is required for
external providers.

Job state changes are persisted between stages. Completing an artifact and its
`completed` status are written in a SQLite transaction.

Sources: `packages/adapters/src/transcription.ts`,
`apps/api/src/job.service.ts`,
`packages/core/src/storage.ts`.

## Cancellation

Jobs use an `AbortSignal` and persist cancellation at supported pipeline
boundaries. The API abort controller stops active work, while core cancellation
checks prevent a cancelled job from advancing. Cancellation only applies to
queued or running jobs; completed or failed jobs follow their recorded terminal
state.

Sources: `apps/api/src/job.service.ts`,
`packages/core/src/pipeline.ts`,
`packages/core/src/storage.ts`.
