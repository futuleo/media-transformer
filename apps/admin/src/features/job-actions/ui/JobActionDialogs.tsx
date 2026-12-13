import { useState } from "react";
import type { Job, Provider } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { errorMessage } from "../../../shared/lib/errors";
import { Dialog } from "../../../shared/ui/Dialog";
import { Notice } from "../../../shared/ui/feedback";
import { formatLabel } from "../../../entities/job/model/job";
import { providerTrafficNotice } from "../../../entities/provider/model/provider";

export function CancelJobDialog({
  job,
  workspaceId,
  onClose,
  onCancelled,
}: {
  job: Job;
  workspaceId: string;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await mediaApi.cancelJob(job.id, workspaceId);
      onCancelled();
    } catch (cause) {
      setError(errorMessage(cause, "Could not cancel the outcome."));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Cancel this outcome?"
      description={`The ${formatLabel(job.outputFormat)} outcome stops and partial progress is discarded. You can retry it later.`}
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
            Keep running
          </button>
          <button type="submit" className="button button--danger" disabled={busy}>
            {busy ? "Cancelling…" : "Cancel outcome"}
          </button>
        </>
      }
    >
      {error ? (
        <Notice tone="error" title="Could not cancel">
          {error} The outcome may have already finished. Close this dialog to see its current
          status.
        </Notice>
      ) : (
        <p className="hint">Nothing is deleted; the outcome stays in the list as cancelled.</p>
      )}
    </Dialog>
  );
}

export function RetryJobDialog({
  job,
  workspaceId,
  provider,
  onClose,
  onRetried,
}: {
  job: Job;
  workspaceId: string;
  provider: Provider | undefined;
  onClose: () => void;
  onRetried: (newJobId: string) => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const external = provider?.external === true;
  const providerKnown = provider !== undefined;

  async function submit() {
    if (!providerKnown || (external && !acknowledged)) return;
    setBusy(true);
    setError(null);
    try {
      const retried = await mediaApi.retryJob(
        job.id,
        workspaceId,
        external ? acknowledged : undefined,
      );
      onRetried(retried.id);
    } catch (cause) {
      setError(errorMessage(cause, "Could not retry the outcome."));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Retry this outcome?"
      description={`Starts a new ${formatLabel(job.outputFormat)} outcome with the same goal, format, and provider (${job.provider}). The failed outcome stays in the list.`}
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
            data-autofocus={external ? undefined : true}
            disabled={busy || !providerKnown || (external && !acknowledged)}
          >
            {busy ? "Retrying…" : "Retry outcome"}
          </button>
        </>
      }
    >
      <div className="stack">
        {providerKnown ? (
          <Notice tone={external ? "warning" : "info"}>
            {providerTrafficNotice(provider, job.provider)}
          </Notice>
        ) : (
          <Notice tone="warning" title="Provider not available">
            {job.provider} is not currently configured or its settings have not loaded, so its
            privacy mode cannot be confirmed. Reload the page or check the provider configuration
            before retrying.
          </Notice>
        )}
        {external ? (
          <label className="check">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={busy}
              data-autofocus
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span>
              I acknowledge that media-derived text will be sent to{" "}
              {provider?.endpointHost ?? "this external provider"}.
            </span>
          </label>
        ) : null}
        {error ? (
          <Notice tone="error" title="Could not retry">
            {error} Check the provider configuration, then try again.
          </Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

export function DeleteJobDialog({
  job,
  workspaceId,
  onClose,
  onDeleted,
}: {
  job: Job;
  workspaceId: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await mediaApi.deleteJob(job.id, workspaceId);
      onDeleted();
    } catch (cause) {
      setError(errorMessage(cause, "Could not delete the outcome."));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Delete this outcome?"
      description={`The ${formatLabel(job.outputFormat)} outcome, its generated output, and its transcript evidence are permanently deleted.`}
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
            Keep outcome
          </button>
          <button type="submit" className="button button--danger" disabled={busy}>
            {busy ? "Deleting…" : "Delete outcome"}
          </button>
        </>
      }
    >
      {error ? (
        <Notice tone="error" title="Could not delete">
          {error}
        </Notice>
      ) : (
        <p className="hint">
          The source stays in the library, and you can create a new outcome from it at any time.
        </p>
      )}
    </Dialog>
  );
}
