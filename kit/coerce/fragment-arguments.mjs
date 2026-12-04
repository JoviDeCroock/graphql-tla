// The coerce area's vectors for the fragment arguments proposal
// (docs/kit/fragment-arguments.md): requests whose field is selected
// through fragment spreads with arguments, asked with
// `"fragmentArguments": true`, each with Coercion.tla's answer.
//
// The adapter answers as for any coerce request: the execution result and
// the resolver calls. A vector expects one of four outcomes:
//
//   value          the data the reference gives, no errors, and one call
//                  of the field's resolver at each of its positions, with
//                  the arguments the proposal's coercion gives. For a
//                  subscription, one source stream;
//   field-error    the field's own arguments raise (a fragment variable
//                  that is null, for a Non-Null argument): the data with
//                  the field null, an error, and no call of its resolver;
//   spread-error   a spread's arguments can't be coerced: an execution
//                  error where its selection set was being collected. Below
//                  a field, that field's position is null (each item's for
//                  a list, and the error propagates from there), each
//                  error with a path is at one of those positions, and no
//                  field below them is executed. In the root selection set
//                  there is no position: an error, no resolver call, and
//                  data that is null or absent, which the proposal's text
//                  doesn't settle (docs/fragment-arguments.md, gap 1), so
//                  either is taken and which one is recorded;
//   request-error  a subscription's root selection set is collected before
//                  its source stream exists: no data entry, an error, no
//                  resolver call and no source stream.
//
// A request error where the reference executes the request (no data entry,
// an error, no resolver call) has a finding of its own: an implementation
// whose validator rejects a document the proposal's rules allow answers
// that way, and so its coercion was never asked.
//
// Everything counts under the INFO check `fragmentArguments`
// (kit/fragment-arguments.mjs). A vector may need `nested-fields`,
// `subscription-source`, or `unvalidated` where its document is invalid by
// Validation.tla. Without `absent-vs-null`, an argument that is null and
// one that is absent compare alike.

import { Crash, answerOrCrash, crashResponse } from "../areas.mjs";
import { CHECK, NOT_A_RULE, WHEN, claims, infoCheck, loadProposal, proposalRequest } from "../fragment-arguments.mjs";
import { malformed, sameJson } from "./judge.mjs";

export const loadVectors = () => loadProposal("coerce");

// The vectors an adapter with these capabilities is asked, and how many of
// the others are skipped for which capability. None without
// `fragment-arguments`.
export const applicable = (vectors, capabilities) => {
  if (!claims(capabilities)) return { asked: [], skipped: {} };
  const has = new Set(capabilities);
  const asked = [];
  const skipped = {};
  for (const v of vectors) {
    const missing = (v.requires ?? []).filter((c) => !has.has(c));
    if (missing.length === 0) asked.push(v);
    for (const c of missing) skipped[`needs capability ${c}`] = (skipped[`needs capability ${c}`] ?? 0) + 1;
  }
  return { asked, skipped };
};

// What the adapter is sent for a vector.
export const request = (data, v) =>
  proposalRequest({ schema: data.schema, document: v.document, variables: v.variables, ...(v.subscribe ? { subscribe: v.subscribe } : {}) });

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Whether data has the shape of `pattern`: the same maps and lists, null
// where it is null, and any other value at its other leaves (what the
// service's resolver gave).
const shaped = (pattern, data) => {
  if (pattern === null) return data === null;
  if (Array.isArray(pattern)) return Array.isArray(data) && data.length === pattern.length && pattern.every((p, i) => shaped(p, data[i]));
  if (isMap(pattern)) {
    const keys = Object.keys(pattern);
    return isMap(data) && Object.keys(data).length === keys.length && keys.every((k) => Object.hasOwn(data, k) && shaped(pattern[k], data[k]));
  }
  return data !== null && data !== undefined && typeof data !== "object";
};

// What a request error is called where the reference executes the request.
const REFUSED = (vector) =>
  vector.valid ? "answers a document the proposal's rules allow with a request error, without executing it" : "answers with a request error where the proposal gives an execution result";

const withoutNulls = (args) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null));
const startsWith = (path, prefix) => path.length >= prefix.length && prefix.every((segment, i) => sameJson(segment, path[i]));

// Compares a well-formed result with a vector: { ok: true, label? }, or
// { ok: false, reason }. `label` is what a root spread error looked like.
export const compare = (vector, result, capabilities) => {
  const { expected } = vector;
  const { response, calls } = result;
  const sourceCalls = result.sourceCalls ?? [];
  if (!isMap(response)) return { ok: false, reason: "answers with a response that isn't a map" };
  const errors = response.errors ?? [];
  const hasData = Object.hasOwn(response, "data");
  const wrong = (reason) => ({ ok: false, reason });
  const source = () => vector.subscribe === undefined || sourceCalls.length === (vector.sourceCalled ? 1 : 0);
  // A request error: the request failed before execution, as when the
  // implementation's validator rejects the document.
  const refused = !hasData && errors.length > 0 && calls.length === 0;

  if (expected.outcome === "request-error") {
    if (errors.length === 0) return wrong("raises no error for a subscription whose root spread's arguments can't be coerced");
    if (calls.length > 0 || sourceCalls.length > 0) return wrong("creates the source stream of a subscription whose root selection set can't be collected");
    if (hasData) return wrong("answers a subscription whose root selection set can't be collected with an execution result, not a request error");
    return { ok: true };
  }
  if (expected.outcome === "spread-error") {
    if (errors.length === 0) return wrong("raises no error for a spread whose arguments can't be coerced");
    if (expected.depth === 0) {
      if (calls.length > 0) return wrong("executes fields of a root selection set whose spread's arguments can't be coerced");
      if (hasData && response.data !== null) return wrong("answers with data for a root selection set whose spread's arguments can't be coerced");
      return { ok: true, label: hasData ? "a spread error at the root: data is null" : "a spread error at the root: no data entry" };
    }
    if (refused) return wrong(REFUSED(vector));
    if (calls.some((c) => expected.paths.some((p) => c.path.length > p.length && startsWith(c.path, p)))) {
      return wrong("executes fields below a spread whose arguments can't be coerced");
    }
    if (!hasData || !shaped(expected.data, response.data)) return wrong("doesn't null the field whose selection set held a spread whose arguments can't be coerced");
    const pathed = errors.filter((e) => isMap(e) && Array.isArray(e.path));
    if (pathed.some((e) => !expected.paths.some((p) => sameJson(p, e.path)))) return wrong("puts a spread's error at another path than the field whose selection set was being collected");
    if (!source()) return wrong("doesn't create the source stream once for a subscription whose spread error is an event's");
    return { ok: true };
  }
  if (refused) return wrong(REFUSED(vector));
  const atField = calls.filter((c) => expected.paths.some((p) => sameJson(p, c.path)));
  if (expected.outcome === "field-error") {
    if (errors.length === 0) return wrong("raises no error for a field whose argument is a fragment variable it can't take");
    if (atField.length > 0) return wrong("calls the resolver of a field whose arguments can't be coerced");
    if (!hasData || !shaped(expected.data, response.data)) return wrong("doesn't null the field whose arguments can't be coerced");
    return { ok: true };
  }
  // A value.
  if (errors.length > 0) return wrong("raises an error where the proposal coerces the spread's arguments");
  if (!hasData || !shaped(expected.data, response.data)) return wrong("answers with other data than the field's value");
  if (atField.length !== expected.paths.length || new Set(atField.map((c) => JSON.stringify(c.path))).size !== expected.paths.length) {
    return wrong("doesn't call the field's resolver once at each of its positions");
  }
  const same = new Set(capabilities).has("absent-vs-null") ? (args) => sameJson(expected.arguments, args) : (args) => sameJson(withoutNulls(expected.arguments), withoutNulls(args));
  if (!atField.every((c) => same(c.arguments))) return wrong("gives the resolver other arguments than the proposal's coercion gives");
  if (!source()) return wrong("doesn't create the source stream once");
  return { ok: true };
};

const describe = (vector) => {
  const { expected } = vector;
  if (expected.outcome === "value") return `the resolver called with ${JSON.stringify(expected.arguments)}`;
  if (expected.outcome === "field-error") return `a field error: data ${JSON.stringify(expected.data)}`;
  if (expected.outcome === "request-error") return "a request error, and no source stream";
  return expected.depth === 0
    ? "an error, no resolver call, and no data (null, or no entry)"
    : `an execution error at ${expected.paths.map((p) => JSON.stringify(p)).join(" or ")}: data ${JSON.stringify(expected.data)}`;
};

const inputOf = (v) => `${v.document.replace(/\s+/g, " ")}  variables: ${v.variables}${v.subscribe ? `  subscribe: ${v.subscribe}` : ""}`;

// Grades the raw answers to the vectors asked: what
// kit/fragment-arguments.mjs folds into the area's report.
export const grade = (data, asked, answers, { skipped = {}, capabilities = [], claimed = true } = {}) => {
  const findings = new Map();
  const observed = {};
  let bad = 0;
  let failing = 0;
  const problems = [];
  asked.forEach((vector, i) => {
    const answer = answers[i];
    const crash = answer instanceof Crash;
    const problem = crash ? undefined : malformed(answer);
    if (problem) {
      bad++;
      problems.push({ id: vector.id, problem });
      return;
    }
    const verdict = crash ? { ok: false, reason: "gives no response" } : compare(vector, answer, capabilities);
    if (verdict.ok) {
      if (verdict.label) observed[verdict.label] = (observed[verdict.label] ?? 0) + 1;
      return;
    }
    failing++;
    const key = `${crash ? "crash" : ""}\u0000${verdict.reason}`;
    const f = findings.get(key) ?? { ...(crash ? { kind: "crash" } : {}), checks: [CHECK], summary: `${WHEN}, ${verdict.reason}`, cases: 0, fixtures: {} };
    f.cases++;
    f.fixtures[vector.family] = (f.fixtures[vector.family] ?? 0) + 1;
    const input = inputOf(vector);
    if (!f.example || input.length < f.example.input.length) {
      f.fixture = vector.family;
      if (crash) f.problem = answer.message;
      f.example = { vector: vector.id, input, response: crash ? crashResponse(answer) : answer, expected: describe(vector) };
    }
    findings.set(key, f);
  });
  const graded = asked.length - bad;
  return {
    total: data.vectors.length,
    asked: claimed,
    graded,
    skipped,
    malformed: bad,
    problems,
    check: infoCheck({ title: TITLE, basis: basis(data.proposal), cases: graded, failing, observed }),
    findings: [...findings.values()].sort((a, b) => b.cases - a.cases),
  };
};

const TITLE = "With fragment arguments, a spread's arguments are coerced into its fragment's variables, which the fields inside read (graphql-spec#1081)";
const basis = (proposal) =>
  `The proposal's execution text: CollectFields coerces a fragment spread's arguments with the fragment's variable definitions as the argument definitions ("each variable definition is used as the argument definition"), GetScopedVariableValues makes a fragment's variable hide the operation's variable of the same name, and a field's arguments are coerced with the fragment variables it was selected under. Each vector is asked with "fragmentArguments": true, and its answer is Coercion.tla's. Where a spread's arguments can't be coerced, the reference takes the execution error to be the field's whose selection set was being collected; in the root selection set the text doesn't say whether the result has a data entry, so null and no entry are both taken, and counted apart. ${NOT_A_RULE(proposal)}`;

// A result that is the reference's answer to a vector, for the self-test.
const fill = (pattern) => (Array.isArray(pattern) ? pattern.map(fill) : isMap(pattern) ? Object.fromEntries(Object.entries(pattern).map(([k, v]) => [k, fill(v)])) : pattern);
const error = (path) => ({ message: "control", ...(path ? { path } : {}) });
export const rightResult = (vector) => {
  const { expected } = vector;
  const sourceCalls = vector.subscribe === undefined ? {} : { sourceCalls: vector.sourceCalled ? [{ field: "control", arguments: {} }] : [] };
  if (expected.outcome === "request-error") return { response: { errors: [error()] }, calls: [], ...sourceCalls };
  if (expected.outcome === "value") {
    return { response: { data: fill(expected.data) }, calls: expected.paths.map((path) => ({ path, arguments: expected.arguments })), ...sourceCalls };
  }
  const errors = expected.paths.length ? expected.paths.map(error) : [error()];
  return { response: { data: fill(expected.data), errors }, calls: [], ...sourceCalls };
};

// The self-test: deliberately wrong results for the proposal's vectors.
export const selfTest = (data) => {
  const problems = [];
  const { vectors } = data;
  const n = vectors.length;
  const all = ["absent-vs-null"];
  const of = (outcome) => vectors.filter((v) => v.expected.outcome === outcome);
  const below = of("spread-error").filter((v) => v.expected.depth > 0);
  const atRoot = of("spread-error").filter((v) => v.expected.depth === 0);
  if (!of("value").length || !of("field-error").length || !of("request-error").length || !below.length || !atRoot.length) {
    return { problems: ["the fragment arguments vectors lack one of the four outcomes"], controls: 0 };
  }
  const failingOf = (asked, results, capabilities = all) => grade(data, asked, results, { capabilities }).check.failing;
  const right = grade(data, vectors, vectors.map(rightResult), { capabilities: all });
  if (right.check.failing || right.malformed || right.check.status !== "pass" || Object.keys(right.check.observed ?? {}).length !== 1) problems.push("flags the reference's own answers to the fragment arguments vectors");
  // Each vector answered with the next one's answer, where the two differ.
  const next = vectors.map((_, i) => rightResult(vectors[(i + 1) % n]));
  const differ = vectors.filter((v, i) => !compare(v, next[i], all).ok).length;
  const shifted = grade(data, vectors, next, { capabilities: all });
  if (differ < n / 2 || shifted.check.failing !== differ || shifted.findings.some((f) => f.checks.length !== 1 || f.checks[0] !== CHECK || !f.summary.startsWith(WHEN))) {
    problems.push(`flags ${shifted.check.failing} fragment arguments answers taken from the next vector, of ${differ} that differ`);
  }
  const crash = grade(data, vectors, vectors.map(() => new Crash("NullPointerException")), { capabilities: all });
  if (crash.check.failing !== n || crash.findings.length !== 1 || crash.findings[0].kind !== "crash") problems.push(`counts ${crash.check.failing} of ${n} fragment arguments vectors with no response as failing`);
  const bad = grade(data, vectors, vectors.map(() => ({ calls: [] })), { capabilities: all });
  if (bad.malformed !== n || bad.graded !== 0 || bad.check.status !== "untested") problems.push(`counts ${bad.malformed} of ${n} fragment arguments results without a response as malformed`);
  // A value: another argument, an argument left out, and an error beside it.
  const values = of("value");
  const extra = values.map((v) => ({ ...rightResult(v), calls: v.expected.paths.map((path) => ({ path, arguments: { ...v.expected.arguments, extra: 1 } })) }));
  if (failingOf(values, extra) !== values.length) problems.push("an argument the proposal's coercion doesn't give passes");
  const errored = values.map((v) => ({ ...rightResult(v), response: { data: fill(v.expected.data), errors: [error()] } }));
  if (failingOf(values, errored) !== values.length) problems.push("a value with an error beside it passes");
  const uncalled = values.map((v) => ({ ...rightResult(v), calls: [] }));
  if (failingOf(values, uncalled) !== values.length) problems.push("a value whose resolver wasn't called passes");
  // null for an argument the reference leaves out: told apart only with
  // absent-vs-null.
  const empty = values.filter((v) => Object.keys(v.expected.arguments).length === 0);
  const nulled = empty.map((v) => ({ ...rightResult(v), calls: v.expected.paths.map((path) => ({ path, arguments: { v: null } })) }));
  if (empty.length === 0 || failingOf(empty, nulled) !== empty.length || failingOf(empty, nulled, []) !== 0) problems.push("null for an argument that has no value isn't told apart exactly with absent-vs-null");
  // A field error whose resolver ran, and one without an error.
  const fieldErrors = of("field-error");
  const called = fieldErrors.map((v) => ({ ...rightResult(v), calls: v.expected.paths.map((path) => ({ path, arguments: {} })) }));
  if (failingOf(fieldErrors, called) !== fieldErrors.length) problems.push("a field error whose resolver was called passes");
  const silent = [...fieldErrors, ...of("spread-error"), ...of("request-error")];
  if (failingOf(silent, silent.map((v) => ({ ...rightResult(v), response: { data: fill(v.expected.data ?? null) } }))) !== silent.length) problems.push("an error outcome without an error passes");
  // A spread error below a field: a field below it executed, the error at
  // another path, and a request error instead.
  const executed = below.map((v) => ({ ...rightResult(v), calls: [{ path: [...v.expected.paths[0], "int"], arguments: {} }] }));
  if (failingOf(below, executed) !== below.length) problems.push("a field executed below a spread error passes");
  const elsewhere = below.map((v) => ({ ...rightResult(v), response: { data: fill(v.expected.data), errors: [error(["elsewhere"])] } }));
  if (failingOf(below, elsewhere) !== below.length) problems.push("a spread error at another path passes");
  const refused = below.filter((v) => v.expected.data !== null).map((v) => [v, { response: { errors: [error()] }, calls: [], ...(v.subscribe ? { sourceCalls: [] } : {}) }]);
  if (refused.length === 0 || failingOf(refused.map(([v]) => v), refused.map(([, r]) => r)) !== refused.length) problems.push("a request error for a spread error below a field passes");
  // At the root: data null and no data entry both pass, each counted; data
  // and a resolver call don't.
  for (const [response, label] of [
    [{ data: null, errors: [error()] }, "a spread error at the root: data is null"],
    [{ errors: [error()] }, "a spread error at the root: no data entry"],
  ]) {
    const g = grade(data, atRoot, atRoot.map(() => ({ response, calls: [] })), { capabilities: all });
    if (g.check.failing !== 0 || g.check.observed?.[label] !== atRoot.length) problems.push(`${label} isn't taken and counted`);
  }
  if (failingOf(atRoot, atRoot.map(() => ({ response: { data: null, errors: [error()] }, calls: [{ path: ["int"], arguments: {} }] }))) !== atRoot.length) problems.push("a resolver call beside a root spread error passes");
  // A subscription's root spread error: an execution result, or a source
  // stream, isn't a request error.
  const requestErrors = of("request-error");
  if (failingOf(requestErrors, requestErrors.map(() => ({ response: { data: null, errors: [error()] }, calls: [], sourceCalls: [] }))) !== requestErrors.length) problems.push("an execution result for a subscription's root spread error passes");
  if (failingOf(requestErrors, requestErrors.map(() => ({ response: { errors: [error()] }, calls: [], sourceCalls: [{ field: "event", arguments: {} }] }))) !== requestErrors.length) problems.push("a source stream for a subscription's root spread error passes");
  // Without the capability no vector is asked; with it each request has
  // the switch, and a vector that needs another capability waits for it.
  const needing = vectors.filter((v) => (v.requires ?? []).length > 0).length;
  const without = applicable(vectors, ["nested-fields", "subscription-source", "unvalidated"]);
  const bare = applicable(vectors, ["fragment-arguments"]);
  const every = applicable(vectors, ["fragment-arguments", "nested-fields", "subscription-source", "unvalidated"]);
  if (needing === 0 || without.asked.length !== 0 || bare.asked.length !== n - needing || every.asked.length !== n || every.asked.some((v) => request(data, v).fragmentArguments !== true)) {
    problems.push(`asks ${without.asked.length} fragment arguments vectors without the capability, ${bare.asked.length} of ${n - needing} with it alone and ${every.asked.length} of ${n} with every capability`);
  }
  return { problems, controls: 18 };
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Asks and grades the proposal's vectors, and logs what they found.
export const run = async ({ adapter, log }) => {
  const data = loadVectors();
  const capabilities = [...adapter.capabilities];
  const claimed = claims(capabilities);
  const { asked, skipped } = applicable(data.vectors, capabilities);
  const answers = [];
  for (const v of asked) answers.push(await answerOrCrash(adapter, "coerce", request(data, v)));
  const graded = grade(data, asked, answers, { skipped, capabilities, claimed });
  if (claimed) {
    for (const { id, problem } of graded.problems.slice(0, 5)) log(`✗ malformed result for ${id}: ${problem}`);
    for (const f of graded.findings) {
      log(`i ${f.summary} [${CHECK}] (${plural(f.cases, "vector")}): informational`);
      log(`    e.g.:     ${f.example.input}`);
      log(`    got:      ${JSON.stringify(f.example.response)}`);
      log(`    expected: ${f.example.expected}`);
    }
    if (graded.check.note) log(`  fragment arguments: ${graded.check.note}`);
    const failing = graded.check.failing;
    log(`${failing === 0 ? "✓" : "i"} fragment arguments (graphql-spec#1081, informational): ${graded.graded - failing} of ${graded.graded} results match the reference`);
  }
  return { ...graded, test: selfTest(data) };
};
