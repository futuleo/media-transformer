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

export type SourceType = "media" | "url" | "text";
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
  mediaId: string;
  jobId?: string;
  startSeconds: number;
  endSeconds: number;
  excerpt: string;
  confidence: number;
}

export interface Job {
  id: string;
  workspaceId?: WorkspaceId;
  sourceId?: SourceId;
  executionId?: string;
  mediaId: string;
  status: JobStatus;
  goal: string;
  outputFormat: OutputFormat;
  provider: string;
  ragMode?: boolean;
  ragTopK?: number;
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

export type TranscriptionChunkStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed";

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
