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
// execution.

import { readFileSync } from "node:fs";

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

// An area's report with what its proposal vectors found:
//   total      the vectors in the proposal's file
//   asked      whether the adapter claims the capability
//   graded     how many were graded
//   skipped    { reason: n } for the others, as provenance writes them
//   malformed  results not in the area's format
//   check      the INFO check (infoCheck)
//   findings   as the area writes its own, each with checks: [CHECK]
// provenance.vectors stays the count of September 2026's vectors, so a
// report of an adapter that doesn't claim the capability has the same
// provenance as before; what was asked of the proposal is in
// provenance.outside.
export const withProposal = (report, { total, asked, graded, skipped = {}, malformed, check, findings }) => ({
  ...report,
  provenance: asked
    ? { ...report.provenance, outside: { [FRAGMENT_ARGUMENTS]: { vectors: total, graded, ...(Object.keys(skipped).length ? { skipped } : {}) } } }
    : report.provenance,
  cases: {
    ...report.cases,
    submitted: report.cases.submitted + graded,
    distinct: report.cases.distinct + graded,
    malformed: report.cases.malformed + malformed,
  },
  adapterProblems: report.adapterProblems + malformed,
  checks: [...report.checks, check],
  findings: [...report.findings, ...findings],
});

// What every area's self-test checks of the fold, given the area's checks
// with the proposal's check failing and nothing else: the run passes, with
// and without --strict; and with a MUST failing beside it, it doesn't.
export const foldControls = (checks) => {
  const problems = [];
  const info = checks.find((c) => c.id === CHECK);
  if (!info || info.level !== "INFO" || info.spec.length !== 0) problems.push("the fragment arguments check isn't an INFO check that cites no section");
  const failing = checks.map((c) => (c.id === CHECK ? { ...c, status: "fail" } : { ...c, status: "pass" }));
  if (!runOk(failing, false) || !runOk(failing, true)) problems.push("a failing fragment arguments check fails the run");
  const must = failing.findIndex((c) => c.level === "MUST");
  if (must === -1 || runOk(failing.with(must, { ...failing[must], status: "fail" }), false)) problems.push("a failing MUST check beside the fragment arguments check doesn't fail the run");
  return { problems, controls: 3 };
};
