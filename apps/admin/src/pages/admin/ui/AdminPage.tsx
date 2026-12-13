import { useState } from "react";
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
import { WorkspaceView, type WorkspaceViewId } from "./WorkspaceView";

const NAV_ITEMS: NavItem[] = [
  { id: "sources", label: "Sources" },
  { id: "outcomes", label: "Outcomes" },
  { id: "new", label: "New outcome", primary: true },
  { id: "search", label: "Search" },
];

function toStatus(status: "loading" | "ready" | "error"): ReadinessStatus {
  return status === "ready" ? "success" : status === "loading" ? "pending" : "failed";
}

export function AdminPage() {
  const workspaces = useWorkspaces();
  const providers = useProviders();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"create" | "manage" | null>(null);
  const [view, setView] = useState<WorkspaceViewId>("sources");

  const current =
    workspaces.workspaces.find((workspace) => workspace.id === selectedId) ??
    workspaces.workspaces[0];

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
        items={NAV_ITEMS}
        activeItem={view}
        onSelect={setSelectedId}
        onNew={() => setDialog("create")}
        onManage={() => setDialog("manage")}
        onNavigate={(id) => setView(id as WorkspaceViewId)}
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
        {workspaces.status === "ready" && !current ? (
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
            onNavigate={setView}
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
            setSelectedId(workspace.id);
            setView("sources");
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
            setSelectedId(null);
            setDialog(null);
          }}
        />
      ) : null}
    </div>
  );
}
