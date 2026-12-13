import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import type { SearchResultDto, SourceDto, WorkspaceDto } from "./dto.js";
import { CreateSourceDto, CreateWorkspaceDto } from "./dto.js";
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

  @Get(":id/search")
  search(
    @Param("id") id: string,
    @Query("q") query: string,
  ): SearchResultDto[] {
    return this.workspaces.search(id, query);
  }

  @Post(":id/sources")
  createSource(
    @Param("id") id: string,
    @Body() dto: CreateSourceDto,
  ): SourceDto {
    return this.workspaces.createSource(id, dto);
  }

  @Get(":id/sources")
  listSources(@Param("id") id: string): SourceDto[] {
    return this.workspaces.listSources(id);
  }
}
