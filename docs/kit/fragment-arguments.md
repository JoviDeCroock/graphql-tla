# Fragment arguments in parse, validate and coerce

The fragment arguments proposal ([graphql-spec#1081](https://github.com/graphql/graphql-spec/pull/1081)) lets a fragment define variables and a fragment spread give them values: `fragment F($x: Int = 1) on T { … }` and `...F(x: 2)`. No release has it. [docs/fragment-arguments.md](../fragment-arguments.md) says how the references state it, which readings they take and where the proposal's text leaves a gap. This page is about how the kit asks an implementation about it in three areas:

- **`parse`:** does it accept exactly the sources the proposal's grammar accepts?
- **`validate`:** does it accept exactly the documents that break none of the proposal's rules?
- **`coerce`:** does a field inside a fragment get the arguments the proposal's coercion gives, and does a spread whose arguments can't be coerced fail where the reference says?

Execution has fixtures of its own for the proposal ([conformance.md](../conformance.md#fragment-arguments)).

The edition the kit grades stays September 2026. Nothing here can fail a run or a check that cites a section, and an adapter that doesn't claim the proposal is asked exactly what it was asked before.

## The capability and the switch

An adapter that claims `fragment-arguments` is asked the proposal's vectors in each of `parse`, `validate` and `coerce` that it also claims. It is one capability, the one execution uses: an implementation that parses the proposal's syntax but has no validation rules for it still claims it, and its report then says which rules aren't enforced.

Each of those requests carries `"fragmentArguments": true`:

```json
{"type":"parse","id":12,"source":"{...F(a: 1)}","fragmentArguments":true}
{"type":"validate","id":13,"schema":"type Query { … }","document":"{ ...F(x: 1) }\nfragment F($x: Int) on Query { echo(int: $x) }","fragmentArguments":true}
{"type":"coerce","id":14,"schema":"type Query { … }","document":"query { ...F1(x: 1) }\nfragment F1($x: Int) on Query { int(v: $x) }","variables":"{}","fragmentArguments":true}
```

Read such a request with the proposal: for graphql-js 17 that is `parse(source, { experimentalFragmentArguments: true })`. Read every other request as before. The switch is on the request and not implied by the capability because a spread with arguments is a syntax error in September 2026, and `parse`'s other vectors go on asking that: two of them (`fragment F($a: Int) on T {a}` is one) are rejected by September 2026 and accepted with the proposal. An adapter that switched the proposal on for every request would fail those.

The result is the area's own: `{"ok": …}`, `{"valid": …}`, or the response and the resolver calls. A crash is an `error` answer, as for any vector.

Execution has no switch. Its fixtures are valid documents, and only an adapter with the capability is sent one that uses the proposal's syntax.

## What a report shows

Each of the three areas has one more check, `fragmentArguments`, at INFO, with no section and `"requires": ["fragment-arguments"]`:

- without the capability no vector is asked, and the check is `untested`;
- with it, `cases` is the number of proposal vectors graded and `failing` the number that got a wrong answer or crashed. A failing INFO check never fails a run, with `--strict` or without.

Every finding from these vectors names only this check, and its summary starts "with fragment arguments". A crash is a finding with `"kind": "crash"`, under the same check: a document of the proposal isn't an input September 2026 defines, so a crash on one breaks no released sentence. An answer that isn't in the area's result format (no boolean `ok` or `valid`, no `response`) is the adapter's problem, as it is for any vector: it counts in `adapterProblems` and fails the run.

`provenance.vectors` stays the number of September 2026's vectors. What was asked of the proposal is in `provenance.outside`: `{"fragment-arguments": {"vectors": 890, "graded": 890}}`, with `skipped` where a vector needed another capability. `cases.submitted` counts both.

The vectors are in files of their own, `kit/<area>/fragment-arguments.json`, beside each area's `vectors.json`, which doesn't change. [`scripts/generate-vectors-fragment-arguments.mjs`](../../scripts/generate-vectors-fragment-arguments.mjs) writes all three from the TLA+ references, and `--check` (part of `npm run check:vectors`) fails if one is out of date. graphql-js 17 only parses there, to turn a document into the reference's data, and each document it parses is also given to `Parser.tla`, which must accept it with the proposal and reject it without.

## Parse

[`kit/parse/fragment-arguments.json`](../../kit/parse/fragment-arguments.json) holds 890 sources, 114 accepted and 776 rejected. Each verdict is `ParseDocumentWith(source, grammar, {FragmentArguments})` in [`Parser.tla`](../../specs/Parser.tla). A vector names the production its new syntax belongs to, `FragmentSpread` or `FragmentDefinition`, and carries `released`, what September 2026 says of the same source.

| Family | Vectors | What it is |
| --- | --- | --- |
| `reference` | 33 | `Parser.tla`'s own vectors for the proposal: arguments before directives, variables before the type condition, `...F()` and `fragment F() on T` (rejected: `Arguments` and `VariablesDefinition` need one entry), a variable in a default (rejected: a default is constant), arguments on an inline fragment (rejected). Three name a `grammar` and need `parse-sdl`. |
| `seeds` | 18 | Twelve documents that use the syntax, as written and with a space between their tokens. All are accepted, and all are rejected by September 2026. |
| `edits` | 676 | Each seed with one token of the new syntax deleted or swapped with the next; for the two shortest seeds (`{...F(a: 1)}` and `fragment F($a: Int) on T {a}`), also every token of a pool of 13 put in its place or before it. 642 are rejected, each with the seed as its accepted `sibling`. |
| `released` | 163 | September 2026's own vectors about fragments and fields, asked with the switch on. The proposal only adds syntax, so 162 keep their verdict; one is accepted only with the proposal. They catch a proposal mode that breaks September 2026's grammar. |

A wrong answer counts toward one finding by production and verdict: "with fragment arguments, accepts what the proposal's grammar rejects (FragmentSpread)", or for the `released` family "with fragment arguments switched on, rejects a September 2026 document, which the proposal leaves as it is". 60 vectors have a verdict the proposal changes, so a parser that ignores the switch gets exactly those wrong.

A proposal source is asked once, with the switch on. What September 2026 says of it is a September 2026 question, which `vectors.json` asks of everyone.

## Validate

[`kit/validate/fragment-arguments.json`](../../kit/validate/fragment-arguments.json) holds 604 documents over one schema, 175 valid and 429 invalid. `Validation.tla` evaluates every rule on every document, as for `vectors.json`. They come from twelve families in [`scripts/lib/fragment-arguments-validate.mjs`](../../scripts/lib/fragment-arguments-validate.mjs): one per rule the proposal changes, and one of three longer documents that use everything at once.

| Rule | What the family varies |
| --- | --- |
| §5.3.2 Field Selection Merging | two spreads of one fragment with the same and with different arguments: in one set, in an inline fragment, in a fragment the set visits, under two fields that merge and under two that don't, under different parent types; fields that read one fragment variable through the same spread, through two, and beside the operation's variable of that name; fragments that forward a variable |
| §5.4.1 Argument Names | a spread's arguments against the variables its fragment defines, and against a fragment that defines none |
| §5.4.2 Argument Uniqueness | an argument given twice to a spread |
| §5.4.3 Required Arguments | a Non-Null fragment variable, with and without a default, given, left out and given `null` |
| §5.6.1 Values of Correct Type | 14 literals against 8 variable types, as a spread's argument and as the variable's default |
| §5.7.2 Directives Are in Valid Locations | directives on a fragment's variable definition, on a spread with arguments and on the fragment definition |
| §5.8.1 Variable Uniqueness | a fragment variable defined twice; the same name on an operation and a fragment, and on two fragments |
| §5.8.2 Variables Are Input Types | a fragment variable of an output type |
| §5.8.3 All Variable Uses Defined | a variable used in a fragment that defines it, that doesn't, and in a fragment spread inside one that does |
| §5.8.4 All Variables Used | a fragment variable never used, used only in a spread's argument, only in a directive, and only in a directive on the fragment definition itself; an operation variable hidden by the fragment's |
| §5.8.5 All Variable Usages Are Allowed | 12 fragment variable types in 9 positions; an operation's or a fragment's variable as a spread's argument, against 6 fragment variable types |

An invalid vector breaks one rule, or one of three documented pairs (`null` for a required argument breaks §5.4.3 and §5.6.1; an input object's unknown or missing field breaks §5.6.2 or §5.6.4 with §5.6.1), and `siblings` names the nearest valid document of its family. The generator fails on a document that breaks any other combination, so a vector is never relabelled.

They are graded as `vectors.json`'s are ([Verdicts](validate.md#verdicts)): an invalid document accepted means the rules it breaks aren't enforced, and a valid document rejected is a rejection with the rules of its invalid siblings as a hint, grouped by the wording of the first error message. The kit doesn't read which rule an implementation reports.

23 vectors need another capability, as in `vectors.json`: 11 use a directive the schema declares (`@once on VARIABLE_DEFINITION`, `@mark(if: Boolean) on FRAGMENT_DEFINITION`) and need `custom-directives`, and 12 use a variable inside a literal for the custom scalar `Json` and need `custom-scalar-literals`.

**Two vectors aren't graded.** `{ ...F(x: 1) ...F }` and `{ ...F ...F(x: 1) }` with `fragment F($x: Int = 1)`: the proposal, like §5.3.2, doesn't define "identical sets of arguments" ([gap 3](../fragment-arguments.md#gaps-in-the-proposals-text)). The reference compares the arguments as written and rejects the pair; compared as coerced values they are the same. Both are asked, and the check's `observed` counts the answers by the reading they follow.

## Coerce

[`kit/coerce/fragment-arguments.json`](../../kit/coerce/fragment-arguments.json) holds 55 requests over one schema. Each is one path of fields down to a field that is selected through one or two fragment spreads, and its answer is `RespondFrom` in [`Coercion.tla`](../../specs/Coercion.tla). The cases are in [`scripts/lib/fragment-arguments-coerce.mjs`](../../scripts/lib/fragment-arguments-coerce.mjs), which makes both the document and the reference's record from one description.

The request and the result are the coerce area's ([Request](coerce.md#request)). A vector expects one of four outcomes:

| Outcome | Vectors | The result shows |
| --- | --- | --- |
| value | 39 | the data the reference gives, no errors, and one call of the field's resolver at each of its positions, with the arguments the proposal's coercion gives |
| field error | 1 | the field's own arguments raise: a fragment variable that is `null`, for a Non-Null argument. The field is null, there is an error, and its resolver isn't called |
| spread error | 14 | a spread's arguments can't be coerced. Below a field (7), that field's position is null, each item's for a list, and the error propagates from there; every error with a path is at one of those positions, and no field below them is executed. In the root selection set (7), there is an error, no resolver call, and `data` is null or absent |
| request error | 1 | a subscription's root selection set is collected before its source stream exists: no `data` entry, an error, no resolver call and no source stream |

They cover a literal of each kind coerced to the variable's type, a default, no value at all (the field's argument is then left out, or takes its own default), an explicit `null`, a fragment variable that hides the operation's (with a value and without), an operation variable as the argument (with a value, without, `null`, inside a list and an input object), a variable passed on from one fragment to the next, and a spread error under a nullable field, a Non-Null field, a list, a list of Non-Null items, two fields down, and in a subscription.

**A spread error in the root selection set** is [gap 1](../fragment-arguments.md#gaps-in-the-proposals-text): the text doesn't say whether the result has a `data` entry. The reference takes it to be an execution result with `data: null`. The kit takes that and a result with no `data` entry, and the check's `observed` counts each.

**A request error where the reference executes** (no `data` entry, an error, no call) has a finding of its own: "answers a document the proposal's rules allow with a request error, without executing it". That is what an implementation's validator makes of a valid document it rejects, so its coercion was never asked.

22 vectors need another capability: 11 `nested-fields`, 4 `subscription-source` (2 of them both), and 9 `unvalidated`, whose document `Validation.tla` rejects (an operation variable hidden by a fragment's is never used, for one). Without `absent-vs-null`, an argument that is null and one that is absent compare alike.

No vector depends on something the spec leaves open elsewhere: none sends an enum as a string, a fraction, a big number or an input object whose field has a default.

## The self-test

Every run also gives the checker wrong answers to these vectors, in each area:

- **parse** (7): the reference's answers must come out clean; every verdict flipped must be flagged, under this check only, in one finding per production and verdict; answering as a September 2026 parser does must flag exactly the 60 vectors the proposal changes; every vector crashed, answered without `ok`, or answered `unsupported` must count as that; and without the capability no vector is asked, with it every request has the switch.
- **validate** (9): the same for verdicts, crashes and malformed answers; every document accepted must name every rule a vector breaks, and every document rejected with one message must make one finding; an unspecified vector must be recorded under its reading whichever way it is answered, and never graded.
- **coerce** (18): each vector answered with the next one's answer; no response; a result without a response; an argument too many, an error beside a value, a resolver that wasn't called; `null` for an argument that has no value, told apart only with `absent-vs-null`; a field error whose resolver ran; an error outcome without an error; a field executed below a spread error, an error at another path, a request error in its place; at the root, `data: null` and no `data` entry both taken and counted apart, a resolver call not; for a subscription's root, an execution result and a source stream both refused.
- **all three** (3): the check is INFO and cites no section; with it failing and nothing else, the run passes, with and without `--strict`; with a MUST failing beside it, the run fails.

## graphql-js

graphql-js 17.1.0 claims `fragment-arguments`; graphql-js 16 has no parser for the syntax and doesn't.

- **parse:** all 890 vectors agree.
- **validate:** 584 of 602 graded vectors agree. The 18 others are five findings, the differences [docs/fragment-arguments.md](../fragment-arguments.md#where-graphql-js-1710-differs) lists:
  - duplicate arguments on a spread are accepted (9 vectors), and so are duplicate variables on a fragment (5);
  - a variable used only in a directive on the fragment definition counts as used (1);
  - a nullable variable is rejected as the argument for a Non-Null fragment variable that has a default (2 valid documents rejected);
  - a directive declared for `VARIABLE_DEFINITION` is rejected on a fragment's variable definition, which graphql-js places at `FRAGMENT_VARIABLE_DEFINITION` (1).

  It answers both unspecified vectors invalid, as the arguments are written.
- **coerce:** all 55 results match. A spread error at the root is an execution result with `data: null` (7).

Started with `--validate`, the adapter validates before it executes: the 12 coerce vectors whose valid document its validator rejects (the nullable variable for a Non-Null fragment variable with a default) are then answered with a request error, which is the finding above.

The two differentials compare more than the kit can: [`scripts/differential-validation.mjs`](../../scripts/differential-validation.mjs) runs each of graphql-js 17's rules alone on the same documents and compares the subjects each reports, and [`scripts/differential-coercion.mjs`](../../scripts/differential-coercion.mjs) runs the same cases through `execute` and `subscribe`. Each must explain every disagreement by a documented discrepancy that is still witnessed, and with `--mutants` each catches every bug planted in the reference's reading of the proposal.

## Limits

- **Accepted or rejected, valid or invalid.** As in the areas themselves, parse trees, error messages and error locations aren't compared.
- **One path per request in coerce.** `Coercion.tla` coerces the arguments of one field per operation. A spread visited twice, two spreads of one fragment in one selection set, and `@skip` on a spread are execution's ([conformance.md](../conformance.md#fragment-arguments)).
- **The path of a spread error** is graded only below a field, and only as "one of the positions": where an error under one item nulls the whole list, an implementation may stop there. In the root selection set it isn't graded, and neither are `locations`.
- **A root spread error an implementation's validator refuses** looks like a request error, which the kit takes for that outcome. A validating adapter's three such vectors therefore pass without its coercion being asked.
- **Field Selection Merging more than six fields deep** isn't compared, as in `vectors.json` (`MergeFuel`).
- **The readings are the reference's.** Where [docs/fragment-arguments.md](../fragment-arguments.md#readings) takes a reading of the proposal's text, a vector grades it. That is why the check is informational: an implementation that reads the text another way, or follows a later revision of the proposal, shows up here without failing anything.
