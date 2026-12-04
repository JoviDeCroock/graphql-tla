# Fragment arguments in parse, validate and coerce

The fragment arguments proposal ([graphql-spec#1081](https://github.com/graphql/graphql-spec/pull/1081)) lets a fragment define variables and a fragment spread give them values: `fragment F($x: Int = 1) on T { … }` and `...F(x: 2)`. No release has it. [docs/fragment-arguments.md](../fragment-arguments.md) says how the references state it, which readings they take and where the proposal's text leaves a gap. This page is about how the kit asks an implementation about it in three areas:

- **`parse`:** does it accept exactly the sources the proposal's grammar accepts?
- **`validate`:** does it accept exactly the documents that break none of the proposal's rules?
- **`coerce`:** does a field inside a fragment get the arguments the proposal's coercion gives, and does a spread whose arguments can't be coerced fail where the proposal says?

Execution has fixtures of its own for the proposal ([conformance.md](../conformance.md#fragment-arguments)).

The edition the kit grades stays September 2026. Nothing here can fail a check that cites a section, or a run on what its vectors find, and an adapter that doesn't claim the proposal is asked exactly what it was asked before.

## The capability and the switch

An adapter that claims `fragment-arguments` is asked the proposal's vectors in each of `parse`, `validate` and `coerce` that it also claims. It is one capability, the one execution uses: an implementation that parses the proposal's syntax but has no validation rules for it still claims it, and its report then says which rules aren't enforced.

Each of those requests carries `"fragmentArguments": true`:

```json
{"type":"parse","id":12,"source":"{...F(a: 1)}","fragmentArguments":true}
{"type":"validate","id":13,"schema":"type Query { … }","document":"{ ...F(x: 1) }\nfragment F($x: Int) on Query { echo(int: $x) }","fragmentArguments":true}
{"type":"coerce","id":14,"schema":"type Query { … }","document":"query { ...F1(x: 1) }\nfragment F1($x: Int) on Query { int(v: $x) }","variables":"{}","fragmentArguments":true}
```

Read such a request with the proposal: for graphql-js 17 that is `parse(source, { experimentalFragmentArguments: true })`. Read every other request as before. The request's other fields mean what they always do: a parse request may have both `grammar` and the switch, and then the source is a document of that grammar whose fragments and spreads may use the new syntax.

The switch is on the request and not implied by the capability because a spread with arguments is a syntax error in September 2026, and `parse`'s other vectors go on asking that: two of them (`fragment F($a: Int) on T {a}` is one) are rejected by September 2026 and accepted with the proposal. An adapter that switched the proposal on for every request would fail those.

The result is the area's own: `{"ok": …}`, `{"valid": …}`, or the response and the resolver calls. A crash is an `error` answer, as for any vector.

Execution has no switch. Its fixtures are valid documents, and only an adapter with the capability is sent one that uses the proposal's syntax.

## What a report shows

Each of the three areas has one more check, `fragmentArguments`, at INFO, with no section and `"requires": ["fragment-arguments"]`:

- without the capability no vector is asked, and the check is `untested`;
- with it, `cases` is the number of proposal vectors graded and `failing` the number that got a wrong answer or crashed. A failing INFO check never fails a run, with `--strict` or without.

Every finding from these vectors names only this check, and its summary starts "with fragment arguments". Three kinds of trouble are told apart:

- **A crash** (an `error` answer) is a finding with `"kind": "crash"`, under the same check: a document of the proposal isn't an input September 2026 defines, so a crash on one breaks no released sentence.
- **An adapter that stops answering** on one of these vectors, by staying silent or by exiting, crashed on that vector. The vectors after it aren't asked (`skipped`: "not asked: the adapter stopped answering"). The proposal's vectors are asked last, so September 2026's results are complete by then, and the report is written with them. For a September 2026 vector, silence still stops the run ([the protocol](../kit-areas.md#protocol)).
- **An answer that isn't in the area's result format** (no boolean `ok` or `valid`, no `response`) is the adapter's problem, as it is for any vector: it counts in `adapterProblems` and fails the run. So is anything that isn't an answer at all, a line that isn't JSON or a message of another type: it counts the same, the vectors after it aren't asked, and the report is still written.

`provenance.vectors` stays the number of September 2026's vectors. What was asked of the proposal is in `provenance.outside`: `{"fragment-arguments": {"vectors": 890, "graded": 890}}`, with `skipped` where a vector wasn't asked. `cases.submitted` counts both sets, and `cases.distinct` adds the proposal's distinct inputs to September 2026's.

The vectors are in files of their own, `kit/<area>/fragment-arguments.json`, beside each area's `vectors.json`, which doesn't change. [`scripts/generate-vectors-fragment-arguments.mjs`](../../scripts/generate-vectors-fragment-arguments.mjs) writes all three from the TLA+ references, and `--check` (part of `npm run check:vectors`) fails if one is out of date. graphql-js 17 only parses there, to turn a document into the reference's data, and each document it parses is also given to `Parser.tla`, which must accept it with the proposal and reject it without.

## Parse

[`kit/parse/fragment-arguments.json`](../../kit/parse/fragment-arguments.json) holds 890 sources, 114 accepted and 776 rejected. Each verdict is `ParseDocumentWith(source, grammar, {FragmentArguments})` in [`Parser.tla`](../../specs/Parser.tla). A vector carries `released`, what September 2026 says of the same source, and `production`: `FragmentSpread` or `FragmentDefinition` for the production its new syntax belongs to (both, for two documents of the reference), or `released` for a source that September 2026 accepts as it is.

| Family | Vectors | What it is |
| --- | --- | --- |
| `reference` | 33 | `Parser.tla`'s own vectors for the proposal: arguments before directives, variables before the type condition, `...F()` and `fragment F() on T` (rejected: `Arguments` and `VariablesDefinition` need one entry), a variable in a default (rejected: a default is constant), arguments on an inline fragment (rejected). Three name a `grammar` and need `parse-sdl`. |
| `seeds` | 18 | Twelve documents that use the syntax, and the same with a space between their tokens where that is another text. All are accepted, and all are rejected by September 2026. |
| `edits` | 676 | Each seed with one token of the new syntax deleted or swapped with the next; for the two shortest seeds (`{...F(a: 1)}` and `fragment F($a: Int) on T {a}`), also every token of a pool of 13 put in its place or before it. 642 are rejected, each with the seed as its accepted `sibling`. Three of the accepted ones are September 2026 documents (`{ ... F }`, say), and have the production `released`. |
| `released` | 163 | September 2026's own vectors about fragments and fields, asked with the switch on. The proposal only adds syntax, so 162 keep their verdict; one is accepted only with the proposal. They catch a proposal mode that breaks September 2026's grammar. |

A wrong answer counts toward one finding by production and verdict: "with fragment arguments, accepts what the proposal's grammar rejects (FragmentSpread)", or for a `released` source "with fragment arguments switched on, rejects a September 2026 document, which the proposal leaves as it is". 60 vectors have a verdict the proposal changes, so a parser that ignores the switch gets exactly those wrong.

A proposal source is asked once, with the switch on. What September 2026 says of it is a September 2026 question, which `vectors.json` asks of everyone.

## Validate

[`kit/validate/fragment-arguments.json`](../../kit/validate/fragment-arguments.json) holds 607 documents over one schema, 176 valid and 431 invalid. `Validation.tla` evaluates every rule on every document, as for `vectors.json`. They come from twelve families in [`scripts/lib/fragment-arguments-validate.mjs`](../../scripts/lib/fragment-arguments-validate.mjs): one per rule the proposal changes, and one of three longer documents that use everything at once.

| Rule | What the family varies |
| --- | --- |
| §5.3.2 Field Selection Merging | two spreads of one fragment with the same and with different arguments: in one set, in an inline fragment, in a fragment the set visits, under two fields that merge and under two that don't, under different parent types; fields that read one fragment variable through the same spread, through two, and beside the operation's variable of that name; fragments that forward a variable; the proposal's two counter-examples |
| §5.4.1 Argument Names | a spread's arguments against the variables its fragment defines, against a fragment that defines none, and for a fragment the document doesn't define |
| §5.4.2 Argument Uniqueness | an argument given twice to a spread |
| §5.4.3 Required Arguments | a Non-Null fragment variable, with and without a default, given, left out and given `null` |
| §5.6.1 Values of Correct Type | 14 literals against 8 variable types, as a spread's argument and as the variable's default |
| §5.7.2 Directives Are in Valid Locations | directives on a fragment's variable definition, on a spread with arguments and on the fragment definition |
| §5.8.1 Variable Uniqueness | a fragment variable defined twice; the same name on an operation and a fragment, and on two fragments |
| §5.8.2 Variables Are Input Types | a fragment variable of an output type |
| §5.8.3 All Variable Uses Defined | a variable used in a fragment that defines it, that doesn't, and in a fragment spread inside one that does |
| §5.8.4 All Variables Used | a fragment variable never used, used only in a spread's argument, only in a directive, and only in a directive on the fragment definition itself; an operation variable hidden by the fragment's |
| §5.8.5 All Variable Usages Are Allowed | 12 fragment variable types in 9 positions; an operation's or a fragment's variable as a spread's argument, against 6 fragment variable types |

An invalid vector breaks one rule, or one of three documented pairs (`null` for a required argument breaks §5.4.3 and §5.6.1; an input object's unknown or missing field breaks §5.6.2 or §5.6.4 with §5.6.1). The generator fails on a document that breaks any other combination, so a vector is never relabelled. A family's products also reach rules the proposal doesn't change, on documents that use its syntax: 4 vectors break §3.5.1's Int range (a spread's argument of 2147483648), 2 each break §5.7.1 and §5.7.3 (an unknown directive, and one given twice, on a fragment's variable or on a spread), and 1 breaks §5.5.2.1 (a spread, with an argument, of a fragment that doesn't exist).

`siblings` names the nearest valid document among those the vector's families make, and one that needs no capability the vector doesn't need itself, so that an adapter asked the one is asked the other. A document two families make is one vector, and a neighbour in both.

They are graded as `vectors.json`'s are ([Verdicts](validate.md#verdicts)): an invalid document accepted means the rules it breaks aren't enforced, and a valid document rejected is a rejection with the rules of its invalid siblings as a hint, grouped by the wording of the first error message. The hint lists every rule those siblings break, so for a document with one valid form and several ways to break it (a directive on a fragment's variable) it names several rules. The kit doesn't read which rule an implementation reports.

23 vectors need another capability, as in `vectors.json`: 11 use a directive the schema declares (`@once on VARIABLE_DEFINITION`, `@mark(if: Boolean) on FRAGMENT_DEFINITION`) and need `custom-directives`, and 12 use a variable inside a literal for the custom scalar `Json` and need `custom-scalar-literals`.

**Two vectors aren't graded.** `{ ...F(x: 1) ...F }` and `{ ...F ...F(x: 1) }` with `fragment F($x: Int = 1)`: the proposal, like §5.3.2, doesn't define "identical sets of arguments" ([Gaps in the proposal's text](../fragment-arguments.md#gaps-in-the-proposals-text)). The reference compares the arguments as written and rejects the pair; compared as coerced values they are the same. Both are asked, and the check's `observed` counts the verdicts by the reading they follow. A crash on one is still a crash, with a finding, and an answer without `valid` is still malformed.

## Coerce

[`kit/coerce/fragment-arguments.json`](../../kit/coerce/fragment-arguments.json) holds 57 requests over one schema. Each is one path of fields down to a field that is selected through one or two fragment spreads, and its answer is `RespondFrom` in [`Coercion.tla`](../../specs/Coercion.tla). The cases are in [`scripts/lib/fragment-arguments-coerce.mjs`](../../scripts/lib/fragment-arguments-coerce.mjs), which makes both the document and the reference's record from one description.

The request and the result are the coerce area's ([Request](coerce.md#request)). A vector expects one of four outcomes:

| Outcome | Vectors | The result shows |
| --- | --- | --- |
| value | 39 | the data the reference gives, no errors, and one call of the field's resolver at each of its positions, with the arguments the proposal's coercion gives |
| field error | 1 | the field's own arguments raise: a fragment variable that is `null`, for a Non-Null argument. The field is null, there is one error at its position, and its resolver isn't called |
| spread error | 16 | a spread's arguments can't be coerced. Below a field (9): "it is raised at the response position whose value is being completed", so that position is null, each item's for a list, and the error propagates from there; every error is at one of those positions, and "none of the fields in that selection set are executed". Each position still in the data, as null, has its error; where the null went on to a parent, one is enough. In the root selection set (7): "the data entry in the execution result must be null", there is one error, it "has no response path" (no `path` entry, not an empty one), and no resolver is called |
| request error | 1 | a subscription's root selection set is collected before its source stream exists: no `data` entry, an error, no resolver call and no source stream |

They cover a literal of each kind coerced to the variable's type, a default, no value at all (the field's argument is then left out, or takes its own default), an explicit `null`, a fragment variable that hides the operation's (with a value and without), an operation variable as the argument (with a value, without, `null`, inside a list and an input object), a variable passed on from one fragment to the next, and a spread error under a nullable field, a Non-Null field, a list, a list of Non-Null items, two fields down (nullable, and Non-Null below a nullable field and below a list), and in a subscription.

Whatever the outcome, the result must be one a service could give: every error a map with a message, no empty `errors` list (§7.1.1, §7.1.6), and resolver calls only at the field's positions and at the fields above them, each once. For a subscription, the source stream is created once where the reference creates it, for the root field and with its coerced arguments (`sourceCall` in the vector), and not at all where it doesn't. Arguments are compared as the area compares them: without `absent-vs-null`, `null` stands for absent only at a declared, nullable position.

**A request error where the reference executes** (no `data` entry, an error, no call) has a finding of its own: "answers a document the proposal's rules allow with a request error, without executing it". That is what an implementation's validator makes of a valid document it rejects, so its coercion was never asked. A spread error in the root selection set is told apart from it by its `data: null`.

24 vectors need another capability: 13 `nested-fields`, 4 `subscription-source` (2 of them both), and 9 `unvalidated`, whose document `Validation.tla` rejects (an operation variable hidden by a fragment's is never used, for one).

No vector depends on something the spec leaves open elsewhere: none sends an enum as a string, a fraction, a big number or an input object whose field has a default.

## The self-test

Every run also gives the checker wrong answers to these vectors, in each area:

- **parse** (7): the reference's answers must come out clean; every verdict flipped must be flagged, under this check only, in one finding per production and verdict; answering as a September 2026 parser does must flag exactly the 60 vectors the proposal changes; every vector crashed, answered without `ok`, or answered `unsupported` must count as that; and without the capability no vector is asked, with it every request has the switch.
- **validate** (11): the same for verdicts, crashes and malformed answers; every document accepted must name every rule a vector breaks, and every document rejected with one message must make one finding; an unspecified vector must be recorded under its reading whichever way it is answered, a crash on one must be a crash finding, and an answer without `valid` to one malformed.
- **coerce** (54): each control changes one thing about the reference's own answer and says how many vectors that must flag. Among them: each vector answered with the next one's answer; no response; `unsupported`; a result without a response; an error that is `null` or has no message; an empty `errors` list; an entry the response format doesn't have, and `extensions` that aren't a map; a resolver the document doesn't select, and a parent's called twice; an argument too many, an error beside a value, other data, a resolver that wasn't called or was called twice; `null` for an argument or an input field that has no value, told apart only with `absent-vs-null`, and `null` for an argument the field doesn't declare, wrong either way; a field error whose resolver ran, without an error, with other data, at another path, raised twice; a spread error without an error, with a field executed below it, at another path, without a path, twice at one position, with other data, without a `data` entry, and a request error in its place; one error for two items that are each null, while one error for a list that became null passes; at the root, no error, data, a response path (also an empty one, and `null`), two errors, a resolver call and a request error; for a subscription's root, no error, an execution result, a source stream and a resolver call; and for the source stream none, two, another field's and other arguments.
- **the fold, in all three** (10): the check is INFO and cites no section; with it failing and nothing else, the checks pass, with and without `--strict`, and with a MUST failing beside it they don't; the run's verdict is the area's own when every proposal answer is wrong, whichever way the area's went, and fails when one is outside the format or the self-test fails; the folded report keeps September 2026's count of vectors, counts every proposal result as submitted, and a malformed one as an adapter problem.
- **the transport, in all three** (5): an `error` answer is a crash on its vector and the next is still asked; an adapter that stops answering is a crash on that vector, with the rest unasked; a message of another type, and a line that isn't JSON, are neither a crash nor an answer.

The controls call the grading and the verdict function. [`kit/fragment-arguments.test.mjs`](../../kit/fragment-arguments.test.mjs) (part of `npm run check:graphql-js`) calls each area's runner instead: with every September 2026 vector answered as the reference answers it, in `parse` and `validate`, wrong answers and crashes on the proposal's vectors must leave the run passing and September 2026's checks and findings as they were, an answer outside the format or a message of another type must fail it, and a silent adapter must still get its report. In `coerce` the same runs go through graphql-js 17.

## graphql-js

graphql-js 17.1.0 claims `fragment-arguments`; graphql-js 16 has no parser for the syntax and doesn't.

- **parse:** all 890 vectors agree.
- **validate:** 587 of 605 graded vectors agree. The 18 others are five findings, the differences [docs/fragment-arguments.md](../fragment-arguments.md#where-graphql-js-1710-differs) lists:
  - duplicate arguments on a spread are accepted (9 vectors), and so are duplicate variables on a fragment (5);
  - a variable used only in a directive on the fragment definition counts as used (1);
  - a nullable variable is rejected as the argument for a Non-Null fragment variable that has a default (2 valid documents rejected);
  - a directive declared for `VARIABLE_DEFINITION` is rejected on a fragment's variable definition, which graphql-js places at `FRAGMENT_VARIABLE_DEFINITION` (1).

  It answers both unspecified vectors invalid, as the arguments are written.
- **coerce:** all 57 results match, as the adapter runs by default, without validating.

Started with `--validate`, the adapter validates before it executes and is asked the 48 vectors whose document is valid. Its validator rejects 18 of them, for the nullable variable given to a Non-Null fragment variable with a default. 17 are the finding above, a request error where the reference executes. The 18th expects a request error anyway (the subscription whose root spread can't be coerced), so it passes without graphql-js's `subscribe` being asked.

The two differentials compare more than the kit can: [`scripts/differential-validation.mjs`](../../scripts/differential-validation.mjs) runs each of graphql-js 17's rules alone on the same documents and compares the subjects each reports, and [`scripts/differential-coercion.mjs`](../../scripts/differential-coercion.mjs) runs the same cases through `execute` and `subscribe`. Each must explain every disagreement by a documented discrepancy that is still witnessed, and with `--mutants` each catches every bug planted in the reference's reading of the proposal.

## Limits

- **Accepted or rejected, valid or invalid.** As in the areas themselves, parse trees, error messages and error locations aren't compared.
- **One path per request in coerce.** `Coercion.tla` coerces the arguments of one field per operation. A spread visited twice, two spreads of one fragment in one selection set, and `@skip` on a spread are execution's ([conformance.md](../conformance.md#fragment-arguments)).
- **The errors of a spread error.** Below a field, every error must be at one of the positions, none twice, and each position that is still in the data needs its own. Where an error under one item nulls the whole list (Non-Null items), an implementation may stop there. `locations` aren't graded.
- **A field selected before the failing spread.** Each request has one selection per level, so an executor that resolves a field before it has collected the whole selection set, and so before it meets the spread that fails, isn't caught here. Execution's `fragmentArgumentsNull` has that case below a field (`name` is collected before the spread that fails, and must not run); nothing has it in the root selection set.
- **A request error that hides a request error.** The one vector that expects a request error (a subscription's root spread) passes for an implementation whose validator refuses the document, since the result looks the same.
- **Field Selection Merging more than six fields deep** isn't compared, as in `vectors.json` (`MergeFuel`).
- **OneOf input objects** aren't in the proposal's schema. §5.8.5's rule for a variable in a OneOf field is September 2025's, and `vectors.json` grades it with operation variables.
- **The readings are the reference's.** Where [docs/fragment-arguments.md](../fragment-arguments.md#readings) takes a reading of the proposal's text, a vector grades it. That is why the check is informational: an implementation that reads the text another way, or follows a later revision of the proposal, shows up here without failing anything.
