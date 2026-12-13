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

## YouTube captions

YouTube URL imports use the official YouTube Data and Captions APIs. Configure:

- `YOUTUBE_API_KEY` for `videos.list` metadata and validation;
- `YOUTUBE_ACCESS_TOKEN` for authorized `captions.list` and `captions.download`.

The API requires a rights-confirmation flag for every URL import. The app stores
the downloaded VTT as the existing media/source record and parses it into
timestamped `TranscriptSegment` records. It does not use `yt-dlp`, arbitrary
downloads, or caption bypasses.
