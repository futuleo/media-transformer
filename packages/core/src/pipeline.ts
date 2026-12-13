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

  const boundedChunks: string[] = [];
  let length = 0;
  for (const chunk of transcriptChunks) {
    if (length + chunk.length > 16_000) break;
    boundedChunks.push(chunk);
    length += chunk.length;
  }

  return [
    "Process transcript evidence only. Do not invent facts.",
    "Return JSON only. Use {\"sections\":[{\"title\":\"\",\"content\":\"\",\"evidence_ids\":[]}]}.",
    `Goal: ${goal}`,
    `Output instruction: ${instructions[outputFormat]}`,
    "Transcript chunks:",
    ...boundedChunks,
  ].join("\n");
}

export function parseTypedOutput(
  response: string,
  validEvidenceIds?: ReadonlySet<string>,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(response);
  } catch {
    throw new Error("Provider returned invalid JSON");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Provider returned invalid output");
  }
  const sections = (parsed as { sections?: unknown }).sections;
  if (!Array.isArray(sections)) {
    throw new Error("Provider output must contain a sections array");
  }
  for (const section of sections) {
    if (typeof section !== "object" || section === null) {
      throw new Error("Provider output contains an invalid section");
    }
    const candidate = section as {
      title?: unknown;
      content?: unknown;
      evidence_ids?: unknown;
    };
    if (
      typeof candidate.title !== "string" ||
      typeof candidate.content !== "string" ||
      !Array.isArray(candidate.evidence_ids) ||
      !candidate.evidence_ids.every((id) => typeof id === "string")
    ) {
      throw new Error("Provider output contains an invalid section schema");
    }
    if (
      validEvidenceIds &&
      !candidate.evidence_ids.every((id) => validEvidenceIds.has(id as string))
    ) {
      throw new Error("Provider output references unknown evidence");
    }
  }
  return parsed as Record<string, unknown>;
}

export async function runMediaJob(
  store: SQLiteStore,
  jobId: string,
  transcriber: Transcriber,
  provider: ChatProvider,
): Promise<OutputArtifact> {
  const job = store.getJob(jobId);
  if (!job) throw new Error(`Unknown job: ${jobId}`);
  const media = store.getMedia(job.mediaId);
  if (!media) throw new Error(`Unknown media: ${job.mediaId}`);
  if (!OUTPUT_FORMATS.includes(job.outputFormat)) {
    throw new Error(`Unsupported output format: ${job.outputFormat}`);
  }

  store.updateJob(jobId, {
    status: "running",
    progress: 0.05,
  });

  let stages: Job["stages"] = {
    ingest: { status: "completed" },
    transcribe: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.1, stages });
  let segments: Awaited<ReturnType<Transcriber["transcribe"]>>;
  try {
    segments = await transcriber.transcribe(media.path, media.id, {
      chunkSeconds: 300,
      overlapSeconds: 2,
      chunkStore: store,
    });
  } catch (error) {
    store.updateJob(jobId, {
      status: "failed",
      progress: 0.1,
      stages: {
        ...stages,
        transcribe: { status: "failed", retryable: true },
      },
      error: error instanceof Error ? error.message : "Transcription failed",
    });
    throw error;
  }
  store.replaceSegments(segments, media.id);
  stages = {
    ...stages,
    transcribe: { status: "completed", segments: segments.length },
  };

  const evidence: Evidence[] = segments
    .filter((segment) =>
      Number.isFinite(segment.startSeconds) &&
      Number.isFinite(segment.endSeconds) &&
      segment.startSeconds >= 0 &&
      segment.endSeconds >= segment.startSeconds &&
      (media.durationSeconds === undefined || segment.endSeconds <= media.durationSeconds),
    )
    .map((segment, index) => ({
    id: `ev:${String(index + 1).padStart(5, "0")}`,
    mediaId: media.id,
    startSeconds: segment.startSeconds,
    endSeconds: segment.endSeconds,
    excerpt: segment.text,
    confidence: 1,
  }));
  store.replaceEvidence(evidence, media.id);

  const chunks = evidence.map((item) =>
    `[${item.id}] ${item.startSeconds.toFixed(1)}-${item.endSeconds.toFixed(1)}s: ${item.excerpt}`,
  );

  stages = {
    ...stages,
    analyze: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.55, stages });
  let response: string;
  try {
    response = await provider.complete(
      formatPrompt(job.goal, job.outputFormat, chunks),
    );
  } catch (error) {
    store.updateJob(jobId, {
      status: "failed",
      progress: 0.55,
      stages: {
        ...stages,
        analyze: { status: "failed", retryable: true },
      },
      error: error instanceof Error ? error.message : "Provider request failed",
    });
    throw error;
  }

  let contentJson: Record<string, unknown>;
  try {
    contentJson = parseTypedOutput(
      response,
      new Set(evidence.map((item) => item.id)),
    );
  } catch (error) {
    const stagesFailed = {
      ...stages,
      analyze: { status: "failed", retryable: true },
      generate: { status: "failed", retryable: true },
    };
    store.updateJob(jobId, {
      status: "failed",
      progress: 0.55,
      stages: stagesFailed,
      error: error instanceof Error ? error.message : "Provider returned invalid output",
    });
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
  store.addOutput(output);
  store.updateJob(jobId, {
    status: "completed",
    progress: 1,
    stages: { ...stages, render: { status: "completed" } },
  });
  return output;
}
