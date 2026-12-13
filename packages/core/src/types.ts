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
  executionId?: string;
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

export interface OutputArtifact {
  id: string;
  jobId: string;
  format: OutputFormat;
  contentJson: Record<string, unknown>;
  createdAt: string;
}

export interface Transcriber {
  transcribe(mediaPath: string, mediaId: string, signal?: AbortSignal): Promise<TranscriptSegment[]>;
}

export interface ChatProvider {
  name: string;
  complete(prompt: string, signal?: AbortSignal): Promise<string>;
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
