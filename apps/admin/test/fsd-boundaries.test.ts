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
