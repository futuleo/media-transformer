import { createHash, randomUUID } from "node:crypto";
import type {
  ChatProvider,
  ChunkSummary,
  Evidence,
  Job,
  Media,
  NormalizedChunk,
  NormalizedDocument,
  OutputArtifact,
  OutputFormat,
  SectionSummary,
  Source,
  Transcriber,
  TranscriptSegment,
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

const DOCUMENT_SOURCE_TYPES = new Set<string>(["text", "pdf", "document"]);

/** Text/PDF/document sources are read from extracted chunks instead of transcribed. */
export function isDocumentSource(source: Pick<Source, "sourceType">): boolean {
  return DOCUMENT_SOURCE_TYPES.has(source.sourceType);
}

interface MediaTarget {
  media: Media;
  sourceId?: string;
}

interface JobTargets {
  media: MediaTarget[];
  documents: Source[];
}

/** Splits the selected sources into transcribable media and extracted-text documents. */
function resolveJobTargets(store: SQLiteStore, job: Job, primaryMedia: Media): JobTargets {
  const ids = [
    ...new Set(job.sourceIds?.length ? job.sourceIds : job.sourceId ? [job.sourceId] : []),
  ];
  if (!job.workspaceId || ids.length === 0) {
    return {
      media: [
        { media: primaryMedia, sourceId: job.workspaceId ? primaryMedia.sourceId : undefined },
      ],
      documents: [],
    };
  }
  const sources = ids.map((id) => {
    const source = store.getSource(id);
    if (!source) throw new Error(`Unknown source: ${id}`);
    if (source.workspaceId !== job.workspaceId) {
      throw new Error("Source belongs to another workspace");
    }
    return source;
  });
  if (sources.length === 1 && !isDocumentSource(sources[0])) {
    return { media: [{ media: primaryMedia, sourceId: sources[0].id }], documents: [] };
  }
  const targets: JobTargets = { media: [], documents: [] };
  for (const source of sources) {
    if (isDocumentSource(source)) {
      targets.documents.push(source);
      continue;
    }
    const media = source.mediaId ? store.getMedia(source.mediaId) : undefined;
    if (!media) throw new Error(`Source has no media: ${source.id}`);
    targets.media.push({ media, sourceId: source.id });
  }
  return targets;
}

interface ContextUnit {
  documentId: string;
  sourceId: string;
  chunks: NormalizedChunk[];
}

/** Maps a document source's extracted chunks into the normalized, searchable chunk index. */
function normalizeDocumentSource(
  store: SQLiteStore,
  workspaceId: string,
  source: Source,
  media: Media | undefined,
): ContextUnit {
  const raw = store.listSourceChunks(source.id).filter((chunk) => chunk.text.trim());
  if (raw.length === 0) throw new Error(`Source has no extracted text: ${source.id}`);
  const documentId = `document:${source.id}`;
  const now = new Date().toISOString();
  const chunks: NormalizedChunk[] = raw.map((chunk, index) => ({
    id: `chunk:${documentId}:${String(index + 1).padStart(6, "0")}`,
    workspaceId,
    sourceId: source.id,
    documentId,
    chunkIndex: index,
    content: chunk.text,
    contentHash: sha256Text(chunk.text),
    offsetStart: chunk.startOffset,
    offsetEnd: Math.max(chunk.endOffset, chunk.startOffset + chunk.text.length),
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    createdAt: now,
  }));
  const charLength = Math.max(...chunks.map((chunk) => chunk.offsetEnd));
  const pages = chunks
    .flatMap((chunk) => [chunk.pageStart, chunk.pageEnd])
    .filter((p) => p !== undefined) as number[];
  const pageCount = pages.length ? Math.max(...pages) : undefined;
  const existing = store.getNormalizedDocument(documentId);
  if (existing && (existing.workspaceId !== workspaceId || existing.sourceId !== source.id)) {
    throw new Error("Normalized document belongs to another workspace or source");
  }
  if (!existing) {
    store.createNormalizedDocument({
      id: documentId,
      workspaceId,
      sourceId: source.id,
      name: source.name,
      sourceType: source.sourceType as NormalizedDocument["sourceType"],
      sha256: media?.sha256 ?? sha256Text(chunks.map((chunk) => chunk.content).join("\n")),
      path: media?.path,
      mimeType: media?.contentType,
      charLength,
      pageCount,
      status: "completed",
      createdAt: now,
      updatedAt: now,
    });
  }
  const stored = store.listNormalizedChunks(documentId);
  const unchanged =
    stored.length === chunks.length &&
    stored.every((chunk, index) => chunk.id === chunks[index].id) &&
    transcriptChunksHash(stored) === transcriptChunksHash(chunks);
  if (!unchanged) {
    store.updateNormalizedDocument(documentId, { status: "completed", charLength, pageCount });
    store.replaceNormalizedChunks(chunks);
    invalidateSummaries(store, documentId, workspaceId, now);
  }
  return { documentId, sourceId: source.id, chunks };
}

export async function runMediaJob(
  store: SQLiteStore,
  jobId: string,
  transcriberOrFactory: Transcriber | ((mediaId: string) => Transcriber),
  provider: ChatProvider,
  options?: {
    signal?: AbortSignal;
    deleteSourceOnComplete?: boolean;
    contextPolicy?: LongContextPolicy;
  },
): Promise<OutputArtifact> {
  const job = store.getJob(jobId);
  if (!job) throw new Error(`Unknown job: ${jobId}`);
  const primaryMedia = store.getMedia(job.mediaId);
  if (!primaryMedia) throw new Error(`Unknown media: ${job.mediaId}`);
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

  const targets = resolveJobTargets(store, job, primaryMedia);
  const mediaTargets = targets.media;
  const documentTargets = targets.documents;
  const singleMedia = mediaTargets.length === 1 && documentTargets.length === 0;
  const transcriberFor = (mediaId: string): Transcriber =>
    typeof transcriberOrFactory === "function"
      ? transcriberOrFactory(mediaId)
      : transcriberOrFactory;

  let stages: Job["stages"] = {
    ingest: { status: "completed" },
    transcribe: { status: "running" },
  };
  store.updateJob(jobId, { progress: 0.1, stages });
  const transcribed: Array<MediaTarget & { segments: TranscriptSegment[] }> = [];
  for (const target of mediaTargets) {
    const media = target.media;
    const transcribedSegments = await transcriberFor(media.id).transcribe(media.path, media.id, {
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
    transcribed.push({ ...target, segments });
  }
  store.replaceSegments(
    transcribed.flatMap((target) =>
      target.segments.map((segment, index) => ({
        ...segment,
        id: singleMedia
          ? `${jobId}:segment-${index + 1}`
          : `${jobId}:${target.media.id}:segment-${index + 1}`,
        jobId,
      })),
    ),
    jobId,
  );
  const segments = transcribed.flatMap((target) => target.segments);

  const units: ContextUnit[] = [];
  const persistedUnits = new Set<string>();
  for (const target of transcribed) {
    const { media } = target;
    const documentId = `document:${media.id}`;
    const workspaceSourceId = job.workspaceId ? target.sourceId : undefined;
    const { chunks: transcriptChunks, charLength } = buildTranscriptChunks(target.segments, {
      workspaceId: job.workspaceId ?? "local",
      sourceId: workspaceSourceId ?? media.sourceId ?? media.id,
      documentId,
    });
    if (transcriptChunks.length > 0) {
      units.push({
        documentId,
        sourceId: transcriptChunks[0].sourceId,
        chunks: transcriptChunks,
      });
    }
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
      if (target.segments.length > 0) {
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
        persistedUnits.add(documentId);
      } else {
        store.replaceNormalizedChunks([], documentId);
        invalidateSummaries(store, documentId, job.workspaceId, now);
      }
    }
  }
  for (const source of documentTargets) {
    if (!job.workspaceId) throw new Error("Document sources require a workspace");
    const unit = normalizeDocumentSource(
      store,
      job.workspaceId,
      source,
      source.mediaId ? store.getMedia(source.mediaId) : undefined,
    );
    units.push(unit);
    persistedUnits.add(unit.documentId);
  }
  stages = {
    ...stages,
    transcribe: { status: "completed", segments: segments.length },
  };

  let evidenceCounter = 0;
  const evidence: Evidence[] = transcribed.flatMap((target) =>
    target.segments.map((segment) => ({
      id: `ev:${jobId}:${String(++evidenceCounter).padStart(5, "0")}`,
      mediaId: target.media.id,
      jobId,
      sourceId: target.sourceId ?? target.media.sourceId,
      startSeconds: segment.startSeconds,
      endSeconds: segment.endSeconds,
      excerpt: segment.text,
      confidence: 1,
    })),
  );
  const mediaById = new Map(mediaTargets.map((target) => [target.media.id, target.media]));
  for (const item of evidence) {
    validateEvidence(item, mediaById.get(item.mediaId!)?.durationSeconds);
  }
  if (evidence.length > 0 || documentTargets.length === 0) store.replaceEvidence(evidence, jobId);

  const documentUnits = units.filter((unit) =>
    documentTargets.some((source) => source.id === unit.sourceId),
  );
  const documentChars = documentUnits.reduce(
    (total, unit) => total + unit.chunks.reduce((sum, chunk) => sum + chunk.content.length, 0),
    0,
  );
  const documentChunkCount = documentUnits.reduce((total, unit) => total + unit.chunks.length, 0);
  const selectedSourceIds = [
    ...new Set([
      ...mediaTargets.flatMap((target) => (target.sourceId ? [target.sourceId] : [])),
      ...documentTargets.map((source) => source.id),
    ]),
  ];
  const plan = createPromptPlan(job.goal, job.outputFormat);
  const template = createPromptTemplate(job.outputFormat);
  let decision: LongContextDecision;
  try {
    const policy = options?.contextPolicy ?? resolveLongContextPolicy();
    decision = planLongContext(
      {
        durationSeconds: transcribed.reduce(
          (total, target) =>
            total +
            (target.media.durationSeconds ??
              target.segments.reduce((latest, segment) => Math.max(latest, segment.endSeconds), 0)),
          0,
        ),
        transcriptChars:
          segments.reduce((total, segment) => total + segment.text.length, 0) + documentChars,
        evidenceCount: evidence.length + documentChunkCount,
        catalogChars: evidenceCatalogFor(evidence).join("\n").length + documentChars,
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
  if (decision.mode === "hierarchical" && units.length > 0) {
    const sections: SectionSummary[] = [];
    let reused = true;
    for (const unit of units) {
      const hierarchy = summarizeTranscriptChunks(
        store,
        unit.chunks,
        job.workspaceId && persistedUnits.has(unit.documentId)
          ? {
              documentId: unit.documentId,
              workspaceId: job.workspaceId,
              sourceId: unit.sourceId,
            }
          : undefined,
      );
      sections.push(...hierarchy.sections);
      reused = reused && hierarchy.reused;
    }
    overview = createOverviewContext(sections, decision.overviewBudgetChars);
    stages = {
      ...stages,
      summarize: {
        status: "completed",
        sections: sections.length,
        reused,
        persisted: persistedUnits.size > 0,
      },
    };
  } else {
    stages = {
      ...stages,
      summarize: {
        status: "skipped",
        reason: units.length === 0 ? "no-transcript" : "below-threshold",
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
    if (job.ragMode || documentTargets.length > 0) {
      if (!job.workspaceId) {
        throw new PipelineError("INVALID_OUTPUT_SCHEMA", "RAG mode requires a workspace");
      }
      stages = {
        ...stages,
        retrieve: { status: "running" },
      };
      store.updateJob(jobId, { progress: 0.45, stages });
      const topK = job.ragTopK ?? 8;
      const scope = selectedSourceIds.length > 0 ? selectedSourceIds : job.sourceId;
      let retrieval = store.searchChunks(job.workspaceId, job.goal, topK, scope);
      if (selectedSourceIds.length > 1 || !job.ragMode) {
        // Make sure every selected source contributes context, even without a keyword hit.
        const covered = new Set(retrieval.map((result) => result.chunk.sourceId));
        const seen = new Set(retrieval.map((result) => result.chunk.id));
        if (retrieval.length > 0 || !job.ragMode) {
          const fill: typeof retrieval = [];
          for (const unit of units) {
            if (covered.has(unit.sourceId)) continue;
            for (const chunk of unit.chunks.slice(0, 2)) {
              if (seen.has(chunk.id)) continue;
              fill.push({ chunk, rank: 0, excerpt: chunk.content.slice(0, 500) });
            }
          }
          retrieval = [...retrieval, ...fill];
        }
      }
      const ranked: Evidence[] = retrieval.map((result) => ({
        id: "",
        jobId,
        sourceId: result.chunk.sourceId,
        mediaId:
          mediaTargets.find((target) => target.sourceId === result.chunk.sourceId)?.media.id ??
          documentTargets.find((source) => source.id === result.chunk.sourceId)?.mediaId,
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
          sources: selectedSourceIds.length,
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
      singleMedia ? primaryMedia.durationSeconds : undefined,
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
    for (const target of mediaTargets) {
      try {
        store.releaseMediaSource(target.media.id, (path) => unlinkSync(path));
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
  }
  return completed;
}
