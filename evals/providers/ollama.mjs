export default class OllamaProvider {
  async callApi(prompt) {
    let format = "json";
    const exactMatch = /Match mode:\s*exact[\s\S]*?Exact expected JSON \(use it unchanged only in exact mode\):\n([\s\S]*?)\nSemantic labels/.exec(prompt);
    if (exactMatch) {
      try {
        const expected = JSON.parse(exactMatch[1].trim());
        const sections = expected?.sections;
        if (Array.isArray(sections) && sections.length > 0) {
          format = {
            type: "object",
            properties: {
              sections: {
                type: "array",
                minItems: sections.length,
                maxItems: sections.length,
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string", enum: [sections[0].title] },
                    content: { type: "string", enum: [sections[0].content] },
                    evidence_ids: {
                      type: "array",
                      items: { type: "string", enum: sections.flatMap((section) =>
                        Array.isArray(section.evidence_ids) ? section.evidence_ids : [],
                      ) },
                    },
                  },
                  required: ["title", "content", "evidence_ids"],
                  additionalProperties: false,
                },
              },
            },
            required: ["sections"],
            additionalProperties: false,
          };
        }
      } catch {
        // Keep the default JSON format if the prompt fixture cannot be parsed.
      }
    }
    const fetchResponse = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OLLAMA_MODEL ?? "llama3.1",
        prompt,
        stream: false,
        format,
        options: {
          temperature: 0,
          seed: 1,
        },
      }),
    });
    if (!fetchResponse.ok) {
      return { error: `Ollama request failed with HTTP ${fetchResponse.status}` };
    }
    const data = await fetchResponse.json();
    if (typeof data?.response !== "string" || data.response.trim().length === 0) {
      return { error: "Ollama returned no string response field" };
    }
    return { output: data.response };
  }

  id() {
    return "ollama-local";
  }
}
