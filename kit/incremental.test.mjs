// How the kit drives and replays incremental streams (@defer and @stream,
// graphql-spec#1110), against adapters that are only a list of messages.
// What a stream may hold is Incremental.tla's (specs/IncrementalVectors.tla),
// and the checker's own controls are in kit/execution/protocol-controls.mjs.

import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Driver } from "./execution/drive.mjs";
import { replayView } from "./execution/replay.mjs";
import { loadFixtures } from "./fixtures.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const fixtures = new Map(loadFixtures(join(root, "fixtures")).map((f) => [f.id, f]));

// An adapter that answers each message of the kit with `reply(message)`'s.
const scripted = (reply, capabilities = []) => {
  const queue = [];
  return { name: "scripted", capabilities: new Set(["idle", ...capabilities]), send: (message) => void queue.push(...reply(message)), next: async () => queue.shift() ?? null };
};

const INITIAL = { data: { me: null }, pending: [{ id: "0", path: [], label: "Profile" }], hasNext: true };
const update = (id) => ({ type: "update", id, response: { hasNext: true } });

test("a stream that sends results for ever stops the run", async () => {
  let sent = 0;
  const adapter = scripted(({ type, id }) => (type === "execute" ? [{ type: "response", id, response: INITIAL }] : []));
  const next = adapter.next;
  // Not quite for ever, so that a driver that reads them all fails here.
  adapter.next = async () => (await next()) ?? (sent++ < 5000 ? update(1) : null);
  await assert.rejects(new Driver(adapter).run(fixtures.get("defer"), () => 0), /runaway incremental stream/);
});

// The driver's three readers of messages: the next execution's, a streamed
// subscription's, and the wait after the last one.
for (const [where, go] of [
  ["the next execution runs", (driver) => driver.run(fixtures.get("defer"), () => 0)],
  ["a subscription is streamed", (driver) => driver.runStream(fixtures.get("subscription"), { name: "", steps: ["complete"] }, () => 0)],
  ["the kit settles down", (driver) => driver.settleDown(1)],
]) {
  test(`a result of a finished stream isn't dropped while ${where}`, async () => {
    const adapter = scripted(() => []);
    const driver = new Driver(adapter);
    driver.finished.add(7);
    const next = adapter.next;
    let late = [update(7)];
    adapter.next = async () => late.shift() ?? next();
    await assert.rejects(go(driver), /an update for execution 7, whose incremental stream had ended/);
  });
}

// One run of `defer`, with the ids an implementation picked.
const runWith = ([a, b], { completed = b, at = 4, paths = [["me", "x"], ["me", "y"]] } = {}) => ({
  trace: [],
  response: { data: {}, pending: [{ id: a, path: ["me"] }, { id: b, path: ["me"] }], hasNext: true },
  incremental: {
    at: 2,
    ended: "done",
    updates: [{ at, response: { incremental: [{ id: a, data: {}, errors: paths.map((path) => ({ message: "x", path })) }], completed: [{ id: a }, { id: completed }], hasNext: false } }],
  },
});

test("a replay may use other ids and another order of errors", () => {
  const first = replayView(runWith(["0", "1"]));
  assert.equal(replayView(runWith(["12", "13"])), first);
  assert.equal(replayView(runWith(["0", "1"], { paths: [["me", "y"], ["me", "x"]] })), first);
});

test("a replay may not differ in what its ids refer to, where a result arrived, or its notices", () => {
  const first = replayView(runWith(["0", "1"]));
  assert.notEqual(replayView(runWith(["0", "1"], { completed: "0" })), first);
  assert.notEqual(replayView(runWith(["0", "1"], { at: 5 })), first);
  const other = runWith(["0", "1"]);
  other.response.pending[1].path = ["you"];
  assert.notEqual(replayView(other), first);
});

test("a replay may write the entries of a notice in another order, but not the data's", () => {
  const notice = (entries) => {
    const run = runWith(["0", "1"]);
    run.response.pending[0] = Object.fromEntries(entries);
    return replayView(run);
  };
  const entries = [["id", "0"], ["path", ["me"]], ["label", "Profile"]];
  assert.equal(notice(entries.toReversed()), notice(entries));
  const data = (entries) => {
    const run = runWith(["0", "1"]);
    run.incremental.updates[0].response.incremental[0].data = Object.fromEntries(entries);
    return replayView(run);
  };
  assert.notEqual(data([["x", 1], ["y", 2]]), data([["y", 2], ["x", 1]]));
});
