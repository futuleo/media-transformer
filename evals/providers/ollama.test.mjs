import assert from "node:assert/strict";
import test from "node:test";
import OllamaProvider from "./ollama.mjs";

test("Ollama eval provider returns model output without title mutation", async () => {
  const modelOutput = '```json\n{"sections":[{"title":"Wrong","content":"Unchanged","evidence_ids":["ev:00001"]}]}\n```';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ response: modelOutput }),
  });

  try {
    const provider = new OllamaProvider();
    const result = await provider.callApi(
      'Use "Overview" as the exact title of the main section.',
    );
    assert.equal(result.output, modelOutput);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
