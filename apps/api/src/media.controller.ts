import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
  Body,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Response } from "express";
import {
  OUTPUT_FORMATS,
  SQLiteStore,
  runMediaJob,
  type Job,
  type Media,
  type OutputFormat,
} from "@media-transformer/core";
import {
  WhisperCppTranscriber,
  createChatProvider,
} from "@media-transformer/adapters";

const dataDir = resolve(process.cwd(), "data");
const mediaDir = resolve(dataDir, "media");
mkdirSync(mediaDir, { recursive: true });
const store = new SQLiteStore(resolve(dataDir, "media-transformer.db"));

interface JobCreateDto {
  mediaId?: string;
  goal: string;
  outputFormat?: OutputFormat;
  provider?: string;
}

@Controller()
export class MediaController {
  @Get("health")
  health(): { status: string } {
    return { status: "ok" };
  }

  @Get("media")
  listMedia(): Media[] {
    return store.listMedia();
  }

  @Get("media/:id/file")
  serveMedia(
    @Param("id") id: string,
    @Res({ passthrough: true }) response: Response,
  ): StreamableFile {
    const media = store.getMedia(id);
    if (!media) throw new NotFoundException("Media not found");
    response.setHeader("Content-Type", media.contentType ?? "application/octet-stream");
    response.setHeader("Accept-Ranges", "bytes");
    return new StreamableFile(createReadStream(media.path));
  }

  @Post("media")
  @UseInterceptors(FileInterceptor("file"))
  uploadMedia(@UploadedFile() file: Express.Multer.File): Media {
    if (!file) throw new BadRequestException("File is required");
    const id = randomUUID();
    const path = resolve(mediaDir, `${id}-${file.originalname}`);
    writeFileSync(path, file.buffer);
    const media: Media = {
      id,
      originalName: file.originalname,
      path,
      sha256: createHash("sha256").update(file.buffer).digest("hex"),
      contentType: file.mimetype,
      createdAt: new Date().toISOString(),
    };
    store.addMedia(media);
    return media;
  }

  @Post("jobs")
  async createJob(@Body() dto: JobCreateDto): Promise<{ id: string; status: string }> {
    if (!dto.goal) throw new BadRequestException("Goal is required");
    const provider = dto.provider ?? "ollama";
    if (provider !== "ollama" && provider !== "openai-compatible") {
      throw new BadRequestException("Supported providers: ollama, openai-compatible");
    }
    const outputFormat = dto.outputFormat ?? "summary";
    if (!OUTPUT_FORMATS.includes(outputFormat)) {
      throw new BadRequestException(
        `Supported formats: ${OUTPUT_FORMATS.join(", ")}`,
      );
    }
    const media = dto.mediaId
      ? store.getMedia(dto.mediaId)
      : store.listMedia()[0];
    if (!media) throw new NotFoundException("Media not found");

    const id = randomUUID();
    const executionId = randomUUID();
    const now = new Date().toISOString();
    const job: Job = {
      id,
      mediaId: media.id,
      status: "queued",
      goal: dto.goal,
      outputFormat,
      provider,
      executionId,
      progress: 0,
      stages: { ingest: { status: "completed" } },
      createdAt: now,
      updatedAt: now,
    };
    store.addJob(job);
    void this.executeJob(id, executionId);
    return { id, status: "queued" };
  }

  @Get("jobs")
  listJobs(): Job[] {
    return store.listJobs();
  }

  @Get("jobs/:id")
  getJob(@Param("id") id: string): Record<string, unknown> {
    const job = store.getJob(id);
    if (!job) throw new NotFoundException("Job not found");
    const output = store.getOutput(id);
    return {
      ...job,
      output: output?.contentJson,
      segments: store.listSegments(job.mediaId),
      evidence: store.listEvidence(job.mediaId),
    };
  }

  @Post("jobs/:id/cancel")
  cancelJob(@Param("id") id: string): { id: string; status: string } {
    const job = store.getJob(id);
    if (!job) throw new NotFoundException("Job not found");
    if (!job.executionId) throw new BadRequestException("Job has no execution identity");
    if (!store.cancelJobIfExecution(id, job.executionId)) {
      throw new BadRequestException("Only queued or running jobs can be cancelled");
    }
    return { id, status: "cancelled" };
  }

  @Post("jobs/:id/retry")
  async retryJob(@Param("id") id: string): Promise<{ id: string; status: string }> {
    const job = store.getJob(id);
    if (!job) throw new NotFoundException("Job not found");
    if (job.status !== "failed" && job.status !== "cancelled") {
      throw new BadRequestException("Only failed or cancelled jobs can be retried");
    }
    const executionId = store.retryJobWithNewExecution(id);
    if (!executionId) throw new BadRequestException("Only failed or cancelled jobs can be retried");
    void this.executeJob(id, executionId);
    return { id, status: "queued" };
  }

  private async executeJob(jobId: string, executionId: string): Promise<void> {
    const job = store.getJob(jobId);
    if (!job) return;
    try {
      await runMediaJob(
        store,
        jobId,
        new WhisperCppTranscriber(),
        createChatProvider(job.provider),
        executionId,
      );
    } catch (error) {
      store.updateJobIfExecution(jobId, executionId, {
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
