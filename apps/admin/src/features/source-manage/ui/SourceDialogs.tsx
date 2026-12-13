import { useState } from "react";
import type { Source } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { errorMessage } from "../../../shared/lib/errors";
import { Dialog } from "../../../shared/ui/Dialog";
import { Notice } from "../../../shared/ui/feedback";

export function RenameSourceDialog({
  source,
  onClose,
  onRenamed,
}: {
  source: Source;
  onClose: () => void;
  onRenamed: (source: Source) => void;
}) {
  const [name, setName] = useState(source.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const changed = trimmed !== source.name;

  async function submit() {
    if (!trimmed || !changed) return;
    setBusy(true);
    setError(null);
    try {
      onRenamed(await mediaApi.updateSource(source.workspaceId, source.id, { name: trimmed }));
    } catch (cause) {
      setError(errorMessage(cause, "Could not rename the source."));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Rename source"
      description="The name changes in the library, outcomes, and search results."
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
          <button
            type="submit"
            className="button button--primary"
            disabled={busy || !trimmed || !changed}
          >
            {busy ? "Saving…" : "Save name"}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="source-name">Name</label>
          <input
            id="source-name"
            value={name}
            maxLength={200}
            required
            data-autofocus
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {error ? (
          <Notice tone="error" title="Could not rename source">
            {error}
          </Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

export function RemoveSourceDialog({
  source,
  outcomeCount,
  onClose,
  onRemoved,
}: {
  source: Source;
  outcomeCount: number;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await mediaApi.deleteSource(source.workspaceId, source.id);
      onRemoved();
    } catch (cause) {
      setError(errorMessage(cause, "Could not remove the source."));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Remove “${source.name}”?`}
      description="The source leaves the library. Its stored file and any search entries not used by an outcome are deleted."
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
            data-autofocus
          >
            Keep source
          </button>
          <button type="submit" className="button button--danger" disabled={busy}>
            {busy ? "Removing…" : "Remove source"}
          </button>
        </>
      }
    >
      {error ? (
        <Notice tone="error" title="Could not remove source">
          {error}
        </Notice>
      ) : (
        <p className="hint">
          {outcomeCount > 0
            ? `${outcomeCount} ${outcomeCount === 1 ? "outcome stays" : "outcomes stay"} in Outcomes, but ${outcomeCount === 1 ? "it" : "they"} will no longer be linked to this source.`
            : "No outcomes were created from this source."}
        </p>
      )}
    </Dialog>
  );
}
