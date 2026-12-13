import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { SQLiteStore, runMediaJob, parseOutputContent } from "../src/index.js";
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

test("malformed provider output is rejected", () => {
  for (const response of [
    "not json",
    '{"sections":null}',
    '{"sections":[null]}',
    '{"sections":[{"title":42,"content":false,"evidence_ids":"ev:1"}]}',
    '{"sections":[{"title":"Valid","content":"Text","evidence_ids":[]},null]}',
    '{"sections":[{"title":"Missing","content":"Text"}]}',
    '{"sections":[{"title":"Empty","content":"Text","evidence_ids":[]}]}',
    '{"sections":[{"title":"Unknown","content":"Text","evidence_ids":["ev:99999"]}]}',
  ]) {
    assert.throws(() => parseOutputContent(response, new Set(["ev:00001"])));
  }
});

test("malformed provider output fails the job without an artifact", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-malformed-"));
  const store = new SQLiteStore(join(directory, "malformed.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-malformed",
    originalName: "malformed.mp4",
    path: "/tmp/malformed.mp4",
    sha256: "sha",
    createdAt: now,
  });
  store.addJob({
    id: "job-malformed",
    executionId: "execution-malformed",
    mediaId: "media-malformed",
    status: "queued",
    goal: "Reject malformed output",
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
        id: "segment-malformed",
        mediaId: "media-malformed",
        startSeconds: 1,
        endSeconds: 2,
        text: "Grounded source text.",
      }];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete() {
      return '{"sections":[null]}';
    },
  };

  await assert.rejects(
    runMediaJob(store, "job-malformed", transcriber, provider, "execution-malformed"),
    /valid sections array/,
  );
  assert.equal(store.getJob("job-malformed")?.status, "failed");
  assert.equal(store.getOutput("job-malformed"), undefined);
  store.close();
});

test("cancellation and retry invalidate stale executions atomically", () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-cas-"));
  const store = new SQLiteStore(join(directory, "cas.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-cas",
    originalName: "cas.mp4",
    path: "/tmp/cas.mp4",
    sha256: "sha",
    createdAt: now,
  });
  store.addJob({
    id: "job-cas",
    executionId: "execution-1",
    mediaId: "media-cas",
    status: "queued",
    goal: "Test cancellation",
    outputFormat: "summary",
    provider: "ollama",
    progress: 0,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });

  assert.equal(store.claimJobExecution("job-cas", "execution-1"), true);
  assert.equal(store.cancelJobIfExecution("job-cas", "execution-1"), true);
  assert.equal(store.isJobExecutionCurrent("job-cas", "execution-1"), false);
  assert.equal(store.updateJobIfExecution("job-cas", "execution-1", { progress: 1 }), false);

  const executionId = store.retryJobWithNewExecution("job-cas");
  assert.equal(typeof executionId, "string");
  assert.equal(store.isJobExecutionCurrent("job-cas", "execution-1"), false);
  store.close();
});
