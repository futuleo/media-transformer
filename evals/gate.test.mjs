import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import dataset from "./fixtures/dataset-v3.json" with { type: "json" };
import policy from "./config/thresholds.json" with { type: "json" };
import { evaluateOutput, groundingAssertionResult } from "./assertions.mjs";
import { promptVars } from "./cases.mjs";
import { checkGate } from "./gate.mjs";

const [exact, semantic] = dataset.fixtures;
const progressive = dataset.fixtures.find(({ id }) => id === "summary-progressive-provenance");
const output = (fixture, content, ids = fixture.requiredEvidenceIds) =>
  JSON.stringify({ sections: [{ evidence_ids: ids, content, title: fixture.requiredSection }] });
const gradingResult = (text, fixture) => ({
  componentResults: [
    {
      assertion: { type: "javascript", value: "file://assertions.mjs" },
      ...groundingAssertionResult(evaluateOutput(text, fixture)),
    },
  ],
});

test("exact comparison ignores JSON key order but not wording or citation order", () => {
  const fixture = dataset.fixtures.find(({ id }) => id === "checklist-long-exact");
  assert.equal(evaluateOutput(output(fixture, fixture.exactContent), fixture).exactMatchRate, true);
  assert.equal(
    evaluateOutput(output(fixture, `${fixture.exactContent} `), fixture).exactMatchRate,
    false,
  );
  const reversed = output(fixture, fixture.exactContent, fixture.requiredEvidenceIds.toReversed());
  assert.equal(evaluateOutput(reversed, fixture).exactMatchRate, false);
});

test("semantic labels accept a paraphrase but must appear in content as complete phrases", () => {
  assert.equal(
    evaluateOutput(output(semantic, "The demonstration is underway."), semantic).semanticMatchRate,
    true,
  );
  const wrongContent = output(semantic, "A demography seminar has begun.");
  assert.equal(evaluateOutput(wrongContent, semantic).semanticMatchRate, false);
});

test("assertions reject malformed output, unsupported claims and citations", () => {
  const fixture = progressive;
  assert.equal(evaluateOutput("```json\n{}\n```", fixture).validJsonRate, false);
  assert.equal(evaluateOutput('{"sections":[null]}', fixture).structuredMatchRate, false);
  const unsupported = output(fixture, "The launch was approved!", ["ev:99999"]);
  const metrics = evaluateOutput(unsupported, fixture);
  assert.equal(metrics.structuredMatchRate, false);
  assert.equal(metrics.evidenceCoverageRate, false);
  assert.equal(metrics.invalidCitationRateMaximum, true);
  assert.equal(metrics.unsupportedClaimRateMaximum, true);

  const withExtraSection = JSON.parse(output(exact, exact.exactContent));
  withExtraSection.sections.push(withExtraSection.sections[0]);
  assert.equal(evaluateOutput(JSON.stringify(withExtraSection), exact).structuredMatchRate, false);
});

test("summary provenance allows a labeled rebuttal but flags a separate affirmative contradiction", () => {
  const grounded = "The team chose a small pilot and deferred the launch pending pilot feedback.";
  const rebuttal = `${grounded} It is false that the launch was approved.`;
  const grade = (content) => evaluateOutput(output(progressive, content), progressive);
  assert.equal(grade(rebuttal).unsupportedClaimRateMaximum, false);
  assert.equal(
    grade(`${rebuttal} The launch received final approval.`).unsupportedClaimRateMaximum,
    true,
  );
  assert.equal(grade(`${rebuttal} The launch was approved.`).unsupportedClaimRateMaximum, true);
});

test("timestamp mentions must fall inside a cited range, not just within the media", () => {
  for (const [range, invalid] of [
    ["12.0-18.5s", false],
    ["00:12–00:18.500", false],
    ["at exactly 18.5 seconds", false],
    ["1.0-2.0s", true],
    ["-1.0-18.5s", true],
    ["12.0-18.6s", true],
    ["18.5-12.0s", true],
    ["00:09–00:10", true],
    ["at 9 seconds", true],
    ["0:00:19.001", true],
  ]) {
    const metrics = evaluateOutput(output(exact, `${exact.exactContent} (${range})`), exact);
    assert.equal(metrics.invalidTimestampRateMaximum, invalid, range);
  }
});

test("gate rejects duplicated fixture rows, missing coverage and outputs that regress despite a runner pass", () => {
  const template = readFileSync(
    new URL("./prompts/grounded-output-v2.txt", import.meta.url),
    "utf8",
  );
  const rows = dataset.fixtures.map((fixture) => {
    const vars = promptVars(fixture);
    const text = output(
      fixture,
      fixture.exactContent ?? fixture.semanticLabels.map(([phrase]) => phrase).join(". "),
    );
    return {
      testCase: { vars },
      prompt: { raw: template.replace(/\{\{(\w+)}}/g, (_, name) => vars[name]) },
      provider: { id: "deterministic-evidence" },
      success: true,
      response: { output: text },
      gradingResult: gradingResult(text, fixture),
    };
  });
  assert.deepEqual(checkGate(dataset, policy, rows).violations, []);
  assert.throws(() => checkGate(dataset, policy, [...rows.slice(0, -1), rows[0]]), /duplicate/);
  const reduced = { ...dataset, fixtures: dataset.fixtures.slice(0, -1) };
  assert.match(
    checkGate(reduced, policy, rows.slice(0, -1)).violations.join("\n"),
    /semanticMatchRate: 3 samples/,
  );

  const promptWithoutProvenanceRule = rows[0].prompt.raw.replace(
    "Do not treat navigation context or earlier summaries as sources.",
    "",
  );
  assert.throws(
    () =>
      checkGate(dataset, policy, [
        { ...rows[0], prompt: { raw: promptWithoutProvenanceRule } },
        ...rows.slice(1),
      ]),
    /missing rendered prompt rule/,
  );

  rows[0].response.output = output(exact, exact.unsupportedClaims[0], ["ev:99999"]);
  rows[0].gradingResult = gradingResult(rows[0].response.output, exact);
  const { violations } = checkGate(dataset, policy, rows);
  for (const metric of [
    "exactMatchRate",
    "unsupportedClaimRateMaximum",
    "invalidCitationRateMaximum",
  ]) {
    assert.ok(
      violations.some((violation) => violation.startsWith(`${metric}:`)),
      metric,
    );
  }
});
