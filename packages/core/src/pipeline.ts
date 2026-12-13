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

export function validateEvidence(
  evidence: Evidence[],
  mediaDurationSeconds?: number,
  mediaId?: string,
): void {
  for (const item of evidence) {
    if (!item.id || (mediaId !== undefined && item.mediaId !== mediaId) ||
        !Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) {
      throw new PipelineError(
        "INVALID_EVIDENCE",
        "Evidence requires an id, matching media, and confidence between 0 and 1.",
        false,
      );
    }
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
  const names = ["ingest", "transcribe", "evidence", "analyze", "generate", "render"];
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
    if (!Array.isArray(record.evidence_ids) || record.evidence_ids.length === 0 ||
        !record.evidence_ids.every((id) => typeof id === "string")) {
      throw new PipelineError("INVALID_OUTPUT", "evidence_ids must be a non-empty array of strings.", false);
    }
    for (const id of record.evidence_ids as string[]) {
      if (!evidenceIds.has(id)) {
        throw new PipelineError("UNKNOWN_EVIDENCE", `Output references unknown evidence: ${id}`, false);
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
  if (job.status === "completed" && existingOutput) {
    if (existingOutput.jobId !== jobId || existingOutput.format !== job.outputFormat) {
      throw new PipelineError("INVALID_OUTPUT", "Stored output does not belong to this job and format.", false);
    }
    const evidence = store.listEvidence(job.mediaId);
    validateEvidence(evidence, media.durationSeconds, media.id);
    validateOutputContract(existingOutput.contentJson, job.outputFormat, evidence);
    return existingOutput;
  }
  if (job.status === "cancelled") {
    throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);
  }
  const maxAttempts = job.maxRetryAttempts ?? 3;
  const currentAttempt = job.retryAttempt ?? 0;
  if (job.status === "failed" && currentAttempt >= maxAttempts) {
    throw new PipelineError("RETRY_EXHAUSTED", "Job retry attempts are exhausted.", false);
  }
  if (job.status === "failed" &&
      typeof job.error === "object" &&
      job.error !== null &&
      job.error.retryable === false) {
    throw new PipelineError("RETRY_NOT_ALLOWED", "Job error is not retryable.", false);
  }

  const executionToken = randomUUID();
  if (!store.claimJob(jobId, executionToken)) {
    if (!store.isExecutionCurrent(jobId, executionToken) && store.getJob(jobId)?.status === "cancelled") {
      throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);
    }
    throw new PipelineError("EXECUTION_ALREADY_RUNNING", "A different execution is already running.", true);
  }

  let stages = job.stages && Object.keys(job.stages).length > 0
    ? job.stages
    : createInitialStages(job.provider, job.modelVersion);
  if (!stages.evidence) {
    stages = { ...stages, evidence: createInitialStages(job.provider, job.modelVersion).evidence };
  }
  let activeStage = "generate";
  const mediaInputHash = media.sha256;
  const jobInputHash = sha256Text(JSON.stringify({
    mediaId: media.id,
    sha256: media.sha256,
    goal: job.goal,
    outputFormat: job.outputFormat,
  }));

  store.updateJobIfExecution(jobId, executionToken, {
    status: "running",
    progress: 0.05,
    inputHash: jobInputHash,
    providerVersion: provider.providerVersion,
    modelVersion: provider.modelVersion,
    stages,
  });

  try {
    let segments = store.listSegments(media.id);
    if (stages.transcribe?.status !== "completed" || segments.length === 0) {
      activeStage = "transcribe";
      stages = transitionStage(stages, "transcribe", {
        status: "running",
        progress: 0,
        provider: transcriber.name ?? "whisper.cpp",
        modelVersion: transcriber.modelVersion,
        inputHash: mediaInputHash,
      });
      store.updateJobIfExecution(jobId, executionToken, { progress: 0.1, stages });
      if (!store.isExecutionCurrent(jobId, executionToken)) throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);
      segments = await transcriber.transcribe(media.path, media.id);
      if (!store.isExecutionCurrent(jobId, executionToken)) throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);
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
      store.updateJobIfExecution(jobId, executionToken, { progress: 0.45, stages });
    }

    activeStage = "evidence";
    stages = transitionStage(stages, "evidence", { status: "running", progress: 0 });
    store.updateJobIfExecution(jobId, executionToken, { progress: 0.48, stages });
    let evidence = store.listEvidence(media.id);
    validateEvidence(evidence, media.durationSeconds, media.id);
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
    stages = transitionStage(stages, "evidence", { status: "completed", progress: 1 });
    store.updateJobIfExecution(jobId, executionToken, { progress: 0.52, stages });

    let contentJson: Record<string, unknown> | undefined;
    const resumedOutput = store.getOutput(jobId);
    if (stages.analyze?.status === "completed" && resumedOutput) {
      contentJson = resumedOutput.contentJson;
      validateOutputContract(contentJson, job.outputFormat, evidence);
    } else {
      activeStage = "analyze";
      stages = transitionStage(stages, "analyze", {
        status: "running",
        progress: 0,
        provider: provider.name,
        modelVersion: provider.modelVersion,
        inputHash: sha256Text(JSON.stringify(segments)),
      });
      store.updateJobIfExecution(jobId, executionToken, { progress: 0.55, stages });
      if (!store.isExecutionCurrent(jobId, executionToken)) throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);
      const chunks = evidence.map((item) =>
        `[${item.id}] ${item.startSeconds.toFixed(1)}-${item.endSeconds.toFixed(1)}s: ${item.excerpt}`,
      );
      const response = await provider.complete(formatPrompt(job.goal, job.outputFormat, chunks));
      if (!store.isExecutionCurrent(jobId, executionToken)) throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);
      let parsedResponse: unknown;
      try {
        parsedResponse = JSON.parse(response);
      } catch {
        throw new PipelineError(
          "INVALID_PROVIDER_OUTPUT",
          "Provider returned invalid JSON.",
          true,
          { provider: provider.name, modelVersion: provider.modelVersion },
        );
      }
      if (!parsedResponse || typeof parsedResponse !== "object" || Array.isArray(parsedResponse)) {
        throw new PipelineError("INVALID_OUTPUT_SCHEMA", "Provider output must be a JSON object.", true);
      }
      contentJson = parsedResponse as Record<string, unknown>;
      validateOutputContract(contentJson, job.outputFormat, evidence);
      stages = transitionStage(stages, "analyze", {
        status: "completed",
        progress: 1,
        outputHash: sha256Text(JSON.stringify(contentJson)),
      });
      store.updateJobIfExecution(jobId, executionToken, { progress: 0.75, stages });
    }

    activeStage = "generate";
    stages = transitionStage(stages, "generate", { status: "running", progress: 0 });
    store.updateJobIfExecution(jobId, executionToken, { progress: 0.82, stages });
    stages = transitionStage(stages, "generate", { status: "completed", progress: 1 });
    activeStage = "render";
    stages = transitionStage(stages, "render", { status: "running", progress: 0 });
    store.updateJobIfExecution(jobId, executionToken, { progress: 0.95, stages });
    if (!store.isExecutionCurrent(jobId, executionToken)) throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);

    let output = resumedOutput;
    if (!output && contentJson) {
      output = {
        id: randomUUID(),
        jobId,
        format: job.outputFormat,
        contentJson,
        createdAt: new Date().toISOString(),
      };
    }
    if (!output) throw new PipelineError("MISSING_OUTPUT", "No generated output is available.", false);

    stages = transitionStage(stages, "render", { status: "completed", progress: 1 });
    const outputHash = sha256Text(JSON.stringify(output.contentJson));
    if (!store.completeJobAtomically(jobId, executionToken, output, stages, outputHash)) {
      throw new PipelineError("JOB_CANCELLED", "Job was cancelled or superseded before completion.", false);
    }
    return output;
  } catch (error) {
    if (!store.isExecutionCurrent(jobId, executionToken)) {
      throw new PipelineError("JOB_CANCELLED", "Job has been cancelled.", false);
    }
    const pipelineError = error instanceof PipelineError
      ? error
      : new PipelineError("PROVIDER_FAILURE", error instanceof Error ? error.message : String(error), true);
    if (stages[activeStage]?.status === "running") {
      stages = transitionStage(stages, activeStage, {
        status: "failed",
        progress: stages[activeStage]?.progress ?? 0,
        error: pipelineError.toStructured(activeStage),
      });
    }
    const nextAttempt = pipelineError.retryable
      ? Math.min(currentAttempt + 1, maxAttempts)
      : currentAttempt;
    const retryStatus = pipelineError.retryable && nextAttempt < maxAttempts
      ? "pending"
      : pipelineError.retryable
        ? "exhausted"
        : "exhausted";
    stages = {
      ...stages,
      [activeStage]: {
        ...stages[activeStage],
        retry: { status: retryStatus, attempt: nextAttempt, maxAttempts },
      },
    };
    store.updateJobIfExecution(jobId, executionToken, {
      status: "failed",
      error: pipelineError.toStructured(activeStage),
      stages,
      retryAttempt: nextAttempt,
      maxRetryAttempts: maxAttempts,
    });
    throw pipelineError;
  }
}
