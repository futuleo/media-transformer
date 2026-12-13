export default class OllamaProvider {
  async callApi(prompt) {
    const fetchResponse = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OLLAMA_MODEL ?? "llama3.1",
        prompt,
        stream: false,
        format: "json",
        options: { temperature: 0, seed: 1 },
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
