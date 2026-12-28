import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseLanes } from "../lib/lanes.mjs";

const usual = (cpus) => cpus - 1;

test("CHECK_LANES decides, on CI and on a busy machine too", () => {
  assert.equal(chooseLanes(usual, { env: { CHECK_LANES: "3" }, idle: 0, count: 10 }), 3);
  assert.equal(chooseLanes(usual, { env: { CHECK_LANES: "3", CI: "true" }, count: 4 }), 3);
  assert.equal(chooseLanes(usual, { env: { CHECK_LANES: "many" }, idle: 10, count: 10 }), 9);
});

test("CI and an idle machine get the script's own number", () => {
  assert.equal(chooseLanes(usual, { env: { CI: "true" }, idle: 0, count: 4 }), 3);
  assert.equal(chooseLanes(usual, { env: {}, idle: 9.8, count: 10 }), 9);
});

test("a busy machine gets its idle CPUs, but at least 2 and never more than usual", () => {
  assert.equal(chooseLanes(usual, { env: {}, idle: 4.2, count: 10 }), 4);
  assert.equal(chooseLanes(usual, { env: {}, idle: 0, count: 10 }), 2);
  assert.equal(chooseLanes((cpus) => cpus / 2, { env: {}, idle: 0, count: 2 }), 1);
});
