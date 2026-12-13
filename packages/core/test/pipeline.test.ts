import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { SQLiteStore, runMediaJob } from "../src/index.js";
import type { ChatProvider, Evidence, Job, Media, TranscriptSegment, Transcriber } from "../src/types.js";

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
          evidence_ids: ["ev:job-1:00001"],
        }],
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
      return [{
        id: "segment-schema",
        mediaId: "media-schema",
        startSeconds: 0,
        endSeconds: 1,
        text: "Test",
      }];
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
    /invalid artifact schema/,
  );
  assert.equal(store.getOutput("job-schema"), undefined);
  store.close();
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
  store.replaceEvidence([{
    id: "ev-cancel",
    mediaId: "media-cancel",
    jobId: "job-cancel",
    startSeconds: 0,
    endSeconds: 1,
    excerpt: "stale",
    confidence: 1,
  }], "job-cancel");
  assert.equal(store.listEvidenceForJob("job-cancel").length, 1);
  store.replaceEvidence([], "job-cancel");
  assert.equal(store.listEvidenceForJob("job-cancel").length, 0);

  const cancelled = store.cancelJob("job-cancel", "Stopped");
  assert.equal(cancelled?.status, "cancelled");
  assert.equal(store.claimJob("job-cancel"), false);
  assert.equal(store.cancelJob("job-cancel", "Again"), undefined);
  store.close();
});
