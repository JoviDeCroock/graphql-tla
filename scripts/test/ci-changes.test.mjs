// Tests scripts/ci-changes.mjs: which files let CI leave its long jobs out.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { affected } from "../ci-changes.mjs";

const everything = { checks: true, reports: true };

test("docs and the website need neither the checks nor the reports", () => {
  assert.deepEqual(affected(["docs/references.md", "README.md", "website/src/main.tsx", "adapters/graphql-go/README.md"]), { checks: false, reports: false });
});

test("the conformance reports need check:graphql-js alone", () => {
  assert.deepEqual(affected(["conformance/reports/graphql-js-17.json", "docs/graphql-js.md"]), { checks: false, reports: true });
});

test("anything else needs everything, among docs too", () => {
  for (const file of ["specs/Parser.tla", "kit/cli.mjs", "scripts/check.mjs", "fixtures/lists.graphql", "adapters/graphql-js/adapter.mjs", "package-lock.json", ".github/workflows/check.yml", "new/thing.md", "specs/docs/README.md"]) {
    assert.deepEqual(affected(["docs/references.md", file]), everything, file);
  }
});

test("so does a change that can't be read", () => {
  assert.deepEqual(affected(undefined), everything);
  assert.deepEqual(affected([]), everything);
  const script = fileURLToPath(new URL("../ci-changes.mjs", import.meta.url));
  for (const base of [[], ["0000000000000000000000000000000000000000"], ["no-such-commit"]]) {
    const { status, stdout } = spawnSync(process.execPath, [script, ...base], { encoding: "utf8" });
    assert.equal(status, 0);
    assert.equal(stdout, "checks=true\nreports=true\n");
  }
});
