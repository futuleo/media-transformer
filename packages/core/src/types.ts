export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type OutputFormat = "summary" | "presentation" | "checklist" | "training" | "research";
export type StageStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type RetryStatus = "not_required" | "pending" | "exhausted";

export interface ProviderVersion {
  provider?: string;
  modelVersion?: string;
}

export interface StructuredError {
  code: string;
  message: string;
  retryable: boolean;
  stage?: string;
  details?: Record<string, unknown>;
  occurredAt: string;
}

export interface RetryState {
  status: RetryStatus;
  attempt: number;
  maxAttempts: number;
  nextAttemptAt?: string;
}

export interface StageState extends ProviderVersion {
  name?: string;
  status: StageStatus;
  inputHash?: string;
  outputHash?: string;
  progress?: number;
  error?: StructuredError;
  retry?: RetryState;
  startedAt?: string;
  completedAt?: string;
  updatedAt?: string;
}

export interface Media {
  id: string;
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

export interface Job {
  id: string;
  mediaId: string;
  status: JobStatus;
  goal: string;
  outputFormat: OutputFormat;
  provider: string;
  providerVersion?: string;
  modelVersion?: string;
  inputHash?: string;
  outputHash?: string;
  executionToken?: string;
  progress: number;
  error?: StructuredError | string;
  stages: Record<string, StageState>;
  retryAttempt?: number;
  maxRetryAttempts?: number;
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
  transcribe(mediaPath: string, mediaId: string): Promise<TranscriptSegment[]>;
  name?: string;
  providerVersion?: string;
  modelVersion?: string;
}

export interface ChatProvider {
  name: string;
  complete(prompt: string): Promise<string>;
  providerVersion?: string;
  modelVersion?: string;
}
