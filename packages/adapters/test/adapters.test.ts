import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TranscriptionChunk, TranscriptionChunkStore } from "@media-transformer/core";
import {
  CaptionVttTranscriber,
  ChatProviderError,
  importYouTubeCaptions,
  OllamaProvider,
  OpenAICompatibleProvider,
  parseVtt,
  parseYouTubeVideoId,
  WhisperCppTranscriber,
  createChatProvider,
  YouTubeSourceError,
} from "../src/index.js";

class MemoryChunkStore implements TranscriptionChunkStore {
  readonly chunks = new Map<string, TranscriptionChunk>();

  getTranscriptionChunk(mediaId: string, chunkIndex: number): TranscriptionChunk | undefined {
    return this.chunks.get(`${mediaId}:${chunkIndex}`);
  }

  listTranscriptionChunks(mediaId: string): TranscriptionChunk[] {
    return [...this.chunks.values()]
      .filter((chunk) => chunk.mediaId === mediaId)
      .sort((left, right) => left.chunkIndex - right.chunkIndex);
  }

  saveTranscriptionChunk(chunk: TranscriptionChunk): void {
    this.chunks.set(`${chunk.mediaId}:${chunk.chunkIndex}`, chunk);
  }
}

test("Whisper adapter resumes completed chunks and preserves absolute offsets", async () => {
  const directory = await mkdtemp(join(tmpdir(), "media-adapters-"));
  const binDirectory = join(directory, "bin");
  await mkdir(binDirectory);
  const mediaPath = join(directory, "input.wav");
  await writeFile(mediaPath, "native-media");

  const ffprobePath = join(binDirectory, "ffprobe");
  await writeFile(ffprobePath, '#!/bin/sh\necho \'{"format":{"duration":"65"}}\'\n');
  await chmod(ffprobePath, 0o755);

  const ffmpegPath = join(binDirectory, "ffmpeg");
  await writeFile(ffmpegPath, '#!/bin/sh\nfor arg in "$@"; do last="$arg"; done\n: > "$last"\n');
  await chmod(ffmpegPath, 0o755);

  const countPath = join(directory, "count");
  const whisperPath = join(binDirectory, "whisper-cli");
  await writeFile(
    whisperPath,
    `#!/bin/sh
count=0
[ -f "${countPath}" ] && count=$(cat "${countPath}")
count=$((count + 1))
echo "$count" > "${countPath}"
previous=
for arg in "$@"; do
  if [ "$previous" = "-of" ]; then output="$arg"; fi
  previous="$arg"
done
if [ "$count" -eq 1 ] || [ "$count" -eq 4 ]; then
  echo '{"transcription":[{"start":0,"end":1000,"text":"bounded segment"}]}' > "\${output}.json"
else
  echo '{"transcription":[{"start":2000,"end":3000,"text":"bounded segment"}]}' > "\${output}.json"
fi
`,
  );
  await chmod(whisperPath, 0o755);

  const originalPath = process.env.PATH;
  process.env.PATH = `${binDirectory}:${originalPath ?? ""}`;
  try {
    const store = new MemoryChunkStore();
    const transcriber = new WhisperCppTranscriber(whisperPath, "test-model");
    const first = await transcriber.transcribe(mediaPath, "media-1", {
      chunkSeconds: 30,
      overlapSeconds: 2,
      chunkStore: store,
    });
    const corrupted = store.getTranscriptionChunk("media-1", 0);
    assert.ok(corrupted);
    corrupted.segments = corrupted.segments.map((segment) => ({
      ...segment,
      text: " ",
    }));
    corrupted.outputHash = createHash("sha256")
      .update(JSON.stringify(corrupted.segments))
      .digest("hex");
    store.saveTranscriptionChunk(corrupted);
    const second = await transcriber.transcribe(mediaPath, "media-1", {
      chunkSeconds: 30,
      overlapSeconds: 2,
      chunkStore: store,
    });

    assert.equal(first.length, 3);
    assert.ok(first.some((segment) => segment.startSeconds >= 30));
    assert.ok(first.some((segment) => segment.startSeconds >= 58));
    assert.deepEqual(second, first);
    assert.equal(await readFile(countPath, "utf8"), "4\n");
  } finally {
    process.env.PATH = originalPath;
  }
});

test("Ollama provider validates typed responses", async () => {
  const originalFetch = globalThis.fetch;
  let ollamaRequestBody: Record<string, unknown> | undefined;
  globalThis.fetch = (async (_input, init) => {
    ollamaRequestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(JSON.stringify({ response: '{"sections":[]}' }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const provider = new OllamaProvider("test-model", "http://127.0.0.1:11434");
    assert.equal(await provider.complete("test"), '{"sections":[]}');
    assert.equal(ollamaRequestBody?.format, "json");
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ unexpected: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
  try {
    const provider = new OllamaProvider();
    await assert.rejects(
      provider.complete("test"),
      (error: unknown) =>
        error instanceof ChatProviderError && error.code === "invalid_provider_response",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = (async () =>
    new Response("not-json", {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    })) as typeof fetch;
  try {
    const provider = new OllamaProvider();
    await assert.rejects(
      provider.complete("test"),
      (error: unknown) =>
        error instanceof ChatProviderError && error.code === "invalid_provider_response",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenAI-compatible provider validates choices and supports explicit auth", async () => {
  let receivedAuthorization: string | null = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input, init) => {
    receivedAuthorization = new Headers(init?.headers).get("Authorization");
    return new Response(JSON.stringify({ choices: [{ message: { content: "parsed" } }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const provider = new OpenAICompatibleProvider(
      "test-model",
      "http://127.0.0.1:1234/v1/",
      "test-key",
    );
    assert.equal(await provider.complete("test"), "parsed");
    assert.equal(receivedAuthorization, "Bearer test-key");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider factory accepts the explicit openai alias", () => {
  assert.equal(createChatProvider("openai-compatible").name, "openai-compatible");
  assert.throws(() => createChatProvider("unknown"), /Unknown provider/);
});

test("YouTube URL validation and rights guards use typed errors", async () => {
  assert.equal(parseYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ"), null);
  await assert.rejects(
    importYouTubeCaptions("https://example.com/video", false),
    (error: unknown) => error instanceof YouTubeSourceError && error.code === "INVALID_YOUTUBE_URL",
  );
  await assert.rejects(
    importYouTubeCaptions("https://youtu.be/dQw4w9WgXcQ", false),
    (error: unknown) =>
      error instanceof YouTubeSourceError && error.code === "RIGHTS_NOT_CONFIRMED",
  );
  await assert.rejects(
    importYouTubeCaptions("https://youtu.be/dQw4w9WgXcQ", true, "test-key", ""),
    (error: unknown) =>
      error instanceof YouTubeSourceError && error.code === "MISSING_YOUTUBE_CREDENTIALS",
  );
});

test("YouTube captions report unavailable tracks and VTT parses to transcript segments", async () => {
  const originalFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = (async () => {
    call++;
    if (call === 1) {
      return new Response(
        JSON.stringify({
          items: [{ snippet: { title: "Test video" }, contentDetails: { duration: "PT1M5S" } }],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(
      importYouTubeCaptions("https://youtu.be/dQw4w9WgXcQ", true, "test-key", "test-token"),
      (error: unknown) =>
        error instanceof YouTubeSourceError && error.code === "CAPTIONS_UNAVAILABLE",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  const vtt = `WEBVTT

00:00.000 --> 00:02.500
<b>Hello</b> world

00:02.500 --> 00:04.000
Second cue`;
  const segments = parseVtt(vtt, "media-1");
  assert.deepEqual(segments, [
    {
      id: "media-1-segment-0",
      mediaId: "media-1",
      startSeconds: 0,
      endSeconds: 2.5,
      text: "Hello world",
    },
    {
      id: "media-1-segment-1",
      mediaId: "media-1",
      startSeconds: 2.5,
      endSeconds: 4,
      text: "Second cue",
    },
  ]);
  const transcriber = new CaptionVttTranscriber();
  assert.equal(typeof transcriber.transcribe, "function");
});
