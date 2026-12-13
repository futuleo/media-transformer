import type { ChatProvider } from "@media-transformer/core";

export class OllamaProvider implements ChatProvider {
  readonly name = "ollama";

  constructor(
    private readonly model = process.env.OLLAMA_MODEL ?? "llama3.1",
    private readonly endpoint = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434",
  ) {}

  async complete(prompt: string, signal?: AbortSignal): Promise<string> {
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(300_000)])
      : AbortSignal.timeout(300_000);
    const response = await fetch(`${this.endpoint}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: this.model, prompt, stream: false }),
      signal: requestSignal,
    });
    if (!response.ok) throw new Error(`Ollama failed: ${response.status}`);
    const data = await response.json() as { response: string };
    return data.response;
  }
}

export class OpenAICompatibleProvider implements ChatProvider {
  readonly name = "openai-compatible";

  constructor(
    private readonly model = process.env.OPENAI_COMPATIBLE_MODEL ?? "local-model",
    private readonly endpoint = (
      process.env.OPENAI_COMPATIBLE_URL ?? "http://127.0.0.1:1234/v1"
    ).replace(/\/$/, ""),
  ) {}

  async complete(prompt: string, signal?: AbortSignal): Promise<string> {
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(300_000)])
      : AbortSignal.timeout(300_000);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (process.env.OPENAI_COMPATIBLE_API_KEY) {
      headers.Authorization = `Bearer ${process.env.OPENAI_COMPATIBLE_API_KEY}`;
    }
    const response = await fetch(`${this.endpoint}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      }),
      signal: requestSignal,
    });
    if (!response.ok) throw new Error(`OpenAI-compatible provider failed: ${response.status}`);
    const data = await response.json() as {
      choices: Array<{ message: { content: string } }>;
    };
    return data.choices[0].message.content;
}
}

export function createChatProvider(name: string): ChatProvider {
  if (name === "ollama") return new OllamaProvider();
  if (name === "openai-compatible") return new OpenAICompatibleProvider();
  throw new Error(`Unknown provider: ${name}`);
}
