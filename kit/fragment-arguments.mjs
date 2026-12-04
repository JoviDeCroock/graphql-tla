// The fragment arguments proposal (graphql-spec#1081) in the areas beyond
// execution: parse, validate and coerce (docs/kit/fragment-arguments.md).
//
// No release has the proposal, so its vectors are apart from each area's
// vectors.json, in kit/<area>/fragment-arguments.json, written by
// scripts/generate-vectors-fragment-arguments.mjs from the TLA+ references.
// Only an adapter that claims `fragment-arguments` is asked them, each in a
// request with `"fragmentArguments": true`, which no September 2026 request
// has: the proposal's syntax is switched on by the request, never by the
// capability, since a spread with arguments is a syntax error in September
// 2026 and the other vectors go on asking that.
//
// What they find counts under one INFO check per area, `fragmentArguments`,
// as a proposal's fixtures do in execution (kit/execution/outside.mjs): a
// wrong verdict, a wrong value or a crash on one of them can't fail a check
// that cites a released section, and can't fail a run, with or without
// --strict. A result that isn't in the area's result format is the
// adapter's problem and still fails the run, as a protocol problem does in
// execution. An adapter that stops answering on one of them (it stays
// silent, or exits) crashed on a proposal's input: that vector is a crash,
// the ones after it aren't asked, and the September 2026 report, which was
// complete before the first of them was sent, is written as it stands. An
// adapter that answers with something that isn't the protocol's (a line
// that isn't JSON, a message of another type) has an adapter problem, as
// for any vector: the run fails, and the report is still written.

import { readFileSync } from "node:fs";
import { AdapterExited } from "./adapter.mjs";
import { AdapterError, Crash, NoAnswer, ask, crashResponse } from "./areas.mjs";

// The capability, and the id of each area's INFO check.
export const FRAGMENT_ARGUMENTS = "fragment-arguments";
export const CHECK = "fragmentArguments";

// What starts a finding's summary.
export const WHEN = "with fragment arguments";

export const claims = (capabilities) => new Set(capabilities).has(FRAGMENT_ARGUMENTS);

// An area's vectors for the proposal: { source, proposal, vectors, ... }.
export const loadProposal = (area) => JSON.parse(readFileSync(new URL(`./${area}/fragment-arguments.json`, import.meta.url), "utf8"));

// What the adapter is sent for a proposal vector: the area's request, with
// the switch.
export const proposalRequest = (request) => ({ ...request, fragmentArguments: true });

// Asks the adapter each vector in turn: the answers, each the adapter's
// result or a Crash, for the vectors that were asked. An `error` answer is
// a crash on that vector, as in every area. If the adapter stops answering
// (no answer in time, or its process ended), that vector is a crash too,
// and the rest aren't asked: `stopped` says so. Anything else the adapter
// does instead of answering (a line that isn't JSON, a message of another
// type) is no result at all: the answer is PROTOCOL_PROBLEM's, which every
// area counts as malformed, and the rest aren't asked either.
export const askEach = async (adapter, area, vectors, requestOf, timeout) => {
  const answers = [];
  for (const vector of vectors) {
    try {
      answers.push(await ask(adapter, area, requestOf(vector), timeout));
    } catch (error) {
      if (error instanceof AdapterError) {
        answers.push(new Crash(error.adapterMessage));
        continue;
      }
      const silent = error instanceof NoAnswer || error instanceof AdapterExited;
      answers.push(silent ? Object.assign(new Crash(`the adapter stopped answering: ${error.message}`), { stopped: true }) : PROTOCOL_PROBLEM(error.message));
      return { answers, stopped: true };
    }
  }
  return { answers, stopped: false };
};

// What stands for an answer the protocol doesn't allow: it has none of an
// area's result fields, so each area finds it malformed.
export const PROTOCOL_PROBLEM = (message) => ({ protocolProblem: String(message).split("\n")[0].slice(0, 200) });

// How a crash appears in a finding's example: an `error` answer, or an
// adapter that stopped answering.
export const crashText = (crash) => (crash.stopped ? crash.message : crashResponse(crash));

// The vectors that got an answer, and how many of the rest were left
// unasked, as `skipped` writes it.
export const NOT_ASKED = "not asked: the adapter stopped answering";
export const asked = (vectors, answers) => ({
  vectors: vectors.slice(0, answers.length),
  skipped: answers.length < vectors.length ? { [NOT_ASKED]: vectors.length - answers.length } : {},
});

// Whether a run passes on its checks: an INFO check never fails it, and a
// SHOULD only with --strict.
export const runOk = (checks, strict) => checks.every((c) => c.status !== "fail" || c.level === "INFO" || (c.level === "SHOULD" && !strict));

// The INFO check. `cases` are the proposal vectors graded and `failing`
// those that got a wrong answer or crashed. Without the capability no
// vector is asked: the check is untested, and `requires` says why.
export const infoCheck = ({ title, basis, cases, failing, observed = {} }) => {
  const seen = Object.entries(observed);
  return {
    id: CHECK,
    title,
    level: "INFO",
    requires: [FRAGMENT_ARGUMENTS],
    spec: [],
    basis,
    status: failing > 0 ? "fail" : cases > 0 ? "pass" : "untested",
    cases,
    failing,
    ...(seen.length ? { observed, note: seen.map(([label, n]) => `${label}: ${n}`).join("; ") } : {}),
  };
};

// The end of every area's basis: why this is no MUST.
export const NOT_A_RULE = (proposal) =>
  `Not a GraphQL rule: no release (October 2021, September 2025, September 2026) has fragment arguments. They are a proposal, graphql-spec#1081, taken here at commit ${proposal.commit.slice(0, 7)}; docs/fragment-arguments.md lists the readings the reference takes and the gaps in the proposal's text. Every wrong answer and every crash on one of these vectors counts here, never against a spec section, and never fails the run.`;

// The run's verdict with the proposal's vectors: the area's own verdict on
// September 2026's, unless a result for a proposal vector is outside the
// area's format, or the self-test fails. What the vectors found (the
// proposal's check, its findings) has no part in it.
export const runVerdict = ({ base, proposal, selfTestOk }) => base && proposal.malformed === 0 && selfTestOk;

// An area's report with what its proposal vectors found:
//   total      the vectors in the proposal's file
//   asked      whether the adapter claims the capability
//   graded     how many were graded
//   distinct   how many distinct inputs those are, as the area counts them
//   skipped    { reason: n } for the others, as provenance writes them
//   malformed  results not in the area's format
//   check      the INFO check (infoCheck)
//   findings   as the area writes its own, each with checks: [CHECK]
// provenance.vectors stays the count of September 2026's vectors, so a
// report of an adapter that doesn't claim the capability has the same
// provenance as before; what was asked of the proposal is in
// provenance.outside. cases.submitted counts every result that was graded
// or malformed, as the area counts its own, and cases.distinct adds the
// proposal's distinct inputs to September 2026's: a proposal vector is a
// question of its own, even where its text is a September 2026 vector's.
export const withProposal = (report, { total, asked, graded, distinct = graded, skipped = {}, malformed, check, findings }) => ({
  ...report,
  provenance: asked
    ? { ...report.provenance, outside: { [FRAGMENT_ARGUMENTS]: { vectors: total, graded, ...(Object.keys(skipped).length ? { skipped } : {}) } } }
    : report.provenance,
  cases: {
    ...report.cases,
    submitted: report.cases.submitted + graded + malformed,
    distinct: report.cases.distinct + distinct,
    malformed: report.cases.malformed + malformed,
  },
  adapterProblems: report.adapterProblems + malformed,
  checks: [...report.checks, check],
  findings: [...report.findings, ...findings],
});

// Controls on askEach, with adapters that answer, answer with an `error`,
// and stop answering: an `error` is a crash on its vector and the next is
// still asked; silence is a crash on its vector, and no vector after it is
// asked or counted as graded.
export const transportControls = async () => {
  const problems = [];
  const adapter = (answerTo) => {
    let last;
    return { send: (message) => void (last = message), next: async () => answerTo(last) };
  };
  const result = (m) => ({ type: "result", id: m.id, ok: true });
  const vectors = [1, 2, 3, 4];
  const all = await askEach(adapter(result), "parse", vectors, (v) => ({ source: String(v) }), 50);
  if (all.stopped || all.answers.length !== 4 || all.answers.some((a) => a instanceof Crash) || Object.keys(asked(vectors, all.answers).skipped).length) {
    problems.push("an adapter that answers every fragment arguments vector isn't asked them all");
  }
  const erring = await askEach(adapter((m) => (m.source === "2" ? { type: "error", id: m.id, message: "boom" } : result(m))), "parse", vectors, (v) => ({ source: String(v) }), 50);
  if (erring.stopped || erring.answers.length !== 4 || !(erring.answers[1] instanceof Crash) || erring.answers[2] instanceof Crash) {
    problems.push("an `error` answer to a fragment arguments vector isn't a crash on that vector alone");
  }
  const silent = await askEach(adapter((m) => (m.source === "3" ? null : result(m))), "parse", vectors, (v) => ({ source: String(v) }), 50);
  const left = asked(vectors, silent.answers);
  if (!silent.stopped || silent.answers.length !== 3 || !(silent.answers[2] instanceof Crash) || !crashText(silent.answers[2]).startsWith("the adapter stopped answering") || left.vectors.length !== 3 || left.skipped[NOT_ASKED] !== 1) {
    problems.push("an adapter that stops answering on a fragment arguments vector isn't a crash on it, with the rest unasked");
  }
  // A message of another type, and a line that isn't JSON (the adapter's
  // reader throws on one): neither is a crash.
  for (const [name, answerTo] of [
    ["a message of another type", (m) => (m.source === "2" ? { type: "response", id: m.id } : result(m))],
    ["a line that isn't JSON", (m) => { if (m.source === "2") throw new Error("adapter wrote a line that isn't JSON: boom"); return result(m); }],
  ]) {
    const broken = await askEach(adapter(answerTo), "parse", vectors, (v) => ({ source: String(v) }), 50);
    if (!broken.stopped || broken.answers.length !== 2 || broken.answers[1] instanceof Crash || typeof broken.answers[1]?.protocolProblem !== "string") {
      problems.push(`${name} for a fragment arguments vector is taken for a crash, or for an answer`);
    }
  }
  return { problems, controls: 5 };
};

// What every area's self-test checks of the fold, given the area's checks
// with the proposal's check, and the area's results for the proposal with
// every answer wrong (`failing`) and with every answer outside the format
// (`malformed`):
//   - the check is INFO and cites no section; with it failing and nothing
//     else, the checks pass, with and without --strict; with a MUST
//     failing beside it, they don't;
//   - the run's verdict (runVerdict, which every area's runner uses) is
//     the area's own when every proposal answer is wrong, whichever way
//     the area's went, and fails when one is outside the format or the
//     self-test fails;
//   - the folded report keeps September 2026's count of vectors, counts
//     every proposal result as submitted, and counts a malformed one as an
//     adapter problem.
export const foldControls = (checks, { failing, malformed }) => {
  const problems = [];
  const info = checks.find((c) => c.id === CHECK);
  if (!info || info.level !== "INFO" || info.spec.length !== 0) problems.push("the fragment arguments check isn't an INFO check that cites no section");
  const failed = checks.map((c) => (c.id === CHECK ? { ...c, status: "fail" } : { ...c, status: "pass" }));
  if (!runOk(failed, false) || !runOk(failed, true)) problems.push("a failing fragment arguments check fails the run");
  const must = failed.findIndex((c) => c.level === "MUST");
  if (must === -1 || runOk(failed.with(must, { ...failed[must], status: "fail" }), false)) problems.push("a failing MUST check beside the fragment arguments check doesn't fail the run");

  if (failing.check.status !== "fail" || failing.check.failing === 0 || failing.malformed !== 0) problems.push("the control with every fragment arguments answer wrong has no failing check");
  if (!runVerdict({ base: true, proposal: failing, selfTestOk: true })) problems.push("wrong answers to fragment arguments vectors fail a run that passes without them");
  if (runVerdict({ base: false, proposal: failing, selfTestOk: true })) problems.push("a run that fails on September 2026's vectors passes with the fragment arguments vectors");
  if (malformed.malformed === 0 || runVerdict({ base: true, proposal: malformed, selfTestOk: true })) problems.push("a result outside the format for a fragment arguments vector doesn't fail the run");
  if (runVerdict({ base: true, proposal: failing, selfTestOk: false })) problems.push("a failing self-test doesn't fail the run");

  const report = { provenance: { vectors: 7 }, cases: { submitted: 7, distinct: 6, malformed: 0 }, adapterProblems: 0, checks: [], findings: [] };
  const folded = withProposal(report, { ...failing, asked: true });
  if (folded.provenance.vectors !== 7 || folded.cases.submitted !== 7 + failing.graded || folded.adapterProblems !== 0 || folded.checks.at(-1) !== failing.check) {
    problems.push("folding the fragment arguments vectors changes September 2026's counts");
  }
  const bad = withProposal(report, { ...malformed, asked: true });
  if (bad.cases.submitted !== 7 + malformed.malformed || bad.cases.malformed !== malformed.malformed || bad.adapterProblems !== malformed.malformed) {
    problems.push("a result outside the format for a fragment arguments vector isn't counted as submitted and as an adapter problem");
  }
  if (withProposal(report, { ...failing, asked: false }).provenance.outside !== undefined) problems.push("a report without the capability says what was asked of the proposal");
  return { problems, controls: 10 };
};
