import type {
  Evidence,
  Job,
  JobStatus,
  Media,
  OutputArtifact,
  OutputFormat,
  SearchResult,
  Source,
  Workspace,
  TranscriptSegment,
} from "@media-transformer/core";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
} from "class-validator";

export const MAX_JOB_SOURCES = 25;

export class CreateJobDto {
  @IsOptional()
  @IsString()
  mediaId?: string;

  @IsOptional()
  @IsString()
  workspaceId?: string;

  @IsOptional()
  @IsString()
  sourceId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_JOB_SOURCES)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  sourceIds?: string[];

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
  @IsBoolean()
  ragMode?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  ragTopK?: number;

  @IsOptional()
  @IsBoolean()
  externalTrafficAcknowledged?: boolean;
}

export class CancelJobDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

export class RetryJobDto {
  @IsOptional()
  @IsBoolean()
  externalTrafficAcknowledged?: boolean;
}

export class CreateWorkspaceDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdateWorkspaceDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  description?: string;
}

export class UpdateSourceDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  name?: string;
}

export class CreateSourceDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsIn(["media", "url", "text"])
  sourceType?: Source["sourceType"];

  @IsOptional()
  @IsString()
  mediaId?: string;

  @IsOptional()
  @IsString()
  externalUri?: string;
}

export class CreateTextSourceDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  text!: string;

  @IsBoolean()
  rightsConfirmed!: boolean;
}

export class ImportUrlDto {
  @IsString()
  @IsNotEmpty()
  url!: string;

  @IsOptional()
  @IsString()
  workspaceId?: string;

  @IsBoolean()
  rightsConfirmed!: boolean;
}

export interface MediaDto {
  id: string;
  workspaceId?: string;
  sourceId?: string;
  originalName: string;
  sha256: string;
  durationSeconds?: number;
  contentType?: string;
  createdAt: string;
}

export interface ProviderDto {
  name: string;
  local: boolean;
  external: boolean;
  endpointHost?: string;
}

export type WorkspaceDto = Workspace;
export type SourceDto = Source;
export type SearchResultDto = SearchResult;

export type JobDto = Job;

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
