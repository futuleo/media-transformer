import { useEffect, useRef, useState } from "react";
import type { IndexingStatus, SearchResult, Source } from "../../../shared/types/contracts";
import { formatSeconds } from "../../../shared/lib/format";
import { EmptyState, LoadingState, Notice } from "../../../shared/ui/feedback";
import { RESULT_TYPE_LABEL, resolveSearchTarget, type SearchTarget } from "../model/target";
import type { SearchOptions, SearchState } from "../model/useWorkspaceSearch";

export function WorkspaceSearch({
  workspaceName,
  sources,
  state,
  options,
  indexing,
  focusToken,
  onOptionsChange,
  onSearch,
  onClear,
  onOpen,
}: {
  workspaceName: string;
  sources: Source[];
  state: SearchState;
  options: SearchOptions;
  indexing: IndexingStatus | null;
  focusToken: number;
  onOptionsChange: (options: SearchOptions) => void;
  onSearch: (query: string) => void;
  onClear: () => void;
  onOpen: (target: Exclude<SearchTarget, null>) => void;
}) {
  const [value, setValue] = useState(state.status === "idle" ? "" : state.query);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusToken > 0) inputRef.current?.focus();
  }, [focusToken]);

  const sourceName = (result: SearchResult) =>
    sources.find(
      (source) =>
        source.id === result.sourceId || (result.mediaId && source.mediaId === result.mediaId),
    )?.name;

  return (
    <section className="search" aria-labelledby="search-title">
      <h2 id="search-title" className="sr-only">
        Search {workspaceName}
      </h2>
      <form
        role="search"
        className="search__form"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch(value);
        }}
      >
        <div className="field search__field">
          <label htmlFor="workspace-search">
            Search transcripts, documents, and generated output
          </label>
          <input
            id="workspace-search"
            ref={inputRef}
            type="search"
            value={value}
            placeholder="Search this workspace"
            aria-describedby="search-hint"
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
        <button
          type="submit"
          className="button button--primary"
          disabled={!value.trim() || state.status === "loading"}
        >
          Search
        </button>
        {state.status !== "idle" ? (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => {
              setValue("");
              onClear();
              inputRef.current?.focus();
            }}
          >
            Clear
          </button>
        ) : null}
      </form>
      <p className="hint" id="search-hint">
        Results open the matching outcome at the cited timestamp. Press / anywhere to jump here.
      </p>

      <div className="search__options">
        <label className="check">
          <input
            type="checkbox"
            checked={options.rag}
            onChange={(event) => onOptionsChange({ ...options, rag: event.target.checked })}
          />
          <span>RAG context preview</span>
        </label>
        {indexing ? (
          <p className="hint" role="status">
            {indexing.documentChunkCount} document chunks · {indexing.processingSourceCount}{" "}
            processing
          </p>
        ) : null}
        {options.rag ? (
          <>
            <p className="hint">
              Context mode: <strong>Retrieved chunks</strong>. Completed outputs may use section
              summaries or a final overview.
            </p>
            {sources.length > 0 ? (
              <fieldset className="scope">
                <legend>RAG source scope</legend>
                <p className="hint">No selection searches every source.</p>
                {sources.map((source) => (
                  <label key={source.id} className="check">
                    <input
                      type="checkbox"
                      checked={options.sourceIds.includes(source.id)}
                      onChange={(event) =>
                        onOptionsChange({
                          ...options,
                          sourceIds: event.target.checked
                            ? [...options.sourceIds, source.id]
                            : options.sourceIds.filter((id) => id !== source.id),
                        })
                      }
                    />
                    <span>{source.name}</span>
                  </label>
                ))}
              </fieldset>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="search__results" aria-busy={state.status === "loading"}>
        {state.status === "idle" ? (
          <EmptyState title="Search this workspace">
            Find a phrase across every transcript, imported document, and generated output.
          </EmptyState>
        ) : null}
        {state.status === "loading" ? (
          <LoadingState label={`Searching for “${state.query}”…`} />
        ) : null}
        {state.status === "error" ? (
          <Notice
            tone="error"
            title="Search failed"
            actionLabel="Retry"
            onAction={() => onSearch(state.query)}
          >
            {state.message}
          </Notice>
        ) : null}
        {state.status === "ready" && state.results.length === 0 ? (
          <EmptyState title={`No matches for “${state.query}”`}>
            Try a shorter or different phrase. Content appears here once an outcome has transcribed
            it.
          </EmptyState>
        ) : null}
        {state.status === "ready" && state.results.length > 0 ? (
          <>
            <p className="search__count" role="status">
              {state.results.length} {state.results.length === 1 ? "result" : "results"} for “
              {state.query}”
            </p>
            <ul className="result-list">
              {state.results.map((result) => {
                const target = resolveSearchTarget(result, sources);
                const name = sourceName(result);
                const body = (
                  <>
                    <span className="result__meta">
                      <strong>{RESULT_TYPE_LABEL[result.entityType]}</strong>
                      {typeof result.startSeconds === "number" ? (
                        <span>{formatSeconds(result.startSeconds)}</span>
                      ) : null}
                      {typeof result.pageNumber === "number" ? (
                        <span>Page {result.pageNumber}</span>
                      ) : null}
                      {typeof result.charStart === "number" &&
                      typeof result.charEnd === "number" ? (
                        <span>
                          Chars {result.charStart}–{result.charEnd}
                        </span>
                      ) : null}
                      {name ? <span>{name}</span> : null}
                    </span>
                    <span className="result__excerpt">{result.excerpt}</span>
                    <span className="result__action">
                      {target ? `${target.label} →` : "No linked outcome or source"}
                    </span>
                  </>
                );
                return (
                  <li key={`${result.entityType}-${result.entityId}`}>
                    {target ? (
                      <button type="button" className="result" onClick={() => onOpen(target)}>
                        {body}
                      </button>
                    ) : (
                      <div className="result is-static">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
      </div>
    </section>
  );
}
