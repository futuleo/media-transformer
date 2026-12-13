import {
  Controller,
  Get,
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
import { MediaService } from "./media.service.js";

@Controller("media")
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get()
  list(): MediaDto[] {
    return this.mediaService.list();
  }

  @Post()
  @UseInterceptors(FileInterceptor("file", {
    limits: { fileSize: 500 * 1024 * 1024 },
  }))
  upload(@UploadedFile() file: Express.Multer.File): MediaDto {
    return this.mediaService.upload(file);
  }

  @Get(":id/file")
  file(@Param("id") id: string): StreamableFile {
    const media = this.mediaService.get(id);
    if (!media) throw new NotFoundException("Media not found");
    return new StreamableFile(createReadStream(media.path), {
      type: media.contentType ?? "application/octet-stream",
      disposition: `inline; filename="${media.originalName.replace(/["\\]/g, "_")}"`,
    });
  }
}
