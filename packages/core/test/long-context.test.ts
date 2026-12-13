import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_LONG_CONTEXT_POLICY,
  LongContextConfigError,
  OVERVIEW_PROMPT_HEADER,
  PromptOutputValidationError,
  SQLiteStore,
  createOverviewContext,
  estimateTokens,
  evidenceCatalogFor,
  planLongContext,
  resolveLongContextPolicy,
  runMediaJob,
  selectBoundedEvidence,
} from "../src/index.js";
import type {
  ChatProvider,
  Evidence,
  SectionSummary,
  TranscriptSegment,
  Transcriber,
} from "../src/types.js";

const THIRTY_HOURS = 30 * 3600;

function temporaryStore(t: test.TestContext, name: string): SQLiteStore {
  const directory = mkdtempSync(join(tmpdir(), `media-transformer-${name}-`));
  const store = new SQLiteStore(join(directory, "test.db"));
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return store;
}

test("long-context policy reads environment overrides and rejects invalid values", () => {
  assert.deepEqual(resolveLongContextPolicy({}), {
    contextTokens: 8192,
    outputTokens: 2048,
    longMediaSeconds: 7200,
  });
  assert.deepEqual(
    resolveLongContextPolicy({
      MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS: "131072",
      MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS: "4096",
      MEDIA_TRANSFORMER_LONG_MEDIA_SECONDS: "14400",
    }),
    { contextTokens: 131072, outputTokens: 4096, longMediaSeconds: 14400 },
  );
  for (const env of [
    { MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS: "8k" },
    { MEDIA_TRANSFORMER_LONG_MEDIA_SECONDS: "0" },
    { MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS: "-1" },
    {
      MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS: "4096",
      MEDIA_TRANSFORMER_PROVIDER_OUTPUT_TOKENS: "4096",
    },
  ]) {
    assert.throws(() => resolveLongContextPolicy(env), LongContextConfigError);
  }
});

test("dual threshold activates hierarchy on prompt budget or duration only", () => {
  const templateChars = 4305;
  const base = { transcriptChars: 0, evidenceCount: 0, templateChars };
  // 8192 - 2048 - ceil(4305 / 3) = 4709 evidence tokens = 14127 catalog chars.
  const short = planLongContext({ ...base, durationSeconds: 600, catalogChars: 14127 });
  assert.equal(short.mode, "full-catalog");
  assert.deepEqual(short.reasons, []);
  assert.equal(short.evidenceBudgetTokens, 4709);
  assert.equal(short.evidenceBudgetChars, 14127);
  assert.equal(short.overviewBudgetChars, 0);

  const dense = planLongContext({ ...base, durationSeconds: 900, catalogChars: 14128 });
  assert.equal(dense.mode, "hierarchical");
  assert.deepEqual(dense.reasons, ["prompt-budget"]);
  assert.equal(dense.overviewBudgetChars, 3531);
  assert.equal(dense.evidenceBudgetChars, 14127 - 3531 - OVERVIEW_PROMPT_HEADER.length);

  const sparse = planLongContext({ ...base, durationSeconds: THIRTY_HOURS, catalogChars: 9000 });
  assert.deepEqual(sparse.reasons, ["duration"]);

  // About 92,600 catalog chars per hour of dense speech: 30 hours ~ 926k tokens.
  const thirtyHours = planLongContext({
    ...base,
    durationSeconds: THIRTY_HOURS,
    catalogChars: 92_630 * 30,
  });
  assert.deepEqual(thirtyHours.reasons, ["prompt-budget", "duration"]);
  assert.equal(thirtyHours.catalogTokens, 926_300);

  const wide = { ...DEFAULT_LONG_CONTEXT_POLICY, contextTokens: 131072 };
  assert.equal(
    planLongContext({ ...base, durationSeconds: 3600, catalogChars: 92_630 }, wide).mode,
    "full-catalog",
  );
  assert.throws(
    () =>
      planLongContext(
        { ...base, durationSeconds: 60, catalogChars: 10 },
        { ...DEFAULT_LONG_CONTEXT_POLICY, contextTokens: 3000 },
      ),
    LongContextConfigError,
  );
});

test("30-hour overview is bounded and spans the whole timeline with time labels", () => {
  const sections: SectionSummary[] = Array.from({ length: 1500 }, (_, index) => ({
    id: `section:${index}`,
    workspaceId: "workspace",
    sourceId: "source",
    documentId: "document",
    sectionIndex: index,
    summary: `Section ${index} ${"topic ".repeat(150)}`.trim(),
    contentHash: `hash-${index}`,
    chunkStartIndex: index * 12,
    chunkEndIndex: index * 12 + 11,
    startSeconds: index * 72,
    endSeconds: (index + 1) * 72,
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
  for (const maxChars of [8000, 3531]) {
    const overview = createOverviewContext(sections, maxChars);
    const lines = overview.split("\n");
    assert.ok(overview.length <= maxChars);
    assert.ok(lines.length > 10);
    assert.ok(lines.every((line) => /^\[\d+\.\d-\d+\.\d+s\] /.test(line)));
    assert.ok(lines[0].startsWith("[0.0-"));
    assert.ok(lines[lines.length - 1].includes(`-${THIRTY_HOURS}.0s] `));
    assert.ok(overview.includes("Section 0 "));
  }
  assert.equal(
    createOverviewContext(sections.slice(0, 2)),
    `[0.0-72.0s] ${sections[0].summary}\n[72.0-144.0s] ${sections[1].summary}`,
  );
});

test("bounded evidence selection keeps relevant and timeline-covering original evidence", () => {
  const evidence: Evidence[] = Array.from({ length: 3600 }, (_, index) => ({
    id: `ev:job:${String(index + 1).padStart(5, "0")}`,
    mediaId: "media",
    jobId: "job",
    startSeconds: index * 30,
    endSeconds: index * 30 + 29,
    excerpt:
      index === 3500
        ? "The kubernetes rollback decision was approved."
        : `Routine agenda item ${index} ${"filler ".repeat(60)}`,
    confidence: 1,
  }));
  const budget = 10_000;
  const selected = selectBoundedEvidence(evidence, "Explain the kubernetes rollback", budget);
  const catalog = evidenceCatalogFor(selected).join("\n");
  assert.ok(catalog.length <= budget);
  assert.ok(selected.length >= 16 && selected.length < 100);
  assert.ok(selected.some((item) => item.id === "ev:job:03501"));
  assert.equal(selected[0].id, "ev:job:00001");
  assert.ok((selected[selected.length - 1].startSeconds ?? 0) >= 100_000);
  for (let index = 1; index < selected.length; index += 1) {
    assert.ok((selected[index].startSeconds ?? 0) > (selected[index - 1].startSeconds ?? 0));
  }
  assert.ok(selected.every((item) => evidence.includes(item)));
  assert.deepEqual(
    selectBoundedEvidence(evidence.slice(0, 3), "anything", budget),
    evidence.slice(0, 3),
  );
});

function denseThirtyHourTranscriber(mediaId: string): Transcriber {
  return {
    async transcribe(): Promise<TranscriptSegment[]> {
      return Array.from({ length: 3600 }, (_, index) => ({
        id: `segment-${index}`,
        mediaId,
        startSeconds: index * 30,
        endSeconds: index * 30 + 29,
        text:
          index === 3500
            ? "The kubernetes rollback decision was approved by the platform team."
            : `Routine agenda item ${index} covers ${"filler words ".repeat(33)}`.trim(),
      }));
    },
  };
}

function citingProvider(
  pick: (prompt: string) => string,
  onPrompt: (prompt: string) => void,
): ChatProvider {
  return {
    name: "fake",
    async complete(prompt: string) {
      onPrompt(prompt);
      const line = pick(prompt);
      const match = /^\[([^\]]+)\] ([\d.]+)-([\d.]+)s: /.exec(line);
      assert.ok(match, `catalog line not found: ${line}`);
      const citation = {
        evidenceId: match[1],
        startSeconds: Number(match[2]),
        endSeconds: Number(match[3]),
      };
      const claim = { statement: "The rollback decision was approved.", citations: [citation] };
      return JSON.stringify({
        schemaVersion: "1.0",
        format: "summary",
        title: "Rollback",
        claims: [claim],
        summary: claim,
        decisions: [],
        openQuestions: [],
        timeline: [],
      });
    },
  };
}

test("30-hour job keeps the full transcript out of the prompt and reuses persisted summaries", async (t) => {
  const store = temporaryStore(t, "thirty-hour");
  const now = new Date().toISOString();
  store.createWorkspace({ id: "workspace-long", name: "Long", createdAt: now, updatedAt: now });
  store.addMedia({
    id: "media-long",
    workspaceId: "workspace-long",
    originalName: "marathon.mp4",
    path: "/tmp/marathon.mp4",
    sha256: "marathon",
    durationSeconds: THIRTY_HOURS,
    createdAt: now,
  });
  store.createSource({
    id: "source-long",
    workspaceId: "workspace-long",
    name: "Marathon",
    sourceType: "media",
    mediaId: "media-long",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  for (const id of ["job-long-1", "job-long-2", "job-long-3", "job-long-4", "job-long-5"]) {
    store.addJob({
      id,
      workspaceId: "workspace-long",
      sourceId: "source-long",
      mediaId: "media-long",
      status: "queued",
      goal: "Explain the kubernetes rollback decision",
      outputFormat: "summary",
      provider: "fake",
      progress: 0,
      stages: {},
      createdAt: now,
      updatedAt: now,
    });
  }
  const policy = { ...DEFAULT_LONG_CONTEXT_POLICY };
  let prompt = "";
  const relevantLine = (text: string): string =>
    text
      .split("\n")
      .find((line) => line.startsWith("[ev:") && line.includes("kubernetes rollback")) ?? "";
  await runMediaJob(
    store,
    "job-long-1",
    denseThirtyHourTranscriber("media-long"),
    citingProvider(relevantLine, (value) => (prompt = value)),
    { contextPolicy: policy },
  );

  const job = store.getJob("job-long-1");
  assert.equal(job?.status, "completed");
  assert.equal(job?.stages.context.mode, "hierarchical");
  assert.deepEqual(job?.stages.context.reasons, ["prompt-budget", "duration"]);
  assert.equal(job?.stages.summarize.status, "completed");
  assert.equal(job?.stages.summarize.reused, false);
  assert.ok(estimateTokens(prompt) <= policy.contextTokens - policy.outputTokens);
  const [catalog, overview] = prompt.split(OVERVIEW_PROMPT_HEADER);
  const catalogLines = catalog.split("\n").filter((line) => line.startsWith("[ev:job-long-1:"));
  assert.ok(catalogLines.length >= 16 && catalogLines.length < 100);
  assert.ok(catalogLines.some((line) => line.includes("kubernetes rollback")));
  assert.equal(store.listEvidence("media-long").length, 3600);
  const overviewLines = overview.split("\n");
  assert.ok(overviewLines[0].startsWith("[0.0-"));
  assert.ok(overviewLines[overviewLines.length - 1].includes("-107999.0s] "));
  assert.equal(store.listSectionSummaries("document:media-long").length, 300);
  assert.ok((store.getDocumentOverview("document:media-long")?.overview.length ?? 0) <= 8000);

  await assert.rejects(
    runMediaJob(
      store,
      "job-long-2",
      denseThirtyHourTranscriber("media-long"),
      citingProvider(
        () => "[ev:job-long-2:00002] 30.0-59.0s: unseen",
        () => undefined,
      ),
      { contextPolicy: policy },
    ),
    PromptOutputValidationError,
  );
  const retry = store.getJob("job-long-2");
  assert.equal(retry?.status, "failed");
  assert.equal(retry?.stages.summarize.reused, true);
  const chunkCount = store.listNormalizedChunks("document:media-long").length;
  assert.equal(store.listChunkSummaries("document:media-long").length, chunkCount);

  await assert.rejects(
    runMediaJob(
      store,
      "job-long-3",
      { transcribe: async () => [] },
      citingProvider(
        () => "",
        () => undefined,
      ),
      { contextPolicy: policy },
    ),
  );
  assert.equal(store.listNormalizedChunks("document:media-long").length, 0);
  await runMediaJob(
    store,
    "job-long-4",
    denseThirtyHourTranscriber("media-long"),
    citingProvider(relevantLine, () => undefined),
    { contextPolicy: { contextTokens: 2_000_000, outputTokens: 2048, longMediaSeconds: 200_000 } },
  );
  assert.equal(store.getJob("job-long-4")?.stages.summarize.status, "skipped");
  assert.equal(store.listNormalizedChunks("document:media-long").length, chunkCount);
  await runMediaJob(
    store,
    "job-long-5",
    denseThirtyHourTranscriber("media-long"),
    citingProvider(relevantLine, () => undefined),
    { contextPolicy: policy },
  );
  assert.equal(store.getJob("job-long-5")?.stages.summarize.reused, false);
  assert.equal(store.listChunkSummaries("document:media-long").length, chunkCount);
});

test("short media skips summaries and sends the complete evidence catalog", async (t) => {
  const store = temporaryStore(t, "short-media");
  const now = new Date().toISOString();
  store.createWorkspace({ id: "workspace-short", name: "Short", createdAt: now, updatedAt: now });
  store.addMedia({
    id: "media-short",
    workspaceId: "workspace-short",
    originalName: "clip.mp4",
    path: "/tmp/clip.mp4",
    sha256: "clip",
    durationSeconds: 120,
    createdAt: now,
  });
  store.createSource({
    id: "source-short",
    workspaceId: "workspace-short",
    name: "Clip",
    sourceType: "media",
    mediaId: "media-short",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  store.addJob({
    id: "job-short",
    workspaceId: "workspace-short",
    sourceId: "source-short",
    mediaId: "media-short",
    status: "queued",
    goal: "Explain the kubernetes rollback decision",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  const texts = [
    "Opening remarks.",
    "The kubernetes rollback decision was approved.",
    "Closing remarks.",
  ];
  let prompt = "";
  await runMediaJob(
    store,
    "job-short",
    {
      async transcribe() {
        return texts.map((text, index) => ({
          id: `segment-${index}`,
          mediaId: "media-short",
          startSeconds: index * 40,
          endSeconds: index * 40 + 30,
          text,
        }));
      },
    },
    citingProvider(
      (value) =>
        value.split("\n").find((line) => line.startsWith("[ev:") && line.includes("kubernetes")) ??
        "",
      (value) => (prompt = value),
    ),
    { contextPolicy: { ...DEFAULT_LONG_CONTEXT_POLICY } },
  );
  const job = store.getJob("job-short");
  assert.equal(job?.status, "completed");
  assert.equal(job?.stages.context.mode, "full-catalog");
  assert.deepEqual(job?.stages.summarize, { status: "skipped", reason: "below-threshold" });
  assert.ok(texts.every((text) => prompt.includes(text)));
  assert.ok(!prompt.includes(OVERVIEW_PROMPT_HEADER));
  assert.deepEqual(store.listSectionSummaries("document:media-short"), []);
  assert.equal(store.getDocumentOverview("document:media-short"), undefined);

  store.addJob({
    id: "job-short-tiny",
    workspaceId: "workspace-short",
    sourceId: "source-short",
    mediaId: "media-short",
    status: "queued",
    goal: "Explain the kubernetes rollback decision",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  await assert.rejects(
    runMediaJob(
      store,
      "job-short-tiny",
      {
        async transcribe() {
          return [{ id: "s", mediaId: "media-short", startSeconds: 0, endSeconds: 30, text: "x" }];
        },
      },
      citingProvider(
        () => "",
        () => undefined,
      ),
      { contextPolicy: { contextTokens: 2048, outputTokens: 1024, longMediaSeconds: 7200 } },
    ),
    LongContextConfigError,
  );
  const tiny = store.getJob("job-short-tiny");
  assert.equal(tiny?.status, "failed");
  assert.equal(tiny?.stages.context.status, "failed");
});

test("long media without a workspace builds an in-memory overview and persists no summaries", async (t) => {
  const store = temporaryStore(t, "cli-long");
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-cli",
    originalName: "cli.mp4",
    path: "/tmp/cli.mp4",
    sha256: "cli",
    durationSeconds: THIRTY_HOURS,
    createdAt: now,
  });
  store.addJob({
    id: "job-cli",
    mediaId: "media-cli",
    status: "queued",
    goal: "Explain the kubernetes rollback decision",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  let prompt = "";
  await runMediaJob(
    store,
    "job-cli",
    {
      async transcribe() {
        return [
          { id: "a", mediaId: "media-cli", startSeconds: 0, endSeconds: 20, text: "Kickoff." },
          {
            id: "b",
            mediaId: "media-cli",
            startSeconds: 107_000,
            endSeconds: 107_020,
            text: "The kubernetes rollback decision was approved.",
          },
        ];
      },
    },
    citingProvider(
      (value) =>
        value.split("\n").find((line) => line.startsWith("[ev:") && line.includes("kubernetes")) ??
        "",
      (value) => (prompt = value),
    ),
    { contextPolicy: { ...DEFAULT_LONG_CONTEXT_POLICY } },
  );
  const job = store.getJob("job-cli");
  assert.equal(job?.status, "completed");
  assert.deepEqual(job?.stages.context.reasons, ["duration"]);
  assert.equal(job?.stages.summarize.persisted, false);
  assert.ok(prompt.includes(`${OVERVIEW_PROMPT_HEADER}[0.0-107020.0s] Kickoff.`));
  assert.equal(store.getDocumentOverview("document:media-cli"), undefined);
});
