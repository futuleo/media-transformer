import { useState } from "react";
import type { Workspace } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { errorMessage } from "../../../shared/lib/errors";
import { Dialog } from "../../../shared/ui/Dialog";
import { Notice } from "../../../shared/ui/feedback";

export function CreateWorkspaceDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (workspace: Workspace) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();

  async function submit() {
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await mediaApi.createWorkspace({
          name: trimmed,
          description: description.trim() || undefined,
        }),
      );
    } catch (cause) {
      setError(errorMessage(cause, "Could not create the workspace."));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="New workspace"
      description="A workspace groups sources, outcomes, transcripts, and search for one project."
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
            Cancel
          </button>
          <button type="submit" className="button button--primary" disabled={busy || !trimmed}>
            {busy ? "Creating…" : "Create workspace"}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="workspace-name">Name</label>
          <input
            id="workspace-name"
            value={name}
            maxLength={80}
            required
            data-autofocus
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="workspace-description">
            Description <span className="optional">(optional)</span>
          </label>
          <textarea
            id="workspace-description"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        {error ? (
          <Notice tone="error" title="Could not create workspace">
            {error}
          </Notice>
        ) : null}
      </div>
    </Dialog>
  );
}
