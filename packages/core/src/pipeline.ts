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
  const segments = await transcriber.transcribe(media.path, media.id);
  if (store.getJob(jobId)?.status === "cancelled") {
    throw new Error("Job cancelled");
  }
  store.replaceSegments(segments);
  stages = {
    ...stages,
    transcribe: { status: "completed", segments: segments.length },
  };

  const evidence: Evidence[] = segments.map((segment, index) => ({
    id: `ev:${String(index + 1).padStart(5, "0")}`,
    mediaId: media.id,
    startSeconds: segment.startSeconds,
    endSeconds: segment.endSeconds,
    excerpt: segment.text,
    confidence: 1,
  }));
  store.replaceEvidence(evidence);

  const chunks = segments.map((segment, index) =>
    `[ev:${String(index + 1).padStart(5, "0")}] ${segment.startSeconds.toFixed(1)}-` +
    `${segment.endSeconds.toFixed(1)}s: ${segment.text}`,
  );

  stages = {
    ...stages,
    analyze: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.55, stages });
  const response = await provider.complete(formatPrompt(job.goal, job.outputFormat, chunks));
  if (store.getJob(jobId)?.status === "cancelled") {
    throw new Error("Job cancelled");
  }

  let contentJson: Record<string, unknown>;
  try {
    contentJson = JSON.parse(response) as Record<string, unknown>;
  } catch {
    contentJson = {
      sections: [{ title: "Generated output", content: response, evidence_ids: [] }],
    };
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
