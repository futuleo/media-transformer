import { useCallback, useEffect, useRef, useState } from "react";
import type { SearchResult } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { errorMessage } from "../../../shared/lib/errors";

export type SearchState =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | { status: "ready"; query: string; results: SearchResult[] }
  | { status: "error"; query: string; message: string };

export interface SearchOptions {
  /** Retrieve context chunks (RAG preview) instead of plain keyword search. */
  rag: boolean;
  /** Restricts RAG retrieval to these sources; empty means all sources. */
  sourceIds: string[];
}

/** Workspace search with stale-response protection; remount per workspace to reset. */
export function useWorkspaceSearch(workspaceId: string) {
  const [state, setState] = useState<SearchState>({ status: "idle" });
  const [options, setOptions] = useState<SearchOptions>({ rag: true, sourceIds: [] });
  const latest = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );

  const run = useCallback(
    async (rawQuery: string) => {
      const query = rawQuery.trim();
      if (!query) return;
      const { rag, sourceIds } = optionsRef.current;
      const id = ++latest.current;
      setState({ status: "loading", query });
      try {
        const results = rag
          ? await mediaApi.previewRag(workspaceId, query, sourceIds)
          : await mediaApi.search(workspaceId, query);
        if (id === latest.current) setState({ status: "ready", query, results });
      } catch (cause) {
        if (id === latest.current) {
          setState({ status: "error", query, message: errorMessage(cause, "Search failed.") });
        }
      }
    },
    [workspaceId],
  );

  const clear = useCallback(() => {
    latest.current += 1;
    setState({ status: "idle" });
  }, []);

  return { state, run, clear, options, setOptions };
}
