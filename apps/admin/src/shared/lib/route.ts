export type WorkspaceViewId = "sources" | "outcomes" | "new" | "search";

/** The address of a screen. `workspaceId` is null at the application root. */
export interface Route {
  workspaceId: string | null;
  view: WorkspaceViewId;
  /** Only meaningful for the outcomes view. */
  jobId: string | null;
}

export const ROOT_ROUTE: Route = { workspaceId: null, view: "sources", jobId: null };

/** Builds a real path such as `/workspaces/ws-1/outcomes/job-9`. */
export function buildPath(route: Route): string {
  if (!route.workspaceId) return "/";
  const base = `/workspaces/${encodeURIComponent(route.workspaceId)}`;
  if (route.view === "new") return `${base}/outcomes/new`;
  if (route.view === "outcomes" && route.jobId) {
    return `${base}/outcomes/${encodeURIComponent(route.jobId)}`;
  }
  return `${base}/${route.view}`;
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Parses a pathname; anything that is not a known screen resolves to the root route. */
export function parseRoute(pathname: string): Route {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "workspaces" || parts.length < 3 || parts.length > 4) return ROOT_ROUTE;
  const workspaceId = decode(parts[1]);
  if (!workspaceId) return ROOT_ROUTE;
  const section = parts[2];
  if (section === "sources" || section === "search") {
    return parts.length === 3 ? { workspaceId, view: section, jobId: null } : ROOT_ROUTE;
  }
  if (section !== "outcomes") return ROOT_ROUTE;
  if (parts.length === 3) return { workspaceId, view: "outcomes", jobId: null };
  if (parts[3] === "new") return { workspaceId, view: "new", jobId: null };
  const jobId = decode(parts[3]);
  return jobId ? { workspaceId, view: "outcomes", jobId } : ROOT_ROUTE;
}

/** Switching workspaces keeps the section but drops entity selections, which belong to a workspace. */
export function switchWorkspace(route: Route, workspaceId: string): Route {
  return { workspaceId, view: route.view, jobId: null };
}

/** Plain left-clicks are handled in-app; new-tab, download, and modified clicks stay native. */
export function isPlainLeftClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
