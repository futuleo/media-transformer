import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../../../shared/lib/errors";

export interface Resource<T> {
  data: T | null;
  status: "loading" | "ready" | "error";
  error: string | null;
  /** Reloads; `silent` keeps the current status (used by polling). */
  reload: (silent?: boolean) => Promise<void>;
  setData: (next: T | ((current: T | null) => T | null)) => void;
}

/**
 * Loads a resource and guards against stale responses. A failed silent reload keeps
 * the previous data and reports `status: "error"` so callers can show a retry banner.
 */
export function useResource<T>(load: () => Promise<T>, key: string, fallback: string): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<Resource<T>["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const loader = useRef(load);
  loader.current = load;

  const reload = useCallback(
    async (silent = false) => {
      const id = ++latest.current;
      if (!silent) {
        setStatus("loading");
        setError(null);
      }
      try {
        const next = await loader.current();
        if (id !== latest.current) return;
        setData(next);
        setStatus("ready");
        setError(null);
      } catch (cause) {
        if (id !== latest.current) return;
        setError(errorMessage(cause, fallback));
        setStatus("error");
      }
    },
    [fallback],
  );

  useEffect(() => {
    setData(null);
    void reload(false);
    return () => {
      latest.current += 1;
    };
  }, [key, reload]);

  return { data, status, error, reload, setData };
}
