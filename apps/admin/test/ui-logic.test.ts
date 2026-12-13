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
import { describeOutput, outputDownloads, parseOutputSections } from "../src/shared/lib/output";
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
  jobsForSource,
  jobSourceLabel,
  sortJobsNewestFirst,
  hasActiveJobs,
  isRetryableStatus,
  jobSourceIds,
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
    sourceIds: ["source-1"],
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
    sourceIds: ["source-1"],
    goal: "Summarize",
    format: "summary",
    provider: "openai",
    externalTrafficAcknowledged: false,
  };
  const providers = [local, external];
  assert.equal(canLeaveStep(1, draft, [source()], providers), true);
  assert.equal(canLeaveStep(1, { ...draft, sourceIds: [] }, [source()], providers), false);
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
    sourceIds: ["source-1"],
    goal: " Summarize ",
    format: "summary",
    provider: "ollama",
    externalTrafficAcknowledged: true,
  };
  const localRequest = toJobRequest(draft, [source()], local);
  assert.equal(localRequest.externalTrafficAcknowledged, undefined);
  assert.equal(localRequest.goal, "Summarize");
  assert.equal(localRequest.workspaceId, "ws-1");
  assert.equal(toJobRequest(draft, [source()], external).externalTrafficAcknowledged, true);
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

test("jobs resolve to every source, newest first, with legacy fallbacks", () => {
  const sources = [
    source(),
    source({ id: "source-2", name: "Second", mediaId: "media-2" }),
    source({ id: "source-3", name: "Third", mediaId: "media-3" }),
  ];
  const jobs = [
    job({ id: "old", sourceId: "source-1", createdAt: "2026-01-01T00:00:00Z" }),
    job({ id: "new", mediaId: "media-1", createdAt: "2026-02-01T00:00:00Z" }),
    job({ id: "multi", sourceIds: ["source-1", "source-2", "source-3"] }),
  ];
  assert.deepEqual(jobSourceIds(jobs[1], sources), ["source-1"]);
  assert.deepEqual(jobSourceIds(jobs[2], sources), ["source-1", "source-2", "source-3"]);
  assert.equal(jobSourceLabel(jobs[2], sources), "Lecture + 2 more");
  assert.equal(jobSourceLabel(jobs[0], sources), "Lecture");
  assert.equal(sortJobsNewestFirst(jobs)[0].id, "new");
  assert.deepEqual([...countJobsBySource(jobs, sources)].sort(), [
    ["source-1", 3],
    ["source-2", 1],
    ["source-3", 1],
  ]);
});

test("a multi-source outcome carries every selected source id and rejects invalid picks", () => {
  const sources = [
    source(),
    source({ id: "source-2", mediaId: "media-2" }),
    source({ id: "source-3", mediaId: "media-3", status: "processing" }),
    source({ id: "source-4", mediaId: undefined }),
  ];
  const draft: JobDraft = {
    sourceIds: ["source-2", "source-1"],
    goal: "Compare",
    format: "summary",
    provider: "ollama",
    externalTrafficAcknowledged: false,
  };
  const providers = [local, external];
  assert.equal(canStartJob(draft, sources, providers), true);
  const request = toJobRequest(draft, sources, local);
  assert.deepEqual(request.sourceIds, ["source-1", "source-2"]);
  assert.equal("mediaId" in request, false);
  assert.equal("sourceId" in request, false);
  assert.equal(canLeaveStep(1, { ...draft, sourceIds: [] }, sources, providers), false);
  assert.equal(
    canLeaveStep(1, { ...draft, sourceIds: ["source-1", "source-3"] }, sources, providers),
    false,
  );
  assert.equal(
    canLeaveStep(1, { ...draft, sourceIds: ["source-1", "source-4"] }, sources, providers),
    false,
  );
  assert.equal(canLeaveStep(1, { ...draft, sourceIds: ["gone"] }, sources, providers), false);
  const many = Array.from({ length: 25 }, (_, i) => source({ id: `s${i}`, mediaId: `m${i}` }));
  assert.equal(
    toJobRequest({ ...draft, sourceIds: many.map((item) => item.id) }, many, local).sourceIds
      .length,
    25,
  );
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

test("output view never hides an artifact: verified, unverified, or raw", () => {
  const known = new Set(["e1"]);
  const valid = { sections: [{ title: "T", content: "C", evidence_ids: ["e1"] }] };
  assert.equal(describeOutput(valid, known)?.kind, "verified");

  const missing = {
    sections: [
      { title: "A", content: "a", evidence_ids: ["e1"] },
      { title: "B", content: "b", evidence_ids: ["nope"] },
      { title: "C", content: "c" },
    ],
  };
  const unverified = describeOutput(missing, known);
  assert.equal(unverified?.kind, "unverified");
  if (unverified?.kind === "unverified") {
    assert.equal(unverified.sections.length, 3);
    assert.equal(unverified.unverifiedCount, 2);
    assert.deepEqual(unverified.sections[1].missing_evidence_ids, ["nope"]);
  }

  const raw = describeOutput({ summary: "free form" }, known);
  assert.equal(raw?.kind, "raw");
  if (raw?.kind === "raw") assert.match(raw.text, /"summary": "free form"/);
  assert.equal(describeOutput(null, known), null);
});

test("downloads always include JSON and add Markdown for readable sections", () => {
  const known = new Set(["e1"]);
  const value = { sections: [{ title: "Intro", content: "Hello", evidence_ids: ["gone"] }] };
  const [json, markdown] = outputDownloads("job:1/x", "Checklist · Lecture", value, known);
  assert.equal(json.filename, "outcome-job-1-x.json");
  assert.equal(json.mimeType, "application/json");
  assert.deepEqual(JSON.parse(json.content), value);
  assert.equal(markdown.filename, "outcome-job-1-x.md");
  assert.equal(
    markdown.content,
    "# Checklist · Lecture\n\n## Intro\n\nHello\n\n_Evidence: gone Evidence not fully verified._\n",
  );
  const [, verified] = outputDownloads(
    "job-4",
    "T",
    { sections: [{ title: "A", content: "B", evidence_ids: ["e1"] }] },
    known,
  );
  assert.equal(verified.content, "# T\n\n## A\n\nB\n\n_Evidence: e1_\n");

  const rawOnly = outputDownloads("job-2", "T", { other: true }, known);
  assert.deepEqual(
    rawOnly.map((item) => item.filename),
    ["outcome-job-2.json"],
  );
  assert.deepEqual(outputDownloads("job-3", "T", null, known), []);
});

test("transcript lookup finds the containing or closest preceding segment", () => {
  const segments: TranscriptSegment[] = [
    { id: "a", mediaId: "m", startSeconds: 0, endSeconds: 5, text: "a" },
    { id: "b", mediaId: "m2", startSeconds: 10, endSeconds: 15, text: "b" },
  ];
  assert.equal(segmentAt(segments, 2)?.id, "a");
  assert.equal(segmentAt(segments, 12)?.id, "b");
  assert.equal(segmentAt(segments, 12, "m")?.id, "a");
  assert.equal(segmentAt(segments, 12, "m2")?.id, "b");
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
  assert.equal(
    resolveSearchTarget({ ...base, jobId: "job-1", mediaId: "media-2", startSeconds: 12 }, sources)
      ?.kind,
    "job",
  );
  assert.equal(
    (
      resolveSearchTarget(
        { ...base, jobId: "job-1", mediaId: "media-2", startSeconds: 12 },
        sources,
      ) as { mediaId?: string }
    ).mediaId,
    "media-2",
  );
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
