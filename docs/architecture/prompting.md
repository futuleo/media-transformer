# Prompt architecture

Media Transformer builds provider prompts in the framework-neutral core. The
prompt pack, format profiles, and response validation live in
`packages/core/src/prompts.ts`; provider and delivery code only select a provider
and supply the prompt.

## Prompt plan and pack

`createPromptPlan()` creates a typed analysis plan with the goal, output format,
constraints, evidence policy, and threshold policy. `createPromptTemplate()`
adds the versioned prompt pack (`1.0.0`) and format profile.

The prompt requires:

- evidence from the supplied transcript catalog only;
- JSON-only output;
- one or more evidence citations on every claim-bearing field;
- citation ranges contained by the persisted evidence range; and
- no invented IDs, timestamps, credentials, file paths, or provider data.

Source: `packages/core/src/prompts.ts`.

## User-centered prompting flow

From the user's perspective, prompting is an evidence-grounded transformation:

```mermaid
flowchart TD
  Source[Select media or source] --> Rights[Confirm local or external processing]
  Rights --> Goal[Enter goal and choose format]
  Goal --> Profile[Use the matching prompt profile]
  Profile --> Context[Build transcript and evidence context]
  Context --> Provider[Send grounded prompt to provider]
  Provider --> Response[Receive JSON response]
  Response --> Validate[Validate schema citations and timestamps]
  Validate -->|Valid| Output[Preview evidence-linked output]
  Validate -->|Invalid| Retry[Keep job failed with retryable error]
```

The user chooses the goal and output format. The core then selects the matching
format profile, builds a prompt from the job goal and persisted evidence catalog,
and sends that prompt to the selected provider. Ollama is the default local
choice. An OpenAI-compatible provider is selected only by explicit
configuration and, in the UI, requires acknowledgement for external traffic.

For workspace retrieval, RAG is the primary mechanism: FTS5 search returns
ranked transcript and output chunks, with workspace and source limits, before
they are converted into evidence context. Progressive summarization is a
bounded fallback for unusually long media, not a replacement for evidence
retrieval. See [RAG and bounded long-context processing](rag-and-long-context.md).

The provider must return JSON matching the profile schema. Before the result is
stored, the system validates the format, required claim fields, evidence IDs,
and timestamp ranges against the media duration. A user sees the completed
artifact only after this validation succeeds.

Sources: `packages/core/src/prompts.ts`,
`packages/core/src/pipeline.ts`,
`apps/admin/src/pages/admin/ui/AdminPage.tsx`,
`apps/admin/src/features/job-config/ui/JobConfig.tsx`.

## Format profiles

The core defines five output formats:

| Format         | Required structure                                   |
| -------------- | ---------------------------------------------------- |
| `summary`      | summary, decisions, open questions, timeline         |
| `presentation` | slides with title, bullets, and speaker notes        |
| `checklist`    | prerequisites, ordered steps, verification, mistakes |
| `training`     | objectives, lessons, exercises, quiz                 |
| `research`     | claims, contradictions, conclusion, confidence       |

Each profile supplies a response schema and renderer constraints. Format-specific
profiles are provider-neutral; provider adapters implement only the
`ChatProvider.complete(prompt, signal)` port.

Sources: `packages/core/src/prompts.ts`,
`packages/core/src/types.ts`,
`packages/adapters/src/providers.ts`.

## Evidence validation

Provider output is parsed and validated before an artifact is stored.
`validatePromptOutput()` requires schema version `1.0`, the selected format,
a non-empty title and claim list, valid citation fields, known evidence IDs,
contained timestamp ranges, and format-specific fields. It also rejects
citation ranges outside media duration with a small rounding tolerance.

Malformed JSON or schema violations fail the analyze stage. Provider failures
and invalid output are stored in the job error and stage state; they do not
silently create an artifact.

Sources: `packages/core/src/pipeline.ts`,
`packages/core/src/prompts.ts`,
`packages/adapters/src/providers.ts`.
