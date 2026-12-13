# RAG and bounded long-context processing

Media Transformer keeps provider prompts grounded and bounded. RAG is the
primary retrieval mechanism for workspace sources. Progressive, hierarchical
summarization is a complementary mode that activates only when a job's
transcript cannot be sent whole within the provider prompt budget, or when the
media is long enough that a timeline overview is required. It is not a fixed
"30-hour" switch.

## Retrieval design

Workspace sources are normalized into searchable chunks and indexed in SQLite
FTS5. The search implementation indexes:

- transcript segments, with media, workspace, source, job, and timestamp fields;
- completed output text, with workspace, source, media, job, and artifact fields.

Search uses BM25 ranking and a workspace or source filter. Results include
excerpts and timestamp links for transcript matches. The search endpoints are
workspace-scoped or source-scoped, and the implementation limits a result set
to 100 matches.

When a job sets `ragMode`, `runMediaJob()` uses the job goal as the FTS5 query,
takes the top `ragTopK` chunks (default 8), trims them in rank order to the
prompt evidence budget, and sends only those chunks as the evidence catalog.

Sources: `packages/core/src/migrations.ts`,
`packages/core/src/storage.ts`,
`packages/core/src/pipeline.ts`,
`apps/api/src/workspace.service.ts`.

## Sizing analysis

Measured on the current prompt pack and adapters:

| Input                                 | Value                                                     |
| ------------------------------------- | --------------------------------------------------------- |
| Rendered template, empty catalog      | 2,982 (research) to 4,305 (checklist) characters          |
| Evidence catalog line overhead        | 58 characters (`[ev:<job-uuid>:NNNNN] s-s: `)             |
| Token estimate                        | 3 characters per token (conservative for IDs and numbers) |
| Transcription chunk                   | 300 seconds with 2 seconds overlap                        |
| Section summary                       | 12 normalized chunks, at most 4,000 characters            |
| Dense speech (about 150 words/minute) | about 54,000 transcript characters per hour               |
| Whisper segments                      | about 600 per hour (one per 6 seconds)                    |
| Full evidence catalog                 | about 92,600 characters, or about 30,900 tokens, per hour |

What fits as a full catalog, with the default 2,048-token output reserve and
the largest template:

| Provider context | Evidence budget | Dense speech that fits |
| ---------------- | --------------- | ---------------------- |
| 8,192 (default)  | 4,709 tokens    | about 9 minutes        |
| 32,768           | 29,285 tokens   | about 57 minutes       |
| 131,072          | 127,589 tokens  | about 4.1 hours        |

A 30-hour recording at dense speech density is about 1.6 million transcript
characters, 360 transcription chunks, about 18,000 evidence entries and
normalized chunks, about 1,500 section summaries, and about 926,000 catalog
tokens. It does not fit any supported local context window.

Other factors:

- **Latency.** Local prefill is roughly hundreds to about a thousand tokens per
  second on laptop hardware. Two hours of dense speech is about 62,000 prompt
  tokens, or minutes per attempt, against seconds for a bounded 8,192-token
  prompt. Retries and validation failures multiply this cost.
- **Evidence density.** Duration alone is a poor proxy: 30 hours of mostly
  silent recording can produce a smaller transcript than 20 minutes of a dense
  lecture. Size must be the primary trigger.
- **Storage cost.** The hierarchy stores chunk summaries (up to 500 characters
  per chunk, so about one extra copy of short Whisper segments), section
  summaries (about another copy), and an overview of at most 8,000 characters.
  For 30 hours that is about 3.2 MB of extra SQLite text, acceptable for long
  media but needless duplication for short clips. Media bytes are never stored.

## Activation policy

The policy is a dual threshold, evaluated after transcription and before any
summary is built:

```text
evidenceBudgetTokens = CONTEXT_TOKENS - OUTPUT_TOKENS - ceil(templateChars / 3)
catalogTokens        = ceil(fullEvidenceCatalogChars / 3)

hierarchical if  catalogTokens > evidenceBudgetTokens      (reason "prompt-budget")
             or  durationSeconds >= LONG_MEDIA_SECONDS      (reason "duration")
otherwise full-catalog
```

| Variable                                    | Default | Rationale                                                                                  |
| ------------------------------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS` | `8192`  | Safe local window for an 8B model; sent as Ollama `num_ctx` so budget and runtime agree    |
| `MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS`  | `2048`  | Room for the largest structured profile response                                           |
| `MEDIA_TRANSFORMER_LONG_MEDIA_SECONDS`      | `7200`  | Two hours (24 transcription chunks) caps prefill latency when a large window is configured |

The size trigger is derived from the provider window, so raising the window
automatically raises the size threshold. The duration trigger keeps long but
sparse media navigable and bounds latency even with 128k windows. Values must be
positive integers, and the output reserve must be smaller than the window.
Invalid values, or a window that leaves fewer than 512 evidence tokens, fail
the job at the `context` stage with `LongContextConfigError`. The Ollama
adapter reads the same variable when it sends a request, so its `num_ctx`
matches the core budget.

The duration is the stored media duration, or the latest transcript segment end
when the duration is unknown.

Source: `packages/core/src/long-context.ts`.

## Runtime behavior

| Job            | Full-catalog mode                    | Hierarchical mode                                                 |
| -------------- | ------------------------------------ | ----------------------------------------------------------------- |
| RAG            | Ranked chunks trimmed to full budget | Ranked chunks trimmed to budget minus overview, plus the overview |
| Non-RAG        | Complete evidence catalog (it fits)  | Bounded selection within budget minus overview, plus the overview |
| Summaries      | Skipped (`summarize: skipped`)       | Built, or reused when stored hashes match                         |
| Overview share | None                                 | `min(8000, 25% of budget)` characters                             |

The full transcript is never sent once it exceeds the budget. Non-RAG bounded
selection first takes the most goal-relevant evidence entry from each of 16
equal timeline windows, then fills the rest of the budget by goal relevance, and
finally restores chronological order. It never edits excerpts or IDs.

Every job records its decision in `job.stages.context` (`mode`, `reasons`,
`durationSeconds`, `transcriptChars`, `evidenceCount`, `catalogTokens`,
`evidenceBudgetTokens`, `overviewChars`). Hierarchical non-RAG jobs also record
`select`, and RAG jobs record `droppedForBudget` on `retrieve`.

```mermaid
flowchart TD
  Transcribe[Transcribe 300-second chunks] --> Evidence[Persist all timestamped evidence]
  Evidence --> Decide{Catalog over budget or duration at threshold?}
  Decide -->|No| Full[Full-catalog mode: no summaries]
  Decide -->|Yes| Hier[Hierarchical mode]
  Hier --> Reuse{Stored summarize stage matches hash and version?}
  Reuse -->|Yes| Sections[Reuse section summaries]
  Reuse -->|No| Build[Chunk summaries to section summaries]
  Build --> Sections
  Sections --> Overview[Timeline-covering overview within overview budget]
  Full --> Select
  Hier --> Select{RAG mode?}
  Select -->|Yes| Rag[FTS5 top-K trimmed to evidence budget]
  Select -->|No| Bounded[Coverage plus relevance selection]
  Full -->|Non-RAG| Catalog[Complete catalog]
  Rag --> Prompt[Prompt: evidence catalog plus optional overview]
  Bounded --> Prompt
  Catalog --> Prompt
  Overview --> Prompt
  Prompt --> Provider[Provider]
  Provider --> Validate[Validate citations against prompted evidence only]
  Validate --> Output[Timestamped artifact]
```

## Summary hierarchy and provenance

The hierarchy is local and extractive (`SUMMARY_MODEL_VERSION = "extractive-v2"`):

1. Normalized transcript chunks keep their offsets and interpolated timestamps.
2. Each chunk gets a summary of at most 500 characters.
3. Each group of 12 chunks becomes a section summary of at most 4,000
   characters with its chunk index and time range.
4. The overview lists one time-labelled line per section when they fit. When
   they do not, contiguous sections are merged into equal windows and sampled,
   so the overview always spans the first to the last second of the media.

Provenance rules:

- Overview lines carry `[start-end s]` labels for navigation only. The prompt
  marks the overview as non-citable context.
- Output validation accepts only evidence IDs that were in the prompt catalog,
  with citation ranges inside the evidence range and media duration. Citing an
  unseen entry fails the job.
- All transcript evidence for a job is persisted before selection, and RAG
  evidence is persisted per job, so cited IDs resolve to stored source text and
  timestamps. RAG evidence rows reference normalized chunks with
  `ON DELETE CASCADE`; when a re-transcription changes the chunks, earlier
  jobs' RAG evidence for that document is removed. Unchanged chunks are never
  rewritten, so re-runs keep it.

## Resumability and storage

- Completed transcription chunks are reused by input and output hashes.
- Normalized chunks are rewritten only when the stored chunks differ in ID,
  content hash, or timestamps, so chunk summaries survive re-runs.
- The `summarize` ingest stage stores the chunk hash and summary version.
  Matching stored section summaries are reused instead of rebuilt. A chunk
  rewrite always rebuilds summaries, because it cascades to chunk summaries.
- Workspace jobs persist summaries and the document overview. Jobs without a
  workspace, such as CLI jobs, build the hierarchy in memory and persist none of
  it.
- Short media never creates summary rows.

## 30-hour decision

For a 30-hour recording, both triggers fire. The provider receives at most the
configured window: bounded RAG or coverage-selected evidence (about 10,500
characters at the default window) plus a timeline overview of about 3,500
characters covering all 30 hours. Detailed questions re-run retrieval instead
of increasing the context. Section summaries help navigation and never replace
timestamped evidence in claims.

Sources: `packages/core/src/long-context.ts`,
`packages/core/src/pipeline.ts`,
`packages/core/src/prompts.ts`,
`packages/adapters/src/providers.ts`,
`packages/core/test/long-context.test.ts`.
