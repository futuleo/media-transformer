import { useCallback, useSyncExternalStore } from "react";
import { buildPath, parseRoute, type Route } from "./route";

const ROUTE_EVENT = "app:navigate";

function subscribe(listener: () => void): () => void {
  window.addEventListener("popstate", listener);
  window.addEventListener(ROUTE_EVENT, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(ROUTE_EVENT, listener);
  };
}

const getPathname = () => window.location.pathname;
const getServerPathname = () => "/";

/** Path-based navigation on the History API so refresh, deep links, back, and forward all work. */
export function useRoute(): { route: Route; navigate: (next: Route, replace?: boolean) => void } {
  const pathname = useSyncExternalStore(subscribe, getPathname, getServerPathname);
  const navigate = useCallback((next: Route, replace = false) => {
    const path = buildPath(next);
    if (path !== window.location.pathname) {
      window.history[replace ? "replaceState" : "pushState"](null, "", path);
      window.dispatchEvent(new Event(ROUTE_EVENT));
    }
  }, []);
  return { route: parseRoute(pathname), navigate };
}
