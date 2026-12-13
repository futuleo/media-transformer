export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type OutputFormat = "summary" | "presentation" | "checklist" | "training" | "research";
export type WorkspaceId = string;
export type SourceId = string;

export interface Workspace {
  id: WorkspaceId;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export type SourceType =
  "media" | "url" | "text" | "pdf" | "youtube" | "audio" | "video" | "document";
export type MediaFileStatus = "available" | "deleted";
export type SourceStatus = "ready" | "processing" | "failed";

export type ChunkSourceType = "text" | "pdf" | "youtube" | "audio" | "video";

export interface ChunkDocument {
  sourceId: SourceId;
  workspaceId: WorkspaceId;
  text: string;
  sourceType: ChunkSourceType;
  startOffset: number;
  endOffset: number;
  pageStart?: number;
  pageEnd?: number;
  startTimestampSeconds?: number;
  endTimestampSeconds?: number;
  sha256: string;
}

export interface SourceUnavailable {
  code: string;
  message: string;
  pageStart?: number;
  pageEnd?: number;
  startOffset?: number;
  endOffset?: number;
  retryable: boolean;
}

export interface SourceExtractionResult {
  chunks: ChunkDocument[];
  unavailable: SourceUnavailable[];
}

export interface SourceExtractor {
  supportedExtensions: readonly string[];
  extract(
    sourcePath: string,
    sourceId: SourceId,
    workspaceId: WorkspaceId,
  ): Promise<SourceExtractionResult>;
}

export interface SourceAdapterError {
  code: string;
  message: string;
  status: number;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface Source {
  id: SourceId;
  workspaceId: WorkspaceId;
  name: string;
  sourceType: SourceType;
  mediaId?: string;
  externalUri?: string;
  status: SourceStatus;
  kind?: "media" | "document";
  tags?: string[];
  mediaFileStatus?: MediaFileStatus;
  mediaFileDeletedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SourceCollection {
  id: string;
  workspaceId: WorkspaceId;
  name: string;
  createdAt: string;
  updatedAt: string;
  sourceIds: SourceId[];
}

export interface SourceTag {
  id: string;
  workspaceId: WorkspaceId;
  name: string;
  createdAt: string;
}

export interface SearchResult {
  entityType: "transcript" | "output" | "document";
  entityId: string;
  workspaceId?: WorkspaceId;
  sourceId?: SourceId;
  mediaId?: string;
  jobId?: string;
  startSeconds?: number;
  endSeconds?: number;
  excerpt: string;
  rank: number;
  id?: string;
  kind?: "transcript" | "output" | "document";
  text?: string;
  timestampUrl?: string;
  charStart?: number;
  charEnd?: number;
  pageNumber?: number;
}

export interface DocumentChunk {
  id: string;
  workspaceId: WorkspaceId;
  sourceId: SourceId;
  mediaId?: string;
  pageNumber?: number;
  charStart: number;
  charEnd: number;
  text: string;
  createdAt: string;
}

export interface Media {
  id: string;
  workspaceId?: WorkspaceId;
  sourceId?: SourceId;
  originalName: string;
  path: string;
  sha256: string;
  durationSeconds?: number;
  contentType?: string;
  sizeBytes?: number;
  /** "deleted" once the original file was removed after a successful job. */
  fileStatus?: MediaFileStatus;
  fileDeletedAt?: string;
  createdAt: string;
}

export interface TranscriptSegment {
  id: string;
  mediaId: string;
  jobId?: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  speaker?: string;
}

export interface Evidence {
  id: string;
  mediaId?: string;
  jobId?: string;
  sourceId?: SourceId;
  documentId?: string;
  chunkId?: string;
  evidenceKind?: "media" | "text" | "pdf";
  startSeconds?: number;
  endSeconds?: number;
  offsetStart?: number;
  offsetEnd?: number;
  pageStart?: number;
  pageEnd?: number;
  excerpt: string;
  confidence: number;
}

export interface NormalizedDocument {
  id: string;
  workspaceId: WorkspaceId;
  sourceId: SourceId;
  name: string;
  sourceType: Exclude<SourceType, "url">;
  sha256: string;
  path?: string;
  mimeType?: string;
  charLength?: number;
  pageCount?: number;
  durationSeconds?: number;
  status: "queued" | "processing" | "completed" | "failed";
  createdAt: string;
  updatedAt: string;
}

export interface NormalizedChunk {
  id: string;
  workspaceId: WorkspaceId;
  sourceId: SourceId;
  documentId: string;
  chunkIndex: number;
  content: string;
  contentHash: string;
  offsetStart: number;
  offsetEnd: number;
  pageStart?: number;
  pageEnd?: number;
  startSeconds?: number;
  endSeconds?: number;
  createdAt: string;
}

export type IngestStageStatus = "queued" | "running" | "completed" | "failed";

export interface IngestStageError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface IngestStage {
  id: string;
  documentId: string;
  workspaceId: WorkspaceId;
  stageName: string;
  status: IngestStageStatus;
  inputHash: string;
  outputHash?: string;
  provider: string;
  modelVersion: string;
  progress: number;
  error?: IngestStageError;
  retryable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChunkSearchResult {
  chunk: NormalizedChunk;
  rank: number;
  excerpt: string;
}

export interface ChunkSummary {
  id: string;
  workspaceId: WorkspaceId;
  sourceId: SourceId;
  documentId: string;
  chunkId: string;
  summary: string;
  contentHash: string;
  inputHash: string;
  startSeconds?: number;
  endSeconds?: number;
  createdAt: string;
}

export interface SectionSummary {
  id: string;
  workspaceId: WorkspaceId;
  sourceId: SourceId;
  documentId: string;
  sectionIndex: number;
  summary: string;
  contentHash: string;
  chunkStartIndex: number;
  chunkEndIndex: number;
  startSeconds?: number;
  endSeconds?: number;
  createdAt: string;
}

export interface DocumentOverview {
  documentId: string;
  workspaceId: WorkspaceId;
  sourceId: SourceId;
  overview: string;
  contentHash: string;
  provider: string;
  modelVersion: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceRetrievalQuery {
  workspaceId: WorkspaceId;
  sourceId?: SourceId;
  query: string;
  limit?: number;
}

export interface RetrievalPort {
  search(query: WorkspaceRetrievalQuery): ChunkSearchResult[];
}

export interface Job {
  id: string;
  workspaceId?: WorkspaceId;
  /** Primary source; kept for compatibility. Equals sourceIds[0] when present. */
  sourceId?: SourceId;
  /** Every source selected for the outcome, in selection order. */
  sourceIds: SourceId[];
  /** Every media backing selected sources, in selection order. */
  mediaIds?: string[];
  executionId?: string;
  /** Primary media; kept for compatibility. */
  mediaId: string;
  ragMode?: boolean;
  ragTopK?: number;
  status: JobStatus;
  goal: string;
  outputFormat: OutputFormat;
  provider: string;
  progress: number;
  error?: string;
  stages: Record<string, { status: string; [key: string]: unknown }>;
  createdAt: string;
  updatedAt: string;
}

export interface OutputArtifact {
  id: string;
  jobId: string;
  format: OutputFormat;
  contentJson: Record<string, unknown>;
  createdAt: string;
}

export interface Transcriber {
  transcribe(
    mediaPath: string,
    mediaId: string,
    options?: TranscriptionOptions,
  ): Promise<TranscriptSegment[]>;
}

export interface ChatProvider {
  name: string;
  complete(prompt: string, signal?: AbortSignal): Promise<string>;
}

export type TranscriptionChunkStatus = "queued" | "running" | "completed" | "failed";

export interface TranscriptionChunk {
  id: string;
  mediaId: string;
  chunkIndex: number;
  startSeconds: number;
  endSeconds: number;
  status: TranscriptionChunkStatus;
  inputHash: string;
  outputHash?: string;
  provider: string;
  modelVersion: string;
  progress: number;
  segments: TranscriptSegment[];
  error?: string;
  retryable: boolean;
}

export interface TranscriptionChunkStore {
  getTranscriptionChunk(mediaId: string, chunkIndex: number): TranscriptionChunk | undefined;
  listTranscriptionChunks(mediaId: string): TranscriptionChunk[];
  saveTranscriptionChunk(chunk: TranscriptionChunk): void;
}

export interface TranscriptionOptions {
  chunkSeconds?: number;
  overlapSeconds?: number;
  chunkStore?: TranscriptionChunkStore;
  signal?: AbortSignal;
}

export interface EvidenceCitation {
  evidenceId: string;
  startSeconds: number;
  endSeconds: number;
}

export interface EvidenceClaim {
  statement: string;
  citations: EvidenceCitation[];
}

export interface TypedAnalysisPlan {
  goal: string;
  outputFormat: OutputFormat;
  constraints: string[];
  evidencePolicy: {
    requireEvidenceForAllClaims: true;
    rejectOutOfRangeCitations: true;
  };
  thresholdPolicy: PromptThresholdPolicy;
}

export interface PromptThresholdPolicy {
  validJsonRate: number;
  evidenceCoverage: number;
  maxInvalidCitationRate: number;
  sectionCompleteness: number;
  maxUnsupportedClaimRate: number;
}
