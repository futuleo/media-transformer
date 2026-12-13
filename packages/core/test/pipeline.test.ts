import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FORMAT_PROFILES,
  PROMPT_THRESHOLDS,
  PromptOutputValidationError,
  SQLiteStore,
  createPromptPlan,
  createPromptTemplate,
  normalizePdfPages,
  normalizeTextChunks,
  createChunkSummaries,
  createOverviewContext,
  createSectionSummaries,
  deduplicateTranscriptSegments,
  sha256Text,
  parseAndValidatePromptOutput,
  runMediaJob,
} from "../src/index.js";
import type { ChatProvider, Job, Media, TranscriptSegment, Transcriber } from "../src/types.js";

function temporaryStore(testName: string): { store: SQLiteStore; directory: string } {
  const directory = mkdtempSync(join(tmpdir(), `media-transformer-${testName}-`));
  return { store: new SQLiteStore(join(directory, "test.db")), directory };
}

test("job generates a timestamp-linked checklist", async () => {
  const { store } = temporaryStore("pipeline");
  const now = new Date().toISOString();
  const media: Media = {
    id: "media-1",
    originalName: "lesson.mp4",
    path: "/tmp/lesson.mp4",
    sha256: "sha",
    createdAt: now,
  };
  store.addMedia(media);
  const job: Job = {
    id: "job-1",
    mediaId: "media-1",
    status: "queued",
    goal: "Create a checklist",
    outputFormat: "checklist",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  };
  store.addJob(job);

  const transcriber: Transcriber = {
    async transcribe(): Promise<TranscriptSegment[]> {
      return [
        {
          id: "segment-1",
          mediaId: "media-1",
          startSeconds: 12,
          endSeconds: 18.5,
          text: "Install the test dependency.",
        },
      ];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      return JSON.stringify({
        schemaVersion: "1.0",
        format: "checklist",
        title: "Test setup",
        claims: [
          {
            statement: "Install the test dependency.",
            citations: [
              {
                evidenceId: "ev:job-1:00001",
                startSeconds: 12,
                endSeconds: 18.5,
              },
            ],
          },
        ],
        prerequisites: [
          {
            statement: "Install the test dependency.",
            citations: [
              {
                evidenceId: "ev:job-1:00001",
                startSeconds: 12,
                endSeconds: 18,
              },
            ],
          },
        ],
        steps: [
          {
            statement: "Install the test dependency.",
            citations: [
              {
                evidenceId: "ev:job-1:00001",
                startSeconds: 12,
                endSeconds: 18,
              },
            ],
          },
        ],
        verification: [
          {
            statement: "Confirm the test dependency is installed.",
            citations: [
              {
                evidenceId: "ev:job-1:00001",
                startSeconds: 12,
                endSeconds: 18,
              },
            ],
          },
        ],
        mistakes: [],
      });
    },
  };

  const output = await runMediaJob(store, "job-1", transcriber, provider);
  assert.equal(output.format, "checklist");
  assert.equal(store.getJob("job-1")?.status, "completed");
  assert.equal(store.listEvidence("media-1")[0].startSeconds, 12);
  assert.equal(store.listEvidenceForJob("job-1")[0].id, "ev:job-1:00001");
  assert.equal(store.listSegmentsForJob("job-1")[0].id, "job-1:segment-1");
  store.close();
});

test("malformed provider output fails instead of creating an artifact", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-schema-"));
  const store = new SQLiteStore(join(directory, "schema.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-schema",
    originalName: "schema.mp4",
    path: "/tmp/schema.mp4",
    sha256: "sha",
    createdAt: now,
  });
  store.addJob({
    id: "job-schema",
    mediaId: "media-schema",
    status: "queued",
    goal: "Validate output",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  const transcriber: Transcriber = {
    async transcribe(): Promise<TranscriptSegment[]> {
      return [
        {
          id: "segment-schema",
          mediaId: "media-schema",
          startSeconds: 0,
          endSeconds: 1,
          text: "Test",
        },
      ];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      return JSON.stringify({ wrong: "shape" });
    },
  };

  await assert.rejects(
    runMediaJob(store, "job-schema", transcriber, provider),
    /invalid artifact schema|at least one section/,
  );
  assert.equal(store.getOutput("job-schema"), undefined);
  store.close();
});

test("workspace sources and timestamped FTS5 search persist", () => {
  const { store, directory } = temporaryStore("workspace-search");
  const now = new Date().toISOString();
  const workspace = store.ensureDefaultWorkspace();
  store.addMedia({
    id: "media-workspace",
    originalName: "meeting.mp4",
    path: "/tmp/meeting.mp4",
    sha256: "workspace-sha",
    createdAt: now,
  });
  store.addSource({
    id: "source-workspace",
    workspaceId: workspace.id,
    mediaId: "media-workspace",
    name: "Weekly meeting",
    kind: "media",
    tags: ["meeting", "planning"],
    createdAt: now,
    updatedAt: now,
  });
  store.replaceSegments([
    {
      id: "segment-workspace",
      mediaId: "media-workspace",
      startSeconds: 42,
      endSeconds: 48,
      text: "The migration will preserve timestamp evidence.",
    },
  ]);

  assert.deepEqual(
    store.listSources(workspace.id).map((source) => source.tags),
    [["meeting", "planning"]],
  );
  const results = store.search("timestamp evidence", workspace.id);
  assert.equal(results.length, 1);
  assert.equal(results[0].kind, "transcript");
  assert.equal(results[0].startSeconds, 42);
  assert.equal(
    results[0].timestampUrl,
    `/media/media-workspace/file?workspaceId=${encodeURIComponent(workspace.id)}&t=42`,
  );
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

test("cancellation is a persisted compare-and-set", () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-cancel-"));
  const store = new SQLiteStore(join(directory, "cancel.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-cancel",
    originalName: "cancel.mp4",
    path: "/tmp/cancel.mp4",
    sha256: "sha",
    createdAt: now,
  });
  store.addJob({
    id: "job-cancel",
    mediaId: "media-cancel",
    status: "queued",
    goal: "Cancel safely",
    outputFormat: "summary",
    provider: "ollama",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  store.replaceEvidence(
    [
      {
        id: "ev-cancel",
        mediaId: "media-cancel",
        jobId: "job-cancel",
        startSeconds: 0,
        endSeconds: 1,
        excerpt: "stale",
        confidence: 1,
      },
    ],
    "job-cancel",
  );
  assert.equal(store.listEvidenceForJob("job-cancel").length, 1);
  store.replaceEvidence([], "job-cancel");
  assert.equal(store.listEvidenceForJob("job-cancel").length, 0);

  const cancelled = store.cancelJob("job-cancel", "Stopped");
  assert.equal(cancelled?.status, "cancelled");
  assert.equal(store.claimJob("job-cancel"), false);
  assert.equal(store.cancelJob("job-cancel", "Again"), undefined);
  store.close();
});

test("job status and progress persist through the state transition", () => {
  const { store } = temporaryStore("transitions");
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-transition",
    originalName: "transition.mp4",
    path: "/tmp/transition.mp4",
    sha256: "sha-transition",
    createdAt: now,
  });
  store.addJob({
    id: "job-transition",
    mediaId: "media-transition",
    status: "queued",
    goal: "Transition",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: { ingest: { status: "completed" } },
    createdAt: now,
    updatedAt: now,
  });

  store.updateJob("job-transition", {
    status: "running",
    progress: 0.25,
    stages: { ingest: { status: "completed" }, transcribe: { status: "running" } },
  });
  assert.equal(store.getJob("job-transition")?.status, "running");
  assert.equal(store.getJob("job-transition")?.progress, 0.25);

  store.updateJob("job-transition", {
    status: "cancelled",
    progress: 0.25,
    stages: { cancellation: { status: "completed" } },
  });
  const cancelled = store.getJob("job-transition");
  assert.equal(cancelled?.status, "cancelled");
  assert.equal(cancelled?.stages.cancellation.status, "completed");
  store.close();
});

test("segment and evidence replacements are timestamped and transaction-safe", () => {
  const { store } = temporaryStore("sqlite-transaction");
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-sqlite",
    originalName: "sqlite.mp4",
    path: "/tmp/sqlite.mp4",
    sha256: "sha-sqlite",
    createdAt: now,
  });
  store.replaceSegments([
    {
      id: "segment-original",
      mediaId: "media-sqlite",
      startSeconds: 1,
      endSeconds: 2,
      text: "Original",
    },
  ]);

  assert.throws(() =>
    store.replaceSegments([
      {
        id: "segment-new-1",
        mediaId: "media-sqlite",
        startSeconds: 3,
        endSeconds: 4,
        text: "New",
      },
      {
        id: "segment-new-1",
        mediaId: "media-sqlite",
        startSeconds: 5,
        endSeconds: 6,
        text: "Duplicate",
      },
    ]),
  );

  const retained = store.listSegments("media-sqlite");
  assert.equal(retained.length, 1);
  assert.equal(retained[0].id, "segment-original");
  assert.equal(retained[0].startSeconds, 1);
  assert.equal(retained[0].endSeconds, 2);
  store.close();
});

test("provider failure rejects and leaves job status available for API failure handling", async () => {
  const { store } = temporaryStore("provider-failure");
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-failure",
    originalName: "failure.mp4",
    path: "/tmp/failure.mp4",
    sha256: "sha-failure",
    createdAt: now,
  });
  store.addJob({
    id: "job-failure",
    mediaId: "media-failure",
    status: "queued",
    goal: "Fail safely",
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
      "job-failure",
      {
        async transcribe(): Promise<TranscriptSegment[]> {
          return [
            {
              id: "segment-failure",
              mediaId: "media-failure",
              startSeconds: 0,
              endSeconds: 1,
              text: "Evidence",
            },
          ];
        },
      },
      {
        name: "fake",
        async complete(): Promise<string> {
          throw new Error("provider unavailable");
        },
      },
    ),
    /provider unavailable/,
  );
  assert.equal(store.getJob("job-failure")?.status, "failed");
  store.close();
});

test("prompt profiles are typed, versioned, and provider-neutral", () => {
  assert.deepEqual(Object.keys(FORMAT_PROFILES).sort(), [
    "checklist",
    "presentation",
    "research",
    "summary",
    "training",
  ]);
  const plan = createPromptPlan("Create an evidence-backed summary", "summary");
  const prompt = createPromptTemplate("summary").render(plan, [
    "[ev:job-1:00001] 0.0-12.0s: Example evidence",
  ]);
  assert.match(prompt, /Prompt pack: media-transformer:1\.0\.0/);
  assert.doesNotMatch(prompt, /(sk-[A-Za-z0-9]{8}|\/Users\/leo|Authorization:\s*Bearer)/i);
  assert.equal(PROMPT_THRESHOLDS.validJsonRate, 1);
  assert.equal(PROMPT_THRESHOLDS.maxInvalidCitationRate, 0);
});

test("a long-form overview must cite original evidence windows, not intermediate summaries", () => {
  const evidence = [
    {
      id: "ev:job-1:00001",
      mediaId: "media-1",
      jobId: "job-1",
      startSeconds: 10,
      endSeconds: 20,
      excerpt: "The team chose a small pilot.",
      confidence: 1,
    },
    {
      id: "ev:job-1:00002",
      mediaId: "media-1",
      jobId: "job-1",
      startSeconds: 107980,
      endSeconds: 108000,
      excerpt: "The team deferred the launch pending pilot feedback.",
      confidence: 1,
    },
  ];
  const citations = evidence.map(({ id, startSeconds, endSeconds }) => ({
    evidenceId: id,
    startSeconds,
    endSeconds,
  }));
  const summary = {
    schemaVersion: "1.0",
    format: "summary",
    title: "Pilot decisions",
    summary: {
      statement: "The team chose a small pilot and deferred the launch pending feedback.",
      citations,
    },
    claims: [
      {
        statement: evidence[1].excerpt,
        citations: [citations[1]],
      },
    ],
    decisions: [],
    openQuestions: [],
    timeline: [],
  };
  const validate = (value: typeof summary) =>
    parseAndValidatePromptOutput(JSON.stringify(value), "summary", evidence, 108000);
  assert.deepEqual(validate(summary), summary);

  const changedCitation = (citation: (typeof citations)[number]) => ({
    ...summary,
    summary: { ...summary.summary, citations: [citations[0], citation] },
  });
  assert.throws(
    () => validate(changedCitation({ ...citations[1], evidenceId: "intermediate-summary-2" })),
    /Unknown evidence ID/,
  );
  assert.throws(
    () => validate(changedCitation({ ...citations[1], startSeconds: 15 })),
    /exceeds its persisted evidence range/,
  );
  assert.throws(
    () => validate(changedCitation({ ...citations[1], endSeconds: 108000.1 })),
    /exceeds media duration/,
  );
});

test("rejects non-finite and empty transcript evidence", async () => {
  const { store } = temporaryStore("invalid-transcript");
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-1",
    originalName: "lesson.mp4",
    path: "/tmp/lesson.mp4",
    sha256: "sha",
    durationSeconds: 30,
    createdAt: now,
  });
  store.addJob({
    id: "job-1",
    mediaId: "media-1",
    status: "queued",
    goal: "Create a checklist",
    outputFormat: "checklist",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });

  await assert.rejects(
    runMediaJob(
      store,
      "job-1",
      {
        async transcribe(): Promise<TranscriptSegment[]> {
          return [
            {
              id: "segment-1",
              mediaId: "media-1",
              startSeconds: Number.NaN,
              endSeconds: 10,
              text: "",
            },
          ];
        },
      },
      {
        name: "fake",
        async complete(): Promise<string> {
          throw new Error("Provider should not run");
        },
      },
    ),
    PromptOutputValidationError,
  );
  assert.equal(store.getJob("job-1")?.status, "failed");
  store.close();
});

test("workspace and source persistence supports migration and FTS search", () => {
  const { store } = temporaryStore("workspace-search");
  const now = new Date().toISOString();
  const workspace = store.createWorkspace({
    id: "workspace-1",
    name: "Engineering",
    description: "Product media",
    createdAt: now,
    updatedAt: now,
  });
  store.addMedia({
    id: "media-workspace",
    workspaceId: workspace.id,
    originalName: "launch.mp4",
    path: "/tmp/launch.mp4",
    sha256: "workspace-sha",
    createdAt: now,
  });
  const source = store.createSource({
    id: "source-1",
    workspaceId: workspace.id,
    name: "Launch briefing",
    sourceType: "media",
    mediaId: "media-workspace",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  store.replaceSegments([
    {
      id: "segment-workspace",
      mediaId: "media-workspace",
      startSeconds: 42,
      endSeconds: 48,
      text: "The evidence-backed launch checklist.",
    },
  ]);
  store.addJob({
    id: "job-workspace",
    workspaceId: workspace.id,
    sourceId: source.id,
    mediaId: "media-workspace",
    status: "queued",
    goal: "Create launch checklist",
    outputFormat: "checklist",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  store.addOutput({
    id: "output-workspace",
    jobId: "job-workspace",
    format: "checklist",
    contentJson: { title: "Launch checklist", claims: ["Verify migration health"] },
    createdAt: now,
  });

  assert.equal(store.listWorkspaces()[0].name, "Engineering");
  assert.equal(store.listSources(workspace.id)[0].name, "Launch briefing");
  assert.ok(store.searchContent("launch checklist", workspace.id).length >= 1);
  assert.ok(store.searchContent("migration health", workspace.id).length >= 1);
  assert.equal(store.searchContent("launch", workspace.id, source.id)[0].sourceId, "source-1");
  store.close();
});

test("bounded text and PDF normalization preserves offsets and page ranges", () => {
  const text = "A".repeat(3900) + " " + "B".repeat(3900);
  const chunks = normalizeTextChunks(text, {
    workspaceId: "workspace-1",
    sourceId: "source-1",
    documentId: "document-1",
  });
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((chunk) => chunk.content.length <= 4000));
  assert.equal(chunks[0].contentHash, sha256Text(chunks[0].content));

  const pdfChunks = normalizePdfPages(
    [
      { pageNumber: 1, text: "PDF first page alpha" },
      { pageNumber: 2, text: "PDF second page beta" },
    ],
    {
      workspaceId: "workspace-1",
      sourceId: "source-pdf",
      documentId: "document-pdf",
    },
  );
  assert.ok(pdfChunks.some((chunk) => chunk.pageStart === 1));
  assert.ok(pdfChunks.some((chunk) => chunk.pageEnd === 2));
  assert.ok(pdfChunks.every((chunk) => chunk.offsetEnd > chunk.offsetStart));
});

test("workspace-bound chunk retrieval never returns another workspace", () => {
  const { store, directory } = temporaryStore("rag-no-leak");
  const now = new Date().toISOString();
  const allowed = store.createWorkspace({
    id: "workspace-a",
    name: "Workspace A",
    createdAt: now,
    updatedAt: now,
  });
  const blocked = store.createWorkspace({
    id: "workspace-b",
    name: "Workspace B",
    createdAt: now,
    updatedAt: now,
  });
  const allowedSource = store.createSource({
    id: "source-a",
    workspaceId: allowed.id,
    name: "Allowed source",
    sourceType: "text",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  store.createSource({
    id: "source-b",
    workspaceId: blocked.id,
    name: "Blocked source",
    sourceType: "text",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  for (const [workspaceId, sourceId, documentId, text] of [
    ["workspace-a", "source-a", "document-a", "alpha migration approved"],
    ["workspace-b", "source-b", "document-b", "alpha secret payroll data"],
  ] as const) {
    store.createNormalizedDocument({
      id: documentId,
      workspaceId,
      sourceId,
      name: documentId,
      sourceType: "text",
      sha256: sha256Text(text),
      charLength: text.length,
      status: "completed",
      createdAt: now,
      updatedAt: now,
    });
    store.replaceNormalizedChunks([
      {
        id: `chunk:${documentId}:000001`,
        workspaceId,
        sourceId,
        documentId,
        chunkIndex: 0,
        content: text,
        contentHash: sha256Text(text),
        offsetStart: 0,
        offsetEnd: text.length,
        createdAt: now,
      },
    ]);
  }

  const allowedResults = store.searchChunks(allowed.id, "alpha");
  assert.equal(allowedResults.length, 1);
  assert.equal(allowedResults[0].chunk.sourceId, allowedSource.id);
  assert.equal(store.searchChunks(blocked.id, "payroll")[0].chunk.documentId, "document-b");
  assert.throws(() => store.searchChunks("", "alpha"), /Workspace ID is required/);
  assert.throws(() => store.searchChunks(allowed.id, "alpha", 8, "source-b"), /does not belong/);
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

test("RAG summarizes long media while keeping the top-ranked original evidence citable", async (t) => {
  const { store, directory } = temporaryStore("rag-pipeline");
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const now = new Date().toISOString();
  const workspace = store.createWorkspace({
    id: "workspace-rag",
    name: "RAG",
    createdAt: now,
    updatedAt: now,
  });
  store.createWorkspace({
    id: "workspace-secret",
    name: "Secret",
    createdAt: now,
    updatedAt: now,
  });
  store.addMedia({
    id: "media-rag",
    workspaceId: workspace.id,
    originalName: "rag.mp4",
    path: "/tmp/rag.mp4",
    sha256: "rag-media",
    durationSeconds: 108000,
    createdAt: now,
  });
  const source = store.createSource({
    id: "source-rag",
    workspaceId: workspace.id,
    name: "RAG source",
    sourceType: "media",
    mediaId: "media-rag",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  const lowerRanked = "The alpha migration opens with an orientation and a recap of the agenda.";
  const topRanked = "Alpha migration is approved. Alpha migration is ready.";
  const middle = Array.from({ length: 11 }, (_, index) => `Synthetic agenda item ${index + 1}.`);
  const closingOffset = [lowerRanked, ...middle].reduce(
    (offset, text) => offset + text.length + 1,
    0,
  );
  const citation = {
    evidenceId: "ev:rag:00001",
    offsetStart: closingOffset,
    offsetEnd: closingOffset + topRanked.length,
  };

  store.createSource({
    id: "source-secret",
    workspaceId: "workspace-secret",
    name: "Secret source",
    sourceType: "text",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  const secretChunk = "Alpha migration: unrelated workspace marker.";
  store.createNormalizedDocument({
    id: "document-secret",
    workspaceId: "workspace-secret",
    sourceId: "source-secret",
    name: "Secret",
    sourceType: "text",
    sha256: "secret-document",
    status: "completed",
    charLength: secretChunk.length,
    createdAt: now,
    updatedAt: now,
  });
  store.replaceNormalizedChunks([
    {
      id: "chunk:document-secret:000001",
      workspaceId: "workspace-secret",
      sourceId: "source-secret",
      documentId: "document-secret",
      chunkIndex: 0,
      content: secretChunk,
      contentHash: sha256Text(secretChunk),
      offsetStart: 0,
      offsetEnd: secretChunk.length,
      createdAt: now,
    },
  ]);

  store.addJob({
    id: "job-rag",
    workspaceId: workspace.id,
    sourceId: source.id,
    mediaId: "media-rag",
    ragMode: true,
    ragTopK: 1,
    status: "queued",
    goal: "alpha migration",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  let capturedPrompt = "";
  const output = await runMediaJob(
    store,
    "job-rag",
    {
      async transcribe(): Promise<TranscriptSegment[]> {
        return [
          {
            id: "segment-rag",
            mediaId: "media-rag",
            startSeconds: 2,
            endSeconds: 8,
            text: lowerRanked,
          },
          ...middle.map((text, index) => ({
            id: `segment-rag-${index + 1}`,
            mediaId: "media-rag",
            startSeconds: (index + 1) * 300,
            endSeconds: (index + 1) * 300 + 5,
            text,
          })),
          {
            id: "segment-rag-close",
            mediaId: "media-rag",
            startSeconds: 107980,
            endSeconds: 108000,
            text: topRanked,
          },
        ];
      },
    },
    {
      name: "fake",
      async complete(prompt: string) {
        capturedPrompt = prompt;
        return JSON.stringify({
          schemaVersion: "1.0",
          format: "summary",
          title: "Allowed migration",
          claims: [
            {
              statement: "The migration is approved.",
              citations: [citation],
            },
          ],
          summary: {
            statement: "The migration is approved.",
            citations: [citation],
          },
          decisions: [],
          openQuestions: [],
          timeline: [],
        });
      },
    },
  );

  assert.equal(output.format, "summary");
  assert.deepEqual(store.getJob("job-rag")?.stages.context.reasons, ["duration"]);
  const [catalog, navigation] = capturedPrompt.split(
    "\n\nLong-media overview context (bounded; use RAG evidence for claims):\n",
  );
  assert.ok(catalog.includes(topRanked));
  assert.ok(!catalog.includes(lowerRanked));
  assert.ok(!capturedPrompt.includes(secretChunk));
  assert.ok(navigation.includes(lowerRanked));
  assert.ok(navigation.includes(topRanked));
  assert.ok(navigation.length <= 8000);
  const documentId = "document:media-rag";
  assert.equal(store.getDocumentOverview(documentId)?.overview, navigation);
  assert.equal(store.getIngestStage(documentId, "summarize")?.status, "completed");
  assert.deepEqual(
    store
      .listSectionSummaries(documentId)
      .map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds]),
    [
      [2, 3305],
      [107980, 108000],
    ],
  );
  assert.deepEqual(
    store.listRagEvidence("job-rag").map((item) => ({
      evidenceId: item.id,
      offsetStart: item.offsetStart,
      offsetEnd: item.offsetEnd,
      startSeconds: item.startSeconds,
      endSeconds: item.endSeconds,
      excerpt: item.excerpt,
    })),
    [{ ...citation, startSeconds: 107980, endSeconds: 108000, excerpt: topRanked }],
  );
});

test("FTS retrieval ranks matching text and PDF chunks and isolates workspaces and sources", (t) => {
  const { store, directory } = temporaryStore("document-search");
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const now = new Date().toISOString();
  for (const id of ["workspace-doc", "workspace-other"]) {
    store.createWorkspace({ id, name: id, createdAt: now, updatedAt: now });
  }
  for (const [sourceId, workspaceId, sourceType, text] of [
    ["source-text", "workspace-doc", "text", "Pilot feedback. Pilot feedback. Pilot feedback."],
    ["source-pdf", "workspace-doc", "pdf", "Record pilot feedback after the meeting."],
    ["source-distractor", "workspace-doc", "text", "Pilot timings and feedback are separate."],
    ["source-other", "workspace-other", "text", "Pilot feedback. Pilot feedback."],
  ] as const) {
    const mediaId = `media-${sourceId}`;
    const name = `${sourceId}.${sourceType === "pdf" ? "pdf" : "md"}`;
    store.addDocumentImport(
      {
        id: mediaId,
        workspaceId,
        sourceId,
        originalName: name,
        path: name,
        sha256: sourceId,
        createdAt: now,
      },
      {
        id: sourceId,
        workspaceId,
        name,
        sourceType: "text",
        kind: "document",
        mediaId,
        status: "ready",
        createdAt: now,
        updatedAt: now,
      },
      {
        chunks: [
          {
            sourceId,
            workspaceId,
            text,
            sourceType,
            startOffset: 0,
            endOffset: text.length,
            sha256: sourceId,
            ...(sourceType === "pdf" && { pageStart: 3, pageEnd: 3 }),
          },
        ],
        unavailable: [],
      },
    );
  }

  const results = store.search("pilot feedback", "workspace-doc");
  assert.deepEqual(
    results.map(({ sourceId, entityType }) => [sourceId, entityType]),
    [
      ["source-text", "document"],
      ["source-pdf", "document"],
    ],
  );
  assert.ok(results[0].rank < results[1].rank);
  assert.deepEqual(store.search("pilot feedback", "workspace-doc", "source-pdf"), [results[1]]);
  assert.deepEqual(store.search("pilot feedback", "workspace-doc", "source-other"), []);
  const [pdfChunk] = store.listSourceChunks("source-pdf");
  assert.equal(pdfChunk.pageStart, 3);
  assert.equal(pdfChunk.text, results[1].excerpt);
});

test("chunk overlap preserves exact bounds and transcript deduplication removes duplicates", () => {
  const text = "0123456789ABCDEFGHIJ";
  const chunks = normalizeTextChunks(text, {
    workspaceId: "workspace-overlap",
    sourceId: "source-overlap",
    documentId: "document-overlap",
    maxChars: 12,
    overlapChars: 4,
  });
  assert.ok(chunks.length >= 2);
  assert.equal(chunks[0].offsetEnd - chunks[0].offsetStart, 12);
  assert.ok(chunks[1].offsetStart < chunks[1].offsetEnd);
  assert.equal(
    chunks[0].content.slice(-4),
    text.slice(chunks[1].offsetStart, chunks[1].offsetStart + 4),
  );

  const segments = deduplicateTranscriptSegments([
    { id: "a", mediaId: "media-overlap", startSeconds: 10, endSeconds: 12, text: "same words" },
    { id: "b", mediaId: "media-overlap", startSeconds: 11, endSeconds: 13, text: "same words" },
  ]);
  assert.equal(segments.length, 1);
});

test("summary hierarchy is bounded and stores hashes and resumable stage metadata", () => {
  const now = new Date().toISOString();
  const chunks = Array.from({ length: 25 }, (_, index) => ({
    id: `chunk-summary-test:${index}`,
    workspaceId: "workspace-summary",
    sourceId: "source-summary",
    documentId: "document-summary",
    chunkIndex: index,
    content: `${"word ".repeat(100)}${index}`,
    contentHash: sha256Text(`chunk-${index}`),
    offsetStart: index * 500,
    offsetEnd: index * 500 + 500,
    startSeconds: index * 60,
    endSeconds: (index + 1) * 60,
    createdAt: now,
  }));
  const chunkSummaries = createChunkSummaries(chunks);
  const sectionSummaries = createSectionSummaries(chunks, chunkSummaries, 12, 4000);
  const overview = createOverviewContext(sectionSummaries, 8000);

  assert.equal(chunkSummaries.length, 25);
  assert.ok(chunkSummaries.every((summary) => summary.summary.length <= 500));
  assert.equal(sectionSummaries.length, 3);
  assert.ok(sectionSummaries.every((summary) => summary.summary.length <= 4000));
  assert.ok(overview.length <= 8000);
  assert.notEqual(chunkSummaries[0].contentHash, chunkSummaries[1].contentHash);

  const { store, directory } = temporaryStore("summary-storage");
  const workspace = store.createWorkspace({
    id: "workspace-summary",
    name: "Summary",
    createdAt: now,
    updatedAt: now,
  });
  const source = store.createSource({
    id: "source-summary",
    workspaceId: workspace.id,
    name: "Summary source",
    sourceType: "media",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  store.createNormalizedDocument({
    id: "document-summary",
    workspaceId: workspace.id,
    sourceId: source.id,
    name: "Long media",
    sourceType: "media",
    sha256: "summary-media",
    durationSeconds: 1500,
    status: "completed",
    charLength: 12500,
    createdAt: now,
    updatedAt: now,
  });
  store.replaceNormalizedChunks(chunks);
  store.replaceChunkSummaries(chunkSummaries);
  store.replaceSectionSummaries(sectionSummaries);
  store.saveDocumentOverview({
    documentId: "document-summary",
    workspaceId: workspace.id,
    sourceId: source.id,
    overview,
    contentHash: sha256Text(overview),
    provider: "local",
    modelVersion: "extractive-v1",
    createdAt: now,
    updatedAt: now,
  });
  store.saveIngestStage({
    id: "stage:document-summary:summarize",
    documentId: "document-summary",
    workspaceId: workspace.id,
    stageName: "summarize",
    status: "completed",
    inputHash: sha256Text(chunks.map((chunk) => chunk.contentHash).join(":")),
    outputHash: sha256Text(overview),
    provider: "local",
    modelVersion: "extractive-v1",
    progress: 1,
    retryable: false,
    createdAt: now,
    updatedAt: now,
  });

  assert.equal(store.listChunkSummaries("document-summary").length, 25);
  assert.equal(store.listSectionSummaries("document-summary").length, 3);
  assert.equal(store.getDocumentOverview("document-summary")?.contentHash, sha256Text(overview));
  assert.equal(store.getIngestStage("document-summary", "summarize")?.status, "completed");
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

test("multi-source job persists sourceIds and uses media and document evidence", async () => {
  const { store, directory } = temporaryStore("multi-source");
  const now = new Date().toISOString();
  const workspace = store.createWorkspace({
    id: "workspace-multi",
    name: "Multi",
    createdAt: now,
    updatedAt: now,
  });
  const mediaA: Media = {
    id: "media-a",
    workspaceId: workspace.id,
    originalName: "a.mp4",
    path: "/tmp/a.mp4",
    sha256: "a",
    durationSeconds: 60,
    createdAt: now,
  };
  const mediaB: Media = { ...mediaA, id: "media-b", originalName: "b.mp4", sha256: "b" };
  const docMedia: Media = {
    ...mediaA,
    id: "media-doc",
    originalName: "notes.txt",
    sha256: "doc",
    contentType: "text/plain",
  };
  store.addMedia(mediaA);
  store.addMedia(mediaB);
  const mk = (id: string, sourceType: "media" | "text", mediaId: string) =>
    store.createSource({
      id,
      workspaceId: workspace.id,
      name: id,
      sourceType,
      mediaId,
      status: "ready",
      createdAt: now,
      updatedAt: now,
    });
  mk("source-a", "media", "media-a");
  mk("source-b", "media", "media-b");
  const docText = "Budget notes: the vendor contract renews in March.";
  store.addDocumentImport(
    docMedia,
    {
      id: "source-doc",
      workspaceId: workspace.id,
      name: "notes",
      sourceType: "text",
      status: "ready",
      createdAt: now,
      updatedAt: now,
    },
    {
      chunks: [
        {
          sourceId: "source-doc",
          workspaceId: workspace.id,
          text: docText,
          sourceType: "text",
          startOffset: 0,
          endOffset: docText.length,
          sha256: sha256Text(docText),
        },
      ],
    },
  );

  store.addJob({
    id: "job-multi",
    workspaceId: workspace.id,
    sourceId: "source-a",
    sourceIds: ["source-a", "source-b", "source-doc", "source-a"],
    mediaId: "media-a",
    status: "queued",
    goal: "Summarize everything",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  assert.deepEqual(store.getJob("job-multi")?.sourceIds, ["source-a", "source-b", "source-doc"]);
  assert.deepEqual(store.getJob("job-multi")?.mediaIds, ["media-a", "media-b", "media-doc"]);

  const transcribed: string[] = [];
  let prompt = "";
  await runMediaJob(
    store,
    "job-multi",
    (mediaId) => ({
      async transcribe(): Promise<TranscriptSegment[]> {
        transcribed.push(mediaId);
        return [
          { id: "s1", mediaId, startSeconds: 1, endSeconds: 5, text: `Spoken in ${mediaId}.` },
        ];
      },
    }),
    {
      name: "fake",
      async complete(p: string) {
        prompt = p;
        return JSON.stringify({
          schemaVersion: "1.0",
          format: "summary",
          title: "All",
          claims: [],
          summary: { statement: "Covered.", citations: [] },
          decisions: [],
          openQuestions: [],
          timeline: [],
        });
      },
    },
  ).catch(() => undefined);

  assert.deepEqual(transcribed.sort(), ["media-a", "media-b"]);
  assert.ok(prompt.includes("Spoken in media-a"));
  assert.ok(prompt.includes("Spoken in media-b"));
  assert.ok(prompt.includes("vendor contract renews"));
  assert.deepEqual(store.listJobSourceIds("job-multi"), ["source-a", "source-b", "source-doc"]);
  assert.ok(store.listEvidenceForJob("job-multi").every((item) => item.sourceId && item.mediaId));
  assert.equal(store.searchChunks(workspace.id, "vendor", 5, ["source-doc", "source-a"]).length, 1);
  store.close();
  rmSync(directory, { recursive: true, force: true });
});
