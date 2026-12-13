import type { Job, Source } from "../../../shared/types/contracts";
import { EmptyState, LoadingState, Notice } from "../../../shared/ui/feedback";
import { jobSourceId } from "../../../entities/job/model/job";
import { JobCard } from "../../../entities/job/ui/JobCard";

export function JobList({
  jobs,
  totalJobs,
  sources,
  state,
  error,
  selectedJobId,
  filterName,
  canCreate,
  onRetry,
  onSelect,
  onNew,
  onClearFilter,
}: {
  jobs: Job[];
  totalJobs: number;
  sources: Source[];
  state: "loading" | "ready" | "error";
  error: string | null;
  selectedJobId: string | null;
  filterName: string | null;
  canCreate: boolean;
  onRetry: () => void;
  onSelect: (job: Job) => void;
  onNew: () => void;
  onClearFilter: () => void;
}) {
  const sourceName = (job: Job) =>
    sources.find((source) => source.id === jobSourceId(job, sources))?.name;

  return (
    <section className="panel" aria-labelledby="jobs-title" aria-busy={state === "loading"}>
      <div className="panel__head">
        <h2 id="jobs-title">
          Jobs <span className="count">{state === "loading" ? "" : jobs.length}</span>
        </h2>
        <button
          type="button"
          className="button button--primary button--small"
          onClick={onNew}
          disabled={!canCreate}
          aria-describedby={canCreate ? undefined : "new-job-hint"}
        >
          New job
        </button>
      </div>
      {!canCreate ? (
        <p className="hint" id="new-job-hint">
          Add a ready source to create a job.
        </p>
      ) : null}

      {filterName ? (
        <p className="filter-chip">
          <span>
            Source: <strong>{filterName}</strong>
          </span>
          <button type="button" className="link-button" onClick={onClearFilter}>
            Show all jobs
          </button>
        </p>
      ) : null}

      {state === "loading" ? <LoadingState label="Loading jobs…" /> : null}
      {state === "error" ? (
        <Notice
          tone="error"
          title={totalJobs ? "Job updates paused" : "Jobs could not be loaded"}
          actionLabel="Retry"
          onAction={onRetry}
        >
          {error}
        </Notice>
      ) : null}
      {state !== "loading" && jobs.length === 0 && !(state === "error" && totalJobs === 0) ? (
        <EmptyState title={filterName ? "No jobs for this source" : "No jobs yet"}>
          {canCreate
            ? "Use New job to choose a goal, output format, and provider."
            : "Add a source first, then create a job from it."}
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
