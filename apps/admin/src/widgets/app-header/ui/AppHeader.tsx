import type { Workspace } from "../../../shared/types/contracts";

export type LoadState = "loading" | "ready" | "error";

export function AppHeader({
  workspaces,
  state,
  selectedId,
  onSelect,
  onNew,
}: {
  workspaces: Workspace[];
  state: LoadState;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand__mark" aria-hidden="true">
          MT
        </span>
        <div>
          <strong>Media Transformer</strong>
          <small>Local AI workspace</small>
        </div>
      </div>

      <div className="workspace-picker">
        <label htmlFor="workspace-select">Workspace</label>
        <select
          id="workspace-select"
          value={selectedId ?? ""}
          disabled={state !== "ready" || workspaces.length === 0}
          onChange={(event) => onSelect(event.target.value)}
        >
          {state === "loading" ? <option value="">Loading…</option> : null}
          {state === "error" ? <option value="">Unavailable</option> : null}
          {state === "ready" && workspaces.length === 0 ? <option value="">None yet</option> : null}
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="button button--on-dark"
          onClick={onNew}
          disabled={state === "loading"}
        >
          New workspace
        </button>
      </div>

      <span className="privacy">
        <span className="privacy__dot" aria-hidden="true" />
        Local processing by default
      </span>
    </header>
  );
}
