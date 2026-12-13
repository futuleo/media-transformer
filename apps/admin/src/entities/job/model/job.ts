import type { Job, JobStatus, OutputFormat, Source } from "../../../shared/types/contracts";

export const OUTPUT_FORMATS: Array<{ value: OutputFormat; label: string; description: string }> = [
  { value: "summary", label: "Summary", description: "Key points with evidence" },
  { value: "presentation", label: "Presentation", description: "Slide-ready outline" },
  { value: "checklist", label: "Checklist", description: "Actionable steps" },
  { value: "training", label: "Training", description: "Learning material" },
  { value: "research", label: "Research", description: "Findings and open questions" },
];

export const STATUS_LABEL: Record<JobStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function formatLabel(format: OutputFormat): string {
  return OUTPUT_FORMATS.find((item) => item.value === format)?.label ?? format;
}

export function isActiveStatus(status: JobStatus): boolean {
  return status === "queued" || status === "running";
}

export function isRetryableStatus(status: JobStatus): boolean {
  return status === "failed" || status === "cancelled";
}

export function hasActiveJobs(jobs: Job[]): boolean {
  return jobs.some((job) => isActiveStatus(job.status));
}

/** Resolves the owning source for a job, falling back to the media link for older jobs. */
export function jobSourceId(job: Job, sources: Source[]): string | undefined {
  if (job.sourceId) return job.sourceId;
  return sources.find((source) => source.mediaId === job.mediaId)?.id;
}

/** All sources an outcome draws on, including those of multi-source outcomes. */
export function jobSourceIds(job: Job, sources: Source[]): string[] {
  if (job.sourceIds?.length) return job.sourceIds;
  const id = jobSourceId(job, sources);
  return id ? [id] : [];
}

export function countJobsBySource(jobs: Job[], sources: Source[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    for (const id of jobSourceIds(job, sources)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function jobsForSource(jobs: Job[], sources: Source[], sourceId: string | null): Job[] {
  const sorted = [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return sourceId ? sorted.filter((job) => jobSourceIds(job, sources).includes(sourceId)) : sorted;
}
