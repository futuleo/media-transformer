---
name: local-ai-providers
description: Implement Ollama and OpenAI-compatible provider adapters with explicit privacy behavior.
---

# Local AI providers

## Rules

- Implement the shared `ChatProvider` port.
- Never silently switch from a local provider to an external provider.
- Keep endpoint, model, timeout, fallback, and privacy mode in configuration.
- Return typed errors for unavailable providers and invalid model responses.
- Do not log prompts, media, API keys, or full provider payloads.
- Parse model output against typed output schemas.
