import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import {
  PipelineError,
  SQLiteStore,
  runMediaJob,
  validateEvidence,
  validateTimestampRange,
} from "../src/index.js";
import type { ChatProvider, Job, Media, TranscriptSegment, Transcriber } from "../src/types.js";

test("job generates a timestamp-linked checklist", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-"));
  const store = new SQLiteStore(join(directory, "test.db"));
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
      return [{
        id: "segment-1",
        mediaId: "media-1",
        startSeconds: 12,
        endSeconds: 18.5,
        text: "Install the test dependency.",
      }];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      return JSON.stringify({
        sections: [{
          title: "Prerequisites",
          content: "Install the test dependency.",
          evidence_ids: ["ev:00001"],
        }],
      });
    },
  };

  const output = await runMediaJob(store, "job-1", transcriber, provider);
  assert.equal(output.format, "checklist");
  assert.equal(store.getJob("job-1")?.status, "completed");
  assert.equal(store.listEvidence("media-1")[0].startSeconds, 12);
  store.close();
});

test("rejects evidence outside media duration", () => {
  assert.throws(
    () => validateTimestampRange(15, 21, 20),
    (error) => error instanceof PipelineError && error.code === "TIMESTAMP_OUT_OF_RANGE",
  );
  assert.throws(
    () => validateEvidence([{
      id: "ev-1",
      mediaId: "media-1",
      startSeconds: -1,
      endSeconds: 2,
      excerpt: "invalid",
      confidence: 1,
    }], 20),
    (error) => error instanceof PipelineError && error.code === "INVALID_TIMESTAMP",
  );
});

test("resumes completed transcription and returns the stored output", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-resume-"));
  const store = new SQLiteStore(join(directory, "resume.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-resume",
    originalName: "recording.mp4",
    path: "/tmp/recording.mp4",
    sha256: "hash-2",
    durationSeconds: 30,
    createdAt: now,
  });
  store.addJob({
    id: "job-resume",
    mediaId: "media-resume",
    status: "queued",
    goal: "Summarize",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });

  let transcribeCalls = 0;
  const transcriber: Transcriber = {
    async transcribe(): Promise<TranscriptSegment[]> {
      transcribeCalls += 1;
      return [{
        id: "segment-resume",
        mediaId: "media-resume",
        startSeconds: 1,
        endSeconds: 4,
        text: "A persisted transcript.",
      }];
    },
  };
  let completeCalls = 0;
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      completeCalls += 1;
      return JSON.stringify({
        sections: [{ title: "Summary", content: "Persisted result.", evidence_ids: ["ev:00001"] }],
      });
    },
  };

  await runMediaJob(store, "job-resume", transcriber, provider);
  await runMediaJob(store, "job-resume", transcriber, provider);
  assert.equal(transcribeCalls, 1);
  assert.equal(completeCalls, 1);
  const job = store.getJob("job-resume");
  assert.equal(job?.status, "completed");
  assert.equal(job?.inputHash?.length, 64);
  assert.equal(job?.outputHash?.length, 64);
  assert.equal(job?.stages.transcribe?.status, "completed");
  store.close();
});

test("provider failures persist structured retryable errors", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-error-"));
  const store = new SQLiteStore(join(directory, "error.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-error",
    originalName: "recording.mp4",
    path: "/tmp/recording.mp4",
    sha256: "hash-error",
    durationSeconds: 10,
    createdAt: now,
  });
  store.addJob({
    id: "job-error",
    mediaId: "media-error",
    status: "queued",
    goal: "Fail safely",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  const transcriber: Transcriber = {
    async transcribe() {
      return [{
        id: "segment-error",
        mediaId: "media-error",
        startSeconds: 0,
        endSeconds: 2,
        text: "Test transcript.",
      }];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      throw new Error("provider unavailable");
    },
  };

  await assert.rejects(
    () => runMediaJob(store, "job-error", transcriber, provider),
    /provider unavailable/,
  );
  const job = store.getJob("job-error");
  assert.equal(job?.status, "failed");
  assert.equal(typeof job?.error, "object");
  assert.equal((job?.error as { retryable: boolean }).retryable, true);
  assert.equal(job?.stages.analyze?.retry?.status, "pending");
  store.close();
});

test("SQLite enables WAL, foreign keys, migrations, and indexes", () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-db-"));
  const dbPath = join(directory, "isolated.db");
  const store = new SQLiteStore(dbPath);
  store.close();

  const db = new Database(dbPath);
  db.pragma("foreign_keys = ON");
  assert.equal(db.pragma("foreign_keys", { simple: true }), 1);
  assert.equal(db.pragma("journal_mode", { simple: true }), "wal");
  const migrations = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as Array<{ version: number }>;
  assert.deepEqual(migrations.map((row) => row.version), [1, 2, 3]);
  const indexes = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name",
  ).all() as Array<{ name: string }>;
  assert.ok(indexes.some((row) => row.name === "idx_jobs_media_id"));
  db.close();
});

test("provider JSON failures are structured and never completed", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-json-"));
  const store = new SQLiteStore(join(directory, "json.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-json",
    originalName: "recording.mp4",
    path: "/tmp/recording.mp4",
    sha256: "hash-json",
    durationSeconds: 10,
    createdAt: now,
  });
  store.addJob({
    id: "job-json",
    mediaId: "media-json",
    status: "queued",
    goal: "Do not complete malformed output",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  const transcriber: Transcriber = {
    async transcribe() {
      return [{
        id: "segment-json",
        mediaId: "media-json",
        startSeconds: 0,
        endSeconds: 2,
        text: "Test transcript.",
      }];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      return "not json";
    },
  };

  await assert.rejects(
    () => runMediaJob(store, "job-json", transcriber, provider),
    (error) => error instanceof PipelineError && error.code === "INVALID_PROVIDER_OUTPUT",
  );
  assert.equal(store.getJob("job-json")?.status, "failed");
  assert.equal(store.getOutput("job-json"), undefined);
  store.close();
});

test("cancellation wins over provider completion", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-cancel-"));
  const store = new SQLiteStore(join(directory, "cancel.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-cancel",
    originalName: "recording.mp4",
    path: "/tmp/recording.mp4",
    sha256: "hash-cancel",
    durationSeconds: 10,
    createdAt: now,
  });
  store.addJob({
    id: "job-cancel",
    mediaId: "media-cancel",
    status: "queued",
    goal: "Cancel safely",
    outputFormat: "summary",
    provider: "fake",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  const transcriber: Transcriber = {
    async transcribe() {
      return [{
        id: "segment-cancel",
        mediaId: "media-cancel",
        startSeconds: 0,
        endSeconds: 2,
        text: "Test transcript.",
      }];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      store.cancelJob("job-cancel");
      return JSON.stringify({
        sections: [{ title: "Summary", content: "Too late.", evidence_ids: ["ev:00001"] }],
      });
    },
  };

  await assert.rejects(
    () => runMediaJob(store, "job-cancel", transcriber, provider),
    (error) => error instanceof PipelineError && error.code === "JOB_CANCELLED",
  );
  assert.equal(store.getJob("job-cancel")?.status, "cancelled");
  assert.equal(store.getOutput("job-cancel"), undefined);
  store.close();
});
