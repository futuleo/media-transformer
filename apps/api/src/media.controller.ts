import {
  Controller,
  Body,
  BadRequestException,
  Get,
  Query,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  StreamableFile,
  UseInterceptors,
} from "@nestjs/common";
import { createReadStream } from "node:fs";
import { FileInterceptor } from "@nestjs/platform-express";
import type { MediaDto } from "./dto.js";
import { ImportUrlDto } from "./dto.js";
import { MediaService } from "./media.service.js";

@Controller("media")
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get()
  list(@Query("workspaceId") workspaceId?: string): MediaDto[] {
    return this.mediaService.list(workspaceId);
  }

  @Post()
  @UseInterceptors(FileInterceptor("file", {
    limits: { fileSize: 500 * 1024 * 1024 },
  }))
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() body?: { workspaceId?: string },
  ): Promise<MediaDto> {
    return this.mediaService.upload(file, body?.workspaceId);
  }

  @Post("url")
  async importUrl(@Body() dto: ImportUrlDto): Promise<MediaDto> {
    return this.mediaService.importUrl(dto);
  }

  @Get(":id/file")
  file(
    @Param("id") id: string,
    @Query("workspaceId") workspaceId?: string,
  ): StreamableFile {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    const media = this.mediaService.get(id);
    if (!media) throw new NotFoundException("Media not found");
    if (workspaceId && media.workspaceId !== workspaceId) {
      throw new NotFoundException("Media not found");
    }
    return new StreamableFile(createReadStream(media.path), {
      type: media.contentType ?? "application/octet-stream",
      disposition: `inline; filename="${media.originalName.replace(/["\\]/g, "_")}"`,
    });
  }
}
