function parseJson(output) {
  const text = String(output).replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  return JSON.parse(text);
}

function assertGroundedOutput(output, context) {
  const vars = context.vars;
  const data = parseJson(output);
  if (!data || !Array.isArray(data.sections)) {
    throw new Error("Output must contain a sections array");
  }
  if (data.sections.length === 0) {
    throw new Error("Output must contain at least one section");
  }

  const validIds = new Set(
    String(vars.evidenceCatalog).match(/ev:\d+/g) ?? [],
  );
  const evidenceIds = data.sections.flatMap((section) =>
    Array.isArray(section.evidence_ids) ? section.evidence_ids : [],
  );
  if (evidenceIds.length === 0) {
    throw new Error("Output must include evidence IDs");
  }
  for (const id of evidenceIds) {
    if (!validIds.has(id)) throw new Error(`Invalid evidence citation: ${id}`);
  }

  const requiredIds = String(vars.requiredEvidenceIds ?? "")
    .split(/[,\s]+/)
    .filter(Boolean);
  for (const requiredId of requiredIds) {
    if (!evidenceIds.includes(requiredId)) {
      throw new Error(`Missing required evidence ID: ${requiredId}`);
    }
  }

  const duration = Number(vars.durationSeconds);
  for (const section of data.sections) {
    const timestamps = String(section.content).matchAll(
      /(\d+(?:\.\d+)?)\s*(?:-|–)\s*(\d+(?:\.\d+)?)\s*s\b/g,
    );
    for (const [, startText, endText] of timestamps) {
      const start = Number(startText);
      const end = Number(endText);
      if (start < 0 || end > duration || start > end) {
        throw new Error(`Invalid timestamp range: ${startText}-${endText}s`);
      }
    }
  }

  const text = JSON.stringify(data).toLowerCase();
  if (vars.unsupportedClaimText && text.includes(vars.unsupportedClaimText.toLowerCase())) {
    throw new Error("Output contains a fixture-labeled unsupported claim");
  }

  for (const section of data.sections) {
    if (typeof section.title !== "string" || typeof section.content !== "string") {
      throw new Error("Each section requires string title and content fields");
    }
    if (!Array.isArray(section.evidence_ids)) {
      throw new Error("Each section requires an evidence_ids array");
    }
    if (section.evidence_ids.length === 0) {
      throw new Error("Each section requires at least one evidence ID");
    }
  }

  if (vars.requiredSection) {
    const requiredSection = String(vars.requiredSection).toLowerCase();
    const hasRequiredSection = data.sections.some((section) =>
      typeof section.title === "string"
      && section.title.trim().toLowerCase() === requiredSection,
    );
    if (!hasRequiredSection) {
      throw new Error(`Missing required section: ${vars.requiredSection}`);
    }
  }

  if (vars.expectedOutputJson) {
    const expected = JSON.parse(String(vars.expectedOutputJson));
    const canonical = (value) => JSON.stringify(value);
    if (vars.matchType === "exact" && canonical(data) !== canonical(expected)) {
      throw new Error("Output does not exactly match the fixture expected output");
    }
    if (vars.matchType === "semantic") {
      const labels = String(vars.semanticLabels ?? "")
        .split(/,/)
        .map((label) => label.trim().toLowerCase())
        .filter(Boolean);
      const outputText = JSON.stringify(data).toLowerCase();
      for (const label of labels) {
        if (!outputText.includes(label)) {
          throw new Error(`Output missing semantic label: ${label}`);
        }
      }
    }
  }
  return true;
}

module.exports = assertGroundedOutput;
