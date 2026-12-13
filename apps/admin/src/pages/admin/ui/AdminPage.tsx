import { useState } from "react";
import { EmptyState, LoadingState, Notice } from "../../../shared/ui/feedback";
import { CreateWorkspaceDialog } from "../../../features/workspace-create/ui/CreateWorkspaceDialog";
import { AppHeader } from "../../../widgets/app-header/ui/AppHeader";
import { useProviders, useWorkspaces } from "../model/hooks";
import { WorkspaceView } from "./WorkspaceView";

export function AdminPage() {
  const workspaces = useWorkspaces();
  const providers = useProviders();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const current =
    workspaces.workspaces.find((workspace) => workspace.id === selectedId) ??
    workspaces.workspaces[0];

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <AppHeader
        workspaces={workspaces.workspaces}
        state={workspaces.status === "error" && workspaces.data ? "ready" : workspaces.status}
        selectedId={current?.id ?? null}
        onSelect={setSelectedId}
        onNew={() => setCreating(true)}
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
                onClick={() => setCreating(true)}
              >
                New workspace
              </button>
            }
          >
            A workspace groups the sources, jobs, and search results for one project.
          </EmptyState>
        ) : null}
        {current ? (
          <WorkspaceView
            key={current.id}
            workspace={current}
            providers={providers.providers}
            providerState={providers.status}
            onRetryProviders={() => void providers.reload()}
          />
        ) : null}
      </main>
      {creating ? (
        <CreateWorkspaceDialog
          onClose={() => setCreating(false)}
          onCreated={(workspace) => {
            workspaces.setData((list) => [...(list ?? []), workspace]);
            setSelectedId(workspace.id);
            setCreating(false);
          }}
        />
      ) : null}
    </>
  );
}
