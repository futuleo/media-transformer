import dataset from "./fixtures/dataset-v3.json" with { type: "json" };

export function promptVars(fixture) {
  return {
    fixtureId: fixture.id,
    format: fixture.format,
    goal: fixture.goal,
    requiredSection: fixture.requiredSection,
    durationSeconds: fixture.durationSeconds,
    navigationContext: fixture.navigationContext ?? "",
    evidenceCatalog: fixture.evidenceCatalog,
  };
}

export default function cases() {
  return dataset.fixtures.map((fixture) => ({
    description: fixture.id,
    vars: promptVars(fixture),
  }));
}
