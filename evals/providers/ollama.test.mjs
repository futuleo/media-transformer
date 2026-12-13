import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import OllamaProvider from "./ollama.mjs";

const require = createRequire(import.meta.url);
const assertGroundedOutput = require("../assertions.cjs");

test("Ollama provider and assertion contracts remain independent", async () => {
  const modelOutput =
    '```json\n{"sections":[{"title":"Wrong","content":"Unchanged","evidence_ids":["ev:00001"]}]}\n```';
  const originalFetch = globalThis.fetch;
  let requestBody;
  globalThis.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ response: modelOutput }),
    };
  };

  try {
    const provider = new OllamaProvider();
    const result = await provider.callApi(
      'Match mode: exact\nExact expected JSON (use it unchanged only in exact mode):\n{"sections":[{"title":"Overview","content":"Correct","evidence_ids":["ev:00001"]}]}\nSemantic labels',
    );
    assert.equal(result.output, modelOutput);
    assert.equal(requestBody.format, "json");
    const serializedFormat = JSON.stringify(requestBody.format);
    assert.doesNotMatch(serializedFormat, /enum|Overview|Correct|ev:00001/);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.throws(
    () =>
      assertGroundedOutput(
        '{"sections":[{"title":"Overview","content":"A different claim.","evidence_ids":["ev:00001"]}]}',
        {
          vars: {
            evidenceCatalog: "[ev:00001] 12.0-18.5s: Install the test dependency.",
            requiredEvidenceIds: "ev:00001",
            durationSeconds: 18.5,
            requiredSection: "Overview",
            matchType: "exact",
            expectedOutputJson:
              '{"sections":[{"title":"Overview","content":"Install the test dependency.","evidence_ids":["ev:00001"]}]}',
          },
        },
      ),
    /does not exactly match/,
  );

  assert.throws(
    () =>
      assertGroundedOutput(
        '{"sections":[{"title":"Slides","content":"The event is beginning.","evidence_ids":["ev:00002"]}]}',
        {
          vars: {
            evidenceCatalog: "[ev:00002] 0.0-1.25s: Say that the demo is now starting.",
            requiredEvidenceIds: "ev:00002",
            durationSeconds: 1.25,
            requiredSection: "Slides",
            matchType: "semantic",
            semanticLabels: "demo,now starting",
            expectedOutputJson:
              '{"sections":[{"title":"Slides","content":"The demo is now starting.","evidence_ids":["ev:00002"]}]}',
          },
        },
      ),
    /missing semantic label/,
  );
});
