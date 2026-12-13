import { isDeepStrictEqual } from "node:util";
import dataset from "./fixtures/dataset-v3.json" with { type: "json" };
import { parseCatalog, timestampRanges } from "./catalog.mjs";

function normalized(text) {
  return ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

export function evaluateOutput(output, fixture) {
  let data;
  let validJsonRate = false;
  try {
    if (typeof output === "string") {
      data = JSON.parse(output);
      validJsonRate = true;
    }
  } catch {
    // Invalid JSON fails the JSON, schema, and format assertions below.
  }

  const section = data?.sections?.[0];
  const ids = Array.isArray(section?.evidence_ids) ? section.evidence_ids : [];
  const content = typeof section?.content === "string" ? section.content : "";
  const catalog = parseCatalog(fixture.evidenceCatalog, fixture.durationSeconds);
  const sectionCompletenessRate =
    typeof section?.title === "string" &&
    !!section.title.trim() &&
    !!content.trim() &&
    ids.length > 0;
  const formatMatchRate = section?.title === fixture.requiredSection;
  const invalidCitationRateMaximum =
    ids.length === 0 || new Set(ids).size !== ids.length || ids.some((id) => !catalog.has(id));
  const evidenceCoverageRate = fixture.requiredEvidenceIds.every((id) => ids.includes(id));
  const invalidTimestampRateMaximum = timestampRanges(content).some(
    ([start, end]) =>
      start > end ||
      !ids.some((id) => {
        const range = catalog.get(id);
        return range && start >= range.start && end <= range.end;
      }),
  );
  const contentText = normalized(content);
  const withoutRebuttals = (fixture.acceptedRebuttals ?? []).reduce(
    (text, rebuttal) => text.replaceAll(normalized(rebuttal), " | "),
    contentText,
  );
  const unsupportedClaimRateMaximum = fixture.unsupportedClaims.some((claim) =>
    withoutRebuttals.includes(normalized(claim)),
  );

  return {
    validJsonRate,
    sectionCompletenessRate,
    formatMatchRate,
    evidenceCoverageRate,
    invalidCitationRateMaximum,
    invalidTimestampRateMaximum,
    unsupportedClaimRateMaximum,
    structuredMatchRate:
      !!section &&
      Object.keys(data).length === 1 &&
      Array.isArray(data.sections) &&
      data.sections.length === 1 &&
      Object.keys(section).sort().join(",") === "content,evidence_ids,title" &&
      sectionCompletenessRate &&
      formatMatchRate &&
      evidenceCoverageRate &&
      !invalidCitationRateMaximum,
    ...(fixture.exactContent !== undefined && {
      exactMatchRate:
        content === fixture.exactContent && isDeepStrictEqual(ids, fixture.requiredEvidenceIds),
    }),
    ...(fixture.semanticLabels && {
      semanticMatchRate: fixture.semanticLabels.every((alternatives) =>
        alternatives.some((label) => contentText.includes(normalized(label))),
      ),
    }),
  };
}

export function groundingAssertionResult(metrics) {
  const failures = Object.entries(metrics)
    .filter(([metric, matched]) => matched === metric.endsWith("Maximum"))
    .map(([metric]) => metric);
  return {
    pass: failures.length === 0,
    score: failures.length ? 0 : 1,
    reason: failures.join(", "),
  };
}

export default function assertGroundedOutput(output, context) {
  const fixture = dataset.fixtures.find(({ id }) => id === context.vars.fixtureId);
  if (!fixture) throw new Error(`Unknown fixture: ${context.vars.fixtureId}`);
  return groundingAssertionResult(evaluateOutput(output, fixture));
}
