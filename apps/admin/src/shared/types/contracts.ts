export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type OutputFormat = "summary" | "presentation" | "checklist" | "training" | "research";

export interface Media {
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
  mediaId: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  speaker?: string;
}

export interface Evidence {
  id: string;
  mediaId: string;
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

export interface Source {
  id: string;
  workspaceId: string;
  mediaId?: string;
  name: string;
  kind: "media" | "document";
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SearchResult {
  id: string;
  kind: "transcript" | "output";
  workspaceId?: string;
  sourceId?: string;
  mediaId: string;
  jobId?: string;
  startSeconds?: number;
  endSeconds?: number;
  text: string;
  timestampUrl?: string;
}

export interface JobDetail extends Job {
  output: Record<string, unknown> | null;
  segments: TranscriptSegment[];
  evidence: Evidence[];
}
