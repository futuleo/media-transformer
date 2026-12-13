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

export function formatPrompt(
  goal: string,
  outputFormat: OutputFormat,
  transcriptChunks: string[],
): string {
  const plan = createPromptPlan(goal, outputFormat);
  return createPromptTemplate(outputFormat).render(plan, transcriptChunks);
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
  store.replaceSegments(segments, media.id);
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
  store.replaceEvidence(evidence, media.id);

  stages = {
    ...stages,
    analyze: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.55, stages });
  const plan = createPromptPlan(job.goal, job.outputFormat);
  const prompt = createPromptTemplate(job.outputFormat).render(
    plan,
    evidenceCatalogFor(evidence),
  );
  let contentJson: Record<string, unknown>;
  try {
    const response = await provider.complete(prompt);
    contentJson = parseAndValidatePromptOutput(
      response,
      job.outputFormat,
      evidence,
      media.durationSeconds,
    );
  } catch (error) {
    const message = error instanceof PromptOutputValidationError
      ? error.message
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
