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

test("RAG UI exposes text/PDF ingest and source-scoped evidence preview", () => {
  const panel = readFileSync(join(process.cwd(), "src/features/upload/ui/UploadPanel.tsx"), "utf8");
  const page = readFileSync(join(process.cwd(), "src/pages/admin/ui/AdminPage.tsx"), "utf8");
  const api = readFileSync(join(process.cwd(), "src/shared/api/mediaApi.ts"), "utf8");
  assert.match(panel, /Text/);
  assert.match(panel, /PDF/);
  assert.match(panel, /rightsConfirmed/);
  assert.match(page, /RAG context preview/);
  assert.match(page, /Source scope|RAG source scope/);
  assert.match(page, /charStart|Char/);
  assert.match(page, /Page/);
  assert.match(api, /sources\/text/);
  assert.match(api, /sources\/pdf/);
  assert.match(api, /rag\/preview/);
  assert.match(page, /Retrieved chunks/);
  assert.match(page, /section summaries|final overview/);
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
