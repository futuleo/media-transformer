import { parseCatalog } from "../catalog.mjs";

export default class DeterministicEvidenceProvider {
  id() {
    return "deterministic-evidence";
  }

  async callApi(prompt) {
    const title = /^Section title: (.+)$/m.exec(prompt)?.[1];
    const duration = Number(/^Media duration seconds: (.+)$/m.exec(prompt)?.[1]);
    const catalog = /^Evidence catalog:\n([\s\S]+?)\n\nReturn JSON only,/m.exec(prompt)?.[1];
    if (!title || !catalog || !Number.isFinite(duration)) {
      return {
        error: "Rendered prompt is missing the section title, duration, or evidence catalog",
      };
    }
    const entries = parseCatalog(catalog, duration);
    return {
      output: JSON.stringify({
        sections: [
          {
            title,
            content: [...entries.values()].map(({ content }) => content).join(" "),
            evidence_ids: [...entries.keys()],
          },
        ],
      }),
    };
  }
}
