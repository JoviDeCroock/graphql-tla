// The parse area's vectors for the fragment arguments proposal
// (docs/kit/fragment-arguments.md): source texts asked with
// `"fragmentArguments": true`, each with Parser.tla's verdict under the
// proposal's grammar (ParseDocumentWith(source, grammar,
// {FragmentArguments})).
//
// Each vector names the production its new syntax belongs to,
// FragmentSpread or FragmentDefinition, and a wrong answer counts toward
// one finding: "rejects what the proposal's grammar accepts
// (FragmentSpread)" or "accepts what the proposal's grammar rejects". The vectors of family `released` are September
// 2026's own sources, asked with the switch on: the proposal only adds
// syntax, so each keeps its verdict.
//
// Everything counts under the INFO check `fragmentArguments`
// (kit/fragment-arguments.mjs). A vector with `grammar` needs `parse-sdl`,
// as in vectors.json.

import { Crash } from "../areas.mjs";
import { CHECK, NOT_A_RULE, WHEN, askEach, asked as answered, claims, crashText, infoCheck, loadProposal, proposalRequest } from "../fragment-arguments.mjs";
import { GRAMMARS, PARSE_SDL } from "./run.mjs";

export const loadVectors = () => {
  const data = loadProposal("parse");
  const ids = new Set();
  for (const v of data.vectors) {
    if (ids.has(v.id)) throw new Error(`fragment-arguments.json: vector ${v.id} appears twice`);
    ids.add(v.id);
    if (typeof v.source !== "string" || typeof v.expected?.ok !== "boolean" || typeof v.production !== "string") throw new Error(`fragment-arguments.json: vector ${v.id} is malformed`);
    if (v.grammar !== undefined && !GRAMMARS.includes(v.grammar)) throw new Error(`fragment-arguments.json: vector ${v.id} names no grammar the kit knows: ${v.grammar}`);
  }
  return data;
};

// The vectors an adapter with these capabilities is asked: none without
// `fragment-arguments`, and those with a grammar only with `parse-sdl`.
export const applicable = (vectors, capabilities) => {
  if (!claims(capabilities)) return { asked: [], skipped: {} };
  const has = new Set(capabilities);
  const asked = vectors.filter((v) => v.grammar === undefined || has.has(PARSE_SDL));
  const left = vectors.length - asked.length;
  return { asked, skipped: left ? { [`needs capability ${PARSE_SDL}`]: left } : {} };
};

// What the adapter is sent for a vector.
export const request = (v) => proposalRequest(v.grammar === undefined ? { source: v.source } : { source: v.source, grammar: v.grammar });

const quote = (source) => JSON.stringify(source);
const shorter = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

// What a wrong answer on a vector is called.
const summaryOf = (v, crash) => {
  if (v.production === "released") {
    const verdict = v.expected.ok ? "accepts" : "rejects";
    return crash
      ? `${WHEN} switched on, crashes on a source September 2026 ${verdict}, which the proposal leaves as it is`
      : v.expected.ok
        ? `${WHEN} switched on, rejects a September 2026 document, which the proposal leaves as it is`
        : `${WHEN} switched on, accepts a source that September 2026 rejects and the proposal doesn't allow either`;
  }
  if (crash) return `${WHEN}, crashes on a source the proposal's grammar ${v.expected.ok ? "accepts" : "rejects"} (${v.production})`;
  return v.expected.ok ? `${WHEN}, rejects what the proposal's grammar accepts (${v.production})` : `${WHEN}, accepts what the proposal's grammar rejects (${v.production})`;
};

// Compares answers with the vectors. answers[i] is the adapter's result for
// vectors[i]: { ok } and anything else it sent, or a Crash. An
// `unsupported` answer is a crash here: no source holds a lone surrogate.
export const judge = (vectors, answers) => {
  const byId = new Map(vectors.map((v) => [v.id, v]));
  const findings = new Map();
  const failed = [];
  const crashed = [];
  const malformed = [];
  vectors.forEach((v, i) => {
    let answer = answers[i];
    if (!(answer instanceof Crash) && typeof answer?.unsupported === "string") answer = new Crash(`answered unsupported for a source without a lone surrogate: ${answer.unsupported}`);
    const crash = answer instanceof Crash;
    if (!crash && typeof answer?.ok !== "boolean") return void malformed.push(i);
    if (!crash && answer.ok === v.expected.ok) return;
    (crash ? crashed : failed).push(i);
    const key = `${crash ? "crash" : "wrong"}\u0000${v.production}\u0000${v.expected.ok}`;
    const f = findings.get(key) ?? { ...(crash ? { kind: "crash" } : {}), checks: [CHECK], summary: summaryOf(v, crash), cases: 0, vectors: [], fixtures: {} };
    f.cases++;
    f.vectors.push(v.id);
    f.fixtures[v.family] = (f.fixtures[v.family] ?? 0) + 1;
    if (!f.shortest || shorter(v.source, f.shortest) < 0) {
      const sibling = byId.get(v.sibling);
      f.shortest = v.source;
      f.fixture = v.family;
      if (crash) f.problem = answer.message;
      f.example = {
        vector: v.id,
        input: quote(v.source),
        response: crash ? crashText(answer) : answer,
        expected: JSON.stringify(v.expected),
        ...(sibling ? { sibling: `${quote(sibling.source)}, which the reference accepts` } : {}),
      };
    }
    findings.set(key, f);
  });
  return {
    failed,
    crashed,
    malformed,
    findings: [...findings.values()].sort((a, b) => b.cases - a.cases).map(({ shortest: _, ...f }) => f),
  };
};

const TITLE = "With fragment arguments switched on, a source parses exactly when the proposal's grammar accepts it (graphql-spec#1081)";
const basis = (proposal) =>
  `The proposal's grammar: "FragmentSpread : ... FragmentName Arguments? Directives?" and "FragmentDefinition : Description? fragment FragmentName VariablesDefinition? TypeCondition Directives? SelectionSet". Each vector is asked with "fragmentArguments": true, and its verdict is Parser.tla's with the proposal. ${NOT_A_RULE(proposal)}`;

// Grades the answers to the vectors asked: what kit/fragment-arguments.mjs
// folds into the area's report.
export const grade = (data, asked, answers, skipped = {}, claimed = true) => {
  const result = judge(asked, answers);
  const graded = asked.length - result.malformed.length;
  const malformed = new Set(result.malformed);
  return {
    total: data.vectors.length,
    asked: claimed,
    graded,
    // Distinct source texts, as the area counts its own.
    distinct: new Set(asked.filter((_, i) => !malformed.has(i)).map((v) => v.source)).size,
    skipped,
    malformed: result.malformed.length,
    result,
    check: infoCheck({ title: TITLE, basis: basis(data.proposal), cases: graded, failing: result.failed.length + result.crashed.length }),
    findings: result.findings,
  };
};

// The self-test: deliberately wrong answers to the proposal's vectors, which
// the checker must flag, and the reference's own, which it must not.
export const selfTest = (data) => {
  const problems = [];
  const { vectors } = data;
  const n = vectors.length;
  if (n === 0) return { problems: ["no fragment arguments vector"], controls: 0 };
  const right = judge(vectors, vectors.map((v) => ({ ok: v.expected.ok })));
  if (right.failed.length || right.crashed.length || right.malformed.length || right.findings.length) problems.push("flags the reference's own answers to the fragment arguments vectors");
  const flipped = grade(data, vectors, vectors.map((v) => ({ ok: !v.expected.ok })));
  if (flipped.result.failed.length !== n || flipped.check.status !== "fail" || flipped.check.failing !== n) problems.push(`flags ${flipped.result.failed.length} of ${n} flipped fragment arguments verdicts`);
  if (flipped.findings.some((f) => f.checks.length !== 1 || f.checks[0] !== CHECK || !f.summary.startsWith(WHEN))) problems.push("a fragment arguments finding names another check");
  const productions = new Set(vectors.map((v) => `${v.production} ${v.expected.ok}`));
  if (flipped.findings.length !== productions.size) problems.push(`with every fragment arguments verdict flipped, ${flipped.findings.length} findings for ${productions.size} kinds of vector`);
  // Each vector answered as September 2026 answers it: exactly the vectors
  // whose verdict the proposal changes are flagged, and there are some.
  const changed = vectors.filter((v) => v.released !== v.expected.ok).length;
  const september = judge(vectors, vectors.map((v) => ({ ok: v.released })));
  if (changed === 0 || september.failed.length !== changed) problems.push(`flags ${september.failed.length} of the ${changed} vectors a September 2026 parser gets wrong`);
  const crash = grade(data, vectors, vectors.map((v) => Object.assign(new Crash("NullPointerException"), { ok: v.expected.ok })));
  if (crash.result.crashed.length !== n || crash.result.failed.length || crash.findings.some((f) => f.kind !== "crash" || f.checks[0] !== CHECK)) {
    problems.push(`counts ${crash.result.crashed.length} of ${n} crashes on fragment arguments vectors as crashes`);
  }
  const empty = grade(data, vectors, vectors.map(() => ({})));
  if (empty.malformed !== n || empty.graded !== 0 || empty.check.status !== "untested") problems.push(`counts ${empty.malformed} of ${n} fragment arguments results without \`ok\` as malformed`);
  const refused = judge(vectors, vectors.map(() => ({ unsupported: "lone surrogate: control" })));
  if (refused.crashed.length !== n) problems.push("an `unsupported` answer to a fragment arguments vector isn't a crash");
  // Without the capability no vector is asked; with it every request has
  // the switch, and a vector with a grammar is asked only with parse-sdl.
  const sdl = vectors.filter((v) => v.grammar !== undefined).length;
  const without = applicable(vectors, new Set([PARSE_SDL]));
  const plain = applicable(vectors, new Set(["fragment-arguments"]));
  const both = applicable(vectors, new Set(["fragment-arguments", PARSE_SDL]));
  if (
    sdl === 0 ||
    without.asked.length !== 0 ||
    plain.asked.length !== n - sdl ||
    plain.asked.some((v) => "grammar" in request(v)) ||
    both.asked.length !== n ||
    both.asked.some((v) => request(v).fragmentArguments !== true)
  ) {
    problems.push(`asks ${without.asked.length} fragment arguments vectors without the capability, ${plain.asked.length} of ${n - sdl} without parse-sdl and ${both.asked.length} of ${n} with both`);
  }
  // For the controls on the fold (kit/fragment-arguments.mjs).
  return { problems, controls: 7, grades: { failing: flipped, malformed: empty } };
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Asks and grades the proposal's vectors, and logs what they found.
export const run = async ({ adapter, log }) => {
  const data = loadVectors();
  const claimed = claims(adapter.capabilities);
  const { asked, skipped } = applicable(data.vectors, adapter.capabilities);
  const started = Date.now();
  const { answers } = await askEach(adapter, "parse", asked, request);
  const got = answered(asked, answers);
  const graded = grade(data, got.vectors, answers, { ...skipped, ...got.skipped }, claimed);
  if (claimed && got.vectors.length < asked.length) log(`i ${plural(asked.length - got.vectors.length, "fragment arguments vector")} not asked: the adapter stopped answering`);
  if (claimed) {
    for (const f of graded.findings) log(`i ${f.summary}: ${plural(f.cases, "vector")}, such as ${f.example.input} (answered ${JSON.stringify(f.example.response)}): informational`);
    if (graded.malformed) log(`✗ ${plural(graded.malformed, "result")} for fragment arguments vectors without a boolean ok`);
    const agree = graded.graded - graded.result.failed.length - graded.result.crashed.length;
    log(`${agree === graded.graded ? "✓" : "i"} fragment arguments (graphql-spec#1081, informational): ${agree} of ${graded.graded} vectors agree with the reference (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  }
  return { ...graded, test: selfTest(data) };
};
