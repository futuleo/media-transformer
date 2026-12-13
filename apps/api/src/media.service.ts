import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Media } from "@media-transformer/core";
import { StorageService } from "./storage.service.js";
import { MediaDto, toMediaDto } from "./dto.js";

@Injectable()
export class MediaService {
  private readonly mediaDir: string;

  constructor(private readonly storage: StorageService) {
    const dataDir = resolve(process.env.MEDIA_TRANSFORMER_DATA_DIR ?? "data");
    this.mediaDir = resolve(dataDir, "media");
    mkdirSync(this.mediaDir, { recursive: true });
  }

  list(): MediaDto[] {
    return this.storage.store.listMedia().map(toMediaDto);
  }

  get(id: string): Media | undefined {
    return this.storage.store.getMedia(id);
  }

  requireFile(id: string): string {
    const media = this.get(id);
    if (!media) throw new NotFoundException("Media not found");
    return media.path;
  }

  upload(file: Express.Multer.File | undefined): MediaDto {
    if (!file) throw new BadRequestException("File is required");
    const id = randomUUID();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = resolve(this.mediaDir, `${id}-${safeName}`);
    writeFileSync(path, file.buffer);

    const media: Media = {
      id,
      originalName: file.originalname,
      path,
      sha256: createHash("sha256").update(file.buffer).digest("hex"),
      contentType: file.mimetype,
      createdAt: new Date().toISOString(),
    };
    try {
      this.storage.store.addMedia(media);
      const workspace = this.storage.store.ensureDefaultWorkspace();
      this.storage.store.addSource({
        id: `source-${media.id}`,
        workspaceId: workspace.id,
        mediaId: media.id,
        name: media.originalName,
        kind: "media",
        tags: [],
        createdAt: media.createdAt,
        updatedAt: media.createdAt,
      });
    } catch (error) {
      unlinkSync(path);
      throw error;
    }
    return toMediaDto(media);
  }
}
