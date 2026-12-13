import type { ReactNode } from "react";
import type { Workspace } from "../../../shared/types/contracts";
import { isPlainLeftClick } from "../../../shared/lib/route";

export type LoadState = "loading" | "ready" | "error";

export interface NavItem {
  id: string;
  label: string;
  /** Real URL of the section, so it can be opened in a new tab or bookmarked. */
  href: string;
  count?: number;
}

/** Persistent navigation: workspace switcher, workspace sections, privacy status, and a footer slot. */
export function AppSidebar({
  workspaces,
  state,
  selectedId,
  items,
  activeItem,
  footer,
  onSelect,
  onNew,
  onManage,
  onNavigate,
}: {
  workspaces: Workspace[];
  state: LoadState;
  selectedId: string | null;
  items: NavItem[];
  activeItem: string;
  footer?: ReactNode;
  onSelect: (id: string) => void;
  onNew: () => void;
  onManage: () => void;
  onNavigate: (id: string) => void;
}) {
  const hasWorkspace = selectedId !== null;
  return (
    <aside className="sidebar" aria-label="Application">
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
          {state === "ready" && workspaces.length > 0 && !selectedId ? (
            <option value="" disabled>
              Choose a workspace
            </option>
          ) : null}
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))}
        </select>
        <div className="workspace-picker__actions">
          <button
            type="button"
            className="button button--on-dark button--small"
            onClick={onNew}
            disabled={state === "loading"}
          >
            New workspace
          </button>
          <button
            type="button"
            className="button button--on-dark button--small"
            onClick={onManage}
            disabled={!hasWorkspace}
          >
            Manage
          </button>
        </div>
      </div>

      <nav className="nav" aria-label="Workspace">
        <ul>
          {items.map((item) => {
            const active = item.id === activeItem;
            return (
              <li key={item.id}>
                {hasWorkspace ? (
                  <a
                    className="nav__item"
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    onClick={(event) => {
                      if (!isPlainLeftClick(event)) return;
                      event.preventDefault();
                      onNavigate(item.id);
                    }}
                  >
                    <span>{item.label}</span>
                    {item.count !== undefined ? (
                      <span className="nav__count">{item.count}</span>
                    ) : null}
                  </a>
                ) : (
                  <button type="button" className="nav__item" disabled>
                    <span>{item.label}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="sidebar__footer">
        {footer}
        <span className="privacy">
          <span className="privacy__dot" aria-hidden="true" />
          Local processing by default
        </span>
      </div>
    </aside>
  );
}
