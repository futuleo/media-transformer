import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ResourceInUseError, SQLiteStore } from "../src/index.js";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "mt-manage-"));
  const store = new SQLiteStore(join(dir, "t.db"));
  const now = new Date().toISOString();
  const ws = store.createWorkspace({
    id: "w1",
    name: "Research",
    description: "Old",
    createdAt: now,
    updatedAt: now,
  });
  const path = join(dir, "video.mp4");
  writeFileSync(path, "bytes");
  store.addMedia({
    id: "m1",
    workspaceId: ws.id,
    originalName: "video.mp4",
    path,
    sha256: "abc",
    sizeBytes: 5,
    createdAt: now,
  });
  store.createSource({
    id: "s1",
    workspaceId: ws.id,
    name: "Lecture",
    sourceType: "media",
    mediaId: "m1",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  store.addJob({
    id: "j1",
    mediaId: "m1",
    workspaceId: ws.id,
    sourceId: "s1",
    status: "completed",
    goal: "g",
    outputFormat: "checklist",
    provider: "fake",
    progress: 1,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  store.replaceSegments(
    [{ id: "seg1", mediaId: "m1", jobId: "j1", startSeconds: 1, endSeconds: 2, text: "needle" }],
    "j1",
  );
  store.addOutput({
    id: "o1",
    jobId: "j1",
    format: "checklist",
    contentJson: { title: "T" },
    createdAt: now,
  });
  return { store, ws, path, dir, now };
}

test("workspace and source updates trim input and keep unchanged fields", () => {
  const { store, ws } = setup();
  const renamed = store.updateWorkspace(ws.id, { name: "  Notes  " });
  assert.equal(renamed?.name, "Notes");
  assert.equal(renamed?.description, "Old");
  assert.equal(store.updateWorkspace(ws.id, { description: "  " })?.description, undefined);
  assert.equal(store.updateWorkspace("missing", { name: "x" }), undefined);
  assert.equal(store.updateSource("s1", { name: " Talk " })?.name, "Talk");
});

test("deleting a job removes its output and evidence but keeps the source", () => {
  const { store } = setup();
  assert.equal(store.deleteJob("j1"), true);
  assert.equal(store.getJob("j1"), undefined);
  assert.equal(store.getOutput("j1"), undefined);
  assert.equal(store.listSegmentsForJob("j1").length, 0);
  assert.ok(store.getSource("s1"));
  assert.equal(store.deleteJob("j1"), false);
});

test("deleting a source unlinks its outcomes but keeps the media they use", () => {
  const { store, ws, path } = setup();
  assert.equal(store.deleteSource("s1"), true);
  assert.equal(store.getSource("s1"), undefined);
  assert.equal(store.getJob("j1")?.sourceId, undefined);
  assert.equal(store.searchContent("needle", ws.id, "s1").length, 0);
  assert.ok(store.getMedia("m1"));
  assert.ok(existsSync(path));
  assert.equal(store.deleteSource("s1"), false);
});

test("deleting a workspace removes its sources, outcomes, and media records", () => {
  const { store, ws } = setup();
  assert.equal(store.deleteWorkspace(ws.id), true);
  assert.equal(store.getWorkspace(ws.id), undefined);
  assert.equal(store.getJob("j1"), undefined);
  assert.equal(store.getSource("s1"), undefined);
  assert.equal(store.getMedia("m1"), undefined);
  assert.equal(store.searchContent("needle").length, 0);
  assert.equal(store.deleteWorkspace(ws.id), false);
});

test("deleting a source without outcomes removes its media, file, and search entries", () => {
  const { store, ws, path } = setup();
  store.deleteJob("j1");
  assert.equal(store.deleteSource("s1"), true);
  assert.equal(store.getMedia("m1"), undefined);
  assert.equal(existsSync(path), false);
  assert.equal(store.searchContent("needle", ws.id).length, 0);
});

test("delete is refused while a job is queued or running", () => {
  const { store, ws, path, now } = setup();
  store.addJob({
    id: "j2",
    mediaId: "m1",
    workspaceId: ws.id,
    sourceId: "s1",
    status: "running",
    goal: "g",
    outputFormat: "checklist",
    provider: "fake",
    progress: 0.5,
    stages: {},
    createdAt: now,
    updatedAt: now,
  });
  assert.throws(() => store.deleteJob("j2"), ResourceInUseError);
  assert.throws(() => store.deleteSource("s1"), ResourceInUseError);
  assert.throws(() => store.deleteWorkspace(ws.id), ResourceInUseError);
  assert.ok(store.getJob("j2"));
  assert.ok(store.getSource("s1"));
  assert.ok(existsSync(path));
});

test("deleting the last outcome of a removed source reclaims its media file", () => {
  const { store, path } = setup();
  store.deleteSource("s1");
  assert.ok(existsSync(path));
  assert.equal(store.deleteJob("j1"), true);
  assert.equal(store.getMedia("m1"), undefined);
  assert.equal(existsSync(path), false);
});
