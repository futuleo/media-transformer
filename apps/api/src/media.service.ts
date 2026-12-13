import { BadRequestException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertUploadWithinLimits,
  BYTES_PER_GB,
  resolveMediaLimits,
  UploadLimitError,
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
import { ImportUrlDto, MediaDto, toMediaDto } from "./dto.js";

@Injectable()
export class MediaService {
  private readonly mediaDir: string;
  readonly limits: MediaLimitsConfig = resolveMediaLimits();

  constructor(private readonly storage: StorageService) {
    const dataDir = resolve(process.env.MEDIA_TRANSFORMER_DATA_DIR ?? "data");
    this.mediaDir = resolve(dataDir, "media");
    mkdirSync(this.mediaDir, { recursive: true });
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

  /** Rejects before any file is written when pending + incoming bytes exceed limits. */
  checkLimits(files: Express.Multer.File[], workspaceId: string): void {
    try {
      assertUploadWithinLimits(
        files.map((file) => file.size ?? file.buffer.length),
        this.storage.store.pendingMediaBytes(workspaceId),
        this.limits,
      );
    } catch (error) {
      if (error instanceof UploadLimitError) {
        throw new HttpException(
          { code: error.code, message: error.message, details: error.details },
          413,
        );
      }
      throw error;
    }
  }

  async uploadBatch(
    files: Express.Multer.File[] | undefined,
    workspaceId?: string,
  ): Promise<MediaDto[]> {
    if (!files?.length) throw new BadRequestException("Files are required");
    const resolved = workspaceId ?? this.storage.store.ensureDefaultWorkspace().id;
    if (!this.storage.store.getWorkspace(resolved)) {
      throw new NotFoundException("Workspace not found");
    }
    this.checkLimits(files, resolved);
    const results: MediaDto[] = [];
    for (const file of files) results.push(await this.upload(file, resolved, true));
    return results;
  }

  async upload(
    file: Express.Multer.File | undefined,
    workspaceId?: string,
    limitsChecked = false,
  ): Promise<MediaDto> {
    if (!file) throw new BadRequestException("File is required");
    const resolvedWorkspaceId = workspaceId ?? this.storage.store.ensureDefaultWorkspace().id;
    if (!this.storage.store.getWorkspace(resolvedWorkspaceId)) {
      throw new NotFoundException("Workspace not found");
    }
    if (!limitsChecked) this.checkLimits([file], resolvedWorkspaceId);
    const id = randomUUID();
    const sourceId = `source-${id}`;
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = resolve(this.mediaDir, `${id}-${safeName}`);
    writeFileSync(path, file.buffer);

    const extension = file.originalname.toLowerCase().match(/\.[^.]+$/)?.[0];
    const isDocument =
      extension === ".txt" ||
      extension === ".md" ||
      extension === ".csv" ||
      extension === ".json" ||
      extension === ".pdf";

    const media: Media = {
      id,
      workspaceId: resolvedWorkspaceId,
      sourceId,
      originalName: file.originalname,
      path,
      sha256: createHash("sha256").update(file.buffer).digest("hex"),
      contentType: file.mimetype,
      sizeBytes: file.size ?? file.buffer.length,
      createdAt: new Date().toISOString(),
    };
    try {
      if (!isDocument) {
        this.storage.store.addMedia(media);
        this.storage.store.createSource({
          id: sourceId,
          workspaceId: resolvedWorkspaceId,
          name: media.originalName,
          sourceType: "media",
          mediaId: media.id,
          status: "ready",
          createdAt: media.createdAt,
          updatedAt: media.createdAt,
        });
        return toMediaDto(media);
      }

      const extractor = createSourceExtractor(path);
      const extraction = await extractor.extract(path, sourceId, resolvedWorkspaceId);
      const source: Source = {
        id: sourceId,
        workspaceId: resolvedWorkspaceId,
        name: media.originalName,
        sourceType: "text",
        mediaId: media.id,
        kind: "document",
        status: "ready",
        createdAt: media.createdAt,
        updatedAt: media.createdAt,
      };
      this.storage.store.addDocumentImport(media, source, extraction);
      return toMediaDto(media);
    } catch (error) {
      unlinkSync(path);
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
