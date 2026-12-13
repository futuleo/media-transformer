import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  MediaCleanupError,
  OUTPUT_FORMATS,
  JobCancelledError,
  runMediaJob,
  type Job,
} from "@media-transformer/core";
import type { ArtifactDto, CreateJobDto, JobDetailDto, JobProgressDto } from "./dto.js";
import { InMemoryJobQueue } from "./job.queue.js";
import { MediaService } from "./media.service.js";
import { ProviderService } from "./provider.service.js";
import { StorageService } from "./storage.service.js";

@Injectable()
export class JobService implements OnModuleInit, OnModuleDestroy {
  private readonly abortControllers = new Map<string, AbortController>();

  constructor(
    private readonly storage: StorageService,
    private readonly mediaService: MediaService,
    private readonly providers: ProviderService,
    private readonly queue: InMemoryJobQueue,
  ) {
    queue.setHandler((jobId) => this.execute(jobId));
  }

  onModuleInit(): void {
    for (const job of this.storage.store.listJobs()) {
      if (job.status === "running") {
        this.storage.store.updateJob(job.id, { status: "queued" });
      }
      if (job.status === "queued" || job.status === "running") {
        this.queue.enqueue(job.id);
      }
    }
  }

  onModuleDestroy(): void {
    for (const controller of this.abortControllers.values()) controller.abort();
  }

  create(dto: CreateJobDto): Job {
    if (!dto.goal?.trim()) throw new BadRequestException("Goal is required");
    const outputFormat = dto.outputFormat ?? "summary";
    if (!OUTPUT_FORMATS.includes(outputFormat)) {
      throw new BadRequestException(`Supported formats: ${OUTPUT_FORMATS.join(", ")}`);
    }

    const media = dto.mediaId
      ? this.mediaService.get(dto.mediaId)
      : this.storage.store.listMedia()[0];
    if (!media) throw new NotFoundException("Media not found");
    if (media.fileStatus === "deleted") {
      throw new HttpException(
        {
          code: "MEDIA_FILE_DELETED",
          message: "Original media file was deleted after a successful job; re-upload to run again",
          details: { mediaId: media.id },
        },
        409,
      );
    }

    if (!existsSync(media.path)) {
      throw new HttpException(
        {
          code: "MEDIA_FILE_MISSING",
          message: "Original media file is unavailable",
          details: { mediaId: media.id },
        },
        409,
      );
    }

    const workspaceId =
      dto.workspaceId ?? media.workspaceId ?? this.storage.store.ensureDefaultWorkspace().id;
    if (workspaceId && !this.storage.store.getWorkspace(workspaceId)) {
      throw new NotFoundException("Workspace not found");
    }
    if (workspaceId && media.workspaceId && media.workspaceId !== workspaceId) {
      throw new BadRequestException("Media belongs to another workspace");
    }
    const sourceId = dto.sourceId ?? media.sourceId;
    if (sourceId) {
      const source = this.storage.store.getSource(sourceId);
      if (!source) throw new NotFoundException("Source not found");
      if (workspaceId && source.workspaceId !== workspaceId) {
        throw new BadRequestException("Source belongs to another workspace");
      }
      if (source.mediaId && source.mediaId !== media.id) {
        throw new HttpException(
          {
            code: "SOURCE_MEDIA_MISMATCH",
            message: "Source and media do not match",
            details: {
              sourceId,
              sourceMediaId: source.mediaId,
              mediaId: media.id,
            },
          },
          409,
        );
      }
    }

    const provider = dto.provider ?? "ollama";
    try {
      this.providers.validate(provider);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : "Invalid provider");
    }
    const providerDetails = this.providers.list().find((item) => item.name === provider);
    if (providerDetails?.external && dto.externalTrafficAcknowledged !== true) {
      throw new HttpException(
        {
          code: "EXTERNAL_TRAFFIC_ACK_REQUIRED",
          message: "External provider traffic requires explicit acknowledgement",
          details: { provider },
        },
        400,
      );
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const job: Job = {
      id,
      workspaceId,
      sourceId,
      mediaId: media.id,
      ragMode: dto.ragMode ?? false,
      ragTopK: dto.ragTopK ?? 8,
      status: "queued",
      goal: dto.goal.trim(),
      outputFormat,
      provider,
      progress: 0,
      stages: { ingest: { status: "completed" } },
      createdAt: now,
      updatedAt: now,
    };
    this.storage.store.addJob(job);
    this.queue.enqueue(id);
    return this.storage.store.getJob(id) ?? job;
  }

  list(workspaceId?: string): Job[] {
    return this.storage.store
      .listJobs()
      .filter((job) => !workspaceId || job.workspaceId === workspaceId);
  }

  get(id: string, workspaceId?: string): JobDetailDto {
    const job = this.requireJob(id, workspaceId);
    const output = this.storage.store.getOutput(id);
    return {
      ...job,
      output: output?.contentJson,
      artifact: output,
      segments: this.storage.store.listSegmentsForJob(job.id),
      evidence: this.storage.store.listEvidenceForJob(job.id),
    };
  }

  progress(id: string, workspaceId?: string): JobProgressDto {
    const job = this.requireJob(id, workspaceId);
    return {
      id: job.id,
      status: job.status,
      progress: job.progress,
      stages: job.stages,
      updatedAt: job.updatedAt,
    };
  }

  artifact(id: string, workspaceId?: string): ArtifactDto {
    this.requireJob(id, workspaceId);
    const output = this.storage.store.getOutput(id);
    if (!output) throw new NotFoundException("Artifact not found");
    return output;
  }

  cancel(id: string, reason?: string, workspaceId?: string): Job {
    const job = this.requireJob(id, workspaceId);
    if (typeof reason !== "undefined" && typeof reason !== "string") {
      throw new BadRequestException("Reason must be a string");
    }
    this.abortControllers.get(id)?.abort();
    const cancelled = this.storage.store.cancelJob(id, reason?.trim() || "Cancelled by user");
    if (!cancelled) {
      throw new BadRequestException(`Job cannot be cancelled from ${job.status}`);
    }
    return cancelled;
  }

  delete(id: string, workspaceId: string): void {
    this.requireJob(id, workspaceId);
    let deleted: boolean;
    try {
      deleted = this.storage.store.deleteJob(id);
    } catch (error) {
      // The records are gone; an unremovable leftover file must not fail the delete.
      if (!(error instanceof MediaCleanupError)) throw error;
      deleted = true;
    }
    if (!deleted) throw new NotFoundException("Job not found");
  }

  retry(id: string, workspaceId?: string, externalTrafficAcknowledged?: boolean): Job {
    const job = this.requireJob(id, workspaceId);
    if (job.status !== "failed" && job.status !== "cancelled") {
      throw new BadRequestException(`Job cannot be retried from ${job.status}`);
    }
    return this.create({
      mediaId: job.mediaId,
      workspaceId: job.workspaceId,
      sourceId: job.sourceId,
      goal: job.goal,
      outputFormat: job.outputFormat,
      provider: job.provider,
      ragMode: job.ragMode,
      ragTopK: job.ragTopK,
      externalTrafficAcknowledged,
    });
  }

  private requireJob(id: string, workspaceId?: string): Job {
    const job = this.storage.store.getJob(id);
    if (!job) throw new NotFoundException("Job not found");
    if (workspaceId && job.workspaceId !== workspaceId) {
      throw new NotFoundException("Job not found");
    }
    return job;
  }

  private async execute(jobId: string): Promise<void> {
    const job = this.requireJob(jobId);
    if (job.status === "cancelled" || job.status === "completed" || job.status === "failed") {
      return;
    }
    const controller = new AbortController();
    this.abortControllers.set(jobId, controller);
    try {
      await runMediaJob(
        this.storage.store,
        jobId,
        this.providers.createTranscriber(job.mediaId),
        this.providers.createProvider(job.provider),
        { signal: controller.signal },
      );
    } catch (error) {
      if (error instanceof JobCancelledError || controller.signal.aborted) {
        this.storage.store.updateJob(jobId, {
          status: "cancelled",
        });
        return;
      }
      this.storage.store.updateJob(jobId, {
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.abortControllers.delete(jobId);
    }
  }
}
