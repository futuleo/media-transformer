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

test("Upload panel imports YouTube URLs with workspace and rights context", () => {
  const panel = readFileSync(join(process.cwd(), "src/features/upload/ui/UploadPanel.tsx"), "utf8");
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");
  assert.match(panel, /workspaceId/);
  assert.match(panel, /rightsConfirmed/);
  assert.match(panel, /mediaApi\.importUrl/);
  assert.match(page, /workspaceId=\{selectedWorkspaceId\}/);
  assert.match(api, /\/media\/url/);
});

test("Upload and job controls expose explicit rights and workspace-scoped actions", () => {
  const panel = readFileSync(join(process.cwd(), "src/features/upload/ui/UploadPanel.tsx"), "utf8");
  const jobConfig = readFileSync(
    join(process.cwd(), "src/features/job-config/ui/JobConfig.tsx"),
    "utf8",
  );
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");

  assert.match(panel, /!rightsConfirmed/);
  assert.match(jobConfig, /provider/);
  assert.match(jobConfig, /mediaSelected/);
  assert.match(page, /mediaApi\.cancelJob/);
  assert.match(page, /mediaApi\.retryJob/);
  assert.match(api, /\/jobs\/\$\{id\}\/cancel/);
  assert.match(api, /\/jobs\/\$\{id\}\/retry/);
});

test("Job UI loads providers and requires explicit external traffic acknowledgement", () => {
  const jobConfig = readFileSync(
    join(process.cwd(), "src/features/job-config/ui/JobConfig.tsx"),
    "utf8",
  );
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");
  assert.match(jobConfig, /providers\.map/);
  assert.match(jobConfig, /externalTrafficAcknowledged/);
  assert.match(page, /listProviders/);
  assert.match(api, /listProviders/);
});

test("External provider retry requires explicit acknowledgement", () => {
  const viewer = readFileSync(
    join(process.cwd(), "src/widgets/transcript-viewer/ui/TranscriptViewer.tsx"),
    "utf8",
  );
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  assert.match(viewer, /retryExternalAcknowledged|externalTrafficAcknowledged/);
  assert.match(
    viewer,
    /disabled=\{busy \|\| \(externalProvider && !externalTrafficAcknowledged\)\}/,
  );
  assert.match(page, /retryExternalAcknowledged/);
});

test("Retry result selects the new job", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  assert.match(page, /setSelectedJobId\(retried\.id\)/);
  assert.match(page, /retriedJobId \?\? selectedJobId/);
  assert.match(page, /setRetryExternalAcknowledged\(false\)/);
});

test("Source selection and external providers remain acknowledgement-aware", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const jobConfig = readFileSync(
    join(process.cwd(), "src/features/job-config/ui/JobConfig.tsx"),
    "utf8",
  );
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");

  assert.match(page, /externalTrafficAcknowledged/);
  assert.match(jobConfig, /externalTrafficAcknowledged/);
  assert.match(api, /retryJob[\s\S]*externalTrafficAcknowledged/);
  assert.match(page, /retryExternalAcknowledged/);
  assert.match(page, /setExternalTrafficAcknowledged\(false\)/);
  assert.match(page, /setRetryExternalAcknowledged\(false\)/);
  assert.match(page, /setSelectedJobId\(retried\.id\)/);
  assert.match(api, /listProviders/);
});

test("Admin UI offers stable source types and contextual workspace/source management", () => {
  const panel = readFileSync(join(process.cwd(), "src/features/upload/ui/UploadPanel.tsx"), "utf8");
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  assert.match(panel, /Paste text/);
  assert.match(panel, /PDF document/);
  assert.match(panel, /YouTube URL/);
  assert.match(panel, /Local file/);
  assert.match(page, /Manage workspace/);
  assert.match(page, /Manage source/);
  assert.doesNotMatch(page, /placeholder="New workspace"/);
  assert.doesNotMatch(page, /placeholder="New source"/);
});

test("Workspace and source rename/remove preserve workspace-scoped API routes", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");
  assert.match(page, /mediaApi\.updateWorkspace/);
  assert.match(page, /mediaApi\.deleteWorkspace/);
  assert.match(page, /mediaApi\.updateSource/);
  assert.match(page, /mediaApi\.deleteSource/);
  assert.match(api, /method: "PATCH"/);
  assert.match(api, /method: "DELETE"/);
});

test("Workspace and source selection changes avoid stale detail state", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  assert.match(page, /setSelectedJobId\(null\)/);
  assert.match(page, /setDetail\(null\)/);
  assert.match(page, /setSelectedMediaId\(nextSource\?\.mediaId \?\? null\)/);
  assert.match(page, /await refreshJobs\(\)/);
});

test("Admin UI exposes compact smoke-test readiness checks", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const status = readFileSync(
    join(process.cwd(), "src/widgets/system-status/ui/SystemStatus.tsx"),
    "utf8",
  );
  assert.match(page, /Base recording/);
  assert.match(page, /API & provider/);
  assert.match(page, /Source import/);
  assert.match(page, /Job execution/);
  assert.match(page, /Evidence & output/);
  assert.match(status, /Retry checks/);
  assert.match(status, /aria-live="polite"/);
});

test("Readiness checks propagate job failures and guard stale workspace data", () => {
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const status = readFileSync(
    join(process.cwd(), "src/widgets/system-status/ui/SystemStatus.tsx"),
    "utf8",
  );
  assert.match(page, /refreshJobs\(true\)/);
  assert.match(page, /job\.status === "failed"/);
  assert.match(page, /workspaceAtRequest === selectedWorkspaceRef\.current/);
  assert.match(page, /setMedia\(\[\]\)/);
  assert.match(status, /<summary role="status" aria-live="polite"/);
});
