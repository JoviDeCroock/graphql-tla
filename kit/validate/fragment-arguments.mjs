// The validate area's vectors for the fragment arguments proposal
// (docs/kit/fragment-arguments.md): documents with fragment variables and
// spread arguments, asked with `"fragmentArguments": true`, each with the
// rules Validation.tla says it breaks.
//
// They are graded as vectors.json's are (check.mjs's verdicts): an invalid
// document accepted means none of the rules it breaks is enforced, and a
// valid document rejected is a rejection with the rules of its invalid
// siblings as a hint. But everything counts under the INFO check
// `fragmentArguments` (kit/fragment-arguments.mjs), never under a rule's
// check or acceptsValid. Vectors the proposal's text doesn't settle
// (`unspecified`) are asked and only recorded, in the check's `observed`.

import { Crash } from "../areas.mjs";
import { CHECK, NOT_A_RULE, WHEN, askEach, asked as answered, claims, crashText, infoCheck, loadProposal, proposalRequest } from "../fragment-arguments.mjs";
import { section } from "../report.mjs";
import { gradedVectors, judge, messagePattern } from "./check.mjs";

export const loadVectors = () => loadProposal("validate");

// The vectors an adapter with these capabilities is graded on, those it is
// asked only to record its answer (unspecified, with readings), and how
// many are left out and why. None without `fragment-arguments`.
export const applicable = (data, capabilities) => (claims(capabilities) ? gradedVectors(data, [...capabilities]) : { graded: [], informational: [], skipped: {} });

// What the adapter is sent for a vector.
export const request = (data, vector) => proposalRequest({ schema: data.schemas[vector.schema], document: vector.document });

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
const cite = (data, rule) => `§${data.rules[rule]} ${section(data.rules[rule]).title}`;
const firstMessage = (answer) => {
  const m = answer?.errors?.[0]?.message;
  return typeof m === "string" && m.trim() !== "" ? m : undefined;
};
const expectedOf = (vector) =>
  vector.expected.valid ? "valid" : `invalid: ${Object.keys(vector.violations).map((r) => `${r} ${JSON.stringify(vector.violations[r])}`).join(", ")}`;

// The findings: one per kind of failure and set of rules, except that
// rejected valid documents whose answer has an error message are grouped by
// its wording, as in check.mjs.
const findingsOf = (data, judged) => {
  const findings = new Map();
  for (const j of judged) {
    if (j.status === "pass" || j.status === "malformed") continue;
    const message = j.status === "rejected-valid" ? firstMessage(j.answer) : undefined;
    const key = message !== undefined ? `rejected-valid\u0000message\u0000${messagePattern(message)}` : `${j.status}\u0000${j.vector.expected.valid}\u0000${j.rules.join(",")}`;
    const f = findings.get(key) ?? { kind: j.status, valid: j.vector.expected.valid, hints: new Map(), cases: 0, vectors: [], fixtures: {}, best: j };
    f.cases++;
    f.vectors.push(j.vector.id);
    for (const r of j.rules) f.hints.set(r, (f.hints.get(r) ?? 0) + 1);
    f.fixtures[j.vector.family] = (f.fixtures[j.vector.family] ?? 0) + 1;
    if (j.vector.document.length < f.best.vector.document.length) f.best = j;
    findings.set(key, f);
  }
  return [...findings.values()]
    .sort((a, b) => b.cases - a.cases)
    .map((f) => {
      const rules = [...f.hints.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([r]) => r);
      const names = rules.map((r) => cite(data, r));
      const crash = f.kind === "crash";
      const summary = crash
        ? f.valid
          ? `${WHEN}, crashes on valid documents instead of accepting them; hint: ${names.join(" or ")}, the rules their invalid siblings break`
          : `${WHEN}, crashes on documents that break ${names.join(" and ")}, instead of rejecting them`
        : f.kind === "rejected-valid"
          ? `${WHEN}, rejects documents the proposal's rules allow; their invalid siblings break ${names.join(", ")}`
          : `${WHEN}, ${names.join(" and ")} ${rules.length === 1 ? "isn't" : "aren't"} enforced: accepts documents that break only ${rules.length === 1 ? "this rule" : "these rules"}`;
      const message = firstMessage(f.best.answer);
      return {
        ...(crash ? { kind: "crash" } : {}),
        checks: [CHECK],
        ...(f.kind === "rejected-valid" || (crash && f.valid) ? { hint: rules } : { rules }),
        summary,
        cases: f.cases,
        vectors: f.vectors,
        fixtures: f.fixtures,
        fixture: f.best.vector.family,
        ...(crash ? { problem: f.best.answer.message } : message ? { problem: message } : {}),
        example: {
          input: `${f.best.vector.id}: ${oneLine(f.best.vector.document)}`,
          response: crash ? crashText(f.best.answer) : f.best.answer,
          expected: expectedOf(f.best.vector),
        },
      };
    });
};

// Which reading each answer to an unspecified vector follows. Either
// verdict is taken, but an answer must still be one: a crash is a crash,
// with a finding, and an answer without a boolean `valid` is malformed.
const verdictOn = (answer) => (answer instanceof Crash ? "crash" : typeof answer?.valid !== "boolean" ? "malformed" : "verdict");
const observedOf = (recorded) => {
  const observed = {};
  for (const { vector, answer } of recorded) {
    if (verdictOn(answer) !== "verdict") continue;
    const label = answer.valid ? `valid (${vector.readings.valid})` : `invalid (${vector.readings.invalid})`;
    observed[label] = (observed[label] ?? 0) + 1;
  }
  return observed;
};
const crashesOf = (recorded) => {
  const crashed = recorded.filter(({ answer }) => verdictOn(answer) === "crash");
  if (crashed.length === 0) return [];
  const best = crashed.reduce((a, b) => (b.vector.document.length < a.vector.document.length ? b : a));
  return [
    {
      kind: "crash",
      checks: [CHECK],
      summary: `${WHEN}, crashes on documents whose verdict the proposal's text doesn't settle, instead of answering`,
      cases: crashed.length,
      vectors: crashed.map(({ vector }) => vector.id),
      fixtures: Object.fromEntries([...Map.groupBy(crashed, ({ vector }) => vector.family)].map(([family, members]) => [family, members.length])),
      fixture: best.vector.family,
      problem: best.answer.message,
      example: { input: `${best.vector.id}: ${oneLine(best.vector.document)}`, response: crashText(best.answer), expected: "valid or invalid: the proposal's text doesn't settle it" },
    },
  ];
};

const TITLE = "With fragment arguments, a document is valid exactly when it breaks none of the proposal's validation rules (graphql-spec#1081)";
const basis = (proposal) =>
  `The proposal's changes to §5: SameArguments and SameVariableScope in Field Selection Merging and the check of two spreads of one fragment, Argument Names, Argument Uniqueness and Required Arguments for a spread's arguments, Values of Correct Type for them and for a fragment variable's default, Variable Uniqueness and Variables Are Input Types for a fragment's variables, and All Variable Uses Defined, All Variables Used and All Variable Usages Are Allowed with a fragment's variables in scope. Each vector is asked with "fragmentArguments": true, and its verdict is Validation.tla's. Vectors the proposal's text doesn't settle are asked and only counted, by the reading the answer follows. ${NOT_A_RULE(proposal)}`;

// Grades the answers to the graded vectors, with the recorded ones: what
// kit/fragment-arguments.mjs folds into the area's report.
export const grade = (data, graded, answers, { skipped = {}, recorded = [], claimed = true } = {}) => {
  const judged = judge(data, graded, answers);
  const crashes = crashesOf(recorded);
  const crashed = crashes.reduce((n, f) => n + f.cases, 0);
  const malformed = judged.filter((j) => j.status === "malformed").length + recorded.filter(({ answer }) => verdictOn(answer) === "malformed").length;
  const failing = judged.filter((j) => j.status !== "pass" && j.status !== "malformed").length + crashed;
  // A crash on an unspecified vector is graded, as a crash; any other
  // answer to one is recorded and not a case.
  const cases = judged.filter((j) => j.status !== "malformed").length + crashed;
  return {
    total: data.vectors.length,
    asked: claimed,
    graded: cases,
    skipped,
    malformed,
    judged,
    check: infoCheck({ title: TITLE, basis: basis(data.proposal), cases, failing, observed: observedOf(recorded) }),
    findings: [...findingsOf(data, judged), ...crashes].sort((a, b) => b.cases - a.cases),
  };
};

// The self-test: deliberately wrong answers to the proposal's vectors.
export const selfTest = (data) => {
  const problems = [];
  const { graded: vectors, informational } = gradedVectors(data, ["custom-directives", "custom-scalar-literals"]);
  const n = vectors.length;
  const invalid = vectors.filter((v) => !v.expected.valid);
  if (n === 0 || invalid.length === 0 || invalid.length === n || informational.length === 0) return { problems: ["the fragment arguments vectors lack a valid, an invalid or an unspecified one"], controls: 0 };
  const right = grade(data, vectors, vectors.map((v) => ({ valid: v.expected.valid })));
  if (right.findings.length || right.check.status !== "pass" || right.check.cases !== n) problems.push("flags the reference's own answers to the fragment arguments vectors");
  const flipped = grade(data, vectors, vectors.map((v) => ({ valid: !v.expected.valid })));
  const flagged = flipped.findings.reduce((sum, f) => sum + f.cases, 0);
  if (flagged !== n || flipped.check.failing !== n || flipped.check.status !== "fail") problems.push(`flags ${flagged} of ${n} flipped fragment arguments verdicts`);
  if (flipped.findings.some((f) => f.checks.length !== 1 || f.checks[0] !== CHECK || !f.summary.startsWith(WHEN))) problems.push("a fragment arguments finding names another check");
  // Every document accepted: each rule some vector breaks is named by a
  // finding, and no valid document is flagged.
  const accepted = grade(data, vectors, vectors.map(() => ({ valid: true })));
  const named = new Set(accepted.findings.flatMap((f) => f.rules ?? []));
  const broken = new Set(invalid.flatMap((v) => Object.keys(v.violations)));
  if (accepted.check.failing !== invalid.length || [...broken].some((r) => !named.has(r)) || accepted.findings.some((f) => f.hint)) {
    problems.push(`with every fragment arguments document accepted, ${accepted.check.failing} of ${invalid.length} invalid ones are flagged, under ${named.size} of ${broken.size} rules`);
  }
  // Every document rejected with one message: one finding, for the valid ones.
  const rejected = grade(data, vectors, vectors.map(() => ({ valid: false, errors: [{ message: 'Unknown argument "x" on fragment "F".' }] })));
  if (rejected.check.failing !== n - invalid.length || rejected.findings.length !== 1 || !rejected.findings[0].hint) {
    problems.push(`with every fragment arguments document rejected, ${rejected.check.failing} of ${n - invalid.length} valid ones are flagged, in ${rejected.findings.length} findings`);
  }
  const crash = grade(data, vectors, vectors.map((v) => Object.assign(new Crash("NullPointerException"), { valid: v.expected.valid })));
  if (crash.check.failing !== n || crash.findings.some((f) => f.kind !== "crash" || f.checks[0] !== CHECK)) problems.push(`counts ${crash.check.failing} of ${n} crashes on fragment arguments vectors as crashes`);
  const malformed = grade(data, vectors, vectors.map((v) => ({ valid: String(v.expected.valid) })));
  if (malformed.malformed !== n || malformed.graded !== 0 || malformed.check.status !== "untested" || malformed.findings.length) problems.push(`counts ${malformed.malformed} of ${n} fragment arguments answers with a string for valid as malformed`);
  // An unspecified vector's verdict is never graded: its answer is recorded
  // under the reading it follows, whichever it is. But a crash on one is a
  // crash, with a finding, and an answer without `valid` is malformed.
  const rightAnswers = vectors.map((v) => ({ valid: v.expected.valid }));
  const crashedOn = grade(data, vectors, rightAnswers, { recorded: informational.map((vector) => ({ vector, answer: new Crash("NullPointerException") })) });
  if (crashedOn.check.failing !== informational.length || crashedOn.findings.length !== 1 || crashedOn.findings[0].kind !== "crash" || crashedOn.check.observed) {
    problems.push("a crash on an unspecified fragment arguments vector isn't a crash finding");
  }
  const malformedOn = grade(data, vectors, rightAnswers, { recorded: informational.map((vector) => ({ vector, answer: {} })) });
  if (malformedOn.malformed !== informational.length || malformedOn.check.failing !== 0 || malformedOn.check.observed) problems.push("an answer without `valid` to an unspecified fragment arguments vector isn't malformed");
  for (const valid of [true, false]) {
    const recorded = grade(data, vectors, vectors.map((v) => ({ valid: v.expected.valid })), { recorded: informational.map((vector) => ({ vector, answer: { valid } })) });
    const label = Object.keys(recorded.check.observed ?? {});
    if (recorded.check.failing !== 0 || label.length !== 1 || !label[0].startsWith(valid ? "valid (" : "invalid (") || recorded.check.observed[label[0]] !== informational.length) {
      problems.push(`an unspecified fragment arguments vector answered ${valid ? "valid" : "invalid"} isn't recorded under its reading`);
    }
  }
  // Without the capability no vector is asked; with it each request has the
  // switch, and a vector that needs another capability waits for it.
  const without = applicable(data, ["custom-directives", "custom-scalar-literals"]);
  const bare = applicable(data, ["fragment-arguments"]);
  const all = applicable(data, ["fragment-arguments", "custom-directives", "custom-scalar-literals"]);
  const needing = data.vectors.filter((v) => !v.unspecified && (v.requires ?? []).length > 0).length;
  if (
    needing === 0 ||
    without.graded.length + without.informational.length !== 0 ||
    bare.graded.length !== n - needing ||
    all.graded.length !== n ||
    all.graded.some((v) => request(data, v).fragmentArguments !== true || typeof request(data, v).schema !== "string")
  ) {
    problems.push(`grades ${without.graded.length} fragment arguments vectors without the capability, ${bare.graded.length} of ${n - needing} with it alone and ${all.graded.length} of ${n} with every capability`);
  }
  // For the controls on the fold (kit/fragment-arguments.mjs).
  return { problems, controls: 11, grades: { failing: flipped, malformed } };
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Asks and grades the proposal's vectors, and logs what they found.
export const run = async ({ adapter, log }) => {
  const data = loadVectors();
  const claimed = claims(adapter.capabilities);
  const { graded: vectors, informational, skipped } = applicable(data, adapter.capabilities);
  // The graded vectors, then the unspecified ones. If the adapter stops
  // answering, the rest of both aren't asked.
  const all = [...vectors, ...informational];
  const { answers: every } = await askEach(adapter, "validate", all, (vector) => request(data, vector));
  const got = answered(all, every);
  const answers = every.slice(0, vectors.length);
  const recorded = informational.slice(0, Math.max(0, every.length - vectors.length)).map((vector, i) => ({ vector, answer: every[vectors.length + i] }));
  const graded = grade(data, vectors.slice(0, answers.length), answers, { skipped: { ...skipped, ...got.skipped }, recorded, claimed });
  if (claimed && got.vectors.length < all.length) log(`i ${plural(all.length - got.vectors.length, "fragment arguments vector")} not asked: the adapter stopped answering`);
  if (claimed) {
    for (const f of graded.findings) {
      log(`i ${f.summary} (${plural(f.cases, "vector")}): informational`);
      log(`    document: ${f.example.input}`);
      log(`    answer:   ${JSON.stringify(f.example.response)}`);
      log(`    expected: ${f.example.expected}`);
    }
    if (graded.malformed) log(`✗ ${plural(graded.malformed, "answer")} to fragment arguments vectors aren't {"valid": true|false}`);
    if (graded.check.note) log(`  fragment arguments, not settled by the proposal's text: ${graded.check.note}`);
    const failing = graded.check.failing;
    log(`${failing === 0 ? "✓" : "i"} fragment arguments (graphql-spec#1081, informational): ${graded.graded - failing} of ${graded.graded} answers agree with the reference`);
  }
  return { ...graded, test: selfTest(data) };
};
