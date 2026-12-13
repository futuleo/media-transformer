import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Sse,
  MessageEvent,
  Query,
} from "@nestjs/common";
import { map, takeWhile, timer } from "rxjs";
import type { JobDetailDto, JobProgressDto } from "./dto.js";
import { CancelJobDto, CreateJobDto, RetryJobDto } from "./dto.js";
import { JobService } from "./job.service.js";

@Controller("jobs")
export class JobController {
  constructor(private readonly jobs: JobService) {}

  @Post()
  create(@Body() dto: CreateJobDto) {
    return this.jobs.create(dto);
  }

  @Get()
  list(@Query("workspaceId") workspaceId?: string) {
    return this.jobs.list(workspaceId);
  }

  @Get(":id")
  get(@Param("id") id: string, @Query("workspaceId") workspaceId?: string): JobDetailDto {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    return this.jobs.get(id, workspaceId);
  }

  @Get(":id/progress")
  progress(@Param("id") id: string, @Query("workspaceId") workspaceId?: string): JobProgressDto {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    return this.jobs.progress(id, workspaceId);
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param("id") id: string,
    @Body() dto: CancelJobDto = {},
    @Query("workspaceId") workspaceId?: string,
  ) {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    return this.jobs.cancel(id, dto.reason, workspaceId);
  }

  @Post(":id/retry")
  retry(
    @Param("id") id: string,
    @Body() dto: RetryJobDto = {},
    @Query("workspaceId") workspaceId?: string,
  ) {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    return this.jobs.retry(id, workspaceId, dto.externalTrafficAcknowledged);
  }

  @Delete(":id")
  delete(@Param("id") id: string, @Query("workspaceId") workspaceId?: string): { deleted: true } {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    this.jobs.delete(id, workspaceId);
    return { deleted: true };
  }

  @Get(":id/artifact")
  artifact(@Param("id") id: string, @Query("workspaceId") workspaceId?: string) {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    return this.jobs.artifact(id, workspaceId);
  }

  @Sse(":id/events")
  events(@Param("id") id: string, @Query("workspaceId") workspaceId?: string) {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    return timer(0, 500).pipe(
      map(() => {
        const detail = this.jobs.progress(id, workspaceId);
        return {
          id: detail.id,
          type: "progress",
          data: JSON.stringify(detail),
        } satisfies MessageEvent;
      }),
      takeWhile((event) => {
        const detail = JSON.parse(event.data as string) as JobProgressDto;
        return (
          detail.status !== "completed" &&
          detail.status !== "failed" &&
          detail.status !== "cancelled"
        );
      }, true),
    );
  }
}
