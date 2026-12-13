import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const fixturePath = path.join(root, "evals/fixtures/dataset-v2.json");
const thresholdPath = path.join(root, "evals/config/thresholds.json");
const modelPath = path.join(root, "evals/config/models.json");
const promptPath = path.join(root, "evals/prompts/grounded-output-v1.txt");
const promptfooResultPath = path.join(root, "evals/results/promptfoo-ci.json");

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
if (
  !models.providers.some(
    (provider) => provider.kind === "local" && provider.externalTraffic === false,
  )
) {
  fail("Local provider model case is missing");
}
if (
  !models.providers.some(
    (provider) => provider.externalTraffic === true && provider.optInEnvironment,
  )
) {
  fail("Explicit external provider opt-in metadata is missing");
}

for (const test of fixture.fixtures) {
  if (!allowedFormats.has(test.format)) fail(`${test.id}: unsupported format ${test.format}`);
  if (!test.goal) fail(`${test.id}: missing goal`);
  if (!test.requiredEvidenceIds?.length) fail(`${test.id}: missing evidence requirements`);
  if (!test.unsupportedClaimText) fail(`${test.id}: missing hallucination label`);
  if (!test.requiredSection) fail(`${test.id}: missing section profile`);
  if (!test.expectedOutput) fail(`${test.id}: missing exact or semantic expected output`);
  if (!test.semanticLabels?.length) fail(`${test.id}: missing semantic labels`);
  if (!test.structuredMatch) fail(`${test.id}: missing structured match labels`);
  if (!["exact", "semantic"].includes(test.matchType))
    fail(`${test.id}: unsupported match type ${test.matchType}`);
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

if (thresholds.exactMatchRate !== 1) fail("exact match threshold must remain 100%");
if (thresholds.semanticMatchRate !== 1) fail("semantic match threshold must remain 100%");
if (thresholds.structuredMatchRate !== 1) fail("structured match threshold must remain 100%");
if (thresholds.formatMatchRate !== 1) fail("format match threshold must remain 100%");
if (thresholds.endToEndPassRate !== 1) fail("end-to-end pass threshold must remain 100%");
if (thresholds.validJsonRate !== 1) fail("valid JSON threshold must remain 100%");
if (thresholds.evidenceCoverageRate !== 1) fail("evidence coverage threshold must remain 100%");
if (thresholds.invalidCitationRateMaximum !== 0)
  fail("invalid citation threshold must remain zero");
if (thresholds.invalidTimestampRateMaximum !== 0)
  fail("invalid timestamp threshold must remain zero");
if (thresholds.unsupportedClaimRateMaximum !== 0) fail("hallucination threshold must remain zero");
if (thresholds.sectionCompletenessRate !== 1)
  fail("section completeness threshold must remain 100%");

if (!fs.existsSync(promptfooResultPath)) {
  fail("Promptfoo result export is missing");
} else {
  const promptfoo = JSON.parse(fs.readFileSync(promptfooResultPath, "utf8"));
  const rows = promptfoo.results?.results ?? promptfoo.results ?? [];
  if (!Array.isArray(rows) || rows.length === 0) fail("Promptfoo returned no test results");
  if (rows.length !== fixture.fixtures.length) {
    fail(
      `Promptfoo returned ${rows.length} test results; fixture dataset has ${fixture.fixtures.length}`,
    );
  }

  const fixtureByFormat = new Map(fixture.fixtures.map((test) => [test.format, test]));
  for (const row of rows) {
    const vars = row.testCase?.vars ?? row.vars ?? {};
    const expected = fixtureByFormat.get(String(vars.format ?? ""));
    if (!expected) {
      fail(`Promptfoo result has unknown or missing format: ${vars.format ?? "missing"}`);
      continue;
    }
    if (String(vars.requiredSection ?? "") !== expected.requiredSection) {
      fail(`${expected.id}: Promptfoo requiredSection does not match the fixture`);
    }
    if (String(vars.goal ?? "") !== expected.goal) {
      fail(`${expected.id}: Promptfoo goal does not match the fixture`);
    }
    if (Number(vars.durationSeconds) !== expected.durationSeconds) {
      fail(`${expected.id}: Promptfoo duration does not match the fixture`);
    }
    if (String(vars.evidenceCatalog ?? "") !== expected.evidenceCatalog) {
      fail(`${expected.id}: Promptfoo evidence catalog does not match the fixture`);
    }
    if (String(vars.unsupportedClaimText ?? "") !== expected.unsupportedClaimText) {
      fail(`${expected.id}: Promptfoo unsupported claim does not match the fixture`);
    }
    const promptRequiredIds = Array.isArray(vars.requiredEvidenceIds)
      ? vars.requiredEvidenceIds
      : String(vars.requiredEvidenceIds ?? "")
          .split(/[,\s]+/)
          .filter(Boolean);
    if (JSON.stringify(promptRequiredIds) !== JSON.stringify(expected.requiredEvidenceIds)) {
      fail(`${expected.id}: Promptfoo evidence requirements do not match the fixture`);
    }
  }

  const passCount = rows.filter((row) => row.success === true).length;
  const testPassRate = rows.length === 0 ? 0 : passCount / rows.length;
  if (testPassRate < thresholds.minimumTestPassRate) {
    fail(`Promptfoo pass rate ${testPassRate} is below ${thresholds.minimumTestPassRate}`);
  }

  let validJsonCount = 0;
  let evidenceCoverageCount = 0;
  let unsupportedClaimCount = 0;
  let invalidCitationCount = 0;
  let invalidTimestampCount = 0;
  let sectionCompletenessCount = 0;
  let exactMatchCount = 0;
  let semanticMatchCount = 0;
  let structuredMatchCount = 0;
  let formatMatchCount = 0;
  let endToEndPassCount = 0;
  const exactFixtureCount = fixture.fixtures.filter((test) => test.matchType === "exact").length;
  const semanticFixtureCount = fixture.fixtures.filter(
    (test) => test.matchType === "semantic",
  ).length;

  for (const row of rows) {
    const output = String(row.response?.output ?? "");
    const vars = row.testCase?.vars ?? row.vars ?? {};
    const fixtureId = String(vars.fixtureId ?? "");
    const fixtureDefinition =
      fixture.fixtures.find((test) => test.id === fixtureId) ??
      fixture.fixtures.find((test) => test.format === vars.format);
    if (!fixtureDefinition) continue;
    if (row.success === true) endToEndPassCount += 1;
    let parsed;
    try {
      parsed = JSON.parse(
        output
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/```$/, "")
          .trim(),
      );
      validJsonCount += 1;
    } catch {
      parsed = null;
    }
    if (!parsed || !Array.isArray(parsed.sections) || parsed.sections.length === 0) continue;

    if (
      fixtureDefinition.matchType === "exact" &&
      JSON.stringify(parsed) === JSON.stringify(fixtureDefinition.expectedOutput)
    ) {
      exactMatchCount += 1;
    }
    if (fixtureDefinition.matchType === "semantic") {
      const outputText = JSON.stringify(parsed).toLowerCase();
      if (
        fixtureDefinition.semanticLabels.every((label) => outputText.includes(label.toLowerCase()))
      ) {
        semanticMatchCount += 1;
      }
    }

    const structured = fixtureDefinition.structuredMatch;
    const requiredEvidence = structured.requiredEvidenceIds ?? [];
    const evidenceIds = parsed.sections.flatMap((section) =>
      Array.isArray(section.evidence_ids) ? section.evidence_ids : [],
    );
    if (
      parsed.sections.length === structured.sectionCount &&
      parsed.sections.some(
        (section) =>
          String(section.title).toLowerCase() === String(structured.requiredTitle).toLowerCase(),
      ) &&
      requiredEvidence.every((id) => evidenceIds.includes(id))
    ) {
      structuredMatchCount += 1;
    }

    if (
      parsed.sections.some(
        (section) =>
          String(section.title).toLowerCase() ===
          String(fixtureDefinition.requiredSection).toLowerCase(),
      )
    ) {
      formatMatchCount += 1;
    }

    const validIds = new Set(String(vars.evidenceCatalog ?? "").match(/ev:\d+/g) ?? []);
    const hasEmptyEvidenceSection = parsed.sections.some(
      (section) => !Array.isArray(section.evidence_ids) || section.evidence_ids.length === 0,
    );
    if (hasEmptyEvidenceSection) {
      invalidCitationCount += 1;
    }
    if (evidenceIds.some((id) => !validIds.has(id))) {
      invalidCitationCount += 1;
    }

    const duration = Number(vars.durationSeconds);
    for (const section of parsed.sections) {
      const timestamps = String(section.content).matchAll(
        /(\d+(?:\.\d+)?)\s*(?:-|–)\s*(\d+(?:\.\d+)?)\s*s\b/g,
      );
      for (const [, startText, endText] of timestamps) {
        const start = Number(startText);
        const end = Number(endText);
        if (start < 0 || end > duration || start > end) invalidTimestampCount += 1;
      }
    }

    if (
      vars.unsupportedClaimText &&
      output.toLowerCase().includes(String(vars.unsupportedClaimText).toLowerCase())
    ) {
      unsupportedClaimCount += 1;
    }

    const requiredSection = String(vars.requiredSection ?? "").toLowerCase();
    const hasRequiredSection =
      requiredSection &&
      parsed.sections.some(
        (section) =>
          typeof section.title === "string" &&
          section.title.trim().toLowerCase() === requiredSection,
      );
    if (
      parsed.sections.every(
        (section) =>
          typeof section.title === "string" &&
          typeof section.content === "string" &&
          Array.isArray(section.evidence_ids) &&
          section.evidence_ids.length > 0,
      )
    ) {
      if (!requiredSection || hasRequiredSection) sectionCompletenessCount += 1;
    }
    const requiredIds = Array.isArray(vars.requiredEvidenceIds)
      ? vars.requiredEvidenceIds
      : String(vars.requiredEvidenceIds ?? "")
          .split(/[,\s]+/)
          .filter(Boolean);
    if (requiredIds.every((id) => evidenceIds.includes(id))) {
      evidenceCoverageCount += 1;
    }
  }

  const validJsonRate = rows.length === 0 ? 0 : validJsonCount / rows.length;
  const evidenceCoverageRate = rows.length === 0 ? 0 : evidenceCoverageCount / rows.length;
  const unsupportedClaimRate = rows.length === 0 ? 0 : unsupportedClaimCount / rows.length;
  const invalidCitationRate = rows.length === 0 ? 0 : invalidCitationCount / rows.length;
  const invalidTimestampRate = rows.length === 0 ? 0 : invalidTimestampCount / rows.length;
  const sectionCompletenessRate = rows.length === 0 ? 0 : sectionCompletenessCount / rows.length;
  const exactMatchRate = exactFixtureCount === 0 ? 1 : exactMatchCount / exactFixtureCount;
  const semanticMatchRate =
    semanticFixtureCount === 0 ? 1 : semanticMatchCount / semanticFixtureCount;
  const structuredMatchRate = rows.length === 0 ? 0 : structuredMatchCount / rows.length;
  const formatMatchRate = rows.length === 0 ? 0 : formatMatchCount / rows.length;
  const endToEndPassRate = rows.length === 0 ? 0 : endToEndPassCount / rows.length;

  if (exactMatchRate < thresholds.exactMatchRate)
    fail(`exact match rate ${exactMatchRate} is below ${thresholds.exactMatchRate}`);
  if (semanticMatchRate < thresholds.semanticMatchRate)
    fail(`semantic match rate ${semanticMatchRate} is below ${thresholds.semanticMatchRate}`);
  if (structuredMatchRate < thresholds.structuredMatchRate)
    fail(`structured match rate ${structuredMatchRate} is below ${thresholds.structuredMatchRate}`);
  if (formatMatchRate < thresholds.formatMatchRate)
    fail(`format match rate ${formatMatchRate} is below ${thresholds.formatMatchRate}`);
  if (endToEndPassRate < thresholds.endToEndPassRate)
    fail(`end-to-end pass rate ${endToEndPassRate} is below ${thresholds.endToEndPassRate}`);
  if (validJsonRate < thresholds.validJsonRate)
    fail(`valid JSON rate ${validJsonRate} is below ${thresholds.validJsonRate}`);
  if (evidenceCoverageRate < thresholds.evidenceCoverageRate)
    fail(
      `evidence coverage rate ${evidenceCoverageRate} is below ${thresholds.evidenceCoverageRate}`,
    );
  if (unsupportedClaimRate > thresholds.unsupportedClaimRateMaximum)
    fail(
      `unsupported claim rate ${unsupportedClaimRate} exceeds ${thresholds.unsupportedClaimRateMaximum}`,
    );
  if (invalidCitationRate > thresholds.invalidCitationRateMaximum)
    fail(
      `invalid citation rate ${invalidCitationRate} exceeds ${thresholds.invalidCitationRateMaximum}`,
    );
  if (invalidTimestampRate > thresholds.invalidTimestampRateMaximum)
    fail(
      `invalid timestamp rate ${invalidTimestampRate} exceeds ${thresholds.invalidTimestampRateMaximum}`,
    );
  if (sectionCompletenessRate < thresholds.sectionCompletenessRate)
    fail(
      `section completeness rate ${sectionCompletenessRate} is below ${thresholds.sectionCompletenessRate}`,
    );

  console.log(
    `Promptfoo metrics: exactMatch=${exactMatchRate}, semanticMatch=${semanticMatchRate}, structuredMatch=${structuredMatchRate}, formatMatch=${formatMatchRate}, endToEnd=${endToEndPassRate}, validJson=${validJsonRate}, evidenceCoverage=${evidenceCoverageRate}, unsupportedClaims=${unsupportedClaimRate}, invalidCitations=${invalidCitationRate}, invalidTimestamps=${invalidTimestampRate}, sectionCompleteness=${sectionCompletenessRate}`,
  );
}

if (failures > 0) {
  console.error(`Eval quality gate failed with ${failures} violation(s).`);
  process.exit(1);
}

console.log(
  `Eval quality gate passed: ${fixture.fixtures.length} fixtures; threshold policy v${thresholds.version}.`,
);
