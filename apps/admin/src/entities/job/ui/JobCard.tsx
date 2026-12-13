import type { Job } from "../../../shared/types/contracts";

export function JobCard({
  job,
  active,
  onSelect,
}: {
  job: Job;
  active: boolean;
  onSelect: (job: Job) => void;
}) {
  const percent = Math.round(job.progress * 100);
  return (
    <button
      className={`job-card ${active ? "is-selected" : ""}`}
      type="button"
      onClick={() => onSelect(job)}
    >
      <span className="job-card__top">
        <strong>{job.outputFormat}</strong>
        <span className={`status status--${job.status}`}>{job.status}</span>
      </span>
      <span
        className="progress-track"
        role="progressbar"
        aria-label={`${job.outputFormat} job progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </span>
      <small>
        {percent}% · {job.provider}
      </small>
    </button>
  );
}
