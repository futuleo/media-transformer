import { useState } from "react";
import type { OutputFormat, Provider, Source } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { errorMessage } from "../../../shared/lib/errors";
import { Dialog } from "../../../shared/ui/Dialog";
import { LoadingState, Notice } from "../../../shared/ui/feedback";
import { OUTPUT_FORMATS } from "../../../entities/job/model/job";
import {
  defaultProviderName,
  findProvider,
  providerTrafficNotice,
} from "../../../entities/provider/model/provider";
import { ProviderBadge } from "../../../entities/provider/ui/ProviderBadge";
import { canStartJob, toJobRequest, type JobDraft } from "../model/jobForm";

export type ProviderLoadState = "loading" | "ready" | "error";

export function CreateJobDialog({
  sources,
  initialSourceId,
  providers,
  providerState,
  onRetryProviders,
  onClose,
  onCreated,
}: {
  /** Sources that can be processed (ready, with stored media). */
  sources: Source[];
  initialSourceId: string | null;
  providers: Provider[];
  providerState: ProviderLoadState;
  onRetryProviders: () => void;
  onClose: () => void;
  onCreated: (jobId: string, sourceId: string) => void;
}) {
  const [draft, setDraft] = useState<JobDraft>(() => ({
    sourceId: sources.find((source) => source.id === initialSourceId)?.id ?? sources[0]?.id ?? "",
    goal: "Create a practical learning checklist",
    format: "checklist",
    provider: defaultProviderName(providers),
    externalTrafficAcknowledged: false,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Providers may finish loading after the dialog opens, so resolve the selection lazily.
  const providerName = findProvider(providers, draft.provider)
    ? draft.provider
    : defaultProviderName(providers);
  const effective: JobDraft = { ...draft, provider: providerName };
  const provider = findProvider(providers, providerName);
  const source = sources.find((item) => item.id === draft.sourceId);
  const canSubmit = canStartJob(effective, sources, providers);

  function update(patch: Partial<JobDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function submit() {
    if (!canSubmit || !source || !provider) return;
    setBusy(true);
    setError(null);
    try {
      const created = await mediaApi.createJob(toJobRequest(effective, source, provider));
      onCreated(created.id, source.id);
    } catch (cause) {
      setError(errorMessage(cause, "Could not start the job."));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="New job"
      description="Choose what to produce from a source. Output cites transcript evidence."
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
          <button type="submit" className="button button--primary" disabled={busy || !canSubmit}>
            {busy ? "Starting…" : "Start job"}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="job-source">Source</label>
          <select
            id="job-source"
            value={draft.sourceId}
            data-autofocus
            disabled={busy}
            onChange={(event) => update({ sourceId: event.target.value })}
          >
            {sources.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="job-goal">Goal</label>
          <textarea
            id="job-goal"
            rows={3}
            value={draft.goal}
            disabled={busy}
            aria-invalid={!draft.goal.trim()}
            onChange={(event) => update({ goal: event.target.value })}
          />
        </div>

        <fieldset className="choice-group choice-group--compact" disabled={busy}>
          <legend>Output format</legend>
          {OUTPUT_FORMATS.map((item) => (
            <label
              key={item.value}
              className={`choice ${draft.format === item.value ? "is-selected" : ""}`}
            >
              <input
                type="radio"
                name="output-format"
                checked={draft.format === item.value}
                onChange={() => update({ format: item.value as OutputFormat })}
              />
              <span>
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </span>
            </label>
          ))}
        </fieldset>

        {providerState === "loading" ? <LoadingState label="Loading providers…" /> : null}
        {providerState === "error" ? (
          <Notice
            tone="error"
            title="Providers could not be loaded"
            actionLabel="Retry"
            onAction={onRetryProviders}
          >
            A job needs a provider. Retry, or check that the API is running.
          </Notice>
        ) : null}
        {providerState === "ready" && providers.length === 0 ? (
          <Notice tone="warning" title="No providers configured">
            Configure a local or external provider on the server, then reopen this dialog.
          </Notice>
        ) : null}
        {providers.length ? (
          <fieldset className="choice-group choice-group--compact" disabled={busy}>
            <legend>Provider</legend>
            {providers.map((item) => (
              <label
                key={item.name}
                className={`choice ${providerName === item.name ? "is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="provider"
                  checked={providerName === item.name}
                  onChange={() =>
                    update({ provider: item.name, externalTrafficAcknowledged: false })
                  }
                />
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {item.endpointHost ?? (item.external ? "External endpoint" : "Local")}
                  </small>
                </span>
                <ProviderBadge provider={item} />
              </label>
            ))}
          </fieldset>
        ) : null}

        {provider ? (
          <>
            <Notice tone={provider.external ? "warning" : "info"}>
              {providerTrafficNotice(provider, provider.name)}
            </Notice>
            {provider.external ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.externalTrafficAcknowledged}
                  disabled={busy}
                  onChange={(event) =>
                    update({ externalTrafficAcknowledged: event.target.checked })
                  }
                />
                <span>
                  I acknowledge that media-derived text will be sent to{" "}
                  {provider.endpointHost ?? "this external provider"}.
                </span>
              </label>
            ) : null}
          </>
        ) : null}

        {error ? (
          <Notice tone="error" title="Could not start job">
            {error} Review the options above and try again.
          </Notice>
        ) : null}
      </div>
    </Dialog>
  );
}
