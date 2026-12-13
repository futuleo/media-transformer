import assert from "node:assert/strict";
import test from "node:test";
import type {
  Job,
  Provider,
  SearchResult,
  Source,
  TranscriptSegment,
} from "../src/shared/types/contracts";
import { ApiError } from "../src/shared/api/mediaApi";
import { parseOutputSections } from "../src/shared/lib/output";
import {
  describeImportError,
  validateYouTubeUrl,
} from "../src/features/source-add/model/importUrl";
import {
  canLeaveStep,
  canStartJob,
  toJobRequest,
  type JobDraft,
} from "../src/features/outcome-create/model/outcomeForm";
import {
  countJobsBySource,
  hasActiveJobs,
  isRetryableStatus,
  jobSourceId,
  jobsForSource,
} from "../src/entities/job/model/job";
import { defaultProviderName } from "../src/entities/provider/model/provider";
import { isProcessable, processableReason } from "../src/entities/source/model/source";
import { playerKind } from "../src/entities/media/model/media";
import { segmentAt } from "../src/widgets/job-detail/model/transcript";
import { resolveSearchTarget } from "../src/widgets/workspace-search/model/target";

const local: Provider = { name: "ollama", local: true, external: false };
const external: Provider = {
  name: "openai",
  local: false,
  external: true,
  endpointHost: "api.example.com",
};

function source(overrides: Partial<Source> = {}): Source {
  return {
    id: "source-1",
    workspaceId: "ws-1",
    name: "Lecture",
    sourceType: "media",
    mediaId: "media-1",
    status: "ready",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    mediaId: "media-1",
    status: "completed",
    goal: "Goal",
    outputFormat: "summary",
    provider: "ollama",
    progress: 1,
    stages: {},
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

test("YouTube URL validation returns a next action for bad input", () => {
  assert.equal(validateYouTubeUrl("https://www.youtube.com/watch?v=abc"), null);
  assert.equal(validateYouTubeUrl("https://youtu.be/abc"), null);
  assert.match(validateYouTubeUrl("") ?? "", /Enter a YouTube URL/);
  assert.match(validateYouTubeUrl("not a url") ?? "", /full link/);
  assert.match(validateYouTubeUrl("https://example.com/watch?v=abc") ?? "", /youtube\.com/);
  assert.match(validateYouTubeUrl("https://notyoutube.com/x") ?? "", /youtube\.com/);
});

test("import errors map API codes to actionable messages", () => {
  assert.match(
    describeImportError(new ApiError("x", 422, "CAPTIONS_UNAVAILABLE"), "fallback"),
    /no usable captions/,
  );
  assert.match(
    describeImportError(new ApiError("x", 503, "MISSING_YOUTUBE_CREDENTIALS"), "fallback"),
    /administrator/,
  );
  assert.equal(
    describeImportError(new ApiError("Server said no", 400), "fallback"),
    "Server said no",
  );
  assert.equal(describeImportError("boom", "fallback"), "fallback");
});

test("outcomes require a goal, a stored source, and acknowledgement for external providers", () => {
  const draft: JobDraft = {
    sourceId: "source-1",
    goal: "Summarize",
    format: "summary",
    provider: "openai",
    externalTrafficAcknowledged: false,
  };
  const providers = [local, external];
  assert.equal(canStartJob(draft, [source()], providers), false);
  assert.equal(
    canStartJob({ ...draft, externalTrafficAcknowledged: true }, [source()], providers),
    true,
  );
  assert.equal(canStartJob({ ...draft, provider: "ollama" }, [source()], providers), true);
  assert.equal(
    canStartJob({ ...draft, provider: "ollama", goal: "  " }, [source()], providers),
    false,
  );
  assert.equal(
    canStartJob({ ...draft, provider: "ollama" }, [source({ mediaId: undefined })], providers),
    false,
  );
  assert.equal(canStartJob({ ...draft, provider: "missing" }, [source()], providers), false);
});

test("wizard steps gate on the inputs they own", () => {
  const draft: JobDraft = {
    sourceId: "source-1",
    goal: "Summarize",
    format: "summary",
    provider: "openai",
    externalTrafficAcknowledged: false,
  };
  const providers = [local, external];
  assert.equal(canLeaveStep(1, draft, [source()], providers), true);
  assert.equal(canLeaveStep(1, { ...draft, sourceId: "" }, [source()], providers), false);
  assert.equal(canLeaveStep(1, draft, [source({ mediaId: undefined })], providers), false);
  assert.equal(canLeaveStep(2, { ...draft, goal: " " }, [source()], providers), false);
  assert.equal(canLeaveStep(2, draft, [source()], providers), true);
  assert.equal(canLeaveStep(3, draft, [source()], providers), false);
  assert.equal(
    canLeaveStep(3, { ...draft, externalTrafficAcknowledged: true }, [source()], providers),
    true,
  );
});

test("acknowledgement is only sent for external providers", () => {
  const draft: JobDraft = {
    sourceId: "source-1",
    goal: " Summarize ",
    format: "summary",
    provider: "ollama",
    externalTrafficAcknowledged: true,
  };
  const localRequest = toJobRequest(draft, source(), local);
  assert.equal(localRequest.externalTrafficAcknowledged, undefined);
  assert.equal(localRequest.goal, "Summarize");
  assert.equal(localRequest.workspaceId, "ws-1");
  assert.equal(toJobRequest(draft, source(), external).externalTrafficAcknowledged, true);
  assert.deepEqual(localRequest.sourceIds, ["source-1"]);
});

test("multi-source jobs count toward every selected source", () => {
  const sources = [source(), source({ id: "source-2", mediaId: "media-2" })];
  const multi = job({ id: "multi", sourceId: "source-1", sourceIds: ["source-1", "source-2"] });
  assert.equal(countJobsBySource([multi], sources).get("source-2"), 1);
  assert.deepEqual(
    jobsForSource([multi], sources, "source-2").map((j) => j.id),
    ["multi"],
  );
});

test("default provider prefers the local default and falls back sensibly", () => {
  assert.equal(defaultProviderName([external, local]), "ollama");
  assert.equal(
    defaultProviderName([external, { name: "lmstudio", local: true, external: false }]),
    "lmstudio",
  );
  assert.equal(defaultProviderName([external]), "openai");
  assert.equal(defaultProviderName([]), "ollama");
});

test("jobs resolve to their source, newest first, with legacy media fallback", () => {
  const sources = [source(), source({ id: "source-2", mediaId: "media-2" })];
  const jobs = [
    job({ id: "old", sourceId: "source-1", createdAt: "2026-01-01T00:00:00Z" }),
    job({ id: "new", mediaId: "media-1", createdAt: "2026-02-01T00:00:00Z" }),
    job({ id: "other", mediaId: "media-2", sourceId: "source-2" }),
  ];
  assert.equal(jobSourceId(jobs[1], sources), "source-1");
  assert.deepEqual(jobsForSource(jobs, sources, null).map((item) => item.id)[0], "new");
  assert.deepEqual(
    jobsForSource(jobs, sources, "source-1").map((item) => item.id),
    ["new", "old"],
  );
  assert.deepEqual([...countJobsBySource(jobs, sources)].sort(), [
    ["source-1", 2],
    ["source-2", 1],
  ]);
});

test("job status helpers classify active and retryable states", () => {
  assert.equal(hasActiveJobs([job({ status: "queued" })]), true);
  assert.equal(hasActiveJobs([job({ status: "completed" })]), false);
  assert.equal(isRetryableStatus("failed"), true);
  assert.equal(isRetryableStatus("cancelled"), true);
  assert.equal(isRetryableStatus("running"), false);
});

test("only ready sources with media can be processed and others explain why", () => {
  assert.equal(isProcessable(source()), true);
  assert.equal(isProcessable(source({ status: "processing" })), false);
  assert.equal(isProcessable(source({ mediaId: undefined })), false);
  assert.match(processableReason(source({ status: "failed" })) ?? "", /Import failed/);
  assert.equal(processableReason(source()), null);
});

test("player appears only for audio and video media", () => {
  const base = { id: "m", originalName: "x", path: "p", sha256: "s", createdAt: "" };
  assert.equal(playerKind({ ...base, contentType: "audio/mpeg" }), "audio");
  assert.equal(playerKind({ ...base, contentType: "video/mp4" }), "video");
  assert.equal(playerKind({ ...base, contentType: "text/vtt" }), null);
  assert.equal(playerKind(undefined), null);
});

test("output sections require known evidence ids", () => {
  const known = new Set(["e1"]);
  const valid = { sections: [{ title: "T", content: "C", evidence_ids: ["e1"] }] };
  assert.equal(parseOutputSections(valid, known).length, 1);
  assert.deepEqual(
    parseOutputSections(
      { sections: [{ title: "T", content: "C", evidence_ids: ["nope"] }] },
      known,
    ),
    [],
  );
  assert.deepEqual(parseOutputSections(null, known), []);
});

test("transcript lookup finds the containing or closest preceding segment", () => {
  const segments: TranscriptSegment[] = [
    { id: "a", mediaId: "m", startSeconds: 0, endSeconds: 5, text: "a" },
    { id: "b", mediaId: "m", startSeconds: 10, endSeconds: 15, text: "b" },
  ];
  assert.equal(segmentAt(segments, 2)?.id, "a");
  assert.equal(segmentAt(segments, 12)?.id, "b");
  assert.equal(segmentAt(segments, 7)?.id, "a");
  assert.equal(segmentAt([], 3), undefined);
});

test("search results open their job at the timestamp, else the source, else nowhere", () => {
  const base: SearchResult = { entityType: "transcript", entityId: "x", excerpt: "e", rank: 1 };
  const sources = [source()];
  assert.deepEqual(resolveSearchTarget({ ...base, jobId: "job-1", startSeconds: 65 }, sources), {
    kind: "job",
    jobId: "job-1",
    seconds: 65,
    label: "Open outcome at 1:05",
  });
  assert.equal(resolveSearchTarget({ ...base, jobId: "job-1" }, sources)?.kind, "job");
  assert.deepEqual(
    resolveSearchTarget({ ...base, entityType: "document", mediaId: "media-1" }, sources),
    {
      kind: "source",
      sourceId: "source-1",
      label: "Show in Sources",
    },
  );
  assert.equal(resolveSearchTarget(base, sources), null);
});
