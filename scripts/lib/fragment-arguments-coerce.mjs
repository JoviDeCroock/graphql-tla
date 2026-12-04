// The coerce cases of the fragment arguments proposal (graphql-spec#1081):
// requests whose field is selected through fragment spreads with arguments,
// for scripts/generate-vectors-fragment-arguments.mjs and
// scripts/differential-coercion.mjs. It only defines things: nothing runs
// when it is imported.
//
// A case says what Coercion.tla's operation record says: the operation's
// variables, the fields on the way down to one field (`parents`), that
// field and its arguments, and the spreads it is selected through, each
// with the depth it is at, the variables its fragment defines and the
// arguments it gives. The document's text and the reference's record are
// both made from that, so they can't drift apart.

import * as graphql17 from "graphql17";

// One root field per argument type the cases need, an object type whose
// fields take the same arguments as the root fields of those names, root
// fields that return it (as an object, a Non-Null object, a list and a
// list of Non-Null items), and a subscription root. No input field has a
// default, and no case sends an enum as a string, a fraction or a big
// number: the answers don't depend on anything the spec leaves open.
export const SDL = `enum Color { RED GREEN BLUE }

input Point {
  x: Int!
  label: String
}

type Nested {
  int(v: Int): String
  intNN(v: Int!): String
  child: Nested
  childNN: Nested!
}

type Query {
  int(v: Int): String
  intNN(v: Int!): String
  intDefault(v: Int = 7): String
  string(v: String): String
  boolean(v: Boolean): String
  color(v: Color): String
  ints(v: [Int]): String
  intsNN(v: [Int!]!): String
  matrix(v: [[Int]]): String
  point(v: Point): String
  pair(a: Int, b: Int! = 2): String
  nested: Nested
  nestedNN: Nested!
  items: [Nested]
  itemsNN: [Nested!]
}

type Subscription {
  event(v: Int): String
  watch: Nested
}
`;

const ROOT = { query: "Query", subscription: "Subscription" };

// A case: the fields default to a query with no variables, an empty
// request, no parents and the field `int(v: $x)`.
const c = (family, note, { type = "query", variables = "", request = {}, parents = [], field = "int", args = "v: $x", spreads }) => ({
  family,
  note,
  type,
  variables,
  request,
  parents,
  field,
  args,
  spreads,
});
// One spread at the root: { ...F(arguments) }  fragment F(definitions) on Query { field }
const one = (definitions, args = "") => [{ depth: 0, definitions, arguments: args }];
// { ...A(outer) }  fragment A($a: Int) on Query { ...B(b: $a) }  fragment B(inner) on Query { field(v: $b) }
const forwarded = (outer, inner) => [
  { depth: 0, definitions: "$a: Int", arguments: outer },
  { depth: 0, definitions: inner, arguments: "b: $a" },
];
// A field below `parents` whose spread, `depth` parents down, is
// ...F(x: $y) with fragment F($x: Int! = 5).
const failing = (family, note, parents, depth, extra = {}) =>
  c(family, note, { variables: "$y: Int", request: { y: null }, parents, spreads: [{ depth, definitions: "$x: Int! = 5", arguments: "x: $y" }], ...extra });

export const CASES = [
  // A spread's argument is its fragment variable's value, coerced to the
  // variable's type.
  c("literal", "a literal argument", { spreads: one("$x: Int", "x: 1") }),
  c("literal", "a literal coerced to a list type", { field: "ints", spreads: one("$x: [Int]", "x: 1") }),
  c("literal", "a list literal", { field: "ints", spreads: one("$x: [Int]", "x: [1, null, 3]") }),
  c("literal", "a nested list from one item", { field: "matrix", spreads: one("$x: [[Int]]", "x: [1, [2]]") }),
  c("literal", "a string", { field: "string", spreads: one("$x: String", 'x: "a"') }),
  c("literal", "a boolean", { field: "boolean", spreads: one("$x: Boolean", "x: true") }),
  c("literal", "an enum value", { field: "color", spreads: one("$x: Color", "x: GREEN") }),
  c("literal", "an input object", { field: "point", spreads: one("$x: Point", 'x: {x: 1, label: "a"}') }),
  c("literal", "two arguments, in the other order", { field: "pair", args: "a: $x, b: $y", spreads: one("$x: Int, $y: Int!", "y: 4, x: 3") }),
  // No argument: the variable's default, or no value at all.
  c("default", "no argument: the default", { spreads: one("$x: Int = 5") }),
  c("default", "no argument: a default coerced to a list", { field: "ints", spreads: one("$x: [Int] = 5") }),
  c("default", "no argument and no default: no value", { spreads: one("$x: Int") }),
  c("default", "no value: the field's own default", { field: "intDefault", spreads: one("$x: Int") }),
  c("default", "no value for a Non-Null argument with a default", { field: "pair", args: "a: 1, b: $x", spreads: one("$x: Int") }),
  c("default", "an argument overrides the default", { spreads: one("$x: Int = 5", "x: 1") }),
  // An explicit null is a value.
  c("null", "null: the default doesn't apply", { spreads: one("$x: Int = 5", "x: null") }),
  c("null", "null for the field's Non-Null argument", { field: "intNN", spreads: one("$x: Int = 5", "x: null") }),
  c("null", "null instead of the field's default", { field: "intDefault", spreads: one("$x: Int", "x: null") }),
  // A fragment variable hides the operation's variable of that name, "even
  // when no value was provided for it".
  c("scope", "the fragment's value, not the operation's", { variables: "$x: Int", request: { x: 2 }, spreads: one("$x: Int", "x: 1") }),
  c("scope", "the fragment's variable has no value: not the operation's", { variables: "$x: Int", request: { x: 2 }, spreads: one("$x: Int") }),
  c("scope", "a variable the fragment doesn't define is the operation's", { variables: "$y: Int", request: { y: 2 }, args: "v: $y", spreads: one("$x: Int") }),
  c("scope", "an operation variable beside a fragment variable", { variables: "$y: Int!", request: { y: 2 }, field: "pair", args: "a: $x, b: $y", spreads: one("$x: Int", "x: 1") }),
  // A spread's argument may be a variable of the scope the spread is in.
  c("variable", "an operation variable with a value", { variables: "$y: Int", request: { y: 2 }, spreads: one("$x: Int = 5", "x: $y") }),
  c("variable", "an operation variable with no value: the default", { variables: "$y: Int", spreads: one("$x: Int = 5", "x: $y") }),
  c("variable", "an operation variable with no value and no default", { variables: "$y: Int", spreads: one("$x: Int", "x: $y") }),
  c("variable", "an operation variable that is null", { variables: "$y: Int", request: { y: null }, spreads: one("$x: Int = 5", "x: $y") }),
  c("variable", "the operation variable's own default", { variables: "$y: Int = 3", spreads: one("$x: Int = 5", "x: $y") }),
  c("variable", "a variable inside a list", { variables: "$y: Int", request: { y: 2 }, field: "ints", spreads: one("$x: [Int]", "x: [1, $y]") }),
  c("variable", "a variable inside an input object", { variables: "$y: Int!", request: { y: 2 }, field: "point", spreads: one("$x: Point", "x: {x: $y}") }),
  c("variable", "a list variable", { variables: "$y: [Int]", request: { y: [1, 2] }, field: "ints", spreads: one("$x: [Int]", "x: $y") }),
  // A variable's value is added as it is, not coerced again: in an invalid
  // document, an Int for a [Int] variable stays an Int.
  c("variable", "an Int variable for a list variable", { variables: "$y: Int", request: { y: 2 }, field: "ints", spreads: one("$x: [Int]", "x: $y") }),
  // A fragment passes its variable on to the fragment it spreads, whose
  // variables are its own: the inner fragment doesn't see the outer one's.
  c("forwarding", "a value passed on", { args: "v: $b", spreads: forwarded("a: 3", "$b: Int") }),
  c("forwarding", "no value passed on: the inner default", { args: "v: $b", spreads: forwarded("", "$b: Int = 4") }),
  c("forwarding", "null passed on", { args: "v: $b", spreads: forwarded("a: null", "$b: Int = 4") }),
  c("forwarding", "null passed on to a Non-Null variable", { args: "v: $b", spreads: forwarded("a: null", "$b: Int! = 4") }),
  c("forwarding", "the outer fragment's variable isn't in scope further in", { variables: "$a: Int", request: { a: 9 }, args: "v: $a", spreads: forwarded("a: 3", "$b: Int") }),
  // A spread whose arguments can't be coerced, in the root selection set:
  // "the data entry in the execution result must be null".
  c("spread-error", "null for a Non-Null variable with a default", { variables: "$y: Int", request: { y: null }, spreads: one("$x: Int! = 5", "x: $y") }),
  c("spread-error", "no value for that variable: its default", { variables: "$y: Int", spreads: one("$x: Int! = 5", "x: $y") }),
  c("spread-error", "a Non-Null variable left out", { spreads: one("$x: Int!") }),
  c("spread-error", "a literal the variable's type can't take", { spreads: one("$x: Int", 'x: "1"') }),
  c("spread-error", "an enum value the type doesn't have", { field: "color", spreads: one("$x: Color", "x: PURPLE") }),
  c("spread-error", "an input object without a required field", { field: "point", spreads: one("$x: Point", 'x: {label: "a"}') }),
  // The same below a field: that field's position is null, each item's for
  // a list, and the error propagates from there.
  failing("spread-error-below", "under a nullable field", ["nested"], 1),
  failing("spread-error-below", "under a Non-Null field", ["nestedNN"], 1),
  failing("spread-error-below", "under a list", ["items"], 1),
  failing("spread-error-below", "under a list of Non-Null items", ["itemsNN"], 1),
  failing("spread-error-below", "under the second field down", ["items", "child"], 2),
  failing("spread-error-below", "under a nullable field below another", ["nested", "child"], 2),
  failing("spread-error-below", "under a Non-Null field below a nullable one", ["nested", "childNN"], 2),
  failing("spread-error-below", "under a Non-Null field below a list", ["items", "childNN"], 2),
  failing("spread-error-below", "in a fragment spread at the root", ["nested"], 0),
  failing("spread-error-below", "with a value: the fields below run", ["items"], 1, { request: { y: 2 } }),
  failing("spread-error-below", "with no value: the default", ["nested", "child"], 2, { request: {} }),
  // A subscription collects its root selection set when the source stream
  // is created, and a field's sub-selection when an event is executed.
  failing("subscription", "a spread below the root field: the event's error", ["watch"], 1, { type: "subscription" }),
  failing("subscription", "a spread below the root field, with a value", ["watch"], 1, { type: "subscription", request: { y: 2 } }),
  failing("subscription", "a spread at the root: a request error", [], 0, { type: "subscription", field: "event" }),
  failing("subscription", "a spread at the root, with a value", [], 0, { type: "subscription", field: "event", request: { y: 2 } }),
];

// ---------------------------------------------------------------------------
// A case as a document.

const typeAt = (c, depth) => (depth === 0 ? ROOT[c.type] : "Nested");
const within = (parents, inner) => parents.reduceRight((acc, p) => `${p} { ${acc} }`, inner);
const fragmentName = (i) => `F${i + 1}`;

export const documentOf = (c) => {
  const field = `${c.field}${c.args ? `(${c.args})` : ""}`;
  const spread = (i) => `...${fragmentName(i)}${c.spreads[i].arguments ? `(${c.spreads[i].arguments})` : ""}`;
  const operation = `${c.type}${c.variables ? ` (${c.variables})` : ""} { ${within(c.parents.slice(0, c.spreads[0].depth), spread(0))} }`;
  const fragments = c.spreads.map((s, i) => {
    const next = c.spreads[i + 1];
    const inner = next ? spread(i + 1) : field;
    const body = within(c.parents.slice(s.depth, next ? next.depth : c.parents.length), inner);
    return `fragment ${fragmentName(i)}${s.definitions ? `(${s.definitions})` : ""} on ${typeAt(c, s.depth)} { ${body} }`;
  });
  return [operation, ...fragments].join("\n");
};

// ---------------------------------------------------------------------------
// A case as Coercion.tla's data.

const str = (s) => {
  if (!/^[\x20-\x7e]*$/.test(s) || /["\\]/.test(s)) throw new Error(`a string the cases shouldn't hold: ${JSON.stringify(s)}`);
  return `"${s}"`;
};
const seq = (items) => `<<${items.join(", ")}>>`;
const set = (items) => `{${items.join(", ")}}`;
const bool = (b) => (b ? "TRUE" : "FALSE");
const entry = (key, value) => `Entry(${str(key)}, ${value})`;
const integer = (kind, text) => {
  if (!/^-?(0|[1-9]\d{0,8})$/.test(text)) throw new Error(`not a small integer: ${text}`);
  return `FromInt(${str(kind)}, ${text})`;
};

const typeTla = (node) => {
  const wrappers = [];
  while (node.kind !== "NamedType") {
    wrappers.push(node.kind === "NonNullType" ? "nonNull" : "list");
    node = node.type;
  }
  return `[name |-> ${str(node.name.value)}, wrappers |-> ${seq(wrappers.map(str))}]`;
};
const literal = (node) => {
  switch (node.kind) {
    case "NullValue": return "NullV";
    case "IntValue": return integer("int", node.value);
    case "StringValue": return `Str(${str(node.value)})`;
    case "BooleanValue": return `Bool(${bool(node.value)})`;
    case "EnumValue": return `EnumV(${str(node.value)})`;
    case "Variable": return `VarV(${str(node.name.value)})`;
    case "ListValue": return `ListV(${seq(node.values.map(literal))})`;
    case "ObjectValue": return `ObjV(${set(node.fields.map((f) => entry(f.name.value, literal(f.value))))})`;
    default: throw new Error(`unexpected literal ${node.kind}`);
  }
};
const json = (value) => {
  if (value === null) return "NullV";
  if (typeof value === "string") return `Str(${str(value)})`;
  if (typeof value === "boolean") return `Bool(${bool(value)})`;
  if (typeof value === "number") return integer("number", String(value));
  if (Array.isArray(value)) return `ListV(${seq(value.map(json))})`;
  return `ObjV(${set(Object.entries(value).map(([k, v]) => entry(k, json(v))))})`;
};
const definitionTla = (v) => `Def(${str(v.variable.name.value)}, ${typeTla(v.type)}, ${bool(Boolean(v.defaultValue))}, ${v.defaultValue ? literal(v.defaultValue) : "NullV"})`;
const inputTla = (v) => `Def(${str(v.name.value)}, ${typeTla(v.type)}, ${bool(Boolean(v.defaultValue))}, ${v.defaultValue ? literal(v.defaultValue) : "NullV"})`;

const definitionsOf = (text) => (text ? graphql17.parse(`query (${text}) { a }`, { noLocation: true }).definitions[0].variableDefinitions : []);
const argumentsOf = (text) => (text ? graphql17.parse(`{ a(${text}) }`, { noLocation: true }).definitions[0].selectionSet.selections[0].arguments : []);
const argumentsTla = (text) => set(argumentsOf(text).map((a) => entry(a.name.value, literal(a.value))));

const sdl = graphql17.parse(SDL, { noLocation: true });
const typeDefinitions = new Map(sdl.definitions.map((d) => [d.name.value, d]));
const outputs = (typeName) => new Map(typeDefinitions.get(typeName).fields.map((f) => [f.name.value, f]));

// The schema as Coercion.tla's: its input types, and each field's argument
// definitions by the field's name. Two fields of one name take the same
// arguments.
export const schemaTla = () => {
  const types = ["Int", "Float", "String", "Boolean", "ID"].map((name) => `(${str(name)} :> Scalar)`);
  const fields = new Map();
  for (const d of sdl.definitions) {
    if (d.kind === "EnumTypeDefinition") types.push(`(${str(d.name.value)} :> [kind |-> "enum", values |-> ${set(d.values.map((v) => str(v.name.value)))}, fields |-> <<>>])`);
    if (d.kind === "InputObjectTypeDefinition") types.push(`(${str(d.name.value)} :> [kind |-> "inputObject", values |-> {}, fields |-> ${seq(d.fields.map(inputTla))}])`);
    if (d.kind !== "ObjectTypeDefinition") continue;
    for (const f of d.fields) {
      const text = seq((f.arguments ?? []).map(inputTla));
      if (fields.has(f.name.value) && fields.get(f.name.value) !== text) throw new Error(`two fields named ${f.name.value} take different arguments`);
      fields.set(f.name.value, text);
    }
  }
  return `[types |-> ${types.join(" @@ ")},\n  fields |-> ${[...fields].map(([name, text]) => `(${str(name)} :> ${text})`).join(" @@ ")}]`;
};

// What the kit compares a resolver's arguments by (kit/coerce/judge.mjs):
// each field's arguments and each input object's fields, with their types.
export const inputs = () => {
  const typed = (definitions) => Object.fromEntries((definitions ?? []).map((d) => [d.name.value, graphql17.print(d.type)]));
  const fields = {};
  const inputObjects = {};
  for (const d of sdl.definitions) {
    if (d.kind === "InputObjectTypeDefinition") inputObjects[d.name.value] = typed(d.fields);
    if (d.kind === "ObjectTypeDefinition") for (const f of d.fields) fields[f.name.value] = typed(f.arguments);
  }
  return { fields, inputObjects };
};

// The operation as Coercion.tla's OpAt, with its spreads.
export const operationTla = (c) => {
  let typeName = ROOT[c.type];
  const steps = c.parents.map((key) => {
    let type = outputs(typeName).get(key).type;
    const nonNull = type.kind === "NonNullType";
    if (nonNull) type = type.type;
    const list = type.kind === "ListType";
    const itemNonNull = list && type.type.kind === "NonNullType";
    while (type.kind !== "NamedType") type = type.type;
    typeName = type.name.value;
    return `Step(${str(key)}, ${bool(nonNull)}, ${bool(list)}, ${bool(itemNonNull)})`;
  });
  const returns = outputs(typeName).get(c.field).type;
  const spreads = c.spreads.map((s) => `Spread(${s.depth}, ${seq(definitionsOf(s.definitions).map(definitionTla))}, ${argumentsTla(s.arguments)})`);
  const operation = `OpAt(${str(c.type)}, "", ${seq(definitionsOf(c.variables).map(definitionTla))}, ${seq(steps)}, ${str(c.field)}, ${str(c.field)}, ${bool(returns.kind === "NonNullType")}, ${argumentsTla(c.args)}, <<>>)`;
  return `InSpreads(${operation}, ${seq(spreads)})`;
};

// The argument map a resolver got, as Coercion.tla's coerced values, by the
// types of the field's arguments: an enum value arrives as its name, and a
// list position may hold a value that isn't a list (a variable's value is
// passed on as it is).
const coercedTla = (value, type) => {
  if (value === null) return "NullV";
  if (type.kind === "NonNullType") return coercedTla(value, type.type);
  if (type.kind === "ListType") return Array.isArray(value) ? `ListV(${seq(value.map((v) => coercedTla(v, type.type)))})` : coercedTla(value, type.type);
  const definition = typeDefinitions.get(type.name.value);
  if (definition?.kind === "EnumTypeDefinition") return `EnumV(${str(value)})`;
  if (definition?.kind === "InputObjectTypeDefinition") {
    return `ObjV(${set(Object.entries(value).map(([k, v]) => entry(k, coercedTla(v, definition.fields.find((f) => f.name.value === k).type))))})`;
  }
  return json(value);
};
export const argumentsAsTla = (fieldName, args) => {
  const field = sdl.definitions.flatMap((d) => (d.kind === "ObjectTypeDefinition" ? d.fields : [])).find((f) => f.name.value === fieldName);
  const types = new Map((field.arguments ?? []).map((a) => [a.name.value, a.type]));
  return `ObjV(${set(Object.entries(args).map(([k, v]) => entry(k, coercedTla(v, types.get(k)))))})`;
};

// The request's variables as coerced input.
export const requestTla = (c) => set(Object.entries(c.request).map(([k, v]) => entry(k, json(v))));

// What the evaluating module needs beside Coercion.tla: a coerced value and
// a set of paths as JSON text. An object's entries come in CHOOSE order;
// the reader sorts keys after parsing.
export const JSON_OPERATORS = `RECURSIVE SetToSeq(_), Join(_), JsonOf(_)
SetToSeq(s) == IF s = {} THEN <<>> ELSE LET x == CHOOSE x \\in s : TRUE IN <<x>> \\o SetToSeq(s \\ {x})
Join(strings) ==
  IF strings = <<>> THEN ""
  ELSE IF Len(strings) = 1 THEN Head(strings)
  ELSE Head(strings) \\o "," \\o Join(Tail(strings))
NumberText(v) ==
  IF v.digits = <<>> THEN "0"
  ELSE (IF v.neg THEN "-" ELSE "") \\o DigitString(v.digits, 1) \\o (IF v.exp = 0 THEN "" ELSE "e" \\o ToString(v.exp))
JsonOf(v) ==
  CASE v.kind = "null" -> "null"
    [] v.kind = "number" -> NumberText(v)
    [] v.kind \\in {"string", "enum"} -> "\\"" \\o v.str \\o "\\""
    [] v.kind = "boolean" -> v.str
    [] v.kind = "list" -> "[" \\o Join([i \\in DOMAIN v.items |-> JsonOf(v.items[i])]) \\o "]"
    [] v.kind = "object" -> "{" \\o Join(SetToSeq({"\\"" \\o e.key \\o "\\":" \\o JsonOf(e.value) : e \\in v.entries})) \\o "}"
    [] OTHER -> "?"
PathText(p) == "[" \\o Join([i \\in DOMAIN p |-> ToString(p[i])]) \\o "]"
PathsText(paths) == "[" \\o Join(SetToSeq({PathText(p) : p \\in paths})) \\o "]"`;
