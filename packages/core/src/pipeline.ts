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

export interface OutputSection {
  title: string;
  content: string;
  evidence_ids: string[];
}

export function parseOutputContent(
  response: string,
  knownEvidenceIds: ReadonlySet<string>,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(response);
  } catch {
    throw new Error("Provider returned malformed JSON");
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const sections = (parsed as Record<string, unknown>).sections;
    if (Array.isArray(sections)) {
      const validSections: OutputSection[] = [];
      let malformed = sections.length === 0;
      for (const section of sections) {
        if (!section || typeof section !== "object" || Array.isArray(section)) {
          malformed = true;
          break;
        }
        const record = section as Record<string, unknown>;
        if (typeof record.title !== "string" || typeof record.content !== "string") {
          malformed = true;
          break;
        }
        if (!Array.isArray(record.evidence_ids) ||
          record.evidence_ids.length === 0 ||
          record.evidence_ids.some((id) =>
            typeof id !== "string" || !knownEvidenceIds.has(id),
          )) {
          malformed = true;
          break;
        }
        validSections.push({
          title: record.title,
          content: record.content,
          evidence_ids: record.evidence_ids as string[],
        });
      }
      if (!malformed) {
        return { sections: validSections };
      }
    }
  }
  throw new Error("Provider output must contain a valid sections array");
}

export async function runMediaJob(
  store: SQLiteStore,
  jobId: string,
  transcriber: Transcriber,
  provider: ChatProvider,
  executionIdArg?: string,
): Promise<OutputArtifact> {
  const job = store.getJob(jobId);
  if (!job) throw new Error(`Unknown job: ${jobId}`);
  const media = store.getMedia(job.mediaId);
  if (!media) throw new Error(`Unknown media: ${job.mediaId}`);
  if (!OUTPUT_FORMATS.includes(job.outputFormat)) {
    throw new Error(`Unsupported output format: ${job.outputFormat}`);
  }
  const executionId = executionIdArg ?? job.executionId ?? randomUUID();
  if (!store.claimJobExecution(jobId, executionId)) {
    throw new Error("Job execution is no longer current");
  }

  store.updateJobIfExecution(jobId, executionId, {
    status: "running",
    progress: 0.05,
  });

  let stages: Job["stages"] = {
    ingest: { status: "completed" },
    transcribe: { status: "running" },
  };
  if (!store.updateJobIfExecution(jobId, executionId, { progress: 0.1, stages })) {
    throw new Error("Job execution is no longer current");
  }
  const segments = await transcriber.transcribe(media.path, media.id);
  if (!store.replaceSegmentsIfExecution(jobId, executionId, segments)) {
    throw new Error("Job execution is no longer current");
  }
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
  if (!store.replaceEvidenceIfExecution(jobId, executionId, evidence)) {
    throw new Error("Job execution is no longer current");
  }

  const chunks = segments.map((segment, index) =>
    `[ev:${String(index + 1).padStart(5, "0")}] ${segment.startSeconds.toFixed(1)}-` +
    `${segment.endSeconds.toFixed(1)}s: ${segment.text}`,
  );

  stages = {
    ...stages,
    analyze: { status: "running" },
  };
  if (!store.updateJobIfExecution(jobId, executionId, { progress: 0.55, stages })) {
    throw new Error("Job execution is no longer current");
  }
  const response = await provider.complete(formatPrompt(job.goal, job.outputFormat, chunks));
  if (!store.isJobExecutionCurrent(jobId, executionId)) {
    throw new Error("Job execution is no longer current");
  }

  let contentJson: Record<string, unknown>;
  try {
    contentJson = parseOutputContent(
      response,
      new Set(evidence.map((item) => item.id)),
    );
  } catch (error) {
    store.updateJobIfExecution(jobId, executionId, {
      status: "failed",
      error: error instanceof Error ? error.message : "Provider returned malformed output",
    });
    throw error;
  }

  stages = {
    ...stages,
    analyze: { status: "completed" },
    generate: { status: "completed" },
  };
  if (!store.updateJobIfExecution(jobId, executionId, { progress: 0.95, stages })) {
    throw new Error("Job execution is no longer current");
  }

  const output: OutputArtifact = {
    id: randomUUID(),
    jobId,
    format: job.outputFormat,
    contentJson,
    createdAt: new Date().toISOString(),
  };
  if (!store.completeJobIfExecution(
    jobId,
    executionId,
    output,
    { ...stages, render: { status: "completed" } },
  )) {
    throw new Error("Job execution is no longer current");
  }
  return output;
}
