// Negative controls for the checks the recorded corpus (controls.json)
// can't exercise: those that need a capability its graphql-js recordings
// don't use (parent-values, subscription-stream, custom-scalar-results,
// scalar-results), or a fault graphql-js can't be made to commit (an error
// without locations, a repeated key, an ID written as a number). check()
// runs them with the corpus: each base must pass, and
// have none of the SHOULD warnings in its `quiet`; each control must be
// caught by the check it names, as a malformed case ("malformed") or as a
// SHOULD warning on a well-formed one ("warning").
//
// Some are made from the corpus's bases, so they follow the fixtures; the
// stream logs are written out by hand, since a stream's lifecycle case has
// no trace or response of its own. The scalar controls run on a fixture of
// their own (SCALAR_FIXTURE), which only these controls see: they're
// malformed cases, which never reach the reference.

import { Kind, buildASTSchema, getNamedType, isListType, isNonNullType, isObjectType, parse, print } from "graphql17";
import { positions } from "./positions.mjs";

const isIndex = (segment) => /^(0|[1-9]\d*)$/.test(segment ?? "");
const errorsOf = (c) => (Array.isArray(c.response?.errors) ? c.response.errors : []);

// A case as an adapter with parent-values would have reported it: each
// object outcome named by its path, each field's call naming its parent's.
const withParents = (c, fixture) => {
  const event = fixture.operationType === "subscription" ? "event-1" : undefined;
  const settled = new Map();
  const trace = c.trace.map((e) => {
    if (e.settle) {
      const outcome = e.outcome.kind === "object" ? { ...e.outcome, token: `o:${e.settle.join(".")}` } : e.outcome;
      settled.set(e.settle.join("."), outcome);
      return { ...e, outcome };
    }
    const path = e.call.map(String);
    if (isIndex(path.at(-1))) return e;
    const parent = path.length === 1 ? (event ?? "root") : (settled.get(path.slice(0, -1).join("."))?.token ?? null);
    return { ...e, parent };
  });
  return { ...c, trace, initialValue: "root", ...(event ? { event } : {}) };
};

// The trace with the parent of the first call `pick` selects replaced by
// `parent` (or removed, if undefined).
const reparent = (c, pick, parent) => {
  const i = c.trace.findIndex((e) => e.call && "parent" in e && pick(e.call));
  if (i === -1) return null;
  const { parent: _, ...call } = c.trace[i];
  const trace = [...c.trace];
  trace[i] = parent === undefined ? call : { ...call, parent };
  return { ...c, trace };
};

// A fixture with a custom scalar, an Int and an ID, for the
// custom-scalar-results and scalar-results controls.
const SCALAR_SOURCE = `
type Query { price: Money count: Int id: ID }
scalar Money
query { price count id }
`;
export const SCALAR_FIXTURE = (() => {
  const parsed = parse(SCALAR_SOURCE);
  const types = parsed.definitions.filter((d) => d.kind !== Kind.OPERATION_DEFINITION);
  const operations = parsed.definitions.filter((d) => d.kind === Kind.OPERATION_DEFINITION);
  return {
    id: "scalarControl",
    sdl: print({ kind: Kind.DOCUMENT, definitions: types }),
    document: print({ kind: Kind.DOCUMENT, definitions: operations }),
    schema: buildASTSchema({ kind: Kind.DOCUMENT, definitions: types }),
    operationType: "query",
    variables: {},
    maxListLength: 2,
    errorPropagation: true,
    invalidResults: false,
    spec: [],
    requires: [],
  };
})();

// Stream logs: what a conforming implementation reports for each kind of
// scenario, and ways to get it wrong.
const emit = (event) => ({ kit: "emit", event });
const result = (event) => ({ adapter: "response", ...(event ? { event } : {}) });
const COMPLETE = { kit: "complete" };
const FAIL = { kit: "fail", message: "the source stream failed" };
const CANCEL = { kit: "cancel" };
const DONE = { adapter: "done" };
const STREAM_ERROR = { adapter: "stream-error", message: "the source stream failed" };
const SOURCE_CANCELLED = { adapter: "source-cancelled" };

const STREAM_BASES = [
  ["the source completes before any event", [COMPLETE, DONE]],
  ["one event, then the source completes", [emit(1), result(1), COMPLETE, DONE]],
  ["two events, then the source fails", [emit(1), result(1), emit(2), result(2), FAIL, STREAM_ERROR]],
  ["the source fails, and a stream of results ends with an error item", [emit(1), result(1), FAIL, { adapter: "response", errors: true }, DONE]],
  ["an event whose root field raises, another event, then the source completes", [emit(1), result(1), emit(2), result(2), COMPLETE, DONE]],
  ["cancelled after an event", [emit(1), result(1), CANCEL, SOURCE_CANCELLED, DONE]],
  ["cancelled while an event executes", [emit(1), result(1), emit(2), CANCEL, SOURCE_CANCELLED, DONE]],
];

const STREAM_CONTROLS = [
  ["drops an event's result", "eventPerSourceEvent", [emit(1), result(1), emit(2), COMPLETE, DONE]],
  ["yields a result for no source event", "eventPerSourceEvent", [emit(1), result(1), result(), COMPLETE, DONE]],
  ["completes with an error instead of yielding an event's result", "eventPerSourceEvent", [emit(1), STREAM_ERROR]],
  ["yields a result after the response stream completed", "eventPerSourceEvent", [emit(1), result(1), COMPLETE, DONE, result()]],
  ["completes after an event whose data is null, though the source goes on", "streamEndsOnlyForCause", [emit(1), result(1), DONE]],
  ["completes with an error when the source completes", "completesWithSource", [COMPLETE, STREAM_ERROR]],
  ["never completes after the source completes", "completesWithSource", [emit(1), result(1), COMPLETE]],
  ["completes normally when the source fails", "failsWithSource", [emit(1), result(1), FAIL, DONE]],
  ["never completes after the source fails", "failsWithSource", [FAIL]],
  ["yields a result without errors after the source failed, then completes normally", "failsWithSource", [emit(1), result(1), FAIL, result(), DONE]],
  ["completes with an error when cancelled", "cancelCompletes", [CANCEL, SOURCE_CANCELLED, STREAM_ERROR]],
  ["never completes when cancelled", "cancelCompletes", [emit(1), result(1), CANCEL, SOURCE_CANCELLED]],
  ["doesn't cancel the source when cancelled", "cancelCancelsSource", [CANCEL, DONE]],
  ["yields an event's result after the client cancelled", "nothingAfterCancel", [emit(1), result(1), emit(2), CANCEL, SOURCE_CANCELLED, result(2), DONE]],
];

// Incremental streams (@defer and @stream, the proposal graphql-spec#1110):
// cases written out by hand, as an adapter with incremental-defer or
// incremental-stream reports them. Each has the trace up to the stream's
// end, the initial result as `response`, and `incremental`: where in the
// trace each result arrived, the later results, and how the stream ended.
const call = (path, type) => ({ call: path, type });
const settle = (path, outcome) => ({ settle: path, outcome });
const OBJECT = (type) => ({ kind: "object", type });
const LEAF = { kind: "leaf" };
const FAILS = { kind: "error" };
const raised = (path) => ({ message: `resolver at ${path.join(".")} failed`, path });
const incremental = (fixture, trace, at, response, updates) => ({
  v: 1,
  fixture,
  trace,
  response,
  incremental: { at, updates: updates.map(([index, update]) => ({ at: index, response: update })), ended: "done" },
});

// The `defer` fixture: `profile` is deferred, with `handle` (Non-Null) and
// `bio` settling to `handle` and `bio`.
const deferCase = (handle, bio, update) => {
  const trace = [
    call(["me"], "User"),
    settle(["me"], OBJECT("User")),
    call(["me", "id"], "ID!"),
    call(["me", "name"], "String"),
    settle(["me", "id"], LEAF),
    settle(["me", "name"], LEAF),
    call(["me", "profile"], "Profile!"),
    settle(["me", "profile"], OBJECT("Profile")),
    call(["me", "profile", "handle"], "String!"),
    call(["me", "profile", "bio"], "String"),
    settle(["me", "profile", "handle"], handle),
    settle(["me", "profile", "bio"], bio),
  ];
  return incremental(
    "defer",
    trace,
    6,
    { data: { me: { id: "v", name: "v" } }, pending: [{ id: "0", path: ["me"], label: "Profile" }], hasNext: true },
    [[trace.length, update]],
  );
};
const PROFILE = { profile: { handle: "v", bio: "v" } };
const DEFER_OK = deferCase(LEAF, LEAF, { hasNext: false, incremental: [{ id: "0", data: PROFILE }], completed: [{ id: "0" }] });
const BIO = ["me", "profile", "bio"];
const HANDLE = ["me", "profile", "handle"];
const DEFER_NULLED = deferCase(LEAF, FAILS, {
  hasNext: false,
  incremental: [{ id: "0", data: { profile: { handle: "v", bio: null } }, errors: [raised(BIO)] }],
  completed: [{ id: "0" }],
});
const DEFER_FAILED = deferCase(FAILS, LEAF, { hasNext: false, completed: [{ id: "0", errors: [raised(HANDLE)] }] });

// A case with its initial result, or its one update, changed.
const withInitial = (c, change) => ({ ...c, response: change(c.response) });
const withUpdate = (c, change) => ({ ...c, incremental: { ...c.incremental, updates: c.incremental.updates.map((u) => ({ ...u, response: change(u.response) })) } });
const without = (key) => ({ [key]: _, ...rest }) => rest;

// [name, the clause of Incremental!StreamClauses that catches it, case]
const DEFER_CONTROLS = [
  ["sends a deferred field with the initial result too", "dataMatches", withInitial(DEFER_OK, (r) => ({ ...r, data: { me: { ...r.data.me, ...PROFILE } } }))],
  ["sends a field the client already has with the deferred fragment", "dataMatches", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [{ id: "0", data: { name: "v", ...PROFILE } }] }))],
  ["sends an incremental result with no field", "dataMatches", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [{ id: "0", data: {} }, ...r.incremental] }))],
  ["sends the data of a fragment that failed", "dataMatches", withUpdate(DEFER_FAILED, (r) => ({ ...r, incremental: [{ id: "0", data: { profile: null }, errors: [raised(HANDLE)] }], completed: [{ id: "0" }] }))],
  ["sends a fragment's data before its resolvers settled", "complete", { ...DEFER_OK, incremental: { ...DEFER_OK.incremental, updates: DEFER_OK.incremental.updates.map((u) => ({ ...u, at: u.at - 1 })) } }],
  ["writes an incremental result's keys out of order", "keyOrder", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [{ id: "0", data: { profile: { bio: "v", handle: "v" } } }] }))],
  ["drops the error beside an incremental result", "nullsExplained", withUpdate(DEFER_NULLED, (r) => ({ ...r, incremental: r.incremental.map(without("errors")) }))],
  ["reports an error beside an incremental result that nothing raised", "errorsWereRaised", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [{ ...r.incremental[0], errors: [raised(HANDLE)] }] }))],
  ["reports an error twice beside an incremental result", "errorPathsUnique", withUpdate(DEFER_NULLED, (r) => ({ ...r, incremental: [{ ...r.incremental[0], errors: [raised(BIO), raised(BIO)] }] }))],
  ["reports an error beside an incremental result that nulled nothing in it", "errorsInsideNulls", withUpdate(DEFER_NULLED, (r) => ({ ...r, incremental: [{ ...r.incremental[0], errors: [raised(BIO), raised(["me", "profile"])] }] }))],
  ["uses one id for two pending notices", "pendingIdUnique", withInitial(DEFER_OK, (r) => ({ ...r, pending: [...r.pending, { id: "0", path: [], label: "Profile" }] }))],
  ["announces a @defer the operation doesn't have", "pendingKnown", withInitial(DEFER_OK, (r) => ({ ...r, pending: [{ id: "0", path: ["me"], label: "Other" }] }))],
  ["leaves the label out of a pending notice", "pendingKnown", withInitial(DEFER_OK, (r) => ({ ...r, pending: [{ id: "0", path: ["me"] }] }))],
  ["sends an incremental result under an id it never announced", "incrementalKnown", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [...r.incremental, { id: "7", data: {} }] }))],
  ["completes an id it never announced", "completedKnown", withUpdate(DEFER_OK, (r) => ({ ...r, completed: [...r.completed, { id: "7" }] }))],
  ["completes a fragment twice", "completedKnown", withUpdate(DEFER_OK, (r) => ({ ...r, completed: [{ id: "0" }, { id: "0" }] }))],
  ["completes a fragment without sending its data", "completedMatches", withUpdate(DEFER_OK, without("incremental"))],
  ["completes a fragment that failed without errors", "completedMatches", withUpdate(DEFER_FAILED, (r) => ({ ...r, completed: [{ id: "0" }] }))],
  ["completes a fragment with errors though nothing in it failed", "completedMatches", withUpdate(DEFER_NULLED, (r) => ({ hasNext: false, completed: [{ id: "0", errors: [raised(BIO)] }] }))],
  ["never completes a fragment it announced", "pendingCompleted", withUpdate(DEFER_OK, without("completed"))],
  ["says hasNext: true in the last result", "hasNext", withUpdate(DEFER_OK, (r) => ({ ...r, hasNext: true }))],
  ["says hasNext: false before the last result", "hasNext", withInitial(DEFER_OK, (r) => ({ ...r, hasNext: false }))],
];

// [name, what the format check says of it]: malformed cases, each caught
// as `incrementalFormat` before the reference sees the stream.
const FORMAT_CONTROLS = [
  ["leaves pending out of the initial incremental stream result", withInitial(DEFER_OK, without("pending"))],
  ["sends an empty pending list", withInitial(DEFER_OK, (r) => ({ ...r, pending: [] }))],
  ["leaves hasNext out of an incremental stream update result", withUpdate(DEFER_OK, without("hasNext"))],
  ["sends data in an incremental stream update result", withUpdate(DEFER_OK, (r) => ({ ...r, data: PROFILE }))],
  ["sends errors in an incremental stream update result", withUpdate(DEFER_NULLED, (r) => ({ ...r, errors: [raised(BIO)] }))],
  ["sends an empty incremental list", withUpdate(DEFER_FAILED, (r) => ({ ...r, incremental: [] }))],
  ["sends a pending notice without a path", withInitial(DEFER_OK, (r) => ({ ...r, pending: [{ id: "0", label: "Profile" }] }))],
  ["sends a pending notice whose id is a number", withInitial(DEFER_OK, (r) => ({ ...r, pending: [{ id: 0, path: ["me"], label: "Profile" }] }))],
  ["sends an incremental result with neither data nor items", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [{ id: "0" }] }))],
  ["sends an incremental result with both data and items", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [{ id: "0", data: PROFILE, items: [] }] }))],
  ["sends a completion notice with an empty list of errors", withUpdate(DEFER_OK, (r) => ({ ...r, completed: [{ id: "0", errors: [] }] }))],
  ["adds an entry to a pending notice", withInitial(DEFER_OK, (r) => ({ ...r, pending: [{ ...r.pending[0], subPath: [] }] }))],
  ["sends a thousand incremental results where one is due", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: Array(1000).fill(r.incremental[0]) }))],
  ["gives an incremental result extensions that aren't a map", withUpdate(DEFER_OK, (r) => ({ ...r, incremental: [{ ...r.incremental[0], extensions: 17 }] }))],
];

// The `stream` fixture: a list of two items, the first with the list
// (initialCount: 1), the second streamed.
const streamCase = (initial, update) => {
  const trace = [
    call(["items"], "[Item]"),
    settle(["items"], { kind: "list", length: 2 }),
    call(["items", "0"], "Item"),
    call(["items", "1"], "Item"),
    settle(["items", "0"], OBJECT("Item")),
    settle(["items", "1"], OBJECT("Item")),
    call(["items", "0", "id"], "ID!"),
    call(["items", "1", "id"], "ID!"),
    settle(["items", "0", "id"], LEAF),
    settle(["items", "1", "id"], LEAF),
  ];
  return incremental("stream", trace, trace.length, { data: { items: initial }, pending: [{ id: "0", path: ["items"], label: "items" }], hasNext: true }, [
    [trace.length, update],
  ]);
};
const ITEM = { id: "v" };
const STREAM_OK = streamCase([ITEM], { hasNext: false, incremental: [{ id: "0", items: [ITEM] }], completed: [{ id: "0" }] });
const STREAM_INCREMENTAL_CONTROLS = [
  ["sends fewer items with a streamed list than its initialCount", "initialCount", streamCase([], { hasNext: false, incremental: [{ id: "0", items: [ITEM, ITEM] }], completed: [{ id: "0" }] })],
  ["sends more items than a streamed list has", "dataMatches", withUpdate(STREAM_OK, (r) => ({ ...r, incremental: [{ id: "0", items: [ITEM, ITEM] }] }))],
  ["completes a stream before its last item", "completedMatches", withUpdate(STREAM_OK, without("incremental"))],
  ["sends an incremental object result under a stream's id", "incrementalOwner", withUpdate(STREAM_OK, (r) => ({ ...r, incremental: [{ id: "0", subPath: [0], data: {} }, ...r.incremental] }))],
  ["announces a @stream the operation doesn't have", "pendingKnown", withInitial(STREAM_OK, (r) => ({ ...r, pending: [{ id: "0", path: ["items"], label: "other" }] }))],
  ["reports an error beside streamed items that nothing raised", "errorsWereRaised", withUpdate(STREAM_OK, (r) => ({ ...r, incremental: [{ ...r.incremental[0], errors: [raised(["items", 1, "id"])] }] }))],
  ["fails a stream whose items all completed", "completedMatches", withUpdate(STREAM_OK, (r) => ({ hasNext: false, completed: [{ id: "0", errors: [raised(["items", 1, "id"])] }] }))],
];

// The `deferPaths` fixture: `bio` is in fragment A, spread at `me`, and in
// fragment B, spread at `profile`.
const pathsCase = (entry) => {
  const trace = [
    call(["me"], "User"),
    settle(["me"], OBJECT("User")),
    call(["me", "profile"], "Profile"),
    settle(["me", "profile"], OBJECT("Profile")),
    call(["me", "profile", "bio"], "String"),
    settle(["me", "profile", "bio"], LEAF),
  ];
  return incremental(
    "deferPaths",
    trace,
    4,
    {
      data: { me: { profile: {} } },
      pending: [
        { id: "0", path: ["me"], label: "A" },
        { id: "1", path: ["me", "profile"], label: "B" },
      ],
      hasNext: true,
    },
    [[trace.length, { hasNext: false, incremental: [entry], completed: [{ id: "0" }, { id: "1" }] }]],
  );
};

// The `deferLate` fixture: `Bio` is deferred inside `Handle`, both at
// `me`, and its `bio` goes in the `profile` that `Handle` brings. In
// `deferLateShared`, `Shared` is a third fragment, with the same `bio`.
// Each update is [how many events of the trace came before it, the result].
const LATE_LABELS = ["Handle", "Bio", "Shared"];
const lateCase = (fixture, updates, bio = LEAF) => {
  const leaf = fixture === "deferLateShared" ? "String!" : "String";
  const trace = [
    call(["me"], "User"),
    settle(["me"], OBJECT("User")),
    call(["me", "id"], "ID"),
    settle(["me", "id"], LEAF),
    call(["me", "profile"], "Profile"),
    settle(["me", "profile"], OBJECT("Profile")),
    call(["me", "profile", "handle"], leaf),
    call(["me", "profile", "bio"], leaf),
    settle(["me", "profile", "handle"], LEAF),
    settle(["me", "profile", "bio"], bio),
  ];
  return incremental(
    fixture,
    trace,
    4,
    {
      data: { me: { id: "v" } },
      pending: LATE_LABELS.slice(0, fixture === "deferLateShared" ? 3 : 2).map((label, i) => ({ id: String(i), path: ["me"], label })),
      hasNext: true,
    },
    updates,
  );
};
const HANDLE_ENTRY = { id: "0", data: { profile: { handle: "v" } } };
const BIO_ENTRY = { id: "1", subPath: ["profile"], data: { bio: "v" } };
const SHARED_ENTRY = { ...BIO_ENTRY, id: "2" };

// Records of a stream the reference can't be asked about: what is wrong
// with where they say its results arrived, or how it ended.
const RECORD_CONTROLS = [
  ["is null", null],
  ["has no list of updates", (r) => ({ ...r, updates: 5 })],
  ["doesn't say where its initial result arrived", ({ at: _, ...r }) => r],
  ["doesn't say where an update arrived", (r) => ({ ...r, updates: r.updates.map(({ at: _, ...u }) => u) })],
  ["has a result before the trace starts", (r) => ({ ...r, at: -1 })],
  ["has an update after the trace ends", (r) => ({ ...r, updates: r.updates.map((u) => ({ ...u, at: 99 })) })],
  ["has an update before the initial result", (r) => ({ ...r, updates: r.updates.map((u) => ({ ...u, at: r.at - 1 })) })],
  ["doesn't say how it ended", ({ ended: _, ...r }) => r],
  ["has an update without its response", (r) => ({ ...r, updates: r.updates.map(({ response: _, ...u }) => u) })],
  ["has an update whose repeated keys aren't a list", (r) => ({ ...r, updates: r.updates.map((u) => ({ ...u, duplicateKeys: {} })) })],
  ["has an update whose repeated key's path holds a map", (r) => ({ ...r, updates: r.updates.map((u) => ({ ...u, duplicateKeys: [[{ toString: "x" }]] })) })],
];

// { fixtures, bases: [{ case, quiet? }], controls: [{ name, clause, check, case }] }
export const protocolControls = (corpus, fixtures) => {
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const bases = [];
  const controls = [];
  const malformed = (name, check, c) => c && controls.push({ name, clause: "malformed", check, case: c });
  const warning = (name, check, c) => c && controls.push({ name, clause: "warning", check, case: c });
  const recorded = corpus.bases.filter((b) => byId.has(b.fixture) && b.response);

  // Locations (§7.1.6): a base whose every error has locations.
  const located = recorded.find((b) => errorsOf(b).length > 0 && errorsOf(b).every((e) => Array.isArray(e.locations) && e.locations.length > 0));
  if (located) {
    bases.push({ case: located, quiet: ["errorLocationsPresent", "errorLocationsAccurate"] });
    const errors = (f) => ({ ...located, response: { ...located.response, errors: errorsOf(located).map(f) } });
    warning("leaves locations out of execution errors", "errorLocationsPresent", errors(({ locations: _, ...e }) => e));
    warning("writes an empty list of locations", "errorLocationsPresent", errors((e) => ({ ...e, locations: [] })));
    warning(
      "points a location at a line the field isn't on",
      "errorLocationsAccurate",
      errors((e) => ({ ...e, locations: e.locations.map((l) => ({ ...l, line: l.line + 40 })) })),
    );
  }

  // A repeated key (Appendix B, §7.1.1): what the kit records when the
  // adapter's line repeats a key in one map.
  const keyed = recorded.find((b) => b.response.data && Object.keys(b.response.data).length > 0);
  if (keyed) malformed("carries repeated keys that aren't a list of paths", "protocol", { ...keyed, duplicateKeys: [[{ toString: "x" }]] });
  if (keyed) malformed("repeats a key in data", "uniqueKeys", { ...keyed, duplicateKeys: [["data", Object.keys(keyed.response.data)[0]]] });

  // Parent values (§6.4.2): bases as an adapter with parent-values reports
  // them, one whose operation has a field below the root, and a
  // subscription's.
  const nested = recorded.find(
    (b) => byId.get(b.fixture).operationType !== "subscription" && b.trace.some((e) => e.call && e.call.length > 1 && !isIndex(String(e.call.at(-1)))),
  );
  if (nested) {
    const base = withParents(nested, byId.get(nested.fixture));
    bases.push({ case: base });
    malformed(
      "gives a field the initial value instead of its parent's",
      "parentValue",
      reparent(base, (p) => p.length > 1 && !isIndex(String(p.at(-1))), "root"),
    );
    malformed("doesn't say which value a root field's resolver was given", "parentValue", reparent(base, (p) => p.length === 1));
    malformed("gives a root field an object instead of the initial value", "parentValue", reparent(base, (p) => p.length === 1, "o:x"));
  }
  const subscription = recorded.find((b) => byId.get(b.fixture).operationType === "subscription" && b.trace.some((e) => e.call?.length === 1));
  if (subscription) {
    const base = withParents(subscription, byId.get(subscription.fixture));
    bases.push({ case: base });
    malformed("gives a subscription's root field the initial value instead of the event's", "parentValue", reparent(base, (p) => p.length === 1, "root"));
  }

  // Object types (§6.4.3): "If fieldType is an Object type. Let objectType
  // be fieldType." CompleteValue completes whatever the resolver produced
  // with the sub-selection, so a base whose Object-typed position settled to
  // an object, its subfields called, still passes with a leaf, an empty
  // list, or an object of another type there. The kit never sends these
  // (drive.mjs); the bases keep the reference (Reference!ObjectTypeOf) and
  // the checker's own reading of outcomes (causalProblems) to the spec.
  const objectBases = recorded
    .filter((b) => byId.get(b.fixture).operationType === "query")
    .flatMap((b) => {
      const fixture = byId.get(b.fixture);
      const at = positions(fixture, b.trace);
      const i = b.trace.findIndex((e) => {
        if (!Array.isArray(e.settle) || e.outcome?.kind !== "object") return false;
        const type = at(e.settle.map(String))?.type;
        const inner = type && (isNonNullType(type) ? type.ofType : type);
        return (
          inner && !isListType(inner) && isObjectType(getNamedType(inner)) &&
          b.trace.some((c) => Array.isArray(c.call) && c.call.length > e.settle.length && e.settle.every((s, k) => String(c.call[k]) === String(s)))
        );
      });
      return i === -1 ? [] : [{ b, i, fixture }];
    })
    .sort((x, y) => x.b.trace.length - y.b.trace.length);
  if (objectBases.length > 0) {
    const { b, i, fixture } = objectBases[0];
    const declared = b.trace[i].outcome.type;
    const other = Object.values(fixture.schema.getTypeMap()).find((t) => isObjectType(t) && !t.name.startsWith("__") && t.name !== declared);
    const replaced = (outcome) => ({ ...b, trace: b.trace.map((e, k) => (k === i ? { ...e, outcome } : e)) });
    bases.push({ case: replaced({ kind: "leaf" }) });
    bases.push({ case: replaced({ kind: "list", length: 0 }) });
    if (other) bases.push({ case: replaced({ ...b.trace[i].outcome, type: other.name }) });
  }

  // Streams (§6.2.3): lifecycle logs on a subscription fixture.
  const streamFixture = fixtures.find((f) => f.operationType === "subscription");
  if (streamFixture) {
    const stream = (scenario, log) => ({ v: 1, fixture: streamFixture.id, trace: [], stream: { scenario, log } });
    for (const [scenario, log] of STREAM_BASES) bases.push({ case: stream(scenario, log) });
    for (const [name, check, log] of STREAM_CONTROLS) malformed(name, check, stream(name, log));
  }

  // Incremental streams (@defer and @stream, graphql-spec#1110). Each base
  // must satisfy Incremental!StreamClauses, and each control break the
  // clause it names, or the format check.
  // A case that says it is a stream, in a fixture without the directives.
  const plain = recorded.find((b) => !byId.get(b.fixture).requires?.length);
  if (plain) {
    malformed("carries an incremental stream in a fixture with neither @defer nor @stream", "protocol", { ...plain, incremental: { at: plain.trace.length, updates: [], ended: "done" } });
  }
  if (byId.has("defer")) {
    for (const base of [DEFER_OK, DEFER_NULLED, DEFER_FAILED]) bases.push({ case: base });
    for (const [name, clause, c] of DEFER_CONTROLS) controls.push({ name, clause, case: c });
    for (const [name, c] of FORMAT_CONTROLS) malformed(name, "incrementalFormat", c);
    for (const [name, record] of RECORD_CONTROLS) {
      malformed(`carries a record of an incremental stream that ${name}`, "protocol", { ...DEFER_OK, incremental: typeof record === "function" ? record(DEFER_OK.incremental) : record });
    }
    malformed("carries a subscription's stream and an incremental stream in one case", "protocol", { ...DEFER_OK, stream: { scenario: "", log: [] } });
    // Results that only say the stream goes on, more than the checker could
    // evaluate one by one, break nothing.
    bases.push({ case: { ...DEFER_OK, incremental: { ...DEFER_OK.incremental, updates: [...Array(900).fill({ at: DEFER_OK.incremental.at, response: { hasNext: true } }), ...DEFER_OK.incremental.updates] } } });
    // Two ids TLA+ has no way to write apart: a control character, and the
    // escape that spells it.
    const reId = (list, id) => list?.map((e) => ({ ...e, id }));
    const named = (pending, later) =>
      withUpdate(withInitial(DEFER_OK, (r) => ({ ...r, pending: reId(r.pending, pending) })), (r) => ({ ...r, incremental: reId(r.incremental, later), completed: reId(r.completed, later) }));
    bases.push({ case: named("\u0001", "\u0001") });
    controls.push({ name: "uses an id that only looks like its notice's once written down", clause: "incrementalKnown", case: named("\u0001", "\\u0001") });
    // The fragment's fields, merged in where the notice says, are at
    // positions the operation doesn't select.
    malformed("announces a @defer at a position it isn't at", "dataShape", withInitial(DEFER_OK, (r) => ({ ...r, pending: [{ id: "0", path: [], label: "Profile" }] })));
    malformed("never ends an incremental stream", "incrementalEnds", { ...DEFER_OK, incremental: { ...DEFER_OK.incremental, updates: [], ended: "stalled" } });
    malformed("fails an incremental stream instead of ending it", "incrementalEnds", { ...DEFER_OK, incremental: { ...DEFER_OK.incremental, ended: "error", message: "the stream failed" } });
    // Hundreds of results that say it has ended, and it goes on.
    controls.push({
      name: "says the stream has ended, and sends more",
      clause: "hasNext",
      case: { ...DEFER_OK, incremental: { ...DEFER_OK.incremental, updates: [...Array(900).fill({ at: DEFER_OK.incremental.at, response: { hasNext: false } }), ...DEFER_OK.incremental.updates] } },
    });
    controls.push({
      name: "sends a fragment's data again after completing it",
      clause: "incrementalKnown",
      case: { ...DEFER_OK, incremental: { ...DEFER_OK.incremental, updates: [...DEFER_OK.incremental.updates.map((u) => ({ ...u, response: { ...u.response, hasNext: true } })), { at: DEFER_OK.incremental.updates.at(-1).at, response: { hasNext: false, incremental: [{ id: "0", data: PROFILE }] } }] } },
    });
  }
  if (byId.has("stream")) {
    bases.push({ case: STREAM_OK });
    // §7 lets a list result hold no items, and as many of them as it likes.
    const EMPTY = { id: "0", items: [] };
    const withEmpty = (after) => withUpdate(STREAM_OK, (r) => ({ ...r, incremental: [...Array(500).fill(EMPTY), ...r.incremental, ...after] }));
    bases.push({ case: withEmpty([EMPTY]) });
    controls.push({
      name: "sends an empty list result of a stream after completing it",
      clause: "incrementalKnown",
      case: { ...STREAM_OK, incremental: { ...STREAM_OK.incremental, updates: [...withUpdate(withEmpty([]), (r) => ({ ...r, hasNext: true })).incremental.updates, { at: STREAM_OK.incremental.at, response: { hasNext: false, incremental: [EMPTY] } }] } },
    });
    for (const [name, clause, c] of STREAM_INCREMENTAL_CONTROLS) controls.push({ name, clause, case: c });
  }
  if (byId.has("deferLateShared")) {
    const handled = [9, { hasNext: true, incremental: [HANDLE_ENTRY], completed: [{ id: "0" }] }];
    bases.push({ case: lateCase("deferLateShared", [handled, [10, { hasNext: false, incremental: [SHARED_ENTRY], completed: [{ id: "1" }, { id: "2" }] }]]) });
    controls.push({
      name: "completes a fragment before the object its data goes in has come, and sends that data later under another fragment's id",
      clause: "completedMatches",
      case: lateCase("deferLateShared", [
        [4, { hasNext: true, completed: [{ id: "1" }] }],
        handled,
        [10, { hasNext: false, incremental: [SHARED_ENTRY], completed: [{ id: "2" }] }],
      ]),
    });
    // `bio` is Non-Null: its error fails both fragments, which may be told
    // before `Handle` brings the object it is in, but not of one alone.
    const errors = [raised(["me", "profile", "bio"])];
    const handledLast = [10, { hasNext: false, incremental: [HANDLE_ENTRY], completed: [{ id: "0" }] }];
    bases.push({ case: lateCase("deferLateShared", [[10, { hasNext: true, completed: [{ id: "1", errors }, { id: "2", errors }] }], handledLast], FAILS) });
    controls.push({
      name: "completes a fragment without errors, though another that shares its failed data reports them",
      clause: "completedMatches",
      case: lateCase("deferLateShared", [[10, { hasNext: true, completed: [{ id: "1", errors }] }], [10, { ...handledLast[1], completed: [{ id: "0" }, { id: "2" }] }]], FAILS),
    });
  }
  if (byId.has("deferLate")) {
    bases.push({
      case: lateCase("deferLate", [
        [10, { hasNext: true, incremental: [HANDLE_ENTRY], completed: [{ id: "0" }] }],
        [10, { hasNext: false, incremental: [BIO_ENTRY], completed: [{ id: "1" }] }],
      ]),
    });
    controls.push({
      name: "completes a fragment before the object its data goes in has come, and never sends that data",
      clause: "completedMatches",
      case: lateCase("deferLate", [
        [10, { hasNext: true, completed: [{ id: "1" }] }],
        [10, { hasNext: false, incremental: [HANDLE_ENTRY], completed: [{ id: "0" }] }],
      ]),
    });
  }
  if (byId.has("deferPaths")) {
    malformed(
      "writes a list index in a path as a string",
      "incrementalFormat",
      withUpdate(pathsCase({ id: "1", data: { bio: "v" } }), (r) => ({ ...r, incremental: [{ id: "0", subPath: ["profile", "0"], data: { bio: "v" } }] })),
    );
    bases.push({ case: pathsCase({ id: "1", data: { bio: "v" } }) });
    controls.push({
      name: "sends data two fragments share under the notice with the shorter path",
      clause: "incrementalOwner",
      case: pathsCase({ id: "0", subPath: ["profile"], data: { bio: "v" } }),
    });
  }

  // Custom scalars (§3.5): a value the scalar's result coercion rejects.
  // Built-in scalars (§3.5.1, §3.5.5): an Int outside 32 bits, an integer
  // for an ID.
  const leaf = (field, type, outcome, data) => ({
    v: 1,
    fixture: SCALAR_FIXTURE.id,
    trace: [
      { call: [field], type },
      { settle: [field], outcome },
    ],
    response: { data: { [field]: data } },
  });
  const price = (data) => leaf("price", "Money", { kind: "uncoercible" }, data);
  malformed("passes through a value a custom scalar's result coercion rejects", "resultCoercion", price("v"));
  malformed("returns null without an error for a value a custom scalar rejects", "coercionErrorReported", price(null));
  malformed("passes an Int outside 32 bits through", "intRange", leaf("count", "Int", { kind: "leaf", value: 2147483648 }, 2147483648));
  malformed("writes an integer ID as a JSON number", "idAsString", leaf("id", "ID", { kind: "leaf", value: 4 }, 4));
  malformed("returns null without an error for an integer ID", "coercionErrorReported", leaf("id", "ID", { kind: "leaf", value: 4 }, null));

  return { fixtures: [SCALAR_FIXTURE], bases, controls };
};
