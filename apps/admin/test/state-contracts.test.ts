import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseOutputSections } from "../src/shared/lib/output.js";
import type { Job } from "../src/shared/types/contracts.js";
import { JobTimeline } from "../src/widgets/job-timeline/ui/JobTimeline.js";

const job: Job = {
  id: "pilot-job",
  mediaId: "pilot-media",
  goal: "Summarize pilot feedback",
  outputFormat: "summary",
  provider: "ollama",
  status: "running",
  progress: 0.42,
  stages: {},
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

test("job timeline distinguishes loading, error, empty and active processing states", () => {
  const render = (props: Partial<Parameters<typeof JobTimeline>[0]>) =>
    renderToStaticMarkup(
      createElement(JobTimeline, {
        jobs: [],
        activeId: null,
        loading: false,
        error: null,
        onSelect: () => {},
        ...props,
      }),
    );
  const loading = render({ loading: true });
  assert.match(loading, /role="status">Loading jobs/);
  assert.doesNotMatch(loading, /No jobs yet/);
  const error = render({ error: "Queue unavailable" });
  assert.match(error, /role="alert">Queue unavailable/);
  assert.doesNotMatch(error, /No jobs yet/);
  assert.match(render({}), /No jobs yet/);
  const active = render({ jobs: [job], activeId: job.id });
  assert.match(active, /job-card is-selected/);
  assert.match(active, /role="progressbar"[^>]*aria-valuenow="42"/);
  assert.doesNotMatch(active, /No jobs yet|Loading jobs/);
});

test("UI exposes output sections only when all evidence links can resolve", () => {
  const section = {
    title: "Pilot",
    content: "Review pilot feedback.",
    evidence_ids: ["ev:pilot:00001"],
  };
  const knownIds = new Set(section.evidence_ids);
  assert.deepEqual(parseOutputSections({ sections: [section] }, knownIds), [section]);
  for (const evidence_ids of [[], ["ev:other-job:00001"]]) {
    const output = { sections: [section, { ...section, evidence_ids }] };
    assert.deepEqual(parseOutputSections(output, knownIds), []);
  }
});
