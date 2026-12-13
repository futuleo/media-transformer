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
import {
  createOverviewContext,
  fitEvidenceToBudget,
  MAX_OVERVIEW_CHARS,
  OVERVIEW_PROMPT_HEADER,
  planLongContext,
  resolveLongContextPolicy,
  selectBoundedEvidence,
  type LongContextDecision,
  type LongContextPolicy,
} from "./long-context.js";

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

/** Version of the local extractive summary hierarchy; bump to invalidate stored summaries. */
export const SUMMARY_MODEL_VERSION = "extractive-v2";

export function buildTranscriptChunks(
  segments: Array<{ startSeconds: number; endSeconds: number; text: string }>,
  ids: { workspaceId: string; sourceId: string; documentId: string },
): { chunks: NormalizedChunk[]; charLength: number } {
  const chunks: NormalizedChunk[] = [];
  let globalOffset = 0;
  for (const segment of segments) {
    const pieces = normalizeTextChunks(segment.text, {
      ...ids,
      maxChars: 4000,
      overlapChars: 200,
    });
    for (const piece of pieces) {
      const segmentDuration = Math.max(0, segment.endSeconds - segment.startSeconds);
      const pieceStartRatio = piece.offsetStart / Math.max(1, segment.text.length);
      const pieceEndRatio = piece.offsetEnd / Math.max(1, segment.text.length);
      chunks.push({
        ...piece,
        id: `chunk:${ids.documentId}:${String(chunks.length + 1).padStart(6, "0")}`,
        chunkIndex: chunks.length,
        offsetStart: globalOffset + piece.offsetStart,
        offsetEnd: globalOffset + piece.offsetEnd,
        startSeconds: segment.startSeconds + segmentDuration * pieceStartRatio,
        endSeconds: segment.startSeconds + segmentDuration * pieceEndRatio,
      });
    }
    globalOffset += segment.text.length + 1;
  }
  return { chunks, charLength: globalOffset };
}

export function transcriptChunksHash(chunks: NormalizedChunk[]): string {
  return sha256Text(
    chunks
      .map((chunk) => `${chunk.contentHash}@${chunk.startSeconds ?? ""}-${chunk.endSeconds ?? ""}`)
      .join(":"),
  );
}

/**
 * Rewriting or clearing normalized chunks cascades to chunk summaries, so the
 * summarize stage must not match on a later run even if the chunks reappear.
 */
function invalidateSummaries(
  store: SQLiteStore,
  documentId: string,
  workspaceId: string,
  now: string,
): void {
  store.saveIngestStage({
    id: `stage:${documentId}:summarize`,
    documentId,
    workspaceId,
    stageName: "summarize",
    status: "queued",
    inputHash: "",
    provider: "local",
    modelVersion: SUMMARY_MODEL_VERSION,
    progress: 0,
    retryable: true,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * Builds the bounded chunk -> section hierarchy. With a persistence target, stored
 * sections are reused when the summarize stage matches the chunk hash and summary
 * version; otherwise summaries are rebuilt and persisted with a document overview.
 */
export function summarizeTranscriptChunks(
  store: SQLiteStore,
  chunks: NormalizedChunk[],
  persist?: { documentId: string; workspaceId: string; sourceId: string },
): { sections: SectionSummary[]; reused: boolean } {
  const inputHash = transcriptChunksHash(chunks);
  if (persist) {
    const prior = store.getIngestStage(persist.documentId, "summarize");
    if (
      prior?.status === "completed" &&
      prior.inputHash === inputHash &&
      prior.modelVersion === SUMMARY_MODEL_VERSION
    ) {
      const stored = store.listSectionSummaries(persist.documentId);
      if (stored.length > 0) return { sections: stored, reused: true };
    }
  }
  const chunkSummaries = createChunkSummaries(chunks);
  const sections = createSectionSummaries(chunks, chunkSummaries);
  if (persist) {
    const now = new Date().toISOString();
    const overview = createOverviewContext(sections, MAX_OVERVIEW_CHARS);
    store.replaceChunkSummaries(chunkSummaries);
    store.replaceSectionSummaries(sections);
    store.saveDocumentOverview({
      documentId: persist.documentId,
      workspaceId: persist.workspaceId,
      sourceId: persist.sourceId,
      overview,
      contentHash: sha256Text(overview),
      provider: "local",
      modelVersion: SUMMARY_MODEL_VERSION,
      createdAt: now,
      updatedAt: now,
    });
    store.saveIngestStage({
      id: `stage:${persist.documentId}:summarize`,
      documentId: persist.documentId,
      workspaceId: persist.workspaceId,
      stageName: "summarize",
      status: "completed",
      inputHash,
      outputHash: sha256Text(overview),
      provider: "local",
      modelVersion: SUMMARY_MODEL_VERSION,
      progress: 1,
      retryable: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  return { sections, reused: false };
}

function ragEvidenceId(index: number): string {
  return `ev:rag:${String(index + 1).padStart(5, "0")}`;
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
  options?: {
    signal?: AbortSignal;
    deleteSourceOnComplete?: boolean;
    contextPolicy?: LongContextPolicy;
  },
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

  const documentId = `document:${media.id}`;
  const workspaceSourceId = job.workspaceId ? (job.sourceId ?? media.sourceId) : undefined;
  const { chunks: transcriptChunks, charLength } = buildTranscriptChunks(segments, {
    workspaceId: job.workspaceId ?? "local",
    sourceId: workspaceSourceId ?? media.sourceId ?? media.id,
    documentId,
  });
  let persistSummaries = false;
  if (job.workspaceId && workspaceSourceId) {
    const source = store.getSource(workspaceSourceId);
    if (!source) throw new Error(`Unknown source: ${workspaceSourceId}`);
    if (source.workspaceId !== job.workspaceId) {
      throw new Error("Source belongs to another workspace");
    }
    const now = new Date().toISOString();
    const existingDocument = store.getNormalizedDocument(documentId);
    if (existingDocument) {
      if (
        existingDocument.workspaceId !== job.workspaceId ||
        existingDocument.sourceId !== workspaceSourceId
      ) {
        throw new Error("Normalized document belongs to another workspace or source");
      }
    } else {
      store.createNormalizedDocument({
        id: documentId,
        workspaceId: job.workspaceId,
        sourceId: workspaceSourceId,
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
    if (segments.length > 0) {
      store.updateNormalizedDocument(documentId, {
        status: "completed",
        charLength,
        durationSeconds: media.durationSeconds,
      });
    }
    if (transcriptChunks.length > 0) {
      const chunksHash = transcriptChunksHash(transcriptChunks);
      const storedChunks = store.listNormalizedChunks(documentId);
      const unchanged =
        storedChunks.length === transcriptChunks.length &&
        storedChunks.every((chunk, index) => chunk.id === transcriptChunks[index].id) &&
        transcriptChunksHash(storedChunks) === chunksHash;
      if (!unchanged) {
        store.replaceNormalizedChunks(transcriptChunks);
        invalidateSummaries(store, documentId, job.workspaceId, now);
        store.saveIngestStage({
          id: `stage:${documentId}:normalize`,
          documentId,
          workspaceId: job.workspaceId,
          stageName: "normalize",
          status: "completed",
          inputHash: media.sha256,
          outputHash: chunksHash,
          provider: "local",
          modelVersion: "1",
          progress: 1,
          retryable: false,
          createdAt: now,
          updatedAt: now,
        });
      }
      persistSummaries = true;
    } else {
      store.replaceNormalizedChunks([], documentId);
      invalidateSummaries(store, documentId, job.workspaceId, now);
    }
  }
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

  const plan = createPromptPlan(job.goal, job.outputFormat);
  const template = createPromptTemplate(job.outputFormat);
  let decision: LongContextDecision;
  try {
    const policy = options?.contextPolicy ?? resolveLongContextPolicy();
    decision = planLongContext(
      {
        durationSeconds:
          media.durationSeconds ??
          segments.reduce((latest, segment) => Math.max(latest, segment.endSeconds), 0),
        transcriptChars: segments.reduce((total, segment) => total + segment.text.length, 0),
        evidenceCount: evidence.length,
        catalogChars: evidenceCatalogFor(evidence).join("\n").length,
        templateChars: template.render(plan, []).length,
      },
      policy,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stages = { ...stages, context: { status: "failed", error: message } };
    store.updateJob(jobId, { status: "failed", progress: 0.5, error: message, stages });
    throw error;
  }

  let overview = "";
  if (decision.mode === "hierarchical" && transcriptChunks.length > 0) {
    const hierarchy = summarizeTranscriptChunks(
      store,
      transcriptChunks,
      persistSummaries && job.workspaceId
        ? {
            documentId,
            workspaceId: job.workspaceId,
            sourceId: transcriptChunks[0].sourceId,
          }
        : undefined,
    );
    overview = createOverviewContext(hierarchy.sections, decision.overviewBudgetChars);
    stages = {
      ...stages,
      summarize: {
        status: "completed",
        sections: hierarchy.sections.length,
        reused: hierarchy.reused,
        persisted: persistSummaries,
      },
    };
  } else {
    stages = {
      ...stages,
      summarize: {
        status: "skipped",
        reason: transcriptChunks.length === 0 ? "no-transcript" : "below-threshold",
      },
    };
  }
  stages = {
    ...stages,
    context: {
      status: "completed",
      mode: decision.mode,
      reasons: decision.reasons,
      durationSeconds: decision.durationSeconds,
      transcriptChars: decision.transcriptChars,
      evidenceCount: decision.evidenceCount,
      catalogTokens: decision.catalogTokens,
      evidenceBudgetTokens: decision.evidenceBudgetTokens,
      overviewChars: overview.length,
    },
  };

  stages = {
    ...stages,
    analyze: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.55, stages });
  let contentJson: Record<string, unknown>;
  try {
    let promptEvidence: Evidence[];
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
      const ranked: Evidence[] = retrieval.map((result) => ({
        id: "",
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
      if (ranked.length === 0) {
        throw new PipelineError(
          "INVALID_OUTPUT_SCHEMA",
          "RAG retrieval returned no workspace evidence",
        );
      }
      promptEvidence = fitEvidenceToBudget(
        ranked.map((item, index) => ({ ...item, id: ragEvidenceId(index) })),
        decision.evidenceBudgetChars,
      ).map((item, index) => ({ ...item, id: ragEvidenceId(index) }));
      store.replaceRagEvidence(jobId, promptEvidence);
      stages = {
        ...stages,
        retrieve: {
          status: "completed",
          chunks: promptEvidence.length,
          droppedForBudget: ranked.length - promptEvidence.length,
        },
      };
    } else if (decision.mode === "full-catalog") {
      promptEvidence = evidence;
    } else {
      promptEvidence = selectBoundedEvidence(evidence, job.goal, decision.evidenceBudgetChars);
      stages = {
        ...stages,
        select: {
          status: "completed",
          evidence: promptEvidence.length,
          ofEvidence: evidence.length,
        },
      };
    }
    let prompt = template.render(plan, evidenceCatalogFor(promptEvidence));
    if (overview) prompt += `${OVERVIEW_PROMPT_HEADER}${overview}`;
    const response = await provider.complete(prompt, options?.signal);
    throwIfCancelled();
    contentJson = parseAndValidatePromptOutput(
      response,
      job.outputFormat,
      promptEvidence,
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
