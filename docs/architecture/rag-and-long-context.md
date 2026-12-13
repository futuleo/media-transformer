# RAG and bounded long-context processing

Media Transformer uses retrieval to keep provider prompts grounded and bounded.
RAG is the primary retrieval mechanism for workspace sources. Progressive or
hierarchical summarization is a complementary mode for very long content, such
as 30-hour media.

## Retrieval design

Workspace sources are normalized into searchable chunks and indexed in SQLite
FTS5. The current search implementation indexes:

- transcript segments, with media, workspace, source, job, and timestamp fields;
- completed output text, with workspace, source, media, job, and artifact fields.

Search uses BM25 ranking and a workspace or source filter. Results include
excerpts and timestamp links for transcript matches. The search endpoints are
workspace-scoped or source-scoped, and the implementation limits a result set
to 100 matches.

Sources: `packages/core/src/migrations.ts`,
`packages/core/src/storage.ts`,
`apps/api/src/workspace.controller.ts`,
`apps/api/src/workspace.service.ts`,
`apps/api/src/source.controller.ts`.

In the RAG flow, the user goal supplies the retrieval query. Relevant chunks
are ranked, a bounded set is selected, and those chunks become the evidence
catalog or prompt context. The provider then receives only the selected grounded
context, not the entire 30-hour transcript.

The repository currently exposes FTS5 search and transcript/output indexing,
while a normal job currently creates evidence from the job's transcript segments
and sends that catalog to the provider. RAG-assisted evidence selection is the
target integration point and is not yet the default implementation inside
`runMediaJob()`.

## Progressive summarization for very long media

Full-context summarization is not the default and is not appropriate for every
30-hour source. A bounded progressive mode should use already persisted work:

1. Keep the existing 300-second transcription chunks and overlap.
2. Persist completed chunk transcripts and evidence ranges.
3. Summarize one bounded group of chunks into a section summary.
4. Use section summaries to produce an optional final overview.
5. Retrieve the original relevant chunks and evidence before answering a user
   question or generating a detailed artifact.

Section summaries are navigation and compression aids. They must not replace
the original evidence entries in claims or citations. Final output should cite
timestamped source evidence, not a summary that has no traceable provenance.

```mermaid
flowchart TD
  Source[Media or workspace source] --> Normalize[Normalize into persisted chunks]
  Normalize --> FTS[FTS5 transcript and output retrieval]
  Normalize --> Summaries[Optional bounded section summaries]
  FTS --> Retrieve[Ranked RAG evidence chunks]
  Summaries --> Overview[Optional hierarchical overview]
  Retrieve --> Prompt[Grounded prompt context]
  Overview --> Prompt
  Prompt --> Provider[Provider result]
  Provider --> Validate[Validate schema citations and timestamps]
  Validate --> Output[Timestamped artifact]
```

## 30-hour decision

For a 30-hour recording, the primary choice is RAG over relevant source chunks.
Use section summaries when the user needs a broad orientation or a hierarchical
overview. The system should not send all 30 hours, or a provider context window
filled with repeated transcript text, to the provider at once.

The recommended policy is:

- use small 300-second transcription chunks and persisted evidence;
- retrieve relevant chunks for a question or format profile;
- include only the selected evidence catalog in the provider prompt;
- add section summaries only as bounded context or navigation;
- preserve original timestamps and evidence IDs for final claims;
- re-run retrieval for long-detail answers instead of increasing the whole
  transcript context.

Sources: `packages/adapters/src/transcription.ts`,
`packages/core/src/pipeline.ts`,
`packages/core/src/prompts.ts`,
`packages/core/src/storage.ts`.
