import { createHash, randomUUID } from "node:crypto";
import type {
  ChatProvider,
  Evidence,
  Job,
  OutputArtifact,
  OutputFormat,
  StageState,
  StructuredError,
  TranscriptSegment,
  Transcriber,
} from "./types.js";
import { SQLiteStore } from "./storage.js";

export const OUTPUT_FORMATS: OutputFormat[] = [
  "summary",
  "presentation",
  "checklist",
  "training",
  "research",
];

export function sha256Text(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function validateOutputFormat(format: OutputFormat): void {
  if (!OUTPUT_FORMATS.includes(format)) {
    throw new PipelineError("UNSUPPORTED_OUTPUT_FORMAT", `Unsupported output format: ${format}`, false);
  }
}

export function validateTimestampRange(
  startSeconds: number,
  endSeconds: number,
  mediaDurationSeconds?: number,
): void {
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds)) {
    throw new PipelineError("INVALID_TIMESTAMP", "Evidence timestamps must be finite.", false);
  }
  if (startSeconds < 0 || endSeconds < startSeconds) {
    throw new PipelineError("INVALID_TIMESTAMP", "Evidence timestamps must be non-negative and end after start.", false);
  }
  if (mediaDurationSeconds !== undefined) {
    if (!Number.isFinite(mediaDurationSeconds) || mediaDurationSeconds < 0) {
      throw new PipelineError("INVALID_MEDIA_DURATION", "Media duration is invalid.", false);
    }
    if (endSeconds > mediaDurationSeconds) {
      throw new PipelineError(
        "TIMESTAMP_OUT_OF_RANGE",
        `Evidence range ${startSeconds}-${endSeconds}s exceeds media duration ${mediaDurationSeconds}s.`,
        false,
      );
    }
  }
}

export function validateEvidence(evidence: Evidence[], mediaDurationSeconds?: number): void {
  for (const item of evidence) {
    validateTimestampRange(item.startSeconds, item.endSeconds, mediaDurationSeconds);
  }
}

export function validateTranscriptSegments(
  segments: TranscriptSegment[],
  mediaDurationSeconds?: number,
): void {
  for (const segment of segments) {
    if (!segment.id || !segment.mediaId) {
      throw new PipelineError("INVALID_TRANSCRIPT", "Transcript segments require id and mediaId.", false);
    }
    validateTimestampRange(segment.startSeconds, segment.endSeconds, mediaDurationSeconds);
  }
}

export class PipelineError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, retryable = false, details?: Record<string, unknown>) {
    super(message);
    this.name = "PipelineError";
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }

  toStructured(stage?: string): StructuredError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      stage,
      details: this.details,
      occurredAt: new Date().toISOString(),
    };
  }
}

export function formatPrompt(
  goal: string,
  outputFormat: OutputFormat,
  transcriptChunks: string[],
): string {
  validateOutputFormat(outputFormat);
  const instructions: Record<OutputFormat, string> = {
    summary: "Create an executive summary with decisions, open questions, and timeline.",
    presentation: "Create a concise presentation with title, sections, slides, and speaker notes.",
    checklist: "Create an ordered checklist with prerequisites, steps, verification, and mistakes.",
    training: "Create a training guide with objectives, lessons, exercises, and quiz.",
    research: "Create a research report with claims, evidence, confidence, and contradictions.",
  };
  return [
    "Process transcript evidence only. Do not invent facts.",
    "Return JSON only. Use {\"sections\":[{\"title\":\"\",\"content\":\"\",\"evidence_ids\":[]}]}.",
    `Goal: ${goal}`,
    `Output instruction: ${instructions[outputFormat]}`,
    "Transcript chunks:",
    ...transcriptChunks,
  ].join("\n");
}

export function createInitialStages(
  provider: string,
  modelVersion?: string,
  now = new Date().toISOString(),
): Record<string, StageState> {
  const names = ["ingest", "transcribe", "analyze", "generate", "render"];
  return Object.fromEntries(names.map((name, index) => [name, {
    name,
    status: index === 0 ? "completed" : "queued",
    provider,
    modelVersion,
    progress: index === 0 ? 1 : 0,
    retry: { status: "not_required", attempt: 0, maxAttempts: 3 },
    updatedAt: now,
    ...(index === 0 ? { completedAt: now } : {}),
  }]));
}

export function transitionStage(
  stages: Record<string, StageState>,
  stageName: string,
  update: Partial<StageState>,
  now = new Date().toISOString(),
): Record<string, StageState> {
  const current = stages[stageName];
  if (!current) throw new PipelineError("UNKNOWN_STAGE", `Unknown stage: ${stageName}`, false);
  const allowed: Record<StageState["status"], StageState["status"][]> = {
    queued: ["running", "cancelled"],
    running: ["completed", "failed", "cancelled"],
    completed: ["running"],
    failed: ["running", "cancelled"],
    cancelled: ["running"],
  };
  if (update.status && !allowed[current.status].includes(update.status)) {
    throw new PipelineError(
      "INVALID_STAGE_TRANSITION",
      `Cannot transition stage ${stageName} from ${current.status} to ${update.status}.`,
      false,
    );
  }
  return {
    ...stages,
    [stageName]: {
      ...current,
      ...update,
      name: stageName,
      updatedAt: now,
      ...(update.status === "running" && !current.startedAt ? { startedAt: now } : {}),
      ...(update.status === "completed" ? { completedAt: now, progress: 1 } : {}),
    },
  };
}

export function validateOutputContract(
  contentJson: Record<string, unknown>,
  format: OutputFormat,
  evidence: Evidence[],
): void {
  validateOutputFormat(format);
  const sections = contentJson.sections;
  if (!Array.isArray(sections)) {
    throw new PipelineError("INVALID_OUTPUT", "Output must contain a sections array.", false);
  }
  const evidenceIds = new Set(evidence.map((item) => item.id));
  for (const section of sections) {
    if (!section || typeof section !== "object") {
      throw new PipelineError("INVALID_OUTPUT", "Each output section must be an object.", false);
    }
    const record = section as Record<string, unknown>;
    if (typeof record.title !== "string" || typeof record.content !== "string") {
      throw new PipelineError("INVALID_OUTPUT", "Each section requires title and content strings.", false);
    }
    if (record.evidence_ids !== undefined) {
      if (!Array.isArray(record.evidence_ids) || !record.evidence_ids.every((id) => typeof id === "string")) {
        throw new PipelineError("INVALID_OUTPUT", "evidence_ids must be an array of strings.", false);
      }
      for (const id of record.evidence_ids as string[]) {
        if (!evidenceIds.has(id)) {
          throw new PipelineError("UNKNOWN_EVIDENCE", `Output references unknown evidence: ${id}`, false);
        }
      }
    }
  }
}

export async function runMediaJob(
  store: SQLiteStore,
  jobId: string,
  transcriber: Transcriber,
  provider: ChatProvider,
): Promise<OutputArtifact> {
  const job = store.getJob(jobId);
  if (!job) throw new PipelineError("UNKNOWN_JOB", `Unknown job: ${jobId}`, false);
  const media = store.getMedia(job.mediaId);
  if (!media) throw new PipelineError("UNKNOWN_MEDIA", `Unknown media: ${job.mediaId}`, false);
  validateOutputFormat(job.outputFormat);

  const existingOutput = store.getOutput(jobId);
  if (job.status === "completed" && existingOutput) return existingOutput;

  let stages = job.stages && Object.keys(job.stages).length > 0
    ? job.stages
    : createInitialStages(job.provider, job.modelVersion);
  const mediaInputHash = media.sha256;
  const jobInputHash = sha256Text(JSON.stringify({
    mediaId: media.id,
    sha256: media.sha256,
    goal: job.goal,
    outputFormat: job.outputFormat,
  }));

  store.updateJob(jobId, {
    status: "running",
    progress: 0.05,
    inputHash: jobInputHash,
    stages,
  });

  try {
    let segments = store.listSegments(media.id);
    if (stages.transcribe?.status !== "completed" || segments.length === 0) {
      stages = transitionStage(stages, "transcribe", {
        status: "running",
        progress: 0,
        provider: transcriber.providerVersion ?? "whisper.cpp",
        modelVersion: transcriber.modelVersion,
        inputHash: mediaInputHash,
      });
      store.updateJob(jobId, { progress: 0.1, stages });
      segments = await transcriber.transcribe(media.path, media.id);
      if (segments.length === 0) {
        throw new PipelineError("EMPTY_TRANSCRIPT", "Transcriber returned no transcript segments.", true);
      }
      validateTranscriptSegments(segments, media.durationSeconds);
      for (const segment of segments) {
        if (segment.mediaId !== media.id) {
          throw new PipelineError("INVALID_TRANSCRIPT", "Transcript segment belongs to another media.", false);
        }
      }
      store.replaceSegments(segments);
      stages = transitionStage(stages, "transcribe", {
        status: "completed",
        progress: 1,
        outputHash: sha256Text(JSON.stringify(segments)),
      });
      store.updateJob(jobId, { progress: 0.45, stages });
    }

    let evidence = store.listEvidence(media.id);
    validateEvidence(evidence, media.durationSeconds);
    if (evidence.length === 0) {
      evidence = segments.map((segment, index) => ({
        id: `ev:${String(index + 1).padStart(5, "0")}`,
        mediaId: media.id,
        startSeconds: segment.startSeconds,
        endSeconds: segment.endSeconds,
        excerpt: segment.text,
        confidence: 1,
      }));
      validateEvidence(evidence, media.durationSeconds);
      store.replaceEvidence(evidence);
    }

    let contentJson: Record<string, unknown> | undefined;
    const resumedOutput = store.getOutput(jobId);
    if (stages.analyze?.status === "completed" && resumedOutput) {
      contentJson = resumedOutput.contentJson;
    } else {
      stages = transitionStage(stages, "analyze", {
        status: "running",
        progress: 0,
        provider: provider.providerVersion ?? provider.name,
        modelVersion: provider.modelVersion,
        inputHash: sha256Text(JSON.stringify(segments)),
      });
      store.updateJob(jobId, { progress: 0.55, stages });
      const chunks = evidence.map((item) =>
        `[${item.id}] ${item.startSeconds.toFixed(1)}-${item.endSeconds.toFixed(1)}s: ${item.excerpt}`,
      );
      const response = await provider.complete(formatPrompt(job.goal, job.outputFormat, chunks));
      try {
        contentJson = JSON.parse(response) as Record<string, unknown>;
      } catch {
        contentJson = {
          sections: [{ title: "Generated output", content: response, evidence_ids: [] }],
        };
      }
      validateOutputContract(contentJson, job.outputFormat, evidence);
      stages = transitionStage(stages, "analyze", {
        status: "completed",
        progress: 1,
        outputHash: sha256Text(JSON.stringify(contentJson)),
      });
      store.updateJob(jobId, { progress: 0.75, stages });
    }

    stages = transitionStage(stages, "generate", { status: "running", progress: 0 });
    store.updateJob(jobId, { progress: 0.82, stages });
    stages = transitionStage(stages, "generate", { status: "completed", progress: 1 });
    stages = transitionStage(stages, "render", { status: "running", progress: 0 });
    store.updateJob(jobId, { progress: 0.95, stages });

    let output = resumedOutput;
    if (!output && contentJson) {
      output = {
        id: randomUUID(),
        jobId,
        format: job.outputFormat,
        contentJson,
        createdAt: new Date().toISOString(),
      };
      store.addOutput(output);
    }
    if (!output) throw new PipelineError("MISSING_OUTPUT", "No generated output is available.", false);

    stages = transitionStage(stages, "render", { status: "completed", progress: 1 });
    store.updateJob(jobId, {
      status: "completed",
      progress: 1,
      outputHash: sha256Text(JSON.stringify(output.contentJson)),
      stages,
    });
    return output;
  } catch (error) {
    const pipelineError = error instanceof PipelineError
      ? error
      : new PipelineError("PROVIDER_FAILURE", error instanceof Error ? error.message : String(error), true);
    const activeStage = stages.transcribe?.status === "running"
      ? "transcribe"
      : stages.analyze?.status === "running"
        ? "analyze"
        : "generate";
    stages = transitionStage(stages, activeStage, {
      status: "failed",
      progress: stages[activeStage]?.progress ?? 0,
      error: pipelineError.toStructured(activeStage),
      retry: {
        status: pipelineError.retryable ? "pending" : "exhausted",
        attempt: 1,
        maxAttempts: 3,
      },
    });
    store.updateJob(jobId, {
      status: "failed",
      error: pipelineError.toStructured(activeStage),
      stages,
    });
    throw pipelineError;
  }
}
