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

/** Resolves the primary source for a job, falling back to the media link for older jobs. */
export function jobSourceId(job: Job, sources: Source[]): string | undefined {
  if (job.sourceId) return job.sourceId;
  if (job.sourceIds?.length) return job.sourceIds[0];
  return sources.find((source) => source.mediaId === job.mediaId)?.id;
}

/** Every source feeding a job, falling back to the single-source and media links of older jobs. */
export function jobSourceIds(job: Job, sources: Source[]): string[] {
  if (job.sourceIds?.length) return [...new Set(job.sourceIds)];
  if (job.sourceId) return [job.sourceId];
  const legacy = sources.find((source) => source.mediaId === job.mediaId);
  return legacy ? [legacy.id] : [];
}

/** Compact label such as "Lecture" or "Lecture + 2 more"; undefined when no source is known. */
export function jobSourceLabel(job: Job, sources: Source[]): string | undefined {
  const names = jobSourceIds(job, sources)
    .map((id) => sources.find((source) => source.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return undefined;
  return names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1} more`;
}

/** Number of outcomes that use each source; shown read-only in the source library. */
export function countJobsBySource(jobs: Job[], sources: Source[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    for (const id of jobSourceIds(job, sources)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function sortJobsNewestFirst(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function jobsForSource(jobs: Job[], sources: Source[], sourceId: string | null): Job[] {
  const sorted = [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return sourceId ? sorted.filter((job) => jobSourceIds(job, sources).includes(sourceId)) : sorted;
}
