export type ReadinessStatus = "success" | "pending" | "failed";

export interface ReadinessCheck {
  label: string;
  status: ReadinessStatus;
  detail: string;
}

export function SystemStatus({
  checks,
  onRetry,
}: {
  checks: ReadinessCheck[];
  onRetry: () => void;
}) {
  const failed = checks.some((check) => check.status === "failed");
  const pending = checks.some((check) => check.status === "pending");
  const summary = failed ? "Needs attention" : pending ? "Setting up" : "Ready";

  return (
    <details className="system-status">
      <summary role="status" aria-live="polite">
        <span>System check</span>
        <strong className={failed ? "is-failed" : pending ? "is-pending" : "is-success"}>
          {summary}
        </strong>
      </summary>
      <div className="system-status__list" role="status" aria-live="polite">
        {checks.map((check) => (
          <div className="system-status__row" key={check.label}>
            <span
              className={`system-status__indicator system-status__indicator--${check.status}`}
              aria-hidden="true"
            />
            <div>
              <strong>{check.label}</strong>
              <small>{check.detail}</small>
            </div>
            <span className="system-status__state">{check.status}</span>
          </div>
        ))}
      </div>
      {failed ? (
        <button type="button" className="secondary-button" onClick={onRetry}>
          Retry checks
        </button>
      ) : null}
    </details>
  );
}
