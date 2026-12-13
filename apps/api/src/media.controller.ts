import {
  Controller,
  Get,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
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
    return new StreamableFile(createReadStream(this.mediaService.requireFile(id)));
  }
}
