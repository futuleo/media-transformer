import {
  Controller,
  Body,
  BadRequestException,
  Delete,
  Get,
  Query,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  StreamableFile,
  UseInterceptors,
  UploadedFiles,
} from "@nestjs/common";
import { createReadStream } from "node:fs";
import { FileInterceptor, FilesInterceptor } from "@nestjs/platform-express";
import type { MediaDto } from "./dto.js";
import { ImportUrlDto } from "./dto.js";
import { MediaDiskStorage, type UploadedMedia } from "./upload-gate.js";
import { MediaService } from "./media.service.js";

@Controller("media")
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get()
  list(@Query("workspaceId") workspaceId?: string): MediaDto[] {
    return this.mediaService.list(workspaceId);
  }

  @Get("limits")
  limits(@Query("workspaceId") workspaceId?: string) {
    return this.mediaService.limitsFor(workspaceId);
  }

  @Post()
  @UseInterceptors(FileInterceptor("file", { storage: new MediaDiskStorage() }))
  async upload(
    @UploadedFile() file: UploadedMedia,
    @Body() body?: { workspaceId?: string },
    @Query("workspaceId") queryWorkspaceId?: string,
  ): Promise<MediaDto> {
    return this.mediaService.upload(file, queryWorkspaceId ?? body?.workspaceId);
  }

  @Post("batch")
  @UseInterceptors(FilesInterceptor("files", 1000, { storage: new MediaDiskStorage() }))
  async uploadBatch(
    @UploadedFiles() files: UploadedMedia[],
    @Body() body?: { workspaceId?: string },
    @Query("workspaceId") queryWorkspaceId?: string,
  ): Promise<MediaDto[]> {
    return this.mediaService.uploadBatch(files, queryWorkspaceId ?? body?.workspaceId);
  }

  @Post("url")
  async importUrl(@Body() dto: ImportUrlDto): Promise<MediaDto> {
    return this.mediaService.importUrl(dto);
  }

  @Delete(":id")
  discard(@Param("id") id: string, @Query("workspaceId") workspaceId?: string): MediaDto {
    return this.mediaService.discard(id, workspaceId);
  }

  @Get(":id/file")
  file(@Param("id") id: string, @Query("workspaceId") workspaceId?: string): StreamableFile {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    const media = this.mediaService.get(id);
    if (!media) throw new NotFoundException("Media not found");
    if (workspaceId && media.workspaceId !== workspaceId) {
      throw new NotFoundException("Media not found");
    }
    this.mediaService.requireFile(id);
    return new StreamableFile(createReadStream(media.path), {
      type: media.contentType ?? "application/octet-stream",
      disposition: `inline; filename="${media.originalName.replace(/["\\]/g, "_")}"`,
    });
  }
}
