import type { OutputFormat } from "../../../shared/types/contracts";

const FORMATS: Array<{ value: OutputFormat; label: string }> = [
  { value: "summary", label: "Summary" },
  { value: "presentation", label: "Presentation" },
  { value: "checklist", label: "Checklist" },
  { value: "training", label: "Training" },
  { value: "research", label: "Research" },
];

export function JobConfig({ goal, format, provider, mediaSelected, busy, onGoal, onFormat, onProvider, onSubmit }: {
  goal: string;
  format: OutputFormat;
  provider: string;
  mediaSelected: boolean;
  busy: boolean;
  onGoal: (value: string) => void;
  onFormat: (value: OutputFormat) => void;
  onProvider: (value: string) => void;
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
            <option value="ollama">Ollama · Local</option>
            <option value="openai-compatible">OpenAI-compatible · Local/External</option>
          </select>
        </label>
      </div>
      <button className="primary-button" type="button" onClick={onSubmit} disabled={!mediaSelected || busy || !goal.trim()}>
        {busy ? "Starting…" : "Start processing"}
      </button>
    </section>
  );
}
