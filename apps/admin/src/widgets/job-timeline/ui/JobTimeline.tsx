import type { Job } from "../../../shared/types/contracts";
import { JobCard } from "../../../entities/job/ui/JobCard";

export function JobTimeline({
  jobs,
  activeId,
  loading,
  error,
  onSelect,
  onRetry,
}: {
  jobs: Job[];
  activeId: string | null;
  loading: boolean;
  error: string | null;
  onSelect: (job: Job) => void;
  onRetry: () => void;
}) {
  return (
    <section className="jobs-section">
      <div className="section-title">
        <h2>Processing jobs</h2>
        <span>{jobs.length}</span>
      </div>
      {loading ? (
        <p className="empty-state" role="status">
          Loading jobs…
        </p>
      ) : null}
      {error ? (
        <div className="error-state" role="alert">
          <span>{error}</span>
          <button type="button" className="secondary-button" onClick={onRetry}>
            Retry loading
          </button>
        </div>
      ) : null}
      {!loading && !error && jobs.length === 0 ? (
        <p className="empty-state">No jobs yet. Configure a goal to begin.</p>
      ) : null}
      <div className="job-list">
        {jobs.map((job) => (
          <JobCard key={job.id} job={job} active={job.id === activeId} onSelect={onSelect} />
        ))}
      </div>
    </section>
  );
}
