// Fixtures outside the spec: what they run is in no release, so what they
// find can't count against a spec section. Each kind has an INFO check
// (checks.mjs), and every failure of the response (its data and errors) in
// such a fixture counts under that check instead of its own. Protocol
// problems keep their own check, and so do the informational checks on
// resolver calls (`keeps`, read by check.mjs).
//
// Turning error propagation off doesn't change which resolvers run or what
// they are given, so there the checks on calls that cite a section keep
// their levels too. A proposal does change what is executed, so in its
// fixtures those count under its INFO check: nothing a proposal's fixture
// finds can fail a check that cites a released section.

import { FRAGMENT_ARGUMENTS } from "../fixtures.mjs";

const ALWAYS_KEPT = ["protocol", "callsOnce", "callsSelected", "callsReachable"];
const CALLS_WITH_A_SECTION = ["mutationFieldsOnce", "calledSerially", "parentValue"];

// `check` is the INFO check, `when` starts a finding's summary, `what`
// names the feature in the fixture's note, and `keeps` are the checks that
// stay their own in such a fixture.
export const OUTSIDE_SPEC = [
  {
    check: "disabledPropagation",
    applies: (fixture) => fixture?.errorPropagation === false,
    when: "with error propagation off",
    what: "graphql-js 17's @experimental_disableErrorPropagation",
    keeps: new Set([...ALWAYS_KEPT, ...CALLS_WITH_A_SECTION]),
  },
  {
    check: "fragmentArguments",
    applies: (fixture) => Boolean(fixture?.requires?.includes(FRAGMENT_ARGUMENTS)),
    when: "with fragment arguments",
    what: "the fragment arguments proposal, graphql-spec#1081",
    keeps: new Set(ALWAYS_KEPT),
  },
];

// The kind of fixture outside the spec this one is, or undefined.
export const outsideSpec = (fixture) => OUTSIDE_SPEC.find((o) => o.applies(fixture));

// Whether a check is one of the INFO checks above.
const IDS = new Set(OUTSIDE_SPEC.map((o) => o.check));
export const isOutsideCheck = (id) => IDS.has(id);
export const outsideCheck = (id) => OUTSIDE_SPEC.find((o) => o.check === id);
