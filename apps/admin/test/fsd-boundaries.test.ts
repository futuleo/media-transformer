import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry)) files.push(path);
  }
  return files;
}

test("React source stays inside the admin package and has no core/adapters boundary leaks", () => {
  const sourceRoot = join(process.cwd(), "src");
  for (const file of sourceFiles(sourceRoot)) {
    const content = readFileSync(file, "utf8");
    assert.doesNotMatch(content, /@media-transformer\/(?:core|adapters)/);
    assert.doesNotMatch(content, /(?:packages|apps)\/(?:core|adapters)\//);
    assert.equal(relative(sourceRoot, file).startsWith(".."), false);
  }
});

test("Admin uses an Outcomes-first navigation with no Sources route", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  assert.match(page, /aria-label="Primary navigation"/);
  assert.match(page, /Outcomes/);
  assert.match(page, /New outcome/);
  assert.match(page, /Active workspace/);
  assert.doesNotMatch(page, /aria-label="Workspace views"[\s\S]*Sources/);
});

test("New Outcome wizard owns source selection and import", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const upload = readFileSync(
    join(process.cwd(), "src/features/upload/ui/UploadPanel.tsx"),
    "utf8",
  );
  assert.match(page, /Choose sources/);
  assert.match(page, /Add a source/);
  assert.match(page, /Configure outcome/);
  assert.match(upload, /YouTube URL/);
  assert.match(upload, /Paste text/);
  assert.match(upload, /PDF document/);
  assert.match(upload, /rightsConfirmed/);
});

test("Outcomes page exposes open, download, delete, and retry/cancel actions", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");
  assert.match(page, /downloadOutcome/);
  assert.match(page, /deleteOutcome/);
  assert.match(page, /cancelOrRetry/);
  assert.match(page, /JobTimeline/);
  assert.match(api, /deleteJob/);
  assert.match(api, /method: "DELETE"/);
});

test("Workspace controls stay in the sidebar and preserve scoped API actions", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");
  assert.match(page, /Active workspace/);
  assert.match(page, /Manage workspace/);
  assert.match(page, /createWorkspace/);
  assert.match(page, /renameWorkspace/);
  assert.match(page, /removeWorkspace/);
  assert.match(api, /updateWorkspace/);
  assert.match(api, /deleteWorkspace/);
});

test("New Outcome setup preserves provider and external traffic acknowledgements", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const jobConfig = readFileSync(
    join(process.cwd(), "src/features/job-config/ui/JobConfig.tsx"),
    "utf8",
  );
  assert.match(page, /createJob/);
  assert.match(page, /externalTrafficAcknowledged/);
  assert.match(jobConfig, /externalTrafficAcknowledged/);
  assert.match(jobConfig, /provider/);
});
