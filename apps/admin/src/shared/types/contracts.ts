export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type OutputFormat = "summary" | "presentation" | "checklist" | "training" | "research";

export interface Provider {
  name: string;
  local: boolean;
  external: boolean;
  endpointHost?: string;
}

export type MediaFileStatus = "available" | "deleted";

/** Server-configured aggregate limit for retained (pending) original media. */
export interface MediaLimits {
  limitGb: number;
  pendingGb: number;
  remainingGb: number;
}

export interface Media {
  /** "deleted" once the original file was removed after a successful job. */
  fileStatus?: MediaFileStatus;
  id: string;
  originalName: string;
  path: string;
  sha256: string;
  durationSeconds?: number;
  contentType?: string;
  createdAt: string;
}

export interface Job {
  id: string;
  workspaceId?: string;
  /** All input sources of the outcome; absent on jobs created before multi-source outcomes. */
  sourceIds?: string[];
  sourceId?: string;
  /** Every source selected for the outcome; sourceId is the primary one. */
  sourceIds?: string[];
  mediaIds?: string[];
  mediaId: string;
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

export interface TranscriptSegment {
  id: string;
  jobId?: string;
  mediaId: string;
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

export interface Workspace {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IndexingStatus {
  workspaceId: string;
  sourceCount: number;
  documentChunkCount: number;
  processingSourceCount: number;
}

export interface Source {
  mediaFileStatus?: MediaFileStatus;
  id: string;
  workspaceId: string;
  name: string;
  sourceType: "media" | "url" | "text";
  mediaId?: string;
  externalUri?: string;
  status: "ready" | "processing" | "failed";
  createdAt: string;
  updatedAt: string;
}

export interface SearchResult {
  entityType: "transcript" | "output" | "document";
  entityId: string;
  workspaceId?: string;
  sourceId?: string;
  mediaId?: string;
  jobId?: string;
  startSeconds?: number;
  endSeconds?: number;
  excerpt: string;
  rank: number;
  charStart?: number;
  charEnd?: number;
  pageNumber?: number;
}

export interface JobDetail extends Job {
  output: Record<string, unknown> | null;
  segments: TranscriptSegment[];
  evidence: Evidence[];
}
