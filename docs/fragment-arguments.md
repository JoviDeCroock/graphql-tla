# Fragment arguments (graphql-spec#1081)

Fragment arguments are a proposal, not part of any release: [graphql-spec#1081](https://github.com/graphql/graphql-spec/pull/1081). A fragment definition may define variables, and a fragment spread may give them values:

```graphql
query ($flag: Boolean!) {
  user { ...Card(email: true, flag: $flag) }
}

fragment Card($email: Boolean! = false, $flag: Boolean! = true) on User {
  name @skip(if: $flag)
  email @include(if: $email)
}
```

This repository states the proposal as its text stood at commit [`a2ae060`](https://github.com/graphql/graphql-spec/pull/1081/commits/a2ae06090dcbd2aafca725b01e36a96af9c8b56f) (2026-11-28), next to September 2026. The edition the kit grades is still September 2026, and nothing here changes a September 2026 verdict:

- the parser reads the new syntax only when asked to;
- for a document without fragment variables and spread arguments, validation, coercion and execution are the operators they were;
- the kit asks the proposal's fixtures and vectors only of an adapter that claims `fragment-arguments`, each vector in a request that says so, and reports what they find under an informational check.

When the proposal's text changes, the modules below change with it. Each quotes the sentence it follows.

## What is stated, and where

| Part of the proposal | Module | How it is checked |
| --- | --- | --- |
| §2 grammar: `FragmentSpread : ... FragmentName Arguments? Directives?` and `FragmentDefinition : Description? fragment FragmentName VariablesDefinition? TypeCondition Directives? SelectionSet` | `Parser.tla`: `ParseExecutableWith(source, {FragmentArguments})`, `ParseDocumentWith(source, grammar, {FragmentArguments})`. `ParseExecutable` and `ParseDocument` are September 2026 and reject both | 33 vectors and three properties (`FragmentArgumentsParse`, `FragmentArgumentsAreNew`, `FragmentArgumentsOnlyAdd`), four mutants, and a differential against graphql-js 17's `experimentalFragmentArguments` parser over 45,882 inputs (`scripts/differential-lexer.mjs`) |
| §5 validation: `SameArguments` and `SameVariableScope` in Field Selection Merging, the spread pair check, Argument Names, Argument Uniqueness and Required Arguments for spreads, Variable Uniqueness and Variables Are Input Types for fragments, All Variable Uses Defined, All Variables Used and All Variable Usages Are Allowed with fragment variables | `Validation.tla` | 58 vectors, the proposal's own examples among them (`FragmentArgumentExamplesHold`), 19 mutants (`validation-fragment-arguments.mutants.mjs`), and a differential against graphql-js 17's rules, each run alone, over 593 documents (`scripts/differential-validation.mjs`), which catches each of the 19 |
| §6 coercion: fragment variable values, `GetScopedVariableValues`, `CoerceFieldArgumentValues`, a spread's `CoerceArgumentValues`, and what the response is when it raises | `Coercion.tla`, "Fragment arguments" | 61 cases (`FragmentArgumentExamples`), 20 mutants, and a differential against graphql-js 17's `execute` and `subscribe` over 57 requests (`scripts/differential-coercion.mjs`), which catches 19 of them; the 20th is caught by a case alone |
| §6 execution: `CollectFields` with fragment variables, field details, `CollectSubfields` | `Reference.tla`, and the executor `specs/execution.ts`, which `ExecutionConformance.tla` checks against it | The fixtures `fragmentArguments` (two variants), `fragmentArgumentsDetails`, `fragmentArgumentsNull` and `fragmentArgumentsScope`, and eleven mutants |
| An implementation's execution | The kit's execution area: capability `fragment-arguments`, INFO check `fragmentArguments` ([conformance.md](conformance.md#fragment-arguments)) | graphql-js 17.1.0 passes all 7,862 cases of the five fixtures (7,734 distinct cases in the run, all passing) |
| An implementation's parser, validator and coercion | The kit's `parse`, `validate` and `coerce` areas: vectors of their own, asked with `"fragmentArguments": true`, and an INFO check `fragmentArguments` in each ([kit/fragment-arguments.md](kit/fragment-arguments.md)) | graphql-js 17.1.0 agrees on all 890 parse vectors, 587 of 605 validate vectors (the differences [below](#where-graphql-js-1710-differs)) and all 57 coerce vectors |

Not done, and so not claimed:

- The kit's vectors for the proposal in `parse`, `validate` and `coerce` are short documents chosen by family ([kit/fragment-arguments.md](kit/fragment-arguments.md)). They have no seeded random documents, as `vectors.json` has, and no description or comment twins. An implementation of another language is graded on what those families reach.
- Execution fixtures model `@skip` and `@include` only, so their fragment variables are Boolean, and an operation's variables are Booleans that have a value. A request that leaves a variable out, or gives it null, and a field argument that reads a fragment variable, are graded by the coerce vectors, one path of fields per request, not by an execution fixture.
- The fixtures' fields are nullable and none is a list, so a spread error that propagates, and one under a list, are graded by the coerce vectors (`SpreadErrorData`, `SpreadErrorPositions`), not by an execution fixture. No fixture has a spread that is visited twice or whose type condition doesn't apply.
- Field Selection Merging more than six fields deep. `Validation.tla` stops comparing there (`MergeFuel`, as it did before the proposal), so two spreads of one fragment with different arguments that only meet seven merged sets down are accepted.
- Whether the fixtures are valid documents isn't checked by a tool: `Validation.tla` isn't run on them. They are valid by the rules as read here. graphql-js 17.1.0's validator rejects `fragmentArgumentsNull` and `fragmentArgumentsScope` (the first row of the table below), and its adapter executes without validating.
- An execution error's `locations` for a spread whose arguments can't be coerced. The proposal doesn't say which syntax element the error is associated with.
- A spread argument that fails at the root selection set, in execution: `Reference.tla` states it, but `specs/execution.ts` doesn't model it, and `scripts/generate-fixtures.mjs` refuses a fixture that could get there. The coerce vectors grade it (7 requests).
- §5.8.5's rule for a variable in a OneOf input object's field, with a fragment's variable. The rule is September 2025's, and the kit grades it with operation variables.

## Readings

Where the text needs reading, this is what the modules take. Two other models reviewed each one, in two rounds (see [Review](#review)); none is left with an objection that changes a verdict.

**Grammar.** Exactly the proposal's. A spread's arguments come before its directives, a fragment's variables before its type condition. `...F()` and `fragment F() on T` are syntax errors (`Arguments : ( Argument+ )`, `VariablesDefinition : ( VariableDefinition+ )`). A spread's arguments may hold variables; a fragment variable's default and directives are constant, as an operation's are. Nothing is ambiguous: `... on (` starts neither a spread (`FragmentName : Name but not on`) nor an inline fragment.

**"Visited via" (Field Selection Merging).** The proposal makes a selection reached through several spreads "a distinct member … for each". A member here is a selection together with the path of spreads it was reached through, each with its name and arguments, and the fragment definition the set being validated is written in, if any. Two visits through spreads with the same name and arguments are one member: every comparison either visit takes part in has the same answer, so the verdict doesn't depend on keeping them apart.

**`SameArguments`: "identical sets of arguments".** September 2026 doesn't define "identical" ([spec-gaps.md](spec-gaps.md), item 21), and the proposal uses the phrase for spreads too. Here it is equality of the values as written: `...F` and `...F(x: 5)` differ though `$x` defaults to 5, and `1` differs from `1.0`. Two variables are identical when they have the same name and `SameVariableScope` holds.

**`SameVariableScope`.** Two usages of an operation variable are in the same scope. Two usages of a fragment's variable are in the same scope when they were reached through spreads of that fragment with `SameArguments`, compared in the scopes those spreads are in, recursively.

**The spread pair check.** "Let {spreadsForFragment} be the set of fragment spreads for a given named fragment in {set} including visiting fragments and inline fragments. Given each pair of distinct members {spreadA} and {spreadB} in {spreadsForFragment}: {SameArguments(spreadA, spreadB)} must be true." It applies in every set `FieldsInSetCanMerge` is called on, the `mergedSet` of two fields' sub-selections included, and whatever the parent types are. That is what the text says; see gap 1.

**All Variables Used.** A fragment's variable must be used in the fragment's selection set. A use in a spread's arguments there counts. A use only in a directive on the fragment definition itself does not: the text says "within the fragment's selection set" by way of `variableUsages` of the selection set.

**Which definition a usage refers to.** A usage inside a fragment definition refers to the fragment's variable if the fragment defines that name, and to the operation's otherwise. This is lexical. The rules that depend on the operation (defined, used, usages allowed) are evaluated for each operation that reaches the fragment.

**Directives on a fragment variable definition** are at `VARIABLE_DEFINITION`. The proposal adds no directive location.

**All Variable Usages Are Allowed, in a spread's arguments.** A variable given directly as an argument's value is checked against the fragment variable's type, and the fragment variable's default counts as the location's default value, as an argument definition's default does for a field. The text says so: "When {variableUsage} is located in an {Argument} provided to a named fragment spread, the expected type and default value of that {Argument} are those of the _fragment variable_ of the same name defined by the referenced fragment." So `query ($v: Int) { ...F(x: $v) }` is valid with `fragment F($x: Int! = 5)`. A variable inside a list or an input object in the argument gets no such default, as in §5.8.5.

**When a spread's arguments are coerced.** In `CollectFields`, after the spread's `@skip` and `@include`, after the visited check, and after `DoesFragmentTypeApply`. So a spread that is skipped, already visited, or doesn't apply never raises. All of a fragment's variables are coerced when the spread is collected, used or not.

**`GetScopedVariableValues`.** Inside a fragment, the fragment's variable hides the operation's variable of the same name, even when the fragment's has no value. No value and null stay distinct: a variable with no value leaves a field argument out, where null provides null.

**Field details.** A collected field keeps the fragment variables it was selected under. `ExecuteField` coerces a field's arguments with the first detail's. `CollectSubfields` collects each detail's selection set with that detail's fragment variables, and with visited fragments of its own.

**`@skip` and `@include` with a variable that is null or has no value** are "not true", so the selection is not skipped and not included. This is September 2026's open question ([spec-gaps.md](spec-gaps.md), item 30), which the proposal makes reachable from a literal: `...F(b: null)` with `fragment F($b: Boolean = false)`. The kit doesn't grade it.

**A spread whose arguments can't be coerced.** This is the text's, since commit `a2ae060`, and no longer a reading. `CoerceArgumentValues` "raise[s] an execution error", and §6.4.4 says what becomes of it: "none of the fields in that selection set are executed"; "If such an error is raised by {CollectSubfields()} during {CompleteValue()}, it is raised at the _response position_ whose value is being completed and is handled as described above", so the position is null with an error at its path (a list item's path for an item), and the error propagates from there as any other; "If such an error is raised while collecting the root selection set, it does not occur at a _response position_ and so has no _response path_: the {\"data\"} entry in the _execution result_ must be {null} and the error must be added to the {\"errors\"} list"; and "An error raised while collecting the root selection set of a subscription during {CreateSourceEventStream()} is a _request error_." It follows that a spread below a subscription's root field is that event's execution error, and the source stream exists: the stream is created first, each event runs `ExecuteRootSelectionSet` (§6.2.3.2), and `CompleteValue` raises the error at the root field's position.

## Gaps in the proposal's text

These are places where the text at `a2ae060` leaves a choice or says less than it seems to. Each could be settled with a sentence. An earlier list, of the text at `dfd8475`, had one more: what the response is when a spread in the root selection set can't be coerced. The next commit to the proposal settled it, in the words quoted under [Readings](#readings).

1. **The spread pair check is stricter than the proposal's own execution needs.** `{ a { ...I(b: true) } a { ...I(b: $b) } }` is invalid: the two spreads meet in `mergedSet`. Under the proposal's `CollectSubfields`, each `a` is collected with fresh visited fragments and its own fragment variables, so both spreads would be collected, each with its own value, and the fields they select are compared by the field pair rule anyway. The check is needed by an implementation that shares one set of visited fragments across a field's details, as graphql-js does: there the second spread is dropped, and the result would depend on order. A Note would say which the text intends: "The check of spreads within {mergedSet} permits sharing {visitedFragments} across the entries of {fieldDetailsList} in {CollectSubfields()}."
2. **"Identical sets of arguments"** is now also the test for spreads, and still undefined (item 21 of [spec-gaps.md](spec-gaps.md)). With defaults in play the question has a new case: is `...F` identical to `...F(x: 5)` when 5 is the default?
3. **A variable used only in a directive on the fragment definition** (`fragment F($x: Boolean) on T @d(if: $x)`) is not a use within the fragment's selection set, so All Variables Used rejects it. If that is meant to be allowed, the rule needs to say so.
4. **The location of a directive on a fragment's variable definition.** The text adds none, so it is `VARIABLE_DEFINITION`. graphql-js has `FRAGMENT_VARIABLE_DEFINITION`.
5. **`@skip(if: $b)` with `$b` null** was reachable only through a nullable operation variable with a null value. `...F(b: null)` makes it a matter of two literals.
6. **Executable directives on merged fields.** `ExecuteField` reads the field's arguments from the first field detail, and Field Selection Merging compares arguments, not directives. So for two merged fields with a custom directive whose arguments differ, the text doesn't say which the directive sees. This predates the proposal; fragment variables make it easier to write: `{ ...A(x: 1) ...B(x: 2) }` with `f @d(x: $x)` in both fragments.

Neither reviewer found a document that the merging rule accepts and that executes ambiguously: every field set at runtime comes from the root selection set by collection and merging, the root call of `FieldsInSetCanMerge` follows that chain pair by pair with full spread paths, and a pair that passes `SameArguments` has equal values wherever its arguments read fragment variables. The rule rejects some documents that would execute unambiguously (`fragment H($x: Int) on Query { a { f(arg: $x) } ...K(x: $x) }` with a `K` that selects the same field), which is conservative, not unsound. Listing every pair of spread paths can take exponential time in the depth of nested spreads; the proposal's rule shares that with September 2026's.

## Where graphql-js 17.1.0 differs

With `parse(document, { experimentalFragmentArguments: true })`:

| | The proposal's text, as read here | graphql-js 17.1.0 |
| --- | --- | --- |
| `query ($v: Int) { ...F(x: $v) }` with `fragment F($x: Int! = 5)` | Valid: "the expected type and default value of that {Argument} are those of the _fragment variable_" (§5.8.5) | `Variable "$v" of type "Int" used in position expecting type "Int!"` |
| `...F(x: 1, x: 2)` | Argument Uniqueness rejects it: the rule "applies to arguments provided to" named fragment spreads too | Valid |
| `fragment F($x: Int, $x: Int) on T` | Variable Uniqueness rejects it | Valid |
| `fragment F($x: Boolean) on T @d(if: $x) { f }` | `$x` is never used | Valid |
| `fragment F($x: Int @d) on T`, with `@d on VARIABLE_DEFINITION` | Valid | `Directive "@d" may not be used on FRAGMENT_VARIABLE_DEFINITION` |
| `...F(b: null)`, `fragment F($b: Boolean = false) { f @include(if: $b) }` | `f` is not included (not graded) | An execution error: `@include(if:)` is Non-Null |

The first five are about validation. Each is a documented discrepancy of `scripts/differential-validation.mjs`, which runs each of graphql-js 17's rules alone on 593 documents of the proposal and fails on any other difference, or if one of these goes away; and each is an informational finding in graphql-js 17's validate report ([kit/fragment-arguments.md](kit/fragment-arguments.md#graphql-js)). The differential has three more that change no verdict of a document the kit asks: `null` for a required spread argument is reported by graphql-js under Values of Correct Type alone, where the reference reports Required Arguments too; a directive allowed at neither location is rejected under the location's other name; and where a spread gives an argument twice, graphql-js compares two spreads by the last value of each name, so `...F(x: 1, x: 2)` and `...F(x: 3, x: 2)` don't conflict for it. In coercion it agrees on all 57 requests of `scripts/differential-coercion.mjs`, the kit's coerce vectors, the root failure among them: an execution result with null data and an error without a path. In execution it agrees on everything the fixtures run: shadowing (also by a variable that has no value), defaults, forwarding, field details, inline fragments, a spread's own `@skip`, and a Non-Null fragment variable given null, which nulls the field whose sub-selection was being collected with an error at its path.

## Review

The semantics above were put to two other models, GPT-6.2 Sol and Claude Opus 5.5, in two rounds: first the open questions with the proposal's text and graphql-js's behaviour, then each one's answers to the other together with the decisions taken. What changed because of it:

- The root failure went from "unspecified, grade nothing" to a reading: an execution result with null data and an error. Both argued independently that the text fixes the result's shape, from §6.2 and §7.1.5, and that only `path` and `locations` are open. The proposal's text has since said the same (commit `a2ae060`), and that the error has no path.
- A spread argument's location default (All Variable Usages Are Allowed) was limited to a variable given directly as the argument's value, not one inside a list or object.
- The spread pair check stays as the text has it, with gap 1 recorded. One reviewer showed that dropping it would make graphql-js's shared visited set observable.
- Coercion counts across field details are not graded: an implementation may coerce a spread's arguments once for a field set or once per detail.
- One objection was not taken: keeping two visits through identical spreads as separate members. The text does make them distinct members; the modules merge them because no comparison can tell them apart, so the verdict is the same.

The finished work was then read by the same two models, each on its own, against the proposal's text. What that changed:

- A sixth gap was no gap: §5.8.5 does say a fragment variable's default is the default of a spread's argument. It is now a difference of graphql-js from the text, with two more that the reviews found (duplicate arguments on a spread, duplicate variables on a fragment).
- `Coercion.tla` made a spread below a subscription's root field a request error. It is the event's execution error, and `Valid` now also says where a spread error under a field is reported.
- The fixture `fragmentArgumentsScope` covers what the others didn't: a fragment's variable with no value hiding the operation's, an inline fragment's scope, and a spread's own `@skip`, with a planted bug in the executor for each.
- In the kit, a wrong parent value in a proposal's fixture counted against a September 2026 MUST, a case with a protocol problem hid what the reference found in it, and a spread error was asked for `locations` the proposal doesn't define. All three are fixed, with a control each.

The kit's vectors for `parse`, `validate` and `coerce`, and the two differentials' batches for the proposal, came after that. Their design was put to the same two models before any code, each on its own. Both proposed what was built: vectors in files apart from September 2026's, one informational check per area, and a switch on the request, since two of September 2026's own parse vectors change their verdict with the proposal on. They differed on the capability: one per area, or one. It is one, since no shipped adapter depends on it. The result was then read by four reviewers, two of each model, each with one part. What that changed:

- The coerce comparison passed results no service could give: an error at another path or without one, a field's error raised twice, a resolver the document doesn't select, a source stream for another field or with other arguments, and `null` for an argument the field doesn't declare. It is now as strict as the reference's `Valid`, compares arguments as the area does, and each of those has a control.
- An adapter that stopped answering on a proposal's vector stopped the run and lost the September 2026 report. It is now a crash on that vector, with the rest unasked. An answer without a verdict to one of the two unspecified validate vectors passed; it is malformed, and a crash on one is a finding.
- Self-test controls that couldn't fail: several changed two things at once, and the verdict's control tested another expression than the runner used. The runners now share one verdict function, which the controls call.
- In the differentials, the discrepancy for a fragment variable's default as the location's explained any reported variable that was some spread's argument; it now checks the types that make the usage the one in question. The directive location's was split in two, so that documents both reject don't witness the one where the verdicts differ. A failure in the proposal's batch skipped September 2026's mutants; the two are now gated apart. Two controls and two planted bugs in the coercion batch were caught for another reason than their name said.
- Vectors: no verdict was wrong. Nine invalid vectors had no sibling and others a distant one, because a document two families make was filed under the first alone; a sibling could need a capability its vector didn't; one coerce case's note described another case; and a guard in the generator used `some` on an array with holes, which skips them.
- New documents: the proposal's second counter-example for merging, an argument for a fragment that doesn't exist, a spread error under a Non-Null field below a nullable one, and, for the differential alone, two spreads that each give an argument twice, where graphql-js compares by the last value.

Not taken: grading a subscription with a second root field through a spread, which is September 2026's Single Root Field and not the proposal's.

The fixes were read again by one reviewer of each model. That found two more results the coerce comparison passed (a root error with an empty `path`, and one error where two items of a list were each nulled), two missing clauses in `Coercion.tla`'s `Valid` (a spread's error reported twice at one position, and a null without its error), a resolver count in the coercion differential that didn't look at where the calls were, discrepancy predicates in the validation differential that could still explain a report in another operation or for a directive the document doesn't have, and an unused variable's subject, which an operation and a fragment of one name shared. In the kit, a line that isn't JSON or a message of another type on a proposal vector was taken for a crash, and so passed; it is the adapter's problem, as on any vector. Six guards of the coerce comparison had no control that noticed their removal, and the verdict's controls still didn't run the runners: `kit/fragment-arguments.test.mjs` now does, with wrong, crashing, malformed and silent answers to the proposal's vectors. All are fixed, with a control, a test or a mutant each.

While that review ran, the proposal had moved by two commits. One fixes an example (`withFragmentArg`'s variable is `DogCommand!`). The other specifies the response when a spread's arguments can't be coerced, at the root and below a field, in the words quoted above: what was gap 1 and a reading here is now the text, and the kit no longer takes a result without a `data` entry for a root failure.
