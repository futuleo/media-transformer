import { Controller, Get, Param } from "@nestjs/common";
import type { ArtifactDto } from "./dto.js";
import { JobService } from "./job.service.js";

@Controller("artifacts")
export class ArtifactController {
  constructor(private readonly jobs: JobService) {}

  @Get(":jobId")
  get(@Param("jobId") jobId: string): ArtifactDto {
    return this.jobs.artifact(jobId);
  }
}
