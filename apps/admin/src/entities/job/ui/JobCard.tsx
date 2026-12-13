import type { Job } from "../../../shared/types/contracts";
import { formatDateTime } from "../../../shared/lib/format";
import { ProgressBar } from "../../../shared/ui/feedback";
import { formatLabel, isActiveStatus } from "../model/job";
import { JobStatusBadge } from "./JobStatusBadge";

export function JobCard({
  job,
  sourceName,
  selected,
  onSelect,
}: {
  job: Job;
  sourceName?: string;
  selected: boolean;
  onSelect: (job: Job) => void;
}) {
  const active = isActiveStatus(job.status);
  return (
    <button
      className={`job-card ${selected ? "is-selected" : ""}`}
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(job)}
    >
      <span className="job-card__top">
        <strong>{formatLabel(job.outputFormat)}</strong>
        <JobStatusBadge status={job.status} />
      </span>
      <span className="job-card__source">{sourceName ?? "Unknown source"}</span>
      {active ? (
        <ProgressBar
          value={job.progress}
          label={`${formatLabel(job.outputFormat)} outcome progress`}
        />
      ) : null}
      <small>
        {active ? `${Math.round(job.progress * 100)}% · ` : ""}
        {job.provider} · {formatDateTime(job.createdAt)}
      </small>
    </button>
  );
}
