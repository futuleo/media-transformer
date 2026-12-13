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

export function formatPrompt(
  goal: string,
  outputFormat: OutputFormat,
  transcriptChunks: string[],
): string {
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
  const segments = await transcriber.transcribe(media.path, media.id, options?.signal);
  throwIfCancelled();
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
  store.replaceEvidence(evidence, jobId);

  const chunks = segments.map((segment, index) =>
    `[ev:${jobId}:${String(index + 1).padStart(5, "0")}] ${segment.startSeconds.toFixed(1)}-` +
    `${segment.endSeconds.toFixed(1)}s: ${segment.text}`,
  );

  stages = {
    ...stages,
    analyze: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.55, stages });
  const response = await provider.complete(
    formatPrompt(job.goal, job.outputFormat, chunks),
    options?.signal,
  );
  throwIfCancelled();

  let contentJson: Record<string, unknown>;
  try {
    contentJson = JSON.parse(response) as Record<string, unknown>;
  } catch {
    throw new Error("Provider returned invalid artifact JSON");
  }
  const sections = contentJson.sections;
  if (
    !Array.isArray(sections) ||
    !sections.every((section) =>
      section &&
      typeof section === "object" &&
      typeof (section as Record<string, unknown>).title === "string" &&
      typeof (section as Record<string, unknown>).content === "string" &&
      Array.isArray((section as Record<string, unknown>).evidence_ids),
    )
  ) {
    throw new Error("Provider returned an invalid artifact schema");
  }
  const validEvidenceIds = new Set(evidence.map((item) => item.id));
  for (const section of sections as Array<Record<string, unknown>>) {
    const evidenceIds = section.evidence_ids as unknown[];
    if (!evidenceIds.every((evidenceId) =>
      typeof evidenceId === "string" && validEvidenceIds.has(evidenceId),
    )) {
      throw new Error("Provider returned unknown evidence references");
    }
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
