import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  TranscriptionChunk,
  TranscriptionChunkStore,
} from "@media-transformer/core";
import {
  ChatProviderError,
  OllamaProvider,
  OpenAICompatibleProvider,
  WhisperCppTranscriber,
  createChatProvider,
} from "../src/index.js";

class MemoryChunkStore implements TranscriptionChunkStore {
  readonly chunks = new Map<string, TranscriptionChunk>();

  getTranscriptionChunk(
    mediaId: string,
    chunkIndex: number,
  ): TranscriptionChunk | undefined {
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
  await writeFile(
    ffprobePath,
    '#!/bin/sh\necho \'{"format":{"duration":"65"}}\'\n',
  );
  await chmod(ffprobePath, 0o755);

  const ffmpegPath = join(binDirectory, "ffmpeg");
  await writeFile(
    ffmpegPath,
    '#!/bin/sh\nfor arg in "$@"; do last="$arg"; done\n: > "$last"\n',
  );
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
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ response: '{"sections":[]}' }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  )) as typeof fetch;
  try {
    const provider = new OllamaProvider("test-model", "http://127.0.0.1:11434");
    assert.equal(await provider.complete("test"), '{"sections":[]}');
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = (async () => new Response(
    JSON.stringify({ unexpected: true }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  )) as typeof fetch;
  try {
    const provider = new OllamaProvider();
    await assert.rejects(
      provider.complete("test"),
      (error: unknown) =>
        error instanceof ChatProviderError &&
        error.code === "invalid_provider_response",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = (async () => new Response(
    "not-json",
    { status: 200, headers: { "Content-Type": "text/plain" } },
  )) as typeof fetch;
  try {
    const provider = new OllamaProvider();
    await assert.rejects(
      provider.complete("test"),
      (error: unknown) =>
        error instanceof ChatProviderError &&
        error.code === "invalid_provider_response",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenAI-compatible provider validates choices and supports explicit auth", async () => {
  let receivedAuthorization: string | null = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input, init) => {
    receivedAuthorization =
      new Headers(init?.headers).get("Authorization");
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "parsed" } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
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
  assert.equal(createChatProvider("openai").name, "openai-compatible");
  assert.equal(
    createChatProvider("openai-compatible").name,
    "openai-compatible",
  );
  assert.throws(() => createChatProvider("unknown"), /Unknown provider/);
});
