// The validate vectors of the fragment arguments proposal
// (graphql-spec#1081): the schema, the families of documents, and the
// reference's verdict on each, for scripts/generate-vectors-fragment-arguments.mjs
// and scripts/differential-validation.mjs, which both import this module.
// It only defines things: nothing runs when it is imported.
//
// Every document uses the proposal's syntax, a fragment with variables or a
// spread with arguments, so none of them parses under September 2026.
// graphql-js 17 parses them here (experimentalFragmentArguments) into the
// tree that becomes TLA+ data; scripts/differential-lexer.mjs checks that
// parser against Parser.tla. Whether a document is valid is
// Validation.tla's answer alone.

import * as graphql17 from "graphql17";

export const SCHEMA_NAME = "fragmentArguments";

// One root field per kind of position a variable can be used in: nullable
// (`echo`'s arguments), Non-Null (`need(req:)`), Non-Null with a default
// (`opt`), a list and its items, an input object's field, an enum, and a
// custom scalar, where a variable has no expected type. `@once` is allowed
// on a variable definition and `@mark` on a fragment definition: the two
// places the proposal's rules look at that no built-in directive reaches.
export const SDL = `directive @once on VARIABLE_DEFINITION
directive @mark(if: Boolean) on FRAGMENT_DEFINITION

scalar Json

type Query {
  pet: Pet
  dog: Dog
  echo(int: Int, float: Float, text: String, flag: Boolean, id: ID, role: Role, ints: [Int], list: [Int!], filter: Filter, json: Json, opt: Int! = 1): String
  need(req: Int!): String
}

interface Pet {
  name: String
}

type Dog implements Pet {
  name: String
  knows(command: Command!): Boolean
  owner: Human
}

type Cat implements Pet {
  name: String
  lives: Int
}

type Human {
  name: String
  pets: [Pet]
}

enum Command { SIT DOWN }

enum Role { ADMIN GUEST }

input Filter {
  min: Int!
  tag: String
}
`;

const product = (...lists) => lists.reduce((acc, list) => acc.flatMap((a) => list.map((b) => [...a, b])), [[]]);

// fragment <name>(<variables>) on <on> <directives> { <body> }
const frag = (variables, body, { name = "F", on = "Query", directives = "" } = {}) =>
  `fragment ${name}${variables ? `(${variables})` : ""} on ${on}${directives ? ` ${directives}` : ""} { ${body} }`;
const doc = (...parts) => parts.join("\n");

// Where a variable $x of a type can be used: a position of that type.
const USE = {
  Int: "echo(int: $x)",
  "Int!": "need(req: $x)",
  Float: "echo(float: $x)",
  String: "echo(text: $x)",
  Boolean: "echo(flag: $x)",
  "Boolean!": "echo(flag: $x)",
  ID: "echo(id: $x)",
  Role: "echo(role: $x)",
  "[Int]": "echo(ints: $x)",
  "[Int!]": "echo(list: $x)",
  "[Int!]!": "echo(list: $x)",
  Filter: "echo(filter: $x)",
  Json: "echo(json: $x)",
};
// A variable definition's type, without its default.
const typeOf = (definition) =>
  definition
    .replace(/^\$\w+:\s*/, "")
    .split("=")[0]
    .trim();
const use = (definition) => USE[typeOf(definition)];
// A literal of a type.
const LITERAL = { Int: "1", Float: "1.5", String: '"a"', Boolean: "true", ID: '"1"', Role: "ADMIN", "[Int]": "[1]", "[Int!]": "[1]", Filter: "{min: 1}" };
const literal = (definition) => LITERAL[typeOf(definition).replace(/!$/, "")];
// Whether a spread must give the variable a value.
const required = (definition) => typeOf(definition).endsWith("!") && !definition.includes("=");

const X = frag("$x: Int", "echo(int: $x)");
const XY = frag("$x: Int, $y: Boolean", "echo(int: $x, flag: $y)");
const NONE = frag("", "echo");
const D = frag("$c: Command!", "knows(command: $c)", { name: "D", on: "Dog" });

// §5.4.1 Argument Names: "argumentName must be the name of a variable
// defined by the referenced fragment" (the proposal's wording differs; see
// Validation.tla's ArgumentNames).
const argumentNames = () => [
  ...product([X, XY, NONE], ["", "(x: 1)", "(y: true)", "(x: 1, y: true)", "(y: true, x: 1)", "(z: 1)", "(x: 1, z: 1)", "(X: 1)", "(int: 1)"]).map(
    ([fragment, args]) => doc(`{ ...F${args} }`, fragment),
  ),
  // The same spreads elsewhere: in a fragment, in an inline fragment, in a
  // field's selection set.
  ...["(x: 1)", "(z: 1)"].flatMap((args) => [
    doc("{ ...G }", `fragment G on Query { ...F${args} }`, X),
    doc(`{ ... on Query { ...F${args} } }`, X),
    doc(`{ ... @include(if: true) { ...F${args} } }`, X),
  ]),
  ...["(c: SIT)", "(c: SIT, command: SIT)", "(c: SIT, d: SIT)"].map((args) => doc(`{ dog { ...D${args} } }`, D)),
  // "If no such fragment exists, continue with the next fragmentArgument":
  // an argument for a fragment the document doesn't define breaks
  // §5.5.2.1 alone.
  doc("{ ...F(x: 1) ...Missing(x: 1) }", X),
];

// §5.4.2 Argument Uniqueness.
const argumentUniqueness = () => [
  ...["(x: 1, y: true)", "(x: 1, x: 1)", "(x: 1, x: 2)", "(x: 1, y: true, x: 1)", "(y: true, y: true)", "(y: true, x: 1, y: false)"].map((args) =>
    doc(`{ ...F${args} }`, XY),
  ),
  ...["(x: 1)", "(x: 1, x: 1)", "(x: 1, x: null)"].map((args) => doc(`{ ...F${args} }`, X)),
  ...["(c: SIT)", "(c: SIT, c: SIT)", "(c: SIT, c: DOWN)"].map((args) => doc(`{ dog { ...D${args} } }`, D)),
];

// §5.4.3 Required Arguments: a fragment variable with a Non-Null type and
// no default must be given, and not as the null literal.
const requiredArguments = () => [
  ...product(["$x: Int", "$x: Int!", "$x: Int! = 1", "$x: Int = 1", "$x: Int = null", "$x: [Int!]!", "$x: [Int!]! = [1]"], ["", "(x: 1)", "(x: null)", "(x: [1])"]).map(
    ([definition, args]) => doc(`{ ...F${args} }`, frag(definition, use(definition))),
  ),
  ...["", "(x: 1)", "(y: 2)", "(x: 1, y: 2)", "(y: 2, x: 1)"].map((args) => doc(`{ ...F${args} }`, frag("$x: Int!, $y: Int!", "a: need(req: $x) b: need(req: $y)"))),
  ...["", "(x: 1)", "(y: 2)", "(x: 1, y: 2)"].map((args) => doc(`{ ...F${args} }`, frag("$x: Int!, $y: Int! = 2", "a: need(req: $x) b: need(req: $y)"))),
  // A variable as the required argument's value.
  doc("query Q($v: Int!) { ...F(x: $v) }", frag("$x: Int!", "need(req: $x)")),
];

// §5.6.1 Values of Correct Type: a spread's argument against the fragment
// variable's type, and a fragment variable's default against its own.
const VALUE_TYPES = ["Int", "Float", "String", "Boolean", "ID", "Role", "[Int!]", "Filter"];
const VALUE_LITERALS = ["1", "1.5", '"a"', "true", "null", "ADMIN", "NOPE", "[1]", "[null]", '["a"]', "{min: 1}", '{tag: "a"}', "{min: 1, nope: 1}", "2147483648"];
const values = () => [
  ...product(VALUE_TYPES, VALUE_LITERALS).flatMap(([type, value]) => [
    doc(`{ ...F(x: ${value}) }`, frag(`$x: ${type}`, USE[type])),
    doc("{ ...F }", frag(`$x: ${type} = ${value}`, USE[type])),
  ]),
  ...["1", "null", '"a"'].flatMap((value) => [
    doc(`{ ...F(x: ${value}) }`, frag("$x: Int!", "need(req: $x)")),
    doc("{ ...F }", frag(`$x: Int! = ${value}`, "need(req: $x)")),
    doc(`{ ...F(x: ${value}) }`, frag("$x: Int! = 1", "need(req: $x)")),
  ]),
];

// §5.8.1 Variable Uniqueness, within one fragment. A fragment's variable
// may have the name of an operation's, or of another fragment's.
const variableUniqueness = () => [
  doc("{ ...F(x: 1) }", frag("$x: Int, $x: Int", "echo(int: $x)")),
  doc("{ ...F }", frag("$x: Int, $x: Int", "echo(int: $x)")),
  doc("{ ...F }", frag("$x: Int = 1, $x: Int = 2", "echo(int: $x)")),
  doc("{ ...F(x: 1, y: true) }", frag("$x: Int, $y: Boolean, $x: Int", "echo(int: $x, flag: $y)")),
  doc("{ ...F(x: 1, y: true) }", XY),
  doc("{ ...F(x: 1) }", X),
  doc("query Q($x: Int) { a: echo(int: $x) ...F(x: 1) }", frag("$x: Int", "b: echo(int: $x)")),
  doc("{ ...F(x: 1) ...G(x: true) }", frag("$x: Int", "a: echo(int: $x)"), frag("$x: Boolean", "b: echo(flag: $x)", { name: "G" })),
  doc("{ ...F(x: 1) ...G }", frag("$x: Int", "a: echo(int: $x)"), frag("$y: Boolean, $y: Boolean", "b: echo(flag: $y)", { name: "G" })),
];

// §5.8.2 Variables Are Input Types, for a fragment's variables. The
// variable is used inside a literal for a custom scalar, which has no
// expected type, so that the document breaks no other rule.
const variablesAreInputTypes = () =>
  ["Int", "Role", "Filter", "Json", "[Filter!]", "Dog", "Pet", "Human", "Query", "Unknown", "[Dog]", "[[Pet]]"].map((type) =>
    doc("{ ...F }", frag(`$x: ${type}`, "echo(json: {a: $x})")),
  );

// §5.8.3 All Variable Uses Defined: "variable must be in fragment's
// variable list, operation's variable list, or both." A fragment's variable
// is in scope in that fragment only, not in the fragments it spreads.
const NESTED = [frag("$x: Int", "a: echo(int: $x) ...G"), frag("", "b: echo(int: $x)", { name: "G" })];
const allVariableUsesDefined = () => [
  doc("{ ...F }", frag("", "echo(int: $x)")),
  doc("query Q($x: Int) { ...F }", frag("", "echo(int: $x)")),
  doc("{ ...F(x: 1) }", X),
  doc("{ ...F(x: 1) }", ...NESTED),
  doc("query Q($x: Int) { ...F(x: 1) }", ...NESTED),
  doc("{ ...F(x: $v) }", X),
  doc("query Q($v: Int) { ...F(x: $v) }", X),
  doc("{ ...O }", frag("", "...F(x: $v)", { name: "O" }), X),
  doc("query Q($v: Int) { ...O }", frag("", "...F(x: $v)", { name: "O" }), X),
  doc("{ ...O(v: 1) }", frag("$v: Int", "...F(x: $v)", { name: "O" }), X),
  doc("{ ...O(w: 1) }", frag("$w: Int", "c: echo(int: $w) ...F(x: $v)", { name: "O" }), X),
  doc("query A($x: Int) { ...G } query B { ...G }", frag("", "echo(int: $x)", { name: "G" })),
  doc("query A($x: Int) { ...G } query B($x: Int) { ...G }", frag("", "echo(int: $x)", { name: "G" })),
  doc("query A { ...F(x: 1) } query B { ...F(x: 2) }", X),
  doc("{ ...F(x: 1) @include(if: $c) }", X),
  doc("query Q($c: Boolean!) { ...F(x: 1) @include(if: $c) }", X),
  doc("{ ...F(x: 1) }", frag("$x: Int", "echo(int: $x) @skip(if: $c)")),
  doc("{ ...F(x: 1, c: true) }", frag("$x: Int, $c: Boolean!", "echo(int: $x) @skip(if: $c)")),
  doc("{ ...F(x: 1) }", frag("$x: Int", "... on Query { echo(int: $x) }")),
  doc("{ ...F(x: 1) }", frag("$x: Int", "... { echo(int: $x) }")),
  doc("{ ...F(x: 1) }", frag("$x: Int!", "echo(list: [$x])")),
  doc("{ ...F(x: 1) }", frag("$x: Int!", "echo(list: [$x, $y])")),
  doc("{ ...F(x: 1) }", frag("$x: Int!", "echo(filter: {min: $x})")),
];

// §5.8.4 All Variables Used: "Fragment variables must also be used within
// their definitions", and a fragment that defines a variable can't use the
// operation's variable of the same name.
const allVariablesUsed = () => [
  doc("{ ...F(x: 1) }", X),
  doc("{ ...F(x: 1) }", frag("$x: Int", "echo")),
  doc("{ ...F }", frag("$x: Int", "echo")),
  doc("{ ...F }", frag("$x: Int = 1", "echo")),
  doc("{ ...F(x: 1, y: true) }", frag("$x: Int, $y: Boolean", "echo(int: $x)")),
  doc("{ ...F(x: 1, y: true) }", XY),
  doc("query Q($x: Int) { ...F(x: 1) }", frag("$x: Int", "...G"), frag("", "echo(int: $x)", { name: "G" })),
  doc("query Q($x: Int) { ...F(x: 1) }", X),
  doc("query Q($x: Int) { ...F }", frag("", "echo(int: $x)")),
  doc("query Q($v: Int) { ...F(x: $v) }", X),
  doc("query Q($v: Int) { ...F(x: 1) }", X),
  doc("query Q($v: Int) { ...F(x: [$v]) }", frag("$x: [Int]", "echo(ints: $x)")),
  doc("query Q($v: Int!) { ...F(x: {min: $v}) }", frag("$x: Filter", "echo(filter: $x)")),
  doc("{ ...O(v: 1) }", frag("$v: Int", "...F(x: $v)", { name: "O" }), X),
  doc("{ ...O(v: 1) }", frag("$v: Int", "...F(x: 1)", { name: "O" }), X),
  doc("{ ...F(c: true) }", frag("$c: Boolean!", "echo @include(if: $c)")),
  doc("{ ...F(c: true) }", frag("$c: Boolean!", "...G @include(if: $c)"), frag("", "echo", { name: "G" })),
  doc("{ ...F(c: true) }", frag("$c: Boolean!", "... @skip(if: $c) { echo }")),
  // A use on the fragment definition itself is outside "the fragment's
  // selection set" (docs/fragment-arguments.md, "All Variables Used").
  doc("{ ...F(c: true) }", frag("$c: Boolean", "echo", { directives: "@mark(if: $c)" })),
  doc("{ ...F(c: true) }", frag("$c: Boolean", "echo(flag: $c)", { directives: "@mark(if: $c)" })),
  doc("{ ...F(c: true) }", frag("$c: Boolean", "echo(flag: $c)", { directives: "@mark(if: true)" })),
];

// §5.8.5 All Variable Usages Are Allowed: a fragment's variable in each
// kind of position, and a variable as a spread's argument, where "the
// expected type and default value of that Argument are those of the
// fragment variable of the same name".
const USAGE_VARIABLES = ["Int", "Int!", "Int = 1", "Int! = 1", "Int = null", "[Int]", "[Int!]", "[Int!]!", "Boolean", "Boolean!", "Role", "String"];
const USAGE_POSITIONS = [
  "echo(int: $x)",
  "need(req: $x)",
  "echo(opt: $x)",
  "echo(ints: $x)",
  "echo(list: $x)",
  "echo(list: [$x])",
  "echo(filter: {min: $x})",
  "echo @include(if: $x)",
  "echo(role: $x)",
];
const OUTER_VARIABLES = ["Int", "Int!", "Int = 1", "String", "[Int]", "[Int!]"];
const INNER_VARIABLES = ["Int", "Int!", "Int! = 1", "Int = 1", "[Int]", "[Int!]"];
const allVariableUsagesAreAllowed = () => [
  ...product(USAGE_VARIABLES, USAGE_POSITIONS).map(([definition, position]) =>
    doc(`{ ...F${required(definition) ? `(x: ${literal(definition)})` : ""} }`, frag(`$x: ${definition}`, position)),
  ),
  // An operation's variable as a spread's argument.
  ...product(OUTER_VARIABLES, INNER_VARIABLES).map(([outer, inner]) => doc(`query Q($v: ${outer}) { ...F(x: $v) }`, frag(`$x: ${inner}`, use(inner)))),
  // A fragment's variable as the argument of a spread inside it.
  ...product(OUTER_VARIABLES, INNER_VARIABLES).map(([outer, inner]) =>
    doc(`{ ...O${required(outer) ? `(v: ${literal(outer)})` : ""} }`, frag(`$v: ${outer}`, "...F(x: $v)", { name: "O" }), frag(`$x: ${inner}`, use(inner))),
  ),
  // Inside a list or an input object in the argument.
  ...product(["Int", "Int!", "Int = 1"], ["[Int]", "[Int!]"]).map(([outer, inner]) => doc(`query Q($v: ${outer}) { ...F(x: [$v]) }`, frag(`$x: ${inner}`, use(inner)))),
  ...["Int", "Int!", "Int = 1", "String"].map((outer) => doc(`query Q($v: ${outer}) { ...F(x: {min: $v}) }`, frag("$x: Filter", "echo(filter: $x)"))),
  // The fragment's definition decides, not the operation's of that name.
  doc("query Q($x: String) { a: echo(text: $x) ...F(x: 1) }", frag("$x: Int", "b: echo(int: $x)")),
  doc("query Q($x: String) { a: echo(text: $x) ...F }", frag("", "b: echo(int: $x)")),
  doc('query Q($x: Int) { a: echo(int: $x) ...F(x: "a") }', frag("$x: String", "b: echo(int: $x)")),
  doc('query Q($x: Int) { a: echo(int: $x) ...F(x: "a") }', frag("$x: String", "b: echo(text: $x)")),
];

// §5.3.2 Field Selection Merging: "any two fragment spreads of the same
// fragment which might both be encountered for that selection set are only
// valid if they have the same arguments", and two fields are only the same
// when the variables in their arguments are in the same scope.
const N = frag("$with: Boolean!", "name @include(if: $with)", { name: "N", on: "Pet" });
const C = frag("$c: Command!", "knows(command: $c) owner { pets { ... on Dog { knows(command: $c) } } }", { name: "C", on: "Dog" });
const FORWARD = [frag("$x: Int", "...F(x: $x)", { name: "O" }), frag("$x: Int", "...F(x: $x)", { name: "P" }), X];
// Why a vector isn't graded, and what each answer follows.
const DEFAULT_OR_ABSENT = {
  why: 'the proposal, like §5.3.2, doesn\'t define "identical sets of arguments": a spread that leaves an argument out and one that gives its variable\'s default are written differently and coerce to the same value (docs/fragment-arguments.md, "Gaps in the proposal\'s text")',
  readings: { valid: "the coerced values, where the default applies to both", invalid: "the arguments as written, as the reference compares them" },
};
const fieldSelectionMerging = () => [
  ...[
    ["(x: 1)", "(x: 1)"],
    ["(x: 1)", "(x: 2)"],
    ["(x: 1)", ""],
    ["", ""],
    ["(x: 1)", "(x: null)"],
    ["(x: null)", "(x: null)"],
  ].map(([a, b]) => doc(`{ ...F${a} ...F${b} }`, X)),
  // A spread with no argument next to one that gives the default: the
  // text doesn't say whether those are "identical sets of arguments"
  // (docs/fragment-arguments.md, "Gaps in the proposal's text"). The
  // reference compares them as
  // written, so it rejects the pair; the vector isn't graded.
  ...[
    ["(x: 1)", ""],
    ["", "(x: 1)"],
  ].map(([a, b]) => ({ text: doc(`{ ...F${a} ...F${b} }`, frag("$x: Int = 1", "echo(int: $x)")), unspecified: DEFAULT_OR_ABSENT })),
  ...[
    ["", ""],
    ["(x: 1)", "(x: 1)"],
    ["(x: 1)", "(x: 2)"],
    ["", "(x: 2)"],
  ].map(([a, b]) => doc(`{ ...F${a} ...F${b} }`, frag("$x: Int = 1", "echo(int: $x)"))),
  ...[
    ["(x: 1, y: true)", "(y: true, x: 1)"],
    ["(x: 1, y: true)", "(x: 1)"],
    ["(x: 1, y: true)", "(x: 1, y: false)"],
  ].map(([a, b]) => doc(`{ ...F${a} ...F${b} }`, XY)),
  ...[
    ["(x: $v)", "(x: $v)"],
    ["(x: $v)", "(x: $w)"],
    ["(x: $v)", "(x: 1)"],
  ].map(([a, b]) => doc(`query Q($v: Int, $w: Int) { ...F${a} ...F${b} c: echo(int: $v) d: echo(int: $w) }`, X)),
  ...[
    ["(x: [1])", "(x: [1])"],
    ["(x: [1])", "(x: [2])"],
    ["(x: [1, 2])", "(x: [2, 1])"],
  ].map(([a, b]) => doc(`{ ...F${a} ...F${b} }`, frag("$x: [Int!]", "echo(list: $x)"))),
  ...[
    ["(x: {min: 1})", "(x: {min: 1})"],
    ["(x: {min: 1})", "(x: {min: 2})"],
    ['(x: {min: 1, tag: "a"})', '(x: {min: 1, tag: "b"})'],
  ].map(([a, b]) => doc(`{ ...F${a} ...F${b} }`, frag("$x: Filter", "echo(filter: $x)"))),
  // "This applies regardless of the parent types of the fragment spreads."
  doc("{ pet { ... on Dog { ...N(with: true) } ... on Cat { ...N(with: false) } } }", N),
  doc("{ pet { ... on Dog { ...N(with: true) } ... on Cat { ...N(with: true) } } }", N),
  // In an inline fragment, in a fragment the set visits, under two fields
  // that merge, and under two fields that don't.
  doc("{ ...F(x: 1) ... on Query { ...F(x: 2) } }", X),
  doc("{ ...F(x: 1) ... on Query { ...F(x: 1) } }", X),
  doc("{ ...F(x: 1) ...G }", X, frag("", "...F(x: 2)", { name: "G" })),
  doc("{ ...F(x: 1) ...G }", X, frag("", "...F(x: 1)", { name: "G" })),
  doc("{ dog { ...D(c: SIT) } dog { ...D(c: DOWN) } }", D),
  doc("{ dog { ...D(c: SIT) } dog { ...D(c: SIT) } }", D),
  doc("{ a: dog { ...D(c: SIT) } b: dog { ...D(c: DOWN) } }", D),
  // Under two fields that merge, where the pair of spreads alone decides:
  // the two `name` fields have no arguments to compare.
  doc("{ dog { ...N(with: true) } dog { ...N(with: false) } }", N),
  doc("{ dog { ...N(with: true) } dog { ...N(with: true) } }", N),
  doc("{ a: dog { ...N(with: true) } b: dog { ...N(with: false) } }", N),
  // Two fields that reference one fragment variable, visited via the same
  // spread; and a fragment variable next to the operation's of that name.
  doc("{ ...F(x: 1) }", frag("$x: Int", "a: echo(int: $x) ... on Query { a: echo(int: $x) }")),
  doc("query Q($x: Int) { a: echo(int: $x) ...F(x: 1) }", frag("$x: Int", "a: echo(int: $x)")),
  doc("query Q($x: Int) { a: echo(int: $x) ...F }", frag("", "a: echo(int: $x)")),
  doc("query Q($x: Int) { a: echo(int: $x) ...F(x: 1) }", frag("$x: Int", "b: echo(int: $x)")),
  // Two fragments that define the same variable and select the same field.
  doc("{ ...F(x: 1) ...G(x: 1) }", frag("$x: Int", "a: echo(int: $x)"), frag("$x: Int", "a: echo(int: $x)", { name: "G" })),
  doc("{ ...F(x: 1) ...G(x: 1) }", frag("$x: Int", "a: echo(int: $x)"), frag("$x: Int", "b: echo(int: $x)", { name: "G" })),
  // The same forwarding spread visited via two spreads of its fragment, and
  // two fragments that forward to one.
  doc("{ ...O(x: 1) ...O(x: 1) }", ...FORWARD.filter((f) => !f.startsWith("fragment P"))),
  doc("{ ...O(x: 1) ...O(x: 2) }", ...FORWARD.filter((f) => !f.startsWith("fragment P"))),
  doc("{ ...O(x: 1) ...P(x: 1) }", ...FORWARD),
  doc("{ ...O(x: 1) }", ...FORWARD.filter((f) => !f.startsWith("fragment P"))),
  // The proposal's second counter-example: two spreads of one fragment
  // written alike, where one's $x is the operation's and the other's is the
  // fragment's it is written in ("the position in which the variable is
  // defined for each reference differs").
  doc("query Q($x: Int) { ...F(x: $x) ...O(x: 2) }", ...FORWARD.filter((f) => !f.startsWith("fragment P"))),
  doc("query Q($x: Int) { ...F(x: $x) ...O }", frag("", "...F(x: $x)", { name: "O" }), X),
  // The proposal's own example: one field visited via the spread that gives
  // SIT and via the one that gives DOWN.
  doc("{ dog { ...C(c: SIT) owner { pets { ...C(c: DOWN) } } } }", C),
  doc("{ dog { ...C(c: SIT) owner { pets { ...C(c: SIT) } } } }", C),
  doc("{ dog { ...C(c: SIT) } }", C),
];

// §5.7.2 Directives Are in Valid Locations, and its neighbours: a fragment
// variable's definition is a VariableDefinition, at VARIABLE_DEFINITION.
const directives = () => [
  ...["", "@once", "@once @once", "@skip(if: true)", "@include(if: true)", "@deprecated", "@nope", "@mark"].map((directive) =>
    doc("{ ...F(x: 1) }", frag(`$x: Int${directive ? ` ${directive}` : ""}`, "echo(int: $x)")),
  ),
  ...["@skip(if: true)", "@include(if: false)", "@once", "@mark", "@nope", "@skip(if: true) @skip(if: true)"].map((directive) => doc(`{ ...F(x: 1) ${directive} }`, X)),
  ...["@mark", "@mark(if: true)", "@once", "@skip(if: true)"].map((directive) => doc("{ ...F(x: 1) }", frag("$x: Int", "echo(int: $x)", { directives: directive }))),
];

// Longer documents that use everything at once, all valid.
const combined = () => [
  doc(
    "query Q($show: Boolean! = true) { dog { ...Outer @include(if: $show) } pet { name ...N(with: $show) @skip(if: $show) } }",
    frag("$show: Boolean = false", "name ...Inner(show: $show) owner { pets { ...N(with: true) } }", { name: "Outer", on: "Dog" }),
    frag("$show: Boolean!", "... on Dog { knows(command: SIT) @include(if: $show) }", { name: "Inner", on: "Dog" }),
    N,
  ),
  doc(
    "query Q($a: Int = 1, $f: Filter) { ...Echo(int: $a, filter: $f) other: need(req: 2) }",
    frag("$int: Int, $filter: Filter, $list: [Int!] = [1, 2]", "echo(int: $int, filter: $filter, list: $list) ...More(n: 3)", { name: "Echo" }),
    frag("$n: Int!", "more: need(req: $n)", { name: "More" }),
  ),
  doc("query A($x: Int) { ...F(x: $x) } query B { ...F ...G(x: 2) }", frag("$x: Int = 1", "a: echo(int: $x)"), frag("$x: Int!", "b: need(req: $x)", { name: "G" })),
];

export const FAMILIES = {
  argumentNames,
  argumentUniqueness,
  requiredArguments,
  values,
  variableUniqueness,
  variablesAreInputTypes,
  allVariableUsesDefined,
  allVariablesUsed,
  allVariableUsagesAreAllowed,
  fieldSelectionMerging,
  directives,
  combined,
};

// The rule a family is about: the hint for a valid document of that family
// that has no invalid neighbour.
export const FAMILY_RULE = {
  argumentNames: "ArgumentNames",
  argumentUniqueness: "ArgumentUniqueness",
  requiredArguments: "RequiredArguments",
  values: "ValuesOfCorrectType",
  variableUniqueness: "VariableUniqueness",
  variablesAreInputTypes: "VariablesAreInputTypes",
  allVariableUsesDefined: "AllVariableUsesDefined",
  allVariablesUsed: "AllVariablesUsed",
  allVariableUsagesAreAllowed: "AllVariableUsagesAreAllowed",
  fieldSelectionMerging: "FieldSelectionMerging",
  directives: "DirectivesAreInValidLocations",
  combined: "FieldSelectionMerging",
};

export const parse = (text) => graphql17.parse(text, { experimentalFragmentArguments: true, noLocation: true });

// Whether a document uses the proposal's syntax at all.
export const usesProposal = (document) => {
  let found = false;
  graphql17.visit(document, {
    FragmentDefinition: (node) => void (found ||= (node.variableDefinitions ?? []).length > 0),
    FragmentSpread: (node) => void (found ||= (node.arguments ?? []).length > 0),
  });
  return found;
};

// Every family's documents, each once: { family, families, text, document },
// with `unspecified` ({ why, readings }) where the proposal's text doesn't
// settle the verdict. A document two families make is filed under the
// first, and `families` names both: it is a neighbour in each.
export const candidates = () => {
  const byText = new Map();
  for (const [family, make] of Object.entries(FAMILIES)) {
    for (const made of make()) {
      const { text, unspecified } = typeof made === "string" ? { text: made } : made;
      const known = byText.get(text);
      if (known) {
        if (!known.families.includes(family)) known.families.push(family);
        continue;
      }
      byText.set(text, { family, families: [family], text, document: parse(text), ...(unspecified ? { unspecified } : {}) });
    }
  }
  return [...byText.values()];
};

// ---------------------------------------------------------------------------
// Documents and the schema as Validation.tla's data.

const str = (s) => JSON.stringify(String(s));
const seq = (items) => `<<${items.join(", ")}>>`;
const setOf = (items) => `{${[...items].map(str).join(", ")}}`;
const fn = (entries) => (entries.length === 0 ? "<<>>" : entries.map(([k, v]) => `(${str(k)} :> ${v})`).join(" @@ "));
const bool = (b) => (b ? "TRUE" : "FALSE");
const NO_VALUE = `[kind |-> "none", value |-> "", items |-> <<>>, fields |-> <<>>]`;

export const schemaToTla = (g, schema) => {
  const ref = (t) => {
    const wrappers = [];
    while (g.isWrappingType(t)) {
      wrappers.push(g.isNonNullType(t) ? "nonNull" : "list");
      t = t.ofType;
    }
    return `[name |-> ${str(t.name)}, wrappers |-> ${seq(wrappers.map(str))}]`;
  };
  const input = (a) => `[type |-> ${ref(a.type)}, hasDefault |-> ${bool(a.defaultValue !== undefined || a.default !== undefined)}]`;
  const types = Object.values(schema.getTypeMap())
    .filter((t) => !t.name.startsWith("__"))
    .map((t) => {
      const kind = g.isScalarType(t) ? "scalar" : g.isEnumType(t) ? "enum" : g.isObjectType(t) ? "object" : g.isInterfaceType(t) ? "interface" : g.isUnionType(t) ? "union" : "input";
      const fields =
        g.isObjectType(t) || g.isInterfaceType(t)
          ? fn(Object.values(t.getFields()).map((f) => [f.name, `[type |-> ${ref(f.type)}, args |-> ${fn(f.args.map((a) => [a.name, input(a)]))}]`]))
          : "<<>>";
      const possible = g.isAbstractType(t) ? schema.getPossibleTypes(t).map((p) => p.name) : [];
      const inputFields = g.isInputObjectType(t) ? fn(Object.values(t.getFields()).map((f) => [f.name, input(f)])) : "<<>>";
      const enumValues = g.isEnumType(t) ? t.getValues().map((v) => v.name) : [];
      return [
        t.name,
        `[kind |-> ${str(kind)}, fields |-> ${fields}, possibleTypes |-> ${setOf(possible)}, inputFields |-> ${inputFields}, enumValues |-> ${setOf(enumValues)}, oneOf |-> ${bool(g.isInputObjectType(t) && t.isOneOf)}]`,
      ];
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
  const base = (kind, value, items = "<<>>", fields = "<<>>") => `[kind |-> ${str(kind)}, value |-> ${str(value)}, items |-> ${items}, fields |-> ${fields}]`;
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
const directivesToTla = (directives = []) => seq(directives.map((d) => `[name |-> ${str(d.name.value)}, arguments |-> ${argumentsToTla(d.arguments)}]`));
const selectionToTla = (s) => {
  const kind = { Field: "field", FragmentSpread: "fragmentSpread", InlineFragment: "inlineFragment" }[s.kind];
  return `[kind |-> ${str(kind)}, name |-> ${str(s.name?.value ?? "")}, alias |-> ${str(s.alias?.value ?? "")}, arguments |-> ${argumentsToTla(s.arguments)}, directives |-> ${directivesToTla(s.directives)}, typeCondition |-> ${str(s.typeCondition?.name.value ?? "")}, hasSelectionSet |-> ${bool(Boolean(s.selectionSet))}, selectionSet |-> ${selectionSetToTla(s.selectionSet)}]`;
};
const selectionSetToTla = (set) => seq((set?.selections ?? []).map(selectionToTla));
const variablesToTla = (definitions = []) =>
  seq(
    definitions.map(
      (v) =>
        `[name |-> ${str(v.variable.name.value)}, type |-> ${typeRefToTla(v.type)}, hasDefault |-> ${bool(Boolean(v.defaultValue))}, default |-> ${v.defaultValue ? valueToTla(v.defaultValue) : NO_VALUE}, directives |-> ${directivesToTla(v.directives)}]`,
    ),
  );
const definitionToTla = (d) => {
  const def = (kind, operation, name, variables, typeCondition, directives, selectionSet) =>
    `[kind |-> ${str(kind)}, operation |-> ${str(operation)}, name |-> ${str(name)}, variables |-> ${variables}, typeCondition |-> ${str(typeCondition)}, directives |-> ${directives}, selectionSet |-> ${selectionSet}]`;
  if (d.kind === "OperationDefinition") {
    return def("operation", d.operation, d.name?.value ?? "", variablesToTla(d.variableDefinitions), "", directivesToTla(d.directives), selectionSetToTla(d.selectionSet));
  }
  if (d.kind === "FragmentDefinition") {
    // A fragment's variables are the proposal's.
    return def("fragment", "", d.name.value, variablesToTla(d.variableDefinitions), d.typeCondition.name.value, directivesToTla(d.directives), selectionSetToTla(d.selectionSet));
  }
  return def("typeSystem", "", "", "<<>>", "", "<<>>", "<<>>");
};

export const documentToTla = (document) => seq(document.definitions.map(definitionToTla));
