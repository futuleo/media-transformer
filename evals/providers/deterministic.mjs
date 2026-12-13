export default class DeterministicEvidenceProvider {
  constructor(options = {}) {
    this.config = options.config || {};
  }

  id() {
    return "deterministic-evidence";
  }

  async callApi(prompt, context = {}) {
    const evidenceCatalog = String(context?.vars?.evidenceCatalog ?? "");
    const format = String(context?.vars?.format ?? "summary");
    const expectedOutputJson = context?.vars?.expectedOutputJson;
    if (typeof expectedOutputJson === "string" && expectedOutputJson.length > 0) {
      try {
        return { output: expectedOutputJson };
      } catch {
        // Fall through to the deterministic format-specific output.
      }
    }
    const ids = [...evidenceCatalog.matchAll(/ev:\d+/g)].map((match) => match[0]);
    const title =
      {
        summary: "Overview",
        presentation: "Slides",
        checklist: "Checklist",
        training: "Exercise",
        research: "Findings",
      }[format] ?? "Overview";

    const content = evidenceCatalog
      .replace(/\[ev:\d+\]\s*/g, "")
      .replace(/\d+(?:\.\d+)?-\d+(?:\.\d+)?s:\s*/g, "")
      .trim();

    return {
      output: JSON.stringify({
        sections: [
          {
            title,
            content: content || "The supplied evidence has no additional content.",
            evidence_ids: ids,
          },
        ],
      }),
    };
  }
}
