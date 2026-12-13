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

export function SourcePanel({
  sources,
  state,
  error,
  selectedId,
  onRetry,
  onSelect,
  onAdd,
  onProcess,
}: {
  sources: Source[];
  state: "loading" | "ready" | "error";
  error: string | null;
  selectedId: string | null;
  onRetry: () => void;
  onSelect: (sourceId: string | null) => void;
  onAdd: () => void;
  onProcess: (source: Source) => void;
}) {
  return (
    <section className="panel" aria-labelledby="sources-title" aria-busy={state === "loading"}>
      <div className="panel__head">
        <h2 id="sources-title">
          Sources <span className="count">{state === "ready" ? sources.length : ""}</span>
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
              Add a file or YouTube URL
            </button>
          }
        >
          Start here: every job, transcript, and search result belongs to a source.
        </EmptyState>
      ) : null}

      {sources.length > 0 ? (
        <>
          <p className="hint">
            Select a source to show only its jobs. Select it again to show all.
          </p>
          <ul className="source-list">
            {sources.map((source) => {
              const selected = source.id === selectedId;
              const state = sourceState(source);
              const reason = processableReason(source);
              return (
                <li key={source.id} className={`source ${selected ? "is-selected" : ""}`}>
                  <button
                    type="button"
                    className="source__main"
                    aria-pressed={selected}
                    onClick={() => onSelect(selected ? null : source.id)}
                  >
                    <strong>{source.name}</strong>
                    <span className="source__meta">
                      {sourceTypeLabel(source)}
                      <SourceStatusBadge status={source.status} />
                      {state ? (
                        <span className={`source-state source-state--${state}`}>
                          {SOURCE_STATE_LABEL[state]}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {isProcessable(source) ? (
                    <button
                      type="button"
                      className="button button--secondary button--small"
                      aria-label={`New job from ${source.name}`}
                      onClick={() => onProcess(source)}
                    >
                      New job
                    </button>
                  ) : reason ? (
                    <small className="source__reason">{reason}</small>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}
