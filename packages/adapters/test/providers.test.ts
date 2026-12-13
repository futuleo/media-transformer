import assert from "node:assert/strict";
import test from "node:test";
import { createChatProvider } from "../src/providers.js";

test("creates the openai-compatible provider by contract name", () => {
  const provider = createChatProvider("openai-compatible");
  assert.equal(provider.name, "openai-compatible");
});

test("rejects unknown provider names", () => {
  assert.throws(() => createChatProvider("openai"), /Unknown provider: openai/);
});
