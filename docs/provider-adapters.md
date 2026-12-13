# Provider adapters

Providers implement the `ChatProvider` port:

```typescript
interface ChatProvider {
  name: string;
  complete(prompt: string): Promise<string>;
}
```

Built-in adapters:

- `ollama`: local Ollama server;
- `openai-compatible`: OpenAI-compatible endpoint such as LM Studio.

Provider configuration uses environment variables. External providers must be
selected explicitly; the core never chooses an external endpoint for privacy
or cost reasons automatically.
