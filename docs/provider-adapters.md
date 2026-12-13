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
- `openai-compatible`: explicitly configured OpenAI-compatible endpoint such as
  LM Studio or another opt-in service.

The provider name does not itself establish privacy. Ollama is local when
configured with a loopback or otherwise controlled endpoint. The
OpenAI-compatible adapter sends prompts to the configured endpoint and therefore
requires explicit network/privacy review before use.

Provider configuration uses environment variables. External providers must be
selected explicitly; the core never chooses an external endpoint for privacy
or cost reasons automatically.

```bash
export OLLAMA_URL=http://127.0.0.1:11434
export OLLAMA_MODEL=llama3.1

export OPENAI_COMPATIBLE_URL=http://127.0.0.1:1234/v1
export OPENAI_COMPATIBLE_MODEL=local-model
export OPENAI_COMPATIBLE_API_KEY=
```

The Ollama adapter sends `options.num_ctx` from
`MEDIA_TRANSFORMER_PROVIDER_CONTEXT_TOKENS` (default `8192`) so the model runs
with the same window that the core uses for prompt budgeting. For an
OpenAI-compatible server, set that variable to the context length the server
loads; the core never sends a prompt larger than that budget.

Start an Ollama server and model outside the repository:

```bash
ollama serve
ollama pull llama3.1
```

The API and CLI default to `ollama`. An OpenAI-compatible endpoint is selected
only through `provider: "openai-compatible"` or `--provider openai-compatible`.
Keep API keys out of source, logs, prompts, and committed files.

## whisper.cpp and native media

```bash
export WHISPER_CPP_BINARY=whisper-cli
export WHISPER_MODEL=models/ggml-base.en.bin
```

Install `ffmpeg`, `ffprobe`, and whisper.cpp separately, and provide a compatible
model file. The adapter runs `ffmpeg` for media chunks, `ffprobe` for duration,
and the configured whisper.cpp binary with 300-second chunks and 2-second
overlap. It persists chunks and creates absolute timestamp segments. It does not
download native binaries or models as part of `npm ci`.

## Live-provider caveats

Live external traffic is disabled for the deterministic CI and evaluation gate.
No provider is contacted by `npm ci`, `npm test`, or `npm run build`.

The explicit external evaluation path requires all opt-in variables:

```bash
export MEDIA_TRANSFORMER_EVAL_EXTERNAL=1
export MEDIA_TRANSFORMER_EVAL_MODEL="<provider-model-id>"
export MEDIA_TRANSFORMER_EVAL_API_BASE="https://<provider-host>/v1"
export MEDIA_TRANSFORMER_EVAL_API_KEY="<explicitly-provisioned-key>"
npm run eval:external
```

Use synthetic or licensed content only. External calls can expose prompts and
evidence catalogs to the configured provider. Do not run this path with private
media or private prompts. The deterministic quality gate remains:

```bash
npm run eval:gate
```

## YouTube captions

YouTube URL imports use the official YouTube Data and Captions APIs. Configure:

- `YOUTUBE_API_KEY` for `videos.list` metadata and validation;
- `YOUTUBE_ACCESS_TOKEN` for authorized `captions.list` and `captions.download`.

The API requires a rights-confirmation flag for every URL import. The app stores
the downloaded VTT as the existing media/source record and parses it into
timestamped `TranscriptSegment` records. It does not use `yt-dlp`, arbitrary
downloads, or caption bypasses.
