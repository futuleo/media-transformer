import { resolveLongContextPolicy, type ChatProvider } from "@media-transformer/core";

export type ProviderErrorCode = "provider_unavailable" | "invalid_provider_response";

export class ChatProviderError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ChatProviderError";
  }
}

export class OllamaProvider implements ChatProvider {
  readonly name = "ollama";

  constructor(
    private readonly model = process.env.OLLAMA_MODEL ?? "llama3.1",
    private readonly endpoint = (process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(
      /\/$/,
      "",
    ),
    private readonly timeoutMs = 300_000,
    private readonly contextTokens?: number,
  ) {}

  async complete(prompt: string, signal?: AbortSignal): Promise<string> {
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
      : AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          prompt,
          stream: false,
          format: "json",
          options: { num_ctx: this.contextTokens ?? resolveLongContextPolicy().contextTokens },
        }),
        signal: requestSignal,
      });
    } catch {
      throw new ChatProviderError("provider_unavailable", "Ollama provider is unavailable");
    }
    if (!response.ok) {
      throw new ChatProviderError(
        "provider_unavailable",
        `Ollama request failed with HTTP ${response.status}`,
      );
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new ChatProviderError("invalid_provider_response", "Ollama returned malformed JSON");
    }
    if (
      typeof data !== "object" ||
      data === null ||
      typeof (data as { response?: unknown }).response !== "string" ||
      (data as { response: string }).response.trim().length === 0
    ) {
      throw new ChatProviderError(
        "invalid_provider_response",
        "Ollama returned a response without a string response field",
      );
    }
    return (data as { response: string }).response;
  }
}

export class OpenAICompatibleProvider implements ChatProvider {
  readonly name = "openai-compatible";

  constructor(
    private readonly model = process.env.OPENAI_COMPATIBLE_MODEL ?? "local-model",
    private readonly endpoint = (
      process.env.OPENAI_COMPATIBLE_URL ?? "http://127.0.0.1:1234/v1"
    ).replace(/\/$/, ""),
    private readonly apiKey = process.env.OPENAI_COMPATIBLE_API_KEY,
    private readonly timeoutMs = 300_000,
  ) {}

  async complete(prompt: string, signal?: AbortSignal): Promise<string> {
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
      : AbortSignal.timeout(this.timeoutMs);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: this.model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.2,
        }),
        signal: requestSignal,
      });
    } catch {
      throw new ChatProviderError(
        "provider_unavailable",
        "OpenAI-compatible provider is unavailable",
      );
    }
    if (!response.ok) {
      throw new ChatProviderError(
        "provider_unavailable",
        `OpenAI-compatible request failed with HTTP ${response.status}`,
      );
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new ChatProviderError(
        "invalid_provider_response",
        "OpenAI-compatible provider returned malformed JSON",
      );
    }
    if (
      typeof data !== "object" ||
      data === null ||
      !Array.isArray((data as { choices?: unknown }).choices)
    ) {
      throw new ChatProviderError(
        "invalid_provider_response",
        "OpenAI-compatible provider returned an invalid choices field",
      );
    }
    const choice = (
      data as {
        choices: Array<{ message?: { content?: unknown } }>;
      }
    ).choices[0];
    if (
      typeof choice?.message?.content !== "string" ||
      choice.message.content.trim().length === 0
    ) {
      throw new ChatProviderError(
        "invalid_provider_response",
        "OpenAI-compatible provider returned no string message content",
      );
    }
    return choice.message.content;
  }
}

export function createChatProvider(name: string): ChatProvider {
  if (name === "ollama") return new OllamaProvider();
  if (name === "openai-compatible") return new OpenAICompatibleProvider();
  throw new Error(`Unknown provider: ${name}`);
}
