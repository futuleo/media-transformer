import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const fixturePath = path.join(root, "evals/fixtures/dataset-v1.json");
const thresholdPath = path.join(root, "evals/config/thresholds.json");
const modelPath = path.join(root, "evals/config/models.json");
const promptPath = path.join(root, "evals/prompts/grounded-output-v1.txt");

const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
const thresholds = JSON.parse(fs.readFileSync(thresholdPath, "utf8"));
const models = JSON.parse(fs.readFileSync(modelPath, "utf8"));

const allowedFormats = new Set(["summary", "presentation", "checklist", "training", "research"]);
let failures = 0;

function fail(message) {
  failures += 1;
  console.error(`FAIL: ${message}`);
}

if (fixture.privateMedia !== false) fail("Private media is prohibited in eval fixtures");
if (fixture.license !== "synthetic") fail("Fixture dataset must be synthetic or licensed");
if (!fs.readFileSync(promptPath, "utf8").includes("Return JSON only")) {
  fail("Grounded prompt contract is missing strict JSON output");
}
if (models.prompt.id !== "grounded-output-v1") fail("Prompt metadata is not registered");
if (models.dataset.path !== fixturePath.replace(`${root}/`, "")) {
  fail("Dataset metadata path does not match the fixture");
}
if (!models.providers.some((provider) => provider.kind === "local" && provider.externalTraffic === false)) {
  fail("Local provider model case is missing");
}
if (!models.providers.some((provider) => provider.externalTraffic === true && provider.optInEnvironment)) {
  fail("Explicit external provider opt-in metadata is missing");
}

for (const test of fixture.fixtures) {
  if (!allowedFormats.has(test.format)) fail(`${test.id}: unsupported format ${test.format}`);
  if (!test.goal) fail(`${test.id}: missing goal`);
  if (!test.requiredEvidenceIds?.length) fail(`${test.id}: missing evidence requirements`);
  if (!test.unsupportedClaimText) fail(`${test.id}: missing hallucination label`);
  if (!test.requiredSection) fail(`${test.id}: missing section profile`);
  if (!test.evidenceCatalog.includes(`[ev:`)) fail(`${test.id}: missing evidence catalog`);

  const duration = test.durationSeconds;
  const ranges = [...test.evidenceCatalog.matchAll(/(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)s/g)];
  if (ranges.length === 0) fail(`${test.id}: no timestamp ranges`);
  for (const [, start, end] of ranges) {
    if (Number(start) < 0 || Number(end) > duration || Number(start) > Number(end)) {
      fail(`${test.id}: timestamp outside duration or reversed`);
    }
  }

  for (const id of test.requiredEvidenceIds) {
    if (!test.evidenceCatalog.includes(id)) fail(`${test.id}: evidence requirement ${id} absent`);
  }
}

if (thresholds.validJsonRate !== 1) fail("valid JSON threshold must remain 100%");
if (thresholds.evidenceCoverageRate !== 1) fail("evidence coverage threshold must remain 100%");
if (thresholds.invalidCitationRateMaximum !== 0) fail("invalid citation threshold must remain zero");
if (thresholds.invalidTimestampRateMaximum !== 0) fail("invalid timestamp threshold must remain zero");
if (thresholds.unsupportedClaimRateMaximum !== 0) fail("hallucination threshold must remain zero");
if (thresholds.sectionCompletenessRate !== 1) fail("section completeness threshold must remain 100%");

if (failures > 0) {
  console.error(`Eval quality gate failed with ${failures} violation(s).`);
  process.exit(1);
}

console.log(`Eval quality gate passed: ${fixture.fixtures.length} fixtures; threshold policy v${thresholds.version}.`);
