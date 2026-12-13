import { Module } from "@nestjs/common";
import { MediaController } from "./media.controller.js";
import { JobController } from "./job.controller.js";
import { ProviderController } from "./provider.controller.js";
import { ArtifactController } from "./artifact.controller.js";
import { HealthController } from "./health.controller.js";
import { StorageService } from "./storage.service.js";
import { MediaService } from "./media.service.js";
import { ProviderService } from "./provider.service.js";
import { JobService } from "./job.service.js";
import { InMemoryJobQueue } from "./job.queue.js";
import { StructuredErrorsFilter } from "./structured-errors.filter.js";
import { WorkspaceController } from "./workspace.controller.js";
import { WorkspaceService } from "./workspace.service.js";
import { SourceController } from "./source.controller.js";

@Module({
  controllers: [
    HealthController,
    MediaController,
    JobController,
    ProviderController,
    ArtifactController,
    WorkspaceController,
    SourceController,
  ],
  providers: [
    StorageService,
    MediaService,
    ProviderService,
    JobService,
    InMemoryJobQueue,
    StructuredErrorsFilter,
    WorkspaceService,
  ],
})
export class AppModule {}
