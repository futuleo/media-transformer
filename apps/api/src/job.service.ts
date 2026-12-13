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
  isDocumentSource,
  runMediaJob,
  type Job,
  type Media,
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

    let legacyMedia: Media | undefined;
    let requestedIds = [
      ...new Set([...(dto.sourceId ? [dto.sourceId] : []), ...(dto.sourceIds ?? [])]),
    ];
    if (requestedIds.length === 0) {
      legacyMedia = dto.mediaId
        ? this.mediaService.get(dto.mediaId)
        : this.storage.store.listMedia()[0];
      if (!legacyMedia) throw new NotFoundException("Media not found");
      if (legacyMedia.sourceId) requestedIds = [legacyMedia.sourceId];
    }
    const explicitMedia = dto.mediaId ? this.mediaService.get(dto.mediaId) : undefined;

    const sources = requestedIds.map((id) => {
      const source = this.storage.store.getSource(id);
      if (!source) throw new NotFoundException("Source not found");
      return source;
    });
    const workspaceId =
      dto.workspaceId ??
      sources[0]?.workspaceId ??
      legacyMedia?.workspaceId ??
      this.storage.store.ensureDefaultWorkspace().id;
    if (workspaceId && !this.storage.store.getWorkspace(workspaceId)) {
      throw new NotFoundException("Workspace not found");
    }

    const mediaBySource = new Map<string, Media>();
    for (const source of sources) {
      if (workspaceId && source.workspaceId !== workspaceId) {
        throw new BadRequestException("Source belongs to another workspace");
      }
      const media =
        source.mediaId !== undefined
          ? this.mediaService.get(source.mediaId)
          : sources.length === 1
            ? (explicitMedia ?? legacyMedia)
            : undefined;
      if (explicitMedia && media && explicitMedia.id !== media.id) {
        throw this.sourceMediaMismatch(source.id, media.id, explicitMedia.id);
      }
      if (source.status !== "ready") {
        throw this.notProcessable(source.id, `Source is ${source.status}`);
      }
      if (isDocumentSource(source)) {
        if (this.storage.store.listSourceChunks(source.id).length === 0) {
          throw this.notProcessable(source.id, "Source has no extracted text");
        }
        if (media) mediaBySource.set(source.id, media);
        continue;
      }
      if (!media) throw this.notProcessable(source.id, "Source has no media");
      mediaBySource.set(source.id, media);
    }
    if (explicitMedia && sources.length > 1) {
      const owner = sources.find((source) => mediaBySource.get(source.id)?.id === explicitMedia.id);
      if (!owner) {
        throw this.sourceMediaMismatch(
          sources[0].id,
          mediaBySource.get(sources[0].id)?.id,
          explicitMedia.id,
        );
      }
    }

    const primarySource = sources.find((source) => !isDocumentSource(source)) ?? sources[0];
    const media =
      explicitMedia ??
      (primarySource ? mediaBySource.get(primarySource.id) : undefined) ??
      legacyMedia;
    if (!media) throw new NotFoundException("Media not found");

    for (const item of new Set([media, ...mediaBySource.values()])) {
      const source = sources.find((candidate) => mediaBySource.get(candidate.id) === item);
      if (source && isDocumentSource(source)) continue;
      if (item.fileStatus === "deleted") {
        throw new HttpException(
          {
            code: "MEDIA_FILE_DELETED",
            message:
              "Original media file was deleted after a successful job; re-upload to run again",
            details: { mediaId: item.id },
          },
          409,
        );
      }
      if (!existsSync(item.path)) {
        throw new HttpException(
          {
            code: "MEDIA_FILE_MISSING",
            message: "Original media file is unavailable",
            details: { mediaId: item.id },
          },
          409,
        );
      }
      if (workspaceId && item.workspaceId && item.workspaceId !== workspaceId) {
        throw new BadRequestException("Media belongs to another workspace");
      }
    }
    const sourceIds = sources.map((source) => source.id);
    const sourceId = sourceIds[0];
    const mediaIds = [
      ...new Set(
        [...mediaBySource.values(), ...(media ? [media] : [])]
          .map((item) => item.id)
          .filter(Boolean),
      ),
    ];
    if (!mediaIds.includes(media.id)) mediaIds.unshift(media.id);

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
      sourceIds,
      mediaIds,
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
    const evidence = [
      ...this.storage.store.listEvidenceForJob(job.id),
      ...this.storage.store.listRagEvidence(job.id),
    ];
    return {
      ...job,
      output: output?.contentJson,
      artifact: output,
      segments: this.storage.store.listSegmentsForJob(job.id),
      evidence,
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

  private sourceMediaMismatch(
    sourceId: string,
    sourceMediaId: string | undefined,
    mediaId: string,
  ) {
    return new HttpException(
      {
        code: "SOURCE_MEDIA_MISMATCH",
        message: "Source and media do not match",
        details: { sourceId, sourceMediaId, mediaId },
      },
      409,
    );
  }

  private notProcessable(sourceId: string, reason: string) {
    return new HttpException(
      {
        code: "SOURCE_NOT_PROCESSABLE",
        message: reason,
        details: { sourceId },
      },
      409,
    );
  }

  retry(id: string, workspaceId?: string, externalTrafficAcknowledged?: boolean): Job {
    const job = this.requireJob(id, workspaceId);
    if (job.status !== "failed" && job.status !== "cancelled") {
      throw new BadRequestException(`Job cannot be retried from ${job.status}`);
    }
    return this.create({
      mediaId: job.mediaId,
      workspaceId: job.workspaceId,
      sourceIds: job.sourceIds,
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
        (mediaId) => this.providers.createTranscriber(mediaId),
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
