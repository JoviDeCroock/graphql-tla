// Every finding of an area with fixed vectors lists the ids of all the
// vectors it counts (docs/kit-areas.md).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AREAS } from "./areas.mjs";
import { run as runParse } from "./parse/run.mjs";

const quiet = () => {};
const adapter = (capabilities, answer) => {
  let last;
  return {
    name: "test",
    capabilities: new Set(capabilities),
    send: (message) => void (last = message),
    next: async () => ({ id: last.id, ...answer(last) }),
  };
};

const CAPABILITIES = { parse: ["fragment-arguments"], validate: ["fragment-arguments"], coerce: ["fragment-arguments"] };

for (const area of AREAS.filter((a) => a !== "execution")) {
  test(`${area}: findings list each failing vector once`, async () => {
    const { run } = await import(`./${area}/run.mjs`);
    const crash = () => ({ type: "error", message: "crash" });
    const { report } = await run({ adapter: adapter(CAPABILITIES[area] ?? [], crash), strict: true, option: (_, d) => d, flag: () => false, log: quiet });
    const findings = report.findings.filter((f) => f.fixture !== "discovery");
    assert.ok(findings.length > 0);
    for (const f of findings) assert.equal(f.vectors.length, f.cases, f.summary);
    const ids = findings.flatMap((f) => f.vectors);
    assert.equal(new Set(ids).size, ids.length);
  });
}

test("parse: a finding lists exactly the vectors answered wrong", async () => {
  const { vectors } = JSON.parse(readFileSync(new URL("./parse/vectors.json", import.meta.url), "utf8"));
  const graded = vectors.filter((v) => !v.grammar && !v.probe);
  const expected = new Map(graded.map((v) => [v.source, v.expected.ok]));
  const [first] = graded;
  const wrong = graded.filter((v) => v.spec[0] === first.spec[0] && v.expected.ok === first.expected.ok).slice(0, 2);
  const sources = new Set(wrong.map((v) => v.source));
  const answer = ({ source }) => ({ type: "result", ok: expected.get(source) !== sources.has(source) });
  const { report } = await runParse({ adapter: adapter([], answer), strict: true, log: quiet });
  assert.deepEqual(report.findings.map((f) => f.vectors), [wrong.map((v) => v.id)]);
});
