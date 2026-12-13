import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { promptVars } from "./cases.mjs";
import { evaluateOutput } from "./assertions.mjs";
import { parseCatalog } from "./catalog.mjs";

const formats = ["summary", "presentation", "checklist", "training", "research"];
const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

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
    const metrics = {
      promptfooPassRate: row.success === true,
      ...evaluateOutput(row.response?.output, fixture),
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const trackLocally = args.length === 1 && args[0] === "--mlflow";
  assert(args.length === 0 || trackLocally, "Usage: node evals/gate.mjs [--mlflow]");
  const dataset = readJson("./fixtures/dataset-v3.json");
  const models = readJson("./config/models.json");
  const policy = readJson("./config/thresholds.json");
  assert.equal(models.dataset.version, dataset.version);
  assert.equal(models.dataset.path, "evals/fixtures/dataset-v3.json");
  assert.equal(models.prompt.path, "evals/prompts/grounded-output-v2.txt");
  const report = readJson("./results/promptfoo-ci.json");
  const { rates, violations } = checkGate(dataset, policy, report.results?.results);
  console.log("Promptfoo metrics:", JSON.stringify(rates));
  if (violations.length) {
    console.error(`Eval quality gate failed:\n${violations.join("\n")}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Eval quality gate passed: ${dataset.fixtures.length} fixtures; policy v${policy.version}.`,
    );
  }
  if (trackLocally) {
    const { exportGateToMlflow } = await import("./mlflow.mjs");
    try {
      await exportGateToMlflow(models, rates, violations.length === 0);
      console.log("Recorded aggregate gate results in local MLflow.");
    } catch (error) {
      console.error(`Local MLflow export failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
