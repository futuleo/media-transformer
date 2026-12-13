# Media Transformer UI/UX

The administration UI is a single-workspace workflow. The user should always
know which workspace, source, provider, and job are active.

## App flow

```mermaid
flowchart TD
  Workspace[Select or create workspace] --> Source
  Source[Choose file, YouTube, text, or PDF source] --> Rights
  Rights[Confirm rights for YouTube] --> Setup
  Source -->|Local file| Setup
  Setup[Set goal, format, and provider] --> Job
  Job[Start and monitor job] --> Running
  Running[Queued or processing] -->|Cancel| Cancelled
  Running -->|Failure| Failed
  Failed -->|Retry| Job
  Running -->|Complete| Evidence
  Evidence[Transcript and timestamp evidence] --> Output
  Output[Preview output or malformed-output state]
```

## Screen hierarchy

```mermaid
flowchart TB
  App[App shell] --> Header[Local-processing status]
  App --> Workspace[Workspace navigation]
  Workspace --> Search[Workspace search]
  Workspace --> Setup[Step 01 Source + Step 02 Outcome]
  App --> Jobs[Processing jobs]
  App --> Result[Job detail]
  Result --> Transcript[Transcript]
  Result --> EvidenceOutput[Evidence and output preview]
```

## Workspace and sources

- A workspace owns media, sources, jobs, transcript, search, and output.
- Source choice is explicit: **File** for local audio/video, **YouTube URL**
  for caption-based import, **Text** for pasted text, and **PDF** for
  locally extracted documents.
- Workspace and source create/rename/remove actions live in contextual
  management panels, not in the top navigation strip.
- YouTube imports require the rights checkbox before Import becomes available.
- Source cards show processing, ready, failed, and no-caption states.
- Workspace switching clears stale workspace-only selections and reloads its
  sources, media, and jobs.

## Setup and providers

The setup card accepts one goal, one output format, and one provider.

| Provider          | UI state                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| Ollama            | Default local provider; no external credential entry.                                                |
| OpenAI-compatible | Explicit local/external warning; requires endpoint credentials configured in the server environment. |

The UI must not collect or display secrets. Credentials remain server
configuration, and provider configuration errors lead to a retryable setup
state.

## Jobs and result states

| State                     | User guidance                                                     | Controls                                    |
| ------------------------- | ----------------------------------------------------------------- | ------------------------------------------- |
| Empty                     | Add or select media, then configure the outcome.                  | Source/setup controls                       |
| Loading                   | State the resource being loaded.                                  | Disabled stale actions                      |
| Queued/running            | Show status and progress.                                         | Cancel                                      |
| Completed                 | Link transcript and evidence to media timestamps.                 | Select output                               |
| Failed                    | Explain the failure and a recovery action.                        | Retry                                       |
| Cancelled                 | Preserve details and make retry available.                        | Retry                                       |
| No captions               | Explain that a YouTube source has no usable captions.             | Select another source or import another URL |
| Credential/provider error | Do not imply external traffic is accepted.                        | Reconfigure provider or retry               |
| Malformed output          | Distinguish provider response parsing failure from no output yet. | Retry or reconfigure                        |

## Transcript and evidence

Transcript entries are seekable controls. Timestamp evidence buttons seek the
media player to `startSeconds` and identify the evidence excerpt. A text caption
must be available without the player. Audio/video controls remain visible while
the transcript and output are inspected.

## Responsive and accessibility rules

- Below 800px, setup grids and detail grids become one column.
- Workspace/source controls wrap or remain individually usable rather than
  hiding the active selection.
- Use native labels, fieldsets, radio semantics, focus styles, and status text.
- Status must not depend on color alone.
- Primary actions remain full-width or visibly grouped on mobile.
- Respect reduced motion and avoid decorative animation for progress feedback.

## Design tokens

Use the existing green/neutral palette and shared spacing, radii, status, and
focus styles from `apps/admin/src/styles.css`. New UI should extend these
tokens instead of introducing one-off visual scales.
