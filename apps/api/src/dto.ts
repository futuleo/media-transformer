import type {
  Evidence,
  Job,
  JobStatus,
  Media,
  OutputArtifact,
  OutputFormat,
  SearchResult,
  Source,
  TranscriptSegment,
  Workspace,
} from "@media-transformer/core";
import { IsArray, IsIn, IsNotEmpty, IsOptional, IsString } from "class-validator";

export class CreateJobDto {
  @IsOptional()
  @IsString()
  mediaId?: string;

  @IsString()
  @IsNotEmpty()
  goal!: string;

  @IsOptional()
  @IsIn(["summary", "presentation", "checklist", "training", "research"])
  outputFormat?: OutputFormat;

  @IsOptional()
  @IsString()
  provider?: string;

  @IsOptional()
  @IsString()
  workspaceId?: string;
}

export class CreateWorkspaceDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class CreateSourceDto {
  @IsString()
  @IsNotEmpty()
  mediaId!: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

export class CancelJobDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

export interface MediaDto {
  id: string;
  originalName: string;
  sha256: string;
  durationSeconds?: number;
  contentType?: string;
  createdAt: string;
}

export interface ProviderDto {
  name: string;
  local: boolean;
}

export interface JobDto extends Job {}

export interface JobDetailDto extends JobDto {
  output?: Record<string, unknown>;
  segments: TranscriptSegment[];
  evidence: Evidence[];
  artifact?: OutputArtifact;
}

export interface JobProgressDto {
  id: string;
  status: JobStatus;
  progress: number;
  stages: Job["stages"];
  updatedAt: string;
}

export interface ArtifactDto {
  id: string;
  jobId: string;
  format: OutputFormat;
  contentJson: Record<string, unknown>;
  createdAt: string;
}

export interface ApiErrorDto {
  error: {
    code: string;
    message: string;
    status: number;
    timestamp: string;
    path: string;
    details?: Record<string, unknown>;
  };
}

export function toMediaDto(media: Media): MediaDto {
  const { path: _path, ...dto } = media;
  return dto;
}
