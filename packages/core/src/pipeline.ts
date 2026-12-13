import { createHash, randomUUID } from "node:crypto";
import type {
  ChatProvider,
  ChunkSummary,
  Evidence,
  Job,
  NormalizedChunk,
  OutputArtifact,
  OutputFormat,
  SectionSummary,
  Transcriber,
} from "./types.js";
import { unlinkSync } from "node:fs";
import { MediaCleanupError, SQLiteStore } from "./storage.js";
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

export type PipelineErrorCode = "INVALID_PROVIDER_OUTPUT" | "INVALID_OUTPUT_SCHEMA";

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
    (mediaDurationSeconds !== undefined && endSeconds > mediaDurationSeconds)
  ) {
    throw new PipelineError(
      "INVALID_OUTPUT_SCHEMA",
      "Evidence contains an invalid timestamp range",
    );
  }
}

export function validateEvidence(evidence: Evidence, mediaDurationSeconds?: number): void {
  if (evidence.offsetStart !== undefined && evidence.offsetEnd !== undefined) {
    if (
      !Number.isInteger(evidence.offsetStart) ||
      !Number.isInteger(evidence.offsetEnd) ||
      evidence.offsetStart < 0 ||
      evidence.offsetEnd <= evidence.offsetStart
    ) {
      throw new PipelineError(
        "INVALID_OUTPUT_SCHEMA",
        "Evidence contains an invalid character offset range",
      );
    }
  } else {
    if (evidence.startSeconds === undefined || evidence.endSeconds === undefined) {
      throw new PipelineError(
        "INVALID_OUTPUT_SCHEMA",
        "Evidence contains no supported evidence range",
      );
    }
    validateTimestampRange(evidence.startSeconds, evidence.endSeconds, mediaDurationSeconds);
  }
  if (evidence.excerpt.trim().length === 0 || evidence.confidence < 0 || evidence.confidence > 1) {
    throw new PipelineError("INVALID_OUTPUT_SCHEMA", "Evidence contains invalid required fields");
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

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export interface NormalizeTextOptions {
  workspaceId: string;
  sourceId: string;
  documentId: string;
  maxChars?: number;
  overlapChars?: number;
  pageStartOffset?: (offset: number) => number | undefined;
  pageEndOffset?: (offset: number) => number | undefined;
}

export function normalizeTextChunks(
  text: string,
  options: NormalizeTextOptions,
): NormalizedChunk[] {
  if (!text.trim()) throw new PipelineError("INVALID_OUTPUT_SCHEMA", "Normalized text is empty");
  const maxChars = options.maxChars ?? 4000;
  const overlapChars = options.overlapChars ?? 200;
  if (maxChars < 1 || maxChars > 4000) {
    throw new PipelineError(
      "INVALID_OUTPUT_SCHEMA",
      "Text chunks must be between 1 and 4000 characters",
    );
  }
  if (overlapChars < 0 || overlapChars >= maxChars) {
    throw new PipelineError("INVALID_OUTPUT_SCHEMA", "Text chunk overlap is invalid");
  }
  const chunks: NormalizedChunk[] = [];
  let offset = 0;
  let chunkIndex = 0;
  while (offset < text.length) {
    const end = Math.min(text.length, offset + maxChars);
    const content = text.slice(offset, end).trim();
    if (!content) break;
    const contentOffsetStart = text.indexOf(content, offset);
    const contentOffsetEnd = contentOffsetStart + content.length;
    chunks.push({
      id: `chunk:${options.documentId}:${String(chunkIndex + 1).padStart(6, "0")}`,
      workspaceId: options.workspaceId,
      sourceId: options.sourceId,
      documentId: options.documentId,
      chunkIndex,
      content,
      contentHash: sha256Text(content),
      offsetStart: contentOffsetStart,
      offsetEnd: contentOffsetEnd,
      pageStart: options.pageStartOffset?.(contentOffsetStart),
      pageEnd: options.pageEndOffset?.(contentOffsetEnd),
      createdAt: new Date().toISOString(),
    });
    chunkIndex += 1;
    if (end >= text.length) break;
    offset = end - overlapChars;
  }
  return chunks;
}

export interface PdfPage {
  pageNumber: number;
  text: string;
}

export function normalizePdfPages(
  pages: PdfPage[],
  options: Omit<NormalizeTextOptions, "pageStartOffset" | "pageEndOffset">,
): NormalizedChunk[] {
  if (pages.length === 0) throw new PipelineError("INVALID_OUTPUT_SCHEMA", "PDF contains no pages");
  const textParts: string[] = [];
  const boundaries: Array<{ start: number; end: number; pageNumber: number }> = [];
  let offset = 0;
  for (const page of pages) {
    if (!page.text.trim() || !Number.isInteger(page.pageNumber) || page.pageNumber < 1) {
      throw new PipelineError("INVALID_OUTPUT_SCHEMA", "PDF page text or number is invalid");
    }
    if (textParts.length > 0) {
      textParts.push("\n\n");
      offset += 2;
    }
    const start = offset;
    textParts.push(page.text);
    offset += page.text.length;
    boundaries.push({ start, end: offset, pageNumber: page.pageNumber });
  }
  const text = textParts.join("");
  const pageForOffset = (position: number): number | undefined =>
    boundaries.find((boundary) => position >= boundary.start && position <= boundary.end)
      ?.pageNumber;
  return normalizeTextChunks(text, {
    ...options,
    pageStartOffset: pageForOffset,
    pageEndOffset: pageForOffset,
  });
}

export function deduplicateTranscriptSegments(
  segments: Array<{
    id: string;
    mediaId: string;
    startSeconds: number;
    endSeconds: number;
    text: string;
  }>,
): typeof segments {
  const kept: typeof segments = [];
  for (const segment of [...segments].sort(
    (a, b) =>
      a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds || a.id.localeCompare(b.id),
  )) {
    const duplicate = kept.some((existing) => {
      if (existing.mediaId !== segment.mediaId) return false;
      if (existing.text.trim() === segment.text.trim()) return true;
      const overlapSeconds = Math.max(
        0,
        Math.min(existing.endSeconds, segment.endSeconds) -
          Math.max(existing.startSeconds, segment.startSeconds),
      );
      return (
        overlapSeconds > 0 &&
        existing.text.trim().toLowerCase() === segment.text.trim().toLowerCase()
      );
    });
    if (!duplicate) kept.push(segment);
  }
  return kept;
}

export function createChunkSummaries(
  chunks: NormalizedChunk[],
  maxSummaryChars = 500,
): ChunkSummary[] {
  const now = new Date().toISOString();
  return chunks.map((chunk) => {
    const text = chunk.content.replace(/\s+/g, " ").trim();
    let summary = text;
    if (text.length > maxSummaryChars) {
      const suffixLength = Math.min(80, Math.max(1, maxSummaryChars - 81));
      const prefixLength = maxSummaryChars - suffixLength - 1;
      summary = `${text.slice(0, prefixLength).trimEnd()}…${text.slice(-suffixLength).trimStart()}`;
    }
    return {
      id: `chunk-summary:${chunk.id}`,
      workspaceId: chunk.workspaceId,
      sourceId: chunk.sourceId,
      documentId: chunk.documentId,
      chunkId: chunk.id,
      summary,
      contentHash: sha256Text(summary),
      inputHash: chunk.contentHash,
      startSeconds: chunk.startSeconds,
      endSeconds: chunk.endSeconds,
      createdAt: now,
    };
  });
}

export function createSectionSummaries(
  chunks: NormalizedChunk[],
  chunkSummaries: ChunkSummary[],
  unitsPerSection = 12,
  maxSectionChars = 4000,
): SectionSummary[] {
  const now = new Date().toISOString();
  const summariesByChunk = new Map(chunkSummaries.map((item) => [item.chunkId, item]));
  const sections: SectionSummary[] = [];
  for (let start = 0; start < chunks.length; start += unitsPerSection) {
    const sectionChunks = chunks.slice(start, start + unitsPerSection);
    const startIndex = sectionChunks[0].chunkIndex;
    const endIndex = sectionChunks[sectionChunks.length - 1].chunkIndex;
    const summaryText = sectionChunks
      .map((chunk) => {
        const summary = summariesByChunk.get(chunk.id)?.summary ?? chunk.content;
        return summary.replace(/\s+/g, " ").trim();
      })
      .join(" ")
      .slice(0, maxSectionChars)
      .trim();
    const boundedText =
      summaryText.length === maxSectionChars
        ? `${summaryText.slice(0, Math.max(1, maxSectionChars - 1)).trimEnd()}…`
        : summaryText;
    sections.push({
      id: `section-summary:${chunks[0].documentId}:${String(sections.length + 1).padStart(6, "0")}`,
      workspaceId: chunks[0].workspaceId,
      sourceId: chunks[0].sourceId,
      documentId: chunks[0].documentId,
      sectionIndex: sections.length,
      summary: boundedText,
      contentHash: sha256Text(boundedText),
      chunkStartIndex: startIndex,
      chunkEndIndex: endIndex,
      startSeconds: sectionChunks[0].startSeconds,
      endSeconds: sectionChunks[sectionChunks.length - 1].endSeconds,
      createdAt: now,
    });
  }
  return sections;
}

export function createOverviewContext(sectionSummaries: SectionSummary[], maxChars = 8000): string {
  return sectionSummaries
    .map((section) => section.summary)
    .join("\n")
    .slice(0, maxChars)
    .trim();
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
      throw new PipelineError(
        "INVALID_OUTPUT_SCHEMA",
        "Provider output contains an invalid section",
      );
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
      throw new PipelineError(
        "INVALID_OUTPUT_SCHEMA",
        "Provider output references unknown evidence",
      );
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
  options?: { signal?: AbortSignal; deleteSourceOnComplete?: boolean },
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
  const transcribedSegments = await transcriber.transcribe(media.path, media.id, {
    chunkSeconds: 300,
    overlapSeconds: 2,
    chunkStore: store,
    signal: options?.signal,
  });
  const segments = deduplicateTranscriptSegments(transcribedSegments);
  throwIfCancelled();
  for (const segment of segments) {
    if (
      !Number.isFinite(segment.startSeconds) ||
      !Number.isFinite(segment.endSeconds) ||
      segment.startSeconds < 0 ||
      segment.endSeconds < segment.startSeconds ||
      typeof segment.text !== "string" ||
      !segment.text.trim() ||
      (media.durationSeconds !== undefined &&
        (!Number.isFinite(media.durationSeconds) || segment.endSeconds > media.durationSeconds))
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

  if (job.workspaceId) {
    const sourceId = job.sourceId ?? media.sourceId;
    if (sourceId) {
      const source = store.getSource(sourceId);
      if (!source) throw new Error(`Unknown source: ${sourceId}`);
      if (source.workspaceId !== job.workspaceId) {
        throw new Error("Source belongs to another workspace");
      }
      const now = new Date().toISOString();
      const documentId = `document:${media.id}`;
      const existingDocument = store.getNormalizedDocument(documentId);
      if (existingDocument) {
        if (
          existingDocument.workspaceId !== job.workspaceId ||
          existingDocument.sourceId !== sourceId
        ) {
          throw new Error("Normalized document belongs to another workspace or source");
        }
      } else {
        store.createNormalizedDocument({
          id: documentId,
          workspaceId: job.workspaceId,
          sourceId,
          name: media.originalName,
          sourceType: "media",
          sha256: media.sha256,
          path: media.path,
          mimeType: media.contentType,
          durationSeconds: media.durationSeconds,
          status: "processing",
          createdAt: now,
          updatedAt: now,
        });
      }
      const normalizedChunks: NormalizedChunk[] = [];
      let globalOffset = 0;
      for (const [segmentIndex, segment] of segments.entries()) {
        const pieces = normalizeTextChunks(segment.text, {
          workspaceId: job.workspaceId,
          sourceId,
          documentId,
          maxChars: 4000,
          overlapChars: 200,
        });
        for (const piece of pieces) {
          const segmentDuration = Math.max(0, segment.endSeconds - segment.startSeconds);
          const pieceStartRatio = piece.offsetStart / Math.max(1, segment.text.length);
          const pieceEndRatio = piece.offsetEnd / Math.max(1, segment.text.length);
          normalizedChunks.push({
            ...piece,
            id: `chunk:${documentId}:${String(normalizedChunks.length + 1).padStart(6, "0")}`,
            chunkIndex: normalizedChunks.length,
            offsetStart: globalOffset + piece.offsetStart,
            offsetEnd: globalOffset + piece.offsetEnd,
            startSeconds: segment.startSeconds + segmentDuration * pieceStartRatio,
            endSeconds: segment.startSeconds + segmentDuration * pieceEndRatio,
          });
        }
        globalOffset += segment.text.length + 1;
        if (segmentIndex === segments.length - 1) {
          store.updateNormalizedDocument(documentId, {
            status: "completed",
            charLength: globalOffset,
            durationSeconds: media.durationSeconds,
          });
        }
      }
      if (normalizedChunks.length > 0) {
        store.replaceNormalizedChunks(normalizedChunks);
        const chunkSummaries = createChunkSummaries(normalizedChunks);
        const sectionSummaries = createSectionSummaries(normalizedChunks, chunkSummaries);
        const overview = createOverviewContext(sectionSummaries);
        store.replaceChunkSummaries(chunkSummaries);
        store.replaceSectionSummaries(sectionSummaries);
        store.saveDocumentOverview({
          documentId,
          workspaceId: job.workspaceId,
          sourceId,
          overview,
          contentHash: sha256Text(overview),
          provider: "local",
          modelVersion: "extractive-v1",
          createdAt: now,
          updatedAt: now,
        });
        store.saveIngestStage({
          id: `stage:${documentId}:normalize`,
          documentId,
          workspaceId: job.workspaceId,
          stageName: "normalize",
          status: "completed",
          inputHash: media.sha256,
          outputHash: sha256Text(normalizedChunks.map((chunk) => chunk.contentHash).join(":")),
          provider: "local",
          modelVersion: "1",
          progress: 1,
          retryable: false,
          createdAt: now,
          updatedAt: now,
        });
        const overviewHash = sha256Text(overview);
        store.saveIngestStage({
          id: `stage:${documentId}:summarize`,
          documentId,
          workspaceId: job.workspaceId,
          stageName: "summarize",
          status: "completed",
          inputHash: sha256Text(normalizedChunks.map((chunk) => chunk.contentHash).join(":")),
          outputHash: overviewHash,
          provider: "local",
          modelVersion: "extractive-v1",
          progress: 1,
          retryable: false,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        store.replaceNormalizedChunks([], documentId);
      }
    }
  }
  stages = {
    ...stages,
    transcribe: { status: "completed", segments: segments.length },
  };

  let evidence: Evidence[] = segments.map((segment, index) => ({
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
    if (job.ragMode) {
      if (!job.workspaceId) {
        throw new PipelineError("INVALID_OUTPUT_SCHEMA", "RAG mode requires a workspace");
      }
      stages = {
        ...stages,
        retrieve: { status: "running" },
      };
      store.updateJob(jobId, { progress: 0.45, stages });
      const retrieval = store.searchChunks(
        job.workspaceId,
        job.goal,
        job.ragTopK ?? 8,
        job.sourceId,
      );
      evidence = retrieval.map((result, index) => ({
        id: `ev:rag:${String(index + 1).padStart(5, "0")}`,
        jobId,
        sourceId: result.chunk.sourceId,
        documentId: result.chunk.documentId,
        chunkId: result.chunk.id,
        evidenceKind: "text",
        offsetStart: result.chunk.offsetStart,
        offsetEnd: result.chunk.offsetEnd,
        pageStart: result.chunk.pageStart,
        pageEnd: result.chunk.pageEnd,
        startSeconds: result.chunk.startSeconds,
        endSeconds: result.chunk.endSeconds,
        excerpt: result.excerpt,
        confidence: 1,
      }));
      if (evidence.length === 0) {
        throw new PipelineError(
          "INVALID_OUTPUT_SCHEMA",
          "RAG retrieval returned no workspace evidence",
        );
      }
      store.replaceRagEvidence(jobId, evidence);
      stages = {
        ...stages,
        retrieve: { status: "completed", chunks: evidence.length },
      };
    }
    const plan = createPromptPlan(job.goal, job.outputFormat);
    let prompt = createPromptTemplate(job.outputFormat).render(plan, evidenceCatalogFor(evidence));
    if (job.ragMode && job.workspaceId) {
      const documentId = `document:${media.id}`;
      const overview = store.getDocumentOverview(documentId);
      if (overview?.overview) {
        prompt += `\n\nLong-media overview context (bounded; use RAG evidence for claims):\n${overview.overview}`;
      }
    }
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
    const message =
      error instanceof PromptOutputValidationError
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
  if (options?.deleteSourceOnComplete !== false) {
    try {
      store.releaseMediaSource(media.id, (path) => unlinkSync(path));
    } catch (error) {
      // The job already succeeded; report a sanitized cleanup failure without fs paths.
      store.updateJob(jobId, {
        stages: {
          ...finalStages,
          cleanup: {
            status: "failed",
            code: error instanceof MediaCleanupError ? error.code : "MEDIA_CLEANUP_FAILED",
          },
        },
      });
    }
  }
  return completed;
}
