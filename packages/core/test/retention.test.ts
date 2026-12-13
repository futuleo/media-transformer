import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BYTES_PER_GB,
  SQLiteStore,
  UploadLimitError,
  assertUploadWithinLimits,
  resolveMediaLimits,
  runMediaJob,
} from "../src/index.js";
import type { ChatProvider, Job, Media, Transcriber } from "../src/types.js";

const LIMIT = 100 * BYTES_PER_GB;

test("limit defaults to 100 GB, overrides via env, and rejects invalid values", () => {
  assert.equal(resolveMediaLimits({}).maxBatchBytes, LIMIT);
  assert.equal(resolveMediaLimits({}).maxFileBytes, undefined);
  assert.equal(
    resolveMediaLimits({ MEDIA_TRANSFORMER_PENDING_MEDIA_LIMIT_GB: "2.5" }).maxBatchBytes,
    2_500_000_000,
  );
  for (const bad of ["0", "-1", "abc", "Infinity", "NaN"]) {
    assert.throws(() => resolveMediaLimits({ MEDIA_TRANSFORMER_PENDING_MEDIA_LIMIT_GB: bad }));
  }
});

test("aggregate 100 GB boundary is exact and counts pending bytes", () => {
  const limits = resolveMediaLimits({});
  const twenty = Array.from({ length: 20 }, () => 5 * BYTES_PER_GB);
  assert.doesNotThrow(() => assertUploadWithinLimits(twenty, 0, limits));
  assert.doesNotThrow(() => assertUploadWithinLimits([LIMIT - 10], 10, limits));
  assert.throws(
    () => assertUploadWithinLimits([LIMIT - 10], 11, limits),
    (error: unknown) =>
      error instanceof UploadLimitError && error.code === "UPLOAD_BATCH_TOO_LARGE",
  );
  assert.throws(() => assertUploadWithinLimits([...twenty, 1], 0, limits), UploadLimitError);
});

test("optional per-file limit is enforced only when configured", () => {
  assert.doesNotThrow(() => assertUploadWithinLimits([LIMIT], 0, resolveMediaLimits({})));
  assert.throws(
    () => assertUploadWithinLimits([11], 0, resolveMediaLimits({}, { maxFileBytes: 10 })),
    (error: unknown) => error instanceof UploadLimitError && error.code === "UPLOAD_FILE_TOO_LARGE",
  );
});

function setup(name: string) {
  const dir = mkdtempSync(join(tmpdir(), `mt-retention-${name}-`));
  const store = new SQLiteStore(join(dir, "t.db"));
  const path = join(dir, "video.mp4");
  writeFileSync(path, "bytes");
  const now = new Date().toISOString();
  const ws = store.ensureDefaultWorkspace();
  const media: Media = {
    id: "m1",
    workspaceId: ws.id,
    originalName: "video.mp4",
    path,
    sha256: "abc",
    sizeBytes: 5,
    createdAt: now,
  };
  store.addMedia(media);
  store.createSource({
    id: "s1",
    workspaceId: ws.id,
    name: "video",
    sourceType: "media",
    mediaId: "m1",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  const addJob = (id: string, status: Job["status"], createdAt = new Date().toISOString()) =>
    store.addJob({
      id,
      mediaId: "m1",
      status,
      goal: "g",
      outputFormat: "checklist",
      provider: "fake",
      progress: 0,
      stages: {},
      createdAt,
      updatedAt: createdAt,
    });
  return { store, path, ws, addJob };
}

const transcriber: Transcriber = {
  async transcribe() {
    return [{ id: "seg", mediaId: "m1", startSeconds: 1, endSeconds: 5, text: "Install it." }];
  },
};
const cite = [{ evidenceId: "ev:JOB:00001", startSeconds: 1, endSeconds: 5 }];
function provider(jobId: string, fail = false): ChatProvider {
  const c = cite.map((x) => ({ ...x, evidenceId: x.evidenceId.replace("JOB", jobId) }));
  const item = (statement: string) => ({ statement, citations: c });
  return {
    name: "fake",
    async complete() {
      if (fail) throw new Error("provider down");
      return JSON.stringify({
        schemaVersion: "1.0",
        format: "checklist",
        title: "T",
        claims: [item("Install it.")],
        prerequisites: [item("Install it.")],
        steps: [item("Install it.")],
        verification: [item("Check it.")],
        mistakes: [],
      });
    },
  };
}

test("successful job deletes the file, keeps data, marks media and source", async () => {
  const { store, path, ws, addJob } = setup("ok");
  addJob("j1", "queued");
  assert.equal(store.pendingMediaBytes(ws.id), 5);
  await runMediaJob(store, "j1", transcriber, provider("j1"));
  assert.equal(existsSync(path), false);
  const media = store.getMedia("m1")!;
  assert.equal(media.fileStatus, "deleted");
  assert.equal(media.sha256, "abc");
  assert.ok(media.fileDeletedAt);
  assert.equal(store.getSource("s1")!.mediaFileStatus, "deleted");
  assert.ok(store.getOutput("j1"));
  assert.equal(store.listSegments("m1").length, 1);
  assert.equal(store.listEvidenceForJob("j1").length > 0, true);
  assert.equal(store.pendingMediaBytes(ws.id), 0);
});

test("failed job retains the file and retry then deletes it", async () => {
  const { store, path, addJob } = setup("retry");
  addJob("j1", "queued", "2020-01-01T00:00:00.000Z");
  await assert.rejects(runMediaJob(store, "j1", transcriber, provider("j1", true)));
  store.updateJob("j1", { status: "failed", error: "provider down" });
  assert.equal(existsSync(path), true);
  assert.equal(store.getMedia("m1")!.fileStatus, "available");

  addJob("j2", "queued", "2020-01-02T00:00:00.000Z");
  await runMediaJob(store, "j2", transcriber, provider("j2"));
  assert.equal(existsSync(path), false);
  assert.equal(store.getMedia("m1")!.fileStatus, "deleted");
});

test("cancelled, queued, running jobs and pending chunks block release", () => {
  const { store, path, addJob } = setup("block");
  const noop = () => assert.fail("must not delete");
  addJob("done", "completed", "2020-01-01T00:00:00.000Z");
  addJob("cancelled", "cancelled", "2020-01-02T00:00:00.000Z");
  assert.deepEqual(store.releaseMediaSource("m1", noop), {
    released: false,
    reason: "job_retryable",
  });
  store.updateJob("cancelled", { status: "completed" });
  addJob("active", "running", "2020-01-03T00:00:00.000Z");
  assert.deepEqual(store.releaseMediaSource("m1", noop), { released: false, reason: "job_active" });
  store.updateJob("active", { status: "completed" });
  store.saveTranscriptionChunk({
    id: "c1",
    mediaId: "m1",
    chunkIndex: 0,
    startSeconds: 0,
    endSeconds: 10,
    status: "failed",
    inputHash: "h",
    provider: "p",
    modelVersion: "v",
    progress: 0,
    segments: [],
    retryable: true,
  });
  assert.deepEqual(store.releaseMediaSource("m1", noop), {
    released: false,
    reason: "chunks_pending",
  });
  assert.equal(existsSync(path), true);
  assert.equal(store.getMedia("m1")!.fileStatus, "available");
});

test("missing file still completes cleanup; other delete errors roll back", () => {
  const { store, addJob } = setup("missing");
  addJob("j1", "completed");
  const eperm = Object.assign(new Error("denied"), { code: "EACCES" });
  assert.throws(() =>
    store.releaseMediaSource("m1", () => {
      throw eperm;
    }),
  );
  assert.equal(store.getMedia("m1")!.fileStatus, "available");
  assert.equal(store.getSource("s1")!.mediaFileStatus, "available");

  const enoent = Object.assign(new Error("gone"), { code: "ENOENT" });
  const result = store.releaseMediaSource("m1", () => {
    throw enoent;
  });
  assert.equal(result.released, true);
  assert.equal(store.getMedia("m1")!.fileStatus, "deleted");
});

test("cleanup errors are sanitized; force release and reconcile recover stuck media", () => {
  const { store, path, addJob } = setup("recover");
  addJob("j1", "completed");
  const eperm = Object.assign(new Error(`EACCES: ${path}`), { code: "EACCES" });
  assert.throws(
    () =>
      store.releaseMediaSource("m1", () => {
        throw eperm;
      }),
    (error: Error & { code?: string }) =>
      error.code === "MEDIA_CLEANUP_FAILED" && !error.message.includes(path),
  );
  assert.equal(store.pendingMediaBytes(store.getMedia("m1")!.workspaceId), 5);
  assert.deepEqual(
    store.reconcileMediaRetention(() => {}),
    ["m1"],
  );
  assert.equal(store.pendingMediaBytes(store.getMedia("m1")!.workspaceId), 0);
});

test("force release discards failed media but never with an active job", () => {
  const { store, addJob } = setup("force");
  addJob("j1", "failed");
  assert.equal(store.releaseMediaSource("m1", () => {}).released, false);
  addJob("j2", "running");
  assert.equal(store.releaseMediaSource("m1", () => {}, { force: true }).released, false);
  store.updateJob("j2", { status: "cancelled" });
  assert.equal(store.releaseMediaSource("m1", () => {}, { force: true }).released, true);
});
