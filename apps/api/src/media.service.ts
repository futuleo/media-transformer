import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertUploadWithinLimits,
  BYTES_PER_GB,
  resolveMediaLimits,
  UploadLimitError,
  MediaCleanupError,
  type Media,
  type MediaLimitsConfig,
  type Source,
} from "@media-transformer/core";
import {
  createSourceExtractor,
  importYouTubeCaptions,
  LocalSourceError,
  parseVtt,
  sha256CaptionVtt,
  YouTubeSourceError,
} from "@media-transformer/adapters";
import { StorageService } from "./storage.service.js";
import {
  INCOMING_PREFIX,
  configureUploadGate,
  toUploadHttpError,
  type UploadedMedia,
} from "./upload-gate.js";
import { ImportUrlDto, MediaDto, toMediaDto } from "./dto.js";

const DOCUMENT_EXTENSIONS = new Set([".txt", ".md", ".csv", ".json", ".pdf"]);

@Injectable()
export class MediaService implements OnModuleInit {
  private readonly mediaDir: string;
  readonly limits: MediaLimitsConfig = resolveMediaLimits();

  constructor(private readonly storage: StorageService) {
    const dataDir = resolve(process.env.MEDIA_TRANSFORMER_DATA_DIR ?? "data");
    this.mediaDir = resolve(dataDir, "media");
    mkdirSync(this.mediaDir, { recursive: true });
    configureUploadGate({
      limits: this.limits,
      mediaDir: this.mediaDir,
      pendingBytes: (id) => this.storage.store.pendingMediaBytes(id),
      defaultWorkspaceId: () => this.storage.store.ensureDefaultWorkspace().id,
    });
  }

  list(workspaceId?: string): MediaDto[] {
    return this.storage.store
      .listMedia()
      .filter((media) => !workspaceId || media.workspaceId === workspaceId)
      .map(toMediaDto);
  }

  get(id: string): Media | undefined {
    return this.storage.store.getMedia(id);
  }

  requireFile(id: string): string {
    const media = this.get(id);
    if (!media) throw new NotFoundException("Media not found");
    if (media.fileStatus === "deleted") {
      throw new HttpException(
        { code: "MEDIA_FILE_DELETED", message: "Original media file was deleted after processing" },
        410,
      );
    }
    if (!existsSync(media.path)) {
      throw new HttpException(
        { code: "MEDIA_FILE_MISSING", message: "Original media file is unavailable" },
        404,
      );
    }
    return media.path;
  }

  limitsFor(workspaceId?: string): { limitGb: number; pendingGb: number; remainingGb: number } {
    const id = workspaceId ?? this.storage.store.ensureDefaultWorkspace().id;
    if (!this.storage.store.getWorkspace(id)) throw new NotFoundException("Workspace not found");
    const pending = this.storage.store.pendingMediaBytes(id);
    const limit = this.limits.maxBatchBytes;
    return {
      limitGb: limit / BYTES_PER_GB,
      pendingGb: pending / BYTES_PER_GB,
      remainingGb: Math.max(0, limit - pending) / BYTES_PER_GB,
    };
  }

  /** Final guard against the committed DB state; streaming reservations enforce the live race. */
  checkLimits(files: Array<{ size: number }>, workspaceId: string): void {
    try {
      assertUploadWithinLimits(
        files.map((file) => file.size),
        this.storage.store.pendingMediaBytes(workspaceId),
        this.limits,
      );
    } catch (error) {
      if (error instanceof UploadLimitError) throw toUploadHttpError(error);
      throw error;
    }
  }

  async upload(file: UploadedMedia | undefined, workspaceId?: string): Promise<MediaDto> {
    if (!file) throw new BadRequestException("File is required");
    return (await this.uploadBatch([file], workspaceId))[0]!;
  }

  /** Imports every file or none: all temp files are removed and the DB is rolled back on failure. */
  async uploadBatch(files: UploadedMedia[] | undefined, workspaceId?: string): Promise<MediaDto[]> {
    const received = files ?? [];
    const cleanup = new Set(received.map((file) => file.path));
    try {
      if (!received.length) throw new BadRequestException("Files are required");
      const resolved = workspaceId || this.storage.store.ensureDefaultWorkspace().id;
      if (!this.storage.store.getWorkspace(resolved)) {
        throw new NotFoundException("Workspace not found");
      }
      this.checkLimits(received, resolved);

      const prepared = received.map((file) => {
        const id = randomUUID();
        const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = resolve(this.mediaDir, `${id}-${safeName}`);
        renameSync(file.path, path);
        cleanup.delete(file.path);
        cleanup.add(path);
        const extension = file.originalname.toLowerCase().match(/\.[^.]+$/)?.[0];
        const media: Media = {
          id,
          workspaceId: resolved,
          sourceId: `source-${id}`,
          originalName: file.originalname,
          path,
          sha256: file.sha256,
          contentType: file.mimetype,
          sizeBytes: file.size,
          createdAt: new Date().toISOString(),
        };
        return { media, isDocument: DOCUMENT_EXTENSIONS.has(extension ?? "") };
      });

      const extractions = new Map<string, Awaited<ReturnType<typeof this.extract>>>();
      for (const { media, isDocument } of prepared) {
        if (isDocument) extractions.set(media.id, await this.extract(media, resolved));
      }

      this.storage.store.runInTransaction(() => {
        // Re-check inside the transaction so concurrent commits cannot over-admit.
        this.checkLimits(received, resolved);
        for (const { media, isDocument } of prepared) {
          const sourceBase = {
            id: media.sourceId!,
            workspaceId: resolved,
            name: media.originalName,
            mediaId: media.id,
            status: "ready" as const,
            createdAt: media.createdAt,
            updatedAt: media.createdAt,
          };
          if (isDocument) {
            const source: Source = { ...sourceBase, sourceType: "text", kind: "document" };
            this.storage.store.addDocumentImport(media, source, extractions.get(media.id)!);
          } else {
            this.storage.store.addMedia(media);
            this.storage.store.createSource({ ...sourceBase, sourceType: "media" });
          }
        }
      });
      cleanup.clear();
      return prepared.map(({ media }) => toMediaDto(media));
    } catch (error) {
      for (const path of cleanup) {
        try {
          unlinkSync(path);
        } catch {
          // Already removed.
        }
      }
      if (error instanceof LocalSourceError) {
        throw new HttpException(
          {
            code: error.code,
            message: error.message,
            status: error.status,
            details: error.details,
          },
          error.status,
        );
      }
      throw error;
    }
  }

  private extract(media: Media, workspaceId: string) {
    return createSourceExtractor(media.path).extract(media.path, media.sourceId!, workspaceId);
  }

  /** Explicitly discards the original file (e.g. after a failed/cancelled job). */
  discard(id: string, workspaceId?: string): MediaDto {
    const media = this.get(id);
    if (!media || (workspaceId && media.workspaceId !== workspaceId)) {
      throw new NotFoundException("Media not found");
    }
    try {
      const result = this.storage.store.releaseMediaSource(id, (path) => unlinkSync(path), {
        force: true,
      });
      if (!result.released && result.reason === "job_active") {
        throw new HttpException(
          { code: "MEDIA_IN_USE", message: "Media is used by a queued or running job" },
          409,
        );
      }
    } catch (error) {
      if (error instanceof MediaCleanupError) {
        throw new HttpException({ code: error.code, message: error.message }, 500);
      }
      throw error;
    }
    return toMediaDto(this.get(id)!);
  }

  onModuleInit(): void {
    for (const name of readdirSync(this.mediaDir)) {
      if (name.startsWith(INCOMING_PREFIX)) {
        try {
          unlinkSync(resolve(this.mediaDir, name));
        } catch {
          // Best effort cleanup of interrupted uploads.
        }
      }
    }
    this.storage.store.reconcileMediaRetention((path) => unlinkSync(path));
  }

  async importUrl(dto: ImportUrlDto): Promise<MediaDto> {
    const workspaceId = dto.workspaceId
      ? dto.workspaceId
      : this.storage.store.ensureDefaultWorkspace().id;
    if (!this.storage.store.getWorkspace(workspaceId)) {
      throw new NotFoundException("Workspace not found");
    }

    let imported: Awaited<ReturnType<typeof importYouTubeCaptions>>;
    try {
      imported = await importYouTubeCaptions(dto.url, dto.rightsConfirmed);
    } catch (error) {
      throw this.mapYouTubeError(error);
    }
    return this.completeImportUrl(dto, workspaceId, imported);
  }

  private completeImportUrl(
    dto: ImportUrlDto,
    workspaceId: string,
    imported: Awaited<ReturnType<typeof importYouTubeCaptions>>,
  ): MediaDto {
    const id = randomUUID();
    const now = new Date().toISOString();
    const sourceId = `source-${id}`;
    const safeName = `${imported.videoId}.vtt`;
    const path = resolve(this.mediaDir, `${id}-${safeName}`);
    writeFileSync(path, imported.vtt, "utf8");

    const media: Media = {
      id,
      workspaceId,
      sourceId,
      originalName: `${imported.title}.vtt`,
      path,
      sha256: sha256CaptionVtt(imported.vtt),
      durationSeconds: imported.durationSeconds,
      contentType: "text/vtt",
      sizeBytes: Buffer.byteLength(imported.vtt, "utf8"),
      createdAt: now,
    };
    try {
      const source = {
        id: sourceId,
        workspaceId,
        name: imported.title,
        sourceType: "url" as const,
        mediaId: id,
        externalUri: dto.url.trim(),
        status: "ready" as const,
        createdAt: now,
        updatedAt: now,
      };
      const segments = parseVtt(imported.vtt, id);
      this.storage.store.addUrlImport(media, source, segments);
    } catch (error) {
      unlinkSync(path);
      throw error;
    }
    return toMediaDto(media);
  }

  private mapYouTubeError(error: unknown): HttpException {
    if (error instanceof YouTubeSourceError) {
      return new HttpException(
        {
          code: error.code,
          message: error.message,
          details: error.details,
        },
        error.status,
      );
    }
    return new HttpException(
      {
        code: "YOUTUBE_API_ERROR",
        message: "YouTube import failed",
      },
      502,
    );
  }
}
