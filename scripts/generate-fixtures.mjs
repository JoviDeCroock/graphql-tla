// Turns each fixtures/<id>.graphql (a schema plus one query and its
// fragments) into data the specs can read:
//
//   specs/lib/fixtures.ts  for the executor in specs/execution.ts (without
//                          the fixtures that use @defer or @stream)
//   specs/Fixtures.tla     for the hand-written reference in specs/Reference.tla
//
// Both are generated from the same parsed document, so the executor and the
// reference agree on their input without sharing any code.
//
// A fixture's header comments may set:
//   # variables: { "name": true }   values for the operation's variables
//   # variants: { "on": { "name": true }, "off": { "name": false } }
//                                   run the fixture once per entry, with
//                                   these values over `variables`, as the
//                                   fixtures <file>_on and <file>_off
//   # maxListLength: 2              the longest list a resolver may return
// A fixture may use fragment arguments (graphql-spec#1081): Boolean fragment
// variables, and spread arguments that are true, false, null or a variable.
// That is all @skip and @include can read, and field arguments aren't part
// of this data.
// A fixture may also use @defer and @stream (the incremental delivery
// proposal, graphql-spec#1110): in a query, each with a label no other has
// (at most one @defer and one @stream may go without), an `if` that is
// true, false or a variable, and for @stream a literal initialCount of 0 or
// more.
// The kit also reads `# invalidResults: true` and `# spec: 6.3.2, 3.8` (the
// sections a fixture exercises, for the conformance sheet). kit/fixtures.mjs
// expands variants the same way (fixtureVariants), so a variant is an
// ordinary fixture everywhere: in the kit, the reference and the executor.
//
// Usage: node scripts/generate-fixtures.mjs [--check]

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PARSE_OPTIONS, fixtureVariants } from "../kit/fixtures.mjs";
import {
  Kind,
  buildASTSchema,
  isEnumType,
  isInterfaceType,
  isObjectType,
  isScalarType,
  isUnionType,
  parse,
} from "graphql17";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const fixturesDir = join(root, "fixtures");

// ---------------------------------------------------------------------------
// Reading a fixture into plain data

const typeRef = (node) =>
  node.kind === Kind.NON_NULL_TYPE
    ? { ...typeRef(node.type), wrappers: ["nonNull", ...typeRef(node.type).wrappers] }
    : node.kind === Kind.LIST_TYPE
      ? { ...typeRef(node.type), wrappers: ["list", ...typeRef(node.type).wrappers] }
      : { name: node.name.value, wrappers: [] };

const ABSENT = { kind: "absent", value: false, variable: "" };

// A directive's `if` argument: ABSENT without one.
const condition = (found) => {
  const arg = found.arguments.find((a) => a.name.value === "if")?.value;
  if (!arg) return ABSENT;
  return arg.kind === Kind.VARIABLE
    ? { kind: "variable", value: false, variable: arg.name.value }
    : { kind: "literal", value: arg.value, variable: "" };
};

const directive = (node, name) => {
  const found = node.directives?.find((d) => d.name.value === name);
  return found ? condition(found) : ABSENT;
};

// @defer and @stream (the incremental delivery proposal, graphql-spec#1110).
// `if` is ABSENT when the argument isn't given (its default is true), and
// `label` is "" without one. A label is a string literal ("Defer And Stream
// Directive Labels Are Unique": "label must not be a variable"), and the
// specs read only a literal initialCount.
const NO_DEFER = { present: false, if: ABSENT, label: "" };
const NO_STREAM = { present: false, if: ABSENT, label: "", initialCount: 0 };

const labelOf = (file, found) => {
  const arg = found.arguments.find((a) => a.name.value === "label")?.value;
  if (!arg || arg.kind === Kind.NULL) return "";
  if (arg.kind !== Kind.STRING || arg.value === "") throw new Error(`${file}: the label of @${found.name.value} must be a string that isn't empty`);
  return arg.value;
};

const deferOf = (file, node) => {
  const found = node.directives?.find((d) => d.name.value === "defer");
  if (!found) return NO_DEFER;
  if (node.kind === Kind.FIELD) throw new Error(`${file}: @defer on the field ${node.name.value}`);
  return { present: true, if: condition(found), label: labelOf(file, found) };
};

const streamOf = (file, node) => {
  const found = node.directives?.find((d) => d.name.value === "stream");
  if (!found) return NO_STREAM;
  if (node.kind !== Kind.FIELD) throw new Error(`${file}: @stream on a fragment`);
  const count = found.arguments.find((a) => a.name.value === "initialCount")?.value;
  if (count && (count.kind !== Kind.INT || Number(count.value) < 0)) {
    throw new Error(`${file}: the initialCount of @stream on ${node.name.value} must be an integer literal of 0 or more`);
  }
  return { present: true, if: condition(found), label: labelOf(file, found), initialCount: count ? Number(count.value) : 0 };
};

// A Boolean value as the specs hold it: "true", "false" or "null".
const booleanText = (file, node, where) => {
  if (node.kind === Kind.BOOLEAN) return String(node.value);
  if (node.kind === Kind.NULL) return "null";
  throw new Error(`${file}: ${where} must be true, false or null: the specs model only Boolean fragment variables`);
};

// A fragment spread's arguments (the fragment arguments proposal): each a
// literal, or a variable of the scope the spread is in.
const spreadArguments = (file, node) =>
  (node.kind === Kind.FRAGMENT_SPREAD ? (node.arguments ?? []) : []).map((argument) =>
    argument.value.kind === Kind.VARIABLE
      ? { name: argument.name.value, kind: "variable", value: "", variable: argument.value.name.value }
      : {
          name: argument.name.value,
          kind: "literal",
          value: booleanText(file, argument.value, `...${node.name.value}(${argument.name.value}:)`),
          variable: "",
        },
  );

// A fragment's variable definitions (the same proposal).
const fragmentVariables = (file, definition) =>
  (definition.variableDefinitions ?? []).map((v) => {
    const name = v.variable.name.value;
    const nonNull = v.type.kind === Kind.NON_NULL_TYPE;
    const named = nonNull ? v.type.type : v.type;
    if (named.kind !== Kind.NAMED_TYPE || named.name.value !== "Boolean") {
      throw new Error(`${file}: $${name} of ${definition.name.value} isn't Boolean or Boolean!: the specs model only Boolean fragment variables`);
    }
    return {
      name,
      nonNull,
      hasDefault: v.defaultValue !== undefined,
      default: v.defaultValue ? booleanText(file, v.defaultValue, `the default of $${name}`) : "",
    };
  });

const selections = (file, selectionSet) =>
  (selectionSet?.selections ?? []).map((node) => ({
    kind:
      node.kind === Kind.FIELD
        ? "field"
        : node.kind === Kind.INLINE_FRAGMENT
          ? "inlineFragment"
          : "fragmentSpread",
    name: node.kind === Kind.INLINE_FRAGMENT ? "" : node.name.value,
    alias: node.alias?.value ?? "",
    typeCondition: node.typeCondition?.name.value ?? "",
    skip: directive(node, "skip"),
    include: directive(node, "include"),
    arguments: spreadArguments(file, node),
    defer: deferOf(file, node),
    stream: streamOf(file, node),
    selectionSet: selections(file, node.selectionSet),
  }));

const readFixture = (file) =>
  fixtureVariants(basename(file, ".graphql"), readFileSync(join(fixturesDir, file), "utf8")).map(
    ({ id, variables }) => readVariant(file, id, variables),
  );

const readVariant = (file, id, headerVariables) => {
  const text = readFileSync(join(fixturesDir, file), "utf8");
  const document = parse(text, PARSE_OPTIONS);
  const definitions = document.definitions.filter(
    (d) => d.kind !== Kind.OPERATION_DEFINITION && d.kind !== Kind.FRAGMENT_DEFINITION,
  );
  const schema = buildASTSchema({ kind: Kind.DOCUMENT, definitions });
  const operations = document.definitions.filter((d) => d.kind === Kind.OPERATION_DEFINITION);
  if (operations.length !== 1) throw new Error(`${file}: expected exactly one operation`);
  const operation = operations[0];

  const header = (key) => text.match(new RegExp(`^# ${key}: (.*)$`, "m"))?.[1];
  const variables = { ...headerVariables };
  for (const definition of operation.variableDefinitions ?? []) {
    const name = definition.variable.name.value;
    if (!Object.hasOwn(variables, name) && definition.defaultValue) {
      variables[name] = definition.defaultValue.value;
    }
    if (!Object.hasOwn(variables, name)) throw new Error(`${file}: no value for $${name}: the specs model an operation's variables as Booleans that have a value`);
    if (typeof variables[name] !== "boolean") throw new Error(`${file}: $${name} is ${JSON.stringify(variables[name])}: the specs model an operation's variables as Booleans that have a value`);
  }

  const types = {};
  for (const type of Object.values(schema.getTypeMap())) {
    if (type.name.startsWith("__")) continue;
    if (!isObjectType(type) && !isInterfaceType(type) && !isUnionType(type) && !isScalarType(type) && !isEnumType(type)) {
      throw new Error(`${file}: ${type.name} is a kind of type the specs don't model`);
    }
    // The specs treat an enum as a scalar: both are leaf types, and leaf
    // values are abstracted away. The kit checks the values themselves.
    const leaf = isScalarType(type) || isEnumType(type);
    const fields = {};
    if (!leaf && !isUnionType(type)) {
      for (const field of Object.values(type.getFields())) fields[field.name] = typeRef(field.astNode.type);
    }
    types[type.name] = {
      kind: isObjectType(type)
        ? "object"
        : isInterfaceType(type)
          ? "interface"
          : isUnionType(type)
            ? "union"
            : "scalar",
      fields,
      possibleTypes: isObjectType(type)
        ? [type.name]
        : leaf
          ? []
          : schema.getPossibleTypes(type).map((t) => t.name).sort(),
    };
  }

  const fragments = {};
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.FRAGMENT_DEFINITION) continue;
    fragments[definition.name.value] = {
      typeCondition: definition.typeCondition.name.value,
      variableDefinitions: fragmentVariables(file, definition),
      selectionSet: selections(file, definition.selectionSet),
    };
  }

  // Coercing a spread's arguments can raise an execution error. Under a
  // field, the error is that field's. In the root selection set there is no
  // field for it to be: the proposal makes data null, with an error that
  // has no path (docs/fragment-arguments.md). Reference.tla states that,
  // but the executor in specs/execution.ts doesn't model it, so no fixture
  // may get there: the root selection set must not reach a fragment with
  // variables except through a field. The kit's coerce vectors grade it.
  const reached = new Set();
  const rootFragments = (list) => {
    for (const selection of list) {
      if (selection.kind === "inlineFragment") rootFragments(selection.selectionSet);
      if (selection.kind !== "fragmentSpread" || reached.has(selection.name)) continue;
      reached.add(selection.name);
      rootFragments(fragments[selection.name]?.selectionSet ?? []);
    }
  };
  const rootSelections = selections(file, operation.selectionSet);
  rootFragments(rootSelections);
  for (const name of reached) {
    if ((fragments[name]?.variableDefinitions ?? []).length > 0) {
      throw new Error(`${file}: the root selection set spreads ${name}, which defines variables; spread it under a field instead`);
    }
  }

  // @defer and @stream: the specs tell two of them apart by label, and a
  // pending notice from its directive by label and path, so every label is
  // unique ("Defer And Stream Directive Labels Are Unique") and at most one
  // @defer and one @stream has none. They model them in queries only.
  const incremental = [];
  const directivesIn = (list) => {
    for (const selection of list) {
      if (selection.defer.present) incremental.push(`defer:${selection.defer.label}`);
      if (selection.stream.present) incremental.push(`stream:${selection.stream.label}`);
      directivesIn(selection.selectionSet);
    }
  };
  directivesIn(rootSelections);
  for (const fragment of Object.values(fragments)) directivesIn(fragment.selectionSet);
  const labels = incremental.map((d) => d.slice(d.indexOf(":") + 1)).filter(Boolean);
  if (new Set(labels).size !== labels.length) throw new Error(`${file}: two @defer or @stream directives share a label`);
  if (new Set(incremental).size !== incremental.length) throw new Error(`${file}: more than one @defer, or more than one @stream, without a label`);
  if (incremental.length > 0 && operation.operation !== "query") {
    throw new Error(`${file}: @defer and @stream in a ${operation.operation}; the specs model them in queries only`);
  }
  if (incremental.length > 0 && (operation.directives ?? []).some((d) => d.name.value === "experimental_disableErrorPropagation")) {
    throw new Error(`${file}: @defer and @stream without error propagation; the specs don't model the two together`);
  }

  // A fixture's failures count under one informational check
  // (kit/execution/outside.mjs), and none says both of fragment arguments
  // and error propagation off.
  const usesFragmentArguments =
    Object.values(fragments).some((f) => (f.variableDefinitions ?? []).length > 0) || /\.\.\.\s*[_A-Za-z][_0-9A-Za-z]*\s*\(/.test(text.replace(/#.*$/gm, ""));
  if (usesFragmentArguments && (operation.directives ?? []).some((d) => d.name.value === "experimental_disableErrorPropagation")) {
    throw new Error(`${file}: fragment arguments with error propagation off: no informational check covers the two together`);
  }

  return {
    id,
    incremental: incremental.length > 0,
    data: {
      schema: {
        query: schema.getQueryType()?.name ?? "",
        mutation: schema.getMutationType()?.name ?? "",
        subscription: schema.getSubscriptionType()?.name ?? "",
        types,
      },
      operationType: operation.operation,
      operation: rootSelections,
      fragments,
      variables,
      maxListLength: Number(header("maxListLength") ?? 2),
      errorPropagation: !(operation.directives ?? []).some(
        (d) => d.name.value === "experimental_disableErrorPropagation",
      ),
      invalidResults: header("invalidResults") === "true",
    },
  };
};

// ---------------------------------------------------------------------------
// Printing: maps are JS objects, sets are arrays under `possibleTypes`.

const MAPS = new Set(["types", "fields", "fragments", "variables"]);
const SETS = new Set(["possibleTypes"]);
// Records that print on one line though they hold a record (`if`).
const INLINE = new Set(["defer", "stream"]);
const pad = (depth) => "  ".repeat(depth);
// Small records with only simple values print on one line.
const isFlat = (value) =>
  Object.entries(value).every(
    ([k, v]) =>
      !MAPS.has(k) &&
      (typeof v !== "object" || (Array.isArray(v) && v.every((x) => typeof x !== "object"))),
  );

const toTs = (value, key, depth) => {
  if (MAPS.has(key)) {
    const valueType = { types: "TypeDef", fields: "TypeRef", fragments: "Fragment", variables: "boolean" }[key];
    const entries = Object.entries(value);
    if (entries.length === 0) return `new Map<string, ${valueType}>()`;
    return `new Map<string, ${valueType}>([\n${entries
      .map(([k, v]) => `${pad(depth + 1)}[${JSON.stringify(k)}, ${toTs(v, "", depth + 1)}],`)
      .join("\n")}\n${pad(depth)}])`;
  }
  if (SETS.has(key)) return `new Set<string>(${JSON.stringify(value)})`;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    if (value.every((v) => typeof v !== "object")) return JSON.stringify(value);
    return `[\n${value.map((v) => `${pad(depth + 1)}${toTs(v, "", depth + 1)},`).join("\n")}\n${pad(depth)}]`;
  }
  if (typeof value === "object" && (isFlat(value) || INLINE.has(key))) {
    return `{ ${Object.entries(value).map(([k, v]) => `${k}: ${toTs(v, k, depth)}`).join(", ")} }`;
  }
  if (typeof value === "object") {
    return `{\n${Object.entries(value)
      .map(([k, v]) => `${pad(depth + 1)}${k}: ${toTs(v, k, depth + 1)},`)
      .join("\n")}\n${pad(depth)}}`;
  }
  return JSON.stringify(value);
};

const toTla = (value, key, depth) => {
  if (MAPS.has(key)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "<<>>";
    return `(\n${entries
      .map(([k, v]) => `${pad(depth + 1)}(${JSON.stringify(k)} :> ${toTla(v, "", depth + 1)})`)
      .join(" @@\n")}\n${pad(depth)})`;
  }
  if (SETS.has(key)) return `{${value.map((v) => JSON.stringify(v)).join(", ")}}`;
  if (Array.isArray(value)) {
    if (value.length === 0) return "<<>>";
    if (value.every((v) => typeof v !== "object")) return `<<${value.map((v) => toTla(v, "", depth)).join(", ")}>>`;
    return `<<\n${value.map((v) => `${pad(depth + 1)}${toTla(v, "", depth + 1)}`).join(",\n")}\n${pad(depth)}>>`;
  }
  if (typeof value === "object" && (isFlat(value) || INLINE.has(key))) {
    return `[${Object.entries(value).map(([k, v]) => `${k} |-> ${toTla(v, k, depth)}`).join(", ")}]`;
  }
  if (typeof value === "object") {
    return `[\n${Object.entries(value)
      .map(([k, v]) => `${pad(depth + 1)}${k} |-> ${toTla(v, k, depth + 1)}`)
      .join(",\n")}\n${pad(depth)}]`;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return JSON.stringify(value);
};

// ---------------------------------------------------------------------------

const fixtures = readdirSync(fixturesDir)
  .filter((f) => f.endsWith(".graphql"))
  .sort()
  .flatMap(readFixture);

const note = "Generated by scripts/generate-fixtures.mjs from fixtures/*.graphql. Don't edit.";

// The executor in specs/execution.ts ignores @defer and @stream, as the
// proposal lets a service do, so to it a fixture that uses them is an
// ordinary query that exercises nothing its other fixtures don't. It runs
// the rest. The reference has every fixture: specs/IncrementalIgnored.tla
// checks, on all of them, that ignoring the directives is September 2026.
const executed = fixtures.filter((f) => !f.incremental);

const ts = `// ${note}
import type { Fixture, Fragment, TypeDef, TypeRef } from "./graphql";

export type FixtureId = ${executed.map((f) => JSON.stringify(f.id)).join(" | ")};

export const FIXTURES: Record<FixtureId, Fixture> = {
${executed.map((f) => `  ${f.id}: ${toTs(f.data, "", 1)},`).join("\n")}
};
`;

const tla = `\\* ${note}
---- MODULE Fixtures ----
EXTENDS TLC

Fixtures == [
${fixtures.map((f) => `  ${f.id} |-> ${toTla(f.data, "", 1)}`).join(",\n")}
]
====
`;

const outputs = [
  [join(root, "specs/lib/fixtures.ts"), ts],
  [join(root, "specs/Fixtures.tla"), tla],
];

if (process.argv.includes("--check")) {
  const stale = outputs.filter(([path, text]) => {
    try {
      return readFileSync(path, "utf8") !== text;
    } catch {
      return true;
    }
  });
  for (const [path] of stale) console.error(`${path} is out of date: run npm run fixtures`);
  process.exit(stale.length === 0 ? 0 : 1);
}
for (const [path, text] of outputs) writeFileSync(path, text);
console.log(`Wrote ${fixtures.length} fixtures: ${fixtures.map((f) => f.id).join(", ")}`);
