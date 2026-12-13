import { randomUUID } from "node:crypto";
import type {
  ChatProvider,
  Evidence,
  Job,
  OutputArtifact,
  OutputFormat,
  Transcriber,
} from "./types.js";
import { SQLiteStore } from "./storage.js";
import {
  createPromptPlan,
  createPromptTemplate,
  evidenceCatalogFor,
  parseAndValidatePromptOutput,
  PromptOutputValidationError,
} from "./prompts.js";

export const OUTPUT_FORMATS: OutputFormat[] = [
  "summary",
  "presentation",
  "checklist",
  "training",
  "research",
];

export class JobCancelledError extends Error {
  constructor(public readonly jobId: string) {
    super(`Job cancelled: ${jobId}`);
    this.name = "JobCancelledError";
  }
}

export type PipelineErrorCode =
  | "INVALID_PROVIDER_OUTPUT"
  | "INVALID_OUTPUT_SCHEMA";

export class PipelineError extends Error {
  constructor(
    readonly code: PipelineErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PipelineError";
  }
}

export function validateTimestampRange(
  startSeconds: number,
  endSeconds: number,
  mediaDurationSeconds?: number,
): void {
  if (
    !Number.isFinite(startSeconds) ||
    !Number.isFinite(endSeconds) ||
    startSeconds < 0 ||
    endSeconds <= startSeconds ||
    (mediaDurationSeconds !== undefined &&
      endSeconds > mediaDurationSeconds)
  ) {
    throw new PipelineError(
      "INVALID_OUTPUT_SCHEMA",
      "Evidence contains an invalid timestamp range",
    );
  }
}

export function validateEvidence(
  evidence: Evidence,
  mediaDurationSeconds?: number,
): void {
  validateTimestampRange(
    evidence.startSeconds,
    evidence.endSeconds,
    mediaDurationSeconds,
  );
  if (
    evidence.mediaId.length === 0 ||
    evidence.excerpt.trim().length === 0 ||
    evidence.confidence < 0 ||
    evidence.confidence > 1
  ) {
    throw new PipelineError(
      "INVALID_OUTPUT_SCHEMA",
      "Evidence contains invalid required fields",
    );
  }
}

export function formatPrompt(
  goal: string,
  outputFormat: OutputFormat,
  transcriptChunks: string[],
): string {
  const plan = createPromptPlan(goal, outputFormat);
  return createPromptTemplate(outputFormat).render(plan, transcriptChunks);
}

export function parseTypedOutput(
  response: string,
  validEvidenceIds?: ReadonlySet<string>,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(response);
  } catch {
    throw new PipelineError("INVALID_PROVIDER_OUTPUT", "Provider returned invalid JSON");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new PipelineError("INVALID_OUTPUT_SCHEMA", "Provider returned invalid output");
  }
  const sections = (parsed as { sections?: unknown }).sections;
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new PipelineError(
      "INVALID_OUTPUT_SCHEMA",
      "Provider output must contain at least one section",
    );
  }
  let hasEvidenceLinkedContent = false;
  for (const section of sections) {
    if (typeof section !== "object" || section === null) {
      throw new PipelineError("INVALID_OUTPUT_SCHEMA", "Provider output contains an invalid section");
    }
    const candidate = section as {
      title?: unknown;
      content?: unknown;
      evidence_ids?: unknown;
    };
    if (
      typeof candidate.title !== "string" ||
      typeof candidate.content !== "string" ||
      candidate.title.trim().length === 0 ||
      candidate.content.trim().length === 0 ||
      !Array.isArray(candidate.evidence_ids) ||
      !candidate.evidence_ids.every((id) => typeof id === "string")
    ) {
      throw new PipelineError(
        "INVALID_OUTPUT_SCHEMA",
        "Provider output contains an invalid section schema",
      );
    }
    if (
      validEvidenceIds &&
      !candidate.evidence_ids.every((id) => validEvidenceIds.has(id as string))
    ) {
      throw new PipelineError("INVALID_OUTPUT_SCHEMA", "Provider output references unknown evidence");
    }
    if (candidate.evidence_ids.length > 0) hasEvidenceLinkedContent = true;
  }
  if (!hasEvidenceLinkedContent) {
    throw new PipelineError(
      "INVALID_OUTPUT_SCHEMA",
      "Provider output must link at least one section to evidence",
    );
  }
  return parsed as Record<string, unknown>;
}

export async function runMediaJob(
  store: SQLiteStore,
  jobId: string,
  transcriber: Transcriber,
  provider: ChatProvider,
  options?: { signal?: AbortSignal },
): Promise<OutputArtifact> {
  const job = store.getJob(jobId);
  if (!job) throw new Error(`Unknown job: ${jobId}`);
  const media = store.getMedia(job.mediaId);
  if (!media) throw new Error(`Unknown media: ${job.mediaId}`);
  if (!OUTPUT_FORMATS.includes(job.outputFormat)) {
    throw new Error(`Unsupported output format: ${job.outputFormat}`);
  }

  const throwIfCancelled = (): void => {
    if (options?.signal?.aborted || store.getJob(jobId)?.status === "cancelled") {
      throw new JobCancelledError(jobId);
    }
  };

  if (!store.claimJob(jobId)) {
    throwIfCancelled();
    throw new Error(`Job is not queued: ${jobId}`);
  }

  let stages: Job["stages"] = {
    ingest: { status: "completed" },
    transcribe: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.1, stages });
  const segments = await transcriber.transcribe(media.path, media.id, {
    chunkSeconds: 300,
    overlapSeconds: 2,
    chunkStore: store,
    signal: options?.signal,
  });
  throwIfCancelled();
  for (const segment of segments) {
    if (
      !Number.isFinite(segment.startSeconds)
      || !Number.isFinite(segment.endSeconds)
      || segment.startSeconds < 0
      || segment.endSeconds < segment.startSeconds
      || typeof segment.text !== "string"
      || !segment.text.trim()
      || (media.durationSeconds !== undefined
        && (!Number.isFinite(media.durationSeconds)
          || segment.endSeconds > media.durationSeconds))
    ) {
      const message = `Transcript segment ${segment.id} is empty or has an invalid, non-finite, or out-of-duration range`;
      stages = {
        ...stages,
        transcribe: { status: "failed", error: message },
      };
      store.updateJob(jobId, {
        status: "failed",
        progress: 0.1,
        error: message,
        stages,
      });
      throw new PromptOutputValidationError(message);
    }
  }
  store.replaceSegments(
    segments.map((segment, index) => ({
      ...segment,
      id: `${jobId}:segment-${index + 1}`,
      jobId,
    })),
    jobId,
  );
  stages = {
    ...stages,
    transcribe: { status: "completed", segments: segments.length },
  };

  const evidence: Evidence[] = segments.map((segment, index) => ({
    id: `ev:${jobId}:${String(index + 1).padStart(5, "0")}`,
    mediaId: media.id,
    jobId,
    startSeconds: segment.startSeconds,
    endSeconds: segment.endSeconds,
    excerpt: segment.text,
    confidence: 1,
  }));
  for (const item of evidence) {
    validateEvidence(item, media.durationSeconds);
  }
  store.replaceEvidence(evidence, jobId);

  stages = {
    ...stages,
    analyze: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.55, stages });
  let contentJson: Record<string, unknown>;
  try {
    const plan = createPromptPlan(job.goal, job.outputFormat);
    const prompt = createPromptTemplate(job.outputFormat).render(
      plan,
      evidenceCatalogFor(evidence),
    );
    const response = await provider.complete(prompt, options?.signal);
    throwIfCancelled();
    contentJson = parseAndValidatePromptOutput(
      response,
      job.outputFormat,
      evidence,
      media.durationSeconds,
    );
  } catch (error) {
    throwIfCancelled();
    const message = error instanceof PromptOutputValidationError
      ? `invalid artifact schema: ${error.message}`
      : error instanceof Error
        ? error.message
        : "Provider analysis failed";
    stages = {
      ...stages,
      analyze: { status: "failed", error: message },
    };
    store.updateJob(jobId, {
      status: "failed",
      progress: 0.55,
      error: message,
      stages,
    });
    if (error instanceof PromptOutputValidationError) {
      throw new PromptOutputValidationError(message);
    }
    throw error;
  }

  stages = {
    ...stages,
    analyze: { status: "completed" },
    generate: { status: "completed" },
  };
  store.updateJob(jobId, { progress: 0.95, stages });

  const output: OutputArtifact = {
    id: randomUUID(),
    jobId,
    format: job.outputFormat,
    contentJson,
    createdAt: new Date().toISOString(),
  };
  const finalStages = { ...stages, render: { status: "completed" } };
  const completed = store.completeJob(jobId, output, finalStages);
  if (!completed) {
    throwIfCancelled();
    throw new Error(`Job could not be completed: ${jobId}`);
  }
  return completed;
}
