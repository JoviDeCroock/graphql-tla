// Which of CI's jobs a change can affect, for .github/workflows/check.yml.
//
// Usage: node scripts/ci-changes.mjs <base commit>
//
// Compares the working commit with the base and prints two lines for
// $GITHUB_OUTPUT:
//
//   checks=true   something the specs, vectors, differentials or mutants
//                 read may have changed: run every job
//   reports=true  the committed conformance reports or the sheet may have
//                 changed: run check:graphql-js, which compares them
//
// The website and package jobs always run; they are quick, and read the docs.
// Only the paths listed here are left out. Anything else, a new directory
// included, counts as a change to everything, and so does a base that git
// can't compare with (a new branch, a force push).

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Read by the website and package jobs alone.
const PROSE = [/^docs\//, /^README\.md$/, /^LICENSE$/, /^website\//, /^wrangler\.jsonc$/, /^adapters\/[^/]+\/README\.md$/];
// Read by those, and by check:graphql-js.
const REPORTS = [/^conformance\//];

const matches = (patterns, file) => patterns.some((p) => p.test(file));

export const affected = (files) => {
  if (files === undefined || files.length === 0) return { checks: true, reports: true };
  const rest = files.filter((f) => !matches(PROSE, f));
  return { checks: rest.some((f) => !matches(REPORTS, f)), reports: rest.length > 0 };
};

// The files that differ from the base, or undefined if git can't tell. A
// renamed file is listed under both names.
const changedSince = (base) => {
  if (!base || /^0+$/.test(base)) return undefined;
  const { status, stdout } = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", base, "HEAD"], { encoding: "utf8" });
  return status === 0 ? stdout.split("\0").filter(Boolean) : undefined;
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = changedSince(process.argv[2]);
  const { checks, reports } = affected(files);
  console.error(files ? `${files.length} file(s) changed since ${process.argv[2]}` : `can't compare with "${process.argv[2] ?? ""}": running everything`);
  console.log(`checks=${checks}\nreports=${reports}`);
}
