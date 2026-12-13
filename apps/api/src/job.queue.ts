import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";

export interface JobQueue {
  setHandler(handler: (jobId: string) => Promise<void>): void;
  enqueue(jobId: string): void;
}

@Injectable()
export class InMemoryJobQueue implements JobQueue, OnModuleDestroy {
  private readonly logger = new Logger(InMemoryJobQueue.name);
  private handler: ((jobId: string) => Promise<void>) | undefined;
  private readonly pending = new Set<NodeJS.Immediate>();

  setHandler(handler: (jobId: string) => Promise<void>): void {
    this.handler = handler;
  }

  enqueue(jobId: string): void {
    const immediate = setImmediate(() => {
      this.pending.delete(immediate);
      if (!this.handler) return;
      void this.handler(jobId).catch((error: unknown) => {
        this.logger.error(
          `Job ${jobId} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    });
    this.pending.add(immediate);
  }

  onModuleDestroy(): void {
    for (const immediate of this.pending) clearImmediate(immediate);
    this.pending.clear();
  }
}
