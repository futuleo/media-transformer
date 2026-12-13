import type { Job, Source } from "../../../shared/types/contracts";
import { EmptyState, LoadingState, Notice } from "../../../shared/ui/feedback";
import { jobSourceLabel } from "../../../entities/job/model/job";
import { JobCard } from "../../../entities/job/ui/JobCard";

export function JobList({
  jobs,
  totalJobs,
  sources,
  state,
  error,
  selectedJobId,
  onRetry,
  onSelect,
}: {
  jobs: Job[];
  totalJobs: number;
  sources: Source[];
  state: "loading" | "ready" | "error";
  error: string | null;
  selectedJobId: string | null;
  onRetry: () => void;
  onSelect: (job: Job) => void;
}) {
  const sourceName = (job: Job) => jobSourceLabel(job, sources);

  return (
    <section className="panel" aria-labelledby="outcomes-title" aria-busy={state === "loading"}>
      <div className="panel__head">
        <h2 id="outcomes-title">
          Outcomes <span className="count">{state === "loading" ? "" : jobs.length}</span>
        </h2>
      </div>

      {state === "loading" ? <LoadingState label="Loading outcomes…" /> : null}
      {state === "error" ? (
        <Notice
          tone="error"
          title={totalJobs ? "Outcome updates paused" : "Outcomes could not be loaded"}
          actionLabel="Retry"
          onAction={onRetry}
        >
          {error}
        </Notice>
      ) : null}
      {state !== "loading" && jobs.length === 0 && !(state === "error" && totalJobs === 0) ? (
        <EmptyState title="No outcomes yet">
          Use New outcome to pick one or more sources, a goal, and an output format.
        </EmptyState>
      ) : null}

      {jobs.length > 0 ? (
        <ul className="job-list">
          {jobs.map((job) => (
            <li key={job.id}>
              <JobCard
                job={job}
                sourceName={sourceName(job)}
                selected={job.id === selectedJobId}
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
