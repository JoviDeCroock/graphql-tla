// Checks graphql-js's validation rules against the hand-written TLA+
// reference, specs/Validation.tla, rule by rule.
//
// Over one fixed schema (an interface implemented by two object types, an
// interface nobody implements, a union, nested lists, a field with a
// required argument, an input object with required and defaulted fields, a
// OneOf input object and a few scalars), the script builds a few thousand
// small documents:
//
//   families  systematic products over the edge cases each rule is about:
//             fragment cycles, spreads between every pair of scopes and type
//             conditions, overlapping response names with different fields,
//             arguments and types, every variable type against every
//             argument, list and object position, with and without defaults,
//             literals against every argument type, directives in every
//             location, and combinations of operations
//   random    documents from a bounded, typed grammar, biased toward reusing
//             a few response names, fragments and variables
//
// For each document and each rule, graphql-js 16 and 17 run that rule alone
// (validate(schema, document, [rule])), and their errors become a set of
// subjects ("User.name", "$v", "F", ...). tla-ts then checks every case
// against the reference: Invalid is the set of cases where the reference's
// violations differ from graphql-js's. Each disagreement must be explained
// by a documented discrepancy below, and each documented discrepancy must
// still be witnessed by some case.
//
// The fragment arguments proposal (graphql-spec#1081) has a batch of its
// own: the documents of scripts/lib/fragment-arguments-validate.mjs, which
// the kit's validate vectors for the proposal are made from, over that
// module's schema, on graphql-js 17 alone (parse with
// experimentalFragmentArguments; graphql-js 16 has no parser for them). Its
// documented discrepancies are the rows of docs/fragment-arguments.md's
// "Where graphql-js 17.1.0 differs".
//
// Negative controls (a case with its violations dropped, or with another
// document's violations) must be rejected, so the check can't pass
// vacuously. With --mutants, realistic bugs are planted in temporary copies
// of Validation.tla and the differential must fail on each.
//
// Incremental delivery (@defer and @stream, graphql-spec's
// incremental-integration branch at 506e6b2101cc; a proposal, not part of
// September 2026) is a second kind of case, with a schema, documents and a
// random stream of its own, so the cases above are what they were without
// it. Its schema is one graphql-js 17 builds with GraphQLDeferDirective and
// GraphQLStreamDirective (graphql-js 16 has neither); the reference gets
// the same schema without them and adds its own definitions
// (WithIncrementalDelivery). Its documents use the two directives at a
// mutation's and a subscription's root, under every `if` and every
// @skip/@include guard in a subscription, with every kind of label, on
// fields of every type, and on pairs of fields of one response name. For
// each, graphql-js 17 runs September 2026's rules and its four
// DeferStream/Stream rules one at a time, and tla-ts checks them against
// CheckWith(rule, schema, document, {IncrementalDelivery}). Disagreements
// are documented discrepancies of this kind, controls are made the same
// way, and specs/validation-incremental-delivery.mutants.mjs lists the
// mutants.
//
// Usage: node scripts/differential-validation.mjs [--random N] [--seed S] [--mutants] [--verbose]

import { runChecker } from "../kit/checker.mjs";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as graphql16 from "graphql16";
import * as graphql17 from "graphql17";
import * as proposal from "./lib/fragment-arguments-validate.mjs";
import { lanes } from "./lib/lanes.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};
const RANDOM_DOCUMENTS = arg("--random", 1200);
const SEED = arg("--seed", 1);
const MUTANTS = process.argv.includes("--mutants");
const VERBOSE = process.argv.includes("--verbose");
const VERSIONS = [graphql16, graphql17];

// ---------------------------------------------------------------------------
// The schema

const SDL = `
schema { query: Query subscription: Subscription }

directive @label(name: String) repeatable on QUERY | SUBSCRIPTION | FIELD | FRAGMENT_DEFINITION | FRAGMENT_SPREAD | INLINE_FRAGMENT
directive @once on QUERY | FIELD | VARIABLE_DEFINITION

type Query {
  node(id: ID!): Node
  user(id: ID): User
  post: Post
  resource: Resource
  search(term: String = "", filter: Filter): [Result!]
  matrix(rows: [[Int]]): [[Int!]]
  echo(int: Int, float: Float, opt: Int! = 1, list: [Int!], nums: [Int!] = [1], filter: Filter, pick: Pick, role: Role): String
}

type Subscription {
  postAdded: Post
  userJoined(room: ID!): User
}

interface Node { id: ID! }
interface Resource implements Node { id: ID! url: String }

type User implements Node {
  id: ID!
  name: String
  score: Int
  role: Role
  avatar(size: Int!): String
  friends(first: Int = 10): [User]
  posts: [Post!]!
}

type Post implements Node {
  id: ID!
  name: String!
  score: Float
  author: User
  tags: [[String!]]
}

union Result = User | Post
enum Role { ADMIN GUEST }
input Filter { role: Role limit: Int! offset: Int! = 0 tags: [String!] }
input Pick @oneOf { id: ID name: String }
`;

const schemas = new Map(VERSIONS.map((g) => [g.version, g.buildSchema(SDL)]));

// The schema of the incremental delivery cases: every root operation type,
// lists of each shape, a list field of one name on two object types, and a
// list with an argument. graphql-js 17 validates against it with its own
// @defer and @stream added; the reference is given it without them.
const INCREMENTAL_SDL = `
schema { query: Query mutation: Mutation subscription: Subscription }

type Query {
  user: User
  node(id: ID!): Node
  users(first: Int): [User]
  everyone: [User!]!
  matrix: [[Int!]]
  tags: [String!]
  count: Int
}

type Mutation {
  addUser(name: String): User
  addUsers: [User!]
  ping: Boolean
}

type Subscription {
  userJoined: User
  usersJoined: [User]
}

interface Node { id: ID! }

type User implements Node {
  id: ID!
  name: String
  score: Float
  best: User
  friends(first: Int): [User]
  posts: [Post!]!
}

type Post implements Node {
  id: ID!
  name: String!
  author: User
  friends: [User]
  tags: [String]
}
`;
const incrementalBase = graphql17.buildSchema(INCREMENTAL_SDL);
const incrementalSchema = new graphql17.GraphQLSchema({
  ...incrementalBase.toConfig(),
  directives: [...incrementalBase.getDirectives(), graphql17.GraphQLDeferDirective, graphql17.GraphQLStreamDirective],
});

// ---------------------------------------------------------------------------
// The rules: the reference operator, the graphql-js rule, and how a
// graphql-js error message names its subject. A message a rule doesn't match
// (`filter`) belongs to another reference rule; any other unmatched message
// becomes its own subject, so it shows up as a disagreement.

const match = (re, f) => (message) => {
  const m = message.match(re);
  return m ? f(m) : undefined;
};
const first = (...fs) => (message) => fs.map((f) => f(message)).find((s) => s !== undefined);

const RULES = [
  { id: "ExecutableDefinitions", js: "ExecutableDefinitionsRule", subject: () => "document" },
  { id: "OperationTypeExistence", js: "KnownOperationTypesRule", subject: match(/^The (\w+) operation/, (m) => m[1]) },
  { id: "OperationNameUniqueness", js: "UniqueOperationNamesRule", subject: match(/operation named "(\w+)"/, (m) => m[1]) },
  { id: "LoneAnonymousOperation", js: "LoneAnonymousOperationRule", subject: () => "anonymous" },
  {
    id: "SingleRootField",
    js: "SingleFieldSubscriptionsRule",
    subject: first(match(/^Subscription "(\w+)"/, (m) => m[1]), match(/^Anonymous Subscription/, () => "")),
  },
  { id: "FieldSelections", js: "FieldsOnCorrectTypeRule", subject: match(/field "(\w+)" on type "(\w+)"/, (m) => `${m[2]}.${m[1]}`) },
  { id: "FieldSelectionMerging", js: "OverlappingFieldsCanBeMergedRule", subject: () => "conflict" },
  { id: "LeafFieldSelections", js: "ScalarLeafsRule", subject: match(/^Field "(\w+)"/, (m) => m[1]) },
  {
    id: "ArgumentNames",
    js: "KnownArgumentNamesRule",
    subject: first(
      match(/Unknown argument "(\w+)" on (?:field|directive) "([^"]+)"/, (m) => `${m[2]}(${m[1]})`),
      // graphql-js 17, for a fragment spread's argument (the proposal).
      match(/Unknown argument "(\w+)" on fragment "(\w+)"/, (m) => `...${m[2]}(${m[1]})`),
    ),
  },
  { id: "ArgumentUniqueness", js: "UniqueArgumentNamesRule", subject: match(/argument named "(\w+)"/, (m) => m[1]) },
  {
    id: "RequiredArguments",
    js: "ProvidedRequiredArgumentsRule",
    subject: first(
      match(/^Field "(\w+)" argument "(\w+)"/, (m) => `${m[1]}(${m[2]})`),
      match(/^Directive "@(\w+)" argument "(\w+)"/, (m) => `@${m[1]}(${m[2]})`),
      match(/^Argument "(?:\w+\.)?(@?\w+)\((\w+):\)"/, (m) => `${m[1]}(${m[2]})`),
      match(/^Fragment "(\w+)" argument "(\w+)"/, (m) => `...${m[1]}(${m[2]})`),
    ),
  },
  { id: "FragmentNameUniqueness", js: "UniqueFragmentNamesRule", subject: match(/fragment named "(\w+)"/, (m) => m[1]) },
  { id: "FragmentSpreadTypeExistence", js: "KnownTypeNamesRule", subject: match(/^Unknown type "(\w+)"/, (m) => m[1]) },
  {
    id: "FragmentsOnObjectInterfaceOrUnionTypes",
    js: "FragmentsOnCompositeTypesRule",
    subject: match(/non composite type "(\w+)"/, (m) => m[1]),
  },
  { id: "FragmentsMustBeUsed", js: "NoUnusedFragmentsRule", subject: match(/^Fragment "(\w+)" is never used/, (m) => m[1]) },
  { id: "FragmentSpreadTargetDefined", js: "KnownFragmentNamesRule", subject: match(/^Unknown fragment "(\w+)"/, (m) => m[1]) },
  { id: "FragmentSpreadsMustNotFormCycles", js: "NoFragmentCyclesRule", subject: () => "cycle" },
  {
    id: "FragmentSpreadIsPossible",
    js: "PossibleFragmentSpreadsRule",
    subject: match(/objects of type "(\w+)" can never be of type "(\w+)"/, (m) => `${m[1]}>${m[2]}`),
  },
  { id: "ValuesOfCorrectType", js: "ValuesOfCorrectTypeRule", subject: () => "value" },
  {
    id: "InputObjectFieldNames",
    js: "ValuesOfCorrectTypeRule",
    filter: true,
    subject: first(
      match(/^Field "(\w+)" is not defined by type "(\w+)"/, (m) => `${m[2]}.${m[1]}`),
      match(/^Expected value of type "(\w+)" not to include unknown field "(\w+)"/, (m) => `${m[1]}.${m[2]}`),
    ),
  },
  { id: "InputObjectFieldUniqueness", js: "UniqueInputFieldNamesRule", subject: match(/input field named "(\w+)"/, (m) => m[1]) },
  {
    id: "InputObjectRequiredFields",
    js: "ValuesOfCorrectTypeRule",
    filter: true,
    subject: first(
      match(/^Field "(\w+)\.(\w+)" of required type/, (m) => `${m[1]}.${m[2]}`),
      match(/^Expected value of type "(\w+)" to include required field "(\w+)"/, (m) => `${m[1]}.${m[2]}`),
    ),
  },
  { id: "DirectivesAreDefined", js: "KnownDirectivesRule", filter: true, subject: match(/^Unknown directive "@(\w+)"/, (m) => m[1]) },
  {
    id: "DirectivesAreInValidLocations",
    js: "KnownDirectivesRule",
    filter: true,
    subject: match(/^Directive "@(\w+)" may not be used on (\w+)/, (m) => `${m[1]}@${m[2]}`),
  },
  {
    id: "DirectivesAreUniquePerLocation",
    js: "UniqueDirectivesPerLocationRule",
    subject: match(/directive "@(\w+)" can only be used once/, (m) => m[1]),
  },
  { id: "VariableUniqueness", js: "UniqueVariableNamesRule", subject: match(/variable named "\$(\w+)"/, (m) => m[1]) },
  { id: "VariablesAreInputTypes", js: "VariablesAreInputTypesRule", subject: match(/^Variable "\$(\w+)" cannot be non-input/, (m) => m[1]) },
  {
    id: "AllVariableUsesDefined",
    js: "NoUndefinedVariablesRule",
    subject: match(/^Variable "\$(\w+)" is not defined(?: by operation "(\w+)")?/, (m) => `${m[2] ?? ""}$${m[1]}`),
  },
  {
    id: "AllVariablesUsed",
    js: "NoUnusedVariablesRule",
    // A fragment's variable (graphql-js 17, the proposal) is "fragment F$v".
    subject: match(/^Variable "\$(\w+)" is never used(?: in (operation|fragment) "(\w+)")?/, (m) => `${m[2] === "fragment" ? "fragment " : ""}${m[3] ?? ""}$${m[1]}`),
  },
  { id: "AllVariableUsagesAreAllowed", js: "VariablesInAllowedPositionRule", subject: match(/^Variable "\$(\w+)"/, (m) => m[1]) },
];

// Incremental delivery: September 2026's rules (Field Selection Merging
// with HasNoOverlappingStreams, which graphql-js 17's
// OverlappingFieldsCanBeMergedRule always applies), and the proposal's four.
const INCREMENTAL_RULES = [
  ...RULES,
  {
    id: "DeferAndStreamDirectivesAreUsedOnValidRootField",
    js: "DeferStreamDirectiveOnRootFieldRule",
    subject: match(/^(Defer|Stream) directive cannot be used on root (\w+) type/, (m) => `${m[1].toLowerCase()}@${m[2]}`),
  },
  {
    id: "DeferAndStreamDirectivesAreUsedInValidOperations",
    js: "DeferStreamDirectiveOnValidOperationsRule",
    subject: match(/^(Defer|Stream) directive not supported on subscription operations/, (m) => m[1].toLowerCase()),
  },
  {
    id: "DeferAndStreamDirectiveLabelsAreUnique",
    js: "DeferStreamDirectiveLabelRule",
    subject: first(
      match(/^Argument "@(\w+)\(label:\)" must be a static string/, (m) => `@${m[1]}(label:)`),
      match(/must be unique across all Defer\/Stream directive usages/, () => "unique"),
    ),
  },
  {
    id: "StreamDirectivesAreUsedOnListFields",
    js: "StreamDirectiveOnListFieldRule",
    subject: match(/^Directive "@stream" cannot be used on non-list field "(\w+)\.(\w+)"/, (m) => `${m[1]}.${m[2]}`),
  },
];

// The subjects graphql-js reports for one rule, or ["!throws"] when
// validate() throws.
const jsSubjects = (graphql, rule, document, schema = schemas.get(graphql.version)) => {
  const jsRule = graphql[rule.js];
  if (!jsRule) return { subjects: [], missing: true };
  let errors;
  try {
    errors = graphql.validate(schema, document, [jsRule]);
  } catch (error) {
    return { subjects: ["!throws"], thrown: error.message };
  }
  const subjects = new Set();
  for (const { message } of errors) {
    const subject = rule.subject(message);
    if (subject !== undefined) subjects.add(subject);
    else if (!rule.filter) subjects.add(`?${message}`);
  }
  return { subjects: [...subjects].sort(), messages: errors.map((e) => e.message) };
};

// ---------------------------------------------------------------------------
// Documents: systematic families

const product = (...lists) => lists.reduce((acc, list) => acc.flatMap((a) => list.map((b) => [...a, b])), [[]]);

// Fragment cycles: three fragments on User, each spreading nothing or one
// fragment directly, under a field, or in an inline fragment.
const cycles = () =>
  product(["", "A", "B", "C"], ["", "A", "B", "C"], ["", "A", "B"], ["direct", "nested", "inline"], ["A", "B"]).map(
    ([a, b, c, how, entry]) => {
      const spread = (t) =>
        !t ? "" : how === "direct" ? `...${t}` : how === "nested" ? `friends { ...${t} }` : `... on User { ...${t} }`;
      return `{ user { ...${entry} } }
fragment A on User { id ${spread(a)} }
fragment B on User { id ${spread(b)} }
fragment C on User { name ${spread(c)} }`;
    },
  );

// Spreads: every scope against every type condition, inline and named.
const SCOPES = { user: "user", post: "post", node: 'node(id: "1")', resource: "resource", search: "search" };
const CONDITIONS = ["User", "Post", "Node", "Resource", "Result", "Role", "Unknown"];
const spreads = () => [
  ...product(Object.values(SCOPES), CONDITIONS, ["inline", "named"]).map(([scope, condition, form]) =>
    form === "inline"
      ? `{ ${scope} { ... on ${condition} { __typename } } }`
      : `{ ${scope} { ...F } } fragment F on ${condition} { __typename }`,
  ),
  ...Object.values(SCOPES).map((scope) => `{ ${scope} { ... @include(if: true) { __typename } } }`),
  `{ node(id: "1") { ...R } } fragment R on Resource { ... on Node { id } }`,
  `{ search { ...N } } fragment N on Node { ... on Result { __typename } }`,
];

// Field merging: two selections of response name "a" in a Node scope, each
// directly, in an inline fragment, or in a fragment.
const MERGE_FIELDS = {
  Node: ["a: id", "a: __typename"],
  User: [
    "a: id",
    "a: name",
    "a: score",
    "a: role",
    "a: avatar(size: 1)",
    "a: avatar(size: 2)",
    "a: avatar(size: $x)",
    "a: avatar(size: $y)",
    "a: friends { id }",
    "a: friends { b: id }",
    "a: friends { b: name }",
    "a: friends(first: 1) { id }",
    "a: posts { id }",
    "a: __typename",
  ],
  Post: ["a: id", "a: name", "a: score", "a: author { id }", "a: author { b: name }", "a: tags", "a: __typename"],
};
const merging = () => {
  const alternatives = [
    ...MERGE_FIELDS.Node.map((f) => ({ text: f, fragment: "" })),
    ...MERGE_FIELDS.Node.map((f) => ({ text: `... on Node { ${f} }`, fragment: "" })),
    ...MERGE_FIELDS.User.map((f) => ({ text: `... on User { ${f} }`, fragment: "" })),
    ...MERGE_FIELDS.Post.map((f) => ({ text: `... on Post { ${f} }`, fragment: "" })),
    ...["a: name", "a: score", "a: friends { b: id }"].map((f, i) => ({ text: `...U${i}`, fragment: `fragment U${i} on User { ${f} }` })),
    ...["a: name", "a: author { b: name }"].map((f, i) => ({ text: `...P${i}`, fragment: `fragment P${i} on Post { ${f} }` })),
  ];
  const docs = [];
  alternatives.forEach((x, i) =>
    alternatives.slice(i).forEach((y) => {
      const fragments = [...new Set([x.fragment, y.fragment].filter(Boolean))].join("\n");
      docs.push(`query ($x: Int! = 1, $y: Int! = 2) { node(id: "1") { ${x.text} ${y.text} } }\n${fragments}`);
    }),
  );
  // Two fields of one response name, each with its own selection set.
  const subselections = ["id", "name", "b: id", "b: name", "friends { id }", "friends { b: id }", "friends { b: name }"];
  for (const [s1, s2] of product(subselections, subselections)) {
    docs.push(`{ user { ${s1} } user { ${s2} } }`);
    docs.push(`{ user(id: "1") { ${s1} } user(id: "2") { ${s2} } }`);
    docs.push(`{ a: user { ${s1} } a: post { ${s2.replace("friends", "author")} } }`);
    docs.push(`{ search { ... on User { a: friends { ${s1} } } ... on Post { a: author { ${s2} } } } }`);
  }
  // Argument values: the same value written differently, and object
  // fields in another order.
  docs.push(
    `{ a: search(term: "x") { __typename } a: search(term: """x""") { __typename } }`,
    `{ a: search(term: "x") { __typename } a: search(term: "\\u0078") { __typename } }`,
    `{ a: search(term: "x") { __typename } a: search(term: "y") { __typename } }`,
    `{ a: echo(int: 1, float: 2) a: echo(float: 2, int: 1) }`,
    `{ a: echo(filter: {limit: 1, offset: 2}) a: echo(filter: {offset: 2, limit: 1}) }`,
    `{ a: echo(filter: {limit: 1, offset: 2}) a: echo(filter: {limit: 1, offset: 3}) }`,
    `{ a: echo(list: [1]) a: echo(list: 1) }`,
    `{ a: echo(list: [1, 2]) a: echo(list: [2, 1]) }`,
    `{ a: echo(int: 1) a: echo(int: 1, opt: 1) }`,
    `{ a: echo(opt: 1) a: echo }`,
    `{ a: echo(float: 1) a: echo(float: 1.0) }`,
  );
  // Two fragments, spread side by side, in exclusive inline fragments, or
  // under two fields of one response name.
  const X = [["Node", "a: id"], ["User", "a: name"], ["User", "a: score"], ["User", "a: friends { b: id }"]];
  const Y = [["Node", "a: __typename"], ["Post", "a: name"], ["Post", "a: score"], ["Post", "a: author { b: name }"], ["User", "a: friends { b: name }"]];
  const contexts = [
    'node(id: "1") { ...X ...Y }',
    'node(id: "1") { ... on User { ...X } ... on Post { ...Y } }',
    'node(id: "1") { ... on User { ...X ...Y } }',
    'n: node(id: "1") { ...X } n: node(id: "1") { ... on Post { ...Y } }',
    'n: node(id: "1") { ...X } n: node(id: "2") { ...Y }',
    "a: user { ...X } a: post { ...Y }",
  ];
  for (const [[tx, x], [ty, y], context] of product(X, Y, contexts)) {
    docs.push(`{ ${context} }\nfragment X on ${tx} { ${x} }\nfragment Y on ${ty} { ${y} }`);
  }
  return docs;
};

// Variables: every variable type, with no default, a null default and a
// non-null default, in every kind of position.
const VARIABLE_TYPES = [
  ["Int", "1"],
  ["Int!", "1"],
  ["[Int]", "[1]"],
  ["[Int!]", "[1]"],
  ["[Int]!", "[1]"],
  ["[[Int]]", "[[1]]"],
  ["ID", '"1"'],
  ["ID!", '"1"'],
  ["Boolean", "true"],
  ["Boolean!", "true"],
  ["Filter", "{limit: 1}"],
  ["Pick", '{id: "1"}'],
  ["String", '"s"'],
];
const LOCATIONS = [
  "echo(int: $v)",
  "echo(opt: $v)",
  "user { avatar(size: $v) }",
  "echo(list: $v)",
  "echo(list: [$v])",
  "echo(list: [1, $v])",
  "echo(nums: $v)",
  "echo(nums: [$v])",
  "matrix(rows: $v)",
  "matrix(rows: [$v])",
  "matrix(rows: [[$v]])",
  "echo(filter: {limit: $v})",
  "echo(filter: {limit: 1, offset: $v})",
  "echo(filter: {limit: 1, tags: [$v]})",
  "echo(pick: {id: $v})",
  'node(id: $v) { id }',
  "user(id: $v) { id }",
  "user @skip(if: $v) { id }",
  "echo(filter: $v)",
  "echo(pick: $v)",
];
const variables = () => [
  ...product(VARIABLE_TYPES, ["none", "null", "value"], LOCATIONS).map(([[type, literal], fallback, location]) => {
    const defaultValue = fallback === "none" ? "" : fallback === "null" ? " = null" : ` = ${literal}`;
    return `query Q($v: ${type}${defaultValue}) { ${location} }`;
  }),
  // Through fragments, and across operations.
  `query Q($v: Int) { user { ...A } } fragment A on User { ...B } fragment B on User { avatar(size: $v) }`,
  `query Q($v: Int!) { user { ...A } } fragment A on User { ...B } fragment B on User { avatar(size: $v) }`,
  `query Q { user { ...A } } fragment A on User { ...B } fragment B on User { avatar(size: $v) }`,
  `query Q($v: Int!, $w: Int) { user { ...A } } fragment A on User { ...B } fragment B on User { avatar(size: $v) }`,
  `query Q($v: Int!) { user { ...A } } query R { user { ...A } } fragment A on User { avatar(size: $v) }`,
  `query Q($v: Int!) { user { ...A } } query R($v: Int) { user { ...A } } fragment A on User { avatar(size: $v) }`,
  `query Q($v: Boolean!) { user { ...A @skip(if: $v) } } fragment A on User { id }`,
  `query Q($v: Boolean!) @label(name: "x") { user { id } }`,
  `query Q($v: Int, $v: Int) { echo(int: $v) }`,
  `query Q($v: User) { echo(int: $v) }`,
  `query Q($v: [Result]) { echo(int: 1) }`,
  `query Q($v: Role = ADMIN) { echo(role: $v) }`,
  `query Q($v: Role = "ADMIN") { echo(role: $v) }`,
  `query Q($v: Float) { echo(float: $v) }`,
  `query Q($v: Int) { echo(float: $v) }`,
];

// Literals against every argument type.
const LITERALS = [
  "1", "1.5", '"s"', "true", "null", "ADMIN", "BOGUS", "[1]", "[1, null]", "[[1]]", '["s"]',
  "{limit: 1}", "{}", "{limit: null}", "{limit: 1, limit: 2}", "{limit: 1, bogus: 1}", "{limit: 1, role: ADMIN}",
  '{limit: 1, role: "ADMIN"}', '{limit: 1, tags: "a"}', '{limit: 1, tags: ["a", null]}', "{offset: 1}",
  '{id: "1"}', '{id: "1", name: "x"}', "{id: null}", '{name: "x"}', "{id: 1}",
];
const ARGUMENTS = [
  "echo(int: X)", "echo(float: X)", "echo(opt: X)", "echo(list: X)", "echo(filter: X)", "echo(pick: X)",
  "echo(role: X)", "matrix(rows: X)", "node(id: X) { id }", "user(id: X) { id }", "user { avatar(size: X) }",
  "search(filter: X) { __typename }",
];
const values = () => [
  ...product(LITERALS, ARGUMENTS).map(([literal, argument]) => `{ ${argument.replace("X", literal)} }`),
  `{ node { id } }`,
  `{ node(id: "1", id: "2") { id } }`,
  `{ node(id: "1", bogus: 1) { id } }`,
  `{ user { avatar } }`,
  `{ user { avatar(size: 1, size: 2) } }`,
  `{ echo }`,
  `{ user { id @skip } }`,
  `{ user { id @skip(if: null) } }`,
  `{ user { id @skip(if: true, if: false) } }`,
  `{ user { id @label } }`,
  `{ user { id @label(name: null) } }`,
  `{ user { id @label(nom: "x") } }`,
  `{ user { id @nope(if: true) } }`,
  `{ user { name(x: 1) } }`,
  `{ bogus(x: 1) }`,
  `subscription { userJoined { id } }`,
  `subscription { userJoined(room: "1") { id } }`,
];

// Leaf selections: every field with and without a selection set.
const leaves = () => {
  const docs = [];
  const fields = {
    Query: ['node(id: "1")', "user", "post", "resource", "search", "matrix", "echo"],
    User: ["id", "name", "score", "role", "avatar(size: 1)", "friends", "posts"],
    Post: ["id", "name", "score", "author", "tags"],
  };
  const wrap = { Query: (s) => `{ ${s} }`, User: (s) => `{ user { ${s} } }`, Post: (s) => `{ post { ${s} } }` };
  for (const [type, list] of Object.entries(fields)) {
    for (const field of list) {
      docs.push(wrap[type](field), wrap[type](`${field} { __typename }`));
    }
  }
  docs.push(`{ user { name { x } } }`, `{ search { name } }`, `{ node(id: "1") { name } }`, `{ resource { url id __typename } }`);
  return docs;
};

// Operations: one, two or three from a pool.
const OPERATIONS = [
  [`{ user { id } }`],
  [`query A { user { id } }`],
  [`query B { post { id } }`],
  [`query A { post { id } }`],
  [`mutation M { user { id } }`],
  [`subscription S { postAdded { id } }`],
  [`subscription { postAdded { id } }`],
  [`subscription S2 { postAdded { id } userJoined(room: "1") { id } }`],
  [`subscription S3 { ...SF }`, `fragment SF on Subscription { postAdded { id } }`],
  [`subscription S4 { __typename }`],
  [`subscription S5 { postAdded @skip(if: true) { id } }`],
  [`subscription S6 { ... on Subscription { postAdded { id } } }`],
  [`subscription S7 { a: postAdded { id } a: postAdded { name } }`],
  [`subscription S8 { ... on Query { __typename } }`],
  [`subscription S9 { ...SG }`, `fragment SG on Subscription { postAdded { id } userJoined(room: "1") { id } }`],
  [`subscription S10($v: Boolean!) { postAdded @include(if: $v) { id } }`],
  [`subscription S11 { ...SF ...SF }`, `fragment SF on Subscription { postAdded { id } }`],
  [`subscription S12 { postAdded { id } ...SH }`, `fragment SH on Subscription { postAdded { name } }`],
];
const operations = () => {
  const docs = [];
  const add = (picks) => {
    const ops = picks.map((p) => p[0]);
    const fragments = [...new Set(picks.flatMap((p) => p.slice(1)))];
    docs.push([...ops, ...fragments].join("\n"));
  };
  OPERATIONS.forEach((a, i) => {
    add([a]);
    OPERATIONS.slice(i + 1).forEach((b) => add([a, b]));
  });
  for (let i = 0; i + 2 < OPERATIONS.length; i += 2) add([OPERATIONS[i], OPERATIONS[i + 1], OPERATIONS[i + 2]]);
  return docs;
};

// Directives in every location, once and twice.
const DIRECTIVES = ["@skip(if: true)", "@include(if: false)", '@label(name: "x")', "@once", "@nope", "@deprecated", "@oneOf"];
const DIRECTIVE_LOCATIONS = [
  (d) => `query Q ${d} { user { id } }`,
  (d) => `subscription S ${d} { postAdded { id } }`,
  (d) => `{ user ${d} { id } }`,
  (d) => `{ user { ...F ${d} } } fragment F on User { id }`,
  (d) => `{ user { ... on User ${d} { id } } }`,
  (d) => `{ user { ...F } } fragment F on User ${d} { id }`,
  (d) => `query Q($v: Int ${d}) { echo(int: $v) }`,
];
const directives = () => [
  ...product(DIRECTIVES, DIRECTIVE_LOCATIONS, [1, 2]).map(([d, location, n]) => location(Array(n).fill(d).join(" "))),
  `{ user @skip(if: true) @skip(if: false) { id } }`,
  `{ user @skip(if: true) @include(if: true) { id } }`,
  `{ user @label(name: "a") @label(name: "b") { id } }`,
  `{ user @once { id @once } }`,
];

// Names: operations, fragments, arguments and variables defined twice or
// not at all.
const names = () => {
  const docs = [
    `query A { user { id } } query A { post { id } }`,
    `query A { user { id } } mutation A { user { id } }`,
    `query A { user { id } } subscription A { postAdded { id } }`,
    `query A { user { ...A } } fragment A on User { id }`,
    `query A { user { id } } query B { user { id } } query A { user { id } }`,
    `{ node(id: "1", id: "1") { id } }`,
    `{ user { avatar(size: 1, size: 1, bogus: 2) } }`,
    `{ user(bogus: 1) { id } }`,
    `{ echo(int: 1, int2: 2, int: 3) }`,
    `{ user @label(name: "a", name: "b") { id } }`,
    `{ user @skip(if: true, if: true) { id } }`,
    `{ user @include(unless: true) { id } }`,
    `{ user @label(name: "a", label: "b") { id } }`,
    `query ($a: Int, $a: Int!) { echo(int: $a) }`,
    `query ($a: Int, $b: Int, $a: Int) { echo(int: $a, opt: $b) }`,
    `query Q($a: User, $b: Result, $c: Role, $d: Filter, $e: [Node], $f: Resource!) { echo(role: $c, filter: $d) }`,
    `query Q($a: [[Post!]]) { echo(int: 1) }`,
  ];
  const bodies = ["id", "name", "friends { id }"];
  for (const [b1, b2, t2, use] of product(bodies, bodies, ["User", "Post"], ["{ user { ...F } }", "{ user { id } }", "{ node(id: \"1\") { ...F ...G } }"])) {
    docs.push(`${use}\nfragment F on User { ${b1} }\nfragment F on ${t2} { ${b2} }\nfragment G on User { ...F }`);
  }
  return docs;
};

const executable = () => [
  `type Foo { a: Int } { user { id } }`,
  `extend type Query { x: Int } { user { id } }`,
  `schema { query: Query } { user { id } }`,
  `directive @x on FIELD { user { id } }`,
  `scalar Date`,
  `{ user { id } }`,
];

// ---------------------------------------------------------------------------
// Documents: a bounded, typed random grammar

const mulberry32 = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const randomDocuments = (count, seed) => {
  const next = mulberry32(seed);
  const chance = (p) => next() < p;
  const pick = (list) => list[Math.floor(next() * list.length)];
  const schema = schemas.get(graphql16.version);
  const { getNamedType, isCompositeType, isLeafType, isAbstractType, isNonNullType, isListType, isEnumType, isInputObjectType } =
    graphql16;
  const FRAGMENTS = ["F0", "F1", "F2"];
  const VARIABLES = ["v0", "v1", "v2"];

  // A literal for an input type, sometimes the wrong kind or a variable.
  const literal = (type, usages, depth = 0) => {
    if (chance(0.25)) {
      const name = pick(VARIABLES);
      usages.push({ name, type });
      return `$${name}`;
    }
    if (chance(0.08)) return pick(["null", "1", '"s"', "ADMIN", "[1]", "{limit: 1}"]);
    const nullable = isNonNullType(type) ? type.ofType : type;
    if (isListType(nullable)) {
      if (depth > 2 || chance(0.3)) return literal(nullable.ofType, usages, depth + 1);
      return `[${literal(nullable.ofType, usages, depth + 1)}]`;
    }
    if (isEnumType(nullable)) return pick(["ADMIN", "GUEST"]);
    if (isInputObjectType(nullable)) {
      const fields = Object.values(nullable.getFields()).filter((f) => isNonNullType(f.type) || chance(0.4));
      return `{${fields.map((f) => `${f.name}: ${depth > 2 ? "1" : literal(f.type, usages, depth + 1)}`).join(", ")}}`;
    }
    return { Int: "1", Float: "1.5", String: '"s"', Boolean: "true", ID: '"1"' }[nullable.name] ?? "1";
  };

  const directivesFor = (usages) => {
    if (!chance(0.12)) return "";
    const d = pick(["skip", "include", "label", "once", "nope"]);
    if (d === "skip" || d === "include") return ` @${d}(if: ${literal(graphql16.GraphQLBoolean, usages)})`;
    return ` @${d}`;
  };

  const selectionSet = (type, depth, ctx) => {
    const named = getNamedType(type);
    const count = 1 + Math.floor(next() * 3);
    const selections = [];
    for (let i = 0; i < count; i++) {
      const roll = next();
      if (roll < 0.15 && depth < 3) {
        const condition = chance(0.85)
          ? pick(isAbstractType(named) ? [...schema.getPossibleTypes(named).map((t) => t.name), "Node", "Result"] : [named.name, "Node", "Post", "User"])
          : pick(["Resource", "Role", "Bogus", ""]);
        selections.push(
          `...${condition ? ` on ${condition}` : ""}${directivesFor(ctx.usages)} { ${selectionSet(schema.getType(condition) ?? named, depth + 1, ctx)} }`,
        );
      } else if (roll < 0.28) {
        const name = pick(FRAGMENTS);
        ctx.spread.add(name);
        selections.push(`...${name}${directivesFor(ctx.usages)}`);
      } else {
        const fields = "getFields" in named ? Object.values(named.getFields()) : [];
        const field = fields.length > 0 && chance(0.93) ? pick(fields) : undefined;
        const alias = chance(0.3) ? `${pick(["a", "b"])}: ` : "";
        if (!field) {
          selections.push(`${alias}${chance(0.6) ? "__typename" : "bogus"}`);
          continue;
        }
        const args = field.args.filter((a) => isNonNullType(a.type) ? chance(0.9) : chance(0.35));
        const argText = args.length ? `(${args.map((a) => `${a.name}: ${literal(a.type, ctx.usages)}`).join(", ")})` : "";
        const fieldType = getNamedType(field.type);
        const sub = isCompositeType(fieldType)
          ? depth < 3 && chance(0.95) ? ` { ${selectionSet(fieldType, depth + 1, ctx)} }` : ""
          : chance(0.04) ? " { id }" : "";
        selections.push(`${alias}${field.name}${argText}${directivesFor(ctx.usages)}${sub}`);
      }
    }
    return selections.join(" ");
  };

  const typeText = (type) => String(type);
  const docs = [];
  for (let n = 0; n < count; n++) {
    const ctx = { usages: [], spread: new Set() };
    const operationCount = chance(0.8) ? 1 : 2;
    const ops = [];
    for (let o = 0; o < operationCount; o++) {
      const start = ctx.usages.length;
      const kind = chance(0.85) ? "query" : "subscription";
      const rootType = kind === "query" ? schema.getQueryType() : schema.getSubscriptionType();
      const body = selectionSet(rootType, 0, ctx);
      const used = ctx.usages.slice(start);
      // Declare most used variables, usually with the type they're used at.
      const declared = new Map();
      for (const u of used) {
        if (declared.has(u.name) || chance(0.1)) continue;
        const type = chance(0.6) ? typeText(u.type) : pick(VARIABLE_TYPES)[0];
        const fallback = chance(0.25) ? pick([" = null", " = 1", ' = "1"', " = true", " = [1]"]) : "";
        declared.set(u.name, `$${u.name}: ${type}${fallback}`);
      }
      if (chance(0.1)) declared.set("unused", "$unused: Int");
      const vars = declared.size ? `(${[...declared.values()].join(", ")})` : "";
      const name = operationCount === 1 && chance(0.4) && !vars ? "" : `${kind === "query" ? "Q" : "S"}${o}`;
      ops.push(name || vars ? `${kind} ${name}${vars} { ${body} }` : `{ ${body} }`);
    }
    // Define the fragments that were spread, and sometimes one that wasn't.
    const fragments = [];
    const defined = new Set();
    const queue = [...ctx.spread, ...(chance(0.15) ? ["F2"] : [])];
    while (queue.length > 0) {
      const name = queue.shift();
      if (defined.has(name) || chance(0.05)) continue;
      defined.add(name);
      const condition = chance(0.95) ? pick(["User", "Post", "Node", "Result", "Query"]) : pick(["Role", "Bogus"]);
      const fragmentCtx = { usages: ctx.usages, spread: new Set() };
      const body = selectionSet(schema.getType(condition) ?? schema.getType("User"), 1, fragmentCtx);
      for (const s of fragmentCtx.spread) queue.push(s);
      fragments.push(`fragment ${name} on ${condition} { ${body} }`);
    }
    docs.push([...ops, ...fragments].join("\n"));
  }
  return docs;
};

// ---------------------------------------------------------------------------
// Documents of the incremental delivery cases, over INCREMENTAL_SDL

const ROOTS = [
  { op: "query", type: "Query", object: "user", list: "users" },
  { op: "mutation", type: "Mutation", object: "addUser", list: "addUsers" },
  { op: "subscription", type: "Subscription", object: "userJoined", list: "usersJoined" },
];

// @defer and @stream at each operation's root: on a field, an inline
// fragment and a spread, inside fragments, on a spread visited before, on a
// spread of an undefined fragment, and below a root field.
const incrementalRoots = () =>
  ROOTS.flatMap(({ op, type, object, list }) => {
    const F = `fragment F on ${type} { ${object} { id } }`;
    return [
      `${op} { ${list} @stream { id } }`,
      `${op} { ${list} @stream(if: false) { id } }`,
      `${op} { ${list} @stream(if: $v) { id } }`,
      `${op} { ${list} { id } ${object} { id } }`,
      `${op} { ... @defer { ${object} { id } } }`,
      `${op} { ... @defer(if: false) { ${object} { id } } }`,
      `${op} { ... on ${type} @defer { ${object} { id } } }`,
      `${op} { ... { ${list} @stream { id } } }`,
      `${op} { ... on ${type} { ... { ... @defer(label: "a") { ${object} { id } } } } }`,
      `${op} { ...F @defer } ${F}`,
      `${op} { ...F @defer(if: false) } ${F}`,
      `${op} { ...F } fragment F on ${type} { ... @defer { ${object} { id } } }`,
      `${op} { ...F } fragment F on ${type} { ${list} @stream { id } }`,
      `${op} { ...F } fragment F on ${type} { ...G } fragment G on ${type} { ...F ${list} @stream { id } }`,
      `${op} { ...F } fragment F on ${type} { ...G @defer } fragment G on ${type} { ...F ${object} { id } }`,
      `${op} { ...F ...F @defer } ${F}`,
      `${op} { ...F @defer ...F } ${F}`,
      `${op} { ... { ...F } ...F @defer } ${F}`,
      `${op} { ...F ...G } ${F} fragment G on ${type} { ...F @defer }`,
      `${op} { ...Missing @defer }`,
      `${op} { ...Missing ...Missing @defer }`,
      `${op} { ...Missing }`,
      `${op} { ${object} { ... @defer { id } friends @stream { id } } }`,
      `${op} { ${object} { ...U @defer } } fragment U on User { id }`,
      `${op} { ${object} @defer { id } }`,
      `${op} { ... @stream { ${object} { id } } }`,
      `${op} { ${object} { id } } ${op} Second { ...F @defer } ${F}`,
      `${op} First { ...F } ${op} Second { ...F @defer } ${F}`,
      `${op} First { ...F } ${op} Second { ...F } fragment F on ${type} { ${list} @stream { id } }`,
    ];
  });

// A @defer or @stream below the root field of each operation, with every
// `if`, under every @skip and @include guard, placed on the selection, on a
// selection above it, on a spread, and inside a spread fragment.
const GUARDS = ["", "@skip(if: true)", "@skip(if: false)", "@skip(if: $v)", "@skip(if: null)", "@skip", "@include(if: true)", "@include(if: false)", "@include(if: $v)", "@include"];
const DEFERS = ["@defer", "@defer(if: true)", "@defer(if: false)", "@defer(if: $v)", "@defer(if: null)", '@defer(label: "a")', '@defer(if: false, label: "a")'];
const STREAMS = ["@stream", "@stream(if: true)", "@stream(if: false)", "@stream(if: $v)", "@stream(if: 1)", "@stream(initialCount: 1)", "@stream(if: $v, initialCount: 1)"];
const incrementalOperations = () => {
  const docs = [];
  const within = (op, object, body, fragments = "") =>
    docs.push(`${op} ($v: Boolean! = true) { ${object} { ${body} } } ${fragments}`);
  for (const { op, object } of ROOTS) {
    // Every guard in a subscription; one of each kind elsewhere.
    const guards = op === "subscription" ? GUARDS : ["", "@skip(if: $v)"];
    // Not an @include with no `if` around an `if` that is neither a Boolean
    // nor a variable: graphql-js differs from the text on each, and a
    // document with both would explain either difference.
    const together = ([guard, directive]) => !(guard === "@include" && /if: (null|1)/.test(directive));
    for (const [guard, directive] of product(guards, DEFERS).filter(together)) {
      within(op, object, `... ${guard} ${directive} { id }`);
      within(op, object, `... ${guard} { ... ${directive} { id } }`);
      within(op, object, `...F ${guard} ${directive}`, "fragment F on User { id }");
      within(op, object, `...F ${guard}`, `fragment F on User { ... ${directive} { id } }`);
    }
    for (const [guard, directive] of product(guards, STREAMS).filter(together)) {
      within(op, object, `friends ${guard} ${directive} { id }`);
      within(op, object, `... ${guard} { friends ${directive} { id } }`);
      within(op, object, `...F ${guard}`, `fragment F on User { friends ${directive} { id } }`);
    }
  }
  const DEFERRED = "fragment D on User { ... @defer { id } }";
  const PLAIN = "fragment P on User { id }";
  docs.push(
    // A spread passed over, then visited; visited, then with @defer; cycles.
    `subscription ($v: Boolean!) { userJoined { ...D @skip(if: $v) ...D } } ${DEFERRED}`,
    `subscription ($v: Boolean!) { userJoined { ...D ...D @skip(if: $v) } } ${DEFERRED}`,
    `subscription ($v: Boolean!) { userJoined { ...D @include(if: $v) } } ${DEFERRED}`,
    `subscription { userJoined { ...P ...P @defer } } ${PLAIN}`,
    `subscription { userJoined { ...P @defer ...P } } ${PLAIN}`,
    `subscription { userJoined { ...P ...P @defer(if: false) } } ${PLAIN}`,
    `subscription { userJoined { ...A } } fragment A on User { ...B } fragment B on User { ...A ... @defer { id } }`,
    `subscription { userJoined { ...A } } fragment A on User { ...B } fragment B on User { ...A id }`,
    `subscription { userJoined { ...Missing @defer } }`,
    `subscription { userJoined { ...Missing @defer(if: false) } }`,
    // Fragments shared by two subscriptions, and by a subscription and a query.
    `subscription A { userJoined { ...P } } subscription B { userJoined { ...P ...D } } ${PLAIN} ${DEFERRED}`,
    `subscription A { userJoined { ...D } } subscription B { userJoined { ...D } } ${DEFERRED}`,
    `subscription A ($v: Boolean!) { userJoined { ...D @skip(if: $v) } } subscription B { userJoined { ...D } } ${DEFERRED}`,
    `query A { user { ...D } } subscription B { userJoined { ...P } } ${PLAIN} ${DEFERRED}`,
    `query A { user { ...D } } subscription B { userJoined { ...D } } ${DEFERRED}`,
    // Both directives, and a directive deeper down.
    `subscription { userJoined { ... @defer { id } friends @stream { id } } }`,
    `subscription { userJoined { ... @defer(if: false) { id } friends @stream(if: false) { id } } }`,
    `subscription { userJoined { best { best { ... @defer { id } } } } }`,
    `subscription ($v: Boolean!) { userJoined { best @skip(if: $v) { best { ... @defer { id } } } } }`,
    `subscription ($v: Boolean!) { userJoined { best { best @include(if: $v) { friends @stream { id } } } } }`,
    `subscription { userJoined { posts { author { friends @stream { id } } } } }`,
    // Two guards on one selection.
    `subscription ($v: Boolean!) { userJoined { ... @skip(if: false) @include(if: $v) @defer { id } } }`,
    `subscription { userJoined { ... @skip(if: false) @include(if: true) @defer { id } } }`,
  );
  return docs;
};

// Labels: two directives out of five places, each with every kind of label.
const LABELS = ["", "label: null", 'label: "a"', 'label: "b"', "label: $l", 'label: """a"""', "label: 1"];
const incrementalLabels = () => {
  const args = (label) => (label ? `(${label})` : "");
  const PLACES = [
    (l) => ({ user: `... @defer${args(l)} { id }` }),
    (l) => ({ user: `friends @stream${args(l)} { id }` }),
    (l) => ({ user: `...F @defer${args(l)}`, fragments: "fragment F on User { name }" }),
    (l) => ({ user: "...G", fragments: `fragment G on User { ... @defer${args(l)} { name } }` }),
    (l) => ({ second: `query Second ($l: String) { users @stream${args(l)} { id } }` }),
  ];
  const docs = [];
  PLACES.forEach((first, i) =>
    PLACES.slice(i).forEach((second) => {
      for (const [l1, l2] of product(LABELS, LABELS)) {
        const parts = [first(l1), second(l2)];
        // The same place twice is two directives written one after the other.
        const user = parts.map((x) => x.user).filter(Boolean).join(" ");
        const fragments = [...new Set(parts.map((x) => x.fragments).filter(Boolean))].join(" ");
        const seconds = [...new Set(parts.map((x) => x.second).filter(Boolean))].join(" ");
        docs.push(`query First ($l: String) { user { ${user || "id"} } } ${seconds} ${fragments}`);
      }
    }),
  );
  docs.push(
    `{ user { ... @defer(label: "a") { id } ... @defer(label: "a") { id } } }`,
    `{ user { ... @defer(label: "a") { id } ... @defer(label: "b") { id } ... @defer(label: "a") { name } } }`,
    `query ($l: String, $m: String) { user { ... @defer(label: $l) { id } ... @defer(label: $m) { name } } }`,
    `query ($l: String) { user { ... @defer(label: $l) { id } friends @stream(label: $l) { id } } }`,
    `{ user { ... @defer(label: 1) { id } ... @defer(label: 1) { name } } }`,
    `{ user { ... @defer(label: 1) { id } friends @stream(label: "1") { id } } }`,
    `{ user { ... @defer(label: A) { id } } }`,
    `{ user { ... @defer(label: "a", if: false) { id } friends @stream(if: false, label: "a") { id } } }`,
    `{ user { id @defer(label: "a") ... @defer(label: "a") { name } } }`,
    `query @defer(label: "a") { user { ... @defer(label: "a") { name } } }`,
    `{ user { ... @skip(if: true) @defer(label: "a") { id } friends @stream(label: "a") { id } } }`,
    `{ user { ... @include(if: true) { id } friends @stream(label: "a") { id } } }`,
  );
  return docs;
};

// @stream on every field, with and without a selection set, and where no
// field is.
const incrementalLists = () => {
  const fields = {
    Query: ["user", 'node(id: "1")', "users", "everyone", "matrix", "tags", "count", "__typename", "bogus"],
    Mutation: ["addUser", "addUsers", "ping"],
    Subscription: ["userJoined", "usersJoined"],
    User: ["id", "name", "best", "friends", "posts", "__typename", "bogus"],
    Post: ["id", "name", "author", "friends", "tags"],
  };
  const wrap = {
    Query: (s) => `{ ${s} }`,
    Mutation: (s) => `mutation { ${s} }`,
    Subscription: (s) => `subscription { ${s} }`,
    User: (s) => `{ user { ${s} } }`,
    Post: (s) => `{ user { posts { ${s} } } }`,
  };
  const docs = [];
  for (const [type, list] of Object.entries(fields)) {
    for (const field of list) {
      docs.push(wrap[type](`${field} @stream`), wrap[type](`${field} @stream(initialCount: 2) { id }`));
    }
  }
  docs.push(
    `{ node(id: "1") { ... on User { friends @stream { id } name @stream } ... on Post { tags @stream } } }`,
    `{ node(id: "1") { id @stream ... on Node { id @stream } } }`,
    `{ users { friends @stream { friends @stream { id @stream } } } }`,
    `{ user { ...F } } fragment F on User { friends @stream { id } name @stream }`,
    // Not on a field.
    `{ user { ... @stream { id } } }`,
    `{ users { ... @stream { id } } }`,
    `{ user { ...F @stream } } fragment F on User { id }`,
    `{ user { best { ... on User @stream { id } } friends { ... @stream { id } } } }`,
    `{ user { ...F } } fragment F on User @stream { id }`,
    `query @stream { user { id } }`,
    `query ($v: Int @stream) { users(first: $v) { id } }`,
    `{ ... @stream { user { id } } }`,
  );
  return docs;
};

// Two selections of response name "a" on a User, each streamed or not,
// directly, in an inline fragment or in a fragment; then on two object
// types, in the merged set of two fields, and below fields on two object
// types.
const STREAM_FIELDS = [
  "a: friends { id }",
  "a: friends @stream { id }",
  "a: friends @stream(initialCount: 1) { id }",
  "a: friends @stream(if: false) { id }",
  "a: friends(first: 1) @stream { id }",
  "a: posts { id }",
  "a: posts @stream { id }",
];
const incrementalOverlaps = () => {
  const alternatives = [
    ...STREAM_FIELDS.map((f) => ({ text: f, fragment: "" })),
    ...STREAM_FIELDS.map((f) => ({ text: `... on User { ${f} }`, fragment: "" })),
    ...STREAM_FIELDS.map((f, i) => ({ text: `...S${i}`, fragment: `fragment S${i} on User { ${f} }` })),
  ];
  const docs = [];
  alternatives.forEach((x, i) =>
    alternatives.slice(i).forEach((y) => {
      const fragments = [...new Set([x.fragment, y.fragment].filter(Boolean))].join("\n");
      docs.push(`{ user { ${x.text} ${y.text} } }\n${fragments}`);
    }),
  );
  const ON_POST = ["a: friends { id }", "a: friends @stream { id }", "a: author { id }", "a: tags", "a: tags @stream"];
  for (const [x, y] of product(STREAM_FIELDS, ON_POST)) {
    docs.push(`{ node(id: "1") { ... on User { ${x} } ... on Post { ${y} } } }`);
  }
  for (const [x, y] of product(STREAM_FIELDS, STREAM_FIELDS)) {
    docs.push(`{ user { best { ${x} } } user { best { ${y} } } }`);
    docs.push(`{ node(id: "1") { ... on User { b: best { ${x} } } ... on Post { b: author { ${y} } } } }`);
  }
  docs.push(
    // One field, visited twice.
    `{ user { ...S ...S } } fragment S on User { a: friends @stream { id } }`,
    `{ user { ...A ...B } } fragment A on User { ...S } fragment B on User { ...S } fragment S on User { a: friends @stream { id } }`,
    `{ user { best { ...S } } user { best { ...S } } } fragment S on User { a: friends @stream { id } }`,
    `{ user { best { ...S } } user { best { a: friends @stream { id } } } } fragment S on User { a: friends @stream { id } }`,
    // Deeper, and different response names.
    `{ user { best { best { a: friends @stream { id } } } } user { best { best { a: friends { id } } } } }`,
    `{ user { a: friends @stream { id } b: friends { id } } }`,
    `{ users @stream { id } users { id } }`,
    `{ users @stream { id } users @stream { id } }`,
    `{ users @stream { id } }`,
    `subscription { usersJoined @stream(if: false) { id } usersJoined { name } }`,
    `{ node(id: "1") { ... on User { b: best { c: best { a: friends @stream { id } } } } ... on Post { b: author { c: best { a: friends { id } } } } } }`,
    `{ node(id: "1") { ... on User { b: best { a: friends @stream { id } } } ... on Post { b: author { a: friends { id } } } ... on Node { ... on User { b: best { a: friends { id } } } } } }`,
  );
  return docs;
};

// The directives where they don't belong, twice, and with arguments that
// aren't theirs or aren't of their types.
const incrementalPlacement = () => [
  ...["@defer", "@stream", "@defer @defer", "@stream @stream", "@defer @stream"].flatMap((d) => [
    `query Q ${d} { user { id } }`,
    `{ users ${d} { id } }`,
    `{ user { ... ${d} { id } } }`,
    `{ user { ...F ${d} } } fragment F on User { id }`,
    `{ user { ...F } } fragment F on User ${d} { id }`,
    `query Q($v: Int ${d}) { users(first: $v) { id } }`,
  ]),
  ...["if: 1", 'if: "true"', "if: null", "if: true, if: false", "label: null", "label: 1", "label: [\"a\"]", "initialCount: 1", "first: 1", 'label: "a", label: "b"'].map(
    (a) => `{ user { ... @defer(${a}) { id } } }`,
  ),
  ...["if: 1", "if: null", "label: A", "initialCount: 1", "initialCount: -1", "initialCount: 1.5", 'initialCount: "1"', "initialCount: null", "first: 1", "initialCount: 1, initialCount: 2"].map(
    (a) => `{ users @stream(${a}) { id } }`,
  ),
  ...[["Boolean", "if"], ["Boolean!", "if"], ["Int", "if"], ["String", "label"], ["String!", "label"], ["ID", "label"], ["Int", "initialCount"], ["Int!", "initialCount"], ["Float", "initialCount"], ["[Int]", "initialCount"]].flatMap(
    ([type, argument]) => [
      `query Q($x: ${type}) { users @stream(${argument}: $x) { id } }`,
      ...(argument === "initialCount" ? [] : [`query Q($x: ${type}) { user { ... @defer(${argument}: $x) { id } } }`]),
    ],
  ),
];

// Random documents over the same schema, with their own random stream. A
// fragment only spreads the fragments after it, so none of these has a
// cycle (the families above have them): several fields of one response
// name whose selection sets spread a cycle of fragments take
// Validation.tla's MembersCanMerge, September 2026's, a number of steps
// exponential in MergeFuel.
const incrementalRandom = (count, seed) => {
  const next = mulberry32(seed);
  const chance = (p) => next() < p;
  const pick = (list) => list[Math.floor(next() * list.length)];
  const schema = incrementalSchema;
  const { getNamedType, isCompositeType, isAbstractType } = graphql17;
  const FRAGMENTS = ["F0", "F1", "F2"];
  const args = (parts) => {
    const given = parts.filter(Boolean);
    return given.length ? `(${given.join(", ")})` : "";
  };
  const condition = () => pick(["", "", "if: true", "if: false", "if: $v"]);
  const label = () => (chance(0.3) ? pick(['label: "a"', 'label: "a"', 'label: "b"', "label: null", "label: $l"]) : "");
  const guard = () => (chance(0.15) ? ` @${pick(["skip", "include"])}(if: ${pick(["true", "false", "$v"])})` : "");
  const defer = () => (chance(0.3) ? ` @defer${args([condition(), label()])}` : "");
  const stream = (p) => (chance(p) ? ` @stream${args([condition(), label(), chance(0.2) ? "initialCount: 1" : ""])}` : "");

  const selectionSet = (type, depth, ctx) => {
    const named = getNamedType(type);
    const count = 1 + Math.floor(next() * 3);
    const selections = [];
    for (let i = 0; i < count; i++) {
      const roll = next();
      if (roll < 0.2 && depth < 2) {
        const on = chance(0.6) ? "" : pick(isAbstractType(named) ? ["User", "Post", "Node"] : [named.name, named.name, "Node"]);
        selections.push(`...${on ? ` on ${on}` : ""}${guard()}${defer()} { ${selectionSet(schema.getType(on) ?? named, depth + 1, ctx)} }`);
      } else if (roll < 0.35 && ctx.fragments.length > 0) {
        const name = pick(ctx.fragments);
        ctx.spread.add(name);
        selections.push(`...${name}${guard()}${defer()}`);
      } else {
        const fields = "getFields" in named ? Object.values(named.getFields()) : [];
        const field = fields.length > 0 && chance(0.95) ? pick(fields) : undefined;
        const alias = chance(0.35) ? `${pick(["a", "b"])}: ` : "";
        if (!field) {
          selections.push(`${alias}__typename${stream(0.1)}`);
          continue;
        }
        const argText = field.args.some((a) => a.name === "id") ? '(id: "1")' : field.args.length > 0 && chance(0.2) ? "(first: 1)" : "";
        const fieldType = getNamedType(field.type);
        const sub = isCompositeType(fieldType) ? (depth < 2 ? ` { ${selectionSet(fieldType, depth + 1, ctx)} }` : " { __typename }") : "";
        const isList = String(field.type).startsWith("[");
        selections.push(`${alias}${field.name}${argText}${guard()}${stream(isList ? 0.5 : 0.08)}${sub}`);
      }
    }
    return selections.join(" ");
  };

  const docs = [];
  for (let n = 0; n < count; n++) {
    const ctx = { spread: new Set(), fragments: FRAGMENTS };
    const operationCount = chance(0.8) ? 1 : 2;
    const bodies = [];
    for (let o = 0; o < operationCount; o++) {
      const { op, type } = pick([ROOTS[0], ROOTS[0], ROOTS[1], ROOTS[2], ROOTS[2]]);
      bodies.push({ op, name: `O${o}`, body: selectionSet(schema.getType(type), 0, ctx) });
    }
    const fragments = [];
    const defined = new Set();
    const queue = [...ctx.spread];
    while (queue.length > 0) {
      const name = queue.shift();
      if (defined.has(name) || chance(0.05)) continue;
      defined.add(name);
      const on = pick(["User", "User", "Post", "Node", "Query", "Mutation", "Subscription"]);
      const fragmentCtx = { spread: new Set(), fragments: FRAGMENTS.slice(FRAGMENTS.indexOf(name) + 1) };
      fragments.push(`fragment ${name} on ${on} { ${selectionSet(schema.getType(on), 1, fragmentCtx)} }`);
      for (const s of fragmentCtx.spread) queue.push(s);
    }
    const text = [...bodies.map((b) => b.body), ...fragments].join(" ");
    const variables = args([text.includes("$v") ? "$v: Boolean! = true" : "", text.includes("$l") ? "$l: String" : ""]);
    docs.push([...bodies.map((b) => `${b.op} ${b.name}${variables} { ${b.body} }`), ...fragments].join("\n"));
  }
  return docs;
};

// ---------------------------------------------------------------------------
// Turning documents and the schema into TLA+ data

const str = (s) => JSON.stringify(String(s));
const seq = (items) => `<<${items.join(", ")}>>`;
const setOf = (items) => `{${[...items].map(str).join(", ")}}`;
const fn = (entries) => (entries.length === 0 ? "<<>>" : entries.map(([k, v]) => `(${str(k)} :> ${v})`).join(" @@ "));
const bool = (b) => (b ? "TRUE" : "FALSE");

const NO_VALUE = `[kind |-> "none", value |-> "", items |-> <<>>, fields |-> <<>>]`;

const schemaToTla = (g, schema) => {
  const ref = (t) => {
    const wrappers = [];
    while (g.isWrappingType(t)) {
      wrappers.push(g.isNonNullType(t) ? "nonNull" : "list");
      t = t.ofType;
    }
    return `[name |-> ${str(t.name)}, wrappers |-> ${seq(wrappers.map(str))}]`;
  };
  // graphql-js 17 keeps a default in `default`, 16 in `defaultValue`.
  const input = (a) => `[type |-> ${ref(a.type)}, hasDefault |-> ${bool(a.defaultValue !== undefined || a.default !== undefined)}]`;
  const types = Object.values(schema.getTypeMap())
    .filter((t) => !t.name.startsWith("__"))
    .map((t) => {
      const kind = g.isScalarType(t) ? "scalar" : g.isEnumType(t) ? "enum" : g.isObjectType(t) ? "object"
        : g.isInterfaceType(t) ? "interface" : g.isUnionType(t) ? "union" : "input";
      const fields = g.isObjectType(t) || g.isInterfaceType(t)
        ? fn(Object.values(t.getFields()).map((f) => [f.name, `[type |-> ${ref(f.type)}, args |-> ${fn(f.args.map((a) => [a.name, input(a)]))}]`]))
        : "<<>>";
      const possible = g.isAbstractType(t) ? schema.getPossibleTypes(t).map((p) => p.name) : [];
      const inputFields = g.isInputObjectType(t) ? fn(Object.values(t.getFields()).map((f) => [f.name, input(f)])) : "<<>>";
      const enumValues = g.isEnumType(t) ? t.getValues().map((v) => v.name) : [];
      return [t.name, `[kind |-> ${str(kind)}, fields |-> ${fields}, possibleTypes |-> ${setOf(possible)}, inputFields |-> ${inputFields}, enumValues |-> ${setOf(enumValues)}, oneOf |-> ${bool(g.isInputObjectType(t) && t.isOneOf)}]`];
    });
  const directives = schema.getDirectives().map((d) => [
    d.name,
    `[locations |-> ${setOf(d.locations)}, args |-> ${fn(d.args.map((a) => [a.name, input(a)]))}, repeatable |-> ${bool(d.isRepeatable)}]`,
  ]);
  const root = (t) => str(t?.name ?? "");
  return `[types |-> ${fn(types)},
  directives |-> ${fn(directives)},
  roots |-> [query |-> ${root(schema.getQueryType())}, mutation |-> ${root(schema.getMutationType())}, subscription |-> ${root(schema.getSubscriptionType())}]]`;
};

const typeRefToTla = (node) => {
  const wrappers = [];
  while (node.kind !== "NamedType") {
    wrappers.push(node.kind === "NonNullType" ? "nonNull" : "list");
    node = node.type;
  }
  return `[name |-> ${str(node.name.value)}, wrappers |-> ${seq(wrappers.map(str))}]`;
};

const valueToTla = (v) => {
  const base = (kind, value, items = "<<>>", fields = "<<>>") =>
    `[kind |-> ${str(kind)}, value |-> ${str(value)}, items |-> ${items}, fields |-> ${fields}]`;
  switch (v.kind) {
    case "IntValue": return base("int", v.value);
    case "FloatValue": return base("float", v.value);
    case "StringValue": return base("string", v.value);
    case "BooleanValue": return base("boolean", v.value);
    case "NullValue": return base("null", "");
    case "EnumValue": return base("enum", v.value);
    case "Variable": return base("variable", v.name.value);
    case "ListValue": return base("list", "", seq(v.values.map(valueToTla)));
    case "ObjectValue":
      return base("object", "", "<<>>", seq(v.fields.map((f) => `[name |-> ${str(f.name.value)}, value |-> ${valueToTla(f.value)}]`)));
    default: throw new Error(`unexpected value ${v.kind}`);
  }
};

const argumentsToTla = (args = []) => seq(args.map((a) => `[name |-> ${str(a.name.value)}, value |-> ${valueToTla(a.value)}]`));
const directivesToTla = (directives = []) =>
  seq(directives.map((d) => `[name |-> ${str(d.name.value)}, arguments |-> ${argumentsToTla(d.arguments)}]`));

const selectionToTla = (s) => {
  const kind = { Field: "field", FragmentSpread: "fragmentSpread", InlineFragment: "inlineFragment" }[s.kind];
  return `[kind |-> ${str(kind)}, name |-> ${str(s.name?.value ?? "")}, alias |-> ${str(s.alias?.value ?? "")}, arguments |-> ${argumentsToTla(s.arguments)}, directives |-> ${directivesToTla(s.directives)}, typeCondition |-> ${str(s.typeCondition?.name.value ?? "")}, hasSelectionSet |-> ${bool(Boolean(s.selectionSet))}, selectionSet |-> ${selectionSetToTla(s.selectionSet)}]`;
};
const selectionSetToTla = (set) => seq((set?.selections ?? []).map(selectionToTla));

const definitionToTla = (d) => {
  const def = (kind, operation, name, variables, typeCondition, directives, selectionSet) =>
    `[kind |-> ${str(kind)}, operation |-> ${str(operation)}, name |-> ${str(name)}, variables |-> ${variables}, typeCondition |-> ${str(typeCondition)}, directives |-> ${directives}, selectionSet |-> ${selectionSet}]`;
  if (d.kind === "OperationDefinition") {
    const variables = seq((d.variableDefinitions ?? []).map((v) =>
      `[name |-> ${str(v.variable.name.value)}, type |-> ${typeRefToTla(v.type)}, hasDefault |-> ${bool(Boolean(v.defaultValue))}, default |-> ${v.defaultValue ? valueToTla(v.defaultValue) : NO_VALUE}, directives |-> ${directivesToTla(v.directives)}]`));
    return def("operation", d.operation, d.name?.value ?? "", variables, "", directivesToTla(d.directives), selectionSetToTla(d.selectionSet));
  }
  if (d.kind === "FragmentDefinition") {
    return def("fragment", "", d.name.value, "<<>>", d.typeCondition.name.value, directivesToTla(d.directives), selectionSetToTla(d.selectionSet));
  }
  return def("typeSystem", "", "", "<<>>", "", "<<>>", "<<>>");
};

const documentToTla = (doc) => seq(doc.definitions.map(definitionToTla));

// ---------------------------------------------------------------------------
// Documented discrepancies. Each explains a disagreement between the
// reference and one graphql-js version on one rule. A disagreement no entry
// explains fails the check, and so does an entry no case witnesses.

const walk = (node, visit) => {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (typeof node.kind === "string") visit(node);
  for (const [key, value] of Object.entries(node)) if (key !== "loc") walk(value, visit);
};
const some = (doc, predicate) => {
  let found = false;
  walk(doc, (n) => (found ||= predicate(n)));
  return found;
};
const fragmentsOf = (doc) => new Map(doc.definitions.filter((d) => d.kind === "FragmentDefinition").map((d) => [d.name.value, d]));

// The selections CollectSubscriptionFields visits at a subscription's root.
const rootSelections = (doc, op) => {
  const fragments = fragmentsOf(doc);
  const out = [];
  const seen = new Set();
  const visit = (set) => {
    for (const s of set.selections) {
      out.push(s);
      if (s.kind === "InlineFragment") visit(s.selectionSet);
      if (s.kind === "FragmentSpread" && !seen.has(s.name.value) && fragments.has(s.name.value)) {
        seen.add(s.name.value);
        visit(fragments.get(s.name.value).selectionSet);
      }
    }
  };
  visit(op.selectionSet);
  return out;
};
const subscriptions = (doc) => doc.definitions.filter((d) => d.kind === "OperationDefinition" && d.operation === "subscription");
const skipsAtSubscriptionRoot = (doc) =>
  subscriptions(doc).some((op) =>
    rootSelections(doc, op).some((s) => (s.directives ?? []).some((d) => d.name.value === "skip" || d.name.value === "include")));

// The fragments reachable from the document's operations.
const reachableFragments = (doc) => {
  const fragments = fragmentsOf(doc);
  const reached = new Set();
  const queue = [];
  const spreadsIn = (node) => {
    const out = [];
    walk(node, (n) => n.kind === "FragmentSpread" && out.push(n.name.value));
    return out;
  };
  for (const d of doc.definitions) if (d.kind === "OperationDefinition") queue.push(...spreadsIn(d));
  while (queue.length > 0) {
    const name = queue.shift();
    if (reached.has(name) || !fragments.has(name)) continue;
    reached.add(name);
    queue.push(...spreadsIn(fragments.get(name)));
  }
  return reached;
};
const spreadNames = (doc) => {
  const out = new Set();
  walk(doc, (n) => n.kind === "FragmentSpread" && out.add(n.name.value));
  return out;
};

// The response keys CollectSubscriptionFields collects at a subscription's
// root, ignoring @skip and @include.
const subscriptionRootKeys = (doc, op) => {
  const schema = schemas.get("16.15.0");
  const root = schema.getSubscriptionType();
  const applies = (condition) => {
    const type = schema.getType(condition);
    if (!type) return false;
    return graphql16.isObjectType(type) ? type === root : graphql16.isAbstractType(type) && schema.isSubType(type, root);
  };
  const fragments = fragmentsOf(doc);
  const keys = new Set();
  const visited = new Set();
  const visit = (set) => {
    for (const s of set.selections) {
      if (s.kind === "Field") keys.add(s.alias?.value ?? s.name.value);
      else if (s.kind === "InlineFragment") {
        if (!s.typeCondition || applies(s.typeCondition.name.value)) visit(s.selectionSet);
      } else if (!visited.has(s.name.value)) {
        visited.add(s.name.value);
        const f = fragments.get(s.name.value);
        if (f && applies(f.typeCondition.name.value)) visit(f.selectionSet);
      }
    }
  };
  visit(op.selectionSet);
  return keys;
};

// Response keys selected both as __typename and as another field, in the
// same selection set or through fragments and inline fragments.
const typenameCollides = (doc) => {
  const fragments = fragmentsOf(doc);
  const fieldsIn = (set, seen = new Set()) =>
    set.selections.flatMap((s) =>
      s.kind === "Field" ? [s]
        : s.kind === "InlineFragment" ? fieldsIn(s.selectionSet, seen)
        : fragments.has(s.name.value) && !seen.has(s.name.value) ? fieldsIn(fragments.get(s.name.value).selectionSet, new Set([...seen, s.name.value]))
        : []);
  let found = false;
  walk(doc, (n) => {
    if (!n.selectionSet) return;
    const byKey = new Map();
    for (const f of fieldsIn(n.selectionSet)) {
      const key = f.alias?.value ?? f.name.value;
      byKey.set(key, [...(byKey.get(key) ?? []), f.name.value]);
    }
    for (const names of byKey.values()) if (names.includes("__typename") && names.some((x) => x !== "__typename")) found = true;
  });
  return found;
};

// Incremental delivery: what the discrepancies below look for.
const directiveOf = (node, name) => (node.directives ?? []).find((d) => d.name.value === name);
const argumentOf = (directive, name) => directive.arguments?.find((a) => a.name.value === name)?.value;
const operationsOf = (doc, type) => doc.definitions.filter((d) => d.kind === "OperationDefinition" && d.operation === type);

// The fragment spreads ForbidDeferStream meets at an operation's root, each
// with whether its name was visited before it and whether its fragment is
// defined.
const rootSpreads = (doc, op) => {
  const fragments = fragmentsOf(doc);
  const visited = new Set();
  const out = [];
  const visit = (set) => {
    for (const s of set.selections) {
      if (s.kind === "InlineFragment") visit(s.selectionSet);
      if (s.kind !== "FragmentSpread") continue;
      const name = s.name.value;
      out.push({ spread: s, visited: visited.has(name), defined: fragments.has(name) });
      if (visited.has(name)) continue;
      visited.add(name);
      if (fragments.has(name)) visit(fragments.get(name).selectionSet);
    }
  };
  visit(op.selectionSet);
  return out;
};
// Every "defer@mutation" or "defer@subscription" in `subjects` comes with a
// root spread of that operation type that provides @defer and passes `test`.
const deferredRootSpreads = (doc, subjects, test) =>
  subjects.every((subject) => {
    const [name, type] = subject.split("@");
    return name === "defer" && operationsOf(doc, type).some((op) => rootSpreads(doc, op).some((x) => directiveOf(x.spread, "defer") && test(x)));
  });

const isDeferOrStream = (n) => n.kind === "Directive" && (n.name.value === "defer" || n.name.value === "stream");
// A @defer or @stream whose `if` is a literal other than true or false, and
// an @include with no `if`. No document here has both, so that each
// explains its own discrepancy.
const hasOtherLiteralIf = (n) => isDeferOrStream(n) && !["BooleanValue", "Variable", undefined].includes(argumentOf(n, "if")?.kind);
const isIncludeWithoutIf = (n) => n.kind === "Directive" && n.name.value === "include" && argumentOf(n, "if") === undefined;
// A label that is a literal, and not a String or null.
const isOtherLabel = (value) => value !== undefined && !["StringValue", "NullValue", "Variable"].includes(value.kind);
// Whether a label that is a literal, and not a String or null, is given
// twice, which is when the reference alone finds labels that aren't unique.
const otherLabelTwice = (doc) => {
  const labels = [];
  walk(doc, (n) => {
    const label = isDeferOrStream(n) ? argumentOf(n, "label") : undefined;
    if (isOtherLabel(label)) labels.push(graphql17.print(label));
  });
  return labels.some((label, i) => labels.indexOf(label) !== i);
};
const labelVariables = (doc) => {
  const names = [];
  walk(doc, (n) => {
    const label = isDeferOrStream(n) ? argumentOf(n, "label") : undefined;
    if (label?.kind === "Variable") names.push(label.name.value);
  });
  return names;
};

// "Type.field" for each @stream that isn't on a field: the field definition
// graphql-js has in scope there.
const streamsOffFields = (doc) => {
  const typeInfo = new graphql17.TypeInfo(incrementalSchema);
  const out = new Set();
  graphql17.visit(
    doc,
    graphql17.visitWithTypeInfo(typeInfo, {
      Directive(node, _key, _parent, _path, ancestors) {
        const owner = ancestors.findLast((a) => !Array.isArray(a));
        if (node.name.value === "stream" && owner.kind !== "Field" && typeInfo.getFieldDef() && typeInfo.getParentType()) {
          out.add(`${typeInfo.getParentType()}.${typeInfo.getFieldDef().name}`);
        }
      },
    }),
  );
  return out;
};

// Whether the proposal's FieldsInSetCanMerge compares two fields of one
// response name of which one is streamed: the pairs of each selection set,
// and of each mergedSet of two fields whose parent types are equal or not
// both object types. It only serves to tell which of graphql-js's stream
// conflicts the text doesn't have (streams-below-exclusive-fields), so it
// follows the text to any depth and not Validation.tla's MergeFuel: a pair
// it is already comparing, which fragments that spread themselves under a
// field come back to, adds nothing.
const streamsOverlapByText = (doc) => {
  const g = graphql17;
  const schema = incrementalSchema;
  const fragments = fragmentsOf(doc);
  const fieldsIn = (set, parent, visited, out) => {
    for (const s of set.selections) {
      if (s.kind === "Field") out.set(s, parent);
      else if (s.kind === "InlineFragment") fieldsIn(s.selectionSet, s.typeCondition ? schema.getType(s.typeCondition.name.value) : parent, visited, out);
      else if (!visited.has(s.name.value) && fragments.has(s.name.value)) {
        const fragment = fragments.get(s.name.value);
        fieldsIn(fragment.selectionSet, schema.getType(fragment.typeCondition.name.value), new Set([...visited, s.name.value]), out);
      }
    }
    return out;
  };
  const typeOf = (node, parent) => {
    const definition = parent && "getFields" in parent ? parent.getFields()[node.name.value] : undefined;
    return definition ? g.getNamedType(definition.type) : undefined;
  };
  const subfields = (node, parent, out) => (node.selectionSet ? fieldsIn(node.selectionSet, typeOf(node, parent), new Set(), out) : out);
  const ids = new Map();
  const idOf = (x) => ids.get(x) ?? ids.set(x, ids.size).get(x);
  const compared = new Set();
  const overlap = (fields) => {
    const list = [...fields];
    for (const [a, parentA] of list) {
      for (const [b, parentB] of list) {
        if (a === b || (a.alias ?? a.name).value !== (b.alias ?? b.name).value) continue;
        if (directiveOf(a, "stream") || directiveOf(b, "stream")) return true;
        const mayBothApply = parentA === parentB || !g.isObjectType(parentA) || !g.isObjectType(parentB);
        if (!mayBothApply) continue;
        const pair = [[idOf(a), idOf(parentA)], [idOf(b), idOf(parentB)]].map((x) => x.join(":")).sort().join(" ");
        if (compared.has(pair)) continue;
        compared.add(pair);
        if (overlap(subfields(b, parentB, subfields(a, parentA, new Map())))) return true;
      }
    }
    return false;
  };
  const typeInfo = new g.TypeInfo(schema);
  let found = false;
  g.visit(
    doc,
    g.visitWithTypeInfo(typeInfo, {
      SelectionSet(node) {
        found ||= overlap(fieldsIn(node, typeInfo.getParentType(), new Set(), new Map()));
      },
    }),
  );
  return found;
};

const DISCREPANCIES = [
  {
    id: "no-operation-type-existence",
    versions: ["16.15.0"],
    rule: "OperationTypeExistence",
    text: "graphql-js 16 has no rule for §5.2.1.1 Operation Type Existence (17 adds KnownOperationTypesRule), so an operation whose root type doesn't exist passes validation.",
    applies: (c) => c.missing.length === 0 && c.extra.every((s) => s === "mutation"),
  },
  {
    id: "subscription-skip-throws",
    versions: ["16.15.0"],
    rule: "SingleRootField",
    text: "graphql-js 16's SingleFieldSubscriptionsRule runs CollectFields with no variable values, so `@skip(if: $v)` or `@include(if: $v)` with a Non-Null variable at a subscription's root makes validate() throw.",
    applies: (c) => c.js.includes("!throws") && skipsAtSubscriptionRoot(c.doc),
  },
  {
    id: "subscription-skip-allowed",
    versions: ["16.15.0"],
    rule: "SingleRootField",
    text: "graphql-js 16 allows `@skip` and `@include` at a subscription's root, which §5.2.4.1 forbids (17 rejects them); with a literal `if` it counts the fields left after skipping.",
    applies: (c) => c.missing.length === 0 && skipsAtSubscriptionRoot(c.doc) && !c.js.includes("!throws"),
  },
  {
    id: "subscription-no-fields",
    versions: ["16.15.0"],
    rule: "SingleRootField",
    text: "graphql-js 16 only rejects more than one root field, so a subscription whose root collects no field passes, though §5.2.4.1 requires exactly one entry (17 rejects it).",
    applies: (c) =>
      c.missing.length === 0 &&
      c.extra.every((name) => subscriptions(c.doc).some((op) => (op.name?.value ?? "") === name && subscriptionRootKeys(c.doc, op).size === 0)),
  },
  {
    id: "unused-fragment-reachability",
    rule: "FragmentsMustBeUsed",
    text: "§5.5.1.4 only requires a fragment to be \"the target of at least one spread in the document\"; graphql-js reports every fragment no operation reaches, including one spread only by an unused fragment or by itself.",
    applies: (c) =>
      c.extra.length === 0 && c.missing.every((f) => spreadNames(c.doc).has(f) && !reachableFragments(c.doc).has(f)),
  },
  {
    id: "oneof-variable-default",
    rule: "AllVariableUsagesAreAllowed",
    text: "IsVariableUsageAllowed lets a nullable variable with a non-null default fill a OneOf field (IsNonNullPosition is true, then hasNonNullVariableDefaultValue); graphql-js requires a Non-Null variable type whatever the default.",
    applies: (c) => c.extra.length === 0 && c.missing.every((v) => oneOfDefaultedVariables(c.doc).has(v)),
  },
  {
    id: "required-argument-null",
    rule: "RequiredArguments",
    text: "§5.4.3 also forbids the null literal for a required argument; graphql-js reports that under ValuesOfCorrectTypeRule instead of ProvidedRequiredArgumentsRule. The document is invalid either way.",
    applies: (c) =>
      c.missing.length === 0 &&
      c.extra.every((s) => {
        const name = s.match(/\((\w+)\)$/)[1];
        return some(c.doc, (n) => n.kind === "Argument" && n.name.value === name && n.value.kind === "NullValue");
      }),
  },
  {
    id: "required-field-null",
    rule: "InputObjectRequiredFields",
    text: "§5.6.4 also forbids the null literal for a required input field; graphql-js reports it as a type mismatch, not a missing field. The document is invalid either way.",
    applies: (c) =>
      c.missing.length === 0 &&
      c.extra.every((s) => {
        const name = s.split(".")[1];
        return some(c.doc, (n) => n.kind === "ObjectField" && n.name.value === name && n.value.kind === "NullValue");
      }),
  },
  {
    id: "implementerless-interface-scope",
    rule: "FragmentSpreadIsPossible",
    text: "No object type implements Resource, so GetPossibleTypes(Resource) is empty and the formal rule rejects every spread in a Resource scope, even `... on Resource` or `... { }` inside Resource; graphql-js accepts a type spread into itself. (Both reject `...on Resource` in Node, which the spec's own example calls valid.)",
    applies: (c) => c.missing.length === 0 && c.extra.every((s) => s === "Resource>Resource"),
  },
  {
    id: "block-string-arguments",
    rule: "FieldSelectionMerging",
    text: "graphql-js compares arguments by their printed syntax, so `\"x\"` and `\"\"\"x\"\"\"` are different arguments, though they are the same value (it does treat `\"\\u0078\"` as `\"x\"`, and sorts object fields).",
    applies: (c) => c.extra.length === 0 && some(c.doc, (n) => n.kind === "StringValue" && n.block),
  },
  {
    id: "typename-response-shape",
    rule: "FieldSelectionMerging",
    text: "graphql-js only finds field definitions through getFields(), which has no __typename, so it never compares __typename's type (String!) in SameResponseShape: `a: __typename` merges with `a: score` (Int) on another object type.",
    applies: (c) => c.missing.length === 0 && typenameCollides(c.doc),
  },
  // Incremental delivery: where graphql-js 17.1.0 differs from the text of
  // graphql-spec's incremental-integration branch at 506e6b2101cc.
  {
    id: "root-spread-visited-before-defer",
    kind: "incremental",
    rule: "DeferAndStreamDirectivesAreUsedOnValidRootField",
    text: "On the integration branch a fragment spread at a mutation's or subscription's root \"must not provide the `@defer` directive\" before visitedFragments is looked at. graphql-js 17 looks at visitedFragments first, as graphql-spec#1110 at 045e193 has it, so a second spread of a fragment may provide @defer.",
    applies: (c) => c.missing.length === 0 && deferredRootSpreads(c.doc, c.extra, (x) => x.visited),
  },
  {
    id: "root-spread-undefined-fragment",
    kind: "incremental",
    rule: "DeferAndStreamDirectivesAreUsedOnValidRootField",
    text: "\"{selection} must not provide the `@defer` directive\" also comes before \"If no such {fragment} exists\". graphql-js 17 only looks for @defer on a spread whose fragment is defined. §5.5.2.1 rejects the document either way.",
    applies: (c) => c.missing.length === 0 && deferredRootSpreads(c.doc, c.extra, (x) => !x.defined),
  },
  {
    id: "subscription-if-other-literal",
    kind: "incremental",
    rule: "DeferAndStreamDirectivesAreUsedInValidOperations",
    text: "The reference reads the `if` of a @defer or @stream in a subscription as one that \"must not be the boolean value {true}\" (the formal text says {false}, against its own explanatory text), so null or any other literal passes this rule and fails §5.6.1. graphql-js 17 takes only `false` or a variable.",
    applies: (c) =>
      c.extra.length === 0 &&
      !some(c.doc, isIncludeWithoutIf) &&
      c.missing.every((name) => some(c.doc, (n) => n.name?.value === name && hasOtherLiteralIf(n))),
  },
  {
    id: "subscription-include-without-if",
    kind: "incremental",
    rule: "DeferAndStreamDirectivesAreUsedInValidOperations",
    text: "A selection is passed over when it provides @include \"and the `if` argument on that directive is not the boolean value {true}\", which an `if` that isn't there is not. graphql-js 17 passes over a selection whose @skip has no `if`, but not one whose @include has none. §5.4.3 rejects the document either way.",
    applies: (c) => c.extra.length === 0 && some(c.doc, isIncludeWithoutIf) && !some(c.doc, hasOtherLiteralIf),
  },
  {
    id: "label-not-a-string",
    kind: "incremental",
    rule: "DeferAndStreamDirectiveLabelsAreUnique",
    text: "\"{label} must not be a variable\": a label that is an Int, an enum value or a list is no variable, and is a value like any other in {labelValues}. graphql-js 17 reports every label that isn't a String literal as not static, and doesn't compare it. §5.6.1 rejects the document either way.",
    applies: (c) =>
      c.extra.every((s) => s === "unique" && otherLabelTwice(c.doc)) &&
      c.missing.every((s) => some(c.doc, (n) => isDeferOrStream(n) && `@${n.name.value}(label:)` === s && isOtherLabel(argumentOf(n, "label")))) &&
      some(c.doc, (n) => isDeferOrStream(n) && isOtherLabel(argumentOf(n, "label"))),
  },
  {
    id: "label-variable-twice",
    kind: "incremental",
    rule: "DeferAndStreamDirectiveLabelsAreUnique",
    text: "A variable label breaks \"{label} must not be a variable\" and is then added to {labelValues}, so a second `label: $l` also breaks \"{label} must not be present in {labelValues}\". graphql-js 17 stops at the first. The document is invalid either way.",
    applies: (c) =>
      c.missing.length === 0 &&
      c.extra.length === 1 &&
      c.extra[0] === "unique" &&
      labelVariables(c.doc).some((name, i, names) => names.indexOf(name) !== i),
  },
  {
    id: "stream-not-on-a-field",
    kind: "incremental",
    rule: "StreamDirectivesAreUsedOnListFields",
    text: "A @stream on a fragment has no \"unwrapped nullable type of {adjacent}\"; §5.7.2 rejects it. graphql-js 17 checks the field definition in scope where the directive is written, so it reports the field around such a fragment when that field isn't a list.",
    applies: (c) => c.extra.length === 0 && c.missing.every((s) => streamsOffFields(c.doc).has(s)),
  },
  {
    id: "streams-below-exclusive-fields",
    kind: "incremental",
    rule: "FieldSelectionMerging",
    text: "HasNoOverlappingStreams is asked of each pair FieldsInSetCanMerge compares, and FieldsInSetCanMerge(mergedSet) is only asked \"If the parent types of {fieldA} and {fieldB} are equal or if either is not an Object Type\". So the selection sets of fields on two object types are never compared for streams. graphql-js 17 compares them, as it compares the fields themselves (which the text does too).",
    applies: (c) =>
      c.extra.length === 0 &&
      c.messages.length > 0 &&
      c.messages.every((m) => /subfields/.test(m) && /overlapping stream directives/.test(m) && !/differing arguments|are different fields|conflicting types/.test(m)) &&
      !streamsOverlapByText(c.doc),
  },
];

// Where graphql-js 17's experimental fragment arguments differ from the
// proposal's text as Validation.tla reads it: the rows about validation of
// docs/fragment-arguments.md, "Where graphql-js 17.1.0 differs". `c.doc` is
// graphql-js 17's tree, where a spread's arguments are FragmentArgument
// nodes and a fragment definition has variableDefinitions.
const spreadArguments = (doc) => {
  const out = [];
  walk(doc, (n) => {
    if (n.kind === "FragmentSpread") out.push(...(n.arguments ?? []).map((a) => ({ spread: n.name.value, argument: a })));
  });
  return out;
};
const fragmentVariables = (doc) =>
  doc.definitions.filter((d) => d.kind === "FragmentDefinition").flatMap((d) => (d.variableDefinitions ?? []).map((v) => ({ fragment: d, definition: v })));
const twice = (names) => new Set(names.filter((n, i) => names.indexOf(n) !== i));
// The directives on fragments' variable definitions, by name, and whether
// the proposal's schema declares one for VARIABLE_DEFINITION.
const onFragmentVariables = (doc) => fragmentVariables(doc).flatMap(({ definition }) => (definition.directives ?? []).map((d) => d.name.value));
const atVariableDefinition = (name) => Boolean(proposalSchema.getDirective(name)?.locations.includes("VARIABLE_DEFINITION"));
const usesVariable = (node, name) => some(node, (n) => n.kind === "Variable" && n.name.value === name);
const PROPOSAL_DISCREPANCIES = [
  {
    id: "spread-argument-uniqueness",
    rule: "ArgumentUniqueness",
    text: "The proposal's §5.4.2 covers a named fragment spread's arguments (\"Fields, named fragment spreads and directives treat arguments as a mapping of argument name to value\"); graphql-js's UniqueArgumentNamesRule doesn't look at a spread's, so `...F(x: 1, x: 2)` passes.",
    applies: (c) => {
      const duplicated = new Set();
      walk(c.doc, (n) => {
        if (n.kind === "FragmentSpread") for (const name of twice((n.arguments ?? []).map((a) => a.name.value))) duplicated.add(name);
      });
      return c.missing.length === 0 && c.extra.every((name) => duplicated.has(name));
    },
  },
  {
    id: "fragment-variable-uniqueness",
    rule: "VariableUniqueness",
    text: "§5.8.1 with the proposal covers a fragment's variables; graphql-js's UniqueVariableNamesRule only looks at an operation's, so `fragment F($x: Int, $x: Int) on T` passes.",
    applies: (c) => {
      const duplicated = new Set(
        c.doc.definitions.filter((d) => d.kind === "FragmentDefinition").flatMap((d) => [...twice((d.variableDefinitions ?? []).map((v) => v.variable.name.value))]),
      );
      return c.missing.length === 0 && c.extra.every((name) => duplicated.has(name));
    },
  },
  {
    id: "fragment-variable-used-on-definition",
    rule: "AllVariablesUsed",
    text: "The proposal says \"Fragment variables must also be used within their definitions\", by way of the usages in the fragment's selection set; graphql-js counts a use in a directive on the fragment definition itself, so `fragment F($x: Boolean) on T @d(if: $x) { f }` passes.",
    applies: (c) =>
      c.missing.length === 0 &&
      c.extra.every((subject) =>
        fragmentVariables(c.doc).some(
          ({ fragment, definition }) =>
            subject === `fragment ${fragment.name.value}$${definition.variable.name.value}` &&
            (fragment.directives ?? []).some((d) => usesVariable(d, definition.variable.name.value)) &&
            !usesVariable(fragment.selectionSet, definition.variable.name.value),
        ),
      ),
  },
  {
    id: "spread-argument-location-default",
    rule: "AllVariableUsagesAreAllowed",
    text: "The proposal's §5.8.5: \"When variableUsage is located in an Argument provided to a named fragment spread, the expected type and default value of that Argument are those of the fragment variable of the same name\", so a nullable variable may be given to a Non-Null fragment variable that has a default, as to a field's argument with one; graphql-js doesn't count the fragment variable's default as the location's.",
    // Each variable graphql-js reports is a nullable one, without a default
    // of its own, given directly to a Non-Null fragment variable that has a
    // default: the one usage only the location's default allows.
    applies: (c) => {
      const defaulted = new Set(
        fragmentVariables(c.doc)
          .filter(({ definition }) => definition.defaultValue && definition.defaultValue.kind !== "NullValue" && definition.type.kind === "NonNullType")
          .map(({ fragment, definition }) => `${fragment.name.value}(${definition.variable.name.value})`),
      );
      const nullable = (v) => v.type.kind !== "NonNullType" && (!v.defaultValue || v.defaultValue.kind === "NullValue");
      const given = new Set();
      for (const d of c.doc.definitions) {
        // The variables in scope where this definition's spreads are
        // written: its own, and for a fragment the operations' too.
        // For a fragment that doesn't define the name, the variable is
        // whichever operation's reaches it: nullable in every one that
        // defines it, or this doesn't explain the report.
        const own = d.variableDefinitions ?? [];
        const outer = d.kind === "FragmentDefinition" ? c.doc.definitions.filter((o) => o.kind === "OperationDefinition").flatMap((o) => o.variableDefinitions ?? []) : [];
        const definitionsOf = (name) => {
          const mine = own.filter((v) => v.variable.name.value === name);
          return mine.length ? mine : outer.filter((v) => v.variable.name.value === name);
        };
        walk(d, (n) => {
          if (n.kind !== "FragmentSpread") return;
          for (const a of n.arguments ?? []) {
            if (a.value.kind !== "Variable" || !defaulted.has(`${n.name.value}(${a.name.value})`)) continue;
            const definitions = definitionsOf(a.value.name.value);
            if (definitions.length > 0 && definitions.every(nullable)) given.add(a.value.name.value);
          }
        });
      }
      return c.extra.length === 0 && c.missing.length > 0 && c.missing.every((name) => given.has(name));
    },
  },
  {
    id: "fragment-variable-directive-location",
    rule: "DirectivesAreInValidLocations",
    text: "The proposal adds no directive location, so a directive on a fragment's variable definition is at VARIABLE_DEFINITION; graphql-js has a location of its own, FRAGMENT_VARIABLE_DEFINITION, which no directive declared for VARIABLE_DEFINITION is allowed at, so it rejects one the proposal allows there.",
    // The verdicts differ: the reference reports nothing, and each
    // directive graphql-js reports is on a fragment's variable definition
    // and declared for VARIABLE_DEFINITION.
    applies: (c) =>
      c.extra.length === 0 &&
      c.missing.length > 0 &&
      c.missing.every((s) => onFragmentVariables(c.doc).some((name) => s === `${name}@FRAGMENT_VARIABLE_DEFINITION` && atVariableDefinition(name))),
  },
  {
    id: "fragment-variable-directive-location-name",
    rule: "DirectivesAreInValidLocations",
    text: "A directive that is allowed at neither location is rejected by both, under the location's two names: VARIABLE_DEFINITION and graphql-js's FRAGMENT_VARIABLE_DEFINITION. The document is invalid either way.",
    // Each directive is on a fragment's variable definition, isn't
    // declared for VARIABLE_DEFINITION, and is reported by both.
    applies: (c) =>
      c.extra.length > 0 &&
      c.extra.length === c.missing.length &&
      c.extra.every((s) =>
        onFragmentVariables(c.doc).some(
          (name) => s === `${name}@VARIABLE_DEFINITION` && !atVariableDefinition(name) && c.missing.includes(`${name}@FRAGMENT_VARIABLE_DEFINITION`),
        ),
      ),
  },
  {
    id: "duplicate-spread-argument-merging",
    rule: "FieldSelectionMerging",
    text: "Where a spread gives an argument twice (which §5.4.2 forbids, and graphql-js allows), graphql-js compares two spreads by the last value of each name, so `...F(x: 1, x: 2)` and `...F(x: 3, x: 2)` have the same arguments for it; the reference compares the arguments as written.",
    // Two spreads of one fragment, one of which gives an argument twice,
    // that are written differently and have the same last value for each
    // name.
    applies: (c) => {
      const spreads = [];
      walk(c.doc, (n) => {
        if (n.kind === "FragmentSpread") spreads.push(n);
      });
      const written = (n) => (n.arguments ?? []).map((a) => `${a.name.value}: ${graphql17.print(a.value)}`).join(", ");
      const last = (n) => JSON.stringify([...new Map((n.arguments ?? []).map((a) => [a.name.value, graphql17.print(a.value)]))].sort());
      const duplicates = (n) => twice((n.arguments ?? []).map((a) => a.name.value)).size > 0;
      const pair = spreads.some((a) => spreads.some((b) => a !== b && a.name.value === b.name.value && duplicates(a) && written(a) !== written(b) && last(a) === last(b)));
      return pair && c.missing.length === 0 && c.extra.every((s) => s === "conflict");
    },
  },
  {
    id: "required-spread-argument-null",
    rule: "RequiredArguments",
    text: "§5.4.3 also forbids the null literal for a required argument, a spread's too; graphql-js reports that under ValuesOfCorrectTypeRule instead of ProvidedRequiredArgumentsRule. The document is invalid either way.",
    applies: (c) =>
      c.missing.length === 0 &&
      c.extra.every((s) => {
        const m = s.match(/^\.\.\.(\w+)\((\w+)\)$/);
        return m && spreadArguments(c.doc).some(({ spread, argument }) => spread === m[1] && argument.name.value === m[2] && argument.value.kind === "NullValue");
      }),
  },
];

const oneOfDefaultedVariables = (doc) => {
  const out = new Set();
  for (const d of doc.definitions) {
    for (const v of d.variableDefinitions ?? []) {
      if (v.type.kind === "NonNullType" || !v.defaultValue || v.defaultValue.kind === "NullValue") continue;
      if (some(d, (n) => n.kind === "ObjectField" && n.value.kind === "Variable" && n.value.name.value === v.variable.name.value && oneOfField(doc, n))) {
        out.add(v.variable.name.value);
      }
    }
  }
  return out;
};

const oneOfField = (doc, objectField) => {
  // Every Pick literal in the generated documents is a `pick:` argument.
  let found = false;
  walk(doc, (n) => {
    if (n.kind === "Argument" && n.name.value === "pick" && n.value.kind === "ObjectValue" && n.value.fields.includes(objectField)) found = true;
  });
  return found;
};

// A discrepancy with a `kind` explains only cases of that kind; one without
// explains a case of any kind.
const explain = (c) =>
  DISCREPANCIES.find(
    (d) =>
      d.rule === c.rule &&
      (d.kind === undefined || d.kind === c.kind) &&
      (!d.versions || d.versions.includes(c.version)) &&
      d.applies(c),
  );

// ---------------------------------------------------------------------------
// Running tla-ts

const run = (args, cwd) => runChecker(args, { cwd });

const pool = async (items, lanes, worker) => {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(lanes, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
};

// One shard: its documents, its cases and its controls. Prints, for each
// case and control the reference disagrees with, the reference's violations.
const SEPTEMBER_2026 = { name: "september2026", ref: "Check(c.rule, Schema, Docs[c.doc])", also: "" };

const shardModule = (name, schemaTla, docs, cases, controls, kind) => `---- MODULE ${name} ----
EXTENDS Validation

Schema == ${schemaTla}

Docs == ${seq(docs.map((d) => d.tla))}

\\* [doc, rule, js16, js17]: the violations graphql-js 16 and 17 reported.
Cases == ${seq(cases.map((c) => `[doc |-> ${c.doc}, rule |-> ${str(c.rule)}, js16 |-> ${setOf(c.js16)}, js17 |-> ${setOf(c.js17)}]`))}

\\* [doc, rule, expected, unswitched]: violations that are wrong for the
\\* document, or (unswitched) for the document without any proposal.
Controls == ${seq(controls.map((c) => `[doc |-> ${c.doc}, rule |-> ${str(c.rule)}, expected |-> ${setOf(c.expected)}, unswitched |-> ${bool(Boolean(c.unswitched))}]`))}

Ref(c) == ${kind.ref}
RefOf(c) == IF c.unswitched THEN CheckWith(c.rule, Schema, Docs[c.doc], {}) ELSE Ref(c)

Invalid == {i \\in DOMAIN Cases : Ref(Cases[i]) # Cases[i].js16 \\/ Ref(Cases[i]) # Cases[i].js17}
Accepted == {i \\in DOMAIN Controls : RefOf(Controls[i]) = Controls[i].expected}

ASSUME \\A i \\in Invalid : PrintT(<<"ref", i, Ref(Cases[i])>>)
ASSUME PrintT(<<"accepted controls", Accepted>>)
${kind.also}ASSUME PrintT(<<"done", Len(Cases)>>)
====
`;

const runShards = async (validationSource, schemaTla, docs, cases, controls, shards, kind = SEPTEMBER_2026) => {
  const dir = mkdtempSync(join(tmpdir(), "validation-"));
  try {
    writeFileSync(join(dir, "Validation.tla"), validationSource);
    // Shard by document, so each module holds only its documents.
    const byDoc = new Map();
    cases.forEach((c, i) => byDoc.set(c.doc, [...(byDoc.get(c.doc) ?? []), i]));
    const controlsByDoc = new Map();
    controls.forEach((c, i) => controlsByDoc.set(c.doc, [...(controlsByDoc.get(c.doc) ?? []), i]));
    const docIds = [...byDoc.keys()];
    const chunks = Array.from({ length: shards }, (_, k) => docIds.filter((_, i) => i % shards === k)).filter((c) => c.length);
    const results = await pool(chunks, shards, async (chunk, k) => {
      const local = new Map(chunk.map((d, i) => [d, i + 1]));
      const caseIndices = chunk.flatMap((d) => byDoc.get(d));
      const controlIndices = chunk.flatMap((d) => controlsByDoc.get(d) ?? []);
      const name = `Shard${k}`;
      writeFileSync(
        join(dir, `${name}.tla`),
        shardModule(
          name,
          schemaTla,
          chunk.map((d) => docs[d]),
          caseIndices.map((i) => ({ ...cases[i], doc: local.get(cases[i].doc) })),
          controlIndices.map((i) => ({ ...controls[i], doc: local.get(controls[i].doc) })),
          kind,
        ),
      );
      writeFileSync(join(dir, `${name}.cfg`), "INIT Init\nNEXT Next\n");
      const { output } = await run(["-workers", "1", "-config", `${name}.cfg`, `${name}.tla`], dir);
      const done = /<<\s*"done",\s*(\d+)\s*>>/.test(output);
      const refs = new Map();
      for (const m of output.matchAll(/<<\s*"ref",\s*(\d+),\s*\{([^}]*)\}\s*>>/g)) {
        refs.set(caseIndices[Number(m[1]) - 1], [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((s) => JSON.parse(`"${s[1]}"`)).sort());
      }
      const accepted = (output.match(/<<\s*"accepted controls",\s*\{([^}]*)\}\s*>>/)?.[1] ?? "")
        .split(",").map((s) => Number(s.trim())).filter(Boolean).map((i) => controlIndices[i - 1]);
      const error = done ? undefined : output.split("\n").filter((l) => /Error|error/.test(l)).slice(0, 8).join("\n") || output.slice(-2000);
      // What the kind's own ASSUME printed (`also`), when it has one.
      const also = output.match(/<<\s*"also",\s*(TRUE|FALSE)\s*>>/)?.[1];
      return { refs, accepted, error, also };
    });
    const refs = new Map();
    const accepted = [];
    const errors = [];
    for (const r of results) {
      for (const [k, v] of r.refs) refs.set(k, v);
      accepted.push(...r.accepted);
      if (r.error) errors.push(r.error);
    }
    return { refs, accepted, errors, also: results.every((r) => (kind.also ? r.also === "TRUE" : r.also !== "FALSE")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// A mutant's run: its cases in MUTANT_BATCHES batches of documents, one after
// another, until one has an unexplained disagreement. Whether a case's
// disagreement is explained depends on that case alone, so one found in a
// batch is one the whole run would find, and the mutant is caught. That a
// documented discrepancy is no longer witnessed can only be said of all the
// cases together, so that is asked after the last batch.
const MUTANT_BATCHES = 8;
const runMutant = async (source, schemaTla, docs, cases, analyseCases) => {
  const refs = new Map();
  for (let batch = 0; batch < MUTANT_BATCHES; batch++) {
    const indices = cases.map((_, i) => i).filter((i) => cases[i].doc % MUTANT_BATCHES === batch);
    if (indices.length === 0) continue;
    const result = await runShards(source, schemaTla, docs, indices.map((i) => cases[i]), [], 1);
    if (result.errors.length > 0) return { ok: false, detail: `tla-ts failed: ${result.errors[0].split("\n")[0]}` };
    for (const [i, ref] of result.refs) refs.set(indices[i], ref);
    const { unexplained } = analyseCases(cases, refs);
    if (unexplained.length > 0) {
      return { ok: true, detail: `${unexplained.length} unexplained disagreements in batch ${batch + 1} of ${MUTANT_BATCHES}` };
    }
  }
  const { missing } = analyseCases(cases, refs);
  return missing.length > 0
    ? { ok: true, detail: `${missing.length} discrepancies no longer witnessed` }
    : { ok: false, detail: "the differential still passes" };
};

// Compares one run's disagreements with the documented discrepancies.
const analyse = (docs, cases, refs, rules, kind = SEPTEMBER_2026, versions = VERSIONS) => {
  const unexplained = [];
  const witnessed = new Map();
  for (const [i, ref] of refs) {
    const c = cases[i];
    for (const graphql of versions) {
      const js = graphql.version === "16.15.0" ? c.js16 : c.js17;
      if (JSON.stringify(js) === JSON.stringify(ref)) continue;
      const d = {
        kind: kind.name,
        rule: c.rule,
        version: graphql.version,
        js,
        ref,
        extra: ref.filter((s) => !js.includes(s)),
        missing: js.filter((s) => !ref.includes(s)),
        messages: c.messages ?? [],
        doc: docs[c.doc].ast,
        text: docs[c.doc].text,
      };
      const discrepancy = explain(d);
      if (discrepancy) {
        const list = witnessed.get(discrepancy.id) ?? [];
        list.push(d);
        witnessed.set(discrepancy.id, list);
      } else unexplained.push(d);
    }
  }
  // The discrepancies of this kind that no case witnessed.
  const missing = DISCREPANCIES.filter(
    (d) => (d.kind ?? SEPTEMBER_2026.name) === kind.name && rules.has(d.rule) && !witnessed.has(d.id),
  );
  return { unexplained, witnessed, missing };
};

// ---------------------------------------------------------------------------
// Mutants: realistic bugs in the reference, each of which the differential
// must catch. specs/validation.mutants.mjs holds the bugs the spec's examples
// also catch (npm run check:specs checks those); these need the schema
// here. `rules` limits each run to the cases of the rules it touches.

const { default: SHARED_MUTANTS } = await import(new URL("../specs/validation.mutants.mjs", import.meta.url));
// The bugs in the reference's reading of the fragment arguments proposal,
// which the proposal's batch must catch.
const { default: PROPOSAL_MUTANTS } = await import(new URL("../specs/validation-fragment-arguments.mutants.mjs", import.meta.url));
const MUTANTS_LIST = [
  ...SHARED_MUTANTS,
  {
    name: "enums are not leaf types",
    find: 'IsLeaf(S, name) == Kind(S, name) \\in {"scalar", "enum"}',
    replace: 'IsLeaf(S, name) == Kind(S, name) \\in {"scalar"}',
    rules: ["LeafFieldSelections"],
  },
  {
    name: "a list entry's expected type is the list type",
    find: "LET item == IF type # NoType /\\ IsList(Nullable(type)) THEN OfType(Nullable(type)) ELSE NoType",
    replace: "LET item == type",
    rules: ["AllVariableUsagesAreAllowed"],
  },
  {
    name: "a subscription's directives are checked as a query's",
    find: 'subscription |-> "SUBSCRIPTION"]',
    replace: 'subscription |-> "QUERY"]',
    rules: ["DirectivesAreInValidLocations"],
  },
  {
    name: "an input field with a default is required",
    find: "/\\ IsNonNull(defs[g].type)\n                     /\\ ~defs[g].hasDefault",
    replace: "/\\ IsNonNull(defs[g].type)",
    rules: ["InputObjectRequiredFields"],
  },
  {
    name: "repeatable directives must be unique too",
    find: "/\\ ~S.directives[l.directives[j].name].repeatable",
    replace: "/\\ TRUE",
    rules: ["DirectivesAreUniquePerLocation"],
  },
];

// ---------------------------------------------------------------------------

const started = Date.now();
const families = {
  cycles: cycles(),
  spreads: spreads(),
  merging: merging(),
  variables: variables(),
  values: values(),
  leaves: leaves(),
  operations: operations(),
  directives: directives(),
  names: names(),
  executable: executable(),
  random: randomDocuments(RANDOM_DOCUMENTS, SEED),
};

const docs = [];
const seen = new Set();
const familyCounts = {};
let unparsable = 0;
for (const [family, texts] of Object.entries(families)) {
  let count = 0;
  for (const text of texts) {
    let parsed;
    try {
      parsed = Object.fromEntries(VERSIONS.map((g) => [g.version, g.parse(text, { noLocation: true })]));
    } catch {
      unparsable++;
      continue;
    }
    const key = graphql16.print(parsed["16.15.0"]);
    if (seen.has(key)) continue;
    seen.add(key);
    docs.push({ family, text: key, ast: parsed["16.15.0"], parsed, tla: documentToTla(parsed["16.15.0"]) });
    count++;
  }
  familyCounts[family] = count;
}

const cases = [];
for (const [d, doc] of docs.entries()) {
  for (const rule of RULES) {
    const r16 = jsSubjects(graphql16, rule, doc.parsed["16.15.0"]);
    const r17 = jsSubjects(graphql17, rule, doc.parsed["17.1.0"]);
    cases.push({ doc: d + 1, rule: rule.id, js16: r16.subjects, js17: r17.subjects });
  }
}
const docsByIndex = [undefined, ...docs];

// Negative controls: for each rule, a case whose violations are dropped, and
// a case given the violations graphql-js reported for another document.
const negativeControls = (rules, cases) => {
  const controls = [];
  for (const rule of rules) {
    const forRule = cases.filter((c) => c.rule === rule.id && JSON.stringify(c.js16) === JSON.stringify(c.js17));
    const flagged = forRule.filter((c) => c.js16.length > 0 && !c.js16.some((s) => s.startsWith("!") || s.startsWith("?")));
    const clean = forRule.filter((c) => c.js16.length === 0);
    if (flagged.length > 0) {
      const a = flagged[Math.floor(flagged.length / 3)];
      controls.push({ name: `${rule.id}: drops every violation`, doc: a.doc, rule: rule.id, expected: [] });
      const other = flagged.find((c) => JSON.stringify(c.js16) !== JSON.stringify(a.js16));
      if (other) controls.push({ name: `${rule.id}: another document's violations`, doc: a.doc, rule: rule.id, expected: other.js16 });
      if (clean.length > 0) {
        controls.push({ name: `${rule.id}: violations on a valid document`, doc: clean[Math.floor(clean.length / 2)].doc, rule: rule.id, expected: a.js16 });
      }
    }
  }
  return controls;
};
const controls = negativeControls(RULES, cases);

const shards = lanes((cpus) => Math.min(8, cpus - 1));
const validationSource = readFileSync(join(root, "specs/Validation.tla"), "utf8");
const schemaTla = schemaToTla(graphql16, schemas.get("16.15.0"));
const allRules = new Set(RULES.map((r) => r.id));

console.log(`  ${docs.length} documents (${Object.entries(familyCounts).map(([f, n]) => `${f} ${n}`).join(", ")}), ${unparsable} unparsable skipped`);
console.log(`  ${cases.length} cases (${RULES.length} rules × ${docs.length} documents) on graphql-js ${VERSIONS.map((g) => g.version).join(" and ")}, ${controls.length} negative controls`);

// How often each rule fires, so a rule that never fires stands out.
const firing = RULES.map((r) => {
  const n = cases.filter((c) => c.rule === r.id && (c.js16.length > 0 || c.js17.length > 0)).length;
  return `${r.id} ${n}`;
});
console.log(`  documents graphql-js rejects, per rule: ${firing.join(", ")}`);

const baseline = await runShards(validationSource, schemaTla, docsByIndex, cases, controls, shards);
let failed = false;
if (baseline.errors.length > 0) {
  console.log(`✗ tla-ts failed:\n${baseline.errors.join("\n")}`);
  process.exit(1);
}

const { unexplained, witnessed, missing } = analyse(docsByIndex, cases, baseline.refs, allRules);
const disagreements = [...witnessed.values()].reduce((n, l) => n + l.length, 0) + unexplained.length;
const smallest = (list) => list.reduce((a, b) => (b.text.length < a.text.length ? b : a));

for (const d of DISCREPANCIES.filter((d) => witnessed.has(d.id))) {
  const list = witnessed.get(d.id);
  const example = smallest(list);
  const versions = [...new Set(list.map((c) => c.version))].join(", ");
  console.log(`! ${d.rule} on graphql-js ${versions} (${list.length} cases): ${d.text}`);
  console.log(`    e.g. ${example.text.replace(/\s+/g, " ")}`);
  console.log(`    reference ${JSON.stringify(example.ref)}, graphql-js ${example.version} ${JSON.stringify(example.js)}`);
}
const byRule = new Map();
for (const u of unexplained) byRule.set(`${u.rule} ${u.version}`, [...(byRule.get(`${u.rule} ${u.version}`) ?? []), u]);
for (const [key, list] of byRule) {
  const shown = VERBOSE ? list : [smallest(list)];
  console.log(`✗ ${key}: ${list.length} unexplained disagreements`);
  for (const u of shown) {
    console.log(`    ${u.text.replace(/\s+/g, " ")}`);
    console.log(`    reference ${JSON.stringify(u.ref)}, graphql-js ${JSON.stringify(u.js)}`);
  }
  failed = true;
}
for (const d of missing) {
  console.log(`✗ documented discrepancy no longer witnessed: ${d.id}`);
  failed = true;
}
// A control built on a case the reference disagrees with proves nothing.
const caseIndex = new Map(cases.map((c, i) => [`${c.doc} ${c.rule}`, i]));
const realControls = controls.filter((c) => !baseline.refs.has(caseIndex.get(`${c.doc} ${c.rule}`)));
const acceptedControls = baseline.accepted.filter((i) => realControls.includes(controls[i]));
for (const i of acceptedControls) {
  console.log(`✗ the reference accepts a negative control: ${controls[i].name}`);
  failed = true;
}
if (!failed) {
  console.log(`✓ every case agrees with the reference, or is one of ${witnessed.size} documented discrepancies (${disagreements} disagreements)`);
  console.log(`✓ every negative control is rejected (${realControls.length} controls over ${new Set(realControls.map((c) => c.rule)).size} rules)`);
}

// ---------------------------------------------------------------------------
// Incremental delivery (@defer and @stream), on graphql-js 17 alone

const INCREMENTAL = {
  name: "incremental",
  ref: "CheckWith(c.rule, Schema, Docs[c.doc], {IncrementalDelivery})",
  // graphql-js 17's own definitions of the two, as the reference's data.
  also: `ASSUME PrintT(<<"also", (${schemaToTla(graphql17, incrementalSchema)}).directives["defer"] = DeferDirective
  /\\ (${schemaToTla(graphql17, incrementalSchema)}).directives["stream"] = StreamDirective>>)\n`,
};
const INCREMENTAL_VERSIONS = [graphql17];
const incrementalFamilies = {
  roots: incrementalRoots(),
  operations: incrementalOperations(),
  labels: incrementalLabels(),
  lists: incrementalLists(),
  overlaps: incrementalOverlaps(),
  placement: incrementalPlacement(),
  random: incrementalRandom(Math.round(RANDOM_DOCUMENTS / 3), SEED + 3000),
};
const incrementalDocs = [undefined];
const incrementalCounts = {};
let incrementalUnparsable = 0;
{
  const seenHere = new Set();
  for (const [family, texts] of Object.entries(incrementalFamilies)) {
    let count = 0;
    for (const text of texts) {
      let ast;
      try {
        ast = graphql17.parse(text, { noLocation: true });
      } catch {
        incrementalUnparsable++;
        continue;
      }
      const key = graphql17.print(ast);
      if (seenHere.has(key)) continue;
      seenHere.add(key);
      incrementalDocs.push({ family, text: key, ast, tla: documentToTla(ast) });
      count++;
    }
    incrementalCounts[family] = count;
  }
}
const incrementalCases = [];
for (let d = 1; d < incrementalDocs.length; d++) {
  for (const rule of INCREMENTAL_RULES) {
    const { subjects, messages } = jsSubjects(graphql17, rule, incrementalDocs[d].ast, incrementalSchema);
    incrementalCases.push({ doc: d, rule: rule.id, js16: subjects, js17: subjects, messages });
  }
}
// The controls above, and the switch: documents of the overlaps family
// whose fields graphql-js 17 can't merge, and can once their @stream
// directives are taken out, given to the reference without the proposal,
// where September 2026 has no such conflict.
const incrementalControls = negativeControls(INCREMENTAL_RULES, incrementalCases);
const mergingRule = INCREMENTAL_RULES.find((r) => r.id === "FieldSelectionMerging");
const withoutStreams = (ast) => graphql17.visit(ast, { Directive: (node) => (node.name.value === "stream" ? null : undefined) });
const streamsOnly = incrementalCases.filter(
  (c) =>
    c.rule === mergingRule.id &&
    incrementalDocs[c.doc].family === "overlaps" &&
    c.js17.length > 0 &&
    jsSubjects(graphql17, mergingRule, withoutStreams(incrementalDocs[c.doc].ast), incrementalSchema).subjects.length === 0,
);
for (const c of [streamsOnly[0], streamsOnly[Math.floor(streamsOnly.length / 2)], streamsOnly.at(-1)].filter(Boolean)) {
  incrementalControls.push({ name: "FieldSelectionMerging: overlapping streams without the proposal", doc: c.doc, rule: c.rule, expected: c.js17, unswitched: true });
}
// The schema is graphql-js's without its two directives; the reference adds
// its own.
const incrementalSchemaTla = `WithIncrementalDelivery(${schemaToTla(graphql17, incrementalBase)})`;
const incrementalRules = new Set(INCREMENTAL_RULES.map((r) => r.id));

console.log("\nIncremental delivery (@defer and @stream, a proposal)");
console.log(`  ${incrementalDocs.length - 1} documents (${Object.entries(incrementalCounts).map(([f, n]) => `${f} ${n}`).join(", ")}), ${incrementalUnparsable} unparsable skipped`);
console.log(`  ${incrementalCases.length} cases (${INCREMENTAL_RULES.length} rules × ${incrementalDocs.length - 1} documents) on graphql-js ${graphql17.version}, ${incrementalControls.length} negative controls`);
console.log(`  documents graphql-js rejects, per rule: ${INCREMENTAL_RULES.map((r) => `${r.id} ${incrementalCases.filter((c) => c.rule === r.id && c.js17.length > 0).length}`).join(", ")}`);

const incrementalBaseline = await runShards(validationSource, incrementalSchemaTla, incrementalDocs, incrementalCases, incrementalControls, shards, INCREMENTAL);
if (incrementalBaseline.errors.length > 0) {
  console.log(`✗ tla-ts failed:\n${incrementalBaseline.errors.join("\n")}`);
  process.exit(1);
}
{
  const outcome = analyse(incrementalDocs, incrementalCases, incrementalBaseline.refs, incrementalRules, INCREMENTAL, INCREMENTAL_VERSIONS);
  const count = [...outcome.witnessed.values()].reduce((n, l) => n + l.length, 0) + outcome.unexplained.length;
  let failedHere = false;
  for (const d of DISCREPANCIES.filter((d) => outcome.witnessed.has(d.id))) {
    const list = outcome.witnessed.get(d.id);
    const example = smallest(list);
    console.log(`! ${d.rule} on graphql-js ${graphql17.version} (${list.length} cases): ${d.text}`);
    console.log(`    e.g. ${example.text.replace(/\s+/g, " ")}`);
    console.log(`    reference ${JSON.stringify(example.ref)}, graphql-js ${example.version} ${JSON.stringify(example.js)}`);
  }
  const byRuleHere = new Map();
  for (const u of outcome.unexplained) byRuleHere.set(u.rule, [...(byRuleHere.get(u.rule) ?? []), u]);
  for (const [rule, list] of byRuleHere) {
    console.log(`✗ ${rule} ${graphql17.version}: ${list.length} unexplained disagreements`);
    for (const u of VERBOSE ? list : [smallest(list)]) {
      console.log(`    ${u.text.replace(/\s+/g, " ")}`);
      console.log(`    reference ${JSON.stringify(u.ref)}, graphql-js ${JSON.stringify(u.js)}`);
    }
    failedHere = true;
  }
  for (const d of outcome.missing) {
    console.log(`✗ documented discrepancy no longer witnessed: ${d.id}`);
    failedHere = true;
  }
  const indexHere = new Map(incrementalCases.map((c, i) => [`${c.doc} ${c.rule}`, i]));
  const real = incrementalControls.filter((c) => c.unswitched || !incrementalBaseline.refs.has(indexHere.get(`${c.doc} ${c.rule}`)));
  for (const i of incrementalBaseline.accepted.filter((i) => real.includes(incrementalControls[i]))) {
    console.log(`✗ the reference accepts a negative control: ${incrementalControls[i].name}`);
    console.log(`    ${incrementalDocs[incrementalControls[i].doc].text.replace(/\s+/g, " ")}`);
    failedHere = true;
  }
  if (!incrementalBaseline.also) {
    console.log("✗ the reference's @defer or @stream definition differs from graphql-js 17's");
    failedHere = true;
  }
  if (!failedHere) {
    console.log(`✓ every case agrees with the reference, or is one of ${outcome.witnessed.size} documented discrepancies (${count} disagreements)`);
    console.log(`✓ every negative control is rejected (${real.length} controls over ${new Set(real.map((c) => c.rule)).size} rules, ${real.filter((c) => c.unswitched).length} of them without the proposal)`);
    console.log("✓ the reference's @defer and @stream definitions are graphql-js 17's");
  }
  failed ||= failedHere;
}

// The mutants of the proposal's rules, each against the cases of its rules.
const { default: INCREMENTAL_MUTANTS } = await import(new URL("../specs/validation-incremental-delivery.mutants.mjs", import.meta.url));

// Fragment arguments (graphql-spec#1081): the same comparison over the
// proposal's documents and schema, on graphql-js 17 alone. A case's js16
// repeats js17, so that the shard's module keeps its shape.

console.log("\nFragment arguments (graphql-spec#1081)");
let proposalOk = false;
const proposalSchema = graphql17.buildSchema(proposal.SDL);
// Two kinds of document are the kit's and not this comparison's, as they
// are for September 2026's documents, which have neither: an Int literal
// out of range, which the kit grades with KitCheckRule's ranges and Check
// here doesn't apply, and a variable of a type the schema doesn't have,
// which graphql-js reports under KnownTypeNamesRule (here Fragment Spread
// Type Existence) and the reference under Variables Are Input Types.
const outsideThisComparison = (text) => /\b2147483648\b/.test(text) || /: Unknown\b/.test(text);
// Documents for this comparison alone, which no kit vector can be: each
// breaks two rules, or rests on a reading of "identical sets of arguments"
// that September 2026 leaves open.
const PROPOSAL_EXTRA = [
  // Two spreads that each give an argument twice, and differ in the first.
  "{ ...F(x: 1, x: 2) ...F(x: 3, x: 2) }\nfragment F($x: Int) on Query { echo(int: $x) }",
  "{ ...F(x: 1, x: 2) ...F(x: 1, x: 2) }\nfragment F($x: Int) on Query { echo(int: $x) }",
  // A string and a block string with the same value, as spread arguments.
  '{ ...F(x: "x") ...F(x: """x""") }\nfragment F($x: String) on Query { echo(text: $x) }',
];
const proposalDocs = [
  ...proposal.candidates().filter((c) => proposal.usesProposal(c.document) && !outsideThisComparison(c.text)),
  ...PROPOSAL_EXTRA.map((text) => ({ family: "extra", text, document: proposal.parse(text) })),
].map((c) => ({ family: c.family, text: c.text, ast: c.document, tla: proposal.documentToTla(c.document) }));
const proposalCases = [];
for (const [d, doc] of proposalDocs.entries()) {
  for (const rule of RULES) {
    const { subjects } = jsSubjects(graphql17, rule, doc.ast, proposalSchema);
    proposalCases.push({ doc: d + 1, rule: rule.id, js16: subjects, js17: subjects });
  }
}
const proposalDocsByIndex = [undefined, ...proposalDocs];
const proposalControls = negativeControls(RULES, proposalCases);
const proposalSchemaTla = proposal.schemaToTla(graphql17, proposalSchema);
// A kind of its own, as the incremental delivery proposal has: its
// discrepancies explain only this batch's cases, and only they must still
// be witnessed by it. September 2026's, which have no kind, explain a case
// of any batch, and the cases above witness them.
const FRAGMENT_ARGUMENTS = { name: "fragmentArguments", ref: SEPTEMBER_2026.ref, also: "" };
DISCREPANCIES.push(...PROPOSAL_DISCREPANCIES.map((d) => ({ ...d, kind: FRAGMENT_ARGUMENTS.name })));
const proposalAnalysis = (cases, refs, rules) => analyse(proposalDocsByIndex, cases, refs, rules, FRAGMENT_ARGUMENTS, [graphql17]);
console.log(`  ${proposalDocs.length} documents with fragment variables or spread arguments, ${proposalCases.length} cases on graphql-js ${graphql17.version}, ${proposalControls.length} negative controls`);
const proposalFiring = RULES.map((r) => `${r.id} ${proposalCases.filter((c) => c.rule === r.id && c.js17.length > 0).length}`);
console.log(`  documents graphql-js rejects, per rule: ${proposalFiring.join(", ")}`);
const proposalBaseline = await runShards(validationSource, proposalSchemaTla, proposalDocsByIndex, proposalCases, proposalControls, shards);
// A failure here, tla-ts's included, leaves September 2026's mutants to run.
if (proposalBaseline.errors.length > 0) console.log(`✗ tla-ts failed:\n${proposalBaseline.errors.join("\n")}`);
else {
  const { unexplained, witnessed, missing } = proposalAnalysis(proposalCases, proposalBaseline.refs, allRules);
  const disagreements = [...witnessed.values()].reduce((n, l) => n + l.length, 0) + unexplained.length;
  let proposalFailed = false;
  for (const d of DISCREPANCIES.filter((d) => witnessed.has(d.id))) {
    const list = witnessed.get(d.id);
    const example = smallest(list);
    console.log(`! ${d.rule} on graphql-js ${example.version} (${list.length} cases): ${d.text}`);
    console.log(`    e.g. ${example.text.replace(/\s+/g, " ")}`);
    console.log(`    reference ${JSON.stringify(example.ref)}, graphql-js ${example.version} ${JSON.stringify(example.js)}`);
  }
  const byRule = new Map();
  for (const u of unexplained) byRule.set(u.rule, [...(byRule.get(u.rule) ?? []), u]);
  for (const [rule, list] of byRule) {
    console.log(`✗ ${rule}: ${list.length} unexplained disagreements`);
    for (const u of VERBOSE ? list : [smallest(list)]) {
      console.log(`    ${u.text.replace(/\s+/g, " ")}`);
      console.log(`    reference ${JSON.stringify(u.ref)}, graphql-js ${JSON.stringify(u.js)}`);
    }
    proposalFailed = true;
  }
  for (const d of missing) {
    console.log(`✗ documented discrepancy no longer witnessed: ${d.id}`);
    proposalFailed = true;
  }
  const index = new Map(proposalCases.map((c, i) => [`${c.doc} ${c.rule}`, i]));
  const real = proposalControls.filter((c) => !proposalBaseline.refs.has(index.get(`${c.doc} ${c.rule}`)));
  for (const i of proposalBaseline.accepted.filter((i) => real.includes(proposalControls[i]))) {
    console.log(`✗ the reference accepts a negative control: ${proposalControls[i].name}`);
    proposalFailed = true;
  }
  if (!proposalFailed) {
    console.log(`✓ every case agrees with the reference, or is one of ${witnessed.size} documented discrepancies (${disagreements} disagreements)`);
    console.log(`✓ every negative control is rejected (${real.length} controls over ${new Set(real.map((c) => c.rule)).size} rules)`);
  }
  proposalOk = !proposalFailed;
}

// September 2026's mutants run whatever the proposal's batch found, and
// the proposal's whatever September 2026's did.
if (MUTANTS && !failed) {
  console.log("\nMutants");
  const results = await pool(MUTANTS_LIST, shards, async (mutant) => {
    if (!validationSource.includes(mutant.find)) return { ok: false, detail: `can't find: ${mutant.find}` };
    const source = validationSource.replace(mutant.find, mutant.replace);
    const rules = new Set(mutant.rules);
    const mutantCases = cases.filter((c) => rules.has(c.rule));
    return runMutant(source, schemaTla, docsByIndex, mutantCases, (cases, refs) => analyse(docsByIndex, cases, refs, rules));
  });
  MUTANTS_LIST.forEach((mutant, i) => {
    const { ok, detail } = results[i];
    console.log(`${ok ? "✓" : "✗"} ${mutant.name} (${mutant.rules.join(", ")}): ${detail}`);
    if (!ok) failed = true;
  });

  console.log("\nMutants of the incremental delivery proposal");
  const planted = INCREMENTAL_MUTANTS.filter((m) => m.rules);
  const incrementalResults = await pool(planted, Math.max(1, Math.floor(shards / 2)), async (mutant) => {
    if (!validationSource.includes(mutant.find)) return { ok: false, detail: `can't find: ${mutant.find}` };
    const source = validationSource.replace(mutant.find, mutant.replace);
    const rules = new Set(mutant.rules);
    const mutantCases = incrementalCases.filter((c) => rules.has(c.rule));
    const result = await runShards(source, incrementalSchemaTla, incrementalDocs, mutantCases, [], 2, INCREMENTAL);
    if (result.errors.length > 0) return { ok: false, detail: `tla-ts failed: ${result.errors[0].split("\n")[0]}` };
    const outcome = analyse(incrementalDocs, mutantCases, result.refs, rules, INCREMENTAL, INCREMENTAL_VERSIONS);
    const caught = outcome.unexplained.length + outcome.missing.length;
    return {
      ok: caught > 0,
      detail: caught > 0
        ? `${outcome.unexplained.length} unexplained disagreements, ${outcome.missing.length} discrepancies no longer witnessed${result.also ? "" : ", and the definitions differ from graphql-js 17's"}`
        : "the differential still passes",
    };
  });
  planted.forEach((mutant, i) => {
    const { ok, detail } = incrementalResults[i];
    console.log(`${ok ? "✓" : "✗"} ${mutant.name} (${mutant.rules.join(", ")}): ${detail}`);
    if (!ok) failed = true;
  });
  console.log(`  ${INCREMENTAL_MUTANTS.length - planted.length} more are caught only by Validation.tla's examples (npm run check:specs)`);
}

if (MUTANTS && proposalOk) {
  // The proposal's mutants, on the proposal's cases: every rule, since a
  // mutant there doesn't say which rules it touches.
  console.log("\nMutants, fragment arguments");
  const proposalResults = await pool(PROPOSAL_MUTANTS, shards, async (mutant) => {
    if (!validationSource.includes(mutant.find)) return { ok: false, detail: `can't find: ${mutant.find}` };
    const source = validationSource.replace(mutant.find, mutant.replace);
    return runMutant(source, proposalSchemaTla, proposalDocsByIndex, proposalCases, (cases, refs) => proposalAnalysis(cases, refs, allRules));
  });
  PROPOSAL_MUTANTS.forEach((mutant, i) => {
    const { ok, detail } = proposalResults[i];
    console.log(`${ok ? "✓" : "✗"} ${mutant.name}: ${detail}`);
    if (!ok) failed = true;
  });
}

console.log(`  ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(failed || !proposalOk ? 1 : 0);
