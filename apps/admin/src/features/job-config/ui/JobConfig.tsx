import type { OutputFormat, Provider } from "../../../shared/types/contracts";

const FORMATS: Array<{ value: OutputFormat; label: string }> = [
  { value: "summary", label: "Summary" },
  { value: "presentation", label: "Presentation" },
  { value: "checklist", label: "Checklist" },
  { value: "training", label: "Training" },
  { value: "research", label: "Research" },
];

export function JobConfig({ goal, format, provider, providers, externalTrafficAcknowledged, mediaSelected, busy, onGoal, onFormat, onProvider, onExternalTrafficAcknowledged, onSubmit }: {
  goal: string;
  format: OutputFormat;
  provider: string;
  providers: Provider[];
  externalTrafficAcknowledged: boolean;
  mediaSelected: boolean;
  busy: boolean;
  onGoal: (value: string) => void;
  onFormat: (value: OutputFormat) => void;
  onProvider: (value: string) => void;
  onExternalTrafficAcknowledged: (value: boolean) => void;
  onSubmit: () => void;
}) {
  return (
    <section className="panel">
      <div className="panel__heading"><span>02</span><h2>Desired outcome</h2></div>
      <label className="field">
        <span>Goal</span>
        <textarea value={goal} onChange={(event) => onGoal(event.target.value)} rows={5} />
      </label>
      <div className="field-grid">
        <label className="field">
          <span>Output format</span>
          <select value={format} onChange={(event) => onFormat(event.target.value as OutputFormat)}>
            {FORMATS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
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
        {provider === "ollama"
          ? "Ollama is local by default. No external provider credentials are sent by the UI."
          : "OpenAI-compatible may contact an external endpoint. Configure credentials and endpoint in the server environment."}
      </p>
      {providers.find((item) => item.name === provider)?.external ? (
        <label className="rights-confirmation">
          <input
            type="checkbox"
            checked={externalTrafficAcknowledged}
            onChange={(event) => onExternalTrafficAcknowledged(event.target.checked)}
          />
          I acknowledge that processing will send media data to the external provider.
        </label>
      ) : null}
      <button
        className="primary-button"
        type="button"
        onClick={onSubmit}
        disabled={
          !mediaSelected ||
          busy ||
          !goal.trim() ||
          (providers.find((item) => item.name === provider)?.external === true &&
            !externalTrafficAcknowledged)
        }
      >
        {busy ? "Starting…" : "Start processing"}
      </button>
    </section>
  );
}
