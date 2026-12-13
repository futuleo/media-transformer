import { useState } from "react";
import type { Workspace } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { errorMessage } from "../../../shared/lib/errors";
import { Dialog } from "../../../shared/ui/Dialog";
import { Notice } from "../../../shared/ui/feedback";

/** Rename a workspace or, after an explicit confirmation, delete it with everything in it. */
export function ManageWorkspaceDialog({
  workspace,
  onClose,
  onUpdated,
  onDeleted,
}: {
  workspace: Workspace;
  onClose: () => void;
  onUpdated: (workspace: Workspace) => void;
  onDeleted: (workspaceId: string) => void;
}) {
  const [name, setName] = useState(workspace.name);
  const [description, setDescription] = useState(workspace.description ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const changed =
    trimmed !== workspace.name || description.trim() !== (workspace.description ?? "");

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (confirmDelete) {
        await mediaApi.deleteWorkspace(workspace.id);
        onDeleted(workspace.id);
      } else {
        if (!trimmed || !changed) {
          setBusy(false);
          return;
        }
        onUpdated(
          await mediaApi.updateWorkspace(workspace.id, {
            name: trimmed,
            description: description.trim(),
          }),
        );
      }
    } catch (cause) {
      setError(
        errorMessage(
          cause,
          confirmDelete ? "Could not delete the workspace." : "Could not save the workspace.",
        ),
      );
      setBusy(false);
    }
  }

  if (confirmDelete) {
    return (
      <Dialog
        key="delete"
        title={`Delete “${workspace.name}”?`}
        description="This permanently deletes the workspace's sources, outcomes, transcripts, and search index."
        onClose={onClose}
        onSubmit={() => void submit()}
        busy={busy}
        footer={
          <>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                setConfirmDelete(false);
                setConfirmed(false);
                setError(null);
              }}
              disabled={busy}
              data-autofocus
            >
              Back
            </button>
            <button type="submit" className="button button--danger" disabled={busy || !confirmed}>
              {busy ? "Deleting…" : "Delete workspace"}
            </button>
          </>
        }
      >
        <div className="stack">
          <label className="check">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>I understand this cannot be undone.</span>
          </label>
          {error ? (
            <Notice tone="error" title="Could not delete workspace">
              {error}
            </Notice>
          ) : null}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      key="edit"
      title="Manage workspace"
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button
            type="button"
            className="button button--secondary"
            onClick={onClose}
            disabled={busy}
          >
            Close
          </button>
          <button
            type="submit"
            className="button button--primary"
            disabled={busy || !trimmed || !changed}
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="manage-workspace-name">Name</label>
          <input
            id="manage-workspace-name"
            value={name}
            maxLength={80}
            required
            data-autofocus
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="manage-workspace-description">
            Description <span className="optional">(optional)</span>
          </label>
          <textarea
            id="manage-workspace-description"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        {error ? (
          <Notice tone="error" title="Could not save workspace">
            {error}
          </Notice>
        ) : null}
        <div className="danger-zone">
          <h3>Delete workspace</h3>
          <p className="hint">Removes everything in this workspace.</p>
          <button
            type="button"
            className="button button--danger"
            onClick={() => setConfirmDelete(true)}
            disabled={busy}
          >
            Delete workspace…
          </button>
        </div>
      </div>
    </Dialog>
  );
}
