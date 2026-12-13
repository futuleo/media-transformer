import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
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
        schemaVersion: "1.0",
        format: "checklist",
        title: "Test setup",
        claims: [{
          statement: "Install the test dependency.",
          citations: [{
            evidenceId: "ev:00001",
            startSeconds: 12,
            endSeconds: 18.5,
          }],
        }],
        prerequisites: [{
          statement: "Install the test dependency.",
          citations: [{
            evidenceId: "ev:00001",
            startSeconds: 12,
            endSeconds: 18,
          }],
        }],
        steps: [{
          statement: "Install the test dependency.",
          citations: [{
            evidenceId: "ev:00001",
            startSeconds: 12,
            endSeconds: 18,
          }],
        }],
        verification: [{
          statement: "Confirm the test dependency is installed.",
          citations: [{
            evidenceId: "ev:00001",
            startSeconds: 12,
            endSeconds: 18,
          }],
        }],
        mistakes: [],
      });
    },
  };

  const output = await runMediaJob(store, "job-1", transcriber, provider);
  assert.equal(output.format, "checklist");
  assert.equal(store.getJob("job-1")?.status, "completed");
  assert.equal(store.listEvidence("media-1")[0].startSeconds, 12);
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
    "[ev:00001] 0.0-12.0s: Example evidence",
  ]);
  assert.match(prompt, /Prompt pack: media-transformer:1\.0\.0/);
  assert.doesNotMatch(prompt, /(sk-[A-Za-z0-9]{8}|\/Users\/leo|Authorization:\s*Bearer)/i);
  assert.equal(PROMPT_THRESHOLDS.validJsonRate, 1);
  assert.equal(PROMPT_THRESHOLDS.maxInvalidCitationRate, 0);
});

test("validates citations against persisted evidence and media duration", () => {
  const evidence = [{
    id: "ev:00001",
    mediaId: "media-1",
    startSeconds: 10,
    endSeconds: 20,
    excerpt: "Persisted excerpt",
    confidence: 1,
  }];
  const valid = JSON.stringify({
    schemaVersion: "1.0",
    format: "summary",
    title: "Valid summary",
    summary: {
      statement: "A supported summary.",
      citations: [{
        evidenceId: "ev:00001",
        startSeconds: 10,
        endSeconds: 15,
      }],
    },
    claims: [{
      statement: "A supported claim.",
      citations: [{
        evidenceId: "ev:00001",
        startSeconds: 10,
        endSeconds: 15,
      }],
    }],
    decisions: [],
    openQuestions: [],
    timeline: [],
  });
  assert.doesNotThrow(() =>
    parseAndValidatePromptOutput(valid, "summary", evidence, 30),
  );

  const outOfRange = valid.replace('"startSeconds":10', '"startSeconds":21');
  assert.throws(
    () => parseAndValidatePromptOutput(outOfRange, "summary", evidence, 30),
    PromptOutputValidationError,
  );

  const unknownId = valid.replaceAll("ev:00001", "ev:99999");
  assert.throws(
    () => parseAndValidatePromptOutput(unknownId, "summary", evidence, 30),
    PromptOutputValidationError,
  );

  const exceedsDuration = valid.replace('"endSeconds":15', '"endSeconds":31');
  assert.throws(
    () => parseAndValidatePromptOutput(exceedsDuration, "summary", evidence, 30),
    PromptOutputValidationError,
  );
});

test("rejects invalid JSON and unsupported claim formats", () => {
  const evidence = [{
    id: "ev:00001",
    mediaId: "media-1",
    startSeconds: 0,
    endSeconds: 10,
    excerpt: "Persisted excerpt",
    confidence: 1,
  }];
  assert.throws(
    () => parseAndValidatePromptOutput("{bad", "checklist", evidence, 10),
    /not valid JSON/,
  );
  assert.throws(
    () => parseAndValidatePromptOutput(JSON.stringify({
      schemaVersion: "1.0",
      format: "checklist",
      title: "Unsupported",
      claims: [{
        statement: "A claim without a citation",
        citations: [],
      }],
      prerequisites: [],
      steps: [],
      verification: [],
      mistakes: [],
    }), "checklist", evidence, 10),
    PromptOutputValidationError,
  );
});

test("rejects non-finite and empty transcript evidence", async () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-"));
  const store = new SQLiteStore(join(directory, "test.db"));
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

  const transcriber: Transcriber = {
    async transcribe(): Promise<TranscriptSegment[]> {
      return [{
        id: "segment-1",
        mediaId: "media-1",
        startSeconds: Number.NaN,
        endSeconds: 10,
        text: "",
      }];
    },
  };
  const provider: ChatProvider = {
    name: "fake",
    async complete(): Promise<string> {
      throw new Error("Provider should not run");
    },
  };

  await assert.rejects(
    () => runMediaJob(store, "job-1", transcriber, provider),
    PromptOutputValidationError,
  );
  assert.equal(store.getJob("job-1")?.status, "failed");
  assert.match(store.getJob("job-1")?.error ?? "", /invalid, non-finite/);
  store.close();
});

test("clearing transcript evidence removes stale persisted evidence", () => {
  const directory = mkdtempSync(join(tmpdir(), "media-transformer-"));
  const store = new SQLiteStore(join(directory, "test.db"));
  const now = new Date().toISOString();
  store.addMedia({
    id: "media-1",
    originalName: "lesson.mp4",
    path: "/tmp/lesson.mp4",
    sha256: "sha",
    createdAt: now,
  });
  store.replaceSegments([{
    id: "segment-1",
    mediaId: "media-1",
    startSeconds: 0,
    endSeconds: 10,
    text: "Stale transcript",
  }]);
  store.replaceEvidence([{
    id: "ev:00001",
    mediaId: "media-1",
    startSeconds: 0,
    endSeconds: 10,
    excerpt: "Stale transcript",
    confidence: 1,
  }]);

  store.replaceSegments([], "media-1");
  store.replaceEvidence([], "media-1");

  assert.deepEqual(store.listSegments("media-1"), []);
  assert.deepEqual(store.listEvidence("media-1"), []);
  store.close();
});
