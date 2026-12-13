import { BadRequestException, Controller, Get, Param, Query } from "@nestjs/common";
import type { ArtifactDto } from "./dto.js";
import { JobService } from "./job.service.js";

@Controller("artifacts")
export class ArtifactController {
  constructor(private readonly jobs: JobService) {}

  @Get(":jobId")
  get(
    @Param("jobId") jobId: string,
    @Query("workspaceId") workspaceId?: string,
  ): ArtifactDto {
    if (!workspaceId) throw new BadRequestException("workspaceId is required");
    return this.jobs.artifact(jobId, workspaceId);
  }
}
