// Writes the vectors of the fragment arguments proposal (graphql-spec#1081)
// for the kit's parse, validate and coerce areas
// (docs/kit/fragment-arguments.md):
//
//   kit/parse/fragment-arguments.json     source texts, each with whether it
//                                         is a document under the proposal's
//                                         grammar: Parser.tla's
//                                         ParseDocumentWith(source, grammar,
//                                         {FragmentArguments})
//   kit/validate/fragment-arguments.json  documents with fragment variables
//                                         and spread arguments, each with
//                                         the rules it breaks:
//                                         Validation.tla's KitCheckRule
//   kit/coerce/fragment-arguments.json    requests whose field is selected
//                                         through spreads with arguments,
//                                         each with what the resolver gets
//                                         or which error is raised:
//                                         Coercion.tla's RespondFrom
//
// They are files of their own, beside each area's vectors.json, because no
// release has the proposal: an adapter is asked them only when it claims
// `fragment-arguments`, and what they find counts under an informational
// check. Every answer is the TLA+ reference's, evaluated by tla-ts.
// graphql-js 17 only parses here (experimentalFragmentArguments), to turn a
// document into the reference's data; each document it parses is also
// given to Parser.tla, which must accept it with the proposal and reject it
// without.
//
// Usage: node scripts/generate-vectors-fragment-arguments.mjs [--check]
//   --check  regenerates the three files and fails if one differs.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as graphql17 from "graphql17";
import * as coerce from "./lib/fragment-arguments-coerce.mjs";
import * as parse from "./lib/fragment-arguments-parse.mjs";
import * as validate from "./lib/fragment-arguments-validate.mjs";
import { obj, printed, runModules, seq, str } from "./lib/tla-eval.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const CHECK = process.argv.includes("--check");
const out = (area) => join(root, `kit/${area}/fragment-arguments.json`);

// The proposal, at the commit the references state (docs/fragment-arguments.md).
const PROPOSAL = {
  name: "fragment-arguments",
  title: "Fragment arguments",
  url: "https://github.com/graphql/graphql-spec/pull/1081",
  commit: "a2ae06090dcbd2aafca725b01e36a96af9c8b56f",
};

const chunked = (items, size) => {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
};
const sortKeys = (value) => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, sortKeys(value[k])]),
  );
};

// ---------------------------------------------------------------------------
// Parser.tla: whether each source is a document of its grammar, with the
// proposal and without it.

const codePoints = (s) => Array.from(s, (c) => c.codePointAt(0));
const parseVerdicts = async (sources) => {
  const SIZE = 400;
  const outputs = await runModules(
    chunked(sources, SIZE).map(
      (chunk) => `Sources == ${seq(chunk.map(({ source, grammar = "executable" }) => `[src |-> <<${codePoints(source).join(",")}>>, g |-> ${str(grammar)}]`))}

ASSUME \\A i \\in DOMAIN Sources :
  PrintT(<<"src", i, ParseDocumentWith(Sources[i].src, Sources[i].g, {FragmentArguments}).ok,
           ParseDocument(Sources[i].src, Sources[i].g).ok>>)
ASSUME PrintT(<<"done", Len(Sources)>>)

EvalInit == vector = 0`,
    ),
    { modules: ["Parser", "Lexer"], extend: "Parser, TLC", init: "EvalInit" },
  );
  const verdicts = new Array(sources.length);
  outputs.forEach((flat, k) => {
    for (const [i, proposed, released] of printed(flat, "src")) verdicts[k * SIZE + i - 1] = { proposed, released };
  });
  // includes, not some: an index tla-ts never printed is a hole, which some skips.
  if (verdicts.includes(undefined)) throw new Error("a source has no verdict from Parser.tla");
  return verdicts;
};

// Every document the other two areas use is the proposal's syntax, and
// only the proposal's: Parser.tla accepts it with the proposal and rejects
// it without. graphql-js 17 parsed it into the reference's data, so this
// also says its experimental parser agrees on each.
const assertProposalSyntax = async (area, texts) => {
  const verdicts = await parseVerdicts(texts.map((source) => ({ source })));
  texts.forEach((text, i) => {
    if (!verdicts[i].proposed) throw new Error(`${area}: Parser.tla rejects a document with the proposal: ${text}`);
    if (verdicts[i].released) throw new Error(`${area}: a document needs no fragment arguments, so it belongs in vectors.json: ${text}`);
  });
};

// ---------------------------------------------------------------------------
// parse

// A string as Parser.tla writes it in a vector: \" and \\ are its only escapes.
const fromTla = (s) => s.replace(/\\(["\\])/g, "$1");

// The production a source's new syntax belongs to, for Parser.tla's own
// vectors, which don't say: a `(` after a fragment's name, or a definition
// that starts with `fragment` and has one before its selection set, is the
// definition's; anything else is a spread's.
const productionOf = (source) => {
  const definition = /(?:^|[}\s"])fragment\b[^{]*\(/.test(source);
  const spread = /\.\.\.[^{}]*\(/.test(source.replace(/fragment\b[^{]*\{/g, "{"));
  return definition && spread ? "FragmentSpread and FragmentDefinition" : definition ? "FragmentDefinition" : "FragmentSpread";
};

const RELEASED_FAMILIES = new Set(["parser-examples", "field-suffixes", "fragment-definitions"]);

const parsePhase = async () => {
  const candidates = [];
  const seen = new Set();
  // No source here holds a lone surrogate, which an adapter may be unable
  // to receive (docs/kit/parse.md): vectors.json asks those.
  const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  const add = (c) => {
    const key = `${c.grammar ?? ""}\u0000${c.source}`;
    if (seen.has(key) || loneSurrogate.test(c.source)) return undefined;
    seen.add(key);
    candidates.push(c);
    return c;
  };

  // Parser.tla's own vectors for the proposal.
  const reference = readFileSync(join(root, "specs/Parser.tla"), "utf8");
  for (const [, grammar, text] of reference.matchAll(/(?:Proposed|NotProposed)\("(\w+)",\s*"((?:[^"\\]|\\.)*)"/g)) {
    const source = fromTla(text);
    add({ family: "reference", production: productionOf(source), source, ...(grammar === "executable" ? {} : { grammar }) });
  }
  if (candidates.length < 30) throw new Error(`found only ${candidates.length} fragment argument vectors in Parser.tla`);

  // The seeds, as written and with a space between their tokens, and each
  // one's neighbours.
  for (const seed of parse.SEEDS) {
    add({ family: "seeds", production: seed.production, source: seed.source, seed: true });
    const spaced = parse.spacedSeed(seed);
    const sibling = add({ family: "seeds", production: seed.production, source: spaced, seed: true }) ?? candidates.find((c) => c.source === spaced && c.grammar === undefined);
    for (const n of parse.neighbours(seed)) add({ family: "edits", production: seed.production, source: n.source, edit: n.edit, of: sibling });
  }

  // September 2026's own vectors, read with the proposal: it only adds
  // syntax, so each keeps its verdict unless it used that syntax.
  const released = JSON.parse(readFileSync(join(root, "kit/parse/vectors.json"), "utf8")).vectors.filter((v) => v.grammar === undefined && !v.probe);
  const releasedVerdicts = await parseVerdicts(released);
  released.forEach((v, i) => {
    if (releasedVerdicts[i].released !== v.expected.ok) throw new Error(`kit/parse/vectors.json: vector ${v.id} isn't Parser.tla's verdict`);
    const changes = releasedVerdicts[i].proposed !== v.expected.ok;
    if (!changes && !RELEASED_FAMILIES.has(v.family)) return;
    add({ family: "released", production: changes ? productionOf(v.source) : "released", source: v.source, septemberVector: v.id });
  });

  const verdicts = await parseVerdicts(candidates);
  candidates.forEach((c, i) => Object.assign(c, verdicts[i]));
  for (const c of candidates) {
    if (c.seed && !(c.proposed && !c.released)) throw new Error(`a seed isn't the proposal's syntax alone: ${c.source}`);
    if (c.released && !c.proposed) throw new Error(`the proposal rejects a September 2026 document: ${c.source}`);
  }
  // An edit that leaves a September 2026 document (`{ ... F }`, say) is
  // that grammar's question with the switch on, like the released family's.
  for (const c of candidates) if (c.released && c.proposed) c.production = "released";
  candidates.forEach((c, i) => void (c.id = `fa-${i + 1}`));
  const vectors = candidates.map((c) => ({
    id: c.id,
    family: c.family,
    production: c.production,
    source: c.source,
    ...(c.grammar ? { grammar: c.grammar } : {}),
    expected: { ok: c.proposed },
    // What September 2026 says of the same source.
    released: c.released,
    ...(c.edit ? { edit: c.edit } : {}),
    ...(c.of && !c.proposed ? { sibling: c.of.id } : {}),
    ...(c.septemberVector !== undefined ? { septemberVector: c.septemberVector } : {}),
  }));
  return {
    text: write({
      source:
        "specs/Parser.tla (ParseDocumentWith(source, grammar, {FragmentArguments})), evaluated by tla-ts; scripts/generate-vectors-fragment-arguments.mjs",
      proposal: PROPOSAL,
      vectors,
    }),
    count: vectors.length,
  };
};

// ---------------------------------------------------------------------------
// validate

// Rules that can't break alone (docs/kit/validate.md, "Limits"): the null
// literal for a required argument, and an input object's unknown or
// missing field.
const TOGETHER = [
  ["RequiredArguments", "ValuesOfCorrectType"],
  ["InputObjectFieldNames", "ValuesOfCorrectType"],
  ["InputObjectRequiredFields", "ValuesOfCorrectType"],
].map((rules) => rules.join("+"));

const WORD = /"(?:[^"\\]|\\.)*"|\.\.\.|[A-Za-z_][A-Za-z0-9_]*|-?\d+(?:\.\d+)?|\S/g;
const distance = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};
const nearest = (c, others) => {
  let best;
  for (const o of others) {
    const d = distance(c.words, o.words);
    if (!best || d < best.d) best = { d, other: o };
  }
  return best?.other;
};

const validationVerdicts = async (schemaTla, documents, expression, sizeOf = 150) => {
  const outputs = await runModules(
    chunked(documents, sizeOf).map(
      (chunk) => `Schema == ${schemaTla}

Docs == ${seq(chunk)}

ASSUME \\A i \\in DOMAIN Docs :
  PrintT(<<"doc", i, ${expression}>>)
ASSUME PrintT(<<"done", Len(Docs)>>)

EvalInit == vector = [group |-> "none", n |-> 0]`,
    ),
    { modules: ["Validation"], init: "EvalInit" },
  );
  const results = new Array(documents.length);
  outputs.forEach((flat, k) => {
    for (const [i, value] of printed(flat, "doc")) results[k * sizeOf + i - 1] = value;
  });
  if (results.includes(undefined)) throw new Error("a document has no verdict from Validation.tla");
  return results;
};
const ALL_RULES = `LET Full == WithIntrospection(Schema)
      violations == [r \\in KitRules |-> KitCheckRule(r, Full, Docs[i])]
  IN [r \\in {x \\in KitRules : violations[x] # {}} |-> violations[r]]`;

const validatePhase = async () => {
  const schema = graphql17.buildSchema(validate.SDL);
  graphql17.assertValidSchema(schema);
  const schemaTla = validate.schemaToTla(graphql17, schema);
  // A family's products also make documents without a fragment variable or
  // a spread argument (`{ ...F }` with `fragment F on Query { echo }`).
  // Those are September 2026's, and vectors.json's business.
  const all = validate.candidates().filter((c) => validate.usesProposal(c.document));
  await assertProposalSyntax(
    "validate",
    all.map((c) => c.text),
  );

  // The sections of the rules, from the reference.
  const [flat] = await runModules([`ASSUME PrintT(<<"sections", Sections>>)\nASSUME PrintT(<<"done">>)\n\nEvalInit == vector = [group |-> "none", n |-> 0]`], {
    modules: ["Validation"],
    init: "EvalInit",
  });
  const sections = { ...printed(flat, "sections")[0][0], IntInputRange: "3.5.1" };

  const verdicts = await validationVerdicts(
    schemaTla,
    all.map((c) => validate.documentToTla(c.document)),
    ALL_RULES,
  );
  all.forEach((c, i) => {
    c.violations = Object.fromEntries(
      Object.entries(obj(verdicts[i]))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([rule, subjects]) => [rule, [...subjects].sort()]),
    );
    c.rules = Object.keys(c.violations);
    c.valid = c.rules.length === 0;
    c.words = c.text.match(WORD);
    if (c.rules.length > 1 && !TOGETHER.includes(c.rules.join("+"))) throw new Error(`a document breaks ${c.rules.join(" and ")}, which no vector should: ${c.text}`);
    if (c.unspecified && !(c.rules.length === 1 && c.rules[0] === "FieldSelectionMerging")) throw new Error(`an unspecified document isn't what its note says: ${c.text}`);
  });

  // Pairs: an invalid document's sibling is the nearest valid document
  // among those its families make that need no capability it doesn't need
  // itself, so that whoever is asked the one is asked the other. A valid
  // document is filed under the rule most of the invalid documents it is
  // the sibling of break, or its nearest invalid neighbour's.
  const needs = (c) => [...(/@(?:once|mark)\b/.test(c.text) ? ["custom-directives"] : []), ...(/\bjson:/.test(c.text) ? ["custom-scalar-literals"] : [])];
  const inFamilyOf = (c) => all.filter((o) => o.families.some((f) => c.families.includes(f)));
  for (const c of all.filter((x) => !x.valid && !x.unspecified)) {
    const valid = inFamilyOf(c).filter((o) => o.valid);
    c.sibling = nearest(c, valid.filter((o) => needs(o).every((n) => needs(c).includes(n)))) ?? nearest(c, valid);
    if (!c.sibling) throw new Error(`an invalid document has no valid sibling in its families: ${c.text}`);
    (c.sibling.partners ??= []).push(c);
  }
  for (const c of all.filter((x) => x.valid)) {
    const counts = Map.groupBy(c.partners ?? [], (p) => p.rules[0]);
    const most = [...counts].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    c.rule = most ?? nearest(c, inFamilyOf(c).filter((o) => !o.valid && !o.unspecified))?.rules[0] ?? validate.FAMILY_RULE[c.family];
  }
  const counters = new Map();
  const nextId = (key) => {
    counters.set(key, (counters.get(key) ?? 0) + 1);
    return `FA-${key}-${counters.get(key)}`;
  };
  for (const c of all) c.id = c.valid ? nextId(`${c.rule}-valid`) : nextId(c.rules[0]);

  // A custom directive the schema's SDL declares, and a literal given to a
  // custom scalar: what a service may or may not provide (docs/kit/validate.md).
  const requires = needs;
  const vectors = all.map((c) => ({
    id: c.id,
    spec: (c.valid ? [c.rule] : c.rules).map((rule) => sections[rule]),
    family: c.family,
    rule: c.valid ? c.rule : c.rules[0],
    schema: validate.SCHEMA_NAME,
    document: c.text,
    expected: { valid: c.valid },
    ...(c.valid ? {} : { violations: c.violations }),
    ...(c.sibling ? { siblings: [c.sibling.id] } : {}),
    ...(requires(c).length ? { requires: requires(c) } : {}),
    ...(c.unspecified ? { unspecified: c.unspecified.why, readings: c.unspecified.readings } : {}),
  }));
  const used = new Set(vectors.flatMap((v) => [v.rule, ...Object.keys(v.violations ?? {})]));
  return {
    text: write({
      source: "specs/Validation.tla (KitCheckRule, every rule on every document), evaluated by tla-ts; scripts/generate-vectors-fragment-arguments.mjs",
      proposal: PROPOSAL,
      schemas: { [validate.SCHEMA_NAME]: validate.SDL },
      rules: Object.fromEntries(Object.entries(sections).filter(([rule]) => used.has(rule))),
      vectors,
    }),
    count: vectors.length,
  };
};

// ---------------------------------------------------------------------------
// coerce

const paths = (list) =>
  list
    .map((p) => [JSON.stringify(p), p])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, p]) => p);

const coercePhase = async () => {
  const cases = coerce.CASES.map((c) => ({ ...c, document: coerce.documentOf(c) }));
  const texts = new Set();
  for (const c of cases) {
    const key = `${c.document}\u0000${JSON.stringify(c.request)}`;
    if (texts.has(key)) throw new Error(`two coerce cases are the same request: ${c.document}`);
    texts.add(key);
  }
  await assertProposalSyntax(
    "coerce",
    cases.map((c) => c.document),
  );

  const [flat] = await runModules(
    [
      `Schema == ${coerce.schemaTla()}

${coerce.JSON_OPERATORS}

Ops == ${seq(cases.map(coerce.operationTla))}
Requests == ${seq(cases.map(coerce.requestTla))}

ASSUME \\A i \\in DOMAIN Ops :
  LET op == Ops[i]
      outcome == RespondFrom(Schema, op, Requests[i], "stream")
      depth == IF outcome.kind = "spreadError" THEN SpreadErrorDepth(Schema, op, Requests[i]) ELSE 0
  IN PrintT(<<"case", i, outcome.kind,
              IF outcome.kind = "resolved" THEN JsonOf(outcome.args) ELSE "",
              JsonOf(DataOf(op, FALSE)), JsonOf(DataOf(op, TRUE)), PathsText(Positions(op)),
              depth,
              IF outcome.kind = "spreadError" THEN JsonOf(SpreadErrorData(op, depth)) ELSE "",
              IF outcome.kind = "spreadError" THEN PathsText(SpreadErrorPositions(op, depth)) ELSE "",
              SourceCalled(Schema, Given(TRUE, FALSE, <<op>>), NoName, Requests[i])>>)
ASSUME PrintT(<<"done", Len(Ops)>>)

EvalInit == section = "scalar"`,
    ],
    { modules: ["Coercion"], init: "EvalInit" },
  );
  const answers = printed(flat, "case");
  if (answers.length !== cases.length) throw new Error(`read ${answers.length} answers for ${cases.length} coerce cases`);
  const read = (text) => sortKeys(JSON.parse(text));
  for (const [i, kind, args, value, error, positions, depth, spreadData, spreadPositions, sourceCalled] of answers) {
    const c = cases[i - 1];
    c.sourceCalled = sourceCalled;
    if (sourceCalled && kind !== "resolved" && c.parents.length === 0) throw new Error(`a source stream for a root field whose arguments the reference doesn't give: ${c.document}`);
    if (kind === "resolved") c.expected = { outcome: "value", arguments: read(args), data: read(value), paths: paths(read(positions)) };
    else if (kind === "fieldError") c.expected = { outcome: "field-error", data: read(error), paths: paths(read(positions)) };
    else if (kind === "spreadError") c.expected = { outcome: "spread-error", depth, data: read(spreadData), paths: paths(read(spreadPositions)) };
    else if (kind === "requestError") c.expected = { outcome: "request-error" };
    else throw new Error(`unexpected outcome ${kind} for ${c.document}`);
  }

  // Whether each document is valid, by Validation.tla, against the same
  // schema: an adapter that validates before it executes is asked only the
  // valid ones.
  const schema = graphql17.buildSchema(coerce.SDL);
  graphql17.assertValidSchema(schema);
  const valid = await validationVerdicts(
    validate.schemaToTla(graphql17, schema),
    cases.map((c) => validate.documentToTla(validate.parse(c.document))),
    "IsValid(Schema, Docs[i])",
  );

  const vectors = cases.map((c, i) => {
    const requires = [
      ...(c.parents.length ? ["nested-fields"] : []),
      ...(c.type === "subscription" ? ["subscription-source"] : []),
      ...(valid[i] ? [] : ["unvalidated"]),
    ];
    return {
      id: `coerce-fa-${String(i + 1).padStart(4, "0")}`,
      family: c.family,
      note: c.note,
      document: c.document,
      variables: JSON.stringify(c.request),
      field: c.field,
      // A subscription's source stream: whether it is created, and for
      // which root field with which arguments. Coercion.tla gives a root
      // field with fields below it no arguments.
      ...(c.type === "subscription"
        ? {
            subscribe: "stream",
            sourceCalled: c.sourceCalled,
            ...(c.sourceCalled ? { sourceCall: { field: c.parents[0] ?? c.field, arguments: c.parents.length ? {} : c.expected.arguments } } : {}),
          }
        : {}),
      valid: valid[i],
      ...(requires.length ? { requires } : {}),
      expected: c.expected,
    };
  });
  return {
    text: write({
      source: "specs/Coercion.tla (RespondFrom, DataOf, Positions, SpreadErrorData, SpreadErrorPositions, SourceCalled) and specs/Validation.tla (IsValid), evaluated by tla-ts; scripts/generate-vectors-fragment-arguments.mjs",
      proposal: PROPOSAL,
      schema: coerce.SDL,
      inputs: coerce.inputs(),
      vectors,
    }),
    count: vectors.length,
  };
};

// ---------------------------------------------------------------------------

// One vector per line, as the areas' vectors.json files are written.
function write({ vectors, ...head }) {
  const lines = Object.entries(head).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return `{${lines.join(",\n")},\n"vectors": [\n${vectors.map((v) => JSON.stringify(v)).join(",\n")}\n]}\n`;
}

const started = Date.now();
let stale = 0;
for (const [area, phase] of [
  ["parse", parsePhase],
  ["validate", validatePhase],
  ["coerce", coercePhase],
]) {
  const { text, count } = await phase();
  const path = out(area);
  if (CHECK) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== text) {
      console.error(`✗ kit/${area}/fragment-arguments.json is out of date; run node scripts/generate-vectors-fragment-arguments.mjs`);
      stale++;
    } else console.log(`✓ kit/${area}/fragment-arguments.json is up to date (${count} vectors)`);
  } else {
    writeFileSync(path, text);
    console.log(`wrote kit/${area}/fragment-arguments.json: ${count} vectors`);
  }
}
console.log(`  ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(stale ? 1 : 0);
