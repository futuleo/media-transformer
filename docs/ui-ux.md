# Media Transformer UI/UX

The administration UI is a sidebar plus one focused view at a time. The sidebar
holds the **workspace switcher**, section navigation, a system check, and the
local-processing badge. The main area shows exactly one of four views, so source
management, outcome review, outcome creation, and search never share a screen.

| View        | Purpose                                                                            |
| ----------- | ---------------------------------------------------------------------------------- |
| Sources     | The library: add, rename, and remove sources. It never creates outcomes.           |
| Outcomes    | List and detail of generated results; the **New outcome** button is in its header. |
| New outcome | A three-step wizard (opened from Outcomes) that combines one or more sources.      |
| Search      | Evidence search across transcripts, documents, and generated output                |

The sidebar has no **New outcome** item; while the wizard is open, **Outcomes**
stays highlighted.

An **outcome** is the result of running a goal and output format over one or more
sources with one provider (the API calls it a job).

## Principles

- **One place per concept.** Sources are listed and managed only in Sources;
  outcomes only in Outcomes. The wizard never has its own file, URL, or text
  field: **Import a source** opens the same Add source dialog the library uses,
  and the imported source is selected automatically.
- Page code composes dialogs and widgets; it holds no input fields.
- Selection is stable. Switching workspace remounts the workspace view, so no
  source, outcome, search, or seek state leaks across workspaces.
- Background work never moves focus. Status changes are announced in a polite
  live region. Navigating moves focus to the view heading (or the search field).

## Screen map

```mermaid
flowchart TB
  App[App shell: skip link] --> Sidebar[Sidebar]
  App --> Main[One view at a time]
  Sidebar --> Switcher[Workspace switcher, New workspace, Manage]
  Sidebar --> Nav[Sources, Outcomes, Search]
  Sidebar --> Status[System check, local-processing badge]
  Main --> Sources[Sources library]
  Main --> Outcomes[Outcome list + detail]
  Main --> Wizard[New outcome wizard]
  Main --> Search[Workspace search]
  Outcomes --> Detail[Output, Transcript, Evidence tabs]
```

## Flows

```mermaid
flowchart TD
  W[Create or select workspace] --> L[Sources library]
  L -->|Add source dialog| L
  W --> O[Outcomes list]
  O -->|New outcome button| S1[Wizard step 1: choose one or more sources]
  S1 -->|Import a source: Add source dialog| S1
  S1 --> S2 --> S3[Step 3: provider and review]
  S3 -->|Create outcome| O2[Outcomes: new outcome selected, polling]
  O2 -->|Cancel / Retry / Delete dialogs| O2
  Q[Search] -->|Result with outcome + timestamp| O2
  Q -->|Source-only result| L
```

## Layout and responsive behavior

| Width    | Layout                                                                             |
| -------- | ---------------------------------------------------------------------------------- |
| > 1100px | Fixed 264px sidebar; Outcomes shows list and detail side by side.                  |
| ≤ 1100px | Outcomes list stacks above the detail.                                             |
| ≤ 900px  | Sidebar becomes a top block: switcher, a wrapping row of nav buttons, then status. |
| ≤ 800px  | Tighter padding; summary rows, source actions, and dialogs go full width.          |

Controls keep a 44px minimum target. Essential actions never collapse into
hidden menus.

## Workspace

- The switcher is a labelled select in the sidebar with **New workspace** and
  **Manage**. Navigation is disabled until a workspace exists.
- **Manage** opens a dialog to rename or edit the description. **Delete
  workspace…** switches the dialog to a confirmation that states everything in
  the workspace is deleted and requires an explicit checkbox. It is refused while any outcome in the workspace is active.
- The **System check** disclosure summarises API and provider readiness and
  offers **Retry checks** when something failed.

## Sources

- The library lists each source with type, status, and retention badges.
- Per row: **Rename** and **Remove**, plus a read-only "Used in N outcomes"
  note. Source cards never start an outcome; sources that are not ready explain why.
- **Remove** explains that outcomes made from the source stay in Outcomes but
  are no longer linked to it, and that the stored file is deleted unless an
  outcome still uses it (it is reclaimed with the last such outcome). The API refuses with `RESOURCE_IN_USE` (409)
  while an outcome from the source is queued or running.
- **Add source** dialog: a choice between a local file (picker or drop), a
  YouTube URL, pasted text, and a PDF. YouTube import, text, and PDF all require
  a rights confirmation before the submit button enables; YouTube also validates
  the URL. Server error codes (no captions, missing credentials, invalid URL,
  YouTube error) map to a plain message plus a next action. After a media
  import a notice points to **New outcome** on the Outcomes page; text and PDF sources are indexed
  as searchable documents (no outcome needed) and the notice offers **Search
  sources**.
- Document sources have no player; their timestamps are shown as text, and
  search results cite page numbers or character ranges instead.
- A search result for a source with no outcome opens Sources with that row
  highlighted.

## New outcome wizard

An ordered list shows progress (`aria-current="step"`); each step moves focus to
its heading. **Back**, **Next**, and **Create outcome** are the only navigation.

1. **Sources.** Checkbox list of library media sources; any number may be
   selected, with a live "N of M selected" count, **Select all**, and **Clear**.
   Sources that cannot be processed are disabled with the reason. Text and PDF
   sources are search-only and summarised in a note. **Import a source** opens
   the Add source dialog; a finished media import is added to the selection.
   **Next** requires at least one source. The create request carries every
   selected id as `sourceIds`; the UI never falls back to a single source.
2. **Goal and format.** Goal text plus output format choices. **Next** requires
   a goal.
3. **Provider and review.** Provider radios show a Local/External badge and a
   traffic notice. External providers require an acknowledgement that is never
   remembered between outcomes. A summary lists source, goal, format, and
   provider; all selected sources are listed. A provider load failure shows a retry state.

## Outcomes

- The list shows newest first with status badge, progress while active,
  provider, time, and the source names ("Lecture + 2 more" for several).
- Selecting an outcome moves focus to the detail heading.
- **Output is never hidden.** Sections whose evidence ids all resolve render as
  verified, with seek buttons. If evidence is missing or unknown, the sections
  still render under a separate "Evidence not fully verified" warning and the
  affected sections say what is missing. An artifact that is not in the sections
  format is shown as pretty-printed JSON. **Download JSON** is always offered
  while an output exists (also for failed or cancelled outcomes that kept one);
  **Download Markdown** is offered when the artifact has readable sections.
  The Transcript and Evidence tabs stay available.
- Detail actions: **Cancel outcome** (while active), **Retry outcome** (failed
  or cancelled), **Delete** (not offered while active; the API also refuses with `RESOURCE_IN_USE`; removes the outcome, its output,
  and its transcript evidence, but not the source).

| State                | Guidance                                                              | Controls                |
| -------------------- | --------------------------------------------------------------------- | ----------------------- |
| Loading              | Names the resource being loaded.                                      |                         |
| Empty                | Explains the next step (use New outcome on this page / add a source). | New outcome             |
| Load error           | Message from the API and a retry.                                     | Retry                   |
| Polling error        | "Live updates paused", last known data kept.                          | Retry                   |
| Queued / running     | Progress bar, percent, stage list.                                    | Cancel (confirm dialog) |
| Completed            | Output, transcript, evidence tabs.                                    | Seek timestamps, Delete |
| Failed               | Error text and recovery guidance.                                     | Retry, Delete (dialogs) |
| Cancelled            | Partial results are not kept.                                         | Retry, Delete (dialogs) |
| Malformed output     | Output without valid evidence references is hidden with a note.       | Retry                   |
| No output / no media | Distinct from loading; says what to do.                               | Retry                   |

Cancel focuses **Keep running**; Delete focuses **Keep outcome**. Retry creates
a new outcome with the same settings and, for external providers, asks for
acknowledgement again.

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
- A result opens its outcome on the Transcript tab, highlights and scrolls to the
  cited segment, and cues the player without autoplaying. Results without an
  outcome open the source in Sources.
- Press `/` anywhere outside a field or dialog to open Search and focus its field.

## Accessibility

- Skip link to `<main>`; one `h1` per view (the workspace name is an eyebrow
  above it), `h2` per panel. The `h1` takes focus on navigation.
- The sidebar is an `aside` with a labelled `nav`; the current section has
  `aria-current="page"`.
- Native `<dialog>` modals: focus trap, Escape and backdrop close (blocked while
  a request is running), focus returns to the opener. After a delete the opener no
  longer exists, so focus moves to the view heading.
- Tabs use roving tabindex with arrow, Home and End keys.
- Status is always text plus glyph, never color alone. Errors use `role="alert"`;
  info and success use `role="status"`.
- Visible 3px focus ring, reduced-motion support, form errors tied with
  `aria-describedby`.

## Design tokens

Use the green/neutral palette and the shared spacing, radii, status, and focus
styles from `apps/admin/src/styles.css`. Extend those tokens rather than adding
one-off visual scales.
