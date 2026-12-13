import { useCallback, useEffect, useState } from "react";
import { buildPath, switchWorkspace, type WorkspaceViewId } from "../../../shared/lib/route";
import { useRoute } from "../../../shared/lib/useRoute";
import { EmptyState, LoadingState, Notice } from "../../../shared/ui/feedback";
import { CreateWorkspaceDialog } from "../../../features/workspace-create/ui/CreateWorkspaceDialog";
import { ManageWorkspaceDialog } from "../../../features/workspace-manage/ui/ManageWorkspaceDialog";
import { AppSidebar, type NavItem } from "../../../widgets/app-sidebar/ui/AppSidebar";
import {
  SystemStatus,
  type ReadinessCheck,
  type ReadinessStatus,
} from "../../../widgets/system-status/ui/SystemStatus";
import { useProviders, useWorkspaces } from "../model/hooks";
import { WorkspaceView } from "./WorkspaceView";

const NAV_SECTIONS: Array<{ id: WorkspaceViewId; label: string }> = [
  { id: "sources", label: "Sources" },
  { id: "outcomes", label: "Outcomes" },
  { id: "search", label: "Search" },
];

function toStatus(status: "loading" | "ready" | "error"): ReadinessStatus {
  return status === "ready" ? "success" : status === "loading" ? "pending" : "failed";
}

export function AdminPage() {
  const workspaces = useWorkspaces();
  const providers = useProviders();
  const { route, navigate } = useRoute();
  const [dialog, setDialog] = useState<"create" | "manage" | null>(null);

  const { view, jobId } = route;
  const routeWorkspaceId = route.workspaceId;
  const loaded = workspaces.status === "ready" || Boolean(workspaces.data);
  const current = routeWorkspaceId
    ? workspaces.workspaces.find((workspace) => workspace.id === routeWorkspaceId)
    : undefined;
  const missingWorkspace =
    loaded && routeWorkspaceId !== null && !current && workspaces.workspaces.length > 0;
  const firstWorkspaceId = workspaces.workspaces[0]?.id ?? null;

  // The root (or an unknown path) opens the first workspace; the URL is replaced, not stacked.
  useEffect(() => {
    if (loaded && routeWorkspaceId === null && firstWorkspaceId) {
      navigate({ workspaceId: firstWorkspaceId, view: "sources", jobId: null }, true);
    }
  }, [loaded, routeWorkspaceId, firstWorkspaceId, navigate]);

  const goTo = useCallback(
    (next: { view: WorkspaceViewId; jobId?: string | null }, replace = false) => {
      if (routeWorkspaceId) {
        navigate(
          { workspaceId: routeWorkspaceId, view: next.view, jobId: next.jobId ?? null },
          replace,
        );
      }
    },
    [routeWorkspaceId, navigate],
  );

  const navItems: NavItem[] = NAV_SECTIONS.map((section) => ({
    ...section,
    href: buildPath({ workspaceId: routeWorkspaceId, view: section.id, jobId: null }),
  }));

  const checks: ReadinessCheck[] = [
    {
      label: "API and workspaces",
      status: toStatus(workspaces.status),
      detail:
        workspaces.status === "ready"
          ? `${workspaces.workspaces.length} workspace${workspaces.workspaces.length === 1 ? "" : "s"} loaded`
          : (workspaces.error ?? "Connecting to the local API"),
    },
    {
      label: "Providers",
      status: toStatus(providers.status),
      detail:
        providers.status === "ready"
          ? providers.providers.length
            ? providers.providers.map((provider) => provider.name).join(", ")
            : "None configured"
          : (providers.error ?? "Loading provider configuration"),
    },
  ];

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <AppSidebar
        workspaces={workspaces.workspaces}
        state={workspaces.status === "error" && workspaces.data ? "ready" : workspaces.status}
        selectedId={current?.id ?? null}
        items={navItems}
        activeItem={view === "new" ? "outcomes" : view}
        onSelect={(id) => navigate(switchWorkspace(route, id))}
        onNew={() => setDialog("create")}
        onManage={() => setDialog("manage")}
        onNavigate={(id) => goTo({ view: id as WorkspaceViewId })}
        footer={
          <SystemStatus
            checks={checks}
            onRetry={() => {
              void workspaces.reload();
              void providers.reload();
            }}
          />
        }
      />
      <main id="main" className="page" tabIndex={-1}>
        {workspaces.status === "loading" ? <LoadingState label="Loading workspaces…" /> : null}
        {workspaces.status === "error" ? (
          <Notice
            tone="error"
            title="Workspaces could not be loaded"
            actionLabel="Retry"
            onAction={() => void workspaces.reload()}
          >
            {workspaces.error}
          </Notice>
        ) : null}
        {missingWorkspace ? (
          <Notice
            tone="error"
            title="Workspace not found"
            actionLabel={firstWorkspaceId ? "Open another workspace" : undefined}
            onAction={() =>
              firstWorkspaceId &&
              navigate({ workspaceId: firstWorkspaceId, view: "sources", jobId: null }, true)
            }
          >
            This address points to a workspace that does not exist or was deleted.
          </Notice>
        ) : null}
        {workspaces.status === "ready" && workspaces.workspaces.length === 0 ? (
          <EmptyState
            title="Create your first workspace"
            action={
              <button
                type="button"
                className="button button--primary"
                onClick={() => setDialog("create")}
              >
                New workspace
              </button>
            }
          >
            A workspace groups the sources, outcomes, and search results for one project.
          </EmptyState>
        ) : null}
        {current ? (
          <WorkspaceView
            key={current.id}
            workspace={current}
            view={view}
            selectedJobId={view === "outcomes" ? jobId : null}
            onRoute={goTo}
            providers={providers.providers}
            providerState={providers.status}
            onRetryProviders={() => void providers.reload()}
          />
        ) : null}
      </main>
      {dialog === "create" ? (
        <CreateWorkspaceDialog
          onClose={() => setDialog(null)}
          onCreated={(workspace) => {
            workspaces.setData((list) => [...(list ?? []), workspace]);
            navigate({ workspaceId: workspace.id, view: "sources", jobId: null });
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === "manage" && current ? (
        <ManageWorkspaceDialog
          workspace={current}
          onClose={() => setDialog(null)}
          onUpdated={(updated) => {
            workspaces.setData((list) =>
              (list ?? []).map((item) => (item.id === updated.id ? updated : item)),
            );
            setDialog(null);
          }}
          onDeleted={(id) => {
            workspaces.setData((list) => (list ?? []).filter((item) => item.id !== id));
            navigate({ workspaceId: null, view: "sources", jobId: null }, true);
            setDialog(null);
          }}
        />
      ) : null}
    </div>
  );
}
