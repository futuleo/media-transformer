import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { SearchResultDto, SourceDto, WorkspaceDto } from "./dto.js";
import {
  CreateSourceDto,
  CreateTextSourceDto,
  CreateWorkspaceDto,
  UpdateSourceDto,
  UpdateWorkspaceDto,
} from "./dto.js";
import { WorkspaceService } from "./workspace.service.js";

@Controller("workspaces")
export class WorkspaceController {
  constructor(private readonly workspaces: WorkspaceService) {}

  @Post()
  create(@Body() dto: CreateWorkspaceDto): WorkspaceDto {
    return this.workspaces.create(dto);
  }

  @Get()
  list(): WorkspaceDto[] {
    return this.workspaces.list();
  }

  @Get(":id")
  get(@Param("id") id: string): WorkspaceDto {
    return this.workspaces.get(id);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateWorkspaceDto): WorkspaceDto {
    return this.workspaces.update(id, dto);
  }

  @Delete(":id")
  delete(@Param("id") id: string): { deleted: true } {
    this.workspaces.delete(id);
    return { deleted: true };
  }

  @Get(":id/search")
  search(
    @Param("id") id: string,
    @Query("q") query: string,
    @Query("sourceIds") sourceIds?: string,
  ): SearchResultDto[] {
    const ids = sourceIds
      ?.split(",")
      .map((sourceId) => sourceId.trim())
      .filter(Boolean);
    return this.workspaces.searchSources(id, query, ids);
  }

  @Post(":id/sources/text")
  createTextSource(@Param("id") id: string, @Body() dto: CreateTextSourceDto): SourceDto {
    return this.workspaces.createTextSource(id, dto);
  }

  @Post(":id/sources/pdf")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: 50 * 1024 * 1024 },
    }),
  )
  async createPdfSource(
    @Param("id") id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { rightsConfirmed?: string | boolean },
  ): Promise<SourceDto> {
    const confirmed = body.rightsConfirmed === true || body.rightsConfirmed === "true";
    return this.workspaces.createPdfSource(id, file, confirmed);
  }

  @Get(":id/indexing-status")
  indexingStatus(@Param("id") id: string) {
    return this.workspaces.getIndexingStatus(id);
  }

  @Get(":id/sources/:sourceId/status")
  sourceStatus(@Param("id") id: string, @Param("sourceId") sourceId: string): SourceDto {
    return this.workspaces.getSourceStatus(id, sourceId);
  }

  @Get(":id/rag/preview")
  ragPreview(
    @Param("id") id: string,
    @Query("q") query: string,
    @Query("sourceIds") sourceIds?: string,
  ): SearchResultDto[] {
    if (!query?.trim()) throw new BadRequestException("q is required");
    const ids = sourceIds
      ?.split(",")
      .map((sourceId) => sourceId.trim())
      .filter(Boolean);
    return this.workspaces.searchSources(id, query, ids);
  }

  @Post(":id/sources")
  createSource(@Param("id") id: string, @Body() dto: CreateSourceDto): SourceDto {
    return this.workspaces.createSource(id, dto);
  }

  @Get(":id/sources")
  listSources(@Param("id") id: string): SourceDto[] {
    return this.workspaces.listSources(id);
  }

  @Patch(":id/sources/:sourceId")
  updateSource(
    @Param("id") id: string,
    @Param("sourceId") sourceId: string,
    @Body() dto: UpdateSourceDto,
  ): SourceDto {
    return this.workspaces.updateSource(id, sourceId, dto);
  }

  @Delete(":id/sources/:sourceId")
  deleteSource(@Param("id") id: string, @Param("sourceId") sourceId: string): { deleted: true } {
    this.workspaces.deleteSource(id, sourceId);
    return { deleted: true };
  }
}
