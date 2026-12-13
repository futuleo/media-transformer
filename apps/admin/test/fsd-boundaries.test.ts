import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry)) files.push(path);
  }
  return files;
}

const sourceRoot = join(process.cwd(), "src");
const LAYERS = ["shared", "entities", "features", "widgets", "pages"];

function importsOf(file: string): string[] {
  const content = readFileSync(file, "utf8");
  return [...content.matchAll(/from\s+"(\.[^"]*)"/g)].map((match) => match[1]);
}

test("React source has no core/adapters boundary leaks", () => {
  for (const file of sourceFiles(sourceRoot)) {
    const content = readFileSync(file, "utf8");
    assert.doesNotMatch(content, /@media-transformer\/(?:core|adapters)/);
    assert.doesNotMatch(content, /(?:packages|apps)\/(?:core|adapters)\//);
  }
});

test("FSD layers only import downward and slices never import sibling slices", () => {
  for (const file of sourceFiles(sourceRoot)) {
    const [layer, slice] = relative(sourceRoot, file).split(sep);
    const layerIndex = LAYERS.indexOf(layer);
    if (layerIndex < 0) continue;
    for (const specifier of importsOf(file)) {
      const target = resolve(dirname(file), specifier);
      const [targetLayer, targetSlice] = relative(sourceRoot, target).split(sep);
      const targetIndex = LAYERS.indexOf(targetLayer);
      if (targetIndex < 0) continue;
      const where = `${relative(sourceRoot, file)} -> ${specifier}`;
      assert.ok(targetIndex <= layerIndex, `Upward import: ${where}`);
      if (targetIndex === layerIndex && layer !== "shared" && layer !== "pages") {
        assert.equal(targetSlice, slice, `Cross-slice import: ${where}`);
      }
    }
  }
});

test("Pages compose dialogs and the wizard instead of owning input fields", () => {
  const page = readFileSync(join(sourceRoot, "pages/admin/ui/AdminPage.tsx"), "utf8");
  const view = readFileSync(join(sourceRoot, "pages/admin/ui/WorkspaceView.tsx"), "utf8");
  assert.match(page, /CreateWorkspaceDialog/);
  assert.match(page, /ManageWorkspaceDialog/);
  assert.match(view, /AddSourceDialog/);
  assert.match(view, /CreateOutcomeWizard/);
  assert.match(view, /DeleteJobDialog/);
  assert.match(view, /CancelJobDialog/);
  assert.match(view, /RetryJobDialog/);
  assert.doesNotMatch(page + view, /<input|<textarea/);
});

test("New outcome is a contextual Outcomes action, not a sidebar item or a source action", () => {
  const page = readFileSync(join(sourceRoot, "pages/admin/ui/AdminPage.tsx"), "utf8");
  const view = readFileSync(join(sourceRoot, "pages/admin/ui/WorkspaceView.tsx"), "utf8");
  const library = readFileSync(
    join(sourceRoot, "widgets/source-library/ui/SourceLibrary.tsx"),
    "utf8",
  );
  assert.doesNotMatch(page, /label: "New outcome"/);
  assert.match(view, /view === "outcomes"[\s\S]{0,200}New outcome/);
  assert.doesNotMatch(library, /onCreateOutcome|Create outcome|New outcome/);
});
