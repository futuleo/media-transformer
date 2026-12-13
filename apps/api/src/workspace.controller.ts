import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import type { SearchResult, Source, Workspace } from "@media-transformer/core";
import { CreateSourceDto, CreateWorkspaceDto } from "./dto.js";
import { WorkspaceService } from "./workspace.service.js";

@Controller("workspaces")
export class WorkspaceController {
  constructor(private readonly workspaces: WorkspaceService) {}

  @Get()
  list(): Workspace[] {
    return this.workspaces.list();
  }

  @Post()
  create(@Body() dto: CreateWorkspaceDto): Workspace {
    return this.workspaces.create(dto);
  }

  @Get(":id/sources")
  listSources(@Param("id") id: string): Source[] {
    return this.workspaces.listSources(id);
  }

  @Post(":id/sources")
  createSource(
    @Param("id") id: string,
    @Body() dto: CreateSourceDto,
  ): Source {
    return this.workspaces.createSource(id, dto);
  }
}

@Controller()
export class SearchController {
  constructor(private readonly workspaces: WorkspaceService) {}

  @Get("sources")
  listSources(@Query("workspaceId") workspaceId?: string): Source[] {
    return this.workspaces.listSources(workspaceId);
  }

  @Get("search")
  search(
    @Query("q") q = "",
    @Query("workspaceId") workspaceId?: string,
  ): SearchResult[] {
    return this.workspaces.search(q, workspaceId);
  }
}
