import assert from "node:assert/strict";
import test from "node:test";
import dataset from "./fixtures/dataset-v3.json" with { type: "json" };
import policy from "./config/thresholds.json" with { type: "json" };
import { evaluateOutput } from "./assertions.mjs";
import { promptVars } from "./cases.mjs";
import { checkGate } from "./gate.mjs";

const [exact, semantic] = dataset.fixtures;
const output = (fixture, content, ids = fixture.requiredEvidenceIds) =>
  JSON.stringify({ sections: [{ evidence_ids: ids, content, title: fixture.requiredSection }] });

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
  const fixture = dataset.fixtures.find(({ id }) => id === "summary-progressive-provenance");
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

test("timestamp mentions must fall inside a cited range, not just within the media", () => {
  for (const [range, invalid] of [
    ["12.0-18.5s", false],
    ["1.0-2.0s", true],
    ["-1.0-18.5s", true],
    ["12.0-18.6s", true],
    ["18.5-12.0s", true],
  ]) {
    const metrics = evaluateOutput(output(exact, `${exact.exactContent} (${range})`), exact);
    assert.equal(metrics.invalidTimestampRateMaximum, invalid, range);
  }
});

test("gate rejects duplicated fixture rows, missing coverage and outputs that regress despite a runner pass", () => {
  const rows = dataset.fixtures.map((fixture) => ({
    testCase: { vars: promptVars(fixture) },
    provider: { id: "deterministic-evidence" },
    success: true,
    response: {
      output: output(
        fixture,
        fixture.exactContent ?? fixture.semanticLabels.map(([phrase]) => phrase).join(". "),
      ),
    },
  }));
  assert.deepEqual(checkGate(dataset, policy, rows).violations, []);
  assert.throws(() => checkGate(dataset, policy, [...rows.slice(0, -1), rows[0]]), /duplicate/);
  const reduced = { ...dataset, fixtures: dataset.fixtures.slice(0, -1) };
  assert.match(
    checkGate(reduced, policy, rows.slice(0, -1)).violations.join("\n"),
    /semanticMatchRate: 3 samples/,
  );

  rows[0].response.output = output(exact, exact.unsupportedClaims[0], ["ev:99999"]);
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
