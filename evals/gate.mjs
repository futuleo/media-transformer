import assert from "node:assert/strict";
import { promptVars } from "./cases.mjs";
import { evaluateOutput, groundingAssertionResult } from "./assertions.mjs";
import { parseCatalog } from "./catalog.mjs";

const formats = ["summary", "presentation", "checklist", "training", "research"];

function assertRenderedPrompt(prompt, fixture) {
  assert.equal(typeof prompt, "string", `${fixture.id}: missing rendered prompt`);
  for (const input of [
    `Format: ${fixture.format}`,
    `Task: ${fixture.goal}`,
    `Section title: ${fixture.requiredSection}`,
    `Media duration seconds: ${fixture.durationSeconds}`,
    `Navigation context (not citable evidence): ${fixture.navigationContext ?? ""}`,
    `Evidence catalog:\n${fixture.evidenceCatalog}`,
  ]) {
    assert(
      prompt.includes(`${input}\n`),
      `${fixture.id}: rendered prompt lost ${input.split(":")[0]}`,
    );
  }
  const instructions = prompt.split("\n\nReturn JSON only")[1]?.replace(/\s+/g, " ");
  for (const rule of [
    "Ground every claim in the catalog, cite the original evidence IDs",
    "use only timestamps supported by the cited evidence",
    "Do not treat navigation context or earlier summaries as sources",
  ]) {
    assert(instructions?.includes(rule), `${fixture.id}: missing rendered prompt rule: ${rule}`);
  }
}

function assertGroundingGrade(grading, outputMetrics, id) {
  const components = grading?.componentResults;
  const matches = Array.isArray(components)
    ? components.filter((component) => component?.assertion?.type === "javascript")
    : [];
  const [actual] = matches;
  const expected = groundingAssertionResult(outputMetrics);
  // Promptfoo can serialize a thrown grader as an ordinary failure. Match the
  // known grader's exact result, not a list of Promptfoo exception messages.
  assert(
    matches.length === 1 &&
      actual.assertion.value === "file://assertions.mjs" &&
      actual.pass === expected.pass &&
      actual.score === expected.score &&
      actual.reason === expected.reason,
    `${id}: invalid JavaScript grounding assertion result`,
  );
}

export function checkGate(dataset, policy, rows) {
  assert.equal(dataset.privateMedia, false, "Private media is prohibited in fixtures");
  assert.equal(dataset.license, "synthetic", "The shared eval dataset must be synthetic");
  const fixtures = new Map(dataset.fixtures.map((fixture) => [fixture.id, fixture]));
  assert.equal(fixtures.size, dataset.fixtures.length, "Fixture IDs must be unique");
  for (const format of formats) {
    assert(
      dataset.fixtures.some((fixture) => fixture.format === format),
      `Missing format: ${format}`,
    );
  }
  for (const fixture of fixtures.values()) {
    assert(
      fixture.id && fixture.goal && fixture.requiredSection && formats.includes(fixture.format),
      `Missing or invalid fixture metadata: ${fixture.id}`,
    );
    assert(
      Number.isFinite(fixture.durationSeconds) && fixture.durationSeconds > 0,
      `${fixture.id}: invalid media duration`,
    );
    const catalog = parseCatalog(fixture.evidenceCatalog, fixture.durationSeconds);
    assert(
      fixture.requiredEvidenceIds?.length &&
        fixture.requiredEvidenceIds.every((id) => catalog.has(id)),
      `${fixture.id}: required evidence IDs must exist in the catalog`,
    );
    assert(
      fixture.unsupportedClaims?.length && fixture.unsupportedClaims.every((claim) => claim.trim()),
      `${fixture.id}: missing unsupported claim labels`,
    );
    assert(
      fixture.exactContent?.trim() ||
        (fixture.semanticLabels?.length &&
          fixture.semanticLabels.every(
            (group) => group.length && group.every((label) => label.trim()),
          )),
      `${fixture.id}: missing exact or semantic expectations`,
    );
  }
  assert(Array.isArray(rows), "Promptfoo result export is missing rows");
  assert.equal(rows.length, fixtures.size, "Expected exactly one Promptfoo row per fixture");

  const seen = new Set();
  const samples = new Map();
  for (const row of rows) {
    const vars = row.testCase?.vars;
    const id = vars?.fixtureId;
    const fixture = fixtures.get(id);
    assert(fixture && !seen.has(id), `Unexpected or duplicate Promptfoo fixture: ${id}`);
    seen.add(id);
    assert.deepEqual(
      vars,
      promptVars(fixture),
      `${id}: Promptfoo vars do not match fixture inputs`,
    );
    assert.equal(row.provider?.id, "deterministic-evidence", `${id}: unexpected provider`);
    assertRenderedPrompt(row.prompt?.raw, fixture);
    const outputMetrics = evaluateOutput(row.response?.output, fixture);
    assertGroundingGrade(row.gradingResult, outputMetrics, id);
    const metrics = {
      promptfooPassRate: row.success === true,
      ...outputMetrics,
    };
    for (const [name, passed] of Object.entries(metrics)) {
      const values = samples.get(name) ?? [];
      values.push({ id, passed });
      samples.set(name, values);
    }
  }
  assert.deepEqual(
    [...samples.keys()].sort(),
    Object.keys(policy.metrics).sort(),
    "Threshold policy and evaluated metrics must agree",
  );
  const violations = [];
  const rates = {};
  for (const [name, threshold] of Object.entries(policy.metrics)) {
    const values = samples.get(name);
    assert(
      Number.isInteger(threshold.minimumSamples) && threshold.minimumSamples > 0,
      `${name}: minimumSamples must be a positive integer`,
    );
    const isMaximum = name.endsWith("Maximum");
    const limit = isMaximum ? threshold.maximum : threshold.minimum;
    assert(Number.isFinite(limit) && limit >= 0 && limit <= 1, `${name}: invalid rate threshold`);
    if (values.length < threshold.minimumSamples) {
      violations.push(
        `${name}: ${values.length} samples; expected at least ${threshold.minimumSamples}`,
      );
    }
    const rate = values.filter(({ passed }) => passed).length / values.length;
    rates[name] = rate;
    if (isMaximum ? rate > limit : rate < limit) {
      const ids = values.filter(({ passed }) => passed === isMaximum).map(({ id }) => id);
      violations.push(`${name}: ${rate} ${isMaximum ? ">" : "<"} ${limit} (${ids.join(", ")})`);
    }
  }
  return { rates, violations };
}
