import assert from "node:assert/strict";
import test from "node:test";
import assertGroundedOutput from "../assertions.mjs";
import OllamaProvider from "./ollama.mjs";

test("Ollama returns the model output unchanged and leaves grading to assertions", async (t) => {
  const modelOutput =
    '{"sections":[{"title":"Overview","content":"A different claim.","evidence_ids":["ev:00001"]}]}';
  const prompt = "Quote the setup instruction verbatim.";
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.prompt, prompt);
    assert.equal(body.format, "json");
    return Response.json({ response: modelOutput });
  });

  const result = await new OllamaProvider().callApi(prompt);
  assert.equal(result.output, modelOutput);
  assert.deepEqual(
    assertGroundedOutput(result.output, { vars: { fixtureId: "summary-short-exact" } }),
    { pass: false, score: 0, reason: "exactMatchRate" },
  );
});
