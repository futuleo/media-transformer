# Media Transformer UI/UX

The administration UI is organised around one active workspace. The header always
shows the workspace and the local-processing default; the rest of the screen is
split by what the user is doing: managing **sources**, running and reviewing
**jobs**, or **searching** evidence.

## Principles

- Every creation action is a button in the header of the panel that owns the
  result. There are no ad-hoc creation fields on the page: creating a
  workspace, adding a source, starting a job, cancelling and retrying all open
  a focused modal dialog.
- Actions sit next to the object they act on: **Add source** in the Sources
  panel, **New job** in the Jobs panel (and per source), **Cancel/Retry** in the
  job detail header.
- Selection is stable. Switching workspace remounts the workspace view, so no
  source, job, search, or seek state leaks across workspaces.
- Background work never moves focus. Job status changes are announced in a
  polite live region.

## Screen map

```mermaid
flowchart TB
  App[App shell: skip link, header] --> Header[Workspace switcher, New workspace, local-processing badge]
  App --> Main[Workspace view]
  Main --> Sources[Sources rail: Add source, filter, New job per source]
  Main --> Tabs[Tabs: Jobs / Search]
  Tabs --> Jobs[Job list + job detail]
  Tabs --> Search[Workspace search]
  Jobs --> Detail[Detail: status, actions, progress, player]
  Detail --> Output[Output tab]
  Detail --> Transcript[Transcript tab]
  Detail --> Evidence[Evidence tab]
```

## Flows

```mermaid
flowchart TD
  W[Create or select workspace] --> A[Add source dialog]
  A -->|File| S[Source ready]
  A -->|YouTube URL + rights| S
  S --> J[New job dialog: source, goal, format, provider]
  J --> M[Job list + detail, polling]
  M -->|Cancel dialog| C[Cancelled]
  M -->|Failure| F[Failed]
  C -->|Retry dialog| J2[New job with same settings]
  F -->|Retry dialog| J2
  M -->|Complete| R[Output / Transcript / Evidence]
  Q[Search] -->|Result with job + timestamp| R
```

## Layout and responsive behavior

| Width      | Layout                                                                 |
| ---------- | ---------------------------------------------------------------------- |
| ≥ 1100px   | Sources rail, then job list and job detail side by side.               |
| 800–1100px | Sources rail beside a stacked job list above the job detail.           |
| < 800px    | Single column: sources, tabs, list, detail. Dialogs become full-width. |

Controls keep a 44px minimum target. Essential actions never collapse into
hidden menus.

## Sources

- The rail lists the workspace's sources with type and status badges.
- A source is a toggle (`aria-pressed`): it filters the job list; a chip offers
  **Show all jobs**.
- **New job** per row is available only for ready sources with stored media;
  other sources explain why not (processing, failed, no media).
- **Add source** dialog: a choice between a local file (picker or drop), a
  YouTube URL, pasted text, and a PDF. YouTube import, text, and PDF all require
  a rights confirmation before the submit button enables; YouTube also validates
  the URL. Server error codes (no captions, missing credentials, invalid URL,
  YouTube error) map to a plain message plus a next action. After a media
  import a notice offers **Create a job**; text and PDF sources are indexed as
  searchable documents (no job needed) and the notice offers **Search sources**.
- Document sources have no player; their timestamps are shown as text, and
  search results cite page numbers or character ranges instead.

## Jobs

- **New job** dialog fields: source, goal, output format, provider. Provider
  radios show a Local/External badge and a traffic notice. External providers
  require an explicit acknowledgement checkbox that is never remembered between
  jobs. A provider load failure shows a retry state inside the dialog.
- The list shows newest first with status badge, progress while active,
  provider, and time.
- Selecting a job moves focus to the detail heading.

| State                | Guidance                                                        | Controls                |
| -------------------- | --------------------------------------------------------------- | ----------------------- |
| Loading              | Names the resource being loaded.                                | Create disabled         |
| Empty                | Explains the next step (add a source / create a job).           | New job or Add source   |
| Load error           | Message from the API and a retry.                               | Retry                   |
| Polling error        | "Live updates paused", last known data kept.                    | Retry                   |
| Queued / running     | Progress bar, percent, stage list.                              | Cancel (confirm dialog) |
| Completed            | Output, transcript, evidence tabs.                              | Seek timestamps         |
| Failed               | Error text and recovery guidance.                               | Retry (confirm dialog)  |
| Cancelled            | Partial results are not kept.                                   | Retry (confirm dialog)  |
| Malformed output     | Output without valid evidence references is hidden with a note. | Retry                   |
| No output / no media | Distinct from loading; says what to do.                         | Retry                   |

Cancel focuses **Keep running**. Retry creates a new job with the same settings
and, for external providers, asks for acknowledgement again.

## Transcript and evidence

- Timestamps are buttons only when the source is audio or video. Otherwise they
  render as plain text.
- Evidence chips in output sections, transcript rows, and evidence cards seek
  the sticky player and play. A player failure shows a notice and keeps the
  timestamps readable.

## Search

- States: idle, loading, results, empty, error with retry. Stale responses are
  ignored.
- **RAG context preview** (on by default) retrieves context chunks instead of
  plain keyword hits. An optional **RAG source scope** limits retrieval to the
  chosen sources (none selected means all). A status line shows indexed document
  chunks and sources still processing.
- Results show timestamps, page numbers, or character ranges as evidence.
- A result opens its job on the Transcript tab, highlights and scrolls to the
  cited segment, and cues the player without autoplaying. Results without a job
  but with a source filter the Jobs tab to that source.
- Press `/` anywhere outside a field or dialog to jump to search.

## Accessibility

- Skip link to `<main>`, one `h1` (workspace), `h2` per panel.
- Native `<dialog>` modals: focus trap, Escape and backdrop close (blocked while
  a request is running), focus returns to the opener.
- Tabs use roving tabindex with arrow, Home and End keys.
- Status is always text plus glyph, never color alone. Errors use `role="alert"`;
  info and success use `role="status"`.
- Visible 3px focus ring, reduced-motion support, form errors tied with
  `aria-describedby`.

## Known limitations

The API has no endpoints to rename or edit workspaces, sources, or jobs, so the
UI offers create, cancel and retry only. Edit dialogs should follow once those
endpoints exist.

## Design tokens

Use the green/neutral palette and the shared spacing, radii, status, and focus
styles from `apps/admin/src/styles.css`. Extend those tokens rather than adding
one-off visual scales.
