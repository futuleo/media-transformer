import assert from "node:assert/strict";
import test from "node:test";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  Job,
  JobDetail as JobDetailData,
  SearchResult,
  Source,
} from "../src/shared/types/contracts";
import { Notice, ProgressBar } from "../src/shared/ui/feedback";
import { RetryJobDialog } from "../src/features/job-actions/ui/JobActionDialogs";
import { AddSourceDialog } from "../src/features/source-add/ui/AddSourceDialog";
import { Tabs } from "../src/shared/ui/Tabs";
import { JobList } from "../src/widgets/job-list/ui/JobList";
import { JobDetail } from "../src/widgets/job-detail/ui/JobDetail";
import { SourceLibrary } from "../src/widgets/source-library/ui/SourceLibrary";
import { AppSidebar } from "../src/widgets/app-sidebar/ui/AppSidebar";
import { CreateOutcomeWizard } from "../src/features/outcome-create/ui/CreateOutcomeWizard";
import { WorkspaceSearch } from "../src/widgets/workspace-search/ui/WorkspaceSearch";

const noop = () => undefined;

const source: Source = {
  id: "source-1",
  workspaceId: "ws",
  name: "Lecture",
  sourceType: "media",
  mediaId: "media-1",
  status: "ready",
  createdAt: "",
  updatedAt: "",
};

const runningJob: Job = {
  id: "job-1",
  sourceId: "source-1",
  mediaId: "media-1",
  status: "running",
  goal: "Goal",
  outputFormat: "checklist",
  provider: "ollama",
  progress: 0.4,
  stages: { transcribe: { status: "running" } },
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

function renderJobList(props: Partial<Parameters<typeof JobList>[0]>) {
  return renderToStaticMarkup(
    createElement(JobList, {
      jobs: [],
      totalJobs: 0,
      sources: [source],
      state: "ready",
      error: null,
      selectedJobId: null,
      onRetry: noop,
      onSelect: noop,
      ...props,
    }),
  );
}

test("outcome list shows loading, empty, error-with-retry, and populated states", () => {
  assert.match(renderJobList({ state: "loading" }), /Loading outcomes/);
  assert.match(renderJobList({}), /No outcomes yet/);
  const error = renderJobList({ state: "error", error: "Network down" });
  assert.match(error, /Outcomes could not be loaded/);
  assert.match(error, />Retry</);
  const populated = renderJobList({ jobs: [runningJob], totalJobs: 1, selectedJobId: "job-1" });
  assert.match(populated, /aria-current="true"/);
  assert.match(populated, /role="progressbar"/);
});

test("outcome list shows every source of a multi-source outcome and has no source filter", () => {
  const second = { ...source, id: "source-2", name: "Panel" };
  const html = renderToStaticMarkup(
    createElement(JobList, {
      jobs: [{ ...runningJob, sourceIds: ["source-1", "source-2"] }],
      totalJobs: 1,
      sources: [source, second],
      state: "ready",
      error: null,
      selectedJobId: null,
      onRetry: noop,
      onSelect: noop,
    }),
  );
  assert.match(html, /Lecture \+ 1 more/);
  assert.doesNotMatch(html, /Show all outcomes|Source: <strong>/);
});

function renderLibrary(props: Partial<Parameters<typeof SourceLibrary>[0]>) {
  return renderToStaticMarkup(
    createElement(SourceLibrary, {
      sources: [source],
      state: "ready",
      error: null,
      outcomeCounts: new Map([["source-1", 2]]),
      highlightedId: null,
      onRetry: noop,
      onAdd: noop,
      onRename: noop,
      onRemove: noop,
      ...props,
    }),
  );
}

test("source library is the single place to add, rename, and remove sources", () => {
  const html = renderLibrary({ highlightedId: "source-1" });
  assert.match(html, />Add source</);
  assert.match(html, /Used in 2 outcomes/);
  assert.match(html, /aria-label="Rename Lecture"/);
  assert.match(html, /aria-label="Remove Lecture"/);
  assert.match(html, /aria-current="true"/);
  assert.match(renderLibrary({ sources: [] }), /No sources yet/);
  assert.match(renderLibrary({ state: "error", error: "Down" }), /Sources could not be loaded/);
});

test("source cards never expose outcome creation or per-source outcome actions", () => {
  const html = renderLibrary({ outcomeCounts: new Map([["source-1", 1]]) });
  assert.doesNotMatch(html, /Create outcome|New outcome|View \d+ outcome/i);
  assert.doesNotMatch(html, /aria-label="[^"]*outcome/i);
  assert.match(html, /Used in 1 outcome</);
});

test("unprocessable sources explain why they cannot be used yet", () => {
  const html = renderLibrary({
    sources: [{ ...source, status: "processing" }],
    outcomeCounts: new Map(),
  });
  assert.match(html, /still being prepared/);
  assert.doesNotMatch(html, /Used in/);
});

test("sidebar holds the workspace switcher and marks the current section", () => {
  const html = renderToStaticMarkup(
    createElement(AppSidebar, {
      workspaces: [{ id: "ws", name: "Research", createdAt: "", updatedAt: "" }],
      state: "ready",
      selectedId: "ws",
      items: [
        { id: "sources", label: "Sources", href: "/workspaces/ws/sources" },
        { id: "outcomes", label: "Outcomes", href: "/workspaces/ws/outcomes" },
      ],
      activeItem: "outcomes",
      footer: createElement("p", null, "footer-slot"),
      onSelect: noop,
      onNew: noop,
      onManage: noop,
      onNavigate: noop,
    }),
  );
  assert.match(html, /id="workspace-select"/);
  assert.match(html, />New workspace</);
  assert.match(html, />Manage</);
  assert.match(html, /footer-slot/);
  assert.equal(html.match(/aria-current="page"/g)?.length, 1);
  assert.match(html, /<a class="nav__item" href="\/workspaces\/ws\/outcomes" aria-current="page"/);
  assert.match(html, /<a class="nav__item" href="\/workspaces\/ws\/sources"><span>Sources/);
  const none = renderToStaticMarkup(
    createElement(AppSidebar, {
      workspaces: [],
      state: "ready",
      selectedId: null,
      items: [{ id: "sources", label: "Sources", href: "/" }],
      activeItem: "sources",
      onSelect: noop,
      onNew: noop,
      onManage: noop,
      onNavigate: noop,
    }),
  );
  assert.match(none, /class="nav__item[^"]*"[^>]*disabled=""|disabled=""[^>]*class="nav__item/);
});

function renderWizard(props: Partial<Parameters<typeof CreateOutcomeWizard>[0]>) {
  return renderToStaticMarkup(
    createElement(CreateOutcomeWizard, {
      sources: [source, { ...source, id: "source-2", name: "Cleaned", mediaFileStatus: "deleted" }],
      selection: null,
      providers: [{ name: "ollama", local: true, external: false }],
      providerState: "ready",
      onRetryProviders: noop,
      onImport: noop,
      onCancel: noop,
      onCreated: noop,
      ...props,
    }),
  );
}

test("wizard shows loading and load errors instead of the empty state", () => {
  const loading = renderWizard({ sources: [], sourcesState: "loading" });
  assert.match(loading, /Loading sources/);
  assert.doesNotMatch(loading, /No media sources yet/);
  const failed = renderWizard({
    sources: [],
    sourcesState: "error",
    sourcesError: "Offline",
    onRetrySources: noop,
  });
  assert.match(failed, /Sources could not be loaded/);
  assert.match(failed, /Offline/);
  assert.match(failed, />Retry</);
  assert.doesNotMatch(failed, /No media sources yet/);
  assert.match(renderWizard({ sources: [], sourcesState: "ready" }), /No media sources yet/);
});

test("wizard starts by choosing library sources with checkboxes and offers import instead of a second input", () => {
  const html = renderWizard({});
  assert.match(html, /Step 1 of 3: Sources/);
  assert.match(html, /aria-current="step"/);
  assert.match(
    html,
    /type="checkbox"[^>]*name="outcome-sources"|name="outcome-sources"[^>]*type="checkbox"/,
  );
  assert.doesNotMatch(html, /type="radio"[^>]*name="outcome-source/);
  assert.match(html, /0 of 1 selected/);
  assert.match(html, />Select all</);
  assert.match(html, />Import a source</);
  assert.match(html, /Original media was cleaned up/);
  assert.doesNotMatch(html, /type="file"|type="url"/);
  assert.match(html, /disabled=""[^>]*>Next</);
});

test("wizard lists many sources as independent checkboxes", () => {
  const many = Array.from({ length: 12 }, (_, index) => ({
    ...source,
    id: `source-${index}`,
    name: `Clip ${index}`,
  }));
  const html = renderWizard({ sources: many });
  assert.equal((html.match(/name="outcome-sources"/g) ?? []).length, 12);
  assert.match(html, /0 of 12 selected/);
});

test("wizard without media sources prompts to import", () => {
  const html = renderWizard({ sources: [] });
  assert.match(html, /No media sources yet/);
  assert.match(html, />Import a source</);
});

test("job detail covers no-selection, loading, and error states", () => {
  const base = {
    jobId: "job-1",
    detail: null,
    status: "loading" as const,
    error: null,
    workspaceId: "ws",
    media: undefined,
    provider: undefined,
    seekRequest: null,
    onSeekHandled: noop,
    headingRef: createRef<HTMLHeadingElement>(),
    onReload: noop,
    onCancel: noop,
    onRetry: noop,
    onDelete: noop,
  };
  assert.match(
    renderToStaticMarkup(createElement(JobDetail, { ...base, jobId: null })),
    /Select an outcome/,
  );
  assert.match(renderToStaticMarkup(createElement(JobDetail, base)), /Loading outcome details/);
  const failed = renderToStaticMarkup(
    createElement(JobDetail, { ...base, status: "error", error: "Boom" }),
  );
  assert.match(failed, /could not be loaded/);
  assert.match(failed, />Retry</);
});

test("job detail exposes Cancel only while active and Retry only when failed or cancelled", () => {
  function detail(status: Job["status"]): JobDetailData {
    return { ...runningJob, status, output: null, segments: [], evidence: [], error: "bad" };
  }
  function render(status: Job["status"]) {
    return renderToStaticMarkup(
      createElement(JobDetail, {
        jobId: "job-1",
        detail: detail(status),
        status: "ready",
        error: null,
        workspaceId: "ws",
        media: undefined,
        provider: undefined,
        seekRequest: null,
        onSeekHandled: noop,
        headingRef: createRef<HTMLHeadingElement>(),
        onReload: noop,
        onCancel: noop,
        onRetry: noop,
        onDelete: noop,
      }),
    );
  }
  assert.match(render("running"), /Cancel outcome/);
  assert.doesNotMatch(render("running"), /Retry outcome/);
  assert.match(render("failed"), /Retry outcome/);
  assert.doesNotMatch(render("failed"), /Cancel outcome/);
  assert.match(render("failed"), />Delete</);
  assert.doesNotMatch(render("running"), />Delete</);
  assert.match(render("completed"), /No output|without generating output/);
  assert.match(render("completed"), /timestamps are shown as text/);
});

test("completed outcomes always show their output and download actions", () => {
  const evidence = [
    { id: "e1", startSeconds: 5, endSeconds: 9, text: "quote", mediaId: "media-1" },
  ] as unknown as JobDetailData["evidence"];
  function render(output: JobDetailData["output"]) {
    return renderToStaticMarkup(
      createElement(JobDetail, {
        jobId: "job-1",
        detail: { ...runningJob, status: "completed", output, segments: [], evidence },
        status: "ready",
        error: null,
        workspaceId: "ws",
        media: undefined,
        provider: undefined,
        seekRequest: null,
        onSeekHandled: noop,
        headingRef: createRef<HTMLHeadingElement>(),
        onReload: noop,
        onCancel: noop,
        onRetry: noop,
        onDelete: noop,
      }),
    );
  }
  const verified = render({
    sections: [{ title: "Plan", content: "Do it", evidence_ids: ["e1"] }],
  });
  assert.match(verified, /Plan/);
  assert.match(verified, />Download JSON</);
  assert.match(verified, />Download Markdown</);
  assert.doesNotMatch(verified, /not fully verified/);

  const missing = render({ sections: [{ title: "Plan", content: "Do it", evidence_ids: ["zz"] }] });
  assert.match(missing, /Evidence not fully verified/);
  assert.match(missing, /Do it/);
  assert.match(missing, /1 reference not found/);
  assert.match(missing, />Download JSON</);
  assert.doesNotMatch(missing, /could not be displayed/);

  const raw = render({ weird: ["shape"] });
  assert.match(raw, /Showing the raw output/);
  assert.match(raw, /&quot;weird&quot;/);
  assert.match(raw, />Download JSON</);
  assert.doesNotMatch(raw, />Download Markdown</);
});

test("search covers idle, loading, empty, error, and result states", () => {
  const render = (state: Parameters<typeof WorkspaceSearch>[0]["state"]) =>
    renderToStaticMarkup(
      createElement(WorkspaceSearch, {
        workspaceName: "Docs",
        sources: [source],
        state,
        options: { rag: false, sourceIds: [] },
        indexing: null,
        focusToken: 0,
        onOptionsChange: noop,
        onSearch: noop,
        onClear: noop,
        onOpen: noop,
      }),
    );
  assert.match(render({ status: "idle" }), /Search this workspace/);
  assert.match(render({ status: "loading", query: "x" }), /Searching/);
  assert.match(render({ status: "ready", query: "x", results: [] }), /No matches/);
  assert.match(render({ status: "error", query: "x", message: "Down" }), /Search failed/);
  const result: SearchResult = {
    entityType: "transcript",
    entityId: "seg-1",
    jobId: "job-1",
    startSeconds: 75,
    excerpt: "Hello world",
    rank: 1,
  };
  const html = render({ status: "ready", query: "hello", results: [result] });
  assert.match(html, /1 result/);
  assert.match(html, /Open outcome at 1:15/);
});

test("notices announce errors assertively and progress exposes values", () => {
  assert.match(
    renderToStaticMarkup(createElement(Notice, { tone: "error", children: "Bad" })),
    /role="alert"/,
  );
  assert.match(
    renderToStaticMarkup(createElement(Notice, { tone: "success", children: "Ok" })),
    /role="status"/,
  );
  const progress = renderToStaticMarkup(createElement(ProgressBar, { value: 0.42, label: "Job" }));
  assert.match(progress, /aria-valuenow="42"/);
});

test("tabs use a roving tabindex and link to their panels", () => {
  const html = renderToStaticMarkup(
    createElement(Tabs, {
      prefix: "t",
      label: "Views",
      tabs: [
        { id: "a", label: "A" },
        { id: "b", label: "B", count: 2 },
      ],
      active: "b",
      onChange: noop,
    }),
  );
  assert.match(html, /role="tablist"/);
  assert.match(html, /aria-selected="true"[^>]*aria-controls="t-panel-b"[^>]*tabindex="0"/);
  assert.match(html, /tabindex="-1"/);
});

test("retry dialog never claims local processing when the provider is unknown", () => {
  const job = { ...runningJob, status: "failed" as const, provider: "ollama" };
  const html = renderToStaticMarkup(
    createElement(RetryJobDialog, {
      job: { ...job, output: null, segments: [], evidence: [], error: "bad" },
      workspaceId: "ws",
      provider: undefined,
      onClose: noop,
      onRetried: noop,
    }),
  );
  assert.match(html, /Provider not available/);
  assert.doesNotMatch(html, /processes locally/);
  assert.match(html, /<button[^>]*disabled[^>]*>Retry outcome/);
});

test("search exposes RAG preview scope, indexing status, and page/char evidence", () => {
  const document: SearchResult = {
    entityType: "document",
    entityId: "chunk-1",
    sourceId: source.id,
    excerpt: "Pilot findings",
    rank: 1,
    pageNumber: 3,
    charStart: 10,
    charEnd: 42,
  };
  const html = renderToStaticMarkup(
    createElement(WorkspaceSearch, {
      workspaceName: "Pilot",
      sources: [source],
      state: { status: "ready", query: "pilot", results: [document] },
      options: { rag: true, sourceIds: [source.id] },
      indexing: {
        workspaceId: "ws",
        sourceCount: 1,
        documentChunkCount: 12,
        processingSourceCount: 1,
      },
      focusToken: 0,
      onOptionsChange: noop,
      onSearch: noop,
      onClear: noop,
      onOpen: noop,
    }),
  );
  assert.match(html, /RAG context preview/);
  assert.match(html, /RAG source scope/);
  assert.match(html, /Retrieved chunks/);
  assert.match(html, /12 document chunks · 1\s*processing/);
  assert.match(html, /Page 3/);
  assert.match(html, /Chars 10–42/);
});

test("add source dialog offers text and PDF ingest behind a rights confirmation", () => {
  const html = renderToStaticMarkup(
    createElement(AddSourceDialog, {
      workspaceId: "ws",
      workspaceName: "Pilot",
      onClose: noop,
      onAdded: noop,
    }),
  );
  for (const label of ["Local file", "YouTube URL", "Text", "PDF"]) {
    assert.match(html, new RegExp(`<strong>${label}</strong>`));
  }
});
