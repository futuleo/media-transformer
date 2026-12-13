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

test("validates citations against persisted job-scoped evidence", () => {
  const evidence = [
    {
      id: "ev:job-1:00001",
      mediaId: "media-1",
      jobId: "job-1",
      startSeconds: 10,
      endSeconds: 20,
      excerpt: "Persisted excerpt",
      confidence: 1,
    },
  ];
  const valid = JSON.stringify({
    schemaVersion: "1.0",
    format: "summary",
    title: "Valid summary",
    summary: {
      statement: "A supported summary.",
      citations: [{ evidenceId: "ev:job-1:00001", startSeconds: 10, endSeconds: 15 }],
    },
    claims: [
      {
        statement: "A supported claim.",
        citations: [{ evidenceId: "ev:job-1:00001", startSeconds: 10, endSeconds: 15 }],
      },
    ],
    decisions: [],
    openQuestions: [],
    timeline: [],
  });
  assert.doesNotThrow(() => parseAndValidatePromptOutput(valid, "summary", evidence, 30));

  const outOfRange = valid.replace('"startSeconds":10', '"startSeconds":21');
  assert.throws(
    () => parseAndValidatePromptOutput(outOfRange, "summary", evidence, 30),
    PromptOutputValidationError,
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

test("document chunks preserve exact character offsets and workspace/source isolation", () => {
  const { store } = temporaryStore("document-rag");
  const now = new Date().toISOString();
  const workspace = store.createWorkspace({
    id: "rag-workspace",
    name: "RAG",
    createdAt: now,
    updatedAt: now,
  });
  const source = {
    id: "rag-source",
    workspaceId: workspace.id,
    name: "Notes",
    sourceType: "text" as const,
    status: "ready" as const,
    createdAt: now,
    updatedAt: now,
  };
  const text = "  alpha  beta  ";
  store.addDocumentImport(source, text);

  const result = store.search("alpha", workspace.id, source.id)[0];
  assert.equal(result.entityType, "document");
  assert.equal(result.sourceId, source.id);
  assert.equal(result.charStart, 0);
  assert.equal(result.charEnd, text.length);
  assert.equal(store.search("alpha", "other-workspace", source.id).length, 0);
  store.close();
});

test("document imports persist chunks and support workspace-scoped FTS search", () => {
  const { store } = temporaryStore("document-search");
  const now = new Date().toISOString();
  const workspace = store.createWorkspace({
    id: "workspace-doc",
    name: "Documents",
    createdAt: now,
    updatedAt: now,
  });
  store.addDocumentImport(
    {
      id: "media-doc",
      workspaceId: workspace.id,
      sourceId: "source-doc",
      originalName: "runbook.md",
      path: "/tmp/runbook.md",
      sha256: "doc-sha",
      contentType: "text/markdown",
      createdAt: now,
    },
    {
      id: "source-doc",
      workspaceId: workspace.id,
      name: "runbook.md",
      sourceType: "text",
      kind: "document",
      mediaId: "media-doc",
      status: "ready",
      createdAt: now,
      updatedAt: now,
    },
    {
      chunks: [
        {
          sourceId: "source-doc",
          workspaceId: workspace.id,
          text: "Upload text sources locally.",
          sourceType: "text",
          startOffset: 0,
          endOffset: 26,
          sha256: "chunk-sha",
        },
      ],
      unavailable: [],
    },
  );

  assert.equal(store.listSourceChunks("source-doc").length, 1);
  assert.equal(store.listSourceChunks("source-doc")[0].text, "Upload text sources locally.");
  const results = store.search("text sources", workspace.id, "source-doc");
  assert.equal(results.length, 1);
  assert.equal(results[0].entityType, "document");
  assert.equal(results[0].sourceId, "source-doc");
  store.close();
});
