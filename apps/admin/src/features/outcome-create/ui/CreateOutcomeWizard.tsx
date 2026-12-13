import { useEffect, useRef, useState } from "react";
import type { OutputFormat, Provider, Source } from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { errorMessage } from "../../../shared/lib/errors";
import { EmptyState, LoadingState, Notice } from "../../../shared/ui/feedback";
import { OUTPUT_FORMATS, formatLabel } from "../../../entities/job/model/job";
import {
  defaultProviderName,
  findProvider,
  providerTrafficNotice,
} from "../../../entities/provider/model/provider";
import { ProviderBadge } from "../../../entities/provider/ui/ProviderBadge";
import { isProcessable, processableReason } from "../../../entities/source/model/source";
import {
  WIZARD_STEPS,
  canLeaveStep,
  canStartJob,
  selectedSources,
  toJobRequest,
  type JobDraft,
  type WizardStep,
} from "../model/outcomeForm";

export type ProviderLoadState = "loading" | "ready" | "error";

/** Asks the wizard to add a source to the selection, e.g. one that was just imported. */
export interface SourceSelection {
  sourceId: string;
  nonce: number;
}

/**
 * Three-step flow: pick one or more sources from the library (or import one), describe the
 * outcome, then choose a provider and review. Sources are never entered here; importing reuses
 * the shared add-source dialog owned by the page.
 */
export function CreateOutcomeWizard({
  sources,
  sourcesState = "ready",
  sourcesError = null,
  onRetrySources,
  selection,
  onSelectionConsumed,
  providers,
  providerState,
  onRetryProviders,
  onImport,
  onCancel,
  onCreated,
}: {
  /** All workspace sources; only media-backed ones are offered. */
  sources: Source[];
  /** Load state of the source list; the empty state is only shown once it has loaded. */
  sourcesState?: "loading" | "ready" | "error";
  sourcesError?: string | null;
  onRetrySources?: () => void;
  selection: SourceSelection | null;
  /** Called once the imported-source selection has been applied so it is not replayed later. */
  onSelectionConsumed?: () => void;
  providers: Provider[];
  providerState: ProviderLoadState;
  onRetryProviders: () => void;
  onImport: () => void;
  onCancel: () => void;
  onCreated: (jobId: string) => void;
}) {
  const candidates = sources.filter((source) => Boolean(source.mediaId));
  const documentCount = sources.length - candidates.length;
  const readyCandidates = candidates.filter(isProcessable);

  const [step, setStep] = useState<WizardStep>(1);
  const [draft, setDraft] = useState<JobDraft>(() => ({
    sourceIds: [],
    goal: "Create a practical learning checklist",
    format: "checklist",
    provider: defaultProviderName(providers),
    externalTrafficAcknowledged: false,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stepChanged = useRef(false);
  const handledSelection = useRef(0);

  // A freshly imported source arrives through the shared list; add it once it is processable.
  useEffect(() => {
    if (!selection || selection.nonce === handledSelection.current) return;
    const target = sources.find((source) => source.id === selection.sourceId);
    if (!target) return;
    if (isProcessable(target)) {
      handledSelection.current = selection.nonce;
      setDraft((current) => ({
        ...current,
        sourceIds: current.sourceIds.includes(target.id)
          ? current.sourceIds
          : [...current.sourceIds, target.id],
      }));
      setStep(1);
      onSelectionConsumed?.();
    }
  }, [selection, sources, onSelectionConsumed]);

  useEffect(() => {
    if (stepChanged.current) {
      stepChanged.current = false;
      headingRef.current?.focus();
    }
  }, [step]);

  // Providers may finish loading after the wizard opens, so resolve the selection lazily.
  const providerName = findProvider(providers, draft.provider)
    ? draft.provider
    : defaultProviderName(providers);
  const effective: JobDraft = { ...draft, provider: providerName };
  const provider = findProvider(providers, providerName);
  const chosen = selectedSources(effective, sources);
  const stepValid = canLeaveStep(step, effective, sources, providers);
  const canSubmit = canStartJob(effective, sources, providers);

  function update(patch: Partial<JobDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function toggleSource(id: string, checked: boolean) {
    setDraft((current) => ({
      ...current,
      sourceIds: checked
        ? current.sourceIds.includes(id)
          ? current.sourceIds
          : [...current.sourceIds, id]
        : current.sourceIds.filter((item) => item !== id),
    }));
  }

  function go(next: WizardStep) {
    stepChanged.current = true;
    setError(null);
    setStep(next);
  }

  async function submit() {
    if (!canSubmit || !provider) return;
    setBusy(true);
    setError(null);
    try {
      const created = await mediaApi.createJob(toJobRequest(effective, sources, provider));
      onCreated(created.id);
    } catch (cause) {
      setError(errorMessage(cause, "Could not start the outcome."));
      setBusy(false);
    }
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (step < 3) {
      if (stepValid) go((step + 1) as WizardStep);
    } else {
      void submit();
    }
  }

  const stepTitle = WIZARD_STEPS.find((item) => item.step === step)?.label ?? "";

  return (
    <form
      className="wizard panel"
      onSubmit={onSubmit}
      aria-labelledby="wizard-step-title"
      noValidate
    >
      <ol className="stepper" aria-label="Progress">
        {WIZARD_STEPS.map((item) => (
          <li
            key={item.step}
            className={`stepper__item ${item.step === step ? "is-current" : ""} ${item.step < step ? "is-done" : ""}`}
            aria-current={item.step === step ? "step" : undefined}
          >
            <span className="stepper__index" aria-hidden="true">
              {item.step < step ? "✓" : item.step}
            </span>
            <span>
              <span className="sr-only">
                {item.step < step ? "Completed: " : item.step === step ? "Current: " : ""}
              </span>
              {item.label}
            </span>
          </li>
        ))}
      </ol>

      <h2 id="wizard-step-title" ref={headingRef} tabIndex={-1} className="wizard__title">
        Step {step} of {WIZARD_STEPS.length}: {stepTitle}
      </h2>

      <div className="stack">
        {step === 1 ? (
          <>
            {sourcesState === "loading" && sources.length === 0 ? (
              <LoadingState label="Loading sources…" />
            ) : sourcesState === "error" && sources.length === 0 ? (
              <Notice
                tone="error"
                title="Sources could not be loaded"
                actionLabel={onRetrySources ? "Retry" : undefined}
                onAction={onRetrySources}
              >
                {sourcesError ?? "Try again in a moment."}
              </Notice>
            ) : candidates.length === 0 ? (
              <EmptyState
                title="No media sources yet"
                action={
                  <button type="button" className="button button--primary" onClick={onImport}>
                    Import a source
                  </button>
                }
              >
                Import a file or YouTube URL, then choose what to produce from it. You can combine
                several sources in one outcome.
              </EmptyState>
            ) : (
              <fieldset className="choice-group">
                <legend>Choose the sources to use as input</legend>
                <div className="choice-group__bar">
                  <span aria-live="polite">
                    {chosen.length} of {readyCandidates.length} selected
                  </span>
                  <button
                    type="button"
                    className="link-button"
                    disabled={readyCandidates.length === 0}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        sourceIds: readyCandidates.map((item) => item.id),
                      }))
                    }
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    disabled={draft.sourceIds.length === 0}
                    onClick={() => setDraft((current) => ({ ...current, sourceIds: [] }))}
                  >
                    Clear
                  </button>
                </div>
                {candidates.map((item, index) => {
                  const processable = isProcessable(item);
                  const reason = processableReason(item);
                  const checked = draft.sourceIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`choice ${checked ? "is-selected" : ""} ${processable ? "" : "is-disabled"}`}
                    >
                      <input
                        type="checkbox"
                        name="outcome-sources"
                        value={item.id}
                        checked={checked}
                        disabled={!processable}
                        data-autofocus={index === 0 ? true : undefined}
                        onChange={(event) => toggleSource(item.id, event.target.checked)}
                      />
                      <span>
                        <strong>{item.name}</strong>
                        <small>{processable ? "Ready to process" : reason}</small>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            )}
            {documentCount > 0 ? (
              <p className="hint">
                {documentCount} text or PDF {documentCount === 1 ? "source is" : "sources are"}{" "}
                search-only and not listed here.
              </p>
            ) : null}
            {candidates.length > 0 ? (
              <div>
                <button type="button" className="button button--secondary" onClick={onImport}>
                  Import a source
                </button>
              </div>
            ) : null}
          </>
        ) : null}

        {step === 2 ? (
          <>
            <p className="hint">
              {chosen.length === 1 ? "Source" : `Sources (${chosen.length})`}:{" "}
              <strong>
                {chosen.length ? chosen.map((item) => item.name).join(", ") : "None selected"}
              </strong>{" "}
              <button type="button" className="link-button" onClick={() => go(1)}>
                Change
              </button>
            </p>
            <div className="field">
              <label htmlFor="outcome-goal">Goal</label>
              <textarea
                id="outcome-goal"
                rows={3}
                value={draft.goal}
                data-autofocus
                aria-invalid={!draft.goal.trim()}
                onChange={(event) => update({ goal: event.target.value })}
              />
            </div>
            <fieldset className="choice-group choice-group--compact">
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
          </>
        ) : null}

        {step === 3 ? (
          <>
            {providerState === "loading" ? <LoadingState label="Loading providers…" /> : null}
            {providerState === "error" ? (
              <Notice
                tone="error"
                title="Providers could not be loaded"
                actionLabel="Retry"
                onAction={onRetryProviders}
              >
                An outcome needs a provider. Retry, or check that the API is running.
              </Notice>
            ) : null}
            {providerState === "ready" && providers.length === 0 ? (
              <Notice tone="warning" title="No providers configured">
                Configure a local or external provider on the server, then return to this step.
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
                      data-autofocus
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
            <dl className="summary">
              <div>
                <dt>{chosen.length === 1 ? "Source" : `Sources (${chosen.length})`}</dt>
                <dd>
                  {chosen.length ? (
                    <ul className="summary__list">
                      {chosen.map((item) => (
                        <li key={item.id}>{item.name}</li>
                      ))}
                    </ul>
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
              <div>
                <dt>Goal</dt>
                <dd>{draft.goal.trim() || "—"}</dd>
              </div>
              <div>
                <dt>Format</dt>
                <dd>{formatLabel(draft.format)}</dd>
              </div>
              <div>
                <dt>Provider</dt>
                <dd>{provider?.name ?? "—"}</dd>
              </div>
            </dl>
          </>
        ) : null}

        {error ? (
          <Notice tone="error" title="Could not start outcome">
            {error} Review the options and try again.
          </Notice>
        ) : null}
      </div>

      <div className="wizard__actions">
        <button
          type="button"
          className="button button--secondary"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
        <span className="wizard__spacer" />
        {step > 1 ? (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => go((step - 1) as WizardStep)}
            disabled={busy}
          >
            Back
          </button>
        ) : null}
        {step < 3 ? (
          <button type="submit" className="button button--primary" disabled={!stepValid}>
            Next
          </button>
        ) : (
          <button type="submit" className="button button--primary" disabled={busy || !canSubmit}>
            {busy ? "Starting…" : "Create outcome"}
          </button>
        )}
      </div>
    </form>
  );
}
