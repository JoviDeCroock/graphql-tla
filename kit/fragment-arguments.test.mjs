// The fragment arguments proposal's vectors, through each area's own
// runner (docs/kit/fragment-arguments.md). The self-test controls call the
// grading and the verdict function; these tests call `run`, so they also
// cover what each runner passes to them.
//
// parse and validate are driven by an adapter that answers every September
// 2026 vector as the reference does, so the run's own verdict is a pass
// and a change to it shows. coerce is driven by graphql-js 17, whose
// September 2026 run fails under --strict: there the tests compare a run
// with the proposal's answers as they are with runs where they are wrong.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Adapter } from "./adapter.mjs";
import { run as runCoerce } from "./coerce/run.mjs";
import { CHECK, NOT_ASKED } from "./fragment-arguments.mjs";
import { run as runParse } from "./parse/run.mjs";
import { run as runValidate } from "./validate/run.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const quiet = () => {};

// An adapter that answers each request with `answer(request)`: a result's
// fields, { error: message } for an `error` message, { raw: message } for
// any other message, or null for silence.
const replay = (capabilities, answer) => {
  let last;
  return {
    name: "replay",
    capabilities: new Set(capabilities),
    send: (message) => void (last = message),
    next: async () => {
      const a = answer(last);
      if (a === null) return null;
      if (a.raw) return { id: last.id, ...a.raw };
      if (a.error !== undefined) return { type: "error", id: last.id, message: a.error };
      return { type: "result", id: last.id, ...a };
    },
  };
};

// What changes a proposal request's answer, by name. `first` changes only
// the first such request.
const WRONG = {
  crash: () => ({ error: "NullPointerException" }),
  malformed: () => ({}),
  silent: () => null,
  otherType: () => ({ raw: { type: "response" } }),
};
const changing = (right, how, { first = false } = {}) => {
  let seen = 0;
  return (request) => {
    if (!request.fragmentArguments) return right(request);
    seen++;
    if (first && seen > 1) return right(request);
    return how(request, right(request));
  };
};

const infoOf = (report) => report.checks.find((c) => c.id === CHECK);
const september = (report) => ({
  checks: report.checks.filter((c) => c.id !== CHECK),
  findings: report.findings.filter((f) => !f.checks.includes(CHECK)),
  vectors: report.provenance.vectors,
  since: report.since,
});

// The same assertions for an area whose September 2026 run passes with
// the replayed answers.
const suite = (area, run, capabilities, right, flip) => {
  const go = (answer, caps = capabilities) => run({ adapter: replay(caps, answer), strict: true, log: quiet });

  test(`${area}: the reference's answers pass, and the proposal's vectors are graded`, async () => {
    const { ok, report } = await go(right);
    assert.equal(ok, true);
    assert.equal(report.adapterProblems, 0);
    assert.equal(infoOf(report).status, "pass");
    assert.ok(infoOf(report).cases > 0);
    assert.equal(report.provenance.outside["fragment-arguments"].graded, infoOf(report).cases);
  });

  test(`${area}: wrong answers to the proposal's vectors leave the run and September 2026's checks as they were`, async () => {
    const base = await go(right);
    const wrong = await go(changing(right, (request, answer) => flip(answer)));
    assert.equal(wrong.ok, true);
    assert.equal(infoOf(wrong.report).status, "fail");
    assert.equal(infoOf(wrong.report).failing, infoOf(wrong.report).cases);
    assert.deepEqual(september(wrong.report), september(base.report));
    assert.ok(wrong.report.findings.filter((f) => f.checks.includes(CHECK)).length > 0);
    assert.ok(wrong.report.findings.filter((f) => f.checks.includes(CHECK)).every((f) => f.checks.length === 1));
  });

  test(`${area}: a crash on every proposal vector is informational too`, async () => {
    const base = await go(right);
    const crashed = await go(changing(right, WRONG.crash));
    assert.equal(crashed.ok, true);
    // Every vector that was asked: in validate, the unspecified ones too,
    // on which a crash is a crash though no verdict is graded.
    assert.equal(infoOf(crashed.report).failing, infoOf(crashed.report).cases);
    assert.ok(infoOf(crashed.report).cases >= infoOf(base.report).cases);
    assert.ok(crashed.report.findings.filter((f) => f.checks.includes(CHECK)).every((f) => f.kind === "crash"));
    assert.deepEqual(september(crashed.report), september(base.report));
  });

  test(`${area}: one answer outside the result format fails the run, and only that`, async () => {
    const base = await go(right);
    const bad = await go(changing(right, WRONG.malformed, { first: true }));
    assert.equal(bad.ok, false);
    assert.equal(bad.report.adapterProblems, 1);
    assert.equal(bad.report.cases.submitted, base.report.cases.submitted);
    assert.deepEqual(september(bad.report), september(base.report));
  });

  test(`${area}: an adapter that goes silent on a proposal vector crashed on it, and the report is written`, async () => {
    const base = await go(right);
    const silent = await go(changing(right, WRONG.silent, { first: true }));
    assert.equal(silent.ok, true);
    assert.equal(silent.report.adapterProblems, 0);
    assert.equal(infoOf(silent.report).cases, 1);
    assert.equal(infoOf(silent.report).failing, 1);
    assert.ok(silent.report.provenance.outside["fragment-arguments"].skipped[NOT_ASKED] > 0);
    const [finding] = silent.report.findings.filter((f) => f.checks.includes(CHECK));
    assert.equal(finding.kind, "crash");
    assert.match(JSON.stringify(finding.example.response), /stopped answering/);
    assert.deepEqual(september(silent.report), september(base.report));
  });

  test(`${area}: a message of another type for a proposal vector is the adapter's problem`, async () => {
    const base = await go(right);
    const other = await go(changing(right, WRONG.otherType, { first: true }));
    assert.equal(other.ok, false);
    assert.equal(other.report.adapterProblems, 1);
    assert.equal(infoOf(other.report).failing, 0);
    assert.deepEqual(september(other.report), september(base.report));
  });

  test(`${area}: without the capability no request has the switch, and the check is untested`, async () => {
    let switched = 0;
    const base = await go(right);
    const without = await go(
      (request) => {
        if (request.fragmentArguments !== undefined) switched++;
        return right(request);
      },
      capabilities.filter((c) => c !== "fragment-arguments"),
    );
    assert.equal(switched, 0);
    assert.equal(without.ok, true);
    assert.equal(infoOf(without.report).status, "untested");
    assert.equal(without.report.provenance.outside, undefined);
    assert.equal(without.report.cases.submitted, base.report.cases.submitted - infoOf(base.report).cases);
    assert.deepEqual(september(without.report).checks, september(base.report).checks);
  });
};

// parse: every vector's verdict, by what the request asks.
{
  const key = (source, grammar, switched) => JSON.stringify([source, grammar ?? null, Boolean(switched)]);
  const expected = new Map();
  for (const v of read("./parse/vectors.json").vectors) expected.set(key(v.source, v.grammar, false), v.expected.ok);
  for (const v of read("./parse/fragment-arguments.json").vectors) expected.set(key(v.source, v.grammar, true), v.expected.ok);
  const right = (request) => {
    const ok = expected.get(key(request.source, request.grammar, request.fragmentArguments));
    assert.equal(typeof ok, "boolean", `no vector for ${JSON.stringify(request)}`);
    return { ok };
  };
  suite("parse", runParse, ["parse", "parse-sdl", "fragment-arguments"], right, (answer) => ({ ok: !answer.ok }));
}

// validate: every vector's verdict; an unspecified vector is answered valid.
{
  const key = (schema, document, switched) => JSON.stringify([schema, document, Boolean(switched)]);
  const expected = new Map();
  for (const [path, switched] of [["./validate/vectors.json", false], ["./validate/fragment-arguments.json", true]]) {
    const data = read(path);
    for (const v of data.vectors) expected.set(key(data.schemas[v.schema], v.document, switched), v.unspecified ? true : v.expected.valid);
  }
  const right = (request) => {
    const valid = expected.get(key(request.schema, request.document, request.fragmentArguments));
    assert.equal(typeof valid, "boolean", `no vector for ${JSON.stringify(request).slice(0, 200)}`);
    return { valid };
  };
  suite("validate", runValidate, ["validate", "custom-directives", "custom-scalar-literals", "fragment-arguments"], right, (answer) => ({ valid: !answer.valid }));
}

// coerce, on graphql-js 17: the adapter's own answers, with those to the
// proposal's requests changed on the way back.
{
  const through = async (how, options) => {
    const real = new Adapter("node adapters/graphql-js/adapter.mjs --graphql 17");
    await real.hello();
    let last;
    let seen = 0;
    const adapter = {
      name: real.name,
      capabilities: real.capabilities,
      send: (message) => {
        last = message;
        real.send(message);
      },
      next: async (timeout) => {
        const message = await real.next(timeout);
        if (!how || !last.fragmentArguments || message === null || message.id !== last.id) return message;
        seen++;
        if (options?.first && seen > 1) return message;
        const a = how();
        if (a === null) return null;
        if (a.raw) return { id: message.id, ...a.raw };
        if (a.error !== undefined) return { type: "error", id: message.id, message: a.error };
        return { type: "result", id: message.id, ...a };
      },
    };
    try {
      return await runCoerce({ adapter, strict: true, log: quiet });
    } finally {
      real.close();
    }
  };

  test("coerce: graphql-js 17's answers to the proposal's vectors match, and changing them changes nothing of September 2026's", async () => {
    const base = await through();
    assert.equal(infoOf(base.report).status, "pass");
    assert.ok(infoOf(base.report).cases > 0);
    for (const how of [WRONG.crash, () => ({ response: { data: { other: "ok" } }, calls: [] })]) {
      const wrong = await through(how);
      assert.equal(wrong.ok, base.ok);
      assert.equal(infoOf(wrong.report).failing, infoOf(base.report).cases);
      assert.equal(wrong.report.adapterProblems, base.report.adapterProblems);
      assert.deepEqual(september(wrong.report), september(base.report));
    }
  });

  test("coerce: a result outside the format, and a message of another type, are the adapter's problem; silence is a crash", async () => {
    const base = await through();
    for (const how of [WRONG.malformed, WRONG.otherType]) {
      const bad = await through(how, { first: true });
      assert.equal(bad.ok, false);
      assert.equal(bad.report.adapterProblems, base.report.adapterProblems + 1);
      assert.deepEqual(september(bad.report), september(base.report));
    }
    const silent = await through(WRONG.silent, { first: true });
    assert.equal(silent.ok, base.ok);
    assert.equal(silent.report.adapterProblems, base.report.adapterProblems);
    assert.equal(infoOf(silent.report).failing, 1);
    assert.ok(silent.report.provenance.outside["fragment-arguments"].skipped[NOT_ASKED] > 0);
    assert.deepEqual(september(silent.report), september(base.report));
  });
}
