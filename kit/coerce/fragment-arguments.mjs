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
//                  the arguments the proposal's coercion gives;
//   field-error    the field's own arguments raise (a fragment variable
//                  that is null, for a Non-Null argument): the data with
//                  the field null, one error at each of its positions, and
//                  no call of its resolver;
//   spread-error   a spread's arguments can't be coerced: an execution
//                  error where its selection set was being collected.
//                  Below a field, "it is raised at the response position
//                  whose value is being completed": that position is null
//                  (each item's for a list, and the error propagates from
//                  there), every error is at one of those positions, and
//                  "none of the fields in that selection set are
//                  executed". Each null the error made has an error of
//                  its own: two items that are each null have two, and
//                  a list of Non-Null items that became null needs one,
//                  since an implementation may stop there. In the root
//                  selection set
//                  there is no position: "the data entry in the execution
//                  result must be null", there is one error, it "has no
//                  response path" (no `path` entry), and no resolver is
//                  called;
//   request-error  a subscription's root selection set is collected before
//                  its source stream exists: no data entry, an error, no
//                  resolver call and no source stream.
//
// Whatever the outcome, the result must be one a service could give: every
// error a map with a message, no empty `errors` list, and resolver calls
// only on the way down to the field. A subscription's source stream is
// created once where the reference creates it, for the root field and with
// its coerced arguments, and not at all where it doesn't.
//
// A request error where the reference executes the request (no data entry,
// an error, no resolver call) has a finding of its own: an implementation
// whose validator rejects a document the proposal's rules allow answers
// that way, and so its coercion was never asked.
//
// Everything counts under the INFO check `fragmentArguments`
// (kit/fragment-arguments.mjs). A vector may need `nested-fields`,
// `subscription-source`, or `unvalidated` where its document is invalid by
// Validation.tla. Arguments are compared as the area compares them
// (judge.mjs's sameAnswer): without `absent-vs-null`, null stands for
// absent only at a declared, nullable position.

import { Crash } from "../areas.mjs";
import { CHECK, NOT_A_RULE, WHEN, askEach, asked as answered, claims, crashText, infoCheck, loadProposal, proposalRequest } from "../fragment-arguments.mjs";
import { contextFor, malformed, sameAnswer, sameJson } from "./judge.mjs";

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

// Where an error at `path` shows in the data: the first position on the
// way down that is null. A list of Non-Null items that became null is one
// such position for both of its items; items that are each null are two.
const nulledAt = (data, path) => {
  let value = data;
  for (let k = 0; k < path.length; k++) {
    if (value === null || typeof value !== "object") return path.slice(0, k);
    value = value[path[k]];
  }
  return path;
};

const key = (path) => JSON.stringify(path);
const pathOf = (e) => (Array.isArray(e.path) ? e.path : undefined);

// The response paths of the fields above `paths`: each proper prefix that
// ends in a field's name. Their resolvers run on the way down.
const above = (paths) => {
  const out = new Map();
  for (const path of paths) {
    for (let n = 1; n < path.length; n++) if (typeof path[n - 1] === "string") out.set(key(path.slice(0, n)), path.slice(0, n));
  }
  return [...out.values()];
};
// The fields that ran where a spread error is at `positions`: each
// position's own field, and the fields above it. For the position
// ["items", 0] that is the resolver at ["items"].
const ranFor = (positions) => above(positions.map((p) => [...p, ""]));

// What a request error is called where the reference executes the request.
const REFUSED = (vector) =>
  vector.valid ? "answers a document the proposal's rules allow with a request error, without executing it" : "answers with a request error where the proposal gives an execution result";

// Compares a well-formed result with a vector: { ok: true }, or
// { ok: false, reason }. ctx: how arguments compare (judge.mjs).
export const compare = (vector, result, ctx) => {
  const { expected } = vector;
  const { response, calls } = result;
  const sourceCalls = result.sourceCalls ?? [];
  const wrong = (reason) => ({ ok: false, reason });
  if (!isMap(response)) return wrong("answers with a response that isn't a map");
  const errors = response.errors ?? [];
  const hasData = Object.hasOwn(response, "data");
  // §7.1.1, §7.1.6, §7.1.7 and §7.1.8, whatever the outcome.
  if (Object.keys(response).some((k) => !["data", "errors", "extensions"].includes(k))) return wrong("answers with a top-level entry other than data, errors and extensions");
  if (Object.hasOwn(response, "extensions") && !isMap(response.extensions)) return wrong("answers with extensions that aren't a map");
  if (Object.hasOwn(response, "errors") && errors.length === 0) return wrong("answers with an empty errors list");
  if (!errors.every((e) => isMap(e) && typeof e.message === "string")) return wrong("answers with an error that isn't a map with a message");
  const sameArguments = (field, want, got) => sameAnswer(ctx, { outcome: "value", field, arguments: want }, { outcome: "value", field, arguments: got });
  // The source stream: none where the reference creates none, and where it
  // creates one, one call for the root field with its coerced arguments.
  const source = () => {
    if (vector.subscribe === undefined) return true;
    if (!vector.sourceCalled) return sourceCalls.length === 0;
    const { field, arguments: want } = vector.sourceCall;
    return sourceCalls.length === 1 && sourceCalls[0].field === field && sameArguments(field, want, sourceCalls[0].arguments);
  };
  // Whether a resolver ran anywhere but at these paths, or twice at one.
  const stray = (allowed) => {
    const keys = new Set(allowed.map(key));
    const seen = new Set();
    return calls.some((c) => {
      const k = key(c.path);
      if (!keys.has(k) || seen.has(k)) return true;
      seen.add(k);
      return false;
    });
  };
  // A request error: the request failed before execution, as when the
  // implementation's validator rejects the document.
  const refused = !hasData && errors.length > 0 && calls.length === 0;

  if (expected.outcome === "request-error") {
    if (errors.length === 0) return wrong("raises no error for a subscription whose root spread's arguments can't be coerced");
    if (calls.length > 0 || sourceCalls.length > 0) return wrong("creates the source stream of a subscription whose root selection set can't be collected");
    if (hasData) return wrong("answers a subscription whose root selection set can't be collected with an execution result, not a request error");
    return { ok: true };
  }
  if (errors.length === 0 && expected.outcome !== "value") {
    return wrong(expected.outcome === "field-error" ? "raises no error for a field whose argument is a fragment variable it can't take" : "raises no error for a spread whose arguments can't be coerced");
  }
  if (refused) return wrong(REFUSED(vector));
  if (expected.outcome === "spread-error" && expected.depth === 0) {
    if (calls.length > 0) return wrong("executes fields of a root selection set whose spread's arguments can't be coerced");
    if (!hasData || response.data !== null) return wrong("answers with data for a root selection set whose spread's arguments can't be coerced");
    if (errors.some((e) => Object.hasOwn(e, "path"))) return wrong("gives the error of a spread in the root selection set a response path");
    if (errors.length !== 1) return wrong("raises more than one error for a spread in the root selection set");
    return { ok: true };
  }
  if (expected.outcome === "spread-error") {
    if (stray(ranFor(expected.paths))) return wrong("executes fields below a spread whose arguments can't be coerced, or others the document doesn't select");
    if (!hasData || !shaped(expected.data, response.data)) return wrong("doesn't null the field whose selection set held a spread whose arguments can't be coerced");
    if (!errors.every((e) => pathOf(e) && expected.paths.some((p) => sameJson(p, e.path)))) return wrong("puts a spread's error elsewhere than at the field whose selection set was being collected");
    if (new Set(errors.map((e) => key(e.path))).size !== errors.length) return wrong("raises two errors at one position for a spread whose arguments can't be coerced");
    const shown = (path) => key(nulledAt(expected.data, path));
    if (!expected.paths.every((p) => errors.some((e) => shown(e.path) === shown(p)))) return wrong("leaves a position that a spread's error nulled without its error");
    if (!source()) return wrong("doesn't create the source stream, once and for the root field, of a subscription whose spread error is an event's");
    return { ok: true };
  }
  if (expected.outcome === "field-error") {
    if (calls.some((c) => expected.paths.some((p) => sameJson(p, c.path)))) return wrong("calls the resolver of a field whose arguments can't be coerced");
    if (stray(above(expected.paths))) return wrong("calls resolvers the document doesn't select");
    if (!hasData || !shaped(expected.data, response.data)) return wrong("doesn't null the field whose arguments can't be coerced");
    if (errors.length !== expected.paths.length || !expected.paths.every((p) => errors.some((e) => sameJson(p, pathOf(e))))) {
      return wrong("doesn't raise the field's error once, at the field's position");
    }
    if (!source()) return wrong("doesn't create the source stream once, for the root field");
    return { ok: true };
  }
  // A value.
  if (errors.length > 0) return wrong("raises an error where the proposal coerces the spread's arguments");
  if (!hasData || !shaped(expected.data, response.data)) return wrong("answers with other data than the field's value");
  const atField = calls.filter((c) => expected.paths.some((p) => sameJson(p, c.path)));
  if (atField.length !== expected.paths.length || new Set(atField.map((c) => key(c.path))).size !== expected.paths.length) {
    return wrong("doesn't call the field's resolver once at each of its positions");
  }
  if (stray([...expected.paths, ...above(expected.paths)])) return wrong("calls resolvers the document doesn't select");
  if (!atField.every((c) => sameArguments(vector.field, expected.arguments, c.arguments))) return wrong("gives the resolver other arguments than the proposal's coercion gives");
  if (!source()) return wrong("doesn't create the source stream once, for the root field and with its coerced arguments");
  return { ok: true };
};

const describe = (vector) => {
  const { expected } = vector;
  if (expected.outcome === "value") return `the resolver called with ${JSON.stringify(expected.arguments)}`;
  if (expected.outcome === "field-error") return `a field error: data ${JSON.stringify(expected.data)}`;
  if (expected.outcome === "request-error") return "a request error, and no source stream";
  return expected.depth === 0
    ? "an error without a path, no resolver call, and data: null"
    : `an execution error at ${expected.paths.map((p) => JSON.stringify(p)).join(" or ")}: data ${JSON.stringify(expected.data)}`;
};

const inputOf = (v) => `${v.document.replace(/\s+/g, " ")}  variables: ${v.variables}${v.subscribe ? `  subscribe: ${v.subscribe}` : ""}`;

// Grades the raw answers to the vectors asked: what
// kit/fragment-arguments.mjs folds into the area's report. An `unsupported`
// answer is a crash here: no vector's variables hold a lone surrogate.
export const grade = (data, asked, answers, { skipped = {}, capabilities = [], claimed = true } = {}) => {
  const findings = new Map();
  let bad = 0;
  let failing = 0;
  const problems = [];
  const has = new Set(capabilities);
  asked.forEach((vector, i) => {
    let answer = answers[i];
    if (!(answer instanceof Crash) && typeof answer?.unsupported === "string") answer = new Crash(`answered unsupported for variables without a lone surrogate: ${answer.unsupported}`);
    const crash = answer instanceof Crash;
    const problem = crash ? undefined : malformed(answer);
    if (problem) {
      bad++;
      problems.push({ id: vector.id, problem });
      return;
    }
    const verdict = crash ? { ok: false, reason: "gives no response" } : compare(vector, answer, contextFor(vector, data.inputs, has));
    if (verdict.ok) return;
    failing++;
    const k = `${crash ? "crash" : ""}\u0000${verdict.reason}`;
    const f = findings.get(k) ?? { ...(crash ? { kind: "crash" } : {}), checks: [CHECK], summary: `${WHEN}, ${verdict.reason}`, cases: 0, vectors: [], fixtures: {} };
    f.cases++;
    f.vectors.push(vector.id);
    f.fixtures[vector.family] = (f.fixtures[vector.family] ?? 0) + 1;
    const input = inputOf(vector);
    if (!f.example || input.length < f.example.input.length) {
      f.fixture = vector.family;
      if (crash) f.problem = answer.message;
      f.example = { vector: vector.id, input, response: crash ? crashText(answer) : answer, expected: describe(vector) };
    }
    findings.set(k, f);
  });
  const graded = asked.length - bad;
  return {
    total: data.vectors.length,
    asked: claimed,
    graded,
    skipped,
    malformed: bad,
    problems,
    check: infoCheck({ title: TITLE, basis: basis(data.proposal), cases: graded, failing }),
    findings: [...findings.values()].sort((a, b) => b.cases - a.cases),
  };
};

const TITLE = "With fragment arguments, a spread's arguments are coerced into its fragment's variables, which the fields inside read (graphql-spec#1081)";
const basis = (proposal) =>
  `The proposal's execution text: CollectFields coerces a fragment spread's arguments with the fragment's variable definitions as the argument definitions ("each variable definition is used as the argument definition"), GetScopedVariableValues makes a fragment's variable hide the operation's variable of the same name, and a field's arguments are coerced with the fragment variables it was selected under. Each vector is asked with "fragmentArguments": true, and its answer is Coercion.tla's. Where a spread's arguments can't be coerced: "none of the fields in that selection set are executed"; "If such an error is raised by CollectSubfields() during CompleteValue(), it is raised at the response position whose value is being completed"; and "If such an error is raised while collecting the root selection set, it does not occur at a response position and so has no response path: the data entry in the execution result must be null and the error must be added to the errors list." For a subscription's root selection set it "is a request error". ${NOT_A_RULE(proposal)}`;

// A result that is the reference's answer to a vector, for the self-test:
// the fields above the field ran, each once.
const fill = (pattern) => (Array.isArray(pattern) ? pattern.map(fill) : isMap(pattern) ? Object.fromEntries(Object.entries(pattern).map(([k, v]) => [k, fill(v)])) : pattern);
const error = (path) => ({ message: "control", ...(path ? { path } : {}) });
const call = (path, args = {}) => ({ path, arguments: args });
export const rightResult = (vector) => {
  const { expected } = vector;
  const sourceCalls = vector.subscribe === undefined ? {} : { sourceCalls: vector.sourceCalled ? [{ field: vector.sourceCall.field, arguments: vector.sourceCall.arguments }] : [] };
  if (expected.outcome === "request-error") return { response: { errors: [error()] }, calls: [], ...sourceCalls };
  if (expected.outcome === "value") {
    return { response: { data: fill(expected.data) }, calls: [...above(expected.paths).map((p) => call(p)), ...expected.paths.map((p) => call(p, expected.arguments))], ...sourceCalls };
  }
  if (expected.outcome === "field-error") return { response: { data: fill(expected.data), errors: expected.paths.map(error) }, calls: above(expected.paths).map((p) => call(p)), ...sourceCalls };
  if (expected.depth === 0) return { response: { data: null, errors: [error()] }, calls: [], ...sourceCalls };
  return { response: { data: fill(expected.data), errors: expected.paths.map(error) }, calls: ranFor(expected.paths).map((p) => call(p)), ...sourceCalls };
};

// The self-test: deliberately wrong results for the proposal's vectors.
// Each control changes one thing about the reference's own answer, and
// says how many vectors that must flag.
export const selfTest = (data) => {
  const problems = [];
  const { vectors } = data;
  const n = vectors.length;
  const all = ["absent-vs-null"];
  const of = (outcome) => vectors.filter((v) => v.expected.outcome === outcome);
  const values = of("value");
  const fieldErrors = of("field-error");
  const requestErrors = of("request-error");
  const below = of("spread-error").filter((v) => v.expected.depth > 0);
  const atRoot = of("spread-error").filter((v) => v.expected.depth === 0);
  const streams = vectors.filter((v) => v.sourceCalled);
  if (!values.length || !fieldErrors.length || !requestErrors.length || !below.length || !atRoot.length || !streams.length) {
    return { problems: ["the fragment arguments vectors lack one of the outcomes"], controls: 0 };
  }
  let controls = 0;
  // `change` makes a wrong result from a vector's right one. Every one of
  // `subset` must then be flagged (or `want` of them), with these
  // capabilities.
  const flagged = (name, subset, change, capabilities = all, want = subset.length) => {
    controls++;
    const got = grade(data, subset, subset.map((v) => change(rightResult(v), v)), { capabilities }).check.failing;
    if (subset.length === 0 || got !== want) problems.push(`${name}: ${got} of ${subset.length} fragment arguments vectors flagged, not ${want}`);
  };
  const withResponse = (response) => (right) => ({ ...right, response });
  const atPositions = (v, c) => v.expected.paths.some((p) => sameJson(p, c.path));

  controls++;
  const right = grade(data, vectors, vectors.map(rightResult), { capabilities: all });
  if (right.check.failing || right.malformed || right.check.status !== "pass" || right.check.cases !== n) problems.push("flags the reference's own answers to the fragment arguments vectors");
  // Each vector answered with the next one's answer: flagged exactly where
  // the two vectors' own answers differ (two root spread errors have the
  // same one, whatever field they were on the way to).
  controls++;
  const differ = vectors.filter((v, i) => !sameJson(rightResult(v), rightResult(vectors[(i + 1) % n]))).length;
  const shifted = grade(data, vectors, vectors.map((_, i) => rightResult(vectors[(i + 1) % n])), { capabilities: all });
  if (differ < n / 2 || shifted.check.failing !== differ || shifted.findings.some((f) => f.checks.length !== 1 || f.checks[0] !== CHECK || !f.summary.startsWith(WHEN))) {
    problems.push(`flags ${shifted.check.failing} fragment arguments answers taken from the next vector, of ${differ} that expect something else`);
  }
  controls++;
  const crash = grade(data, vectors, vectors.map(() => new Crash("NullPointerException")), { capabilities: all });
  if (crash.check.failing !== n || crash.findings.length !== 1 || crash.findings[0].kind !== "crash") problems.push(`counts ${crash.check.failing} of ${n} fragment arguments vectors with no response as failing`);
  controls++;
  const unsupported = grade(data, vectors, vectors.map(() => ({ unsupported: "lone surrogate: control" })), { capabilities: all });
  if (unsupported.check.failing !== n || unsupported.malformed !== 0 || unsupported.findings.some((f) => f.kind !== "crash")) problems.push("an `unsupported` answer to a fragment arguments vector isn't a crash");
  controls++;
  const bad = grade(data, vectors, vectors.map(() => ({ calls: [] })), { capabilities: all });
  if (bad.malformed !== n || bad.graded !== 0 || bad.check.status !== "untested") problems.push(`counts ${bad.malformed} of ${n} fragment arguments results without a response as malformed`);

  // Whatever the outcome: an error that isn't a map with a message, an
  // empty errors list, and a resolver the document doesn't select.
  const erring = vectors.filter((v) => v.expected.outcome !== "value");
  const executed = vectors.filter((v) => v.expected.outcome !== "request-error" && !(v.expected.outcome === "spread-error" && v.expected.depth === 0));
  flagged("an error that is null", erring, (r) => ({ ...r, response: { ...r.response, errors: [null] } }));
  flagged("an error without a message", erring, (r) => ({ ...r, response: { ...r.response, errors: r.response.errors.map(({ message: _, ...e }) => e) } }));
  flagged("an empty errors list beside a value", values, (r) => ({ ...r, response: { ...r.response, errors: [] } }));
  flagged("a call of a resolver the document doesn't select", executed, (r) => ({ ...r, calls: [...r.calls, call(["invented"])] }));
  flagged("a top-level entry the response format doesn't have", vectors, (r) => ({ ...r, response: { ...r.response, label: "x" } }));
  flagged("extensions that aren't a map", vectors, (r) => ({ ...r, response: { ...r.response, extensions: [] } }));
  const withParents = executed.filter((v) => rightResult(v).calls.some((c) => !atPositions(v, c)));
  flagged("a parent's resolver called twice", withParents, (r, v) => ({ ...r, calls: [...r.calls, r.calls.find((c) => !atPositions(v, c))] }));

  // A value.
  flagged("an argument the proposal's coercion doesn't give", values, (r, v) => ({ ...r, calls: r.calls.map((c) => (atPositions(v, c) ? call(c.path, { ...c.arguments, extra: 1 }) : c)) }));
  flagged("an error beside a value", values, (r) => ({ ...r, response: { ...r.response, errors: [error()] } }));
  flagged("a value with other data", values, (r) => ({ ...r, response: { data: { other: "ok" } } }));
  flagged("a value whose resolver wasn't called", values, (r, v) => ({ ...r, calls: r.calls.filter((c) => !atPositions(v, c)) }));
  flagged("a resolver called twice at one position", values, (r, v) => ({ ...r, calls: [...r.calls, call(v.expected.paths[0], v.expected.arguments)] }));
  // null where the reference gives no argument: told apart with
  // absent-vs-null, and alike without it. An argument the field doesn't
  // declare is wrong either way, null or not.
  const empty = values.filter((v) => Object.keys(v.expected.arguments).length === 0 && !/!$/.test(Object.values(data.inputs.fields[v.field])[0]));
  const nulled = (nameOf) => (r, v) => ({ ...r, calls: r.calls.map((c) => (atPositions(v, c) ? call(c.path, { [nameOf(v)]: null }) : c)) });
  const declared = (v) => Object.keys(data.inputs.fields[v.field])[0];
  flagged("null for an argument that has no value, with absent-vs-null", empty, nulled(declared));
  flagged("null for an argument that has no value, without absent-vs-null", empty, nulled(declared), [], 0);
  flagged("null for an argument the field doesn't declare, without absent-vs-null", empty, nulled(() => "undeclared"), []);
  // An input object's nullable field given as null: the same.
  const objects = values.filter((v) => isMap(v.expected.arguments.v) && !Object.hasOwn(v.expected.arguments.v, "label"));
  const labelled = (r, v) => ({ ...r, calls: r.calls.map((c) => (atPositions(v, c) ? call(c.path, { v: { ...v.expected.arguments.v, label: null } }) : c)) });
  flagged("null for an input field that has no value, with absent-vs-null", objects, labelled);
  flagged("null for an input field that has no value, without absent-vs-null", objects, labelled, [], 0);

  // A field error.
  flagged("a field error whose resolver was called", fieldErrors, (r, v) => ({ ...r, calls: [...r.calls, call(v.expected.paths[0])] }));
  flagged("a field error without an error", fieldErrors, (r) => withResponse({ data: r.response.data })(r));
  flagged("a field error with other data", fieldErrors, (r) => ({ ...r, response: { ...r.response, data: { other: null } } }));
  flagged("a field error at another path", fieldErrors, (r) => ({ ...r, response: { ...r.response, errors: [error(["elsewhere"])] } }));
  flagged("a field error raised twice", fieldErrors, (r) => ({ ...r, response: { ...r.response, errors: [...r.response.errors, ...r.response.errors] } }));

  // A spread error below a field.
  flagged("a spread error without an error", below, (r) => withResponse({ data: r.response.data })(r));
  flagged("a field executed below a spread error", below, (r, v) => ({ ...r, calls: [...r.calls, call([...v.expected.paths[0], "int"])] }));
  flagged("a spread error at another path", below, (r) => ({ ...r, response: { ...r.response, errors: [error(["elsewhere"])] } }));
  flagged("a spread error without a path", below, (r) => ({ ...r, response: { ...r.response, errors: [error()] } }));
  flagged("a spread error raised twice at one position", below, (r) => ({ ...r, response: { ...r.response, errors: [...r.response.errors, r.response.errors[0]] } }));
  flagged("a spread error with other data", below, (r) => ({ ...r, response: { ...r.response, data: { other: "ok" } } }));
  flagged("a request error for a spread error below a field", below, (r) => ({ ...r, response: { errors: [error()] }, calls: [] }));
  // The same without the data entry only: the fields above did run, so it
  // is no request error either.
  flagged("a spread error below a field without a data entry", below, (r) => ({ ...r, response: { errors: r.response.errors } }));
  // A list of Non-Null items is null after its first item's error, so the
  // second item's may be left out. A list whose items stay, each null,
  // needs an error for each.
  const lists = below.filter((v) => v.expected.paths.length > 1);
  const kept = lists.filter((v) => new Set(v.expected.paths.map((p) => key(nulledAt(v.expected.data, p)))).size === v.expected.paths.length);
  const gone = lists.filter((v) => !kept.includes(v));
  const firstOnly = (r, v) => ({ ...r, response: { ...r.response, errors: [error(v.expected.paths[0])] } });
  flagged("one error for two items that a spread error nulled", kept, firstOnly);
  flagged("one error for a list that a spread error nulled", gone, firstOnly, all, 0);

  // A spread error at the root: data must be null, the error has no path,
  // no resolver runs, and a request error is the finding of its own.
  flagged("a root spread error without an error", atRoot, withResponse({ data: null }));
  flagged("data beside a root spread error", atRoot, withResponse({ data: {}, errors: [error()] }));
  flagged("a root spread error with a response path", atRoot, withResponse({ data: null, errors: [error(["int"])] }));
  flagged("a root spread error with an empty path", atRoot, withResponse({ data: null, errors: [{ message: "control", path: [] }] }));
  flagged("a root spread error with a null path", atRoot, withResponse({ data: null, errors: [{ message: "control", path: null }] }));
  flagged("two errors for a root spread error", atRoot, withResponse({ data: null, errors: [error(), error()] }));
  flagged("a resolver call beside a root spread error", atRoot, (r) => ({ ...r, calls: [call(["int"])] }));
  controls++;
  const refusedAtRoot = grade(data, atRoot, atRoot.map(() => ({ response: { errors: [error()] }, calls: [] })), { capabilities: all });
  if (refusedAtRoot.check.failing !== atRoot.length || refusedAtRoot.findings.some((f) => !f.summary.includes("with a request error"))) problems.push("a request error for a root spread error passes, or isn't called one");

  // A subscription's root spread error.
  flagged("a request error without an error", requestErrors, withResponse({}));
  flagged("an execution result for a subscription's root spread error", requestErrors, withResponse({ data: null, errors: [error()] }));
  flagged("a source stream for a subscription's root spread error", requestErrors, (r) => ({ ...r, sourceCalls: [{ field: "event", arguments: {} }] }));
  flagged("a resolver call for a subscription's root spread error", requestErrors, (r) => ({ ...r, calls: [call(["event"])] }));
  // The source stream, where the reference creates one.
  flagged("no source stream", streams, (r) => ({ ...r, sourceCalls: [] }));
  flagged("two source streams", streams, (r) => ({ ...r, sourceCalls: [...r.sourceCalls, ...r.sourceCalls] }));
  flagged("a source stream for another field", streams, (r) => ({ ...r, sourceCalls: [{ ...r.sourceCalls[0], field: "other" }] }));
  flagged("a source stream with other arguments", streams, (r) => ({ ...r, sourceCalls: [{ ...r.sourceCalls[0], arguments: { ...r.sourceCalls[0].arguments, extra: 999 } }] }));

  // Without the capability no vector is asked; with it each request has
  // the switch, and a vector that needs another capability waits for it.
  controls++;
  const needing = vectors.filter((v) => (v.requires ?? []).length > 0).length;
  const without = applicable(vectors, ["nested-fields", "subscription-source", "unvalidated"]);
  const bare = applicable(vectors, ["fragment-arguments"]);
  const every = applicable(vectors, ["fragment-arguments", "nested-fields", "subscription-source", "unvalidated"]);
  if (needing === 0 || without.asked.length !== 0 || bare.asked.length !== n - needing || every.asked.length !== n || every.asked.some((v) => request(data, v).fragmentArguments !== true)) {
    problems.push(`asks ${without.asked.length} fragment arguments vectors without the capability, ${bare.asked.length} of ${n - needing} with it alone and ${every.asked.length} of ${n} with every capability`);
  }
  // For the controls on the fold (kit/fragment-arguments.mjs).
  return { problems, controls, grades: { failing: crash, malformed: bad } };
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Asks and grades the proposal's vectors, and logs what they found.
export const run = async ({ adapter, log }) => {
  const data = loadVectors();
  const capabilities = [...adapter.capabilities];
  const claimed = claims(capabilities);
  const { asked, skipped } = applicable(data.vectors, capabilities);
  const { answers } = await askEach(adapter, "coerce", asked, (v) => request(data, v));
  const got = answered(asked, answers);
  const graded = grade(data, got.vectors, answers, { skipped: { ...skipped, ...got.skipped }, capabilities, claimed });
  if (claimed) {
    if (got.vectors.length < asked.length) log(`i ${plural(asked.length - got.vectors.length, "fragment arguments vector")} not asked: the adapter stopped answering`);
    for (const { id, problem } of graded.problems.slice(0, 5)) log(`✗ malformed result for ${id}: ${problem}`);
    for (const f of graded.findings) {
      log(`i ${f.summary} [${CHECK}] (${plural(f.cases, "vector")}): informational`);
      log(`    e.g.:     ${f.example.input}`);
      log(`    got:      ${JSON.stringify(f.example.response)}`);
      log(`    expected: ${f.example.expected}`);
    }
    const failing = graded.check.failing;
    log(`${failing === 0 ? "✓" : "i"} fragment arguments (graphql-spec#1081, informational): ${graded.graded - failing} of ${graded.graded} results match the reference`);
  }
  return { ...graded, test: selfTest(data) };
};
