import { BadRequestException, Controller, Get, Param, Query } from "@nestjs/common";
import type { SearchResultDto, SourceDto } from "./dto.js";
import { StorageService } from "./storage.service.js";
import { WorkspaceService } from "./workspace.service.js";
import { NotFoundException } from "@nestjs/common";

@Controller("sources")
export class SourceController {
  constructor(
    private readonly storage: StorageService,
    private readonly workspaces: WorkspaceService,
  ) {}

  @Get()
  list(@Query("workspaceId") workspaceId?: string): SourceDto[] {
    if (workspaceId) this.workspaces.get(workspaceId);
    return this.storage.store.listSources(workspaceId);
  }

  @Get("search")
  search(
    @Query("q") query: string,
    @Query("workspaceId") workspaceId?: string,
    @Query("sourceIds") sourceIds?: string,
  ): SearchResultDto[] {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    this.workspaces.get(workspaceId);
    const ids = sourceIds
      ?.split(",")
      .map((sourceId) => sourceId.trim())
      .filter(Boolean);
    return this.storage.store.search(query ?? "", workspaceId, ids);
  }

  @Get(":id")
  get(
    @Param("id") id: string,
    @Query("workspaceId") workspaceId?: string,
  ): SourceDto {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    const source = this.storage.store.getSource(id);
    if (!source) throw new NotFoundException("Source not found");
    if (workspaceId && source.workspaceId !== workspaceId) {
      throw new NotFoundException("Source not found");
    }
    return source;
  }
}
