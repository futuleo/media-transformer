import type { Source } from "../../../shared/types/contracts";
import { EmptyState, LoadingState, Notice } from "../../../shared/ui/feedback";
import {
  SOURCE_STATE_LABEL,
  isProcessable,
  sourceState,
  processableReason,
  sourceTypeLabel,
} from "../../../entities/source/model/source";
import { SourceStatusBadge } from "../../../entities/source/ui/SourceStatusBadge";

/** The one place sources are listed and managed. Outcomes are created from sources elsewhere. */
export function SourceLibrary({
  sources,
  state,
  error,
  outcomeCounts,
  highlightedId,
  onRetry,
  onAdd,
  onCreateOutcome,
  onViewOutcomes,
  onRename,
  onRemove,
}: {
  sources: Source[];
  state: "loading" | "ready" | "error";
  error: string | null;
  outcomeCounts: ReadonlyMap<string, number>;
  highlightedId: string | null;
  onRetry: () => void;
  onAdd: () => void;
  onCreateOutcome: (source: Source) => void;
  onViewOutcomes: (source: Source) => void;
  onRename: (source: Source) => void;
  onRemove: (source: Source) => void;
}) {
  return (
    <section className="panel" aria-labelledby="sources-title" aria-busy={state === "loading"}>
      <div className="panel__head">
        <h2 id="sources-title">
          Library <span className="count">{state === "ready" ? sources.length : ""}</span>
        </h2>
        <button type="button" className="button button--primary button--small" onClick={onAdd}>
          Add source
        </button>
      </div>

      {state === "loading" ? <LoadingState label="Loading sources…" /> : null}
      {state === "error" ? (
        <Notice
          tone="error"
          title="Sources could not be loaded"
          actionLabel="Retry"
          onAction={onRetry}
        >
          {error}
        </Notice>
      ) : null}
      {state === "ready" && sources.length === 0 ? (
        <EmptyState
          title="No sources yet"
          action={
            <button type="button" className="button button--secondary" onClick={onAdd}>
              Add a file, YouTube URL, text, or PDF
            </button>
          }
        >
          Start here: every outcome, transcript, and search result is built from a source.
        </EmptyState>
      ) : null}

      {sources.length > 0 ? (
        <ul className="source-list">
          {sources.map((source) => {
            const highlighted = source.id === highlightedId;
            const stateValue = sourceState(source);
            const reason = processableReason(source);
            const outcomes = outcomeCounts.get(source.id) ?? 0;
            return (
              <li
                key={source.id}
                className={`source source--row ${highlighted ? "is-selected" : ""}`}
                aria-current={highlighted ? "true" : undefined}
              >
                <div className="source__main">
                  <strong>{source.name}</strong>
                  <span className="source__meta">
                    {sourceTypeLabel(source)}
                    <SourceStatusBadge status={source.status} />
                    {stateValue ? (
                      <span className={`source-state source-state--${stateValue}`}>
                        {SOURCE_STATE_LABEL[stateValue]}
                      </span>
                    ) : null}
                  </span>
                  {!isProcessable(source) && reason ? (
                    <small className="source__reason">{reason}</small>
                  ) : null}
                </div>
                <div className="source__actions">
                  {isProcessable(source) ? (
                    <button
                      type="button"
                      className="button button--primary button--small"
                      aria-label={`Create outcome from ${source.name}`}
                      onClick={() => onCreateOutcome(source)}
                    >
                      Create outcome
                    </button>
                  ) : null}
                  {outcomes > 0 ? (
                    <button
                      type="button"
                      className="button button--secondary button--small"
                      aria-label={`View ${outcomes} ${outcomes === 1 ? "outcome" : "outcomes"} from ${source.name}`}
                      onClick={() => onViewOutcomes(source)}
                    >
                      {outcomes} {outcomes === 1 ? "outcome" : "outcomes"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="button button--secondary button--small"
                    aria-label={`Rename ${source.name}`}
                    onClick={() => onRename(source)}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="button button--secondary button--small"
                    aria-label={`Remove ${source.name}`}
                    onClick={() => onRemove(source)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
