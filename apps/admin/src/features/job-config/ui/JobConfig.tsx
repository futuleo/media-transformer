import type { OutputFormat, Provider } from "../../../shared/types/contracts";

const FORMATS: Array<{ value: OutputFormat; label: string }> = [
  { value: "summary", label: "Summary" },
  { value: "presentation", label: "Presentation" },
  { value: "checklist", label: "Checklist" },
  { value: "training", label: "Training" },
  { value: "research", label: "Research" },
];

export function JobConfig({
  goal,
  format,
  provider,
  providers,
  providerName,
  providerHost,
  externalProvider,
  externalTrafficAcknowledged,
  mediaSelected,
  sourceMatched,
  busy,
  onGoal,
  onFormat,
  onProvider,
  onExternalTrafficAcknowledged,
  onSubmit,
}: {
  goal: string;
  format: OutputFormat;
  provider: string;
  providers: Provider[];
  providerName: string;
  providerHost?: string;
  externalProvider: boolean;
  externalTrafficAcknowledged: boolean;
  mediaSelected: boolean;
  sourceMatched: boolean;
  busy: boolean;
  onGoal: (value: string) => void;
  onFormat: (value: OutputFormat) => void;
  onProvider: (value: string) => void;
  onExternalTrafficAcknowledged: (value: boolean) => void;
  onSubmit: () => void;
}) {
  return (
    <section className="panel">
      <div className="panel__heading">
        <span>02</span>
        <h2>Desired outcome</h2>
      </div>
      <label className="field">
        <span>Goal</span>
        <textarea value={goal} onChange={(event) => onGoal(event.target.value)} rows={5} />
      </label>
      <div className="field-grid">
        <label className="field">
          <span>Output format</span>
          <select value={format} onChange={(event) => onFormat(event.target.value as OutputFormat)}>
            {FORMATS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Provider</span>
          <select value={provider} onChange={(event) => onProvider(event.target.value)}>
            {providers.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name} · {item.external ? "External" : "Local"}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="provider-state" role="status">
        {externalProvider
          ? `${providerName} will send media-derived text to ${providerHost ?? "an external endpoint"}.`
          : `${providerName} is configured for local processing. Ollama traffic stays on ${providerHost ?? "the configured local endpoint"}.`}
      </p>
      {externalProvider ? (
        <label className="rights-confirmation external-confirmation">
          <input
            type="checkbox"
            checked={externalTrafficAcknowledged}
            onChange={(event) => onExternalTrafficAcknowledged(event.target.checked)}
            disabled={busy}
          />
          I acknowledge that media-derived text may be sent to this external provider endpoint.
        </label>
      ) : null}
      {!sourceMatched ? (
        <p className="inline-error" role="alert">
          The selected source and media do not match. Select the source again or choose its matching
          media.
        </p>
      ) : null}
      <button
        className="primary-button"
        type="button"
        onClick={onSubmit}
        disabled={
          !mediaSelected ||
          !sourceMatched ||
          busy ||
          !goal.trim() ||
          (externalProvider && !externalTrafficAcknowledged)
        }
      >
        {busy ? "Starting…" : "Start processing"}
      </button>
    </section>
  );
}
