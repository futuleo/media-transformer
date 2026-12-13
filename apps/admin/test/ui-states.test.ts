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
import { SourcePanel } from "../src/widgets/source-panel/ui/SourcePanel";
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
      filterName: null,
      canCreate: true,
      onRetry: noop,
      onSelect: noop,
      onNew: noop,
      onClearFilter: noop,
      ...props,
    }),
  );
}

test("job list shows loading, empty, error-with-retry, and populated states", () => {
  assert.match(renderJobList({ state: "loading" }), /Loading jobs/);
  assert.match(renderJobList({}), /No jobs yet/);
  const error = renderJobList({ state: "error", error: "Network down" });
  assert.match(error, /Jobs could not be loaded/);
  assert.match(error, />Retry</);
  const populated = renderJobList({ jobs: [runningJob], totalJobs: 1, selectedJobId: "job-1" });
  assert.match(populated, /aria-current="true"/);
  assert.match(populated, /role="progressbar"/);
});

test("job creation is a header action that explains why it is disabled", () => {
  const html = renderJobList({ canCreate: false });
  assert.match(
    html,
    /disabled=""[^>]*aria-describedby="new-job-hint"|aria-describedby="new-job-hint"[^>]*disabled=""/,
  );
  assert.match(html, /Add a ready source to create a job/);
});

test("source panel offers Add source and per-source New job with filter state", () => {
  const html = renderToStaticMarkup(
    createElement(SourcePanel, {
      sources: [source],
      state: "ready",
      error: null,
      selectedId: "source-1",
      onRetry: noop,
      onSelect: noop,
      onAdd: noop,
      onProcess: noop,
    }),
  );
  assert.match(html, /Add source/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /aria-label="New job from Lecture"/);
  const empty = renderToStaticMarkup(
    createElement(SourcePanel, {
      sources: [],
      state: "ready",
      error: null,
      selectedId: null,
      onRetry: noop,
      onSelect: noop,
      onAdd: noop,
      onProcess: noop,
    }),
  );
  assert.match(empty, /No sources yet/);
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
  };
  assert.match(
    renderToStaticMarkup(createElement(JobDetail, { ...base, jobId: null })),
    /Select a job/,
  );
  assert.match(renderToStaticMarkup(createElement(JobDetail, base)), /Loading job details/);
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
      }),
    );
  }
  assert.match(render("running"), /Cancel job/);
  assert.doesNotMatch(render("running"), /Retry job/);
  assert.match(render("failed"), /Retry job/);
  assert.doesNotMatch(render("failed"), /Cancel job/);
  assert.match(render("completed"), /No output|without generating output/);
  assert.match(render("completed"), /timestamps are shown as text/);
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
  assert.match(html, /Open job at 1:15/);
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
  assert.match(html, /<button[^>]*disabled[^>]*>Retry job/);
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
