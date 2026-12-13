# User-centered application flow

The administration UI is organized around one workspace, one source, and one
output job. The user should always understand what is being processed and which
provider will receive media-derived text.

## Main flow

```mermaid
flowchart TD
  Workspace[Select or create workspace] --> Source[Choose media or source]
  Source --> Rights[Confirm source rights]
  Rights --> Privacy[Choose local or external provider]
  Privacy --> Goal[Enter goal and output format]
  Goal --> Job[Start job]
  Job --> Pipeline[Resume or run pipeline]
  Pipeline --> Evidence[Create timestamped transcript evidence]
  Evidence --> Context{Fits prompt budget and shorter than long-media threshold?}
  Context -->|Yes| Full[Full evidence catalog, no summaries]
  Context -->|No| Bounded[Bounded evidence plus timeline overview]
  Full --> Prompt[Build grounded prompt profile]
  Bounded --> Prompt
  Prompt --> Provider[Provider returns structured result]
  Provider --> Validate[Validate JSON citations and timestamps]
  Validate -->|Valid| Output[Review linked output]
  Validate -->|Invalid| Retry[Retry or reconfigure]
```

The rights acknowledgement for a YouTube URL and the external-provider
acknowledgement are separate decisions. Selecting Ollama is local when its
configured endpoint is local. An OpenAI-compatible endpoint requires explicit
configuration and UI acknowledgement for external traffic.

Most media fits the provider prompt budget, and the user sees a normal job with
no summaries. Very long or transcript-dense media, such as a 30-hour recording,
switches to bounded hierarchical mode automatically. The provider receives
selected timestamped evidence plus a navigation overview that spans the whole
timeline, never the full transcript. Claims still cite original transcript
timestamps. The job's `context` stage records which mode ran and why. See
[RAG and bounded long-context processing](rag-and-long-context.md).

Sources: `apps/admin/src/pages/admin/ui/AdminPage.tsx`,
`apps/admin/src/features/upload/ui/UploadPanel.tsx`,
`apps/admin/src/features/job-config/ui/JobConfig.tsx`,
`apps/api/src/provider.service.ts`.

## Supporting source flows

### Local file

```mermaid
flowchart LR
  File[Choose local audio or video] --> Upload[Upload media]
  Upload --> Media[Persist media and source]
  Media --> Job[Create analysis job]
```

The user selects a local audio or video file. The API stores the media and creates
the source record; no remote provider is used until the selected provider and
acknowledgement rules permit it.

Source: `apps/api/src/media.controller.ts`,
`apps/api/src/media.service.ts`.

### YouTube captions

```mermaid
flowchart TD
  URL[Enter YouTube URL] --> Rights[Confirm rights]
  Rights --> Import[Import accessible captions]
  Import --> Validate[Validate video and captions]
  Validate --> Source[Store VTT source and segments]
  Source --> Job[Create analysis job]
```

YouTube URL import requires rights confirmation and configured API credentials
for metadata and authorized caption access. The imported VTT is stored as the
existing media/source record and parsed into timestamped transcript segments.

Sources: `apps/api/src/media.service.ts`,
`packages/adapters/src/youtube-captions.ts`,
`apps/admin/src/features/upload/ui/UploadPanel.tsx`.

### Text source

```mermaid
flowchart LR
  Name[Name text source] --> Source[Create text source]
  Source --> Search[Index and search source content]
  Search --> Job[Optionally attach source to a job]
```

The repository supports text sources and source collections, but this UI does not
currently implement PDF parsing or a general document-upload pipeline. A PDF
should not be described as automatically transcribed or ingested until its parser
is implemented.

Sources: `apps/api/src/workspace.service.ts`,
`packages/core/src/storage.ts`,
`apps/api/src/dto.ts`.

## Prompt profile flow

```mermaid
flowchart TD
  Goal[Enter goal] --> Format[Choose format]
  Format --> Profile[Load format profile]
  Profile --> Budget[Compute evidence budget from provider context]
  Budget --> Mode{Catalog fits and media below duration threshold?}
  Mode -->|Yes| Catalog[Add full persisted evidence catalog]
  Mode -->|No| Select[Add RAG or coverage-selected evidence and overview]
  Catalog --> Prompt[Render versioned prompt]
  Select --> Prompt
  Prompt --> Provider[Call provider]
  Provider --> JSON[Parse JSON]
  JSON --> Validate[Validate evidence and schema]
  Validate --> Artifact[Store artifact]
```

The five profiles are summary, presentation, checklist, training, and research.
The profile supplies required structure and response fields. The prompt instructs
the provider to use only supplied evidence and to cite each claim. Validation
accepts only evidence IDs that were included in the prompt.

Sources: `packages/core/src/prompts.ts`,
`packages/core/src/long-context.ts`.

## Resumable processing flow

```mermaid
flowchart LR
  Job[Queued job] --> Claim[Claim atomically]
  Claim --> Chunks[Transcribe 300-second chunks]
  Chunks --> Cache[Reuse matching completed chunks]
  Cache --> Evidence[Persist segments and evidence]
  Evidence --> Decide[Record context decision]
  Decide -->|Hierarchical| Summaries[Reuse or build chunk and section summaries]
  Decide -->|Full catalog| Generate[Generate and validate output]
  Summaries --> Generate
  Generate --> Complete[Complete job]
  Job -->|Restart or retry| Requeue[Requeue running job or create retry]
```

Running jobs are requeued after API restart. Completed transcription chunks are
reused by input and output hashes. Normalized chunks are rewritten only when
their content changes, and stored summaries are reused when the summarize stage
hash and summary version match, so a retried 30-hour job does not rebuild its
hierarchy. Short media never creates summaries. Failed work remains retryable, and cancelled
work stops at pipeline boundaries.

Sources: `apps/api/src/job.service.ts`,
`packages/adapters/src/transcription.ts`,
`packages/core/src/pipeline.ts`,
`packages/core/src/storage.ts`.

## Evaluation flow

```mermaid
flowchart TD
  Dataset[Synthetic fixture dataset] --> Prompt[Versioned grounded prompt]
  Prompt --> Output[Fixture or local provider output]
  Output --> Exact[Exact match]
  Output --> Semantic[Semantic labels]
  Output --> Structured[Structured sections and evidence]
  Exact --> Gate[Quality gate]
  Semantic --> Gate
  Structured --> Gate
  Gate -->|Pass| CI[Keep changes mergeable]
  Gate -->|Fail| Fix[Fix prompt data or implementation]
```

The deterministic gate checks exact, semantic, and structured matches, JSON
validity, evidence coverage, required sections, unsupported claims, invalid
citations, and invalid timestamps. External provider evaluation is opt-in and
does not run in normal CI.

Sources: `evals/promptfoo.ci.yaml`,
`evals/gate.mjs`,
`evals/config/thresholds.json`,
`evals/README.md`.
