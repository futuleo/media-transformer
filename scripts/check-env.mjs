import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const staged = process.argv.includes("--staged");

const example = readFileSync(".env.example", "utf8");
const names = [];
for (const line of example.split(/\r?\n/)) {
  const match = /^([A-Z][A-Z0-9_]*)=/.exec(line);
  if (match) names.push(match[1]);
}

if (names.length === 0) {
  throw new Error(".env.example must contain at least one environment variable");
}

const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
if (duplicates.length > 0) {
  throw new Error(`Duplicate .env.example names: ${[...new Set(duplicates)].join(", ")}`);
}

if (!staged) {
  console.log(`Environment names valid: ${names.join(", ")}`);
  process.exit(0);
}

const stagedFiles = execFileSync(
  "git",
  ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter(Boolean);

for (const file of stagedFiles) {
  const name = basename(file);
  if (/^\.env(?:\.|$)/.test(name) && name !== ".env.example") {
    throw new Error(`Refusing to stage environment file: ${file}`);
  }

  let content;
  try {
    content = execFileSync("git", ["show", `:${file}`], {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch {
    continue;
  }

  if (
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content) ||
    /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/.test(
      content,
    )
  ) {
    throw new Error(`Possible secret detected in staged file: ${file}`);
  }
}

console.log(`Environment and staged-secret checks valid (${stagedFiles.length} files)`);
