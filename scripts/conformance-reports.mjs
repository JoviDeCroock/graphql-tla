// Runs the kit against every implementation in conformance/implementations.json,
// in every area its adapter claims, and writes conformance/reports/<key>.json
// (execution) and <key>.<area>.json (the other areas), then rebuilds the
// sheets.
// Implementations whose adapter isn't built are skipped (their old report
// stays). Pass keys to run only those.
//
// Usage: node scripts/conformance-reports.mjs [key ...] [--random N] [--area A ...] [--allow-dirty]
// --area reruns only the named areas (repeatable), keeping the other reports.
// Stops if the kit, the specs, the fixtures or the adapters have uncommitted
// changes: each report names the kit's commit, and would say "+dirty", and a
// full run is too long to repeat for that.
// --allow-dirty runs anyway, for a look at the results.

// Takes --checker out of argv and hands it to the runs below as TLA_CHECKER.
import "../kit/checker.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AREAS } from "../kit/areas.mjs";
import { REPORT_FORMAT } from "../kit/report.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const argv = process.argv.slice(2);
const i = argv.indexOf("--random");
const random = i === -1 ? "1500" : argv.splice(i, 2)[1];
const dirtyFlag = argv.indexOf("--allow-dirty");
if (dirtyFlag !== -1) argv.splice(dirtyFlag, 1);
else {
  const { stdout } = spawnSync("git", ["status", "--porcelain", "--untracked-files=no", "--", "kit", "specs", "fixtures", "adapters"], { cwd: root, encoding: "utf8" });
  if (stdout) {
    console.error(`Commit these first, or pass --allow-dirty; the reports depend on them:\n${stdout.trimEnd()}`);
    process.exit(2);
  }
}
const only = [];
for (let j; (j = argv.indexOf("--area")) !== -1; ) only.push(argv.splice(j, 2)[1]);
for (const a of only) if (!AREAS.includes(a)) throw new Error(`unknown area ${a}; one of ${AREAS.join(", ")}`);
const { implementations } = JSON.parse(readFileSync(join(root, "conformance/implementations.json"), "utf8"));
for (const impl of implementations.filter((x) => argv.length === 0 || argv.includes(x.key))) {
  if (impl.build && !existsSync(join(root, impl.build))) {
    console.log(`- ${impl.key}: not built (${impl.build}), skipped`);
    // The sheet reads only the kit's current report format.
    const old = AREAS.map((area) => `conformance/reports/${impl.key}${area === "execution" ? "" : `.${area}`}.json`).filter(
      (f) => existsSync(join(root, f)) && JSON.parse(readFileSync(join(root, f), "utf8")).format !== REPORT_FORMAT,
    );
    if (old.length) console.log(`  its old reports aren't format ${REPORT_FORMAT}, so the sheet won't build until it is rerun: ${old.join(", ")}`);
    continue;
  }
  const env = { ...process.env };
  for (const [k, v] of Object.entries(impl.env ?? {})) env[k] = v.replace(/^~/, homedir());
  console.log(`- ${impl.key}`);
  // --strict, so SHOULDs count; the kit's exit code is ignored, since a
  // failing implementation is still a report.
  for (const area of AREAS.filter((a) => only.length === 0 || only.includes(a))) {
    const report = `conformance/reports/${impl.key}${area === "execution" ? "" : `.${area}`}.json`;
    const args = ["kit/cli.mjs", "run", area, "--adapter", impl.adapter, "--strict", "--report", report];
    if (area === "execution") args.push("--random", random, ...(impl.executionArgs ?? []));
    const { status } = spawnSync("node", args, { cwd: root, env, stdio: ["ignore", "inherit", "inherit"] });
    // 3: the adapter doesn't claim the area, so any old report is stale.
    if (status === 3) rmSync(join(root, report), { force: true });
  }
}
spawnSync("node", ["scripts/conformance-sheet.mjs"], { cwd: root, stdio: "inherit" });
