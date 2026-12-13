import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Sse,
  MessageEvent,
} from "@nestjs/common";
import { map, takeWhile, timer } from "rxjs";
import type {
  JobDetailDto,
  JobProgressDto,
} from "./dto.js";
import { CancelJobDto, CreateJobDto } from "./dto.js";
import { JobService } from "./job.service.js";

@Controller("jobs")
export class JobController {
  constructor(private readonly jobs: JobService) {}

  @Post()
  create(@Body() dto: CreateJobDto) {
    return this.jobs.create(dto);
  }

  @Get()
  list() {
    return this.jobs.list();
  }

  @Get(":id")
  get(@Param("id") id: string): JobDetailDto {
    return this.jobs.get(id);
  }

  @Get(":id/progress")
  progress(@Param("id") id: string): JobProgressDto {
    return this.jobs.progress(id);
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(@Param("id") id: string, @Body() dto: CancelJobDto = {}) {
    return this.jobs.cancel(id, dto.reason);
  }

  @Post(":id/retry")
  retry(@Param("id") id: string) {
    return this.jobs.retry(id);
  }

  @Get(":id/artifact")
  artifact(@Param("id") id: string) {
    return this.jobs.artifact(id);
  }

  @Sse(":id/events")
  events(@Param("id") id: string) {
    return timer(0, 500).pipe(
      map(() => {
        const detail = this.jobs.progress(id);
        return {
          id: detail.id,
          type: "progress",
          data: JSON.stringify(detail),
        } satisfies MessageEvent;
      }),
      takeWhile((event) => {
        const detail = JSON.parse(event.data as string) as JobProgressDto;
        return detail.status !== "completed" &&
          detail.status !== "failed" &&
          detail.status !== "cancelled";
      }, true),
    );
  }
}
