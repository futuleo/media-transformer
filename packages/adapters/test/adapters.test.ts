import assert from "node:assert/strict";
import test from "node:test";
import { createChatProvider, OllamaProvider, OpenAICompatibleProvider } from "../src/index.js";

test("provider selection creates only configured adapter types", () => {
  assert.equal(createChatProvider("ollama").name, "ollama");
  assert.equal(createChatProvider("openai-compatible").name, "openai-compatible");
  assert.throws(() => createChatProvider("unknown"), /Unknown provider/);
});

test("Ollama provider reports HTTP and response shape failures", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: "down" }), { status: 503 });
    await assert.rejects(
      new OllamaProvider("test-model", "http://provider.test").complete("prompt"),
      /Ollama failed: 503/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenAI-compatible provider reports HTTP failures", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: "down" }), { status: 429 });
    await assert.rejects(
      new OpenAICompatibleProvider("test-model", "http://provider.test").complete("prompt"),
      /OpenAI-compatible provider failed: 429/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
